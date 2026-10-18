import pg from 'pg';
import { adminUrl } from './db.mjs';

const deadline = Date.now() + 60_000;
for (;;) {
  const client = new pg.Client({ connectionString: adminUrl(), connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    await client.query('select 1');
    await client.end();
    console.log('database ready');
    process.exit(0);
  } catch (err) {
    await client.end().catch(() => {});
    if (Date.now() > deadline) {
      console.error('database did not become ready:', err.message);
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
