-- ===========================================================================
-- 0001  Foundation: extensions, private schema, shared enums and helpers.
-- ===========================================================================

create extension if not exists "pgcrypto" with schema public;
create extension if not exists "postgis"  with schema public;
create extension if not exists "citext"   with schema public;

-- `app` holds internal helpers. It is never exposed to client roles directly;
-- only specific SECURITY DEFINER functions are granted EXECUTE.
create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to anon, authenticated, service_role;

-- Enums --------------------------------------------------------------------
do $$ begin
  create type public.discipline as enum ('ski', 'snowboard', 'both');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.skill_level as enum ('first_timer', 'beginner', 'intermediate', 'advanced', 'expert');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.visibility as enum ('public', 'private');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.event_status as enum ('open', 'cancelled', 'completed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.participant_status as enum ('joined', 'left', 'removed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.social_platform as enum
    ('instagram', 'whatsapp', 'telegram', 'strava', 'x', 'tiktok', 'phone', 'email');
exception when duplicate_object then null; end $$;

-- Helpers ------------------------------------------------------------------
create or replace function app.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- Ordinal ranking of skill levels, so range checks are simple integer maths.
create or replace function app.skill_rank(level public.skill_level)
returns int language sql immutable parallel safe as $$
  select case level
    when 'first_timer'  then 0
    when 'beginner'     then 1
    when 'intermediate' then 2
    when 'advanced'     then 3
    when 'expert'       then 4
  end
$$;

-- Deterministic per-object jitter used to blur locations before reveal.
-- Same input always yields the same offset, so a viewer cannot average
-- repeated reads to recover the true point.
create or replace function app.blur_point(pt geography, seed uuid, radius_m double precision)
returns geography language sql immutable parallel safe as $$
  select st_project(
    pt,
    radius_m * (0.35 + 0.65 * (('x' || substr(md5(seed::text), 1, 8))::bit(32)::bigint / 4294967295.0)),
    radians(360.0 * (('x' || substr(md5(seed::text), 9, 8))::bit(32)::bigint / 4294967295.0))
  )
$$;

create or replace function app.is_authenticated() returns boolean
language sql stable parallel safe as $$
  select auth.uid() is not null
$$;

grant execute on function app.skill_rank(public.skill_level) to anon, authenticated, service_role;
grant execute on function app.is_authenticated() to anon, authenticated, service_role;
