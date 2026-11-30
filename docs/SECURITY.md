# Security and privacy

The riskiest thing this app does is tell one stranger where another stranger
will be standing, and how to message them. Everything below follows from
treating that as the thing to protect.

## The shape of the defence

Access control is **in the database**, not in the API. Every request runs as the
signed-in user, inside one transaction:

```sql
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"…","role":"authenticated"}', true);
```

so `auth.uid()` inside a row-level-security policy resolves to the caller. A
forgotten `where user_id = ?` in a handler is then a bug that returns no rows,
not a data breach.

The role the API logs in as (`authenticator`) owns nothing, has no `BYPASSRLS`,
cannot create roles or databases, and holds no table privileges of its own — it
only has the right to become `authenticated` or `anon`.
`scripts/verify-rls.mjs` asserts all of that, plus: every table in `public` has
RLS enabled *and* at least one policy, nothing is granted to `PUBLIC`, `anon`
can read reference data only and write nothing, and every `SECURITY DEFINER`
function pins its `search_path`. Run it in CI.

> **Note on `FORCE ROW LEVEL SECURITY`.** It is deliberately not used. The
> cross-user questions the policies need to ask — *are these two people
> blocked? is this user at the resort? are they in this event?* — are answered
> by `SECURITY DEFINER` predicates that must be able to read rows the caller
> cannot. `FORCE` would subject those predicates to the policies they
> implement. The property that replaces it is the one above: the application
> never connects as a table owner, and a script checks it.

> **Note on those predicates.** An RLS policy expression is evaluated with the
> **invoking** role's privileges, so every function a policy calls must be
> executable by `authenticated`. That makes the shape of those functions a
> security decision, not a style one: a predicate that takes a user id is an
> oracle the moment a policy needs it. Which is why none of them do — see
> below.

## Layers

**Transport and headers.** Helmet with a `default-src 'none'` CSP and
`frame-ancestors 'none'` (the API serves JSON; a browser that lands on it should
be able to do nothing), `no-referrer`, and HSTS in production.

**CORS.** An exact-match allow-list from `CORS_ORIGINS`. The `Origin` header is
never reflected, `*` is rejected at startup in production, and credentials are
off — the client sends a bearer token, not a cookie, so there is no CSRF surface
to begin with.

**Authentication.** Supabase-issued JWTs, verified with `jose` against the
project JWKS (`RS256`/`ES256`) or the legacy `HS256` secret. `aud` is checked,
`iss` is checked when configured, `sub` must be a UUID, and a token claiming any
role other than `authenticated` is rejected outright — so no token can talk the
API into publishing `service_role` into `request.jwt.claims`. The unverified
issuer is read once, only to pick which key to verify with; nothing is trusted
until the signature checks out.

**Development sign-in.** `POST /v1/auth/dev-token` exists so the stack runs
without a Supabase project. It is guarded three times over: `loadConfig()`
refuses to start if `DEV_AUTH_ENABLED` is set in production, the route is not
registered unless dev auth is on, and it needs an `ADMIN_DATABASE_URL` that
production deployments do not have.

**Input.** Every body, query and route parameter is parsed with a zod schema
from `@ski/shared` before it reaches a repository — the same schemas the client
validates against. Text is stripped of control characters and length-capped.
Bodies are capped at 64 KB.

**SQL.** Parameterised, always. The two places that build SQL dynamically
(`updateProfile`, `updateEvent`) map an allow-list of known keys to fixed column
names and put every value in a placeholder; no caller-supplied string reaches
the statement text.

**Output.** Postgres error text never reaches a client — it names tables,
columns and constraints. `translatePgError` maps SQLSTATEs to a small set of
stable codes and the handler logs the original with a request id.

**Logs.** `Authorization`, cookies, and every latitude/longitude in a body or
query string are redacted before a line is written.

## What each person can see

| Data | Who sees it |
| --- | --- |
| Profile, username, discipline, skill, bio | Any signed-in user, unless they blocked you |
| Contact handles (`profile_socials`) | Only someone in the same meet-up, and only from local midnight on the day until a day after it ends |
| Meeting point and its exact coordinates | Same rule; the host always sees their own |
| Attendee list | The host and the people who joined. Everyone else sees a number |
| Map pin | A stable blurred point within ~700 m of the resort, never the meeting point |
| Trips (`resort_stays`) | Only if marked public; private trips are yours alone |
| Device position (`user_locations`) | **Nobody.** Not even through the API |

Three structural choices make those rows hard to leak by accident rather than
merely undocumented:

1. **Private data lives in its own table.** The meeting point is in
   `event_locations`, not a column of `events`. A single RLS policy decides
   visibility, and there is no column that a careless `select *` could expose.
   `search_events` reaches it through a `LEFT JOIN`, so a viewer without access
   gets `NULL` — the query has no branch that could be got wrong.
2. **Column-level grants back the policies up.** `authenticated` is granted
   `SELECT` on a named list of columns. `profiles.deleted_at` is updatable by
   its owner but selectable by nobody; `events.participant_count` is readable
   but not writable.
3. **Positions are a single row per user, overwritten.** There is no location
   history to leak, subpoena, or correlate. The database answers *"near this
   resort, right now?"* with a boolean, through a `SECURITY DEFINER` function
   that never returns the coordinates.

## Geofencing

Two fences, two radii per resort:

| | Radius | Required to |
| --- | --- | --- |
| `join_radius_m` | 12–25 km, per resort | **RSVP** to a meet-up |
| `region_radius_m` | 3× that, clamped to 40–120 km | **Host** one |

