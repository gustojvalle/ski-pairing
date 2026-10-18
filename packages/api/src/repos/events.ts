import type {
  CreateEventInput,
  EventCard,
  EventDetail,
  EventParticipant,
  EventSearchInput,
  SocialHandle,
  UpdateEventInput,
} from '@ski/shared';
import type { Db } from '../db/pool.js';
import { ApiError } from '../http/errors.js';
import { toPublicProfile } from './profiles.js';

interface CardRow {
  id: string;
  title: string;
  description: string | null;
  discipline: EventCard['discipline'];
  skill_min: EventCard['skillMin'];
  skill_max: EventCard['skillMax'];
  starts_at: Date;
  ends_at: Date;
  capacity: number;
  participant_count: number;
  status: EventCard['status'];
  reveal_at: Date;
  host_id: string;
  host_handle: string;
  host_display_name: string;
  host_avatar_url: string | null;
  resort_id: string;
  resort_name: string;
  resort_slug: string;
  resort_lat: number;
  resort_lng: number;
  pin_lat: number;
  pin_lng: number;
  distance_m: number | null;
  meeting_point: string | null;
  viewer_is_member: boolean;
}

const toCard = (row: CardRow): EventCard => ({
  id: row.id,
  title: row.title,
  description: row.description,
  discipline: row.discipline,
  skillMin: row.skill_min,
  skillMax: row.skill_max,
  startsAt: row.starts_at.toISOString(),
  endsAt: row.ends_at.toISOString(),
  capacity: row.capacity,
  participantCount: row.participant_count,
  spotsLeft: Math.max(row.capacity - row.participant_count, 0),
  status: row.status,
  revealAt: row.reveal_at.toISOString(),
  host: {
    id: row.host_id,
    handle: row.host_handle,
    displayName: row.host_display_name,
    avatarUrl: row.host_avatar_url,
  },
  resort: {
    id: row.resort_id,
    slug: row.resort_slug,
    name: row.resort_name,
    lat: row.resort_lat,
    lng: row.resort_lng,
  },
  pin: { lat: row.pin_lat, lng: row.pin_lng },
  distanceM: row.distance_m === null ? null : Math.round(row.distance_m),
  viewerIsMember: row.viewer_is_member,
  // Null unless the reveal rule in the database let event_locations through.
  meetingPoint: row.meeting_point,
});

