// Applies supabase/migrations/*.sql in order, once each, inside a transaction.
// The same files are what `supabase db push` applies to a hosted project.
import { createHash } from 'node:crypto';
import { withAdmin, sqlFilesIn } from './db.mjs';

await withAdmin(async (client) => {
  await client.query(`
    create schema if not exists app;
    create table if not exists app.schema_migrations (
      name        text primary key,
      checksum    text not null,
      applied_at  timestamptz not null default now()
    );
  `);

  const { rows } = await client.query('select name, checksum from app.schema_migrations');
  const applied = new Map(rows.map((r) => [r.name, r.checksum]));

  for (const file of sqlFilesIn('supabase/migrations')) {
    const checksum = createHash('sha256').update(file.sql).digest('hex');
    const previous = applied.get(file.name);

    if (previous === checksum) continue;
    if (previous && previous !== checksum) {
      throw new Error(
        `${file.name} changed after it was applied. Add a new migration instead of editing it ` +
        `(or run "npm run db:reset" locally).`
      );
    }

    process.stdout.write(`applying ${file.name} ... `);
    await client.query('begin');
    try {
      await client.query(file.sql);
      await client.query(
        'insert into app.schema_migrations (name, checksum) values ($1, $2)',
        [file.name, checksum]
      );
      await client.query('commit');
      console.log('ok');
    } catch (err) {
      await client.query('rollback');
      console.log('failed');
      throw err;
    }
  }
  console.log('migrations up to date');
});
