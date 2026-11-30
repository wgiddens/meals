/**
 * Proves the sign-in library fits this app's database layer: build the Better
 * Auth instance on top of getDb(), then create a user and a session, read the
 * session back, and delete the user (which must take the session with it).
 * It also checks the configuration the spec promises: password sign-up is
 * refused, sessions last 400 days and renew on use, the cookie cache is off,
 * getAuth() stays request-time (it awaits connection() on every call), and in
 * production a missing BETTER_AUTH_SECRET makes getAuth() fail.
 *
 * And the family rules from src/lib/family.ts as Better Auth enforces them:
 * only OWNER_EMAIL (while there is no owner) or a pending invitation can
 * create a user, only with a verified email; the owner and member roles; the
 * owner-only actions; `role` cannot be set through the client API; and
 * removing a member removes their sessions, accounts and row.
 *
 * And the proxy (src/proxy.ts) as the gate: it looks the session up, so a
 * member gets through while a forged cookie or a removed member's cookie is
 * redirected to sign-in (pages) or gets 401 (API routes).
 *
 * And Google sign-in through Vercel Connect (src/lib/auth.ts): in a child
 * process with two deployments (a preview and production, each with its own
 * temporary PGlite), a fake Vercel OIDC token and Connect's token and
 * userinfo endpoints stubbed, full sign-ins follow the family rules, start
 * and return only on each deployment's own hosts, store encrypted tokens,
 * and never log Connect's vendor detail; ID-token sign-in and the old OAuth
 * proxy's hand-back paths are refused. No network is used.
 *
 *   npm run check:auth
 *
 * By default this runs against a throwaway embedded database (PGlite). To run
 * the same checks against a real Postgres server, such as a Neon branch, set
 * CHECK_AUTH_DATABASE_URL; migrations are applied to it first. Never point it
 * at production: it writes and deletes a test user.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

/**
 * Set only in the child process that checks the production secret guard. The
 * child is a fresh process so nothing is cached, and runs with
 * NODE_ENV=production and no BETTER_AUTH_SECRET.
 */
const PRODUCTION_CHILD = process.env.CHECK_AUTH_PRODUCTION_CHILD === "1";
/** Set only in the child process that checks Google sign-in through Vercel Connect (always PGlite). */
const CONNECT_CHILD = process.env.CHECK_AUTH_CONNECT_CHILD === "1";