export async function searchEvents(db: Db, input: EventSearchInput): Promise<EventCard[]> {
  const { rows } = await db.query<CardRow>(
    `select * from public.search_events($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.lat,
      input.lng,
      input.radiusM,
      input.from ?? new Date().toISOString(),
      input.to ?? new Date(Date.now() + 30 * 86_400_000).toISOString(),
      input.discipline ?? null,
      input.limit,
    ],
  );
  return rows.map(toCard);
}

/**
 * Shared projection for a single event. `distance_m` is null here: it only
 * means something relative to a search origin.
 */
const DETAIL_SELECT = `
  select
    e.id, e.title, e.description, e.discipline, e.skill_min, e.skill_max,
    e.starts_at, e.ends_at, e.capacity, e.participant_count, e.status,
    e.visibility, e.reveal_at, e.host_id,
    h.handle as host_handle, h.display_name as host_display_name,
    h.avatar_url as host_avatar_url,
    r.id as resort_id, r.slug as resort_slug, r.name as resort_name,
    st_y(r.location::geometry) as resort_lat,
    st_x(r.location::geometry) as resort_lng,
    st_y(app.blur_point(r.location, e.id, 700)::geometry) as pin_lat,
    st_x(app.blur_point(r.location, e.id, 700)::geometry) as pin_lng,
    null::double precision as distance_m,
    el.meeting_point,
    st_y(el.location::geometry) as meeting_lat,
    st_x(el.location::geometry) as meeting_lng,
    (e.host_id = auth.uid()) as viewer_is_host,
    app.viewer_is_member(e.id) as viewer_is_member,
    app.viewer_is_reachable() as viewer_reachable,
    app.join_requires_presence() as presence_required,
    -- Self-scoped: app.my_presence() answers only about the caller, so this
    -- cannot become a way to locate anybody else.
    coalesce(mp.has_fix and mp.is_fresh and mp.is_accurate, false) as viewer_has_fix,
    coalesce(mp.has_fix and mp.is_fresh and mp.is_accurate and mp.within_join, false)
      as viewer_near_resort,
    case when coalesce(mp.has_fix and mp.is_fresh, false)
         then mp.distance_m end as viewer_distance_m
  from public.events e
  join public.profiles h on h.id = e.host_id
  join public.resorts  r on r.id = e.resort_id
  left join public.event_locations el on el.event_id = e.id
  left join lateral app.my_presence(e.resort_id) mp on true
`;

interface DetailRow extends CardRow {
  visibility: EventDetail['visibility'];
  meeting_lat: number | null;
  meeting_lng: number | null;
  viewer_is_host: boolean;
  viewer_near_resort: boolean;
  viewer_has_fix: boolean;
  viewer_distance_m: number | null;
  viewer_reachable: boolean;
  presence_required: boolean;
}

function joinability(row: DetailRow): Pick<EventDetail, 'canJoin' | 'joinBlockedReason'> {
  if (row.viewer_is_member || row.viewer_is_host) {
    return { canJoin: false, joinBlockedReason: null };
  }
  if (row.status !== 'open' || row.ends_at.getTime() <= Date.now()) {
    return { canJoin: false, joinBlockedReason: 'closed' };
  }
  if (row.participant_count >= row.capacity) {
    return { canJoin: false, joinBlockedReason: 'full' };
  }
  if (!row.viewer_reachable) {
    return { canJoin: false, joinBlockedReason: 'contact_required' };
  }
  if (row.presence_required && !row.viewer_near_resort) {
    // Two different problems that need two different things from the user:
    // turn location on, versus actually be at the resort.
    return {
      canJoin: false,
      joinBlockedReason: row.viewer_has_fix ? 'not_at_resort' : 'location_required',
    };
  }
  return { canJoin: true, joinBlockedReason: null };
}

export async function findEvent(db: Db, eventId: string): Promise<EventDetail | null> {
  const { rows } = await db.query<DetailRow>(`${DETAIL_SELECT} where e.id = $1`, [eventId]);
  const row = rows[0];
  if (!row) return null;

  return {
    ...toCard(row),
    visibility: row.visibility,
    viewerIsHost: row.viewer_is_host,
    ...joinability(row),
    viewerDistanceToResortM:
      row.viewer_distance_m === null ? null : Math.round(row.viewer_distance_m),
    meetingPointLat: row.meeting_lat,
    meetingPointLng: row.meeting_lng,
    participants: await listParticipants(db, eventId),
  };
}

export async function requireEvent(db: Db, eventId: string): Promise<EventDetail> {
  const event = await findEvent(db, eventId);
  if (!event) throw ApiError.notFound('That meet-up does not exist, or is not visible to you.');
  return event;
}

interface ParticipantRow {
  status: EventParticipant['status'];
  joined_at: Date;
  is_host: boolean;
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  discipline: EventCard['discipline'];
  skill_level: EventParticipant['profile']['skillLevel'];
  bio: string | null;
  home_country: string | null;
  created_at: Date;
  socials: SocialHandle[];
}

export async function listParticipants(db: Db, eventId: string): Promise<EventParticipant[]> {
  const { rows } = await db.query<ParticipantRow>(
    `select
        ep.status, ep.joined_at, (e.host_id = ep.profile_id) as is_host,
        p.id, p.handle, p.display_name, p.avatar_url, p.discipline,
        p.skill_level, p.bio, p.home_country, p.created_at,
        coalesce(
          (select json_agg(json_build_object('platform', s.platform, 'handle', s.handle)
                           order by s.platform)
             from public.profile_socials s
            where s.profile_id = p.id),
          '[]'::json
        ) as socials
       from public.event_participants ep
       join public.events   e on e.id = ep.event_id
       join public.profiles p on p.id = ep.profile_id
      where ep.event_id = $1 and ep.status = 'joined'
      order by is_host desc, ep.joined_at asc`,
    [eventId],
  );

  return rows.map((row) => {
    const profile = toPublicProfile(row);
    // The sub-select above runs under the caller's RLS: it returns handles only
    // for people the viewer is genuinely meeting, on the day. Everyone else
    // gets an empty array, and we drop the key entirely so the client cannot
    // mistake "[]" for "this person has no contacts".
    return {
      profile: row.socials.length > 0 ? { ...profile, socials: row.socials } : profile,
      status: row.status,
      joinedAt: row.joined_at.toISOString(),
      isHost: row.is_host,
    };
  });
}

export async function createEvent(
  db: Db,
  hostId: string,
  input: CreateEventInput,
): Promise<EventDetail> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.events
       (host_id, resort_id, title, description, discipline, skill_min, skill_max,
        starts_at, ends_at, capacity, visibility)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     returning id`,
    [
      hostId,
      input.resortId,
      input.title,
      input.description || null,
      input.discipline,
      input.skillMin,
      input.skillMax,
      input.startsAt,
      input.endsAt,
      input.capacity,
      input.visibility,
    ],
  );
  const id = rows[0]?.id;
  if (!id) throw new ApiError('internal');

  await db.query(
    `insert into public.event_locations (event_id, meeting_point, location)
     values ($1, $2, case when $3::double precision is null then null
                          else st_setsrid(st_makepoint($4, $3), 4326)::geography end)`,
    [id, input.meetingPoint, input.meetingPointLat ?? null, input.meetingPointLng ?? null],
  );

  return requireEvent(db, id);
}

