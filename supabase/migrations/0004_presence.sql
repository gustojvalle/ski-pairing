-- ===========================================================================
-- 0004  Presence: which resort a user is at (or heading to), and the
--       device location used for the "are you actually here?" gate.
--
--       Device location is write-only from the outside: no user can ever
--       SELECT another user's coordinates. Proximity questions are answered
--       by SECURITY DEFINER predicates that return a boolean and nothing else.
-- ===========================================================================

create extension if not exists "btree_gist" with schema public;

create table if not exists public.resort_stays (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  resort_id   uuid not null references public.resorts(id)  on delete cascade,
  starts_on   date not null,
  ends_on     date not null,
  visibility  public.visibility not null default 'public',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint resort_stays_range_valid check (ends_on >= starts_on),
  constraint resort_stays_range_sane  check (ends_on - starts_on <= 60),
  -- You cannot be in two places at once. Enforced by the database, so two
  -- concurrent inserts cannot both win.
  constraint resort_stays_no_overlap exclude using gist (
    profile_id with =,
    daterange(starts_on, ends_on, '[]') with &&
  )
);

create index if not exists resort_stays_resort_window_idx
  on public.resort_stays (resort_id, starts_on, ends_on)
  where visibility = 'public';
create index if not exists resort_stays_profile_idx on public.resort_stays (profile_id);

drop trigger if exists resort_stays_touch on public.resort_stays;
create trigger resort_stays_touch before update on public.resort_stays
  for each row execute function app.touch_updated_at();

-- Latest known device position. One row per user: we deliberately do not keep
-- a location history, so there is no trail to leak or subpoena.
create table if not exists public.user_locations (
  profile_id  uuid primary key references public.profiles(id) on delete cascade,
  location    geography(Point, 4326) not null,
  accuracy_m  double precision not null check (accuracy_m >= 0 and accuracy_m <= 100000),
  captured_at timestamptz not null,
  updated_at  timestamptz not null default now(),
  constraint user_locations_not_future check (captured_at <= now() + interval '2 minutes')
);

create index if not exists user_locations_gix on public.user_locations using gist (location);

-- Tunables for the proximity gate, in one place. ---------------------------
create or replace function app.location_max_age() returns interval
  language sql immutable parallel safe as $$ select interval '20 minutes' $$;
create or replace function app.location_max_accuracy_m() returns double precision
  language sql immutable parallel safe as $$ select 2000.0 $$;

-- "Is this user physically at this resort right now?"  Returns a boolean and
-- never the underlying coordinates.
create or replace function app.is_near_resort(p uuid, r uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1
      from public.user_locations ul
      join public.resorts res on res.id = r
     where ul.profile_id = p
       and ul.captured_at >= now() - app.location_max_age()
       and ul.accuracy_m  <= app.location_max_accuracy_m()
       -- Allow for the reported accuracy so a fuzzy-but-honest fix still passes.
       and st_dwithin(ul.location, res.location, res.join_radius_m + ul.accuracy_m)
  )
$$;

-- RLS ----------------------------------------------------------------------
alter table public.resort_stays   enable row level security;
alter table public.user_locations enable row level security;

drop policy if exists resort_stays_read on public.resort_stays;
create policy resort_stays_read on public.resort_stays
  for select to authenticated
  using (
    profile_id = auth.uid()
    or (visibility = 'public' and not app.is_blocked(auth.uid(), profile_id))
  );

drop policy if exists resort_stays_write_own on public.resort_stays;
create policy resort_stays_write_own on public.resort_stays
  for all to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());

-- Strictly own-row, in every direction. No SELECT policy for anyone else.
drop policy if exists user_locations_own on public.user_locations;
create policy user_locations_own on public.user_locations
  for all to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());

grant select, insert, update, delete on public.resort_stays   to authenticated;
grant select, insert, update, delete on public.user_locations to authenticated;
grant execute on function app.is_near_resort(uuid, uuid) to authenticated;

grant select, insert, update, delete on public.resort_stays, public.user_locations
  to service_role;
