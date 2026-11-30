-- ===========================================================================
-- 0009  Undo Supabase's default grants on public.
-- ===========================================================================
-- On a hosted project, `postgres` has default privileges that grant ALL on
-- every new table (and EXECUTE on every new function) in public to anon and
-- authenticated. Locally those defaults do not exist, so migrations 0001-0008
-- were written as if only their explicit grants applied. On Supabase the
-- defaults silently widened them: anon held every table privilege, and the
-- column-level grants (e.g. profiles.deleted_at never selectable) were
-- overridden by table-level ones.
--
-- This turns the defaults off for future migrations, then resets every one of
-- our objects to exactly the grants 0001-0008 intend. REVOKE ALL on a table
-- also drops its column grants, which is why those are restated below.
-- Locally this is a no-op. scripts/verify-rls.mjs catches any drift.

alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;

revoke all on all sequences in schema public from anon, authenticated;

-- Tables ---------------------------------------------------------------------
revoke all on public.blocks from anon, authenticated;
revoke all on public.event_locations from anon, authenticated;
revoke all on public.event_participants from anon, authenticated;
revoke all on public.events from anon, authenticated;
revoke all on public.profile_socials from anon, authenticated;
revoke all on public.profiles from anon, authenticated;
revoke all on public.reports from anon, authenticated;
revoke all on public.resort_stays from anon, authenticated;
revoke all on public.resorts from anon, authenticated;
revoke all on public.user_locations from anon, authenticated;

grant delete, insert, select on public.blocks to authenticated;
grant delete, insert, select, update on public.event_locations to authenticated;
grant insert, select, update on public.event_participants to authenticated;
grant delete on public.events to authenticated;
grant delete, insert, select, update on public.profile_socials to authenticated;
grant insert, select on public.reports to authenticated;
grant delete, insert, select, update on public.resort_stays to authenticated;
grant select on public.resorts to anon;
grant select on public.resorts to authenticated;
grant delete, insert, select, update on public.user_locations to authenticated;

grant insert (host_id, resort_id, title, description, discipline, skill_min, skill_max, starts_at, ends_at, capacity, visibility) on public.events to authenticated;
grant select (id, host_id, resort_id, title, description, discipline, skill_min, skill_max, starts_at, ends_at, capacity, participant_count, status, visibility, reveal_at, created_at, cancelled_at) on public.events to authenticated;
grant update (title, description, discipline, skill_min, skill_max, starts_at, ends_at, capacity, status, visibility, cancelled_at) on public.events to authenticated;
grant insert (id, handle, display_name, avatar_url, discipline, skill_level, bio, home_country) on public.profiles to authenticated;
grant select (id, handle, display_name, avatar_url, discipline, skill_level, bio, home_country, created_at) on public.profiles to authenticated;
grant update (handle, display_name, avatar_url, discipline, skill_level, bio, home_country, deleted_at) on public.profiles to authenticated;
grant select (id, slug, name, country_code, region, timezone, location, join_radius_m, website, created_at, region_radius_m) on public.resorts to anon;
grant select (id, slug, name, country_code, region, timezone, location, join_radius_m, website, created_at, region_radius_m) on public.resorts to authenticated;

-- Functions ------------------------------------------------------------------
revoke all on function public.resorts_near(double precision,double precision,integer,integer) from anon, authenticated;
grant execute on function public.resorts_near(double precision,double precision,integer,integer) to anon, authenticated;
revoke all on function public.search_events(double precision,double precision,integer,timestamp with time zone,timestamp with time zone,public.discipline,integer) from anon, authenticated;
grant execute on function public.search_events(double precision,double precision,integer,timestamp with time zone,timestamp with time zone,public.discipline,integer) to authenticated;
