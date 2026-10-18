// Idempotent reference data. Safe against a live database.
import { withAdmin, sqlFilesIn } from './db.mjs';

await withAdmin(async (client) => {
  for (const file of sqlFilesIn('db/seed')) {
    process.stdout.write(`seeding ${file.name} ... `);
    await client.query(file.sql);
    console.log('ok');
  }
  const { rows } = await client.query('select count(*)::int as n from public.resorts');
  console.log(`resorts: ${rows[0].n}`);
});
