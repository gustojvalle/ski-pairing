// Loads sample people and meet-ups so the map has something on it.
//
// Separate from `npm run db:seed` on purpose: seeding resorts is safe against
// a real Supabase project, and this is not -- it writes to auth.users, which
// on Supabase belongs to Auth.
import { withAdmin, sqlFilesIn, adminUrl } from './db.mjs';

const force = process.argv.includes('--force');

function assertLocal() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to load demo data with NODE_ENV=production.');
  }

  const host = (() => {
    try {
      return new URL(adminUrl()).hostname;
    } catch {
      return '';
    }
  })();

  const isLocal = ['localhost', '127.0.0.1', '::1', ''].includes(host);
  if (!isLocal && !force) {
    throw new Error(
      `ADMIN_DATABASE_URL points at "${host}", which is not local.\n` +
        'Demo data creates auth.users rows and is meant for a throwaway database.\n' +
        'If you really mean it, re-run with --force.',
    );
  }
}

assertLocal();

await withAdmin(async (client) => {
  for (const file of sqlFilesIn('db/demo')) {
    process.stdout.write(`loading ${file.name} ... `);
    await client.query(file.sql);
    console.log('ok');
  }

  const { rows: events } = await client.query(`
    select r.name as resort,
           e.title,
           e.status,
           e.participant_count || '/' || e.capacity as seats,
           to_char(e.starts_at at time zone r.timezone, 'Dy DD Mon HH24:MI') as local_start,
           (now() >= e.reveal_at) as details_unlocked
      from public.events e
      join public.resorts r on r.id = e.resort_id
     where e.id::text like 'e0000000-%'
     order by r.name, e.starts_at
  `);

  const { rows: counts } = await client.query(`
    select
      (select count(*) from auth.users where email like '%@demo.ski')       as people,
      (select count(*) from public.events where id::text like 'e0000000-%') as meetups,
      (select count(distinct resort_id) from public.events
        where id::text like 'e0000000-%')                                   as resorts
  `);

  const summary = counts[0];
  console.log(
    `\n${summary.people} people, ${summary.meetups} meet-ups across ${summary.resorts} resorts.\n`,
  );

  const pad = (s, n) => String(s).padEnd(n);
  console.log(
    `${pad('RESORT', 20)} ${pad('MEET-UP', 40)} ${pad('WHEN (LOCAL)', 18)} ${pad('SEATS', 6)} ${pad('STATUS', 10)} DETAILS`,
  );
  for (const e of events) {
    console.log(
      `${pad(e.resort, 20)} ${pad(e.title.slice(0, 39), 40)} ${pad(e.local_start, 18)} ` +
        `${pad(e.seats, 6)} ${pad(e.status, 10)} ${e.details_unlocked ? 'unlocked' : 'locked until the day'}`,
    );
  }

  console.log(`
Sign in as any of them with the development flow -- the email is the login:

  mia@demo.ski     Chamonix    hosts the morning laps
  tomas@demo.ski   Chamonix    hosts the Vallee Blanche day
  lukas@demo.ski   Verbier     joined a meet-up that is now full
  riley@demo.ski   Whistler    has one live meet-up and one cancelled
  kenji@demo.ski   Niseko      night skiing

Each of them already has a position recorded at their own resort, so they can
RSVP there. Your own browser will report your real location, so joining a
meet-up in the Alps from elsewhere correctly fails with "not_at_resort". To
try the join flow anyway, relax the gate on your local database:

  psql "$ADMIN_DATABASE_URL" -c "create or replace function app.join_requires_presence()
    returns boolean language sql immutable as \\$\\$ select false \\$\\$;"

Run "npm run db:demo" again at any time -- it replaces the demo data rather
than adding to it.`);
});
