// Idempotent reference data. Safe against a live database.
import { withAdmin, sqlFilesIn } from './db.mjs';

await withAdmin(async (client) => {
  // The OSM file upserts ~3000 rows in one statement; hosted Supabase's role
  // default timeout cancels it. This applies to this session only.
  await client.query("set statement_timeout = '10min'");
  for (const file of sqlFilesIn('db/seed')) {
    process.stdout.write(`seeding ${file.name} ... `);
    await client.query(file.sql);
    console.log('ok');
  }
  const { rows } = await client.query('select count(*)::int as n from public.resorts');
  console.log(`resorts: ${rows[0].n}`);
});
