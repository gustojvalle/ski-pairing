-- ===========================================================================
-- DEMO DATA -- local development only.
--
-- This is deliberately NOT in db/seed/, because db/seed/ is documented as safe
-- to run against a Supabase project and this file writes to auth.users, which
-- on Supabase is Auth's private business.
--
-- Re-runnable: it deletes everything it created first (by the @demo.ski email
-- domain) and cascades from there, so counts and participants stay correct
-- instead of drifting on every run.
-- ===========================================================================

begin;

-- 1. Clear the previous run. Cascades to profiles, events, participants,
--    locations and trips.
delete from auth.users where email like '%@demo.ski';

-- 2. Accounts. The ids are fixed so the rest of the file can reference them.
--    Signing in with one of these emails through POST /v1/auth/dev-token
--    returns *this* user, so you can look around as any of them.
insert into auth.users (id, email) values
  ('d0000000-0000-4000-8000-000000000001', 'mia@demo.ski'),
  ('d0000000-0000-4000-8000-000000000002', 'tomas@demo.ski'),
  ('d0000000-0000-4000-8000-000000000003', 'ines@demo.ski'),
  ('d0000000-0000-4000-8000-000000000004', 'lukas@demo.ski'),
  ('d0000000-0000-4000-8000-000000000005', 'sofia@demo.ski'),
  ('d0000000-0000-4000-8000-000000000006', 'jonas@demo.ski'),
  ('d0000000-0000-4000-8000-000000000007', 'riley@demo.ski'),
  ('d0000000-0000-4000-8000-000000000008', 'dana@demo.ski'),
  ('d0000000-0000-4000-8000-000000000009', 'kenji@demo.ski'),
  ('d0000000-0000-4000-8000-00000000000a', 'aya@demo.ski');

-- 3. Profiles.
insert into public.profiles
  (id, handle, display_name, discipline, skill_level, bio, home_country)
values
  ('d0000000-0000-4000-8000-000000000001', 'mia_powder',  'Mia',   'ski',       'advanced',
   'First lift, every day. Happy to wait at the bottom for anyone.', 'FR'),
  ('d0000000-0000-4000-8000-000000000002', 'tomas_lines', 'Tomas', 'ski',       'expert',
   'Ski touring most weekends. Slow up, quick down.', 'FR'),
  ('d0000000-0000-4000-8000-000000000003', 'ines_rides',  'Ines',  'snowboard', 'intermediate',
   'Groomers in the morning, long lunch, one more lap.', 'PT'),
  ('d0000000-0000-4000-8000-000000000004', 'lukas_v',     'Lukas', 'ski',       'advanced',
   'Verbier local. Ask me where the snow actually is.', 'CH'),
  ('d0000000-0000-4000-8000-000000000005', 'sofia_off',   'Sofia', 'both',      'intermediate',
   'Learning to read terrain. Cautious and curious.', 'ES'),
  ('d0000000-0000-4000-8000-000000000006', 'jonas_at',    'Jonas', 'ski',       'expert',
   'Arlberg every season since I could walk.', 'AT'),
  ('d0000000-0000-4000-8000-000000000007', 'riley_wb',    'Riley', 'snowboard', 'advanced',
   'Splitboarding when it snows, laps when it does not.', 'CA'),
  ('d0000000-0000-4000-8000-000000000008', 'dana_bc',     'Dana',  'ski',       'intermediate',
   'Three seasons in. Still terrified of moguls.', 'CA'),
  ('d0000000-0000-4000-8000-000000000009', 'kenji_nk',    'Kenji', 'both',      'advanced',
   'Night skiing is underrated. Tree runs are not.', 'JP'),
  ('d0000000-0000-4000-8000-00000000000a', 'aya_pow',     'Aya',   'snowboard', 'expert',
   'Backcountry, mostly. Always with a partner.', 'JP');

