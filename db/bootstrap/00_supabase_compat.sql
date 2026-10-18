-- ---------------------------------------------------------------------------
-- Local-only: recreate the slice of the Supabase runtime our migrations rely
-- on. On Supabase these roles, schemas and helpers already exist, so this file
-- is NEVER part of supabase/migrations -- it only runs against local Docker.
-- ---------------------------------------------------------------------------

create extension if not exists "pgcrypto"  with schema public;
create extension if not exists "postgis"   with schema public;
create extension if not exists "citext"    with schema public;

-- Roles -------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
  -- The role the API logs in as. It holds no privileges of its own; every
  -- statement runs after `SET LOCAL ROLE authenticated|anon`, so RLS applies
  -- even if application code has a bug.
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    create role authenticator login noinherit password 'authenticator';
  end if;
end
$$;

grant anon, authenticated, service_role to authenticator;

-- Supabase's auth schema ---------------------------------------------------
create schema if not exists auth;

create table if not exists auth.users (
  id            uuid primary key default gen_random_uuid(),
  email         text unique,
  phone         text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  banned_until  timestamptz,
  deleted_at    timestamptz
);

-- auth.uid() / auth.role() / auth.jwt() have the exact semantics Supabase
-- ships: they read the request-scoped GUCs set by the connection owner.
create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb,
    '{}'::jsonb
  )
$$;

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

create or replace function auth.role() returns text
language sql stable as $$
  select coalesce(nullif(auth.jwt() ->> 'role', ''), current_setting('role', true))
$$;

create or replace function auth.email() returns text
language sql stable as $$
  select nullif(auth.jwt() ->> 'email', '')
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.jwt(), auth.uid(), auth.role(), auth.email()
  to anon, authenticated, service_role;
grant select on auth.users to service_role;

-- Baseline: nothing in public is reachable until a migration grants it.
alter default privileges in schema public revoke all on tables from public;
revoke all on schema public from public;
grant usage on schema public to anon, authenticated, service_role;
