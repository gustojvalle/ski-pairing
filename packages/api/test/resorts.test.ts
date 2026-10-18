import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CHAMONIX, api, startTestServer } from './helpers.js';

/**
 * Resorts are the only thing a signed-out visitor can read. These check both
 * that the anonymous path actually works -- `anon` has no privilege on
 * public.events, so anything that reaches for event data has to go through a
 * SECURITY DEFINER aggregate -- and that it stops there.
 */
describe('resorts, without a token', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await startTestServer();
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('finds resorts by name', async () => {
    const response = await api(app).get('/v1/resorts', { query: { query: 'cham' } });
    expect(response.status).toBe(200);
    const { resorts } = response.body as { resorts: { slug: string }[] };
    expect(resorts.map((r) => r.slug)).toContain('chamonix');
  });

  it('finds resorts near a point, with an open meet-up count', async () => {
    const response = await api(app).get('/v1/resorts', {
      query: { lat: CHAMONIX.lat, lng: CHAMONIX.lng, radiusM: 60_000 },
    });
    expect(response.status).toBe(200);
    const { resorts } = response.body as {
      resorts: { slug: string; distanceM: number; openEventCount: number }[];
    };
    const chamonix = resorts.find((r) => r.slug === 'chamonix');
    expect(chamonix).toBeDefined();
    expect(chamonix!.distanceM).toBeLessThan(1000);
    expect(typeof chamonix!.openEventCount).toBe('number');
  });

  it('fetches one resort by slug', async () => {
    const response = await api(app).get('/v1/resorts/zermatt');
    expect(response.status).toBe(200);
    expect((response.body as { resort: { name: string } }).resort.name).toBe('Zermatt');
  });

  it('will not serve anything else without a token', async () => {
    for (const url of ['/v1/me', '/v1/events?lat=45.9&lng=6.8', '/v1/blocks']) {
      const response = await api(app).get(url);
      expect(response.status).toBe(401);
    }
  });
});