const realUrl = CONNECT_CHILD ? undefined : process.env.CHECK_AUTH_DATABASE_URL;
if (realUrl) {
  process.env.DATABASE_URL = realUrl;
} else {
  // Each process (this one and the production child) makes its own directory,
  // since two processes cannot share one PGlite directory, and removes it on
  // the way out however it exits.
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "meals-auth-"));
  process.env.PGLITE_DATA_DIR = dataDir;
  process.on("exit", () => fs.rmSync(dataDir, { recursive: true, force: true }));
  delete process.env.DATABASE_URL;
}
// The checks must not depend on any sign-in configuration being present.
for (const name of ["BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "VERCEL_CONNECT_GOOGLE", "VERCEL_OIDC_TOKEN", "VERCEL_OIDC_TOKEN_FILE", "VERCEL_ENV", "NEXT_RUNTIME"]) {
  delete process.env[name];
}
// Unique per run, so a real Postgres that already holds an owner from an
// earlier run is detected rather than silently reused.
const RUN = Date.now().toString(36);
const OWNER_EMAIL = `owner-${RUN}@example.com`;
process.env.OWNER_EMAIL = OWNER_EMAIL;

/** Child mode: getAuth() must reject, every time, without a secret. */
async function productionChild() {
  if (process.env.NODE_ENV !== "production") throw new Error("child expects NODE_ENV=production");
  const { getAuth } = await import("@/lib/auth");
  for (const attempt of [1, 2]) {
    const outcome = await getAuth().then(
      () => "resolved",
      (err: unknown) => (err instanceof Error ? err.message : String(err)),
    );
    if (!outcome.includes("BETTER_AUTH_SECRET")) {
      console.error(`attempt ${attempt}: expected a BETTER_AUTH_SECRET error, got: ${outcome}`);
      process.exit(1);
    }
  }
  console.log("getAuth() rejected twice without BETTER_AUTH_SECRET");
  process.exit(0);
}

/**
 * Child mode: Google sign-in through Vercel Connect end to end, through
 * Better Auth's real handler and our own getAuth(). Two deployments, each
 * its own instance and PGlite database: a preview and production. Only
 * Connect's token and userinfo endpoints are stubbed, and the Vercel OIDC
 * token is a fixed fake, so nothing reaches the network.
 */
async function connectChild() {
  const assert = (cond: unknown, msg: string) => {
    if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
    console.log(`ok - ${msg}`);
  };
  const CONNECTOR = "oauth/meals-google-check";
  const PREVIEW_HOST = "meals-git-feature-fam.vercel.app";
  const PREVIEW_DEPLOYMENT_HOST = "meals-abc123-fam.vercel.app";
  const PROD_HOST = "meals.example.com";
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const OIDC = `${b64({ alg: "RS256" })}.${b64({ owner_id: "team_check", project_id: "prj_check", environment: "preview", exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
  const preview = {
    NODE_ENV: "production",
    BETTER_AUTH_SECRET: "check-auth-preview-secret-0123456789ab",
    VERCEL_CONNECT_GOOGLE: CONNECTOR,
    VERCEL_OIDC_TOKEN: OIDC,
    OWNER_EMAIL,
    VERCEL_ENV: "preview",
    VERCEL_URL: PREVIEW_DEPLOYMENT_HOST,
    VERCEL_BRANCH_URL: PREVIEW_HOST,
    BETTER_AUTH_URL: undefined,
    VERCEL_PROJECT_PRODUCTION_URL: "meals-fam.vercel.app",
  };
  const deployments = {
    preview,
    production: {
      ...preview,
      BETTER_AUTH_SECRET: "check-auth-production-secret-0123456789",
      BETTER_AUTH_URL: `https://${PROD_HOST}`,
      VERCEL_ENV: "production",
      VERCEL_URL: "meals-prd123-fam.vercel.app",
      VERCEL_BRANCH_URL: "meals-git-main-fam.vercel.app",
    },
  };
  type Name = keyof typeof deployments;
  const applyEnv = (name: Name) => {
    for (const [key, value] of Object.entries(deployments[name])) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };

  const { getAuth } = await import("@/lib/auth");
  const { getDb, schema } = await import("@/db");
  const family = await import("@/lib/family");
  const { eq } = await import("drizzle-orm");

  // Connect: the code is base64url JSON of the profile userinfo returns, or
  // "fail" for an exchange Connect refuses.
  const VENDOR_DETAIL = "vendor-detail-that-must-not-be-logged";
  const tokenRequests: { authorization: string | null; body: URLSearchParams }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const json = (body: object, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url === "https://connect.vercel.com/oauth/token") {
      const body = new URLSearchParams(String(init?.body));
      tokenRequests.push({ authorization: new Headers(init?.headers).get("authorization"), body });
      const code = body.get("code") ?? "";
      if (code === "fail") return json({ error: { code: "invalid_grant", message: "refused" }, vendor: { detail: VENDOR_DETAIL } }, 400);
      return json({ access_token: `at.${code}`, refresh_token: `rt.${code}`, token_type: "Bearer", expires_in: 3600 });
    }
    if (url === "https://connect.vercel.com/oauth/userinfo") {
      const token = new Headers(init?.headers).get("authorization")?.replace(/^Bearer at\./, "") ?? "";
      return json(JSON.parse(Buffer.from(token, "base64url").toString()));
    }
    throw new Error(`unexpected network call in checks: ${url}`);
  }) as typeof fetch;

  const instances = {} as Record<Name, { auth: Awaited<ReturnType<typeof getAuth>>; db: Awaited<ReturnType<typeof getDb>> }>;
  for (const name of Object.keys(deployments) as Name[]) {
    applyEnv(name);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `meals-auth-connect-${name}-`));
    process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
    process.env.PGLITE_DATA_DIR = dir;
    globalThis.__mealsDb = undefined;
    const db = await getDb();
    instances[name] = { auth: await getAuth(), db };
  }

  // One cookie jar per browser and host.
  const jars = new Map<string, Map<string, string>>();
  const call = async (name: Name, url: string, init: RequestInit = {}, browser = "person") => {
    applyEnv(name);
    const key = `${browser}|${new URL(url).host}`;
    const jar = jars.get(key) ?? new Map<string, string>();
    const headers = new Headers(init.headers);
    headers.set("host", new URL(url).host);
    if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const res = await instances[name].auth.handler(new Request(url, { ...init, headers, redirect: "manual" }));
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      if (/max-age=0/i.test(c)) jar.delete(pair.slice(0, i));
      else jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    jars.set(key, jar);
    return res;
  };
  const startSignIn = (name: Name, host: string, browser = "person") => {
    const base = `https://${host}`;
    return call(name, `${base}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ provider: "google", callbackURL: `${base}/plan`, errorCallbackURL: `${base}/sign-in` }),
    }, browser);
  };
  const authorizeURL = async (name: Name, host: string, browser = "person") =>
    new URL(((await (await startSignIn(name, host, browser)).json()) as { url: string }).url);
  /** A whole sign-in: start it, then come back from Connect with `code`. Returns where it lands. */
  const signIn = async (name: Name, host: string, profile: object | "fail", browser = "person") => {
    const connect = await authorizeURL(name, host, browser);
    const code = profile === "fail" ? "fail" : b64(profile);
    const back = `${connect.searchParams.get("redirect_uri")}?code=${code}&state=${encodeURIComponent(connect.searchParams.get("state")!)}`;
    const res = await call(name, back, {}, browser);
    return res.headers.get("location") ?? `(status ${res.status})`;
  };
  const profile = (email: string, sub: string, extra: object = { email_verified: true }) => ({ sub, email, name: "Test", ...extra });
  const users = async (email: string) =>
    instances.preview.db.select().from(schema.user).where(eq(schema.user.email, email));

  // ---- Exactly one Google provider, Connect's -----------------------------
  const ctx = await instances.preview.auth.$context;
  const googles = ctx.socialProviders.filter((p) => p.id === "google");
  assert(
    googles.length === 1 && !("socialProviders" in ctx.options),
    "the only `google` provider is Connect's generic one; no built-in Google provider is configured",
  );

  // ---- The authorize step, on each of the preview's own addresses ----------
  for (const host of [PREVIEW_HOST, PREVIEW_DEPLOYMENT_HOST]) {
    const connect = await authorizeURL("preview", host);
    assert(
      connect.origin + connect.pathname === "https://connect.vercel.com/oauth/authorize" &&
        connect.searchParams.get("client_id") === CONNECTOR &&
        connect.searchParams.get("code_challenge_method") === "S256" &&
        Boolean(connect.searchParams.get("code_challenge")) &&
        connect.searchParams.get("redirect_uri") === `https://${host}/api/auth/callback/google`,
      `sign-in started on ${host} goes to Connect with the connector, PKCE and a callback on ${host} itself`,
    );
  }
  const scoped = await authorizeURL("preview", PREVIEW_HOST);
  assert(
    scoped.searchParams.get("teamId") === "team_check" &&
      scoped.searchParams.get("projectId") === "prj_check" &&
      scoped.searchParams.get("environment") === "preview",
    "the authorize step names this deployment's team, project and environment from its OIDC token",
  );

  // ---- Who gets in ---------------------------------------------------------
  const ownerSub = "111111111111111111111";
  const ownerLanding = await signIn("preview", PREVIEW_HOST, profile(OWNER_EMAIL, ownerSub));
  const [owner] = await users(OWNER_EMAIL);
  assert(
    ownerLanding === `https://${PREVIEW_HOST}/plan` && owner?.role === "owner",
    `OWNER_EMAIL signs in through Connect and becomes the owner (landed on ${ownerLanding})`,
  );
  const tokenRequest = tokenRequests.at(-1)!;
  assert(
    tokenRequest.authorization === `Basic ${btoa(`${encodeURIComponent(CONNECTOR)}:${encodeURIComponent(OIDC)}`)}` &&
      Boolean(tokenRequest.body.get("code_verifier")) &&
      tokenRequest.body.get("redirect_uri") === `https://${PREVIEW_HOST}/api/auth/callback/google`,
    "the code exchange authenticates with the connector and OIDC token, and sends the code verifier and the same callback",
  );
  const [ownerAccount] = await instances.preview.db.select().from(schema.account).where(eq(schema.account.userId, owner.id));
  assert(
    ownerAccount?.providerId === "google" && ownerAccount.accountId === ownerSub,
    "the account row keeps the provider id `google` and Google's `sub` as its id",
  );
  assert(
    Boolean(ownerAccount.accessToken) &&
      !ownerAccount.accessToken!.startsWith("at.") &&
      Boolean(ownerAccount.refreshToken) &&
      !ownerAccount.refreshToken!.startsWith("rt."),
    "the stored Connect tokens are encrypted, not what Connect returned",
  );

  const again = await signIn("preview", PREVIEW_DEPLOYMENT_HOST, profile(OWNER_EMAIL, ownerSub), "second-browser");
  assert(
    again === `https://${PREVIEW_DEPLOYMENT_HOST}/plan` &&
      (await users(OWNER_EMAIL)).length === 1 &&
      (await instances.preview.db.select().from(schema.account).where(eq(schema.account.userId, owner.id))).length === 1,
    `the same Google account signing in again, on the per-deployment address, reaches the same account (landed on ${again})`,
  );

  const memberEmail = `member-${RUN}@example.com`;
  await family.inviteMember({ id: owner.id }, { name: "Member", email: memberEmail }, instances.preview.db);
  const memberLanding = await signIn("preview", PREVIEW_HOST, profile(memberEmail, "222222222222222222222"), "member");
  assert(
    memberLanding === `https://${PREVIEW_HOST}/plan` && (await users(memberEmail))[0]?.role === "member",
    `an invited account becomes a Member (landed on ${memberLanding})`,
  );

  const refusedWith = (landing: string) => new URL(landing).searchParams.get("error");
  const strangerEmail = `stranger-${RUN}@example.com`;
  const stranger = await signIn("preview", PREVIEW_HOST, profile(strangerEmail, "333333333333333333333"), "stranger");
  assert(
    refusedWith(stranger) === "NOT_INVITED" && (await users(strangerEmail)).length === 0,
    `an uninvited account is refused with NOT_INVITED and gets no row (${stranger})`,
  );

  for (const [label, extra] of [
    ["false", { email_verified: false }],
    ["missing", {}],
  ] as const) {
    const unverifiedEmail = `unverified-${label}-${RUN}@example.com`;
    await family.inviteMember({ id: owner.id }, { name: "Unverified", email: unverifiedEmail }, instances.preview.db);
    const landing = await signIn("preview", PREVIEW_HOST, profile(unverifiedEmail, `44444444444444444444${label.length}`, extra), `unverified-${label}`);
    assert(
      refusedWith(landing) === "EMAIL_NOT_VERIFIED" && (await users(unverifiedEmail)).length === 0,
      `email_verified ${label} is refused with EMAIL_NOT_VERIFIED and gets no row (${landing})`,
    );
  }

  const otherSub = await signIn("preview", PREVIEW_HOST, profile(memberEmail, "555555555555555555555"), "impostor");
  assert(
    refusedWith(otherSub) === "account_not_linked",
    `an existing member's email from a different Google account is refused with account_not_linked (${otherSub})`,
  );

  // ---- A failed exchange: a fixed code for the sign-in page, no vendor detail in the logs
  const logged: string[] = [];
  const consoleMethods = ["log", "info", "warn", "error", "debug"] as const;
  const saved = consoleMethods.map((m) => console[m]);
  for (const m of consoleMethods) console[m] = (...args: unknown[]) => void logged.push(args.map((a) => (a instanceof Error ? `${a.message} ${JSON.stringify(a)}` : JSON.stringify(a))).join(" "));
  const failed = await signIn("preview", PREVIEW_HOST, "fail", "failing");
  consoleMethods.forEach((m, i) => (console[m] = saved[i]));
  assert(
    refusedWith(failed) === "invalid_code" && logged.some((line) => line.includes("invalid_grant")) && !logged.some((line) => line.includes(VENDOR_DETAIL)),
    `a code exchange Connect refuses comes back with invalid_code, logging its code but never its vendor detail (${failed})`,
  );

  // ---- Hosts -----------------------------------------------------------------
  const foreign = await startSignIn("preview", "evil.example").then(
    (res) => res.status,
    () => "threw",
  );
  assert(foreign === "threw" || (typeof foreign === "number" && foreign >= 400), `sign-in started on a host outside the preview's own is refused (${foreign})`);

  const production = await authorizeURL("production", PROD_HOST);
  assert(
    production.searchParams.get("redirect_uri") === `https://${PROD_HOST}/api/auth/callback/google`,
    "production's sign-in starts on BETTER_AUTH_URL's host with a callback there",
  );
  for (const host of [PREVIEW_HOST, "meals-prd123-fam.vercel.app", "evil.example"]) {
    const res = await startSignIn("production", host).then(
      (r) => r.status,
      () => "threw",
    );
    assert(res === "threw" || (typeof res === "number" && res >= 400), `production refuses a sign-in started on ${host} (${res})`);
  }

  // ---- Refused routes --------------------------------------------------------
  const idToken = await call("preview", `https://${PREVIEW_HOST}/api/auth/sign-in/social`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: `https://${PREVIEW_HOST}` },
    body: JSON.stringify({ provider: "google", idToken: { token: `${b64({ alg: "RS256" })}.${b64({ sub: "x", email: OWNER_EMAIL, email_verified: true })}.sig` } }),
  }, "id-token");
  assert(
    idToken.status >= 400 && !idToken.headers.getSetCookie().some((c) => c.includes("session_token")),
    `ID-token sign-in is refused (${idToken.status})`,
  );
  for (const name of Object.keys(deployments) as Name[]) {
    const host = name === "production" ? PROD_HOST : PREVIEW_HOST;
    for (const handBack of ["/api/auth/callback/google/oauth-proxy", "/api/auth/oauth-proxy-callback"]) {
      const res = await call(name, `https://${host}${handBack}?profile=x`, {}, "hand-back");
      assert(res.status === 404, `${name}: the old OAuth proxy hand-back ${handBack} answers 404 (${res.status})`);
    }
  }

  console.log("Vercel Connect sign-in checks passed");
  process.exit(0);
}