export async function updateEvent(
  db: Db,
  eventId: string,
  input: UpdateEventInput,
): Promise<EventDetail> {
  const columns: Record<string, string> = {
    title: 'title',
    description: 'description',
    discipline: 'discipline',
    skillMin: 'skill_min',
    skillMax: 'skill_max',
    startsAt: 'starts_at',
    endsAt: 'ends_at',
    capacity: 'capacity',
    visibility: 'visibility',
  };

  // Check ownership up front so a caller who changes only the meeting point
  // still gets a clear 403 rather than a silent no-op.
  const { rows: owner } = await db.query<{ host_id: string }>(
    'select host_id from public.events where id = $1',
    [eventId],
  );
  if (!owner[0]) throw ApiError.notFound();

  const assignments: string[] = [];
  const values: unknown[] = [eventId];
  for (const [key, column] of Object.entries(columns)) {
    const value = (input as Record<string, unknown>)[key];
    if (value === undefined) continue;
    values.push(value === '' ? null : value);
    assignments.push(`${column} = $${values.length}`);
  }

  if (assignments.length > 0) {
    const { rowCount } = await db.query(
      `update public.events set ${assignments.join(', ')} where id = $1`,
      values,
    );
    if (rowCount === 0) throw ApiError.forbidden('Only the host can change this meet-up.');
  }

  const touchesMeetingPoint =
    input.meetingPoint !== undefined ||
    input.meetingPointLat !== undefined ||
    input.meetingPointLng !== undefined;

  if (touchesMeetingPoint) {
    // coalesce keeps the existing text when only the pin moved, and vice versa.
    const { rowCount } = await db.query(
      `update public.event_locations
          set meeting_point = coalesce($2, meeting_point),
              location = case
                when $3::double precision is null then location
                else st_setsrid(st_makepoint($4, $3), 4326)::geography
              end
        where event_id = $1`,
      [eventId, input.meetingPoint ?? null, input.meetingPointLat ?? null, input.meetingPointLng ?? null],
    );
    if (rowCount === 0) throw ApiError.forbidden('Only the host can change this meet-up.');
  }

  return requireEvent(db, eventId);
}

export async function cancelEvent(db: Db, eventId: string): Promise<EventDetail> {
  const { rowCount } = await db.query(
    `update public.events
        set status = 'cancelled', cancelled_at = now()
      where id = $1 and status = 'open'`,
    [eventId],
  );
  if (rowCount === 0) {
    const existing = await findEvent(db, eventId);
    if (!existing) throw ApiError.notFound();
    if (!existing.viewerIsHost) throw ApiError.forbidden('Only the host can cancel this meet-up.');
    return existing;
  }
  return requireEvent(db, eventId);
}

export async function deleteEvent(db: Db, eventId: string): Promise<void> {
  const { rowCount } = await db.query('delete from public.events where id = $1', [eventId]);
  if (rowCount === 0) {
    throw ApiError.forbidden('You can only delete a meet-up nobody else has joined yet.');
  }
}

/**
 * RSVP.
 *
 * The insert is the whole decision: the RLS policy checks reachability,
 * blocks and physical presence, and the AFTER trigger claims a seat with a
 * conditional UPDATE that serialises against every other joiner. A rejection
 * comes back as a Postgres error, which is why the reason has to be worked out
 * afterwards rather than checked beforehand -- checking first would be a race.
 */
export async function joinEvent(db: Db, eventId: string, userId: string): Promise<EventDetail> {
  // A savepoint, not a nested transaction: the failed INSERT would otherwise
  // abort the request transaction, and with it the SET LOCAL role and JWT
  // claims that make auth.uid() work -- so the follow-up diagnosis would run
  // as nobody and tell us nothing.
  await db.query('savepoint join_attempt');
  try {
    await db.query(
      `insert into public.event_participants (event_id, profile_id, status)
       values ($1, $2, 'joined')
       on conflict (event_id, profile_id) do update
          set status = 'joined', left_at = null
        where event_participants.status <> 'joined'`,
      [eventId, userId],
    );
    await db.query('release savepoint join_attempt');
  } catch (err) {
    await db.query('rollback to savepoint join_attempt');
    throw (await explainJoinFailure(db, eventId, err)) ?? err;
  }
  return requireEvent(db, eventId);
}

