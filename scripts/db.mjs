import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';

export function adminUrl() {
  const url = process.env.ADMIN_DATABASE_URL
    ?? 'postgres://postgres:postgres@localhost:54322/ski_pairing';
  return url;
}

export async function withAdmin(fn) {
  const client = new pg.Client({ connectionString: adminUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export function sqlFilesIn(dir) {
  const abs = resolve(process.cwd(), dir);
  return readdirSync(abs)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => ({ name: f, path: join(abs, f), sql: readFileSync(join(abs, f), 'utf8') }));
}
