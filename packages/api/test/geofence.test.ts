import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import {
  CHAMONIX,
  FAR_AWAY,
  adminClient,
  api,
  cleanupUsers,
  createUser,
  hoursFromNow,
  loadEnv,
  putLocation,
  resortId,
  startTestServer,
} from './helpers.js';
import type { TestUser } from './helpers.js';

/** Cluses: ~27 km down the valley. Inside Chamonix's 60 km host fence,
 *  outside its 20 km RSVP fence. */
const DOWN_THE_VALLEY = { lat: 46.06, lng: 6.58 };

describe('geofencing', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  const created: TestUser[] = [];

  beforeAll(async () => {
    app = await startTestServer();
    pool = adminClient();
  }, 60_000);

  afterAll(async () => {
    await cleanupUsers(pool, created);
    await pool.end();
    await app.close();
  });

  async function hostAttempt(user: TestUser) {
    const chamonix = await resortId(pool, 'chamonix');
    return api(app).post('/v1/events', {
      token: user.token,
      body: {
        resortId: chamonix,
        title: 'A meet-up posted from somewhere',
        discipline: 'ski',
        startsAt: hoursFromNow(30),
        endsAt: hoursFromNow(33),
        capacity: 3,
        meetingPoint: 'Somewhere sensible',
      },
    });
  }

  // ---- hosting -----------------------------------------------------------

  it('refuses to let someone with no shared location post a meet-up', async () => {
    const user = await createUser(app);
    created.push(user);

    const response = await hostAttempt(user);
    expect(response.status).toBe(403);
    expect((response.body as { error: { code: string } }).error.code).toBe('not_at_resort');
  });

  it('refuses to let someone on another continent post a meet-up', async () => {
    const user = await createUser(app);
    created.push(user);
    await putLocation(app, user, FAR_AWAY);

    const response = await hostAttempt(user);
    expect(response.status).toBe(403);
  });

  it('lets someone at the resort post a meet-up', async () => {
    const user = await createUser(app);
    created.push(user);
    await putLocation(app, user, CHAMONIX);

    const response = await hostAttempt(user);
    expect(response.status).toBe(201);
  });

  it('lets someone down the valley post, but not RSVP', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    const neighbour = await createUser(app);
    created.push(host, neighbour);
    await putLocation(app, host, CHAMONIX);
    await putLocation(app, neighbour, DOWN_THE_VALLEY);

    // The host fence is the wider one: posting from the valley is fine.
    const posted = await hostAttempt(neighbour);
    expect(posted.status).toBe(201);

    // The RSVP fence is not.
    const event = await hostAttempt(host);
    const eventId = (event.body as { event: { id: string } }).event.id;
    const joined = await api(app).post(`/v1/events/${eventId}/join`, { token: neighbour.token });
    expect(joined.status).toBe(403);
    expect((joined.body as { error: { code: string } }).error.code).toBe('not_at_resort');
  });

  // ---- joining -----------------------------------------------------------

  it('tells someone to share their location, rather than that they are too far', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    const silent = await createUser(app);
    created.push(host, silent);
    await putLocation(app, host, CHAMONIX);

    const event = await hostAttempt(host);
    const eventId = (event.body as { event: { id: string } }).event.id;

    const joined = await api(app).post(`/v1/events/${eventId}/join`, { token: silent.token });
    expect(joined.status).toBe(412);
    expect((joined.body as { error: { code: string } }).error.code).toBe('location_required');

    // And the same distinction is on the event itself, before they even try.
    const detail = await api(app).get(`/v1/events/${eventId}`, { token: silent.token });
    const body = detail.body as {
      event: { joinBlockedReason: string; viewerDistanceToResortM: number | null };
    };
    expect(body.event.joinBlockedReason).toBe('location_required');
    expect(body.event.viewerDistanceToResortM).toBeNull();
  });

  it('reports how far away someone is once they have shared a position', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    const distant = await createUser(app);
    created.push(host, distant);
    await putLocation(app, host, CHAMONIX);
    await putLocation(app, distant, FAR_AWAY);

    const event = await hostAttempt(host);
    const eventId = (event.body as { event: { id: string } }).event.id;

    const detail = await api(app).get(`/v1/events/${eventId}`, { token: distant.token });
    const body = detail.body as {
      event: { joinBlockedReason: string; viewerDistanceToResortM: number | null };
    };
    expect(body.event.joinBlockedReason).toBe('not_at_resort');
    // Paris to Chamonix is about 500 km.
    expect(body.event.viewerDistanceToResortM).toBeGreaterThan(400_000);
  });

  it('treats a stale position as no position at all', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    const stale = await createUser(app);
    created.push(host, stale);
    await putLocation(app, host, CHAMONIX);
    await putLocation(app, stale, CHAMONIX);

    // Age it past app.location_max_age() without moving it.
    await pool.query(
      `update public.user_locations set captured_at = now() - interval '3 hours'
        where profile_id = $1`,
      [stale.id],
    );

    const event = await hostAttempt(host);
    const eventId = (event.body as { event: { id: string } }).event.id;

    const joined = await api(app).post(`/v1/events/${eventId}/join`, { token: stale.token });
    expect(joined.status).toBe(412);
    expect((joined.body as { error: { code: string } }).error.code).toBe('location_required');
  });

  // ---- anti-spoofing ------------------------------------------------------

  it('rejects a position that would need a rocket to reach', async () => {
    const user = await createUser(app);
    created.push(user);
    await putLocation(app, user, FAR_AWAY);

    // Tokyo, one second later.
    const response = await api(app).put('/v1/me/location', {
      token: user.token,
      body: {
        lat: 35.6762,
        lng: 139.6503,
        accuracyM: 10,
        capturedAt: new Date().toISOString(),
      },
    });
    expect(response.status).toBe(400);
  });

  it('rejects a jump dressed up with an identical timestamp', async () => {
    const user = await createUser(app);
    created.push(user);

    // captured_at is supplied by the client, so reusing one is the cheapest
    // way to make any speed look like zero elapsed time.
    const frozen = new Date().toISOString();
    await api(app).put('/v1/me/location', {
      token: user.token,
      body: { ...FAR_AWAY, accuracyM: 10, capturedAt: frozen },
    });
    const response = await api(app).put('/v1/me/location', {
      token: user.token,
      body: { lat: 35.6762, lng: 139.6503, accuracyM: 10, capturedAt: frozen },
    });
    expect(response.status).toBe(400);
  });

  it('rejects a jump with the clock wound backwards', async () => {
    const user = await createUser(app);
    created.push(user);
    await putLocation(app, user, FAR_AWAY);

    const response = await api(app).put('/v1/me/location', {
      token: user.token,
      body: {
        lat: 35.6762,
        lng: 139.6503,
        accuracyM: 10,
        capturedAt: new Date(Date.now() - 60_000).toISOString(),
      },
    });
    expect(response.status).toBe(400);
  });

  it('accepts the same jump when enough time has passed for a flight', async () => {
    const user = await createUser(app);
    created.push(user);
    await putLocation(app, user, FAR_AWAY);
    await pool.query(
      `update public.user_locations
          set captured_at = now() - interval '5 hours',
              received_at = now() - interval '5 hours'
        where profile_id = $1`,
      [user.id],
    );

    const response = await api(app).put('/v1/me/location', {
      token: user.token,
      body: { lat: 45.9237, lng: 6.8694, accuracyM: 10, capturedAt: new Date().toISOString() },
    });
    expect(response.status).toBe(200);
  });

  it('rejects a jump set up by backdating the previous fix', async () => {
    const user = await createUser(app);
    created.push(user);

    // Fix A claims to be seven hours old, so by the client's clock fix B is a
    // long-haul flight later. The server received both seconds apart.
    await api(app).put('/v1/me/location', {
      token: user.token,
      body: {
        ...FAR_AWAY,
        accuracyM: 10,
        capturedAt: new Date(Date.now() - 7 * 3600_000).toISOString(),
      },
    });
    const response = await api(app).put('/v1/me/location', {
      token: user.token,
      body: { ...CHAMONIX, accuracyM: 10, capturedAt: new Date().toISOString() },
    });
    expect(response.status).toBe(400);
  });

  it('does not let a huge claimed error radius pay for a jump', async () => {
    const user = await createUser(app);
    created.push(user);

    // Paris -> Reims is ~130 km. Two fixes each claiming 100 km of error used
    // to knock 200 km off, making the jump look like no movement at all.
    await api(app).put('/v1/me/location', {
      token: user.token,
      body: { ...FAR_AWAY, accuracyM: 100_000, capturedAt: new Date().toISOString() },
    });
    const response = await api(app).put('/v1/me/location', {
      token: user.token,
      body: { lat: 49.2583, lng: 4.0317, accuracyM: 100_000, capturedAt: new Date().toISOString() }, // Reims, ~130 km
    });
    expect(response.status).toBe(400);
  });

  it('cannot set received_at itself', async () => {
    const user = await createUser(app);
    created.push(user);
    await putLocation(app, user, FAR_AWAY);

    // Even writing the column directly, as the user, is overwritten.
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query('set local role authenticated');
      await client.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: user.id, role: 'authenticated' }),
      ]);
      await client.query(
        `update public.user_locations set received_at = now() - interval '7 hours'
          where profile_id = $1`,
        [user.id],
      );
      const { rows } = await client.query<{ age: number }>(
        `select extract(epoch from now() - received_at) as age
           from public.user_locations where profile_id = $1`,
        [user.id],
      );
      expect(Number(rows[0]?.age)).toBeLessThan(5);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('counts refused attempts against the rate limit', async () => {
    const user = await createUser(app);
    created.push(user);
    await putLocation(app, user, FAR_AWAY);

    // Every one of these is refused as implausible. They must still spend
    // quota, or probing the check would be free.
    const before = await pool.query<{ hits: number }>(
      `select coalesce(sum(hits), 0)::int as hits from app.rate_limits
        where bucket_key = $1`,
      [`loc:${user.id}`],
    );
    for (let i = 0; i < 3; i += 1) {
      const r = await api(app).put('/v1/me/location', {
        token: user.token,
        body: { lat: 35.6762, lng: 139.6503, accuracyM: 10, capturedAt: new Date().toISOString() },
      });
      expect(r.status).toBe(400);
    }
    const after = await pool.query<{ hits: number }>(
      `select coalesce(sum(hits), 0)::int as hits from app.rate_limits
        where bucket_key = $1`,
      [`loc:${user.id}`],
    );
    expect(after.rows[0]!.hits - before.rows[0]!.hits).toBe(3);
  });

  // ---- the presence endpoint ---------------------------------------------

  it('answers "can I host or RSVP here" before anyone fills in a form', async () => {
    const user = await createUser(app);
    created.push(user);
    await putLocation(app, user, DOWN_THE_VALLEY);

    const response = await api(app).get('/v1/resorts/chamonix/presence', { token: user.token });
    expect(response.status).toBe(200);
    const { presence } = response.body as {
      presence: {
        hasFix: boolean;
        canJoinHere: boolean;
        canHostHere: boolean;
        distanceM: number;
      };
    };
    expect(presence.hasFix).toBe(true);
    expect(presence.canHostHere).toBe(true);
    expect(presence.canJoinHere).toBe(false);
    expect(presence.distanceM).toBeGreaterThan(20_000);
  });
});

