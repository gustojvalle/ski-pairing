import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { buildServer } from '../src/server.js';

// Tests run against the real local Postgres. The point of most of them is that
// the *database* enforces a rule, so mocking it away would test nothing.
// They read `.env.docker`, not `.env`: `.env` points at the hosted project,
// and these tests create and delete users and rows.
export function loadEnv(): void {
  try {
    const raw = readFileSync(resolve(process.cwd(), '../../.env.docker'), 'utf8');
    for (const line of raw.split('\n')) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      const [, key, value] = match;
      if (key && process.env[key] === undefined) process.env[key] = value?.trim() ?? '';
    }
  } catch {
    // CI may inject the environment directly.
  }
  assertLocalDatabase();
}

function assertLocalDatabase(): void {
  for (const key of ['DATABASE_URL', 'ADMIN_DATABASE_URL']) {
    const url = process.env[key];
    if (!url) continue;
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {
      /* unparseable: refuse below */
    }
    if (!['localhost', '127.0.0.1', '::1', 'db'].includes(host)) {
      throw new Error(`${key} points at "${host}". Tests only run against a local database.`);
    }
  }
}

export const CHAMONIX = { lat: 45.9237, lng: 6.8694 };
export const FAR_AWAY = { lat: 48.8566, lng: 2.3522 }; // Paris

export interface TestUser {
  id: string;
  email: string;
  handle: string;
  token: string;
}

export async function startTestServer(): Promise<FastifyInstance> {
  loadEnv();
  const app = await buildServer(loadConfig());
  await app.ready();
  return app;
}

export function adminClient(): pg.Pool {
  return new pg.Pool({ connectionString: process.env.ADMIN_DATABASE_URL, max: 4 });
}

interface RequestOptions {
  token?: string;
  body?: unknown;
  query?: Record<string, string | number>;
}

export function api(app: FastifyInstance) {
  const call = async (method: string, url: string, options: RequestOptions = {}) => {
    const response = await app.inject({
      method: method as 'GET',
      url,
      ...(options.query ? { query: Object.fromEntries(
        Object.entries(options.query).map(([k, v]) => [k, String(v)]),
      ) } : {}),
      ...(options.token ? { headers: { authorization: `Bearer ${options.token}` } } : {}),
      ...(options.body !== undefined ? { payload: options.body as object } : {}),
    });
    let json: unknown = null;
    if (response.body) {
      try {
        json = JSON.parse(response.body);
      } catch {
        json = response.body;
      }
    }
    return { status: response.statusCode, body: json as never };
  };

  return {
    get: (url: string, options?: RequestOptions) => call('GET', url, options),
    post: (url: string, options?: RequestOptions) => call('POST', url, options),
    put: (url: string, options?: RequestOptions) => call('PUT', url, options),
    patch: (url: string, options?: RequestOptions) => call('PATCH', url, options),
    delete: (url: string, options?: RequestOptions) => call('DELETE', url, options),
  };
}

/** Signs a user up, gives them a profile and one contact handle. */
export async function createUser(
  app: FastifyInstance,
  overrides: {
    discipline?: 'ski' | 'snowboard' | 'both';
    withSocials?: boolean;
    /** Record a position straight away. Hosting is geofenced, so a host needs one. */
    at?: { lat: number; lng: number };
  } = {},
): Promise<TestUser> {
  const client = api(app);
  const suffix = randomUUID().replace(/-/g, '').slice(0, 12);
  const email = `test_${suffix}@example.test`;
  const handle = `t${suffix}`;

  const tokenResponse = await client.post('/v1/auth/dev-token', { body: { email } });
  if (tokenResponse.status !== 200) {
    throw new Error(`dev-token failed: ${JSON.stringify(tokenResponse.body)}`);
  }
  const { accessToken, userId } = tokenResponse.body as { accessToken: string; userId: string };

  const profileResponse = await client.post('/v1/me', {
    token: accessToken,
    body: {
      handle,
      displayName: `Test ${suffix.slice(0, 4)}`,
      discipline: overrides.discipline ?? 'ski',
      skillLevel: 'intermediate',
    },
  });
  if (profileResponse.status !== 201) {
    throw new Error(`profile failed: ${JSON.stringify(profileResponse.body)}`);
  }

  if (overrides.withSocials !== false) {
    const socialsResponse = await client.put('/v1/me/socials', {
      token: accessToken,
      body: { socials: [{ platform: 'instagram', handle: `rider_${suffix.slice(0, 8)}` }] },
    });
    if (socialsResponse.status !== 200) {
      throw new Error(`socials failed: ${JSON.stringify(socialsResponse.body)}`);
    }
  }

  const user: TestUser = { id: userId, email, handle, token: accessToken };
  if (overrides.at) await putLocation(app, user, overrides.at);
  return user;
}

export async function putLocation(
  app: FastifyInstance,
  user: TestUser,
  point: { lat: number; lng: number },
): Promise<void> {
  const response = await api(app).put('/v1/me/location', {
    token: user.token,
    body: { ...point, accuracyM: 20, capturedAt: new Date().toISOString() },
  });
  if (response.status !== 200) {
    throw new Error(`location failed: ${JSON.stringify(response.body)}`);
  }
}

export async function resortId(pool: pg.Pool, slug: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>('select id from public.resorts where slug = $1', [
    slug,
  ]);
  const id = rows[0]?.id;
  if (!id) throw new Error(`resort ${slug} is not seeded`);
  return id;
}

export function hoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

export async function cleanupUsers(pool: pg.Pool, users: TestUser[]): Promise<void> {
  if (users.length === 0) return;
  await pool.query('delete from auth.users where id = any($1::uuid[])', [users.map((u) => u.id)]);
}
