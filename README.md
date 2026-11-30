# ski-pairing

Find someone to ski or snowboard with. You say which resort you're at, post a
meet-up, and people who are actually there can join it. Contact details and the
exact meeting spot only reach the people you're meeting, and only on the day.

## Layout

```
packages/shared   zod schemas + types shared by API and app — the contract
packages/api      Fastify + TypeScript, talks to Postgres as the signed-in user
packages/app      Expo + React Native Web (web first, native-ready)
supabase/migrations   the schema — applied locally and to Supabase
db/bootstrap      local-only: recreates the Supabase auth/roles surface
db/seed           reference data (64 curated resorts + ~2,900 from OpenStreetMap)
scripts           migrate, seed, and the RLS posture check
docs              data model, concurrency, security
```

## Running it

You need Docker and Node 20+.

```bash
cp .env.example .env          # then edit DEV_AUTH_SECRET
npm install
npm run db:reset              # starts Postgres+PostGIS, migrates, seeds resorts
npm run db:demo               # optional: 10 people and 12 meet-ups to look at
npm run build -w @ski/shared
npm run dev:api               # http://localhost:4000
```

### Resort data

`db/seed/020_resorts_osm.sql` is generated from OpenStreetMap by
`npm run resorts:import`: every named `landuse=winter_sports` area with at
least one lift, duplicates merged, and anything already curated in
`010_resorts.sql` skipped. Re-run it to refresh; seeding is an upsert keyed on
`osm_id`, and slugs never change. Seeding it takes a few minutes, because the
`resorts` timezone CHECK scans `pg_timezone_names` once per row.

The data is © OpenStreetMap contributors under the
[ODbL](https://www.openstreetmap.org/copyright), so the app has to show that
attribution wherever it displays resorts.

In another terminal:

```bash
npm run dev:app
```

Sign in with the development flow (no Supabase project needed): the app posts to
`/v1/auth/dev-token`, which mints a local JWT. It is off in production and
`loadConfig()` refuses to start if you try.

### Demo data

`npm run db:demo` loads ten people and twelve meet-ups across Chamonix,
Verbier, St. Anton, Whistler and Niseko — a mix of today and next week, one
already full, one cancelled. Sign in as any of them (`mia@demo.ski`,
`riley@demo.ski`, …) to see the app from inside a meet-up. It prints what it
created, including which events have passed their reveal time.

It lives in `db/demo/`, not `db/seed/`, because it writes to `auth.users` —
which is Supabase Auth's business on a real project. The script refuses to run
against a non-local database unless you pass `--force`. Re-running replaces the
demo data rather than adding to it.

## Checks

```bash
npm run typecheck
npm test          # RLS posture check + integration tests against real Postgres
```

The tests are integration tests on purpose. The guarantees worth testing —
no overselling the last spot, no contact details before the day, no RSVP from
another country — are enforced by Postgres, so a mocked database would prove
nothing. `packages/api/test/rls.test.ts` goes further and talks to the database
directly, as another user, with the API taken out of the picture.

## Going to Supabase

The migrations are plain SQL and reference only what Supabase already provides
(`auth.users`, `auth.uid()`, the four standard roles).

`.env` holds the hosted project; `.env.docker` holds the local database, and
`npm test`, `db:up`, `db:reset` and `db:demo` only ever read that one (the
test helpers also refuse any non-local host). In `.env`:

- `ADMIN_DATABASE_URL` — the session pooler (port 5432) as `postgres.<ref>`.
  Migrations and seeds only. `postgres` has BYPASSRLS on Supabase, so the API
  refuses to start with it.
- `DATABASE_URL` — the transaction pooler (port 6543) as `ski_api.<ref>`, a
  role with no BYPASSRLS that owns nothing (`scripts/create-api-role.mjs`).
  Supabase manages `authenticator`'s password, so we cannot use that.
- `API_DB_PASSWORD` — the `ski_api` password; must match `DATABASE_URL`.
- `DATABASE_CA_CERT` — path to Supabase's CA (Dashboard → Database → SSL
  Configuration → Download certificate). Without it `pg` connects in plain
  text; with it every connection verifies the server. Also turn on *Enforce
  SSL on incoming connections* there.

Then:

```bash
npm run db:migrate      # supabase/migrations, tracked in app.schema_migrations
npm run db:seed         # resorts
npm run db:api-role     # create/reset ski_api (sends a SCRAM hash, not the password)
npm run verify:rls      # checks ski_api cannot bypass a policy
```

Use either `npm run db:migrate` or `supabase db push`, not both: they track
applied migrations in different tables.

Under **Settings → Data API**, remove `public` from the exposed schemas (or
turn the Data API off). The app only talks to Supabase for Auth; everything
else goes through this API, and there is no reason to offer a second door.

In the Supabase dashboard, under **Authentication**:

- **URL Configuration** — set *Site URL* to the web app's origin and add these
  *Redirect URLs*: `https://<web-origin>/callback`,
  `https://<web-origin>/reset-password`, `skipairing://callback`,
  `skipairing://reset-password` (plus `http://localhost:8081/*` for local web
  dev). Supabase refuses to redirect anywhere not on this list.
- **Providers** — enable Google (OAuth client ID/secret from Google Cloud) and
  Apple (Services ID, team ID, key ID and `.p8` key from Apple Developer). Both
  use `https://<ref>.supabase.co/auth/v1/callback` as their callback.
- **Email** — keep *Confirm email* on; the app shows a "check your inbox" state.
- **JWT Keys** — prefer asymmetric signing keys, so the API checks tokens via
  JWKS and needs no shared secret.

Then point the app at the project (`EXPO_PUBLIC_SUPABASE_URL`,
`EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_DEV_AUTH=false`) and the API at
it: `SUPABASE_URL` (the issuer defaults to `<SUPABASE_URL>/auth/v1`),
`CORS_ORIGINS`, and a `DATABASE_URL` using the `authenticator` role through the
pooler. Do not give the API a superuser connection — it would bypass every
policy in the schema, and `npm run verify:rls` will tell you so.

## How it works

- **[docs/DATA-MODEL.md](docs/DATA-MODEL.md)** — the tables, and what the
  database derives rather than trusts.
- **[docs/CONCURRENCY.md](docs/CONCURRENCY.md)** — how the last spot in a
  meet-up is claimed without overselling, and how connections are pooled.
- **[docs/SECURITY.md](docs/SECURITY.md)** — who can see what, how it is
  enforced, and what the proximity gate does and does not protect against.
- **[docs/API.md](docs/API.md)** — the HTTP contract.

The short version: access control lives in the database. Every request runs
inside one transaction as `set local role authenticated` with the caller's JWT
claims published, so row-level security decides what the query can see. The API
role owns nothing and cannot bypass RLS — a forgotten `where user_id = ?` in a
handler returns no rows instead of someone else's data.