-- 4. Contact handles. Hosting or joining is impossible without at least one,
--    so every demo profile needs these before any event below will insert.
insert into public.profile_socials (profile_id, platform, handle) values
  ('d0000000-0000-4000-8000-000000000001', 'instagram', 'mia.on.skis'),
  ('d0000000-0000-4000-8000-000000000001', 'telegram',  'miapowder'),
  ('d0000000-0000-4000-8000-000000000002', 'strava',    'tomas-lines'),
  ('d0000000-0000-4000-8000-000000000003', 'instagram', 'ines.rides'),
  ('d0000000-0000-4000-8000-000000000004', 'whatsapp',  '+41791112233'),
  ('d0000000-0000-4000-8000-000000000005', 'instagram', 'sofia.offpiste'),
  ('d0000000-0000-4000-8000-000000000006', 'telegram',  'jonasarlberg'),
  ('d0000000-0000-4000-8000-000000000007', 'instagram', 'riley.wb'),
  ('d0000000-0000-4000-8000-000000000007', 'x',         'rileywb'),
  ('d0000000-0000-4000-8000-000000000008', 'email',     'dana@demo.ski'),
  ('d0000000-0000-4000-8000-000000000009', 'instagram', 'kenji.niseko'),
  ('d0000000-0000-4000-8000-00000000000a', 'telegram',  'ayapow');

-- 5. Where everyone is standing right now. This is what makes their RSVPs
--    below legal -- the join gate checks it, even for seeded rows.
insert into public.user_locations (profile_id, location, accuracy_m, captured_at)
select v.profile_id, r.location, 25, now()
  from (values
    ('d0000000-0000-4000-8000-000000000001'::uuid, 'chamonix'),
    ('d0000000-0000-4000-8000-000000000002'::uuid, 'chamonix'),
    ('d0000000-0000-4000-8000-000000000003'::uuid, 'chamonix'),
    ('d0000000-0000-4000-8000-000000000004'::uuid, 'verbier'),
    ('d0000000-0000-4000-8000-000000000005'::uuid, 'verbier'),
    ('d0000000-0000-4000-8000-000000000006'::uuid, 'st-anton'),
    ('d0000000-0000-4000-8000-000000000007'::uuid, 'whistler'),
    ('d0000000-0000-4000-8000-000000000008'::uuid, 'whistler'),
    ('d0000000-0000-4000-8000-000000000009'::uuid, 'niseko'),
    ('d0000000-0000-4000-8000-00000000000a'::uuid, 'niseko')
  ) as v(profile_id, slug)
  join public.resorts r on r.slug = v.slug;

-- 6. Trips. One private, to show that the visibility toggle is real.
insert into public.resort_stays (profile_id, resort_id, starts_on, ends_on, visibility)
select v.profile_id, r.id,
       (current_date + v.from_offset), (current_date + v.to_offset), v.visibility::public.visibility
  from (values
    ('d0000000-0000-4000-8000-000000000003'::uuid, 'chamonix', -1,  5, 'public'),
    ('d0000000-0000-4000-8000-000000000005'::uuid, 'verbier',   0,  6, 'public'),
    ('d0000000-0000-4000-8000-000000000008'::uuid, 'whistler',  0, 10, 'public'),
    ('d0000000-0000-4000-8000-00000000000a'::uuid, 'niseko',   -2,  9, 'private')
  ) as v(profile_id, slug, from_offset, to_offset, visibility)
  join public.resorts r on r.slug = v.slug;

-- 7. The meet-ups.
--
--    Times are built in each resort's own timezone, so "09:00" means 09:00
--    there -- which is also what decides when personal details unlock.
--    greatest(..., now() + 90 min) keeps the same-day ones valid whatever
--    time of day you happen to run this.
insert into public.events
  (id, host_id, resort_id, title, description, discipline, skill_min, skill_max,
   starts_at, ends_at, capacity, visibility)
