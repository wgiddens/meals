# Architecture

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| App | Next.js 16 (App Router, Cache Components, TypeScript) | One codebase for the UI and the server actions that write data. Deploys to Vercel in one step. |
| Styling | Tailwind CSS 4 | Small, mobile-first pages without a component library to maintain. |
| Database | Postgres via Drizzle ORM | Relational data (meals ↔ ingredients, members ↔ sessions). Drizzle gives typed queries and SQL migrations. |
| Local DB | PGlite (embedded Postgres, WASM) | `npm run dev` works with no services installed. Same SQL dialect as production, so no "works on SQLite but not Postgres" surprises. Data lives in `./data/pglite`. |
| Hosted DB | Neon Postgres through Vercel's Neon integration (any Postgres works) | The integration sets `DATABASE_URL`; every build applies migrations. Free at family scale. |
| Accounts | Better Auth (`better-auth`), Google sign-in, sessions in our own Postgres via its Drizzle adapter | No extra service, no cost, and the same tables locally and hosted. |

## Layout

```
src/
  db/
    schema.ts        Drizzle tables, enums, inferred types
    index.ts         getDb(): PGlite locally, Postgres when DATABASE_URL is set
  lib/
    meals.ts         the favourites list: list, get, add and update
    auth.ts          getAuth(): Better Auth (Google, 400-day sessions, the
                     invite-only hooks, sign-in through Vercel Connect)
    auth-client.ts   Better Auth's browser client (starts Google sign-in)
    gate.ts          gate decisions from the environment: dev owner,
                     sign-in or closed; safe return paths
    member.ts        currentMember(), requireMember(), requireOwner(),
                     the dev owner
    family.ts        family rules: who may sign up, invite, cancel, remove,
                     rename (plain functions over the database)
  proxy.ts           the sign-in gate: looks the session up on every request,
                     sends signed-out pages to /sign-in, 401s the API
  app/
    page.tsx         the favourites list
    meals/           add a meal (new/), edit one ([id]/edit/), with their
                     actions.ts
    sign-in/         "Continue with Google", refusal and not-configured states
    account/         My account: display name, sign out (+ actions.ts)
    family/          members, invitations, owner controls (+ actions.ts)
    api/auth/[...all]/route.ts  Better Auth's endpoints
  components/        GoogleSignInButton (client), FamilyControls (client),
                     MealForm (client)
drizzle/             generated SQL migrations (committed)
scripts/smoke.ts     gate decisions, Server Action guards and the dev owner, on a temp DB
scripts/check-auth.ts    sign-in foundation, the gate and Connect sign-in
scripts/check-accounts.ts  the account rules, one section per criterion
scripts/migrate-if-configured.mjs  build step: migrate when DATABASE_URL is set
docs/                this file, DEPLOY.md and PRODUCT.md
```

## Data model

```
meals (name, effort=quick|normal|pick-up) ──< meal_ingredients (position, line)

user (role=owner|member) ──< session, account (Google), invitations.invited_by
family (one row: name)       invitations (name, email, state=pending|accepted|cancelled)
verification                 (Better Auth's short-lived OAuth state)
```

- `user`, `session`, `account` and `verification` are Better Auth's tables.
  `user.role` is server-only: no client request can set it. A unique index
  allows at most one owner. There is no family id on any table; a deployment
  is one family.
- `invitations.email` is stored lower-case and unique among pending
  invitations.
- `meals.name` is unique ignoring case (a unique index on `lower(name)`).
  An ingredient is one plain line; `position` orders a meal's lines.
- The eight starting favourites from PRODUCT.md are inserted by a migration
  (`drizzle/0004_seed_favourites.sql`), so every database gets them exactly
  once: migrating again adds nothing and brings back nothing the family
  renamed or removed.

## Cache Components (Next.js 16)

The app is built with `cacheComponents: true`. Static shells are prerendered
and anything that reads the database streams in at request time inside a
`<Suspense>` boundary. To make that rule hard to break, `getDb()` awaits
`connection()` when running inside Next, so any DB read is automatically
request-time.

## Accounts and the sign-in gate

Each family member has a personal account in one invite-only family and
signs in with Google, through Better Auth (`src/lib/auth.ts`) and Vercel
Connect. Sessions are rows in our Postgres, 400 days long (the longest a
browser keeps a cookie) and renewed at most once a day while in use. Email
and password sign-in is off.

