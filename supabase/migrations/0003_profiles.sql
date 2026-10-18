-- ===========================================================================
-- 0003  Profiles, contact handles (socials) and blocks.
--
--       Socials are the app's most sensitive data: they are the channel a
--       stranger uses to reach you. They live in their own table, are never
--       readable through a plain SELECT by other users, and are only ever
--       released through app.contacts_for_event() once the reveal window for
--       a shared event has opened.
-- ===========================================================================

create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  handle        citext not null unique
                  check (handle ~ '^[a-z0-9](?:[a-z0-9_]{1,22}[a-z0-9])$'),
  display_name  text not null check (length(btrim(display_name)) between 1 and 60),
  avatar_url    text check (avatar_url is null or avatar_url ~ '^https://'),
  discipline    public.discipline not null,
  skill_level   public.skill_level not null default 'intermediate',
  bio           text check (bio is null or length(bio) <= 500),
  home_country  char(2) check (home_country is null or home_country ~ '^[A-Z]{2}$'),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

create index if not exists profiles_active_idx on public.profiles (id) where deleted_at is null;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function app.touch_updated_at();

-- Blocks -------------------------------------------------------------------
create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_not_self check (blocker_id <> blocked_id)
);

create index if not exists blocks_blocked_idx on public.blocks (blocked_id);

-- Directional: "has `blocker` blocked `blocked`?". SECURITY DEFINER because
-- the caller cannot read someone else's block list.
create or replace function app.has_blocked(blocker uuid, blocked uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select blocker is not null and blocked is not null and exists (
    select 1 from public.blocks
     where blocks.blocker_id = blocker and blocks.blocked_id = blocked
  )
$$;

-- Symmetric: a block hides content in both directions.
create or replace function app.is_blocked(a uuid, b uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select a is not null and b is not null and a <> b and exists (
    select 1 from public.blocks
     where (blocker_id = a and blocked_id = b)
        or (blocker_id = b and blocked_id = a)
  )
$$;

-- Socials ------------------------------------------------------------------
create table if not exists public.profile_socials (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  platform   public.social_platform not null,
  handle     text not null check (length(btrim(handle)) between 2 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (profile_id, platform)
);

drop trigger if exists profile_socials_touch on public.profile_socials;
create trigger profile_socials_touch before update on public.profile_socials
  for each row execute function app.touch_updated_at();

-- "Reachable" = has at least one contact handle. Hosting or joining an event
-- requires this, enforced at the database level in 0005.
create or replace function app.is_reachable(p uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profile_socials where profile_id = p)
$$;

-- RLS ----------------------------------------------------------------------
alter table public.profiles        enable row level security;
alter table public.profile_socials enable row level security;
alter table public.blocks          enable row level security;

drop policy if exists profiles_read on public.profiles;
-- Only a one-way check here: someone who blocked you disappears, but people
-- *you* blocked stay readable so you can review and undo your own block list.
-- Feeds (events, trips) use the symmetric app.is_blocked instead.
create policy profiles_read on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (deleted_at is null and not app.has_blocked(id, auth.uid()))
  );

drop policy if exists profiles_insert_self on public.profiles;
create policy profiles_insert_self on public.profiles
  for insert to authenticated with check (id = auth.uid());

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Socials: you can only ever see your own row through the table itself.
drop policy if exists socials_own on public.profile_socials;
create policy socials_own on public.profile_socials
  for all to authenticated using (profile_id = auth.uid()) with check (profile_id = auth.uid());

drop policy if exists blocks_own on public.blocks;
create policy blocks_own on public.blocks
  for all to authenticated using (blocker_id = auth.uid()) with check (blocker_id = auth.uid());

-- Grants -------------------------------------------------------------------
-- Column-level: even a query that slips past a policy cannot select a column
-- that was never granted.
grant select (id, handle, display_name, avatar_url, discipline, skill_level,
              bio, home_country, created_at)
  on public.profiles to authenticated;
grant insert (id, handle, display_name, avatar_url, discipline, skill_level, bio, home_country)
  on public.profiles to authenticated;
grant update (handle, display_name, avatar_url, discipline, skill_level, bio, home_country, deleted_at)
  on public.profiles to authenticated;

grant select, insert, update, delete on public.profile_socials to authenticated;
grant select, insert, delete on public.blocks to authenticated;

grant execute on function app.is_blocked(uuid, uuid)  to authenticated;
grant execute on function app.has_blocked(uuid, uuid) to authenticated;
grant execute on function app.is_reachable(uuid)      to authenticated;

grant select, insert, update, delete on public.profiles, public.profile_socials, public.blocks
  to service_role;