select
  v.id,
  v.host_id,
  r.id,
  v.title,
  v.description,
  v.discipline::public.discipline,
  v.skill_min::public.skill_level,
  v.skill_max::public.skill_level,
  greatest(
    (date_trunc('day', now() at time zone r.timezone)
       + make_interval(days => v.day_offset, hours => v.start_hour)) at time zone r.timezone,
    now() + interval '90 minutes'
  ),
  greatest(
    (date_trunc('day', now() at time zone r.timezone)
       + make_interval(days => v.day_offset, hours => v.start_hour)) at time zone r.timezone,
    now() + interval '90 minutes'
  ) + make_interval(hours => v.duration_hours),
  v.capacity,
  v.visibility::public.visibility
from (values
  -- Chamonix -------------------------------------------------------------
  ('e0000000-0000-4000-8000-000000000001'::uuid, 'd0000000-0000-4000-8000-000000000001'::uuid,
   'chamonix', 'Morning laps off the Grands Montets',
   'Steady pace, a few laps, long lunch at the top. Happy to wait.',
   'ski', 'intermediate', 'expert', 0, 9, 4, 4, 'public'),
  ('e0000000-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-000000000002'::uuid,
   'chamonix', 'Vallee Blanche, early start',
   'Full day. Bring a harness. We book a guide and split the cost.',
   'both', 'advanced', 'expert', 2, 7, 6, 6, 'public'),
  ('e0000000-0000-4000-8000-000000000003'::uuid, 'd0000000-0000-4000-8000-000000000003'::uuid,
   'chamonix', 'Blues, sunshine, and a very long lunch',
   'No rush, no black runs, no shame. Bring someone new if you like.',
   'snowboard', 'first_timer', 'intermediate', 5, 10, 5, 3, 'public'),
  -- Verbier --------------------------------------------------------------
  ('e0000000-0000-4000-8000-000000000004'::uuid, 'd0000000-0000-4000-8000-000000000004'::uuid,
   'verbier', 'Mont Fort, first tram',
   'Up early, down fast, done by lunch. I know where the snow keeps.',
   'ski', 'advanced', 'expert', 1, 8, 4, 4, 'public'),
  ('e0000000-0000-4000-8000-000000000005'::uuid, 'd0000000-0000-4000-8000-000000000005'::uuid,
   'verbier', 'Off-piste for the nervous',
   'Lac des Vaux side. I am learning too. Patient people only, please.',
   'both', 'beginner', 'intermediate', 6, 10, 4, 5, 'public'),
  -- St. Anton ------------------------------------------------------------
  ('e0000000-0000-4000-8000-000000000006'::uuid, 'd0000000-0000-4000-8000-000000000006'::uuid,
   'st-anton', 'Valluga north, one partner needed',
   'You need a guide to take skis up. I have the booking, I need the second seat.',
   'ski', 'expert', 'expert', 3, 8, 5, 2, 'public'),
  ('e0000000-0000-4000-8000-000000000007'::uuid, 'd0000000-0000-4000-8000-000000000006'::uuid,
   'st-anton', 'Apres first, ski second',
   'A joke, mostly. Meet at 11, ski until the lifts stop, then do not ski.',
   'both', 'first_timer', 'expert', 8, 11, 6, 8, 'public'),
  -- Whistler -------------------------------------------------------------
  ('e0000000-0000-4000-8000-000000000008'::uuid, 'd0000000-0000-4000-8000-000000000007'::uuid,
   'whistler', 'Blackcomb Glacier laps',
   'Hike the ridge, drop in, repeat until legs quit.',
   'snowboard', 'intermediate', 'expert', 0, 10, 5, 4, 'public'),
  ('e0000000-0000-4000-8000-000000000009'::uuid, 'd0000000-0000-4000-8000-000000000008'::uuid,
   'whistler', 'Whistler Bowl before the crowds',
   'Groomers on the way there. No moguls. I mean it.',
   'ski', 'beginner', 'advanced', 2, 8, 5, 6, 'public'),
  ('e0000000-0000-4000-8000-00000000000a'::uuid, 'd0000000-0000-4000-8000-000000000007'::uuid,
   'whistler', 'Symphony Amphitheatre traverse',
   'Calling this one off, wind hold on the whole upper mountain.',
   'both', 'intermediate', 'expert', 4, 9, 5, 6, 'public'),
  -- Niseko ---------------------------------------------------------------
  ('e0000000-0000-4000-8000-00000000000b'::uuid, 'd0000000-0000-4000-8000-000000000009'::uuid,
   'niseko', 'Night skiing, Grand Hirafu',
   'Lights on until 20:30. Quietest and best snow of the day.',
   'both', 'intermediate', 'expert', 1, 18, 3, 6, 'public'),
  ('e0000000-0000-4000-8000-00000000000c'::uuid, 'd0000000-0000-4000-8000-00000000000a'::uuid,
   'niseko', 'Gate 3, avalanche gear required',
   'Transceiver, shovel, probe, and the knowledge to use them. No exceptions.',
   'ski', 'expert', 'expert', 4, 8, 6, 3, 'public')
) as v(id, host_id, slug, title, description, discipline, skill_min, skill_max,
       day_offset, start_hour, duration_hours, capacity, visibility)