Both are checked in the database — the RLS policies on `event_participants`
and `events` — against a position captured in the last 20 minutes with accuracy
better than 2 km. No position, or a stale one, is treated exactly like being
far away, except that the API says so differently: `location_required` asks for
a permission, `not_at_resort` says you are in the wrong place. Telling someone
to "share your location" when they already have is how a gate stops being
believable.

**Hosting is fenced because that is where spam comes from.** Gating only the
RSVP leaves the actual attack untouched: someone on another continent posting
twelve meet-ups at Chamonix does not need to RSVP to anything. Hosting gets the
*wider* fence on purpose — posting tomorrow morning's meet-up from a hotel down
the valley is normal behaviour, and a fence that forbids it would just push
people to lie.

Discovery stays global. You can look at Niseko from your sofa in June, because
planning a trip is the point; you simply cannot post or RSVP there until you
arrive.

### What the fence is worth, honestly

**A determined user can spoof a GPS fix.** Nothing client-side changes that.
What is here raises the cost:

- The fix must be recent (20 min) and reasonably accurate (2 km).
- `user_locations` keeps one step of history — the previous fix — and rejects a
  new one that would need travel faster than 1200 km/h. Time is measured with
  `received_at`, which the database stamps itself: the client's `captured_at`
  only decides freshness, so backdating a fix cannot make a jump look slow.
  The error radius a fix claims is capped at 2 km when it is subtracted from
  the distance. A naive spoof that teleports from Lisbon to Chamonix is
  refused; a patient one that moves at a believable speed, or simply waits
  between fixes, is not.
- Rate limits: 10 event creations per hour, 10 open events per host, 30 joins
  per hour, all enforced in the shared database limiter. A hit is committed in
  its own transaction before the action runs, so refused attempts (geofence,
  implausible movement) count too — probing the rules is not free.

**A known way through, stated plainly:** `DELETE /v1/me/location` genuinely
deletes the row — including the previous fix the plausibility check compares
against — so clearing it and re-sharing somewhere else passes. That is the
honest meaning of "forget my location", and keeping a hidden last-known point
purely to catch spoofers would be a worse trade than the one it buys. What is
capped instead is the *cycle*: five forgets a day, generous for someone
managing their privacy and useless for someone hopping between resorts.

So the fence is a speed bump, not an identity control. It is not the only
protection, and it is deliberately not load-bearing on its own: personal
details are *also* gated on time, so even a successful spoof gets nothing until
the morning of the event, and blocking and reporting cover the rest.

If you want stronger assurance later, the places to add it are device
attestation (Play Integrity / App Attest) and cross-checking against the
resort's own network — not more client-side validation.

`app.join_requires_presence()` and `app.host_requires_presence()` turn each
fence off. They are one line each, in one place, on purpose — and
`npm run verify:rls` fails if either is off, so a local convenience cannot
reach a deployed database unnoticed.

## The predicates are self-scoped

Every function a client role can execute takes **no user id**. It is implicitly
about `auth.uid()`.

This is not tidiness. The first version of this schema granted
`app.is_near_resort(p uuid, r uuid)` to `authenticated`, which meant any signed
in user could run:

```sql
select app.is_near_resort('<someone else>', '<resort>');   -- true
select app.is_event_member('<event>', '<someone else>');   -- true
```

— a location oracle over 64 resorts, and a private guest list, from a role that
is supposed to see neither. Two things made it easy to miss:

1. Postgres grants `EXECUTE` on every new function to `PUBLIC`, so revoking
   from `authenticated` alone changes nothing.
2. Revoking properly breaks the policies, because policy expressions run with
   the caller's privileges.

So the internal two-argument predicates stay revoked and are reachable only
from inside `SECURITY DEFINER` functions and triggers, where privilege is
checked against the owner. The policies call self-scoped wrappers instead —
`app.viewer_is_member(event)`, `app.viewer_is_near(resort)`,
`app.my_presence(resort)`. There is no argument a caller can supply to ask
about somebody else.

`scripts/verify-rls.mjs` enforces this with an allow-list of the `app`
functions a client role may execute, checked with `has_function_privilege()` so
that inherited `PUBLIC` grants are counted. Adding a grant fails the check
until the function is added to the list deliberately.

## Abuse

- **Blocks** are symmetric for content (events, trips) and one-way for profiles,
  so you can still see and undo your own block list.
- **Reports** are insert-only for the reporter and readable only by them, with a
  one-per-subject-per-day unique index so the queue stays usable.
- **Ceilings**: 10 open events per host (database trigger), 30 joins/hour,
  10 event creations/hour, 20 reports/day, 60 position updates/minute — all in
  the shared database limiter, so they hold across instances.
- **Reachability is required**: you cannot host or join without publishing at
  least one contact handle. Enforced in the RLS policy and a trigger, not just
  in a form.

## Known gaps

- No email verification is enforced by this codebase; that is Supabase Auth's
  job and should be switched on in the project settings.
- No moderation queue UI — reports land in a table, and someone has to read it.
- Avatar URLs must start with one of `AVATAR_URL_PREFIXES` (by default the
  project's public `avatars` Storage bucket). A third-party URL would be a
  tracking pixel: every viewer's device would fetch it. There is no upload flow
  yet, and rows written before this check are not rewritten.
- The Supabase Data API must not expose `public` (see the README). Through it
  a signed-in user still meets RLS, but skips the API's validation and every
  rate limit. Check this whenever the hosted project is (re)created.
- The rate-limit table needs `app.prune_rate_limits()` scheduled, or it grows.
