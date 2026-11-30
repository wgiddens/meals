import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { genericOAuth, type GenericOAuthConfig } from "better-auth/plugins/generic-oauth";
import { ConnectError, connect } from "@vercel/connect/betterauth";
import { getDb, schema, type Db } from "@/db";
import { userRoles, type Role } from "@/db/schema";
import { completeSignUp, signUpRole } from "@/lib/family";
import { authAllowedHosts, authProtocol, googleConnector } from "@/lib/gate";

/**
 * Accounts and sign-in, provided by Better Auth and stored in our own
 * Postgres through Drizzle.
 *
 * The instance is built on first use rather than at module load, for the same
 * reason as getDb(): the database handle is async and, inside Next.js, only
 * exists once a request has arrived. Never call getAuth() at module scope.
 */

/** 400 days: browsers cap a cookie's lifetime there, and use renews it daily. */
export const SESSION_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
/** Push the expiry forward at most once a day while the session is in use. */
const SESSION_REFRESH_SECONDS = 24 * 60 * 60;

/** Only for local development and checks. Production must set its own. */
const DEVELOPMENT_SECRET = "meals-development-secret-do-not-use-in-production";

function authSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("BETTER_AUTH_SECRET is not set. Sign-in is disabled until it is.");
  }
  return DEVELOPMENT_SECRET;
}

/** Better Auth logs a failed exchange's whole error; Connect's `vendor` payload must not reach the logs. */
function withoutVendorDetail(error: unknown): unknown {
  if (!(error instanceof ConnectError)) return error;
  const { code, status, statusText } = error;
  console.error("Vercel Connect sign-in failed", { code, status, statusText });
  return new Error(`Vercel Connect sign-in failed (${code ?? status ?? "unknown"})`);
}

/**
 * Google sign-in through Vercel Connect's gateway, under the provider id
 * `google` so account rows keep the id they had with Better Auth's built-in
 * Google provider. Connect returns Google's own `sub` as the account id.
 */
function googleThroughConnect(connector: string): GenericOAuthConfig {
  const provider = connect({ providerId: "google", connector });
  return {
    ...provider,
    getToken: async (data) => {
      try {
        return await provider.getToken!(data);
      } catch (error) {
        throw withoutVendorDetail(error);
      }
    },
    // A null profile makes the callback redirect with `unable_to_get_user_info`.
    getUserInfo: async (tokens) => {
      try {
        return await provider.getUserInfo!(tokens);
      } catch (error) {
        if (error instanceof ConnectError) {
          withoutVendorDetail(error);
          return null;
        }
        throw error;
      }
    },
  };
}

function createAuth(db: Db) {
  const connector = googleConnector(process.env);
  return betterAuth({
    secret: authSecret(),
    // Resolved per request from the Host header, and only for this
    // deployment's own hosts: Connect sends each sign-in back to the address
    // it started on. Better Auth also trusts these hosts as origins.
    baseURL: { allowedHosts: authAllowedHosts(process.env), protocol: authProtocol(process.env) },
    plugins: connector ? [genericOAuth({ config: [googleThroughConnect(connector)] })] : [],
    // A sign-in that fails with no error address of its own (the Google
    // button always passes one) comes back to the sign-in page on the address
    // it was on, which explains `?error=` codes, rather than Better Auth's
    // built-in error page.
    onAPIError: { errorURL: "/sign-in" },
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    // No passwords: people sign in with Google.
    emailAndPassword: { enabled: false },
    account: {
      accountLinking: {
        // A Google sign-in for an existing member's email but a different
        // Google account (`sub`) is refused rather than linked: identity is
        // the Google account the member first signed in with. Someone whose
        // Google account was deleted and re-created is removed and
        // re-invited by the owner (the stakeholder's decision).
        disableImplicitLinking: true,
      },
      // Connect always asks for `offline_access`, so each account row holds a
      // refresh token the app never uses.
      encryptOAuthTokens: true,
    },
    user: {
      additionalFields: {
        // Server-only: `input: false` makes every client endpoint refuse a
        // `role` in its body, and keeps it out of what a provider profile can
        // set. Only the before-create hook below decides it.
        //
        // The default is required: Better Auth parses a new OAuth user's
        // fields before any hook runs and refuses a required field with no
        // value (MISSING_FIELD). The hook then replaces it with the real role.
        role: {
          type: [...userRoles],
          required: true,
          input: false,
          defaultValue: "member" satisfies Role,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // The single choke point for invite-only sign-up: every way of
          // creating a user, Google included, goes through here. Throwing
          // stops the insert, so a refused sign-in writes no row. The OAuth
          // callback redirects with the error code (`NOT_INVITED` or
          // `EMAIL_NOT_VERIFIED`) for the sign-in page to explain.
          before: async (user) => {
            if (user.emailVerified !== true) {
              throw new APIError("FORBIDDEN", {
                code: "EMAIL_NOT_VERIFIED",
                message: "This account's email address has not been verified.",
              });
            }
            const role = await signUpRole(user.email, db);
            if (!role) {
              throw new APIError("FORBIDDEN", {
                code: "NOT_INVITED",
                message: "This account hasn't been invited.",
              });
            }
            // Written with the row itself, whatever the caller passed.
            return { data: { role } };
          },
          // Runs once the row exists (for Google, once the account is linked
          // too): the owner gets the family row, a member's invitation is
          // marked accepted. The display name is left as the provider gave
          // it; the invitation's name is only a label.
          //
          // If the invitation was cancelled while this person was signing in,
          // completeSignUp deletes the new user (and their linked account)
          // and the sign-in is refused before any session is created.
          after: async (user) => {
            const kept = await completeSignUp(
              { id: user.id, email: user.email, role: user.role as Role },
              db,
            );
            if (!kept) {
              throw new APIError("FORBIDDEN", {
                code: "NOT_INVITED",
                message: "This account hasn't been invited.",
              });
            }
          },
        },
      },
    },
    session: {
      expiresIn: SESSION_MAX_AGE_SECONDS,
      updateAge: SESSION_REFRESH_SECONDS,
      // Every request looks the session up in the database, so removing a
      // member takes effect on their very next request.
      cookieCache: { enabled: false },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * The configured instance, kept at module scope rather than on globalThis so
 * that editing this file in `next dev` rebuilds it on the next request. The
 * database connection underneath is the long-lived part, and getDb() already
 * keeps that on globalThis. Under `next start` this module is evaluated once,
 * so there is one instance per server process. In `next dev`, an edit gives
 * each route that imports this module its own fresh instance, all sharing the
 * one database connection.
 */
let cached: { db: Db; auth: Auth } | undefined;

/** Returns the shared Better Auth instance, creating it on first call. */
export async function getAuth(): Promise<Auth> {
  // Always go through getDb() first: inside Next.js it awaits connection(),
  // which makes every caller request-time, not just the first one.
  const db = await getDb();
  if (cached?.db !== db) {
    // betterAuth() is synchronous, so there is no promise to cache and no
    // window where a half-built instance could be shared. If authSecret()
    // throws, nothing is cached and the next call tries again.
    cached = { db, auth: createAuth(db) };
  }
  return cached.auth;
}
