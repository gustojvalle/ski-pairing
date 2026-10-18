-- ===========================================================================
-- 0007  Geofencing, and closing the oracle the helper predicates had become.
--
--  1. Hosting is geofenced, not just joining. Spam does not arrive by RSVP --
--     it arrives by someone half a world away posting twelve meet-ups at
--     Chamonix. Gating only the RSVP leaves that untouched.
--
--  2. Two radii per resort:
--       join_radius_m    "at the resort"   -- required to RSVP
--       region_radius_m  "in the area"     -- required to HOST
--     Hosting is the wider fence on purpose: posting tomorrow's meet-up from a
--     hotel down the valley is normal; flying in to spam is not.
--
--  3. The predicates in 0003-0005 took a user id and were callable by any
--     signed-in user, which made them an oracle:
--         app.is_near_resort(<anyone>, <resort>)  -> located any user
--         app.is_event_member(<event>, <anyone>)  -> read a private guest list
--
--     Revoking EXECUTE alone does not work: an RLS policy expression IS
--     evaluated with the invoking role's privileges, so a policy calling a
--     revoked function fails with "permission denied for function". (And
--     revoking from `authenticated` alone does nothing regardless -- Postgres
--     grants EXECUTE to PUBLIC by default and the privilege is inherited.)
--
--     So the shape changes instead. Every function a client role may execute
--     takes NO user-id argument: it is implicitly about auth.uid(). The
--     two-argument versions stay internal, reachable only from inside
--     SECURITY DEFINER functions and triggers, where privilege checks are made
--     against the owner rather than the caller. The policies below are
--     rewritten onto the self-scoped wrappers; the rules they express are
--     unchanged from 0003-0005.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. The wider "in the area" radius.
-- ---------------------------------------------------------------------------
alter table public.resorts
  add column if not exists region_radius_m integer;

update public.resorts
   set region_radius_m = least(greatest(join_radius_m * 3, 40000), 120000)
 where region_radius_m is null;

alter table public.resorts
  alter column region_radius_m set not null,
  alter column region_radius_m set default 60000;

do $$ begin
  alter table public.resorts add constraint resorts_region_radius_sane
    check (region_radius_m between 5000 and 200000 and region_radius_m >= join_radius_m);
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- 2. One place that answers "where is this user, relative to this resort".
--    Internal.
-- ---------------------------------------------------------------------------
create or replace function app.presence_of(p uuid, r uuid)
returns table (
  has_fix       boolean,
  is_fresh      boolean,
  is_accurate   boolean,
  distance_m    double precision,
  within_join   boolean,
  within_region boolean
)
language sql stable security definer set search_path = public, pg_temp as $$
  select
    ul.profile_id is not null,
    coalesce(ul.captured_at >= now() - app.location_max_age(), false),
    coalesce(ul.accuracy_m  <= app.location_max_accuracy_m(), false),
    st_distance(ul.location, res.location),
    -- The reported accuracy is added to the radius, so an honest but fuzzy
    -- fix at the edge of the resort still counts.
    coalesce(st_dwithin(ul.location, res.location, res.join_radius_m   + ul.accuracy_m), false),
    coalesce(st_dwithin(ul.location, res.location, res.region_radius_m + ul.accuracy_m), false)
  from public.resorts res
  left join public.user_locations ul on ul.profile_id = p
  where res.id = r
$$;

create or replace function app.is_near_resort(p uuid, r uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select has_fix and is_fresh and is_accurate and within_join from app.presence_of(p, r)),
    false)
$$;

create or replace function app.is_in_resort_region(p uuid, r uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select has_fix and is_fresh and is_accurate and within_region from app.presence_of(p, r)),
    false)
$$;

-- ---------------------------------------------------------------------------
-- 3. The self-scoped surface. These are the only predicates a client role may
--    execute, and none accepts a user id -- so there is no argument a caller
--    could supply to ask a question about somebody else.
-- ---------------------------------------------------------------------------
create or replace function app.my_presence(r uuid)
returns table (
  has_fix       boolean,
  is_fresh      boolean,
  is_accurate   boolean,
  distance_m    double precision,
  within_join   boolean,
  within_region boolean
)
language plpgsql stable security definer set search_path = app, public, pg_temp as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  return query select * from app.presence_of(auth.uid(), r);
end
$$;

