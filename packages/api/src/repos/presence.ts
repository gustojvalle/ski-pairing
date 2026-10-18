import type { CreateStayInput, LocationPingInput, ResortStay, Visibility } from '@ski/shared';
import type { Db } from '../db/pool.js';
import { ApiError } from '../http/errors.js';

interface StayRow {
  id: string;
  starts_on: string;
  ends_on: string;
  visibility: Visibility;
  is_current: boolean;
  resort_id: string;
  resort_slug: string;
  resort_name: string;
  resort_country: string;
}

const toStay = (row: StayRow): ResortStay => ({
  id: row.id,
  resort: {
    id: row.resort_id,
    slug: row.resort_slug,
    name: row.resort_name,
    countryCode: row.resort_country,
  },
  startsOn: row.starts_on,
  endsOn: row.ends_on,
  visibility: row.visibility,
  isCurrent: row.is_current,
});

// `date` comes back from pg as a Date in local time, which shifts the day.
// Formatting in SQL keeps the calendar date the user actually picked.
const STAY_SELECT = `
  select s.id,
         to_char(s.starts_on, 'YYYY-MM-DD') as starts_on,
         to_char(s.ends_on,   'YYYY-MM-DD') as ends_on,
         s.visibility,
         (current_date between s.starts_on and s.ends_on) as is_current,
         r.id as resort_id, r.slug as resort_slug, r.name as resort_name,
         r.country_code as resort_country
    from public.resort_stays s
    join public.resorts r on r.id = s.resort_id
`;

export async function listMyStays(db: Db, userId: string): Promise<ResortStay[]> {
  const { rows } = await db.query<StayRow>(
    `${STAY_SELECT} where s.profile_id = $1 order by s.starts_on desc limit 100`,
    [userId],
  );
  return rows.map(toStay);
}

export async function createStay(
  db: Db,
  userId: string,
  input: CreateStayInput,
): Promise<ResortStay> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.resort_stays (profile_id, resort_id, starts_on, ends_on, visibility)
     values ($1, $2, $3, $4, $5) returning id`,
    [userId, input.resortId, input.startsOn, input.endsOn, input.visibility],
  );
  const id = rows[0]?.id;
  if (!id) throw new ApiError('internal');
  return requireStay(db, userId, id);
}

export async function updateStayVisibility(
  db: Db,
  userId: string,
  stayId: string,
  visibility: Visibility,
): Promise<ResortStay> {
  const { rowCount } = await db.query(
    'update public.resort_stays set visibility = $3 where id = $1 and profile_id = $2',
    [stayId, userId, visibility],
  );
  if (rowCount === 0) throw ApiError.notFound();
  return requireStay(db, userId, stayId);
}

export async function deleteStay(db: Db, userId: string, stayId: string): Promise<void> {
  const { rowCount } = await db.query(
    'delete from public.resort_stays where id = $1 and profile_id = $2',
    [stayId, userId],
  );
  if (rowCount === 0) throw ApiError.notFound();
}

async function requireStay(db: Db, userId: string, stayId: string): Promise<ResortStay> {
  const { rows } = await db.query<StayRow>(`${STAY_SELECT} where s.id = $1 and s.profile_id = $2`, [
    stayId,
    userId,
  ]);
  const row = rows[0];
  if (!row) throw ApiError.notFound();
  return toStay(row);
}

/**
 * One row per user, overwritten each time. We keep no history: the only
 * question the app ever asks of a position is "near this resort, right now?".
 */
export async function recordLocation(
  db: Db,
  userId: string,
  ping: LocationPingInput,
): Promise<void> {
  await db.query(
    `insert into public.user_locations (profile_id, location, accuracy_m, captured_at)
     values ($1, st_setsrid(st_makepoint($3, $2), 4326)::geography, $4, least($5::timestamptz, now()))
     on conflict (profile_id) do update
        set location    = excluded.location,
            accuracy_m  = excluded.accuracy_m,
            captured_at = excluded.captured_at,
            updated_at  = now()`,
    [userId, ping.lat, ping.lng, ping.accuracyM, ping.capturedAt],
  );
}

export async function forgetLocation(db: Db, userId: string): Promise<void> {
  await db.query('delete from public.user_locations where profile_id = $1', [userId]);
}
