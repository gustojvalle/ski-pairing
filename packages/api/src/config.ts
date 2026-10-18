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
  TRUST_PROXY: boolish,
});

export type Config = z.infer<typeof schema> & { isProduction: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
  }
  const config = parsed.data;
  const isProduction = config.NODE_ENV === 'production';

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
    // The API must never hold a connection that can bypass row-level security.
    if (/^postgres(ql)?:\/\/(postgres|supabase_admin)[:@]/i.test(config.DATABASE_URL)) {
      throw new Error(
        'DATABASE_URL points at a superuser role. Use the `authenticator` role so RLS applies.',
      );
    }
  }

  if (config.DEV_AUTH_ENABLED && !config.DEV_AUTH_SECRET) {
    throw new Error('DEV_AUTH_ENABLED requires DEV_AUTH_SECRET.');
  }

  return { ...config, isProduction };
}
