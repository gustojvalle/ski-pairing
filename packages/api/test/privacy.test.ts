import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import {
  CHAMONIX,
  FAR_AWAY,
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
 * The product promise: your contact details and the exact meeting point reach
 * only the people you are actually meeting, and only on the day. These tests
 * check the promise from the outside -- through the API, as another user.
 */
describe('what other people can see', () => {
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

  async function makeEvent(host: TestUser, startsInHours: number, capacity = 4) {
    const chamonix = await resortId(pool, 'chamonix');
    const response = await api(app).post('/v1/events', {
      token: host.token,
      body: {
        resortId: chamonix,
        title: 'Powder laps',
        discipline: 'both',
        startsAt: hoursFromNow(startsInHours),
        endsAt: hoursFromNow(startsInHours + 3),
        capacity,
        meetingPoint: 'Aiguille du Midi ticket hall, under the departures board',
      },
    });
    expect(response.status).toBe(201);
    return (response.body as { event: { id: string; revealAt: string } }).event;
  }

  it('hides the meeting point from someone who has not joined', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    const stranger = await createUser(app);
    created.push(host, stranger);

    // Starting in two hours, so the reveal window is already open for members.
    const event = await makeEvent(host, 2);

    const seen = await api(app).get(`/v1/events/${event.id}`, { token: stranger.token });
    expect(seen.status).toBe(200);
    const body = seen.body as { event: { meetingPoint: string | null; participants: unknown[] } };
    expect(body.event.meetingPoint).toBeNull();
  }, 60_000);

  it('hides the meeting point from a member until the day of the event', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    const joiner = await createUser(app);
    created.push(host, joiner);
    await putLocation(app, joiner, CHAMONIX);

    const future = await makeEvent(host, 24 * 6); // six days out
    const joined = await api(app).post(`/v1/events/${future.id}/join`, { token: joiner.token });
    expect(joined.status).toBe(200);
    expect((joined.body as { event: { meetingPoint: string | null } }).event.meetingPoint).toBeNull();

    const today = await makeEvent(host, 3); // later today, local time
    const joinedToday = await api(app).post(`/v1/events/${today.id}/join`, { token: joiner.token });
    expect(joinedToday.status).toBe(200);
    expect((joinedToday.body as { event: { meetingPoint: string | null } }).event.meetingPoint).toBe(
      'Aiguille du Midi ticket hall, under the departures board',
    );
  }, 60_000);

  it('releases contact handles only to co-attendees, only once the day starts', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    const joiner = await createUser(app);
    const stranger = await createUser(app);
    created.push(host, joiner, stranger);
    await putLocation(app, joiner, CHAMONIX);

    const strangerView = await api(app).get(`/v1/profiles/${host.handle}`, {
      token: stranger.token,
    });
    expect(strangerView.status).toBe(200);
    expect((strangerView.body as { profile: { socials?: unknown } }).profile.socials).toBeUndefined();

    const event = await makeEvent(host, 2);
    await api(app).post(`/v1/events/${event.id}/join`, { token: joiner.token });

    const joinerView = await api(app).get(`/v1/profiles/${host.handle}`, { token: joiner.token });
    const socials = (joinerView.body as { profile: { socials?: unknown[] } }).profile.socials;
    expect(socials).toHaveLength(1);

    // The stranger's view has not changed.
    const strangerAgain = await api(app).get(`/v1/profiles/${host.handle}`, {
      token: stranger.token,
    });
    expect(
      (strangerAgain.body as { profile: { socials?: unknown } }).profile.socials,
    ).toBeUndefined();
  }, 60_000);

  it('does not reveal who is attending to a non-member', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    const joiner = await createUser(app);
    const stranger = await createUser(app);
    created.push(host, joiner, stranger);
    await putLocation(app, joiner, CHAMONIX);

    const event = await makeEvent(host, 2);
    await api(app).post(`/v1/events/${event.id}/join`, { token: joiner.token });

    const strangerView = await api(app).get(`/v1/events/${event.id}`, { token: stranger.token });
    const body = strangerView.body as {
      event: { participants: unknown[]; participantCount: number };
    };
    // The count is public -- "2 going" is the whole point of the listing --
    // but the identities are not.
    expect(body.event.participantCount).toBe(2);
    expect(body.event.participants).toHaveLength(0);
  }, 60_000);

  it('refuses an RSVP from someone who is not at the resort', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    const distant = await createUser(app);
    created.push(host, distant);
    await putLocation(app, distant, FAR_AWAY);

    const event = await makeEvent(host, 5);
    const attempt = await api(app).post(`/v1/events/${event.id}/join`, { token: distant.token });
    expect(attempt.status).toBe(403);
    expect((attempt.body as { error: { code: string } }).error.code).toBe('not_at_resort');
  }, 60_000);

  it('refuses an RSVP from someone with no way to be contacted', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    const silent = await createUser(app, { withSocials: false });
    created.push(host, silent);
    await putLocation(app, silent, CHAMONIX);

    const event = await makeEvent(host, 5);
    const attempt = await api(app).post(`/v1/events/${event.id}/join`, { token: silent.token });
    expect(attempt.status).toBe(412);
    expect((attempt.body as { error: { code: string } }).error.code).toBe('contact_required');
  }, 60_000);

  it('refuses to host an event without contact details', async () => {
    const silent = await createUser(app, { withSocials: false });
    created.push(silent);
    const chamonix = await resortId(pool, 'chamonix');

    const attempt = await api(app).post('/v1/events', {
      token: silent.token,
      body: {
        resortId: chamonix,
        title: 'Unreachable host',
        discipline: 'ski',
        startsAt: hoursFromNow(30),
        endsAt: hoursFromNow(33),
        capacity: 3,
        meetingPoint: 'Somewhere',
      },
    });
    expect(attempt.status).toBe(412);
    expect((attempt.body as { error: { code: string } }).error.code).toBe('contact_required');
  }, 60_000);

  it('puts the map pin near the resort, not on the meeting point', async () => {
    const host = await createUser(app, { at: CHAMONIX });
    created.push(host);
    const event = await makeEvent(host, 2);

    const search = await api(app).get('/v1/events', {
      token: host.token,
      query: { lat: CHAMONIX.lat, lng: CHAMONIX.lng, radiusM: 30_000 },
    });
    const cards = (search.body as { events: { id: string; pin: { lat: number; lng: number } }[] })
      .events;
    const card = cards.find((c) => c.id === event.id);
    expect(card).toBeDefined();
    // Blurred, but still recognisably at Chamonix.
    const offsetM =
      Math.hypot(card!.pin.lat - CHAMONIX.lat, card!.pin.lng - CHAMONIX.lng) * 111_000;
    expect(offsetM).toBeGreaterThan(50);
    expect(offsetM).toBeLessThan(1500);
  }, 60_000);
});
