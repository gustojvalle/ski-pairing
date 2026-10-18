-- ===========================================================================
-- 0005  Events, participants, capacity concurrency control, and the
--       "reveal window" that governs when personal details become visible.
--
--       Layout note: anything that must stay hidden until the day of the
--       event lives in its OWN table (public.event_locations) rather than in
--       a column of public.events. That way a single RLS policy decides
--       visibility -- there is no column that a mistaken SELECT * could leak.
-- ===========================================================================

create table if not exists public.events (
  id                uuid primary key default gen_random_uuid(),
  host_id           uuid not null references public.profiles(id) on delete cascade,
  resort_id         uuid not null references public.resorts(id)  on delete restrict,
  title             text not null check (length(btrim(title)) between 3 and 80),
  description       text check (description is null or length(description) <= 1000),
  discipline        public.discipline not null,
  skill_min         public.skill_level not null default 'first_timer',
  skill_max         public.skill_level not null default 'expert',
  starts_at         timestamptz not null,
  ends_at           timestamptz not null,
  capacity          integer not null default 4 check (capacity between 2 and 20),
  participant_count integer not null default 0 check (participant_count >= 0),
  status            public.event_status not null default 'open',
  visibility        public.visibility not null default 'public',
  -- Start of the event's day in the resort's local timezone. Personal details
  -- unlock at this instant. Derived by trigger; never set by clients.
  reveal_at         timestamptz not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  cancelled_at      timestamptz,
  constraint events_window_valid check (ends_at > starts_at),
  constraint events_window_sane  check (ends_at <= starts_at + interval '24 hours'),
  constraint events_skill_range  check (app.skill_rank(skill_min) <= app.skill_rank(skill_max)),
  constraint events_count_within_capacity check (participant_count <= capacity),
  constraint events_cancelled_consistent check (
    (status = 'cancelled') = (cancelled_at is not null)
  )
);

create index if not exists events_discovery_idx
  on public.events (resort_id, starts_at)
  where status = 'open' and visibility = 'public';
create index if not exists events_host_idx on public.events (host_id, starts_at desc);
create index if not exists events_starts_at_idx on public.events (starts_at);

-- The private half of an event: exactly where to meet.
create table if not exists public.event_locations (
  event_id      uuid primary key references public.events(id) on delete cascade,
  meeting_point text not null check (length(btrim(meeting_point)) between 3 and 200),
  location      geography(Point, 4326),
  updated_at    timestamptz not null default now()
);

create table if not exists public.event_participants (
  event_id   uuid not null references public.events(id)   on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  status     public.participant_status not null default 'joined',
  joined_at  timestamptz not null default now(),
  left_at    timestamptz,
  primary key (event_id, profile_id)
);

create index if not exists event_participants_profile_idx
  on public.event_participants (profile_id, status);
create index if not exists event_participants_active_idx
  on public.event_participants (event_id) where status = 'joined';

drop trigger if exists events_touch on public.events;
create trigger events_touch before update on public.events
  for each row execute function app.touch_updated_at();
