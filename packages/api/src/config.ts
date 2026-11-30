import { z } from 'zod';

const boolish = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  ADMIN_DATABASE_URL: z.string().optional(),
  /** CA that signs the database's certificate (Supabase's own): a PEM file path or the PEM text. */
  DATABASE_CA_CERT: z.string().optional(),
  PGPOOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  PGPOOL_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10_000),
  PGPOOL_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(500).default(5_000),
  PG_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(8_000),

  CORS_ORIGINS: csv,

  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_JWT_AUD: z.string().default('authenticated'),
  SUPABASE_JWT_ISSUER: z.string().optional(),
  SUPABASE_JWT_SECRET: z.string().optional(),

  DEV_AUTH_ENABLED: boolish,
  DEV_AUTH_SECRET: z.string().optional(),

  BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(1_000_000).default(64 * 1024),
  /**
   * Which proxies may set X-Forwarded-For. A hop count ("1") or a list of
   * proxy addresses/CIDRs. Never a blanket "true": that trusts the header from
   * anyone, and the client IP becomes whatever the client says it is.
   */
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v, ctx): false | number | string[] => {
      const value = (v ?? '').trim();
      if (value === '' || value === 'false') return false;
      if (value === 'true') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Use the number of proxy hops (e.g. 1) or the proxy addresses, not "true".',
        });
        return z.NEVER;
      }
      if (/^\d+$/.test(value)) return Number(value) === 0 ? false : Number(value);
      return value.split(',').map((s) => s.trim()).filter(Boolean);
    }),

  /**
   * URL prefixes an avatar may point at. Defaults to the project's public
   * `avatars` Storage bucket. Anything else is a third-party image every
   * viewer's device would fetch -- a tracking pixel.
   */
  AVATAR_URL_PREFIXES: csv,
});

export type Config = z.infer<typeof schema> & { isProduction: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Platforms such as Railway assign the port in PORT.
  const parsed = schema.safeParse({ ...env, API_PORT: env.API_PORT ?? env.PORT });
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
  }
  const config = parsed.data;
  const isProduction = config.NODE_ENV === 'production';

  // Supabase signs with iss = <project url>/auth/v1. Checking it is defence
  // in depth on top of the signature, so default it rather than skip it.
  if (config.SUPABASE_URL && !config.SUPABASE_JWT_ISSUER) {
    config.SUPABASE_JWT_ISSUER = `${config.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1`;
  }

  // Fail fast rather than starting a server that is quietly insecure.
  if (isProduction) {
    if (config.DEV_AUTH_ENABLED) {
      throw new Error('DEV_AUTH_ENABLED must be off in production.');
    }
    if (!config.SUPABASE_URL && !config.SUPABASE_JWT_SECRET) {
      throw new Error('Set SUPABASE_URL (JWKS) or SUPABASE_JWT_SECRET so tokens can be verified.');
    }
    if (config.CORS_ORIGINS.length === 0) {
      throw new Error('CORS_ORIGINS must list the exact origins allowed to call this API.');
    }
    if (config.CORS_ORIGINS.includes('*')) {
      throw new Error('CORS_ORIGINS cannot be "*" — the API serves credentialed requests.');
    }
  }

  // Browsers send Origin as scheme://host[:port] -- no path, no trailing slash.
  // Compare against that exact form, so "https://x.app/" or a quoted value
  // still matches instead of silently rejecting every request.
  config.CORS_ORIGINS = config.CORS_ORIGINS.map(toOrigin);

  if (isProduction) {
    if (!isLocalHost(config.DATABASE_URL) && !config.DATABASE_CA_CERT) {
      throw new Error('Set DATABASE_CA_CERT: a remote database must be reached over verified TLS.');
    }
  }

  // The API must never hold a connection that can bypass row-level security.
  // On Supabase `postgres` has BYPASSRLS, and through the pooler its user name
  // is spelled `postgres.<project-ref>`.
  if (['postgres', 'supabase_admin'].includes(databaseRole(config.DATABASE_URL))) {
    throw new Error(
      'DATABASE_URL logs in as an admin role, which bypasses RLS. Use the API role ' +
        '(`npm run db:api-role`; locally, `authenticator`).',
    );
  }

  if (config.AVATAR_URL_PREFIXES.length === 0 && config.SUPABASE_URL) {
    config.AVATAR_URL_PREFIXES = [
      `${config.SUPABASE_URL.replace(/\/+$/, '')}/storage/v1/object/public/avatars/`,
    ];
  }
  for (const prefix of config.AVATAR_URL_PREFIXES) {
    if (!/^https?:\/\/[^/]+\/.*\/$/.test(prefix)) {
      throw new Error(`AVATAR_URL_PREFIXES entries must be absolute URLs ending in "/": ${prefix}`);
    }
  }

  if (config.DEV_AUTH_ENABLED && !config.DEV_AUTH_SECRET) {
    throw new Error('DEV_AUTH_ENABLED requires DEV_AUTH_SECRET.');
  }

  return { ...config, isProduction };
}

/** Normalises a CORS_ORIGINS entry to the exact form a browser sends. */
export function toOrigin(entry: string): string {
  const value = entry.replace(/^["']|["']$/g, '').trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`CORS_ORIGINS entry is not a URL: ${entry}`);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`CORS_ORIGINS entries must be origins like https://app.example.com, got: ${entry}`);
  }
  return url.origin;
}

/** The Postgres role a connection string logs in as, minus Supavisor's `.<ref>`. */
export function databaseRole(url: string): string {
  try {
    return decodeURIComponent(new URL(url).username).split('.')[0] ?? '';
  } catch {
    return '';
  }
}

export function isLocalHost(url: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}
