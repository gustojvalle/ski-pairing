# Data model

Postgres 15 with PostGIS, laid out so it runs identically on local Docker and on
Supabase. `db/bootstrap/` recreates the slice of the Supabase runtime the
migrations depend on (the `auth` schema, `auth.uid()`, the `anon` /
`authenticated` / `service_role` / `authenticator` roles) and runs **only**
locally. `supabase/migrations/` is the real schema and is applied to both.

```
auth.users ─┬─ profiles ─┬─ profile_socials      (contact handles, gated)
            │            ├─ user_locations       (one row, latest fix, private)
            │            ├─ resort_stays ────────┐
            │            ├─ blocks               │
            │            └─ reports              │
            │                                    │
            └─ events ───┬─ event_locations      │  (meeting point, gated)
                         └─ event_participants   │
                                                 │
                          resorts ───────────────┘
```

## Tables

**`resorts`** — reference data, world-readable, writable only by
`service_role`. `location geography(Point,4326)` with a GiST index. Two radii,
because "at Chamonix" and "at Nozawa Onsen" are different sizes, and because
the fence for RSVPing is not the fence for hosting: `join_radius_m` (12–25 km)
and `region_radius_m` (3× that, clamped to 40–120 km). See
[SECURITY.md](SECURITY.md#geofencing). `timezone` is an IANA name, validated on
write, and is what turns "the day of the event" into an instant.

**`profiles`** — one row per `auth.users` row. `handle` is `citext` with a
format check; `discipline` is `ski | snowboard | both`, chosen at sign-up.
`deleted_at` is a soft delete: the row survives so past meet-ups still have a
name against them, but contact handles are deleted outright.

**`profile_socials`** — `(profile_id, platform)` primary key, at most one handle
per platform. Two policies: your own row always, and anyone you share a
revealed event with. Nothing else.

**`resort_stays`** — "I'm at Verbier from the 8th to the 15th", public or
private. An exclusion constraint over `(profile_id, daterange)` makes
overlapping trips impossible, including under concurrent inserts.

**`user_locations`** — one row per user, overwritten, plus the single previous
fix so an implausible jump can be rejected. Deliberately not a history. No
policy grants anyone else `SELECT`; proximity is answered by
`app.my_presence()`, which only ever answers about `auth.uid()`.

**`events`** — the meet-up. Skill range as two `skill_level` values, checked
`min ≤ max` through `app.skill_rank()`. `participant_count` is a denormalised
seat counter owned entirely by triggers. `reveal_at` is derived on write:
local midnight, in the resort's timezone, of the day the event starts.

**`event_locations`** — the private half of an event, in its own table so that
one RLS policy governs it and no `select *` on `events` can leak it.

**`event_participants`** — `(event_id, profile_id)`, with a `joined | left |
removed` status rather than deletion, so leaving and re-joining is auditable and
the seat maths stays honest. The host is inserted automatically by a trigger on
`events`.

**`blocks`**, **`reports`** — safety. See [SECURITY.md](SECURITY.md).

**`app.rate_limits`** — fixed-window counters shared across API instances.

## Derived and enforced in the database, not the API

- `reveal_at` — computed from the resort timezone on insert and whenever
  `starts_at` or `resort_id` changes.
- Seat count — `app.participants_claim_seat` / `release_seat`; see
  [CONCURRENCY.md](CONCURRENCY.md).
- Host participation — a trigger, so an event always has at least one attendee.
- "You must be reachable to host or join" — `app.is_reachable()`, in both a
  trigger and an RLS policy.
- "You must be at the resort to join" — `app.viewer_is_near()`, in the RLS
  policy on `event_participants`.
- "You must be in the area to host" — `app.viewer_in_region()`, in the RLS
  policy on `events` and in the write trigger.
- "That position is not physically reachable from your last one" — the
  `user_locations` write trigger.
- Immutability of `host_id` and `resort_id` after publication, and refusal to
  shrink `capacity` below current attendance.

## Indexes

| Index | Serves |
| --- | --- |
| `resorts_location_gix` (GiST) | every map query and every proximity check |
| `events_discovery_idx (resort_id, starts_at) where open and public` | the map feed |
| `events_host_idx (host_id, starts_at desc)` | "my meet-ups" |
| `event_participants_active_idx (event_id) where joined` | attendee lists, seat maths |
| `event_participants_profile_idx (profile_id, status)` | "events I joined" |
| `resort_stays_resort_window_idx` (partial, public) | who else is at this resort |
| `user_locations_gix` (GiST) | the proximity predicate |
| `resort_stays_no_overlap` (GiST exclusion) | correctness, not speed |

## Enums, and why

`discipline`, `skill_level`, `visibility`, `event_status`, `participant_status`,
`social_platform`, `report_reason` are Postgres enums rather than text with a
check. They are small, closed, and shared with the TypeScript layer through
`@ski/shared`, so a new value has to be added deliberately in both places —
which is the right amount of friction for a value that appears in a filter.
