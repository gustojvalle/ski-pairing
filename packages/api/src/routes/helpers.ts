import type { FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import type { Db } from '../db/pool.js';
import { ApiError } from '../http/errors.js';
import { consumeRateLimit } from '../repos/safety.js';
import type { RateLimitedAction } from '../repos/safety.js';

/**
 * Spends one unit of the caller's quota for `action`, committed on its own
 * before the real work starts. Every attempt counts -- including the ones the
 * database then refuses (geofence, implausible movement, a full event), which
 * are exactly the ones someone probing the rules generates.
 */
export async function enforceRateLimit(
  request: FastifyRequest,
  action: RateLimitedAction,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const allowed = await request.withUser((db) =>
    consumeRateLimit(db, action, limit, windowSeconds),
  );
  if (!allowed) throw new ApiError('rate_limited');
}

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

/**
 * Avatars are fetched by every device that renders the profile, so a URL on
 * someone else's server is a tracking pixel: it hands that server the IP and
 * timing of everyone who looks. Only our own storage is accepted. The URL is
 * parsed first so `..` segments cannot climb out of the allowed prefix.
 */
export function assertAvatarAllowed(config: Config, avatarUrl: string | undefined): void {
  if (avatarUrl === undefined || avatarUrl === '') return;
  let normalised: string;
  try {
    normalised = new URL(avatarUrl).href;
  } catch {
    normalised = '';
  }
  if (!config.AVATAR_URL_PREFIXES.some((prefix) => normalised.startsWith(prefix))) {
    throw ApiError.badRequest('Some fields need fixing.', {
      avatarUrl: ['Upload a picture instead of linking one from another site.'],
    });
  }
}