function formatDistance(metres: number): string {
  return metres < 1000
    ? `${Math.round(metres)} m`
    : `${Math.round(metres / 1000).toLocaleString('en')} km`;
}

/** Turns an opaque RLS/trigger rejection into something a person can act on. */
async function explainJoinFailure(
  db: Db,
  eventId: string,
  err: unknown,
): Promise<ApiError | null> {
  const code = (err as { code?: string }).code;
  if (code !== '42501') return null; // trigger errors already carry a reason

  const { rows } = await db.query<{
    exists: boolean;
    is_open: boolean;
    reachable: boolean;
    has_fix: boolean;
    near: boolean;
    distance_m: number | null;
    presence_required: boolean;
  }>(
    `select
        (e.id is not null) as exists,
        coalesce(e.status = 'open' and e.ends_at > now(), false) as is_open,
        app.viewer_is_reachable() as reachable,
        coalesce(mp.has_fix and mp.is_fresh and mp.is_accurate, false) as has_fix,
        coalesce(mp.has_fix and mp.is_fresh and mp.is_accurate and mp.within_join, false) as near,
        case when coalesce(mp.has_fix and mp.is_fresh, false) then mp.distance_m end as distance_m,
        app.join_requires_presence() as presence_required
       from (select $1::uuid as id) q
       left join public.events e on e.id = q.id
       left join lateral app.my_presence(e.resort_id) mp on true`,
    [eventId],
  );

  const state = rows[0];
  // A blocked host makes the event invisible, so it looks like it is not there
  // -- which is the right answer to give, rather than confirming it exists.
  if (!state || !state.exists) return ApiError.notFound();
  if (!state.is_open) return new ApiError('event_closed');
  if (!state.reachable) return new ApiError('contact_required');
  if (state.presence_required && !state.near) {
    if (!state.has_fix) return new ApiError('location_required');
    return new ApiError(
      'not_at_resort',
      state.distance_m === null
        ? undefined
        : `You are about ${formatDistance(state.distance_m)} from the resort. ` +
          'You have to be there to RSVP.',
    );
  }
  return ApiError.forbidden();
}

export async function leaveEvent(db: Db, eventId: string, userId: string): Promise<EventDetail> {
  const { rows } = await db.query<{ host_id: string }>(
    'select host_id from public.events where id = $1',
    [eventId],
  );
  const event = rows[0];
  if (!event) throw ApiError.notFound();
  if (event.host_id === userId) {
    throw ApiError.conflict('You are hosting this one — cancel it instead of leaving.');
  }

  await db.query(
    `update public.event_participants set status = 'left'
      where event_id = $1 and profile_id = $2 and status = 'joined'`,
    [eventId, userId],
  );
  return requireEvent(db, eventId);
}

export async function removeParticipant(
  db: Db,
  eventId: string,
  profileId: string,
): Promise<void> {
  const { rows } = await db.query<{ host_id: string }>(
    'select host_id from public.events where id = $1',
    [eventId],
  );
  const event = rows[0];
  if (!event) throw ApiError.notFound();
  if (event.host_id === profileId) {
    throw ApiError.conflict('The host cannot be removed from their own meet-up.');
  }

  const { rowCount } = await db.query(
    `update public.event_participants set status = 'removed'
      where event_id = $1 and profile_id = $2 and status = 'joined'`,
    [eventId, profileId],
  );
  if (rowCount === 0) throw ApiError.notFound('That person is not in this meet-up.');
}

export async function listMyEvents(
  db: Db,
  userId: string,
  role: 'hosting' | 'joined' | 'all',
  when: 'upcoming' | 'past',
): Promise<EventCard[]> {
  const timeClause = when === 'upcoming' ? 'e.ends_at > now()' : 'e.ends_at <= now()';
  const roleClause =
    role === 'hosting'
      ? 'e.host_id = $1'
      : role === 'joined'
        ? 'e.host_id <> $1'
        : 'true';

  const { rows } = await db.query<CardRow>(
    `${DETAIL_SELECT}
      join public.event_participants me
        on me.event_id = e.id and me.profile_id = $1 and me.status = 'joined'
     where ${roleClause} and ${timeClause}
     order by e.starts_at ${when === 'upcoming' ? 'asc' : 'desc'}
     limit 100`,
    [userId],
  );
  return rows.map(toCard);
}
