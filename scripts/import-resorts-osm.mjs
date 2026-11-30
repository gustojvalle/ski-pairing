// Generates db/seed/020_resorts_osm.sql from OpenStreetMap.
//
//   node scripts/import-resorts-osm.mjs [--cache <dir>]
//
// A resort is a named `landuse=winter_sports` area with at least one ski lift
// inside it -- that drops sledding hills and school playgrounds. Duplicate
// outlines of one resort are merged; umbrella areas covering several resorts
// (e.g. a lift-pass region) are dropped in favour of the resorts themselves.
//
// The output is committed, so seeding never depends on the Overpass API.
// Data (c) OpenStreetMap contributors, ODbL: https://www.openstreetmap.org/copyright
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { iso1A2Code } from '@rapideditor/country-coder';
import tzlookup from 'tz-lookup';

// Set OVERPASS_URL to use a mirror when the main instance is overloaded.
const OVERPASS = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';
const OUT = 'db/seed/020_resorts_osm.sql';

const QUERIES = {
  areas: `[out:json][timeout:240];
    (way["landuse"="winter_sports"]["name"];relation["landuse"="winter_sports"]["name"];);
    out center tags bb;`,
  lifts: `[out:json][timeout:240];
    way["aerialway"~"^(cable_car|gondola|mixed_lift|chair_lift|drag_lift|t-bar|j-bar|platter|rope_tow|magic_carpet|funitel)$"];
    out center;`,
};

const cacheIdx = process.argv.indexOf('--cache');
const cacheDir = cacheIdx > 0 ? process.argv[cacheIdx + 1] : null;

async function overpass(key) {
  const cached = cacheDir && join(cacheDir, `${key}.json`);
  if (cached && existsSync(cached)) return JSON.parse(readFileSync(cached, 'utf8')).elements;

  console.log(`fetching ${key} from Overpass ...`);
  const res = await fetch(OVERPASS, {
    method: 'POST',
    headers: { 'user-agent': 'ski-pairing-resort-import/0.1' },
    body: new URLSearchParams({ data: QUERIES[key] }),
  });
  if (!res.ok) throw new Error(`Overpass ${key}: HTTP ${res.status}`);
  const text = await res.text();
  if (cached) {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(cached, text);
  }
  return JSON.parse(text).elements;
}

// --- geometry ---------------------------------------------------------------

const PAD = 0.003; // ~300 m: lift stations often sit just outside the outline
const containsPoint = (b, lat, lng, pad = 0) =>
  lat >= b.minlat - pad && lat <= b.maxlat + pad && lng >= b.minlon - pad && lng <= b.maxlon + pad;
const centre = (b) => ({ lat: (b.minlat + b.maxlat) / 2, lng: (b.minlon + b.maxlon) / 2 });
const union = (a, b) => ({
  minlat: Math.min(a.minlat, b.minlat), maxlat: Math.max(a.maxlat, b.maxlat),
  minlon: Math.min(a.minlon, b.minlon), maxlon: Math.max(a.maxlon, b.maxlon),
});
const span = (b) => (b.maxlat - b.minlat) * (b.maxlon - b.minlon);

function metres(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}
const halfDiagonal = (b) => metres({ lat: b.minlat, lng: b.minlon }, { lat: b.maxlat, lng: b.maxlon }) / 2;

// --- build ------------------------------------------------------------------

const [rawAreas, rawLifts] = [await overpass('areas'), await overpass('lifts')];

// 0.1-degree grid so the lift-in-area test is not areas x lifts.
const grid = new Map();
for (const l of rawLifts) {
  if (!l.center) continue;
  const k = `${Math.floor(l.center.lat * 10)}:${Math.floor(l.center.lon * 10)}`;
  (grid.get(k) ?? grid.set(k, []).get(k)).push(l.center);
}
function hasLift(b) {
  for (let i = Math.floor((b.minlat - PAD) * 10); i <= Math.floor((b.maxlat + PAD) * 10); i++)
    for (let j = Math.floor((b.minlon - PAD) * 10); j <= Math.floor((b.maxlon + PAD) * 10); j++)
      for (const p of grid.get(`${i}:${j}`) ?? []) if (containsPoint(b, p.lat, p.lon, PAD)) return true;
  return false;
}

const cleanName = (t) => (t['name:en'] ?? t.name).replace(/\s+/g, ' ').trim();
const normName = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

