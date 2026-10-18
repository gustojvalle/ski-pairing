-- ===========================================================================
-- 0002  Ski resorts. Reference data: world-readable, writable only by
--       service_role (seed/admin tooling).
-- ===========================================================================

-- CHECK constraints may not contain subqueries, so the tz-name lookup is
-- wrapped. It is declared immutable by fiat: the IANA database changes a few
-- times a year and only ever adds names, so existing rows stay valid.
create or replace function app.is_valid_timezone(tz text)
returns boolean language sql immutable parallel safe as $fn$
  select exists (select 1 from pg_timezone_names where name = tz)
$fn$;

create table if not exists public.resorts (
  id            uuid primary key default gen_random_uuid(),
  slug          citext not null unique,
  name          text not null check (length(btrim(name)) between 2 and 120),
  country_code  char(2) not null check (country_code ~ '^[A-Z]{2}$'),
  region        text,
  timezone      text not null,
  location      geography(Point, 4326) not null,
  -- How close you must be for the app to treat you as "at" this resort.
  -- Large resorts / multi-valley areas get a bigger radius via seed data.
  join_radius_m integer not null default 15000
                  check (join_radius_m between 1000 and 60000),
  website       text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  -- Reject nonsense timezones at write time rather than at read time.
  constraint resorts_timezone_valid check (app.is_valid_timezone(timezone))
);

create index if not exists resorts_location_gix on public.resorts using gist (location);
create index if not exists resorts_name_trgm_idx on public.resorts (lower(name));

drop trigger if exists resorts_touch on public.resorts;
create trigger resorts_touch before update on public.resorts
  for each row execute function app.touch_updated_at();

alter table public.resorts enable row level security;

drop policy if exists resorts_read on public.resorts;
create policy resorts_read on public.resorts
  for select to anon, authenticated using (true);

grant select on public.resorts to anon, authenticated;
grant select, insert, update, delete on public.resorts to service_role;
