import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { SignJWT } from 'jose';
import pg from 'pg';
import { DEV_ISSUER } from '../src/auth/verify.js';
import { loadConfig } from '../src/config.js';
import type { Config } from '../src/config.js';
import { assertAvatarAllowed } from '../src/routes/helpers.js';
import { adminClient, api, cleanupUsers, createUser, startTestServer } from './helpers.js';
import type { TestUser } from './helpers.js';

describe('hardening', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  const created: TestUser[] = [];

  beforeAll(async () => {
    app = await startTestServer();
    pool = adminClient();
  });

  afterAll(async () => {
    await cleanupUsers(pool, created);
    await pool.end();
    await app.close();
  });

  // ---- tokens --------------------------------------------------------------

  it('refuses Supabase anonymous sign-ins', async () => {
    const token = await new SignJWT({ role: 'authenticated', is_anonymous: true })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(randomUUID())
      .setIssuer(DEV_ISSUER)
      .setAudience(app.config.SUPABASE_JWT_AUD)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(app.config.DEV_AUTH_SECRET!));

    const response = await api(app).get('/v1/me', { token });
    expect(response.status).toBe(401);
  });

  it('ignores a bad token on public routes and refuses it on private ones', async () => {
    const bad = 'not.a.token';
    expect((await api(app).get('/v1/resorts', { token: bad, query: { query: 'cham' } })).status).toBe(200);
    expect((await api(app).get('/v1/me', { token: bad })).status).toBe(401);
    expect((await api(app).get('/v1/me')).status).toBe(401);
  });

  // ---- avatars ---------------------------------------------------------------

  it('only accepts avatars from our own storage', () => {
    const config = {
      AVATAR_URL_PREFIXES: ['https://ref.supabase.co/storage/v1/object/public/avatars/'],
    } as Config;
    const ok = 'https://ref.supabase.co/storage/v1/object/public/avatars/u/1.png';

    expect(() => assertAvatarAllowed(config, ok)).not.toThrow();
    expect(() => assertAvatarAllowed(config, undefined)).not.toThrow();
    expect(() => assertAvatarAllowed(config, '')).not.toThrow();
    expect(() => assertAvatarAllowed(config, 'https://tracker.example/p.png')).toThrow();
    expect(() =>
      assertAvatarAllowed(
        config,
        'https://ref.supabase.co/storage/v1/object/public/avatars/../private/x.png',
      ),
    ).toThrow();
    expect(() =>
      assertAvatarAllowed(config, 'https://ref.supabase.co.tracker.example/storage/v1/object/public/avatars/x'),
    ).toThrow();
  });

  it('rejects a third-party avatar through the API', async () => {
    const user = await createUser(app);
    created.push(user);
    const response = await api(app).patch('/v1/me', {
      token: user.token,
      body: { avatarUrl: 'https://tracker.example/pixel.png' },
    });
    expect(response.status).toBe(400);
  });

  // ---- resort search -------------------------------------------------------

  it('treats LIKE wildcards in a search as literal characters', async () => {
    const all = await api(app).get('/v1/resorts', { query: { query: '%' } });
    expect(all.status).toBe(200);
    expect((all.body as { resorts: unknown[] }).resorts).toHaveLength(0);
  });

  // ---- health ----------------------------------------------------------------

  it('shows pool stats only to the host itself', async () => {
    const local = await app.inject({ method: 'GET', url: '/v1/health' });
    expect(JSON.parse(local.body)).toHaveProperty('pool');

    const remote = await app.inject({
      method: 'GET',
      url: '/v1/health',
      remoteAddress: '203.0.113.7',
    });
    expect(JSON.parse(remote.body)).toEqual({ status: 'ok' });
  });

  // ---- config --------------------------------------------------------------

  it('takes TRUST_PROXY as hops or addresses, never a blanket true', () => {
    const base = { ...process.env };
    const withProxy = (v: string | undefined) => loadConfig({ ...base, TRUST_PROXY: v }).TRUST_PROXY;

    expect(withProxy(undefined)).toBe(false);
    expect(withProxy('false')).toBe(false);
    expect(withProxy('1')).toBe(1);
    expect(withProxy('10.0.0.0/8, 127.0.0.1')).toEqual(['10.0.0.0/8', '127.0.0.1']);
    expect(() => withProxy('true')).toThrow(/proxy hops/);
  });
});
