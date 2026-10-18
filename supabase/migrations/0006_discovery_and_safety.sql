-- ===========================================================================
-- 0006  Map discovery functions, abuse reporting, and a shared rate limiter.
--
--       Note on RLS: none of these tables use FORCE ROW LEVEL SECURITY. The
--       predicate functions in 0003-0005 are SECURITY DEFINER precisely so
--       they can answer cross-user questions ("is this pair blocked?",
--       "is this user at the resort?") without leaking the underlying rows,
--       and FORCE would subject them to the very policies they implement.
--       The safety property that replaces it: the API logs in as
--       `authenticator`, which owns nothing, has no BYPASSRLS, and runs every
--       statement after `SET LOCAL ROLE authenticated|anon`.
--       scripts/verify-rls.mjs asserts this on every run.
-- ===========================================================================

-- How many meet-ups are open at a resort. An aggregate over public, open,
-- future events only -- it reveals no row, so it is safe to expose to signed-
-- out visitors browsing the map. SECURITY DEFINER because `anon` has no read
-- privilege on public.events at all, by design.
create or replace function app.open_event_count(p_resort uuid)
returns bigint
language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)
    from public.events
   where resort_id = p_resort
     and status = 'open'
     and visibility = 'public'
     and ends_at > now()
$$;

grant execute on function app.open_event_count(uuid) to anon, authenticated;

-- --------------------------------------------------------------------------
-- Map discovery. SECURITY INVOKER, so public.events RLS still decides which
-- rows come back; this only does the geometry and the shaping.
-- --------------------------------------------------------------------------
create or replace function public.search_events(
  p_lat        double precision,
  p_lng        double precision,
  p_radius_m   integer,
  p_from       timestamptz default now(),
  p_to         timestamptz default now() + interval '30 days',
  p_discipline public.discipline default null,
  p_limit      integer default 100
)
returns table (
  id                uuid,
  title             text,
  description       text,
  discipline        public.discipline,
  skill_min         public.skill_level,
  skill_max         public.skill_level,
  starts_at         timestamptz,
  ends_at           timestamptz,
  capacity          integer,
  participant_count integer,
  status            public.event_status,
  reveal_at         timestamptz,
  host_id           uuid,
  host_handle       citext,
  host_display_name text,
  host_avatar_url   text,
  resort_id         uuid,
  resort_name       text,
  resort_slug       citext,
  resort_lat        double precision,
  resort_lng        double precision,
  pin_lat           double precision,
  pin_lng           double precision,
  distance_m        double precision,
  meeting_point     text,
  viewer_is_member  boolean,
  details_visible   boolean
)
language sql stable security invoker
set search_path = public, pg_temp
as $$
  with origin as (
    select st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography as g
  )
  select
    e.id, e.title, e.description, e.discipline, e.skill_min, e.skill_max,
    e.starts_at, e.ends_at, e.capacity, e.participant_count, e.status, e.reveal_at,
    e.host_id, h.handle, h.display_name, h.avatar_url,
    r.id, r.name, r.slug,
    st_y(r.location::geometry), st_x(r.location::geometry),
    st_y(app.blur_point(r.location, e.id, 700)::geometry),
    st_x(app.blur_point(r.location, e.id, 700)::geometry),
    st_distance(r.location, o.g),
    el.meeting_point,
    app.is_event_member(e.id, auth.uid()),
    (el.event_id is not null)
  from public.events e
  join public.resorts  r   on r.id = e.resort_id
  join public.profiles h   on h.id = e.host_id
  cross join origin o
  -- LEFT JOIN: RLS on event_locations returns no row unless the reveal rule
  -- passes, so `meeting_point` is NULL for everyone else. There is no code
  -- path here that can accidentally expose it.
  left join public.event_locations el on el.event_id = e.id
  where st_dwithin(r.location, o.g, greatest(least(p_radius_m, 500000), 100))
    and e.status    = 'open'
    and e.ends_at   > p_from
    and e.starts_at < p_to
    and (p_discipline is null
         or e.discipline = p_discipline
         or e.discipline = 'both'
         or p_discipline = 'both')
  order by e.starts_at asc, st_distance(r.location, o.g) asc
  limit greatest(least(p_limit, 200), 1)
$$;

