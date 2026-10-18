-- ===========================================================================
-- 0008  Resort provenance. Resorts imported from OpenStreetMap carry their
--       OSM element id, so a re-import updates them in place instead of
--       duplicating them. Hand-curated resorts leave it null.
-- ===========================================================================

alter table public.resorts
  add column if not exists osm_id text unique
    check (osm_id ~ '^(way|relation)/[0-9]+$');