create or replace function app.viewer_is_near(r uuid) returns boolean
language sql stable security definer set search_path = app, public, pg_temp as $$
  select app.is_near_resort(auth.uid(), r)
$$;

create or replace function app.viewer_in_region(r uuid) returns boolean
language sql stable security definer set search_path = app, public, pg_temp as $$
  select app.is_in_resort_region(auth.uid(), r)
$$;

create or replace function app.viewer_is_member(e uuid) returns boolean
language sql stable security definer set search_path = app, public, pg_temp as $$
  select app.is_event_member(e, auth.uid())
$$;

create or replace function app.viewer_is_reachable() returns boolean
language sql stable security definer set search_path = app, public, pg_temp as $$
  select app.is_reachable(auth.uid())
$$;

-- "Is there a block either way between me and them?" -- my own information.
create or replace function app.viewer_is_blocked_with(other uuid) returns boolean
language sql stable security definer set search_path = app, public, pg_temp as $$
  select app.is_blocked(auth.uid(), other)
$$;

-- "Have they blocked me?" One-way, so my own block list stays browsable.
create or replace function app.viewer_blocked_by(other uuid) returns boolean
language sql stable security definer set search_path = app, public, pg_temp as $$
  select app.has_blocked(other, auth.uid())
$$;

create or replace function app.viewer_can_see_event_pii(e uuid) returns boolean
language sql stable security definer set search_path = app, public, pg_temp as $$
  select app.can_see_event_pii(e, auth.uid())
$$;

create or replace function app.viewer_shares_revealed_event(other uuid) returns boolean
language sql stable security definer set search_path = app, public, pg_temp as $$
  select app.shares_revealed_event(auth.uid(), other)
$$;

-- ---------------------------------------------------------------------------
-- 4. Implausible-movement rejection.
--
--    One step of history is kept -- the previous fix, on the same row -- so
--    there is still no trail to leak, but a client cannot claim to be in the
--    Alps sixty seconds after reporting a position in another hemisphere.
--
--    This raises the cost of a careless spoof. It does not defeat a patient
--    one: anybody willing to move their fake position at a believable speed,
--    or simply to wait between fixes, gets through. It is a speed bump, which
--    is why personal details stay gated on time as well as on presence.
-- ---------------------------------------------------------------------------
alter table public.user_locations
  add column if not exists previous_location    geography(Point, 4326),
  add column if not exists previous_captured_at timestamptz;

create or replace function app.max_plausible_kmh() returns double precision
  language sql immutable parallel safe as $$ select 1200.0 $$;

create or replace function app.user_locations_before_write() returns trigger
language plpgsql as $$
declare
  gap_seconds double precision;
  moved_m     double precision;
  kmh         double precision;
begin
  if tg_op = 'UPDATE' then
    gap_seconds := extract(epoch from (new.captured_at - old.captured_at));
    moved_m     := st_distance(new.location, old.location);

    -- Only look at real jumps: GPS noise and slow drift are none of our
    -- business, and a long gap can legitimately contain a flight.
    if moved_m > 50000 and gap_seconds < 21600 then
      -- captured_at comes from the client, so the gap is attacker-controlled.
      -- Two fixes stamped with the same second -- or with the clock running
      -- backwards -- are the easy way to make any speed look reasonable, so
      -- they are floored to one second rather than skipped.
      kmh := (moved_m - coalesce(new.accuracy_m, 0) - coalesce(old.accuracy_m, 0))
             / 1000.0 / (greatest(gap_seconds, 1) / 3600.0);
      if kmh > app.max_plausible_kmh() then
        raise exception 'implausible movement: % km in % s',
          round((moved_m / 1000)::numeric), round(gap_seconds::numeric)
          using errcode = 'SK422';
      end if;
    end if;

    new.previous_location    := old.location;
    new.previous_captured_at := old.captured_at;
  end if;
  return new;
end
$$;

drop trigger if exists user_locations_before_write on public.user_locations;
create trigger user_locations_before_write before update on public.user_locations
  for each row execute function app.user_locations_before_write();

-- ---------------------------------------------------------------------------
-- 5. Hosting is geofenced.
-- ---------------------------------------------------------------------------
create or replace function app.host_requires_presence() returns boolean
  language sql immutable parallel safe as $$ select true $$;