Settings (all unset locally; values per environment in
[DEPLOY.md](DEPLOY.md#4-vercel-environment-variables)):

| Variable | Role |
| --- | --- |
| `BETTER_AUTH_SECRET` | Signs session cookies. Production fails closed without it. |
| `BETTER_AUTH_URL` | Production only: the site's public address, the host sign-in is accepted on (below), and the address shown on `/family` after inviting. Unset on Preview. |
| `VERCEL_CONNECT_GOOGLE` | The Vercel Connect connector for Google. Setting it turns sign-in on. |
| `OWNER_EMAIL` | Who becomes the owner on first sign-in; needed only until then. |

### Two layers

- `src/proxy.ts` runs before every request (the Next.js 16 `proxy` file
  convention, formerly `middleware`, on the Node.js runtime). It looks the
  session up in the database, not just whether a cookie is present, so a
  forged cookie, an expired session and a removed member's cookie are all
  turned away. Signed-out page requests go to `/sign-in?next=<path>`; `/api/*`
  requests get a 401. Exempt: `/sign-in` and `/api/auth/*` (Better Auth).
  A renewed session
  cookie is passed on to the browser.
- Server code checks again, independent of the proxy's matcher: every Server
  Action and every API route except `/api/auth` starts with
  `requireMember()` or, for family management, `requireOwner()`
  (`src/lib/member.ts`).

The cookie cache is off, so every check reads the session and the user row
from the database. Removing a member therefore takes effect on their very
next request, and a role is never stale.

### Family rules

Kept in `src/lib/family.ts` as plain functions over the database, so the
checks can run them against a temporary database.

- **Invite only.** Better Auth's before-create database hook is the single
  choke point for new accounts: it refuses any email Google has not verified,
  and any email that is neither `OWNER_EMAIL` (while no owner exists) nor
  has a pending invitation. A refused sign-in writes no row and comes back to
  `/sign-in` with a fixed message.
- **One owner.** `OWNER_EMAIL` counts only while there is no owner, so
  changing it later can never create a second one. It is needed only until
  the owner first signs in. With it unset in production, the owner route is
  closed but invitations keep working.
- **The owner** invites (name and Google email; no email is sent), cancels
  invitations, removes members and renames the family on `/family`. The owner
  cannot be removed. Removing a member deletes their sessions, linked
  accounts and user row, and cancels any pending invitation for their email.
- **No automatic account linking.** A member is tied to the Google account
  (`sub`) they first signed in with. A Google sign-in for the same email but
  a different Google account is refused (`account_not_linked`), so if a
  member's Google account is deleted and re-created, the owner removes and
  re-invites them.
- **Google sign-in only through the redirect flow.** The ID-token route is
  off.

### Local development and production fail-closed

`src/lib/gate.ts` decides the mode from the environment alone:

- **dev-owner**: not production and no Google connector configured. Everyone is
  the built-in dev owner, created on first use, so `npm run dev` needs no
  setup. If the database already has an owner, that owner is reused, which
  is why a local dev server must never point at the production database.
- **sign-in**: a Google connector is configured (and, in production,
  `BETTER_AUTH_SECRET` and at least one allowed host too).
- **closed**: production with the connector, `BETTER_AUTH_SECRET` or an
  allowed host missing. Nothing is accessible, and `/sign-in` says sign-in
  isn't set up.

`NODE_ENV === "production"` is checked first, before any sign-in setting is
read, so a production build can never reach the dev owner.

### Google sign-in through Vercel Connect

Google sign-in goes through Vercel Connect's OAuth gateway, with its Better
Auth adapter (`@vercel/connect/betterauth`) registered under the provider id
`google`. Google's OAuth client has one redirect address,
`https://connect.vercel.com/callback`; Connect sends each sign-in back to the
deployment it started on, so every preview signs in on its own address with
nothing registered per preview. The account id is Google's own `sub`. Connect
authenticates each code exchange with the deployment's Vercel OIDC token, and
each exchange counts as one Connect token request.

Better Auth's base URL comes from the request's `Host` header, but only for
the hosts `authAllowedHosts()` in `src/lib/gate.ts` allows, decided from the
environment alone:

| Environment | Allowed hosts |
| --- | --- |
| Production (`VERCEL_ENV=production`) | The hosts of `BETTER_AUTH_URL` and `VERCEL_PROJECT_PRODUCTION_URL`, but none unless `BETTER_AUTH_URL` is a valid https URL |
| Preview | This deployment's `VERCEL_URL` and `VERCEL_BRANCH_URL` |
| Not `NODE_ENV=production` | Also `localhost` and `127.0.0.1`, any port |

Never a wildcard, and never a preview host in production. A request on any
other host is refused. Better Auth trusts the same hosts as origins for
`callbackURL`, and deployed builds use https only. `x-forwarded-host` is
ignored.

Connect asks for `offline_access`, so each account row holds a Connect
refresh token the app never uses; Better Auth stores it encrypted. A failed
code exchange comes back to `/sign-in?error=invalid_code`, and only the
`ConnectError`'s code and status are logged, never its vendor detail.

## Running checks

- `npm run typecheck` – TypeScript
- `npm run lint` – ESLint
- `npm run check:auth` – the sign-in foundation, the proxy gate and full
  Google sign-ins through Vercel Connect (stubbed, no network), on temp
  PGlite DBs
- `npm run check:accounts` – the account rules, on a temp PGlite DB
- `npm run smoke` – runs `check:auth` and `check:accounts`, then checks the
  gate decisions, the Server Action guards and the dev owner on a temp PGlite DB
- `npm run build` – also enforces the Cache Components rules per route

GitHub Actions runs the same four checks, each as its own step, on every pull
request and on every push to `main` (`.github/workflows/ci.yml`). The workflow
sets no `DATABASE_URL` and no sign-in secrets, so the build's migrate step
is a no-op and everything runs against the embedded database. A new push to a
PR cancels the run it supersedes.

## Deployment

### Branches

- `main` is the production branch. Vercel deploys every push to it.
- Work happens on branches (`feature/...`, `chore/...`), never directly on
  `main`.
- Changes reach `main` through a pull request, and the pull request must have
  a green CI check before it is merged.

### Hosting

Vercel, with its Neon Postgres integration for `DATABASE_URL`. The build
(`scripts/migrate-if-configured.mjs`) applies migrations whenever
`DATABASE_URL` is set, so every deployment, previews included, migrates the
database it points at. Production and previews are fully separate: their own
databases, Google OAuth clients and secrets.

The one-time setup checklist and the hand check (production and a preview)
are in [DEPLOY.md](DEPLOY.md).