join public.resorts r on r.slug = v.slug;

-- 8. Where each one actually meets. Private: only attendees see it, and only
--    from local midnight on the day.
insert into public.event_locations (event_id, meeting_point) values
  ('e0000000-0000-4000-8000-000000000001', 'Bottom of the Bochard gondola, skier''s left of the queue'),
  ('e0000000-0000-4000-8000-000000000002', 'Aiguille du Midi ticket hall, under the departures board'),
  ('e0000000-0000-4000-8000-000000000003', 'Brevent cable car base, by the ski school meeting flag'),
  ('e0000000-0000-4000-8000-000000000004', 'Medran lift base, outside the bakery'),
  ('e0000000-0000-4000-8000-000000000005', 'Top of Attelas, next to the piste map'),
  ('e0000000-0000-4000-8000-000000000006', 'Galzigbahn base station, by the lockers'),
  ('e0000000-0000-4000-8000-000000000007', 'Krazy Kanguruh terrace, far left table'),
  ('e0000000-0000-4000-8000-000000000008', 'Top of the Showcase T-bar'),
  ('e0000000-0000-4000-8000-000000000009', 'Roundhouse Lodge, by the fireplace'),
  ('e0000000-0000-4000-8000-00000000000a', 'Symphony Express unload'),
  ('e0000000-0000-4000-8000-00000000000b', 'Hirafu Gondola base, under the clock'),
  ('e0000000-0000-4000-8000-00000000000c', 'Top of the King #4 lift, at the gate sign');

-- 9. Who is going. The seat counter on public.events is maintained by the
--    same triggers a real RSVP goes through, so these rows move it correctly.
insert into public.event_participants (event_id, profile_id) values
  ('e0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002'),
  ('e0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000003'),
  ('e0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001'),
  ('e0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000003'),
  -- Fills event 6 to capacity, so the UI has a "full" card to render.
  ('e0000000-0000-4000-8000-000000000006', 'd0000000-0000-4000-8000-000000000004'),
  ('e0000000-0000-4000-8000-000000000008', 'd0000000-0000-4000-8000-000000000008'),
  ('e0000000-0000-4000-8000-000000000009', 'd0000000-0000-4000-8000-000000000007'),
  ('e0000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-00000000000a'),
  ('e0000000-0000-4000-8000-00000000000c', 'd0000000-0000-4000-8000-000000000009');

-- 10. One cancelled meet-up. Cancelled events drop out of public discovery
--     but stay visible to the people who had joined -- worth seeing.
update public.events
   set status = 'cancelled', cancelled_at = now()
 where id = 'e0000000-0000-4000-8000-00000000000a';

commit;