create or replace function app.events_before_write() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  tz text;
begin
  -- Seat-count updates run through here on every join; skip the lookup when
  -- nothing that feeds reveal_at has changed.
  if tg_op = 'INSERT'
     or new.starts_at is distinct from old.starts_at
     or new.resort_id is distinct from old.resort_id then
    select r.timezone into tz from public.resorts r where r.id = new.resort_id;
    if tz is null then
      raise exception 'unknown resort' using errcode = 'SK404';
    end if;
    new.reveal_at := date_trunc('day', new.starts_at at time zone tz) at time zone tz;
  end if;

  if tg_op = 'INSERT' then
    if new.starts_at < now() - interval '1 hour' then
      raise exception 'event cannot start in the past' using errcode = 'SK400';
    end if;
    if new.starts_at > now() + interval '365 days' then
      raise exception 'event is too far in the future' using errcode = 'SK400';
    end if;
    if not app.is_reachable(new.host_id) then
      raise exception 'host must publish at least one contact handle'
        using errcode = 'SK412';
    end if;
    -- The geofence. Raised here as well as in the policy, so the API can tell
    -- "not in the area" apart from every other refusal.
    if app.host_requires_presence()
       and not app.is_in_resort_region(new.host_id, new.resort_id) then
      raise exception 'host is not in this resort''s area' using errcode = 'SK403';
    end if;
    if (select count(*) from public.events
         where host_id = new.host_id and status = 'open' and ends_at > now()) >= 10 then
      raise exception 'too many open events' using errcode = 'SK429';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if new.host_id <> old.host_id or new.resort_id <> old.resort_id then
      raise exception 'host and resort cannot be changed' using errcode = 'SK400';
    end if;
    if new.capacity < old.participant_count then
      raise exception 'capacity below current attendance' using errcode = 'SK409';
    end if;
  end if;

  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Every policy switched onto the self-scoped predicates. Same rules as
--    0003-0005; only the function expressing them changes.
-- ---------------------------------------------------------------------------
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (deleted_at is null and not app.viewer_blocked_by(id))
  );

drop policy if exists resort_stays_read on public.resort_stays;
create policy resort_stays_read on public.resort_stays
  for select to authenticated
  using (
    profile_id = auth.uid()
    or (visibility = 'public' and not app.viewer_is_blocked_with(profile_id))
  );

drop policy if exists events_read on public.events;
create policy events_read on public.events
  for select to authenticated
  using (
    host_id = auth.uid()
    or app.viewer_is_member(id)
    or (
      visibility = 'public'
      and status = 'open'
      and ends_at > now()
      and starts_at < now() + interval '180 days'
      and not app.viewer_is_blocked_with(host_id)
    )
  );

drop policy if exists events_insert_own on public.events;
create policy events_insert_own on public.events
  for insert to authenticated
  with check (
    host_id = auth.uid()
    and (not app.host_requires_presence() or app.viewer_in_region(resort_id))
  );

drop policy if exists event_locations_read on public.event_locations;
create policy event_locations_read on public.event_locations
  for select to authenticated using (app.viewer_can_see_event_pii(event_id));

drop policy if exists participants_read on public.event_participants;
create policy participants_read on public.event_participants
  for select to authenticated
  using (
    profile_id = auth.uid()
    or app.viewer_is_member(event_id)
    or exists (select 1 from public.events e where e.id = event_id and e.host_id = auth.uid())
  );

drop policy if exists participants_join on public.event_participants;
create policy participants_join on public.event_participants
  for insert to authenticated
  with check (
    profile_id = auth.uid()
    and status = 'joined'
    and app.viewer_is_reachable()
    and exists (
      select 1 from public.events e
       where e.id = event_participants.event_id
         and e.status = 'open'
         and e.ends_at > now()
         and not app.viewer_is_blocked_with(e.host_id)
         and (
           e.host_id = auth.uid()
           or not app.join_requires_presence()
           or app.viewer_is_near(e.resort_id)
         )
    )
  );

drop policy if exists socials_shared_event on public.profile_socials;
create policy socials_shared_event on public.profile_socials
  for select to authenticated
  using (
    profile_id <> auth.uid()
    and not app.viewer_is_blocked_with(profile_id)
    and app.viewer_shares_revealed_event(profile_id)
  );

-- ---------------------------------------------------------------------------
-- 7. Rate-limit buckets are keyed by the caller, not by a string the caller
--    passes in -- otherwise anyone could burn somebody else's quota.
-- ---------------------------------------------------------------------------
drop function if exists app.consume_rate_limit(text, integer, interval);

