# Deploying

The app runs on Vercel with its Neon Postgres integration. `main` is the
production branch; every pull request gets a preview. How sign-in works is in
[ARCHITECTURE.md](ARCHITECTURE.md#accounts-and-the-sign-in-gate). This page
covers the one-time setup only the repo owner can do, the production
switch-over to Vercel Connect, and the hand checks that prove sign-in works.

Never commit real emails, client ids, connector ids or secrets. Everything
below uses placeholders: `<production-domain>` is the production address.

## Production and previews are fully separate

| | Production | Preview |
| --- | --- | --- |
| Who uses it | The family | The repo owner, for testing, signed in to Vercel |
| Database | Production's own | Its own, never production's |
| Google OAuth client | Production client | Preview client (shared with Development) |
| Vercel Connect connector | Production connector, linked to Production only | Preview connector, linked to Preview and Development |
| `BETTER_AUTH_SECRET` | Its own | A different one |
| `BETTER_AUTH_URL` | `https://<production-domain>` | Never set |
| Deployment Protection | Off (public, gated by sign-in) | On |

Nothing is shared between the two. Each deployment accepts sign-in only on
its own addresses: production on `BETTER_AUTH_URL`'s host and Vercel's
production domain, a preview on its own branch and per-deployment addresses.

## Setup checklist

The steps stay here for re-creating or rotating anything. The production
connector and client are created by the [switch-over
runbook](#production-switch-over-to-vercel-connect), not before it.

### 1. Databases

- [ ] **Production:** the Neon integration's database, `DATABASE_URL` on the
      Production environment.
- [ ] **Preview:** a separate database, set as `DATABASE_URL` on the
      Preview environment only. A preview build must never run migrations
      against production: every build runs them
      (`scripts/migrate-if-configured.mjs`), so a preview of an unmerged
      schema change would migrate the production database.
      - **Watch the Neon integration.** When it is connected, it can set the
        same `DATABASE_URL` for Preview as for Production. Connect it to
        Production only, or override Preview's `DATABASE_URL` with the
        separate database.
      - **Avoid per-preview Neon branches.** The integration can create a
        branch per preview, but each branch starts as a copy of production's
        rows: members, invitations, sessions and the Connect tokens Better
        Auth stores (encrypted) with each linked account. Use a separate
        Preview database instead.
- [ ] **Check that Preview's `DATABASE_URL` differs from Production's.** In
      Vercel's environment variables, compare the two values' host and
      database name (the part after the last `/`). Look at those parts only;
      never paste or print the whole value, which contains the password. If
      host and database name are the same, stop and fix Preview before the
      next preview build.
- [ ] Never point a local dev server at the production database. With no
      Google connector configured locally, everyone is the dev owner, and
      the dev owner reuses whoever already owns that database: anyone who
      can reach that dev server would act as the family's owner.

### 2. Google OAuth clients

Vercel Connect's Google connector is customer-owned: it uses a Google OAuth
client of ours. In Google Cloud (APIs & Services → Credentials, project
"Meals"), each connector has its own client of type **Web application**,
whose only authorised redirect URI is:

```text
https://connect.vercel.com/callback
```

Nothing else is ever registered with Google: no deployment address, no
localhost. Sign-in asks only for the basic `openid`, `email` and `profile`
scopes. If the consent screen is in **Testing**, add every family member's
Google account as a test user, or publish it. Google's account chooser says
"to continue to vercel.com", not Meals.

- [ ] **Production client**, for the production connector.
- [ ] **Preview client**, for the preview connector: today the spike's
      `meals-connect-spike` client.

### 3. Vercel Connect connectors

In the Vercel dashboard: Connect → Add Connection → Google. Give it the
client id and secret from step 2. It shows the fixed redirect URI above and
says "This is a Customer Owned Connector".

- [ ] **OIDC federation is on** (Team issuer). Connect authenticates each
      code exchange with the deployment's Vercel OIDC token.
- [ ] **Production connector,** linked to the Production environment only.
- [ ] **Preview connector,** linked to Preview and Development: today the
      spike's `google/meals-google-spike` connector.
- [ ] **Don't replace a connector once members have signed in through it**
      without checking the [Result](#result) below. Connect returns
      Google's own `sub` as the account id, so a replacement connector built
      on a client in the same Google Cloud project should reach the same
      accounts. If it does not, members are refused with
      `account_not_linked` and their accounts must be cleared and
      re-invited.

Each sign-in's code exchange counts as one Connect token request, refused
sign-ins included (500 a month on the Hobby plan).

### 4. Vercel environment variables

Set in Vercel → Project → Settings → Environment Variables. After changing
any, redeploy.

| Variable | Production | Preview |
| --- | --- | --- |
| `DATABASE_URL` | Production database (Neon integration) | The Preview database |
| `BETTER_AUTH_SECRET` | `openssl rand -base64 32` | A different `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | `https://<production-domain>` | Never set |
| `VERCEL_CONNECT_GOOGLE` | The production connector's UID or `scl_` key | The preview connector's |
| `OWNER_EMAIL` | The owner's Google email, until they first sign in | The same, for the Preview database's own owner |
| `MCP_API_KEY` | Required: without it production refuses every `/api/mcp` request | Optional |
| `ANTHROPIC_API_KEY`, `HOUSEHOLD_TIMEZONE` | As before | As before |

- [ ] **Production sign-in variables set.** Until `VERCEL_CONNECT_GOOGLE`
      and `BETTER_AUTH_SECRET` are set and `BETTER_AUTH_URL` is a valid
      https URL, production fails closed: nothing is accessible and
      `/sign-in` says sign-in isn't set up.
- [ ] **`OWNER_EMAIL`.** Needed only until the owner first signs in; after
      that it grants nothing. With it unset in production nobody can become
      the owner, but invitations keep working.
- [ ] **No `BETTER_AUTH_URL` on Preview.** A preview accepts sign-in on its
      own two addresses only, whatever `BETTER_AUTH_URL` says, but `/family`
      would show `BETTER_AUTH_URL` as the address to pass on after an
      invitation.
- [ ] **Delete the prototype's passcode variable** from Production and
      Preview: the `HOUSEHOLD_…` variable other than `HOUSEHOLD_TIMEZONE`.
      Nothing reads it any more.
- [ ] **Locally**, nothing is needed. To try real Google sign-in on
      `localhost`, `vercel env pull` brings in the Development connector and
      a Vercel OIDC token (about 12 hours); use a throwaway local database,
      never a shared one.

### 5. Deployment Protection

- [ ] **Keep Vercel Deployment Protection on for previews.** Previews are for
      the repo owner to test while signed in to Vercel; family members use
      production.
- [ ] Production stays public: the sign-in gate is its protection.

## Production switch-over to Vercel Connect

Run this right after the Connect bundle merges to `main`. Merging deploys
production at once, and with no production connector it is closed:
nothing is accessible until step 3. Nobody uses the app yet, so that short
lockout is accepted (decided 2026-11-29). Every existing account is cleared
and the family is re-invited once.

1. [ ] **Create the production Google client** (step 2 above): Web
       application, in the "Meals" project, with only
       `https://connect.vercel.com/callback` as its redirect URI.
2. [ ] **Create the production connector** (step 3 above) from that client,
       linked to the Production environment only.
3. [ ] **Set `VERCEL_CONNECT_GOOGLE` on Production** to the new connector.
       Check that `BETTER_AUTH_URL` is `https://<production-domain>`, and
       that `BETTER_AUTH_SECRET` and `OWNER_EMAIL` (the owner's Google
       email) are set. Redeploy production, and wait until that
       deployment is live.
4. [ ] **Clear the existing accounts** in the Neon console, on the
       production database (SQL Editor). Take a snapshot first (Neon →
       Backup & Restore). Then run:

       ```sql
       DELETE FROM "user";
       DELETE FROM verification;
       ```

       Sessions, linked accounts and invitations go with the users. The
       family's name and all meals data stay.
5. [ ] **The owner signs in** on `https://<production-domain>` with the
       `OWNER_EMAIL` Google account, and lands on the app as Owner.
6. [ ] **Re-invite everyone** on `/family`, and run the [production hand
       check](#production) below.
7. [ ] **Delete what the old sign-in used**, once the hand check passes:
       - Vercel variables, on every environment: `GOOGLE_CLIENT_ID`,
         `GOOGLE_CLIENT_SECRET`, `OAUTH_PROXY_URL`, `OAUTH_PROXY_SECRET`,
         `OAUTH_PROXY_PREVIEW_PATTERN`, and Preview's `BETTER_AUTH_URL`.
       - Google Cloud: the old production and preview OAuth clients, whose
         redirect URIs end in `/api/auth/callback/google`.

### Rollback

Until step 7 the old build still has its Google client. Roll back with
Vercel's Instant Rollback to the last deployment before the merge. Accounts
created through Connect keep working on the old build if Connect's `sub` is
Google's own (see [Result](#result)), because both use the provider id
`google`. Otherwise restore the step 4 snapshot into a Neon branch and copy
back only `user`, `session`, `account`, `invitations` and `verification`,
rather than restoring the whole database and losing meals changes made
since. After step 7, re-create `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
first: the old build is closed without them.

## Hand check

Google sign-in cannot run in CI. The offline checks (`npm run smoke`) stub
Connect, so it is checked by hand: on a preview before the bundle merges,
and on production after the switch-over.

Use three Google accounts: the owner's (`OWNER_EMAIL`), a second family
member's, and one that is not invited. Use a private window for each person.

### Production

- [ ] **Owner signs in with Google.** Open `https://<production-domain>`; it
      redirects to `/sign-in`. "Continue with Google" with the owner's
      account lands on the app. `/family` lists them as Owner; `/account`
      shows their name, email and role.
- [ ] **Owner invites a second person.** On `/family`, invite them by name
      and the email of their Google account. They appear under pending
      invitations, and the page shows the address to pass on.
- [ ] **They sign in with Google.** In another window, the invited account
      signs in and lands on the app. `/family` now lists them as Member and
      the invitation is gone.
- [ ] **An uninvited Google account is refused.** A third Google account
      comes back to `/sign-in` with "This account hasn't been invited", and
      `/family` shows no new member.
- [ ] **A removed member is signed out on their next request.** The owner
      removes the second person on `/family`. In the member's window, the
      next page load goes to `/sign-in` (an API call gets a 401). Re-invite
      them afterwards if they should stay.

### Preview

On a preview whose environment has the preview connector, with Deployment
Protection on and signed in to Vercel:

- [ ] **Both addresses.** "Continue with Google" on the branch address and
      on the per-deployment address each lands back on the address it
      started from, signed in.
- [ ] **The family rules,** as for production above: the owner signs in, an
      invited account becomes a Member, an uninvited account is refused,
      and a removed member is signed out on their next request.
- [ ] **What Connect returns:**
      - `email_verified` arrives as true. If it arrives false, every
        sign-up is refused with "Google hasn't verified this account's
        email address"; stop and decide before merging.
      - The same Google account signing out and in again reaches the same
        account, with no `account_not_linked`.
      - Whether `sub` is Google's own: the `account` row's `account_id` for
        provider `google` is Google's long numeric subject, not a Connect
        id such as `oauth_…`.
- [ ] **The gateway checks `redirect_uri`:** an authorize request to
      `https://connect.vercel.com/oauth/authorize` with the preview
      connector and a `redirect_uri` on a foreign host (such as
      `https://example.com/api/auth/callback/google`) is refused.
- [ ] **`prompt=consent`:** whether the connector's settings let it be
      dropped, so a returning member isn't asked to consent every time.

### Result

Record the date, who ran it and the outcome of each step above here, with
no real emails or ids.

- **Preview, 2026-11-29**, run by the repo owner with Claude, on the slice
  #66 preview (preview connector, `BETTER_AUTH_URL` unset on Preview):
  - **Both addresses:** passed. Signed in on the branch address and, after
    signing out, on the per-deployment address; each landed back on the
    address it started from.
  - **Same account again:** passed. Both sign-ins reached the one existing
    Owner account, with no `account_not_linked`.
  - **`sub`:** Google's own. The Owner's `account` row (provider `google`,
    a 21-digit numeric id) was created on 2026-11-11 by the old built-in
    Google sign-in, and Connect's sign-ins matched it. A replacement
    connector, or a rollback to the old build, keeps working for existing
    accounts.
  - **`email_verified`:** true as far as checked. These sign-ins reused an
    existing account, so the sign-up hook that checks it did not run. The
    spike saw `email_verified: true` in Connect's userinfo with the same
    connector (2026-11-12), and the offline checks prove that false or
    missing is refused. The production hand check, whose re-invited
    members sign up afresh, is the first real sign-up through Connect.
  - **Gateway `redirect_uri` check:** passed. With the preview connector,
    Connect refused `https://example.com/…` and another team's
    `https://meals-git-someone-else.vercel.app/…` ("redirect_uri is not
    registered for this client"), and accepted this preview's own callback.
  - **`prompt=consent`:** Connect sends `prompt=consent` and
    `access_type=offline` to Google on every sign-in (the connector's
    authorization parameters). Google still showed a short "signing back
    in" page, not the full consent screen, for a returning account, so it
    is left as is.
  - **Invited member, uninvited account, removed member:** not run on the
    preview, which had only the owner's Google account to hand. Covered by
    the offline checks (full sign-ins through the real handler) and by the
    production hand check.
  - **Found:** Preview shares Production's `DATABASE_URL` (one Neon
    integration variable for both), unlike step 1 above, so these checks
    ran against the production database. Accepted for this check (nobody
    uses the app yet); separating them belongs with preview deploys (#54).
- **Production, 2026-11-29**, run by the repo owner with Claude, right
  after #82 merged:
  - **Switch-over steps 1–3:** done. A new Google client, "Meals
    production (Connect)", with only the Connect callback; the connector
    `google/meals-production`, linked to Production only;
    `VERCEL_CONNECT_GOOGLE` set on Production and production redeployed.
    `/sign-in` then offered "Continue with Google".
  - **Step 4, clear accounts:** done, after a Neon snapshot. Users,
    sessions, accounts, invitations and verifications all counted 0.
  - **Owner signs in:** passed. The first fresh sign-up through Connect:
    role Owner, `email_verified` true, provider `google` with Google's own
    21-digit numeric `sub`.
  - **Step 7, delete the old sign-in:** done. `GOOGLE_CLIENT_ID`,
    `GOOGLE_CLIENT_SECRET`, `OAUTH_PROXY_URL`, `OAUTH_PROXY_SECRET` and
    `OAUTH_PROXY_PREVIEW_PATTERN` deleted from every environment (Preview's
    `BETTER_AUTH_URL` was already gone), and the prototype's
    `HOUSEHOLD_PASSCODE` with them. The old "Meals production" and "Meals
    preview" Google clients deleted (Google keeps them restorable for 30
    days). The proxy's hand-back paths answer 404.
  - **Invited member, uninvited account, removed member:** not yet run.
    Step 7 ran before them at the owner's call, so the Instant Rollback in
    [Rollback](#rollback) now needs the old Google client re-created
    first.
