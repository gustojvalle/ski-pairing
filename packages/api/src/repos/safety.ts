import type { CreateReportInput } from '@ski/shared';
import type { Db } from '../db/pool.js';
import { ApiError } from '../http/errors.js';

export async function blockProfile(db: Db, userId: string, profileId: string): Promise<void> {
  if (userId === profileId) throw ApiError.badRequest('You cannot block yourself.');
  await db.query(
    `insert into public.blocks (blocker_id, blocked_id) values ($1, $2)
     on conflict do nothing`,
    [userId, profileId],
  );
}

export async function unblockProfile(db: Db, userId: string, profileId: string): Promise<void> {
  await db.query('delete from public.blocks where blocker_id = $1 and blocked_id = $2', [
    userId,
    profileId,
  ]);
}

export async function createReport(
  db: Db,
  userId: string,
  input: CreateReportInput,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.reports (reporter_id, subject_profile_id, event_id, reason, details)
     values ($1, $2, $3, $4, $5) returning id`,
    [userId, input.subjectProfileId, input.eventId ?? null, input.reason, input.details || null],
  );
  const id = rows[0]?.id;
  if (!id) throw new ApiError('internal');
  return id;
}

/**
 * Fixed-window counter shared by every API instance, so limits survive
 * horizontal scaling. Cheap: one upsert on a primary key.
 *
 * The caller passes only the action -- the bucket is keyed by auth.uid()
 * inside the function, so nobody can spend somebody else's quota by guessing
 * a key.
 */
export type RateLimitedAction =
  | 'loc'
  | 'loc:forget'
  | 'event:create'
  | 'event:join'
  | 'report';

/**
 * Records one hit and says whether the caller is still under the limit.
 * Run it in its own transaction (see enforceRateLimit in routes/helpers.ts):
 * inside the request's transaction, a refused action would roll the hit back
 * and failed attempts would be free.
 */
export async function consumeRateLimit(
  db: Db,
  action: RateLimitedAction,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const { rows } = await db.query<{ allowed: boolean }>(
    `select app.consume_rate_limit($1, $2, make_interval(secs => $3)) as allowed`,
    [action, limit, windowSeconds],
  );
  return rows[0]?.allowed === true;
}