create or replace function app.consume_rate_limit(
  p_action text, p_limit integer, p_window interval
) returns boolean
language plpgsql security definer set search_path = app, public, pg_temp as $$
declare
  actor text := coalesce(auth.uid()::text, 'anonymous');
  key   text;
  w     timestamptz;
  n     integer;
begin
  if p_action !~ '^[a-z_:.]{1,40}$' then
    raise exception 'invalid rate limit action' using errcode = 'SK400';
  end if;
  key := p_action || ':' || actor;
  w := to_timestamp(floor(extract(epoch from now()) / extract(epoch from p_window))
                    * extract(epoch from p_window));

  insert into app.rate_limits as rl (bucket_key, window_start, hits)
  values (key, w, 1)
  on conflict (bucket_key, window_start)
  do update set hits = rl.hits + 1
  returning rl.hits into n;

  return n <= p_limit;
end
$$;

-- ---------------------------------------------------------------------------
-- 8. Discovery uses the self-scoped membership check.
-- ---------------------------------------------------------------------------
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
    app.viewer_is_member(e.id),
    (el.event_id is not null)
  from public.events e
  join public.resorts  r   on r.id = e.resort_id
  join public.profiles h   on h.id = e.host_id
  cross join origin o
  -- LEFT JOIN: RLS on event_locations returns no row unless the reveal rule
  -- passes, so `meeting_point` is NULL for everyone else.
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

-- ---------------------------------------------------------------------------
-- 9. Privileges.
--
--    Note the REVOKE ... FROM PUBLIC: Postgres grants EXECUTE on every new
--    function to PUBLIC, so revoking from `authenticated` alone accomplishes
--    nothing. This revokes the whole `app` schema and hands back only what a
--    client genuinely needs -- none of which takes a user id. The default
--    privileges line does the same for functions added later, so a future
--    migration cannot quietly reopen it.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema app from public, anon, authenticated;
alter default privileges in schema app revoke execute on functions from public;

grant execute on all functions in schema app to service_role;

-- Self-scoped predicates: used by policies, by search_events, and by the API.
grant execute on function app.my_presence(uuid)                  to authenticated;
grant execute on function app.viewer_is_near(uuid)               to authenticated;
grant execute on function app.viewer_in_region(uuid)             to authenticated;
grant execute on function app.viewer_is_member(uuid)             to authenticated;
grant execute on function app.viewer_is_reachable()              to authenticated;
grant execute on function app.viewer_is_blocked_with(uuid)       to authenticated;
grant execute on function app.viewer_blocked_by(uuid)            to authenticated;
grant execute on function app.viewer_can_see_event_pii(uuid)     to authenticated;
grant execute on function app.viewer_shares_revealed_event(uuid) to authenticated;

-- Settings and pure helpers. No user data passes through any of them.
grant execute on function app.host_requires_presence()           to anon, authenticated;
grant execute on function app.join_requires_presence()           to anon, authenticated;
grant execute on function app.skill_rank(public.skill_level)     to anon, authenticated;
grant execute on function app.is_valid_timezone(text)            to anon, authenticated;
grant execute on function app.is_authenticated()                 to anon, authenticated;
-- Called from app.user_locations_before_write(), which is a plain (non
-- SECURITY DEFINER) trigger function, so its nested calls are checked
-- against the writing role rather than the owner.
grant execute on function app.max_plausible_kmh()                to authenticated;
grant execute on function app.open_event_count(uuid)             to anon, authenticated;
grant execute on function app.blur_point(geography, uuid, double precision) to anon, authenticated;
grant execute on function app.consume_rate_limit(text, integer, interval)   to anon, authenticated;

-- Trigger functions. Firing a trigger DOES check the writing role's EXECUTE
-- privilege, so without these every INSERT fails. Safe to expose: called
-- outside a trigger they raise immediately, and they only ever touch the row
-- the trigger handed them.
grant execute on function app.touch_updated_at()            to authenticated;
grant execute on function app.events_before_write()         to authenticated;
grant execute on function app.events_after_insert()         to authenticated;
grant execute on function app.participants_before_write()   to authenticated;
grant execute on function app.participants_after_write()    to authenticated;
grant execute on function app.user_locations_before_write() to authenticated;

grant select (id, slug, name, country_code, region, timezone, location,
              join_radius_m, region_radius_m, website, created_at)
  on public.resorts to anon, authenticated;
