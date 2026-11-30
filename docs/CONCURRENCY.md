# Concurrency and connections

Two things in this product are genuinely contended: the last free spot in a
meet-up, and the connection pool on a powder morning when everyone opens the map
at once. This is how both are handled, and why.

## The last spot

A meet-up has a `capacity`. Several people can press *Join* on the same event in
the same second. The naive version — read the count, compare, insert — is wrong
under any isolation level below `SERIALIZABLE`, because two readers both see
"3 of 4" and both insert.

The seat is claimed with a single conditional `UPDATE` on the event row
(`app.participants_claim_seat`, migration `0005`):

```sql
update public.events
   set participant_count = participant_count + 1
 where id = e
   and status = 'open'
   and participant_count < capacity
   and ends_at > now();
```

Under `READ COMMITTED`, the second transaction blocks on the row lock the first
one holds. When the first commits, the second **re-evaluates its `WHERE` clause
against the new row version** (Postgres's `EvalPlanQual` re-check) and finds
`participant_count < capacity` is now false. It updates nothing, `FOUND` is
false, and the trigger raises `SK409` → HTTP 409 `event_full`.

Properties worth stating plainly:

- **No oversell**, ever, without serialisable retries or advisory locks.
- **Contention is per event**, not global. Two different meet-ups never block
  each other.
- **The counter cannot drift from reality.** It is maintained only by triggers
  (`participants_after_write` on insert, update and delete), and
  `participant_count` is not in the `UPDATE` grant for the `authenticated`
  role, so no client can write it. `packages/api/test/concurrency.test.ts`
  fires twelve simultaneous joins at a four-seat event and asserts that the
  counter and the actual row count agree.

The same idea covers overlapping trips, where the constraint is a range rather
than a count:

```sql
constraint resort_stays_no_overlap exclude using gist (
  profile_id with =, daterange(starts_on, ends_on, '[]') with &&
)
```

Two concurrent inserts for overlapping dates cannot both win — the index
serialises them.

## Connections

The API never opens a connection per request. It holds one `pg.Pool` and
borrows a client for the duration of a single transaction.

```
Expo client ──► API instance ──► pgBouncer / Supavisor ──► Postgres
                (pool: 10)        (transaction mode)        (max_connections)
```

**Sizing.** `PGPOOL_MAX` is per API instance. The ceiling that matters is
`instances × PGPOOL_MAX ≤ pooler client limit`, and separately
`pooler server pool ≤ Postgres max_connections − admin headroom`. On Supabase's
smaller tiers `max_connections` is 60–90, so the default of 10 per instance
leaves room for a handful of instances plus migrations and a psql session. Raise
it when you measure `waiting > 0` in `/v1/health` (pool stats are only shown to a request from the host itself), not before: a bigger pool
does not make Postgres faster, it just moves the queue.

**Transaction pooling compatibility.** With a pooler in transaction mode, a
connection goes back to the pool the moment a transaction commits, and the next
transaction may land on a different backend. Everything the request sets is
therefore transaction-scoped:

```sql
begin;
set local statement_timeout = 8000;
set local idle_in_transaction_session_timeout = 10000;
set local role authenticated;
select set_config('request.jwt.claims', $1, true);
...
commit;
```

`SET LOCAL` and `set_config(..., true)` both unwind at commit. There are no
session-level `SET`s, no `LISTEN`, no server-side cursors held across
statements, and no named prepared statements — all of which break under
transaction pooling.

This is not just asserted: `docker compose up -d pgbouncer` starts a
transaction-mode pooler on port 54329, and the whole test suite — including the
twelve-way race for the last seat — passes against it unchanged:

```bash
DATABASE_URL="postgres://authenticator:authenticator@localhost:54329/ski_pairing" \
  npm run test -w @ski/api
```

**Timeouts.** `statement_timeout` (8s by default) stops one pathological query
from holding a pooled connection hostage.
`idle_in_transaction_session_timeout` (10s) covers the case where the Node
process stalls mid-transaction — without it, a hung request pins a connection
*and* holds its locks, which is how a single slow event handler turns into a
site-wide outage.

**Connection churn.** `maxLifetimeSeconds: 1800` recycles clients so a
long-running process drains onto new backends after a database failover or a
rolling restart, instead of clinging to dead sockets.

**Failure handling.** An error on an idle pooled client is logged and swallowed
(`pool.on('error')`); `pg` has already discarded that client. Taking the process
down over a backend that went away would turn a blip into a restart storm.

**Shutdown.** `SIGTERM`/`SIGINT` stop accepting new requests, let in-flight ones
finish, end the pool, then exit — with a 10-second hard cap so a stuck request
cannot block a deploy.

## Rate limiting

Two layers, deliberately:

1. `@fastify/rate-limit` — per instance, in memory, cheap, absorbs floods before
   they reach the database.
2. `app.consume_rate_limit(action, limit, window)` — a fixed-window counter in
   Postgres, applied to the operations that actually cost something (creating
   events, joining, position updates, reports). It is one `INSERT … ON CONFLICT
   DO UPDATE … RETURNING`, so it is atomic, and because the state is in the
   database the limit holds no matter how many API instances are running.

   The caller passes only the *action*: the bucket key is built from
   `auth.uid()` inside the function. An earlier version took the whole key as
   an argument, which meant anyone could spend somebody else's quota by
   guessing `event:join:<their uuid>`.

`app.prune_rate_limits()` clears rows older than a day; run it from a scheduled
job (`pg_cron` on Supabase) so the table stays small.

## What is deliberately not here

- **No read replicas.** Every read either follows a write in the same session or
  is a map query where a second of staleness is invisible. Replica lag would buy
  nothing and would make "I just joined but I'm not in the list" possible.
- **No application-level cache.** The expensive query (`search_events`) is a
  GiST index scan over 64 resorts. Caching it would add an invalidation problem
  in exchange for microseconds.
- **No `SERIALIZABLE`.** The one contended write is already correct under
  `READ COMMITTED`, and serialisable would push retry handling into every
  caller.
