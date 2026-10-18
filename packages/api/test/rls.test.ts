import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { loadEnv } from './helpers.js';

/**
 * These talk to Postgres directly as the `authenticated` role, bypassing the
 * API entirely. If someone ever gets hold of a database connection -- an
 * exposed pooler, a compromised service -- these are the rules that still hold.
 */
describe('row-level security, with the API taken out of the picture', () => {
  let pool: pg.Pool;
  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';

  async function asUser(userId: string, sql: string, params: unknown[] = []) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query('set local role authenticated');
      await client.query('select set_config($1, $2, true)', [
        'request.jwt.claims',
        JSON.stringify({ sub: userId, role: 'authenticated' }),
      ]);
      const result = await client.query(sql, params);
      await client.query('commit');
      return result;
    } catch (err) {
      await client.query('rollback').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    loadEnv();
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
    const admin = new pg.Pool({ connectionString: process.env.ADMIN_DATABASE_URL, max: 2 });
    await admin.query(
      `insert into auth.users (id, email) values ($1, 'a@example.test'), ($2, 'b@example.test')
       on conflict (id) do nothing`,
      [userA, userB],
    );
    await admin.query(
      `insert into public.profiles (id, handle, display_name, discipline)
       values ($1, 'rls_user_a', 'A', 'ski'), ($2, 'rls_user_b', 'B', 'snowboard')
       on conflict (id) do nothing`,
      [userA, userB],
    );
    await admin.query(
      `insert into public.profile_socials (profile_id, platform, handle)
       values ($1, 'instagram', 'secret_a'), ($2, 'instagram', 'secret_b')
       on conflict do nothing`,
      [userA, userB],
    );
    await admin.query(
      `insert into public.user_locations (profile_id, location, accuracy_m, captured_at)
       values ($1, st_setsrid(st_makepoint(6.8694, 45.9237), 4326)::geography, 10, now())
       on conflict (profile_id) do nothing`,
      [userA],
    );
    await admin.end();
  }, 60_000);

  afterAll(async () => {
    const admin = new pg.Pool({ connectionString: process.env.ADMIN_DATABASE_URL, max: 2 });
    await admin.query('delete from auth.users where id = any($1::uuid[])', [[userA, userB]]);
    await admin.end();
    await pool.end();
  });

  it('never lets one user read another user contact handles without a shared event', async () => {
    const own = await asUser(userA, 'select handle from public.profile_socials');
    expect(own.rows.map((r) => r.handle)).toEqual(['secret_a']);

    const other = await asUser(
      userB,
      'select handle from public.profile_socials where profile_id = $1',
      [userA],
    );
    expect(other.rows).toHaveLength(0);
  });

  it('never lets anyone read another user position', async () => {
    const own = await asUser(userA, 'select profile_id from public.user_locations');
    expect(own.rows).toHaveLength(1);

    const other = await asUser(userB, 'select profile_id from public.user_locations');
    expect(other.rows).toHaveLength(0);
  });

  it('refuses a forged row that claims to belong to someone else', async () => {
    await expect(
      asUser(userB, `insert into public.blocks (blocker_id, blocked_id) values ($1, $2)`, [
        userA,
        userB,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('does not expose the seat counter to client writes', async () => {
    await expect(
      asUser(userA, 'update public.events set participant_count = 0'),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('cannot read the meeting point of an event it has nothing to do with', async () => {
    const rows = await asUser(userB, 'select event_id from public.event_locations');
    expect(rows.rows).toHaveLength(0);
  });
});
