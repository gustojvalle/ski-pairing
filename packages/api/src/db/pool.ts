import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { ConnectionOptions } from 'node:tls';
import type { Config } from '../config.js';

const { Pool, types } = pg;

// Return numeric/int8 as JS numbers where we know the range is safe. Counts and
// distances come back as strings otherwise, which quietly poisons arithmetic.
types.setTypeParser(20, (v) => Number(v)); // int8
types.setTypeParser(1700, (v) => Number(v)); // numeric

export type Db = pg.PoolClient;

export interface DatabaseHandles {
  /** Runs `fn` as the signed-in user, inside one transaction, with RLS on. */
  asUser<T>(claims: JwtClaims, fn: (db: Db) => Promise<T>): Promise<T>;
  /** Runs `fn` as the anonymous role. Used for public reads only. */
  asAnon<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  /** Elevated pool for migrations/dev tooling. Absent unless configured. */
  admin: pg.Pool | null;
  healthy(): Promise<boolean>;
  stats(): { total: number; idle: number; waiting: number };
  close(): Promise<void>;
}

export interface JwtClaims {
  sub: string;
  role: string;
  email?: string;
}

/**
 * Verified TLS when a CA is configured. Supabase signs with its own root, so
 * the system trust store alone cannot verify it -- and without this, `pg`
 * connects in plain text.
 */
function tlsOptions(config: Config): ConnectionOptions | undefined {
  const cert = config.DATABASE_CA_CERT;
  if (!cert) return undefined;
  // Either the PEM itself (hosts that only take env vars, e.g. Railway) or a path to it.
  const ca = cert.includes('-----BEGIN') ? cert.replace(/\\n/g, '\n') : readFileSync(cert, 'utf8');
  return { ca, rejectUnauthorized: true };
}

export function createDatabase(config: Config, log?: { error: (o: unknown, m: string) => void }) {
  const ssl = tlsOptions(config);
  const pool = new Pool({
    connectionString: config.DATABASE_URL,
    ...(ssl ? { ssl } : {}),
    max: config.PGPOOL_MAX,
    idleTimeoutMillis: config.PGPOOL_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: config.PGPOOL_CONNECTION_TIMEOUT_MS,
    // Recycle connections so a long-lived process cannot pin a bad backend,
    // and so rolling database restarts drain cleanly.
    maxLifetimeSeconds: 1800,
    allowExitOnIdle: false,
    application_name: 'ski-pairing-api',
    keepAlive: true,
  });

  // A pool-level error (backend killed, network blip) must not take the
  // process down; pg already removes the client from the pool.
  pool.on('error', (err) => log?.error({ err }, 'idle postgres client error'));

  const admin = config.ADMIN_DATABASE_URL
    ? new Pool({
        connectionString: config.ADMIN_DATABASE_URL,
        max: 2,
        application_name: 'ski-pairing-admin',
        ...(ssl ? { ssl } : {}),
      })
    : null;
  admin?.on('error', (err) => log?.error({ err }, 'idle admin postgres client error'));

  /**
   * Every request runs inside one transaction that begins by dropping to a
   * client role and publishing the JWT claims. Two consequences:
   *
   *  - `auth.uid()` in RLS policies resolves to the caller, so the database
   *    enforces access control even when a handler forgets to.
   *  - Everything is SET LOCAL, so it is scoped to the transaction and safe
   *    under PgBouncer/Supavisor transaction pooling, where a connection is
   *    handed to a different request the moment the transaction commits.
   */
  async function runAs<T>(role: 'authenticated' | 'anon', claims: JwtClaims | null, fn: (db: Db) => Promise<T>) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(`set local statement_timeout = ${Number(config.PG_STATEMENT_TIMEOUT_MS)}`);
      await client.query('set local idle_in_transaction_session_timeout = 10000');
      await client.query(role === 'authenticated' ? 'set local role authenticated' : 'set local role anon');
      await client.query('select set_config($1, $2, true)', [
        'request.jwt.claims',
        claims ? JSON.stringify(claims) : '',
      ]);

      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (err) {
      // Best-effort: if the connection is already broken, release() below
      // discards it anyway.
      await client.query('rollback').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const db: DatabaseHandles = {
    asUser: (claims, fn) => runAs('authenticated', claims, fn),
    asAnon: (fn) => runAs('anon', null, fn),
    admin,
    async healthy() {
      try {
        const client = await pool.connect();
        try {
          await client.query('select 1');
          return true;
        } finally {
          client.release();
        }
      } catch {
        return false;
      }
    },
    stats: () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }),
    async close() {
      await Promise.allSettled([pool.end(), admin?.end()]);
    },
  };

  return db;
}