drop trigger if exists event_locations_touch on public.event_locations;
create trigger event_locations_touch before update on public.event_locations
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Membership / visibility predicates.
--
-- All SECURITY DEFINER: they are called *from* RLS policies on the same
-- tables they read, so running them as invoker would recurse.
-- ---------------------------------------------------------------------------
create or replace function app.is_event_member(e uuid, p uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select p is not null and exists (
    select 1 from public.event_participants
     where event_id = e and profile_id = p and status = 'joined'
  )
$$;

-- True once the event's local day has begun and until a day after it ends.
create or replace function app.event_reveal_open(e uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.events
     where id = e
       and status <> 'cancelled'
       and now() >= reveal_at
       and now() <  ends_at + interval '1 day'
  )
$$;

-- The single rule for "may this viewer see the private details of this event".
create or replace function app.can_see_event_pii(e uuid, viewer uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select viewer is not null and (
    exists (select 1 from public.events where id = e and host_id = viewer)
    or (app.is_event_member(e, viewer) and app.event_reveal_open(e))
  )
$$;

-- Two users share an event that has reached its reveal window: the condition
-- under which they may read each other's contact handles.
create or replace function app.shares_revealed_event(a uuid, b uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select a is not null and b is not null and exists (
    select 1
      from public.event_participants pa
      join public.event_participants pb on pb.event_id = pa.event_id
      join public.events e              on e.id = pa.event_id
     where pa.profile_id = a and pa.status = 'joined'
       and pb.profile_id = b and pb.status = 'joined'
       and e.status <> 'cancelled'
       and now() >= e.reveal_at
       and now() <  e.ends_at + interval '1 day'
  )
$$;

-- Flip to false to let people RSVP to resorts they have not reached yet.
create or replace function app.join_requires_presence() returns boolean
  language sql immutable parallel safe as $$ select true $$;

-- ---------------------------------------------------------------------------
-- Derived fields and invariants.
-- ---------------------------------------------------------------------------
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
    -- Reveal at local midnight of the day the event starts.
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
    -- Cheap abuse ceiling: no flooding the map with open events.
    if (select count(*) from public.events
         where host_id = new.host_id and status = 'open' and ends_at > now()) >= 10 then
      raise exception 'too many open events' using errcode = 'SK429';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    -- These are immutable once published; changing them would move an event
    -- out from under people who already RSVP'd.
    if new.host_id <> old.host_id or new.resort_id <> old.resort_id then
      raise exception 'host and resort cannot be changed' using errcode = 'SK400';
    end if;
    if new.capacity < old.participant_count then
      raise exception 'capacity below current attendance' using errcode = 'SK409';
    end if;
    -- participant_count is not in the UPDATE grant for `authenticated`, so
    -- clients cannot touch it; the seat functions below own it.
  end if;

  return new;
end
$$;

drop trigger if exists events_before_write on public.events;
create trigger events_before_write before insert or update on public.events
  for each row execute function app.events_before_write();

-- The host is a participant of their own event, always.
create or replace function app.events_after_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.event_participants (event_id, profile_id, status)
  values (new.id, new.host_id, 'joined');
  return new;
end
$$;

drop trigger if exists events_after_insert on public.events;
create trigger events_after_insert after insert on public.events
  for each row execute function app.events_after_insert();

-- ---------------------------------------------------------------------------
-- Capacity under concurrency.
--
-- The seat count is a column on public.events and every join adjusts it with
-- a conditional UPDATE. Two simultaneous joins for the last seat serialise on
-- that row lock; the second one re-evaluates `participant_count < capacity`
-- against the winner's committed row (READ COMMITTED re-check) and loses.
-- No advisory locks, no SERIALIZABLE retries, no oversell.
-- ---------------------------------------------------------------------------
create or replace function app.participants_claim_seat(e uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ok boolean;
begin
  update public.events
     set participant_count = participant_count + 1
   where id = e
     and status = 'open'
     and participant_count < capacity
     and ends_at > now()
  returning true into ok;

  if not found then
    if exists (select 1 from public.events where id = e and status <> 'open') then
      raise exception 'event is not open' using errcode = 'SK409';
    elsif exists (select 1 from public.events where id = e and ends_at <= now()) then
      raise exception 'event has already finished' using errcode = 'SK409';
    else
      raise exception 'event is full' using errcode = 'SK409';
    end if;
  end if;
end
$$;

create or replace function app.participants_release_seat(e uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.events
     set participant_count = greatest(participant_count - 1, 0)
   where id = e;
end
$$;

create or replace function app.participants_after_write() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'joined' then perform app.participants_claim_seat(new.event_id); end if;
  elsif tg_op = 'UPDATE' then
    if old.status = 'joined' and new.status <> 'joined' then
      perform app.participants_release_seat(new.event_id);
    elsif old.status <> 'joined' and new.status = 'joined' then
      perform app.participants_claim_seat(new.event_id);
    end if;
  elsif tg_op = 'DELETE' then
    if old.status = 'joined' then perform app.participants_release_seat(old.event_id); end if;
    return old;
  end if;
  return new;
end
$$;

drop trigger if exists participants_after_write on public.event_participants;
create trigger participants_after_write
  after insert or update or delete on public.event_participants
  for each row execute function app.participants_after_write();

-- Keep left_at honest without trusting the client.
create or replace function app.participants_before_write() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.event_id <> old.event_id or new.profile_id <> old.profile_id then
      raise exception 'participation is immutable' using errcode = 'SK400';
    end if;
    new.left_at := case when new.status = 'joined' then null else coalesce(new.left_at, now()) end;
  end if;
  return new;
end
$$;

drop trigger if exists participants_before_write on public.event_participants;
create trigger participants_before_write before insert or update on public.event_participants
  for each row execute function app.participants_before_write();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.events             enable row level security;
alter table public.event_locations    enable row level security;
alter table public.event_participants enable row level security;

-- Discovery: public, open, not-yet-finished events within a browsing horizon.
-- Anything else is visible only to the host and the people who joined.
drop policy if exists events_read on public.events;
create policy events_read on public.events
  for select to authenticated
  using (
    host_id = auth.uid()
    or app.is_event_member(id, auth.uid())
    or (
      visibility = 'public'
      and status = 'open'
      and ends_at > now()
      and starts_at < now() + interval '180 days'
      and not app.is_blocked(auth.uid(), host_id)
    )
  );

drop policy if exists events_insert_own on public.events;
create policy events_insert_own on public.events
  for insert to authenticated with check (host_id = auth.uid());

drop policy if exists events_update_own on public.events;
create policy events_update_own on public.events
  for update to authenticated using (host_id = auth.uid()) with check (host_id = auth.uid());

drop policy if exists events_delete_own on public.events;
create policy events_delete_own on public.events
  for delete to authenticated using (host_id = auth.uid() and participant_count <= 1);

-- Meeting point: the reveal rule, in one place.
drop policy if exists event_locations_read on public.event_locations;
create policy event_locations_read on public.event_locations
  for select to authenticated using (app.can_see_event_pii(event_id, auth.uid()));

drop policy if exists event_locations_write on public.event_locations;
create policy event_locations_write on public.event_locations
  for all to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and e.host_id = auth.uid()))
  with check (exists (select 1 from public.events e where e.id = event_id and e.host_id = auth.uid()));

-- Attendee list is for the people actually going; everyone else sees a count.
drop policy if exists participants_read on public.event_participants;
create policy participants_read on public.event_participants
  for select to authenticated
  using (
    profile_id = auth.uid()
    or app.is_event_member(event_id, auth.uid())
    or exists (select 1 from public.events e where e.id = event_id and e.host_id = auth.uid())
  );

-- The join gate. Every condition is checked by the database, so a bug in the
-- API cannot let someone RSVP from the wrong continent.
drop policy if exists participants_join on public.event_participants;
create policy participants_join on public.event_participants
  for insert to authenticated
  with check (
    profile_id = auth.uid()
    and status = 'joined'
    and app.is_reachable(auth.uid())
    and exists (
      select 1 from public.events e
       where e.id = event_participants.event_id
         and e.status = 'open'
         and e.ends_at > now()
         and not app.is_blocked(auth.uid(), e.host_id)
         and (
           e.host_id = auth.uid()
           or not app.join_requires_presence()
           or app.is_near_resort(auth.uid(), e.resort_id)
         )
    )
  );

-- Leaving is always allowed; the host may also remove someone.
drop policy if exists participants_update on public.event_participants;
create policy participants_update on public.event_participants
  for update to authenticated
  using (
    profile_id = auth.uid()
    or exists (select 1 from public.events e where e.id = event_id and e.host_id = auth.uid())
  )
  with check (
    profile_id = auth.uid()
    or exists (select 1 from public.events e where e.id = event_id and e.host_id = auth.uid())
  );

-- Contact handles unlock for co-attendees once the reveal window opens.
drop policy if exists socials_shared_event on public.profile_socials;
create policy socials_shared_event on public.profile_socials
  for select to authenticated
  using (
    profile_id <> auth.uid()
    and not app.is_blocked(auth.uid(), profile_id)
    and app.shares_revealed_event(auth.uid(), profile_id)
  );

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant select (id, host_id, resort_id, title, description, discipline, skill_min,
              skill_max, starts_at, ends_at, capacity, participant_count, status,
              visibility, reveal_at, created_at, cancelled_at)
  on public.events to authenticated;
grant insert (host_id, resort_id, title, description, discipline, skill_min,
              skill_max, starts_at, ends_at, capacity, visibility)
  on public.events to authenticated;
grant update (title, description, discipline, skill_min, skill_max, starts_at,
              ends_at, capacity, status, visibility, cancelled_at)
  on public.events to authenticated;
grant delete on public.events to authenticated;

grant select, insert, update, delete on public.event_locations    to authenticated;
grant select, insert, update         on public.event_participants to authenticated;

grant execute on function app.is_event_member(uuid, uuid)      to authenticated;
grant execute on function app.event_reveal_open(uuid)          to authenticated;
grant execute on function app.can_see_event_pii(uuid, uuid)    to authenticated;
grant execute on function app.shares_revealed_event(uuid, uuid) to authenticated;
grant execute on function app.join_requires_presence()         to authenticated;

grant select, insert, update, delete
  on public.events, public.event_locations, public.event_participants to service_role;
