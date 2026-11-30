/**
 * The sign-in gate's decisions, as pure functions of the environment.
 *
 * Kept apart from src/lib/member.ts, with no Better Auth, database or
 * Next.js request APIs, so checks can call them with any environment.
 */

type Env = Readonly<Record<string, string | undefined>>;

/**
 * How the app decides who is signed in:
 *   "dev-owner"  not production and no Google connector: everyone is the
 *                built-in dev owner, so `npm run dev` needs no setup;
 *   "sign-in"    a Better Auth session is required;
 *   "closed"     production with the connector, BETTER_AUTH_SECRET or an
 *                allowed host missing: nothing is accessible until the
 *                configuration is complete.
 *
 * NODE_ENV is checked first, before any sign-in configuration is read, so a
 * production build can never reach the dev owner whatever else is set.
 */
export type GateMode = "dev-owner" | "sign-in" | "closed";

function isSet(value: string | undefined): boolean {
  return Boolean(value?.trim());
}

/** The Vercel Connect connector for Google sign-in (its UID or `scl_` key), or null. */
export function googleConnector(env: Env): string | null {
  return env.VERCEL_CONNECT_GOOGLE?.trim() || null;
}

/** The host of an https URL or bare host name, or null for anything else. */
function httpsHost(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== "https:") return null;
    // Better Auth reads `*` and `?` in an allowed host as wildcards.
    return /[*?]/.test(url.host) ? null : url.host;
  } catch {
    return null;
  }
}

/**
 * The hosts Better Auth accepts requests on, from the environment alone
 * (never the request): sign-in starts, and Connect returns, only on these.
 *   - Production (VERCEL_ENV=production): the hosts of BETTER_AUTH_URL and
 *     VERCEL_PROJECT_PRODUCTION_URL, but none at all unless BETTER_AUTH_URL
 *     is a valid https URL. Vercel always sets VERCEL_PROJECT_PRODUCTION_URL,
 *     so without that rule production could never fail closed.
 *   - Preview: this deployment's VERCEL_URL and VERCEL_BRANCH_URL.
 *   - Outside NODE_ENV=production: also localhost and 127.0.0.1, any port.
 * Never a wildcard, and never a preview host in production.
 */
export function authAllowedHosts(env: Env): string[] {
  const hosts = new Set<string>();
  if (env.VERCEL_ENV === "production") {
    const configured = httpsHost(env.BETTER_AUTH_URL);
    if (configured) {
      hosts.add(configured);
      const vercel = httpsHost(env.VERCEL_PROJECT_PRODUCTION_URL);
      if (vercel) hosts.add(vercel);
    }
  }
  if (env.VERCEL_ENV === "preview") {
    for (const value of [env.VERCEL_URL, env.VERCEL_BRANCH_URL]) {
      const host = httpsHost(value);
      if (host) hosts.add(host);
    }
  }
  if (env.NODE_ENV !== "production") {
    hosts.add("localhost:*");
    hosts.add("127.0.0.1:*");
  }
  return [...hosts];
}

/**
 * "https" on a Vercel production or preview build, so the deployed hosts are
 * never trusted over http. Anywhere else "auto" (from the request): a fixed
 * "https" would break sign-in on http://localhost.
 */
export function authProtocol(env: Env): "https" | "auto" {
  return env.NODE_ENV === "production" && (env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview")
    ? "https"
    : "auto";
}

export function gateMode(env: Env): GateMode {
  if (env.NODE_ENV === "production") {
    return googleConnector(env) && isSet(env.BETTER_AUTH_SECRET) && authAllowedHosts(env).length > 0
      ? "sign-in"
      : "closed";
  }
  return googleConnector(env) ? "sign-in" : "dev-owner";
}

/** True only outside production with no Google connector configured. */
export function devOwnerAllowed(env: Env): boolean {
  return gateMode(env) === "dev-owner";
}

/** Where signed-out visitors are sent. */
export const SIGN_IN_PATH = "/sign-in";

/**
 * Only allow redirecting back to a path on this site. Rejects anything a
 * browser could read as another host: `//evil.example`, `/\evil.example`
 * (browsers treat `\` as `/`), absolute URLs, and control characters. The
 * URL parse against a fixed origin is the final word. The sign-in page itself
 * is never a destination, so a `next` cannot loop back to it.
 */
export function safeReturnPath(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//")) return "/";
  try {
    // Check the raw and the once-decoded form so `%5C` cannot smuggle a backslash.
    const unsafe = /[\\\u0000-\u001f\u007f]/;
    if (unsafe.test(next) || unsafe.test(decodeURIComponent(next))) return "/";
    const url = new URL(next, "http://x");
    if (url.origin !== "http://x" || url.pathname + url.search + url.hash !== next) return "/";
    if (url.pathname === SIGN_IN_PATH || url.pathname.startsWith(`${SIGN_IN_PATH}/`)) return "/";
  } catch {
    return "/";
  }
  return next;
}
