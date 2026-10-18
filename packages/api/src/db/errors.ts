import { ApiError } from '../http/errors.js';

interface PgError {
  code?: string;
  constraint?: string;
  message?: string;
  detail?: string;
}

const isPgError = (e: unknown): e is PgError =>
  typeof e === 'object' && e !== null && typeof (e as PgError).code === 'string';

/**
 * Turns a Postgres error into an ApiError.
 *
 * The database is the last line of defence, so a lot of business rules surface
 * here rather than as a nice check in a handler: a capacity race, an RLS
 * refusal, a duplicate handle. Mapping them centrally keeps handlers honest
 * about the fact that the *database* decided, not the API.
 *
 * Nothing from the driver's message reaches the client — those strings leak
 * table, column and constraint names.
 */
export function translatePgError(err: unknown): ApiError | null {
  if (!isPgError(err) || !err.code) return null;

  switch (err.code) {
    // Custom SQLSTATEs raised by our triggers (see supabase/migrations/0005).
    case 'SK409':
      if (/full/i.test(err.message ?? '')) return new ApiError('event_full');
      return new ApiError('event_closed', err.message);
    case 'SK412':
      return new ApiError('contact_required');
    case 'SK429':
      return new ApiError('rate_limited', 'You have too many open meet-ups already.');
    case 'SK403':
      // The host geofence. Same code as the RSVP fence -- the client knows
      // which flow it is in, and the copy differs there.
      return new ApiError(
        'not_at_resort',
        'You have to be in the area to post a meet-up at this resort.',
      );
    case 'SK422':
      return ApiError.badRequest(
        'That position is too far from your last one to be believable.',
      );
    case 'SK404':
      return new ApiError('not_found');
    case 'SK400':
      return ApiError.badRequest(err.message);

    case '23505': // unique_violation
      if (err.constraint?.includes('handle')) return new ApiError('handle_taken');
      if (err.constraint === 'reports_dedupe_idx') {
        return ApiError.conflict('You already reported this person today.');
      }
      return ApiError.conflict('That already exists.');

    case '23P01': // exclusion_violation
      if (err.constraint === 'resort_stays_no_overlap') {
        return ApiError.conflict('That overlaps a trip you already have.');
      }
      return ApiError.conflict('That conflicts with an existing entry.');

    case '23503': // foreign_key_violation
      return ApiError.badRequest('That refers to something that does not exist.');

    case '23514': // check_violation
      return ApiError.badRequest('Those values are not allowed.');

    case '23502': // not_null_violation
      return ApiError.badRequest('A required field was missing.');

    // RLS refused the row, or a column was not granted. Both mean "not yours".
    case '42501':
      return new ApiError('forbidden');

    case '57014': // query_canceled (statement_timeout)
      return new ApiError('internal', 'That took too long. Try again.');

    case '40001': // serialization_failure
    case '40P01': // deadlock_detected
      return ApiError.conflict('Someone else changed that at the same time. Try again.');

    case '53300': // too_many_connections
    case '08006': // connection_failure
    case '08003':
      return new ApiError('internal');

    default:
      return null;
  }
}
