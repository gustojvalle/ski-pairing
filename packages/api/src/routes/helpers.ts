import type { Db } from '../db/pool.js';
import { ApiError } from '../http/errors.js';

/**
 * Most write paths are meaningless without a profile, and the database would
 * otherwise reject them with a foreign-key error that says nothing useful.
 */
export async function ensureProfile(db: Db, userId: string): Promise<void> {
  const { rows } = await db.query('select 1 from public.profiles where id = $1', [
    userId,
  ]);
  if (rows.length === 0) throw new ApiError('profile_required');
}
