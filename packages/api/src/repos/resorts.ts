import type { Resort, ResortPresence, ResortSearchInput } from '@ski/shared';
import type { Db } from '../db/pool.js';

interface ResortRow {
  id: string;
  slug: string;
  name: string;
  country_code: string;
  region: string | null;
  timezone: string;
  lat: number;
  lng: number;
  join_radius_m: number;
  distance_m?: number | null;
  open_event_count?: number | null;
}

const toResort = (row: ResortRow): Resort => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  countryCode: row.country_code,
  region: row.region,
  timezone: row.timezone,
  lat: row.lat,
  lng: row.lng,
  joinRadiusM: row.join_radius_m,
  ...(row.distance_m != null ? { distanceM: Math.round(row.distance_m) } : {}),
  ...(row.open_event_count != null ? { openEventCount: row.open_event_count } : {}),
});

export async function searchResorts(db: Db, input: ResortSearchInput): Promise<Resort[]> {
  if (input.lat !== undefined && input.lng !== undefined) {
    const { rows } = await db.query<ResortRow>(
      'select * from public.resorts_near($1, $2, $3, $4)',
      [input.lat, input.lng, input.radiusM, input.limit],
    );
    return rows.map(toResort);
  }

  const { rows } = await db.query<ResortRow>(
    `select id, slug, name, country_code, region, timezone,
            st_y(location::geometry) as lat, st_x(location::geometry) as lng,
            join_radius_m
       from public.resorts
      where name ilike '%' || $1 || '%' or slug ilike '%' || $1 || '%'
         -- Region names the linked area (e.g. "Grandvalira"), so searching
         -- it also lists the sectors people actually ski from.
         or region ilike '%' || $1 || '%'
      order by (lower(name) like lower($1) || '%') desc, name
      limit $2`,
    // Escape LIKE's own wildcards: a search for "%" or "_" is a literal
    // character, not "match everything".
    [(input.query ?? '').replace(/[\\%_]/g, '\\$&'), input.limit],
  );
  return rows.map(toResort);
}

export async function findResort(db: Db, idOrSlug: string): Promise<Resort | null> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);
  // Two statements rather than one with an OR: Postgres would evaluate the
  // `::uuid` cast even on the branch that cannot match, and a slug like
  // "zermatt" is not a UUID.
  const where = isUuid ? 'id = $1::uuid' : 'slug = $1';

  const { rows } = await db.query<ResortRow>(
    `select id, slug, name, country_code, region, timezone,
            st_y(location::geometry) as lat, st_x(location::geometry) as lng,
            join_radius_m,
            app.open_event_count(id) as open_event_count
       from public.resorts
      where ${where}`,
    [idOrSlug],
  );
  const row = rows[0];
  return row ? toResort(row) : null;
}

/**
 * Where the caller stands relative to one resort. Backed by app.my_presence(),
 * which answers only about auth.uid() -- there is no shape of this call that
 * reveals somebody else's position.
 */
export async function myPresenceAtResort(
  db: Db,
  resortId: string,
): Promise<ResortPresence | null> {
  const { rows } = await db.query<{
    has_fix: boolean;
    is_fresh: boolean;
    is_accurate: boolean;
    distance_m: number | null;
    within_join: boolean;
    within_region: boolean;
    join_radius_m: number;
    region_radius_m: number;
  }>(
    `select mp.*, r.join_radius_m, r.region_radius_m
       from public.resorts r
       left join lateral app.my_presence(r.id) mp on true
      where r.id = $1`,
    [resortId],
  );
  const row = rows[0];
  if (!row) return null;

  const usable = row.has_fix && row.is_fresh && row.is_accurate;
  return {
    resortId,
    hasFix: row.has_fix,
    isFresh: row.has_fix && row.is_fresh,
    distanceM: row.has_fix && row.is_fresh && row.distance_m !== null
      ? Math.round(row.distance_m)
      : null,
    canJoinHere: usable && row.within_join,
    canHostHere: usable && row.within_region,
    joinRadiusM: row.join_radius_m,
    regionRadiusM: row.region_radius_m,
  };
}