create or replace function public.resorts_near(
  p_lat      double precision,
  p_lng      double precision,
  p_radius_m integer default 100000,
  p_limit    integer default 50
)
returns table (
  id uuid, slug citext, name text, country_code char(2), region text,
  timezone text, lat double precision, lng double precision,
  join_radius_m integer, distance_m double precision, open_event_count bigint
)
language sql stable security invoker
set search_path = public, pg_temp
as $$
  with origin as (select st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography as g)
  select r.id, r.slug, r.name, r.country_code, r.region, r.timezone,
         st_y(r.location::geometry), st_x(r.location::geometry),
         r.join_radius_m,
         st_distance(r.location, o.g),
         app.open_event_count(r.id)
    from public.resorts r cross join origin o
   where st_dwithin(r.location, o.g, greatest(least(p_radius_m, 1000000), 1000))
   order by st_distance(r.location, o.g)
   limit greatest(least(p_limit, 200), 1)
$$;

grant execute on function public.search_events(double precision, double precision, integer,
       timestamptz, timestamptz, public.discipline, integer) to authenticated;
grant execute on function public.resorts_near(double precision, double precision, integer, integer)
  to anon, authenticated;
grant execute on function app.blur_point(geography, uuid, double precision) to authenticated;

-- --------------------------------------------------------------------------
-- Reports
-- --------------------------------------------------------------------------
do $$ begin
  create type public.report_reason as enum
    ('harassment', 'no_show', 'unsafe_behaviour', 'spam', 'impersonation', 'other');
exception when duplicate_object then null; end $$;

create table if not exists public.reports (
  id                 uuid primary key default gen_random_uuid(),
  reporter_id        uuid not null references public.profiles(id) on delete cascade,
  subject_profile_id uuid not null references public.profiles(id) on delete cascade,
  event_id           uuid references public.events(id) on delete set null,
  reason             public.report_reason not null,
  details            text check (details is null or length(details) <= 2000),
  created_at         timestamptz not null default now(),
  -- Plain column rather than an expression index: casting timestamptz to date
  -- is only STABLE (it depends on TimeZone), so it cannot be indexed directly.
  created_on         date not null default (now() at time zone 'UTC')::date,
  constraint reports_not_self check (reporter_id <> subject_profile_id)
);

create index if not exists reports_subject_idx on public.reports (subject_profile_id, created_at desc);
-- One open report per reporter/subject/day keeps the queue usable.
create unique index if not exists reports_dedupe_idx
  on public.reports (reporter_id, subject_profile_id, created_on);

alter table public.reports enable row level security;

drop policy if exists reports_insert_own on public.reports;
create policy reports_insert_own on public.reports
  for insert to authenticated with check (reporter_id = auth.uid());

drop policy if exists reports_read_own on public.reports;
create policy reports_read_own on public.reports
  for select to authenticated using (reporter_id = auth.uid());

grant select, insert on public.reports to authenticated;
grant select, insert, update, delete on public.reports to service_role;

-- --------------------------------------------------------------------------
-- Rate limiting: a fixed-window counter that every API instance shares, so
-- limits hold when the service is scaled horizontally.
-- --------------------------------------------------------------------------
create table if not exists app.rate_limits (
  bucket_key   text        not null,
  window_start timestamptz not null,
  hits         integer     not null default 0,
  primary key (bucket_key, window_start)
);

create index if not exists rate_limits_window_idx on app.rate_limits (window_start);

-- Returns true when the call is allowed. Atomic: the INSERT ... ON CONFLICT
-- serialises concurrent callers on the primary key.
create or replace function app.consume_rate_limit(
  p_key text, p_limit integer, p_window interval
) returns boolean
language plpgsql security definer set search_path = app, pg_temp as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / extract(epoch from p_window))
                                * extract(epoch from p_window));
  n integer;
begin
  insert into app.rate_limits as rl (bucket_key, window_start, hits)
  values (p_key, w, 1)
  on conflict (bucket_key, window_start)
  do update set hits = rl.hits + 1
  returning rl.hits into n;

  return n <= p_limit;
end
$$;

create or replace function app.prune_rate_limits() returns void
language sql security definer set search_path = app, pg_temp as $$
  delete from app.rate_limits where window_start < now() - interval '1 day'
$$;

grant execute on function app.consume_rate_limit(text, integer, interval) to authenticated, anon;
grant execute on function app.prune_rate_limits() to service_role;
