import type { ApiErrorCode } from '@ski/shared';
import { HUMAN_ERROR } from '@ski/shared';

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  event_full: 409,
  event_closed: 409,
  not_at_resort: 403,
  // 412 like the other "do this first" refusals: nothing is wrong with the
  // request, the caller just has to share a position before it can succeed.
  location_required: 412,
  contact_required: 412,
  profile_required: 412,
  handle_taken: 409,
  rate_limited: 429,
  payload_too_large: 413,
  internal: 500,
};

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details: Record<string, string[]> | undefined;

  constructor(code: ApiErrorCode, message?: string, details?: Record<string, string[]>) {
    super(message ?? HUMAN_ERROR[code]);
    this.name = 'ApiError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.details = details;
  }

  static badRequest(message?: string, details?: Record<string, string[]>) {
    return new ApiError('bad_request', message, details);
  }
  static unauthorized(message?: string) {
    return new ApiError('unauthorized', message);
  }
  static forbidden(message?: string) {
    return new ApiError('forbidden', message);
  }
  static notFound(message?: string) {
    return new ApiError('not_found', message);
  }
  static conflict(message?: string) {
    return new ApiError('conflict', message);
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;