async function main() {
  const assert = (cond: unknown, msg: string) => {
    if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
    console.log(`ok - ${msg}`);
  };

  if (realUrl) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const client = postgres(realUrl, { max: 1 });
    await migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), "drizzle") });
    await client.end();
  }
  console.log(`database: ${realUrl ? "Postgres server (postgres-js)" : "embedded PGlite"}`);
  const { getAuth, SESSION_MAX_AGE_SECONDS } = await import("@/lib/auth");
  const family = await import("@/lib/family");
  const { getDb, schema } = await import("@/db");
  const { eq, like, sql } = await import("drizzle-orm");
  const { makeSignature } = await import("better-auth/crypto");
  const db = await getDb();

  if (realUrl) {
    const owners = await db.select().from(schema.user).where(eq(schema.user.role, "owner"));
    assert(
      owners.length === 0,
      "the database has no owner yet (point CHECK_AUTH_DATABASE_URL at an empty database)",
    );
  }

  const auth = await getAuth();
  assert((await getAuth()) === auth, "getAuth() returns the same instance on a second call");
  assert(
    !(await auth.$context).socialProviders.some((p) => p.id === "google"),
    "Google sign-in is off when VERCEL_CONNECT_GOOGLE is unset",
  );

  const ok = await auth.handler(new Request("http://localhost:3000/api/auth/ok"));
  assert(ok.status === 200, "GET /api/auth/ok answers 200 through the handler");

  const signUp = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ name: "X", email: "x@example.com", password: "long-enough-password" }),
    }),
  );
  const signUpBody = (await signUp.json().catch(() => null)) as { code?: string } | null;
  assert(
    signUp.status === 400 && signUpBody?.code === "EMAIL_PASSWORD_SIGN_UP_DISABLED",
    `email-and-password sign-up is refused with EMAIL_PASSWORD_SIGN_UP_DISABLED (got ${signUp.status} ${signUpBody?.code})`,
  );

  const ctx = await auth.$context;
  assert(
    ctx.options.session?.cookieCache?.enabled === false,
    "the session cookie cache is off",
  );
  assert(
    ctx.sessionConfig.expiresIn === 400 * 24 * 60 * 60 &&
      SESSION_MAX_AGE_SECONDS === 400 * 24 * 60 * 60,
    `sessions are configured to last 400 days (expiresIn ${ctx.sessionConfig.expiresIn}s)`,
  );

  // ---- Invite-only sign-up -------------------------------------------------
  // Sign-ups go through handleOAuthUserInfo, the function Better Auth's OAuth
  // callback calls once Google has returned the user's profile: it parses the
  // profile, creates the user (running our database hooks), links the Google
  // account and creates a session. Only the HTTP round trip to Google is
  // skipped. `emailVerified` stands in for Google's email_verified claim;
  // `extra` lands in the provider profile, as unknown claims would.
  const { handleOAuthUserInfo } = await import("better-auth/oauth2");
  const userCount = async (email: string) =>
    (await db.select().from(schema.user).where(eq(schema.user.email, email))).length;
  const errorCode = (err: unknown) =>
    (err as { body?: { code?: string } })?.body?.code ?? (err as { code?: string })?.code ?? String(err);
  const createUser = async (
    name: string,
    email: string,
    emailVerified = true,
    extra: Record<string, unknown> = {},
  ) => {
    const sub = `google-sub-${email.trim().toLowerCase()}`;
    const result = await handleOAuthUserInfo({ context: ctx } as never, {
      userInfo: { id: sub, name, email, emailVerified, ...extra },
      account: { providerId: "google", accountId: sub, accessToken: "access", scope: "openid email profile" },
      callbackURL: "/",
      source: {
        method: "oauth",
        oauth: { providerId: "google", profile: { sub, email, email_verified: emailVerified, name, ...extra } },
      },
    });
    if (result.error || !result.data) throw new Error(`OAuth sign-in failed: ${result.error}`);
    return result.data.user as typeof result.data.user & { role: string };
  };
  const refusal = (promise: Promise<unknown>) =>
    promise.then(
      () => "created",
      (err: unknown) => errorCode(err),
    );

  // With OWNER_EMAIL unset (Will's decision: it closes only the owner route),
  // nobody can sign up before there is an owner, not even the address that
  // will later be the owner.
  delete process.env.OWNER_EMAIL;
  const noOwnerEmailRefusal = await refusal(createUser("Owner", OWNER_EMAIL));
  assert(
    family.ownerEmail() === null &&
      !(await family.canSignUp(OWNER_EMAIL, db)) &&
      noOwnerEmailRefusal === "NOT_INVITED" &&
      (await userCount(OWNER_EMAIL)) === 0,
    `with OWNER_EMAIL unset and no owner, canSignUp is false and Google sign-up is refused with no row (got ${noOwnerEmailRefusal})`,
  );
  process.env.OWNER_EMAIL = OWNER_EMAIL;

  const stranger = `stranger-${RUN}@example.com`;
  assert(!(await family.canSignUp(stranger, db)), "canSignUp is false for an email that is neither owner nor invited");
  const strangerRefusal = await refusal(createUser("Stranger", stranger));
  assert(
    strangerRefusal === "NOT_INVITED" && (await userCount(stranger)) === 0,
    `creating an uninvited user is refused with NOT_INVITED and writes no row (got ${strangerRefusal})`,
  );

  assert(
    await family.canSignUp(`  ${OWNER_EMAIL.toUpperCase()} `, db),
    "canSignUp is true for OWNER_EMAIL while there is no owner, compared case-insensitively",
  );
  const unverifiedRefusal = await refusal(createUser("Owner", OWNER_EMAIL, false));
  assert(
    unverifiedRefusal === "EMAIL_NOT_VERIFIED" && (await userCount(OWNER_EMAIL)) === 0,
    `the owner email is refused when the provider did not verify it, and no row is written (got ${unverifiedRefusal})`,
  );

  // A profile claiming "member" still gets "owner": only the hook decides.
  const owner = await createUser("Will (Google)", OWNER_EMAIL.toUpperCase(), true, { role: "member" });
  assert(
    owner?.role === "owner" && owner.email === OWNER_EMAIL,
    `the owner email becomes the owner through Google sign-up, stored lower-case (got ${owner?.role} ${owner?.email})`,
  );
  let overview = await family.listFamily(db);
  assert(overview.name === "Our family", `creating the owner creates the family "Our family" (got ${overview.name})`);
  const [familyRow] = await db.select().from(schema.family);
  assert(familyRow?.id === 1 && familyRow.name === "Our family", "the family row exists");

  assert(!(await family.canSignUp(OWNER_EMAIL, db)), "once there is an owner, canSignUp(OWNER_EMAIL) is false");
  const ownerAccounts = await db.select().from(schema.account).where(eq(schema.account.userId, owner.id));
  assert(
    ownerAccounts.length === 1 && ownerAccounts[0].providerId === "google",
    "the owner's Google account is linked on sign-up",
  );
  const ownerAgain = await createUser("Will again", OWNER_EMAIL);
  assert(
    ownerAgain.id === owner.id && ownerAgain.role === "owner" && (await userCount(OWNER_EMAIL)) === 1,
    "signing in with Google again reaches the same owner and creates no second account",
  );
  // Implicit account linking is off: the owner's email from a different
  // Google account (another `sub`) is refused, not linked to the owner.
  const otherSub = `google-sub-other-${RUN}`;
  const otherGoogle = await handleOAuthUserInfo({ context: ctx } as never, {
    userInfo: { id: otherSub, name: "Will", email: OWNER_EMAIL, emailVerified: true },
    account: { providerId: "google", accountId: otherSub, accessToken: "access", scope: "openid email profile" },
    callbackURL: "/",
    source: { method: "oauth", oauth: { providerId: "google", profile: { sub: otherSub, email: OWNER_EMAIL, email_verified: true } } },
  }).catch((err: unknown) => ({ error: errorCode(err), data: null }));
  const ownerAccountsAfter = await db.select().from(schema.account).where(eq(schema.account.userId, owner.id));
  assert(
    otherGoogle.error === "account not linked" && !otherGoogle.data && ownerAccountsAfter.length === 1 &&
      ownerAccountsAfter[0].accountId === `google-sub-${OWNER_EMAIL}`,
    `the owner's email from a different Google account (sub) is refused and not linked (got ${otherGoogle.error})`,
  );
  assert(
    (await createUser("Will", OWNER_EMAIL)).id === owner.id,
    "the owner's own Google account (same sub) still signs in",
  );
  const nextOwnerEmail = `next-owner-${RUN}@example.com`;
  process.env.OWNER_EMAIL = nextOwnerEmail;
  const changedOwnerRefusal = await refusal(createUser("Usurper", nextOwnerEmail));
  assert(
    !(await family.canSignUp(nextOwnerEmail, db)) &&
      changedOwnerRefusal === "NOT_INVITED" &&
      (await userCount(nextOwnerEmail)) === 0,
    `changing OWNER_EMAIL after the owner exists grants nothing (got ${changedOwnerRefusal})`,
  );
  process.env.OWNER_EMAIL = OWNER_EMAIL;
  const directSecondOwner = await db
    .insert(schema.user)
    .values({ id: `x-${RUN}`, name: "X", email: `x-${RUN}@example.com`, role: "owner" })
    .then(
      () => "inserted",
      () => "refused",
    );
  assert(directSecondOwner === "refused", "the database itself refuses a second owner row");

  // Once there is an owner, OWNER_EMAIL can be unset and invitations still work.
  delete process.env.OWNER_EMAIL;
  const unsetEmail = `unset-owner-email-${RUN}@example.com`;
  await family.inviteMember(owner, { name: "Unset", email: unsetEmail }, db);
  const unsetMember = await createUser("Unset (Google)", unsetEmail).then(
    (u) => u,
    (err: unknown) => errorCode(err),
  );
  const unsetOutcome = typeof unsetMember === "string" ? unsetMember : unsetMember.role;
  assert(
    unsetOutcome === "member",
    `with OWNER_EMAIL unset after the owner exists, an invitation still lets someone sign up (got ${unsetOutcome})`,
  );
  if (typeof unsetMember !== "string") await family.removeMember(owner, unsetMember.id, db);
  process.env.OWNER_EMAIL = OWNER_EMAIL;

  // ---- Invitations -----------------------------------------------------------
  const memberEmail = `member-${RUN}@example.com`;
  const invitation = await family.inviteMember(
    owner,
    { name: "Shannon", email: `  ${memberEmail.toUpperCase()} ` },
    db,
  );
  assert(invitation.email === memberEmail, "an invitation stores its email lower-case");
  overview = await family.listFamily(db);
  assert(
    overview.invitations.some((i) => i.id === invitation.id && i.name === "Shannon" && i.invitedBy === owner.id),
    "the pending invitation is listed with its name and who invited them",
  );
  const familyError = (promise: Promise<unknown>) =>
    promise.then(
      () => "allowed",
      (err: unknown) => (err instanceof family.FamilyError ? err.code : `unexpected: ${String(err)}`),
    );
  const duplicate = await familyError(family.inviteMember(owner, { name: "Again", email: memberEmail }, db));
  assert(duplicate === "ALREADY_INVITED", `inviting an already-pending email is refused (got ${duplicate})`);
  const existing = await familyError(family.inviteMember(owner, { name: "Me", email: OWNER_EMAIL }, db));
  assert(existing === "ALREADY_MEMBER", `inviting an existing member is refused (got ${existing})`);
  const pendingIndex = await db
    .insert(schema.invitations)
    .values({ name: "Twin", email: memberEmail, invitedBy: owner.id })
    .then(
      () => "inserted",
      () => "refused",
    );
  assert(pendingIndex === "refused", "the database allows at most one pending invitation per email");

  assert(await family.canSignUp(memberEmail.toUpperCase(), db), "canSignUp is true for an invited email");
  const memberUnverified = await refusal(createUser("Shannon", memberEmail, false));
  assert(
    memberUnverified === "EMAIL_NOT_VERIFIED" && (await userCount(memberEmail)) === 0,
    `an invited email is refused when the provider did not verify it (got ${memberUnverified})`,
  );
  const member = await createUser("Shannon G. (Google)", memberEmail, true, { role: "owner" });
  assert(
    member?.role === "member",
    `an invited email becomes a member through Google sign-up, even with a role claim in the profile (got ${member?.role})`,
  );
  assert(
    member.name === "Shannon G. (Google)",
    "the member's display name comes from their profile, not the invitation",
  );
  const [accepted] = await db
    .select()
    .from(schema.invitations)
    .where(eq(schema.invitations.id, invitation.id));
  assert(accepted?.state === "accepted", `the invitation becomes accepted (got ${accepted?.state})`);
  assert(!(await family.canSignUp(memberEmail, db)), "an accepted invitation does not allow another sign-up");

  // Better Auth's server-side createUser runs the same hook: a role passed by
  // the caller is replaced too.
  const directEmail = `direct-${RUN}@example.com`;
  await family.inviteMember(owner, { name: "Direct", email: directEmail }, db);
  const direct = await ctx.internalAdapter.createUser(
    { name: "Direct", email: directEmail, emailVerified: true, role: "owner" },
    { method: "oauth", oauth: { providerId: "google" } },
  );
  assert(direct?.role === "member", `createUser with role "owner" still makes a member (got ${direct?.role})`);
  await family.removeMember(owner, direct.id, db);

  // An invitation cancelled while its invitee is mid-sign-in: the before-create
  // check has passed, then the owner cancels. Simulated by cancelling while
  // Better Auth links the Google account, which happens between the user
  // insert and the after-create hook.
  const raceEmail = `race-${RUN}@example.com`;
  const raceInvite = await family.inviteMember(owner, { name: "Race", email: raceEmail }, db);
  const realCreateAccount = ctx.internalAdapter.createAccount;
  ctx.internalAdapter.createAccount = async (...args) => {
    await family.cancelInvitation(owner, raceInvite.id, db);
    return realCreateAccount(...args);
  };
  let raceOutcome: string;
  try {
    raceOutcome = await refusal(createUser("Race", raceEmail));
  } finally {
    ctx.internalAdapter.createAccount = realCreateAccount;
  }
  const raceAccounts = await db
    .select()
    .from(schema.account)
    .where(eq(schema.account.accountId, `google-sub-${raceEmail}`));
  assert(
    raceOutcome === "NOT_INVITED" && (await userCount(raceEmail)) === 0 && raceAccounts.length === 0,
    `an invitation cancelled mid-sign-in refuses the sign-in and leaves no user or account (got ${raceOutcome})`,
  );

  // ---- Owner-only actions ----------------------------------------------------
  const laterEmail = `later-${RUN}@example.com`;
  const later = await family.inviteMember(owner, { name: "Later", email: laterEmail }, db);
  for (const [label, attempt] of [
    ["inviteMember", () => family.inviteMember(member, { name: "Friend", email: `friend-${RUN}@example.com` }, db)],
    ["cancelInvitation", () => family.cancelInvitation(member, later.id, db)],
    ["removeMember", () => family.removeMember(member, member.id, db)],
    ["renameFamily", () => family.renameFamily(member, "Mine now", db)],
  ] as const) {
    const outcome = await familyError(attempt());
    assert(outcome === "NOT_OWNER", `${label} refuses a member who is not the owner (got ${outcome})`);
  }
  const ghost = await familyError(family.renameFamily({ id: "no-such-user" }, "Ghost", db));
  assert(ghost === "NOT_OWNER", `an actor who is not in the family is refused (got ${ghost})`);

  await family.cancelInvitation(owner, later.id, db);
  assert(!(await family.canSignUp(laterEmail, db)), "a cancelled invitation no longer allows sign-up");
  const cancelAgain = await familyError(family.cancelInvitation(owner, later.id, db));
  assert(cancelAgain === "INVITATION_NOT_FOUND", `cancelling twice is refused (got ${cancelAgain})`);
  const reinvite = await family.inviteMember(owner, { name: "Later", email: laterEmail }, db);
  assert(reinvite.id !== later.id, "a cancelled email can be invited again");
  await family.cancelInvitation(owner, reinvite.id, db);

  await family.renameFamily(owner, "  The Giddens  ", db);
  overview = await family.listFamily(db);
  assert(overview.name === "The Giddens", "the owner can rename the family");
  assert(
    overview.members[0]?.id === owner.id &&
      overview.members.some((m) => m.id === member.id && m.role === "member" && m.email === memberEmail) &&
      overview.invitations.every((i) => i.email !== memberEmail && i.email !== laterEmail),
    "listFamily shows the owner first, the member, and only pending invitations",
  );
  const removeOwner = await familyError(family.removeMember(owner, owner.id, db));
  assert(removeOwner === "CANNOT_REMOVE_OWNER", `the owner cannot remove themselves (got ${removeOwner})`);

  // ---- Sessions (on the member) ------------------------------------------------
  const email = memberEmail;
  const created = member;
  const session = await ctx.internalAdapter.createSession(created.id);
  assert(session.token, "a session row can be created");
  const days = (session.expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
  assert(
    Math.abs(days - SESSION_MAX_AGE_SECONDS / 86400) < 0.01,
    `the session expires in 400 days (got ${days.toFixed(2)})`,
  );

  const found = await ctx.internalAdapter.findSession(session.token);
  assert(found?.user.email === email, "the session reads back with its user");

  // Renew on use: pull the session's expiry back to 30 days, then read it
  // through the get-session endpoint with its signed cookie, as a browser
  // would. The row's expiry must move back out to 400 days.
  const DAY_MS = 24 * 60 * 60 * 1000;
  await db
    .update(schema.session)
    .set({ expiresAt: new Date(Date.now() + 30 * DAY_MS) })
    .where(eq(schema.session.token, session.token));
  const daysLeft = async () => {
    const [row] = await db
      .select({ expiresAt: schema.session.expiresAt })
      .from(schema.session)
      .where(eq(schema.session.token, session.token));
    return (row.expiresAt.getTime() - Date.now()) / DAY_MS;
  };
  const backdated = await daysLeft();
  assert(Math.abs(backdated - 30) < 0.01, `the session row is backdated to 30 days (got ${backdated.toFixed(2)})`);
  const signed = `${session.token}.${await makeSignature(session.token, ctx.secret)}`;
  const cookie = `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(signed)}`;
  const getSession = await auth.handler(
    new Request("http://localhost:3000/api/auth/get-session", { headers: { cookie } }),
  );
  const getSessionBody = (await getSession.json().catch(() => null)) as {
    user?: { email?: string; role?: string };
  } | null;
  assert(
    getSession.status === 200 && getSessionBody?.user?.email === email,
    "get-session accepts the signed session cookie",
  );
  assert(getSessionBody?.user?.role === "member", "the session's user carries their role");
  // ---- getAuth() is request-time -----------------------------------------------------
  // Inside Next.js, getDb() awaits connection() so whatever follows is
  // per-request. getAuth() must do that on every call, not only the first
  // (when it builds the instance). Stub connection() before getDb() first
  // imports next/server, and count.
  const nextServer = createRequire(import.meta.url)("next/server") as { connection: () => Promise<void> };
  const realConnection = nextServer.connection;
  let connectionCalls = 0;
  nextServer.connection = async () => {
    connectionCalls += 1;
  };
  process.env.NEXT_RUNTIME = "nodejs";
  try {
    for (let i = 1; i <= 3; i++) {
      assert((await getAuth()) === auth, `getAuth() call ${i} under NEXT_RUNTIME returns the cached instance`);
      assert(connectionCalls === i, `getAuth() call ${i} awaited connection() (calls so far: ${connectionCalls})`);
    }
  } finally {
    delete process.env.NEXT_RUNTIME;
    nextServer.connection = realConnection;
  }

  // ---- The proxy looks the session up ------------------------------------------
  // src/proxy.ts is called directly with a NextRequest, as Next.js calls it.
  // Google is set for these calls only, so the gate is in sign-in mode and not
  // the dev-owner shortcut; the Better Auth instance is already built.
  const { proxy } = await import("@/proxy");
  const { NextRequest } = await import("next/server");
  const { memberForRequest } = await import("@/lib/member");
  const env = process.env as Record<string, string | undefined>;
  /** Runs fn with these environment variables, restoring them afterwards. */
  const withEnv = async <T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> => {
    const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, env[k]]));
    const apply = (values: Record<string, string | undefined>) => {
      for (const [k, v] of Object.entries(values)) {
        if (v === undefined) delete env[k];
        else env[k] = v;
      }
    };
    apply(vars);
    try {
      return await fn();
    } finally {
      apply(saved);
    }
  };
  const google = { VERCEL_CONNECT_GOOGLE: "oauth/check-connector" };
  const signInMode = <T>(fn: () => Promise<T>) => withEnv(google, fn);
  /** Production with Google but no BETTER_AUTH_SECRET: gateMode is "closed". */
  const closedMode = <T>(fn: () => Promise<T>) =>
    withEnv({ ...google, NODE_ENV: "production", BETTER_AUTH_SECRET: undefined }, fn);
  const callProxy = (pathname: string, cookieHeader?: string) =>
    proxy(
      new NextRequest(`http://localhost:3000${pathname}`, {
        headers: cookieHeader ? { cookie: cookieHeader, host: "localhost:3000" } : { host: "localhost:3000" },
      }),
    );
  const throughProxy = (pathname: string, cookieHeader?: string) =>
    signInMode(() =>
      proxy(
        new NextRequest(`http://localhost:3000${pathname}`, {
          headers: cookieHeader ? { cookie: cookieHeader, host: "localhost:3000" } : { host: "localhost:3000" },
        }),
      ),
    );
  /** "through", "401", or the redirect's path and query. */
  const outcomeOf = (res: Response) => {
    if (res.headers.get("x-middleware-next") === "1") return "through";
    if (res.status === 401) return "401";
    const location = res.headers.get("location");
    return location ? new URL(location).pathname + new URL(location).search : `status ${res.status}`;
  };
  const proxyOutcome = async (pathname: string, cookieHeader?: string) =>
    outcomeOf(await throughProxy(pathname, cookieHeader));
  const forged = `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${session.token}.forged-signature`)}`;
  const madeUp = `${ctx.authCookies.sessionToken.name}=made-up`;
  assert((await proxyOutcome("/plan", cookie)) === "through", "proxy: a member's session cookie gets to /plan");
  assert((await proxyOutcome("/api/import", cookie)) === "through", "proxy: a member's session cookie gets to /api/import");
  for (const [label, c] of [["no cookie", undefined], ["a forged signature", forged], ["a made-up cookie", madeUp]] as const) {
    const page = await proxyOutcome("/recipes?q=a", c);
    assert(page === "/sign-in?next=%2Frecipes%3Fq%3Da", `proxy: ${label} is redirected to sign-in from a page (got ${page})`);
    const api = await proxyOutcome("/api/plate", c);
    assert(api === "401", `proxy: ${label} gets 401 from /api/* (got ${api})`);
  }
  for (const exempt of ["/sign-in", "/api/auth/get-session", "/api/mcp", "/.well-known/oauth-protected-resource"]) {
    assert((await proxyOutcome(exempt)) === "through", `proxy: ${exempt} is reachable signed out`);
  }
  // Only the exact exempt paths are exempt, not anything that starts the same.
  for (const [lookAlike, expected] of [
    ["/api/auth", "401"],
    ["/api/authx", "401"],
    ["/api/authx/get-session", "401"],
    ["/api/mcpx", "401"],
    ["/sign-inx", "/sign-in?next=%2Fsign-inx"],
    ["/sign-in/x", "/sign-in?next=%2Fsign-in%2Fx"],
    ["/.well-knownx", "/sign-in?next=%2F.well-knownx"],
  ] as const) {
    const got = await proxyOutcome(lookAlike);
    assert(got === expected, `proxy: look-alike path ${lookAlike} is not exempt (got ${got})`);
  }

  // Production with sign-in not configured: a valid cookie gets nowhere.
  const closedPage = outcomeOf(await closedMode(() => callProxy("/plan", cookie)));
  assert(closedPage === "/sign-in?next=%2Fplan", `proxy: closed mode redirects even a valid cookie (got ${closedPage})`);
  const closedApi = outcomeOf(await closedMode(() => callProxy("/api/import", cookie)));
  assert(closedApi === "401", `proxy: closed mode answers 401 to /api/* even with a valid cookie (got ${closedApi})`);
  assert(
    (await closedMode(() => memberForRequest(new Headers({ cookie, host: "localhost:3000" })))) === null,
    "memberForRequest returns null in closed mode, even for a valid cookie",
  );

  // Renewal reaches the browser: with the session pulled back to 30 days,
  // a request through the proxy renews the row to 400 days and passes the
  // renewed cookie on.
  await db
    .update(schema.session)
    .set({ expiresAt: new Date(Date.now() + 30 * DAY_MS) })
    .where(eq(schema.session.token, session.token));
  const renewedThroughProxy = await throughProxy("/plan", cookie);
  assert(outcomeOf(renewedThroughProxy) === "through", "proxy: the backdated session still gets through");
  const proxyRenewedDays = await daysLeft();
  assert(
    Math.abs(proxyRenewedDays - 400) < 0.01,
    `proxy: the session row is renewed to 400 days (got ${proxyRenewedDays.toFixed(2)})`,
  );
  const renewedCookie = renewedThroughProxy.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${ctx.authCookies.sessionToken.name}=`));
  const maxAge = Number(/max-age=(\d+)/i.exec(renewedCookie ?? "")?.[1]);
  assert(
    renewedCookie?.includes(encodeURIComponent(signed)) && Math.abs(maxAge - SESSION_MAX_AGE_SECONDS) < 5,
    `proxy: the response sets the renewed session cookie for 400 days (got ${renewedCookie ?? "no cookie"})`,
  );
  const notRenewedAgain = await throughProxy("/plan", cookie);
  assert(
    notRenewedAgain.headers.getSetCookie().length === 0,
    "proxy: a session renewed less than a day ago sets no cookie",
  );

  const viaProxy = await signInMode(() => memberForRequest(new Headers({ cookie, host: "localhost:3000" })));
  assert(
    viaProxy?.id === member.id && viaProxy.role === "member" && viaProxy.email === email,
    "memberForRequest returns the member's id, name, email and role",
  );
  assert(
    (await signInMode(() => memberForRequest(new Headers({ cookie: forged, host: "localhost:3000" })))) === null,
    "memberForRequest returns null for a forged cookie",
  );

  const renewed = await daysLeft();
  assert(Math.abs(renewed - 400) < 0.01, `using the session renews it to 400 days (got ${renewed.toFixed(2)})`);
  const setCookie = getSession.headers.getSetCookie().join("\n");
  assert(
    setCookie.includes(ctx.authCookies.sessionToken.name) &&
      !setCookie.includes(ctx.authCookies.sessionData.name),
    "the renewed cookie is re-issued and no session-data cache cookie is set",
  );

  // ---- `role` is server-only -----------------------------------------------------
  const updateUser = (body: Record<string, unknown>) =>
    auth.handler(
      new Request("http://localhost:3000/api/auth/update-user", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie },
        body: JSON.stringify(body),
      }),
    );
  const roleOf = async (id: string) =>
    (await db.select({ role: schema.user.role }).from(schema.user).where(eq(schema.user.id, id)))[0]?.role;
  const promote = await updateUser({ role: "owner" });
  const promoteBody = (await promote.json().catch(() => null)) as { code?: string } | null;
  assert(
    promote.status === 400 && promoteBody?.code === "FIELD_NOT_ALLOWED" && (await roleOf(member.id)) === "member",
    `update-user refuses a role in its body (got ${promote.status} ${promoteBody?.code})`,
  );
  const rename = await updateUser({ name: "Shannon" });
  assert(
    rename.status === 200 && (await roleOf(member.id)) === "member",
    `update-user still works for the name, and leaves the role alone (got ${rename.status})`,
  );
  const userFields = ctx.options.user?.additionalFields?.role;
  assert(userFields?.input === false, "role is declared to Better Auth with input: false");

  // ---- Removing a member -----------------------------------------------------------
  // A stale pending invitation for someone already in the family (left behind
  // if accepting it failed) grants nothing, isn't listed, and is cancelled
  // when they are removed.
  const [stale] = await db
    .insert(schema.invitations)
    .values({ name: "Stale", email: memberEmail, invitedBy: owner.id })
    .returning();
  assert(!(await family.canSignUp(memberEmail, db)), "a pending invitation for an existing member grants nothing");
  assert(
    (await family.listFamily(db)).invitations.every((i) => i.id !== stale.id),
    "listFamily does not show a stale invitation for an existing member",
  );
  const accountsBefore = await db.select().from(schema.account).where(eq(schema.account.userId, member.id));
  assert(accountsBefore.length === 1, "the member has a linked Google account");
  await family.removeMember(owner, member.id, db);
  const accountsAfter = await db.select().from(schema.account).where(eq(schema.account.userId, member.id));
  const sessionsAfter = await db.select().from(schema.session).where(eq(schema.session.userId, member.id));
  assert(
    (await userCount(memberEmail)) === 0 && accountsAfter.length === 0 && sessionsAfter.length === 0,
    "removeMember deletes the member's sessions, linked accounts and user row",
  );
  assert(
    (await ctx.internalAdapter.findSession(session.token)) === null,
    "the removed member's session no longer resolves",
  );
  const [staleAfter] = await db.select().from(schema.invitations).where(eq(schema.invitations.id, stale.id));
  assert(staleAfter?.state === "cancelled", `removeMember cancels the member's pending invitation (got ${staleAfter?.state})`);
  const afterRemoval = await auth.handler(
    new Request("http://localhost:3000/api/auth/get-session", { headers: { cookie } }),
  );
  const afterRemovalBody = await afterRemoval.json().catch(() => "unreadable");
  assert(afterRemovalBody === null, "get-session with the removed member's cookie returns no session");
  const removedPage = await proxyOutcome("/plan", cookie);
  assert(removedPage === "/sign-in?next=%2Fplan", `proxy: the removed member's cookie is redirected to sign-in (got ${removedPage})`);
  const removedApi = await proxyOutcome("/api/import", cookie);
  assert(removedApi === "401", `proxy: the removed member's cookie gets 401 from /api/* (got ${removedApi})`);
  const comeBack = await refusal(createUser("Shannon", memberEmail));
  assert(comeBack === "NOT_INVITED", `a removed member cannot sign up again without a new invitation (got ${comeBack})`);
  const missing = await familyError(family.removeMember(owner, member.id, db));
  assert(missing === "MEMBER_NOT_FOUND", `removing someone not in the family is refused (got ${missing})`);

  // Every table that references the user must cascade, so rows in tables
  // added later go with the user row.
  const fks = (await db.execute(sql`
    select tc.table_name, rc.delete_rule
    from information_schema.referential_constraints rc
    join information_schema.table_constraints tc
      on tc.constraint_name = rc.constraint_name and tc.constraint_schema = rc.constraint_schema
    join information_schema.constraint_column_usage ccu
      on ccu.constraint_name = rc.unique_constraint_name and ccu.constraint_schema = rc.unique_constraint_schema
    where ccu.table_name = 'user' and ccu.table_schema = 'public'
  `)) as unknown;
  // postgres-js returns the rows; PGlite returns { rows }.
  type FkRow = { table_name: string; delete_rule: string };
  const fkRows: FkRow[] = Array.isArray(fks) ? fks : ((fks as { rows: FkRow[] }).rows ?? []);
  assert(
    fkRows.length >= 3 && fkRows.every((r) => r.delete_rule === "CASCADE"),
    `every foreign key to "user" is ON DELETE CASCADE (${fkRows.map((r) => `${r.table_name}:${r.delete_rule}`).join(", ")})`,
  );

  // Removing the user row directly also removes their sessions (ON DELETE CASCADE).
  const ownerSession = await ctx.internalAdapter.createSession(owner.id);
  await db.delete(schema.user).where(eq(schema.user.id, owner.id));
  assert(
    (await ctx.internalAdapter.findSession(ownerSession.token)) === null,
    "deleting a user row deletes their session",
  );
  await db.delete(schema.family);
  await db.delete(schema.user).where(like(schema.user.email, `%-${RUN}@example.com`));

  // ---- Origins and the old proxy's paths --------------------------------------
  const trustCtx = await auth.$context;
  assert(
    !trustCtx.isTrustedOrigin("https://evil.vercel.app") && !trustCtx.isTrustedOrigin("https://anything.vercel.app/x"),
    "the running instance does not trust an arbitrary *.vercel.app address",
  );
  for (const handBack of ["/api/auth/callback/google/oauth-proxy", "/api/auth/oauth-proxy-callback"]) {
    const res = await auth.handler(new Request(`http://localhost:3000${handBack}?profile=x`));
    assert(res.status === 404, `local: the old OAuth proxy hand-back ${handBack} answers 404 (${res.status})`);
  }

  // Google sign-in through Vercel Connect end to end, in its own process (it
  // needs two deployments, each with its own instance and database).
  const connectEnv: NodeJS.ProcessEnv = { ...process.env, CHECK_AUTH_CONNECT_CHILD: "1" };
  delete connectEnv.PGLITE_DATA_DIR;
  delete connectEnv.CHECK_AUTH_DATABASE_URL;
  const connectRun = spawnSync(path.join(process.cwd(), "node_modules", ".bin", "tsx"), ["--tsconfig", "tsconfig.json", process.argv[1]], {
    env: connectEnv,
    encoding: "utf8",
  });
  for (const line of connectRun.stdout.split("\n").filter((l) => l.startsWith("ok - "))) console.log(`  (connect) ${line}`);
  assert(
    connectRun.status === 0,
    `Vercel Connect: full sign-ins on a preview and production follow the family rules and each deployment's own hosts (child exit ${connectRun.status}${
      connectRun.status === 0 ? "" : `: ${(connectRun.stderr || connectRun.stdout).trim().slice(-3000)}`
    })`,
  );

  // Production with no secret must fail closed. A fresh child process, so no
  // instance is cached. On PGlite it makes its own temporary database when it
  // loads this script.
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    CHECK_AUTH_PRODUCTION_CHILD: "1",
  };
  delete childEnv.BETTER_AUTH_SECRET;
  delete childEnv.PGLITE_DATA_DIR;
  const tsx = path.join(process.cwd(), "node_modules", ".bin", "tsx");
  const child = spawnSync(tsx, ["--tsconfig", "tsconfig.json", process.argv[1]], {
    env: childEnv,
    encoding: "utf8",
  });
  assert(
    child.status === 0,
    `with NODE_ENV=production and no BETTER_AUTH_SECRET, getAuth() rejects (child exit ${child.status}${
      child.status === 0 ? "" : `: ${(child.stderr || child.stdout).trim()}`
    })`,
  );

  console.log("\nAuth foundation and family rule checks passed.");
  process.exit(0);
}

(PRODUCTION_CHILD ? productionChild() : CONNECT_CHILD ? connectChild() : main()).catch((err) => {
  console.error(err);
  process.exit(1);
});
