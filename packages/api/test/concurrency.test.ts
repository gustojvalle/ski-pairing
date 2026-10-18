import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import {
  CHAMONIX,
  adminClient,
  api,
  cleanupUsers,
  createUser,
  hoursFromNow,
  putLocation,
  resortId,
  startTestServer,
} from './helpers.js';
import type { TestUser } from './helpers.js';

/**
 * The seat count is the one place where two users genuinely race each other.
 * These tests run real concurrent requests against real Postgres, because the
 * guarantee lives in a conditional UPDATE and a READ COMMITTED re-check -- not
 * in anything the API could be trusted to do on its own.
 */
describe('joining an event under concurrency', () => {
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

  it('never sells more seats than the capacity, however many people press join at once', async () => {
    const client = api(app);
    const chamonix = await resortId(pool, 'chamonix');

    const host = await createUser(app, { at: CHAMONIX });
    created.push(host);

    const capacity = 4; // host + 3 others
    const eventResponse = await client.post('/v1/events', {
      token: host.token,
      body: {
        resortId: chamonix,
        title: 'Dawn patrol on the Grands Montets',
        discipline: 'ski',
        startsAt: hoursFromNow(30),
        endsAt: hoursFromNow(34),
        capacity,
        meetingPoint: 'Bottom of the Lognan gondola, by the ticket office',
      },
    });
    expect(eventResponse.status).toBe(201);
    const eventId = (eventResponse.body as { event: { id: string } }).event.id;

    // Twelve people, all standing at the resort, all pressing join together.
    const contenders = await Promise.all(
      Array.from({ length: 12 }, () => createUser(app)),
    );
    created.push(...contenders);
    await Promise.all(contenders.map((user) => putLocation(app, user, CHAMONIX)));

    const results = await Promise.all(
      contenders.map((user) =>
        client.post(`/v1/events/${eventId}/join`, { token: user.token, body: CHAMONIX }),
      ),
    );

    const accepted = results.filter((r) => r.status === 200);
    const full = results.filter(
      (r) => r.status === 409 && (r.body as { error: { code: string } }).error.code === 'event_full',
    );

    expect(accepted).toHaveLength(capacity - 1);
    expect(full).toHaveLength(contenders.length - (capacity - 1));

    const { rows } = await pool.query<{ participant_count: number; actual: number }>(
      `select e.participant_count,
              (select count(*) from public.event_participants p
                where p.event_id = e.id and p.status = 'joined')::int as actual
         from public.events e where e.id = $1`,
      [eventId],
    );
    // The denormalised counter and the rows it summarises must agree, and
    // neither may exceed capacity.
    expect(rows[0]?.participant_count).toBe(capacity);
    expect(rows[0]?.actual).toBe(capacity);
  }, 120_000);

  it('frees the seat again when someone leaves, and lets the next person in', async () => {
    const client = api(app);
    const chamonix = await resortId(pool, 'chamonix');

    const host = await createUser(app, { at: CHAMONIX });
    const first = await createUser(app);
    const second = await createUser(app);
    created.push(host, first, second);
    await Promise.all([putLocation(app, first, CHAMONIX), putLocation(app, second, CHAMONIX)]);

    const eventResponse = await client.post('/v1/events', {
      token: host.token,
      body: {
        resortId: chamonix,
        title: 'Two of us only',
        discipline: 'snowboard',
        startsAt: hoursFromNow(30),
        endsAt: hoursFromNow(33),
        capacity: 2,
        meetingPoint: 'Top of the Brevent cable car',
      },
    });
    const eventId = (eventResponse.body as { event: { id: string } }).event.id;

    expect((await client.post(`/v1/events/${eventId}/join`, { token: first.token })).status).toBe(200);

    const rejected = await client.post(`/v1/events/${eventId}/join`, { token: second.token });
    expect(rejected.status).toBe(409);
    expect((rejected.body as { error: { code: string } }).error.code).toBe('event_full');

    expect((await client.post(`/v1/events/${eventId}/leave`, { token: first.token })).status).toBe(200);

    const retry = await client.post(`/v1/events/${eventId}/join`, { token: second.token });
    expect(retry.status).toBe(200);
    expect((retry.body as { event: { participantCount: number } }).event.participantCount).toBe(2);
  }, 60_000);

  it('refuses two overlapping trips for the same person', async () => {
    const client = api(app);
    const chamonix = await resortId(pool, 'chamonix');
    const verbier = await resortId(pool, 'verbier');
    const user = await createUser(app, { at: CHAMONIX });
    created.push(user);

    const first = await client.post('/v1/me/stays', {
      token: user.token,
      body: { resortId: chamonix, startsOn: '2027-01-10', endsOn: '2027-01-17' },
    });
    expect(first.status).toBe(201);

    const overlapping = await client.post('/v1/me/stays', {
      token: user.token,
      body: { resortId: verbier, startsOn: '2027-01-15', endsOn: '2027-01-20' },
    });
    expect(overlapping.status).toBe(409);
  }, 60_000);
});
