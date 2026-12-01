# Meals

Our family's list of favourite dinners, each with an effort tag (quick,
normal or pick-up) and its ingredients.

Where it's heading: a dinner plan drafted for us every Saturday, approved on
Shannon's phone in a few taps, and one Walmart pickup for the groceries.
Product vision: [docs/PRODUCT.md](docs/PRODUCT.md). Roadmap: GitHub issues
labelled `idea`.
How it's built: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Run it locally

Requires Node 26, the version CI and Vercel use. With
[mise](https://mise.jdx.dev), `mise.toml` pins it and the Vercel CLI; run
`mise install` once.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. No database to install: locally the app runs an
embedded Postgres (PGlite) stored in `./data/pglite`. Its migrations add the
eight starting favourites.

No sign-in either: with no Google connector configured, you are the built-in
**dev owner** (see [Accounts](#accounts)). Never point a local dev server at
the production database: the dev owner reuses whoever already owns that
database, so anyone who can reach your dev server would act as the family's
owner.

### Optional settings

Copy `.env.example` to `.env.local` and fill in what you need:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Use a real Postgres instead of the embedded one. Hosted, this is Neon through Vercel's Neon integration. |

Sign-in settings. Leave them all unset locally; set them on every deployment
(see [docs/DEPLOY.md](docs/DEPLOY.md)):

| Variable | Purpose |
| --- | --- |
| `BETTER_AUTH_SECRET` | Signs session cookies. Required on a deployment; generate with `openssl rand -base64 32`. |
| `BETTER_AUTH_URL` | Production only: the site's public address, the host sign-in is accepted on (with Vercel's production domain), and the address shown after inviting someone. Unset on Preview, where each preview accepts sign-in on its own two Vercel addresses. |
| `VERCEL_CONNECT_GOOGLE` | The Vercel Connect connector for Google. Setting it turns sign-in on. |
| `OWNER_EMAIL` | The Google account that becomes the family's owner on its first sign-in. Needed only until then. |

## Accounts

Everyone in the family has their own account and signs in with **Google**.
There is one family per deployment, and it is invite only.

- **The owner** is the Google account whose email is `OWNER_EMAIL`, on its
  first sign-in. There is exactly one owner, and only while there is none
  does `OWNER_EMAIL` count; with it unset in production nobody can become the
  owner, but invitations keep working.
- **Members** are invited by the owner on the **Family** page (name and the
  email of their Google account). No email is sent: pass on the app's address
  shown after inviting. They sign in with that Google account.
- **Everyone else** is refused: a Google account that is not the owner email
  and has no pending invitation, or whose email Google hasn't verified,
  cannot create an account.
- **The owner removes members** on the Family page. A removed member is
  signed out on their next request.
- **No automatic account linking.** A member is tied to the Google account
  they first signed in with. If that Google account is deleted and
  re-created, sign-in is refused until the owner removes and re-invites them.
- **Sessions last 400 days**, the longest a browser keeps a cookie, and are
  renewed while in use, so a phone stays signed in. **My account** changes
  your display name and signs you out.

Two layers check every request: `src/proxy.ts` looks the session up before
any page or API route (signed-out pages go to `/sign-in`, API calls get a
401), and every Server Action and API route checks again on the server,
except `/api/auth` (the sign-in endpoints themselves).

Locally, with no Google connector configured, you are the built-in **dev
owner** and nothing asks you to sign in. In production that shortcut is
unreachable, and if the sign-in settings are incomplete the app **fails
closed**: nothing is accessible and `/sign-in` says sign-in isn't set up.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` / `npm start` | Production build and server |
| `npm run typecheck` / `npm run lint` | TypeScript and ESLint |
| `npm run smoke` | Runs `check:auth` and `check:accounts`, then the gate, Server Action and dev-owner checks on a throwaway database |
| `npm run db:generate` | Generate a SQL migration after editing `src/db/schema.ts` |
| `npm run db:migrate` | Apply migrations to `DATABASE_URL` (embedded DB migrates itself) |
| `npm run db:studio` | Browse the database |

## Contributing and deploying

`main` is the production branch: every push to it deploys to Vercel. Work on
a branch and open a pull request into `main`. CI (GitHub Actions) runs
typecheck, lint, smoke and build on every pull request, and the check must be
green before the PR is merged.

Hosting and the one-time setup (Google OAuth clients, Vercel Connect
connectors, Vercel variables, a separate Preview database) are in [docs/DEPLOY.md](docs/DEPLOY.md). Short
version: Vercel with its Neon Postgres integration; every build applies the
database migrations; production and previews use separate Google clients,
Connect connectors, secrets and databases. Family members use production and sign in with
Google.