let areas = rawAreas
  .filter((e) => e.bounds && hasLift(e.bounds))
  .map((e) => ({ osmId: `${e.type}/${e.id}`, name: cleanName(e.tags), bbox: e.bounds }))
  .filter((a) => a.name.length >= 2 && a.name.length <= 120)
  .sort((a, b) => span(b.bbox) - span(a.bbox)); // biggest first

// Umbrella areas: an outline that contains the centres of two or more other
// resorts is a pass region or a "ski arena", not a place you meet people.
const inside = (outer, inner) => outer !== inner && containsPoint(outer.bbox, centre(inner.bbox).lat, centre(inner.bbox).lng);
areas = areas.filter((a) => areas.filter((b) => inside(a, b)).length < 2);

// Merge duplicates into the largest outline: one contains the other, or they
// share a name and sit within 10 km.
const resorts = [];
for (const a of areas) {
  const c = centre(a.bbox);
  const host = resorts.find((r) =>
    containsPoint(r.bbox, c.lat, c.lng) ||
    (normName(r.name) === normName(a.name) && metres(centre(r.bbox), c) < 10_000));
  if (host) host.bbox = union(host.bbox, a.bbox);
  else resorts.push({ ...a });
}

const rows = [];
for (const r of resorts) {
  const { lat, lng } = centre(r.bbox);
  const country = iso1A2Code([lng, lat]);
  if (!country || !/^[A-Z]{2}$/.test(country)) continue;
  const half = halfDiagonal(r.bbox);
  rows.push({
    osmId: r.osmId,
    name: r.name,
    country,
    timezone: tzlookup(lat, lng),
    lat: +lat.toFixed(5),
    lng: +lng.toFixed(5),
    joinRadiusM: Math.round(Math.min(30_000, Math.max(5_000, half + 5_000))),
    // A curated resort this close is the same place; the curated row wins.
    dedupeM: Math.round(Math.min(15_000, Math.max(5_000, half))),
  });
}

// Stable output order, then slugs: "name-cc", suffixed on collision.
rows.sort((a, b) => a.country.localeCompare(b.country) || a.name.localeCompare(b.name) || a.osmId.localeCompare(b.osmId));
const taken = new Set();
for (const r of rows) {
  const base = `${r.name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'resort'}-${r.country.toLowerCase()}`;
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  taken.add(slug);
  r.slug = slug;
}

// --- emit -------------------------------------------------------------------

const q = (s) => `'${s.replace(/'/g, "''")}'`;
const values = rows.map((r) =>
  `  (${q(r.osmId)}, ${q(r.slug)}, ${q(r.name)}, ${q(r.country)}, ${q(r.timezone)}, ${r.lng}, ${r.lat}, ${r.joinRadiusM}, ${r.dedupeM})`);

writeFileSync(OUT, `-- Seed reference data: ski resorts from OpenStreetMap. Idempotent.
-- GENERATED by scripts/import-resorts-osm.mjs -- do not edit by hand.
-- Data (c) OpenStreetMap contributors, ODbL: https://www.openstreetmap.org/copyright
--
-- Runs after 010_resorts.sql: a resort already curated there (within
-- dedupe_m) is skipped. Slugs are never updated, so links stay stable.
insert into public.resorts (osm_id, slug, name, country_code, timezone, location, join_radius_m)
select v.osm_id, v.slug, v.name, v.country_code, v.timezone,
       st_setsrid(st_makepoint(v.lng, v.lat), 4326)::geography, v.join_radius_m
from (values
${values.join(',\n')}
) as v(osm_id, slug, name, country_code, timezone, lng, lat, join_radius_m, dedupe_m)
-- One scan of pg_timezone_names, not one per row (each scan reads the tz files).
join (select name from pg_timezone_names) tz on tz.name = v.timezone
where not exists (
    select 1 from public.resorts r
     where r.osm_id is null
       and st_dwithin(r.location, st_setsrid(st_makepoint(v.lng, v.lat), 4326)::geography, v.dedupe_m))
  and not exists (
    select 1 from public.resorts r
     where r.slug = v.slug and r.osm_id is distinct from v.osm_id)
on conflict (osm_id) do update
  set name          = excluded.name,
      country_code  = excluded.country_code,
      timezone      = excluded.timezone,
      location      = excluded.location,
      join_radius_m = excluded.join_radius_m;
`);

console.log(`${rawAreas.length} named areas, ${rawLifts.length} lifts -> ${rows.length} resorts in ${OUT}`);