/**
 * The helper predicates used to be callable by any signed-in user with any
 * user id, which turned them into a "where is this person" oracle and a way to
 * read a private attendee list. They are internal now; policies still call
 * them because a policy expression does not check the caller's EXECUTE rights.
 */
describe('the internal predicates are not reachable from a client role', () => {
  let pool: pg.Pool;

  beforeAll(() => {
    loadEnv();
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  });

  afterAll(async () => {
    await pool.end();
  });

  async function callAsAuthenticated(sql: string) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query('set local role authenticated');
      await client.query('select set_config($1, $2, true)', [
        'request.jwt.claims',
        JSON.stringify({ sub: '11111111-1111-4111-8111-111111111111', role: 'authenticated' }),
      ]);
      return await client.query(sql);
    } finally {
      await client.query('rollback').catch(() => {});
      client.release();
    }
  }

  const forbidden = [
    ["app.presence_of", "select * from app.presence_of('11111111-1111-4111-8111-111111111111'::uuid, (select id from public.resorts limit 1))"],
    ["app.is_near_resort", "select app.is_near_resort('11111111-1111-4111-8111-111111111111'::uuid, (select id from public.resorts limit 1))"],
    ["app.is_in_resort_region", "select app.is_in_resort_region('11111111-1111-4111-8111-111111111111'::uuid, (select id from public.resorts limit 1))"],
    ["app.is_event_member", "select app.is_event_member(gen_random_uuid(), '11111111-1111-4111-8111-111111111111'::uuid)"],
    ["app.is_reachable", "select app.is_reachable('11111111-1111-4111-8111-111111111111'::uuid)"],
    ["app.is_blocked", "select app.is_blocked(gen_random_uuid(), gen_random_uuid())"],
    ["app.can_see_event_pii", "select app.can_see_event_pii(gen_random_uuid(), gen_random_uuid())"],
    ["app.shares_revealed_event", "select app.shares_revealed_event(gen_random_uuid(), gen_random_uuid())"],
  ] as const;

  for (const [name, sql] of forbidden) {
    it(`refuses ${name}()`, async () => {
      await expect(callAsAuthenticated(sql)).rejects.toMatchObject({ code: '42501' });
    });
  }

  it('still allows the self-scoped ones', async () => {
    const result = await callAsAuthenticated(
      'select * from app.my_presence((select id from public.resorts limit 1))',
    );
    expect(result.rows).toHaveLength(1);
  });

  it('will not let one user spend another user rate-limit quota', async () => {
    // The bucket key is built from auth.uid() inside the function, so the only
    // thing a caller can influence is which of *their own* buckets is spent.
    const result = await callAsAuthenticated(
      `select app.consume_rate_limit('event:join', 1000, interval '1 minute') as allowed`,
    );
    expect(result.rows[0].allowed).toBe(true);

    await expect(
      callAsAuthenticated(
        `select app.consume_rate_limit('event:join:someone-else', 1, interval '1 minute')`,
      ),
    ).rejects.toMatchObject({ code: 'SK400' });
  });
});
