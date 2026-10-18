import type {
  CreateProfileInput,
  MyProfile,
  PublicProfile,
  SocialHandle,
  UpdateProfileInput,
} from '@ski/shared';
import type { Db } from '../db/pool.js';
import { ApiError } from '../http/errors.js';

// `deleted_at` is deliberately absent: clients have no SELECT privilege on it,
// so any query that mentions it -- even in a WHERE clause -- is refused.
// Soft-deleted profiles are filtered out by the RLS policy instead.
const PROFILE_COLUMNS = `
  id, handle, display_name, avatar_url, discipline, skill_level, bio, home_country, created_at
`;

interface ProfileRow {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  discipline: PublicProfile['discipline'];
  skill_level: PublicProfile['skillLevel'];
  bio: string | null;
  home_country: string | null;
  created_at: Date;
}

export const toPublicProfile = (row: ProfileRow): PublicProfile => ({
  id: row.id,
  handle: row.handle,
  displayName: row.display_name,
  avatarUrl: row.avatar_url,
  discipline: row.discipline,
  skillLevel: row.skill_level,
  bio: row.bio,
  homeCountry: row.home_country,
  createdAt: row.created_at.toISOString(),
});

export async function findMyProfile(db: Db, userId: string): Promise<MyProfile | null> {
  const { rows } = await db.query<ProfileRow>(
    `select ${PROFILE_COLUMNS} from public.profiles where id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return null;
  return { ...toPublicProfile(row), socials: await listSocials(db, userId) };
}

export async function findProfileByHandle(db: Db, handle: string): Promise<PublicProfile | null> {
  const { rows } = await db.query<ProfileRow>(
    `select ${PROFILE_COLUMNS} from public.profiles where handle = $1`,
    [handle],
  );
  const row = rows[0];
  if (!row) return null;

  // RLS on profile_socials returns rows only when the viewer shares an event
  // that has reached its reveal window. An empty list is the normal case.
  const socials = await listSocials(db, row.id);
  const profile = toPublicProfile(row);
  return socials.length > 0 ? { ...profile, socials } : profile;
}

export async function createProfile(
  db: Db,
  userId: string,
  input: CreateProfileInput,
): Promise<MyProfile> {
  const { rows } = await db.query<ProfileRow>(
    `insert into public.profiles
       (id, handle, display_name, avatar_url, discipline, skill_level, bio, home_country)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     returning ${PROFILE_COLUMNS}`,
    [
      userId,
      input.handle,
      input.displayName,
      input.avatarUrl ?? null,
      input.discipline,
      input.skillLevel,
      input.bio || null,
      input.homeCountry ?? null,
    ],
  );
  const row = rows[0];
  if (!row) throw new ApiError('internal');
  return { ...toPublicProfile(row), socials: [] };
}

export async function updateProfile(
  db: Db,
  userId: string,
  input: UpdateProfileInput,
): Promise<MyProfile> {
  // Built from a fixed allow-list of columns; values always go through
  // placeholders. No caller-supplied string ever reaches the SQL text.
  const columns: Record<keyof UpdateProfileInput, string> = {
    handle: 'handle',
    displayName: 'display_name',
    avatarUrl: 'avatar_url',
    discipline: 'discipline',
    skillLevel: 'skill_level',
    bio: 'bio',
    homeCountry: 'home_country',
  };

  const assignments: string[] = [];
  const values: unknown[] = [userId];
  for (const [key, column] of Object.entries(columns) as [keyof UpdateProfileInput, string][]) {
    const value = input[key];
    if (value === undefined) continue;
    values.push(value === '' ? null : value);
    assignments.push(`${column} = $${values.length}`);
  }

  if (assignments.length === 0) {
    const current = await findMyProfile(db, userId);
    if (!current) throw new ApiError('profile_required');
    return current;
  }

  const { rows } = await db.query<ProfileRow>(
    `update public.profiles set ${assignments.join(', ')}
      where id = $1
      returning ${PROFILE_COLUMNS}`,
    values,
  );
  const row = rows[0];
  if (!row) throw new ApiError('profile_required');
  return { ...toPublicProfile(row), socials: await listSocials(db, userId) };
}

export async function softDeleteProfile(db: Db, userId: string): Promise<void> {
  // Contact handles go immediately; the profile row stays so past events keep
  // a name against them.
  await db.query('delete from public.profile_socials where profile_id = $1', [userId]);
  await db.query('update public.profiles set deleted_at = now() where id = $1', [userId]);
}

export async function listSocials(db: Db, profileId: string): Promise<SocialHandle[]> {
  const { rows } = await db.query<{ platform: SocialHandle['platform']; handle: string }>(
    `select platform, handle from public.profile_socials
      where profile_id = $1 order by platform`,
    [profileId],
  );
  return rows.map((r) => ({ platform: r.platform, handle: r.handle }));
}

export async function replaceSocials(
  db: Db,
  userId: string,
  socials: SocialHandle[],
): Promise<SocialHandle[]> {
  const platforms = socials.map((s) => s.platform);
  // Whole-set replace, inside the request transaction, so a caller never sees
  // a moment where their contacts are half-written.
  await db.query(
    `delete from public.profile_socials
      where profile_id = $1 and platform <> all($2::public.social_platform[])`,
    [userId, platforms],
  );
  await db.query(
    `insert into public.profile_socials (profile_id, platform, handle)
     select $1, x.platform, x.handle
       from unnest($2::public.social_platform[], $3::text[]) as x(platform, handle)
     on conflict (profile_id, platform) do update set handle = excluded.handle`,
    [userId, platforms, socials.map((s) => s.handle)],
  );
  return listSocials(db, userId);
}

export async function listBlocked(db: Db): Promise<PublicProfile[]> {
  const { rows } = await db.query<ProfileRow>(
    `select ${PROFILE_COLUMNS.split(',').map((c) => `p.${c.trim()}`).join(', ')}
       from public.blocks b
       join public.profiles p on p.id = b.blocked_id
      where b.blocker_id = auth.uid()
      order by b.created_at desc`,
  );
  return rows.map(toPublicProfile);
}
