/**
 * Every non-2xx response has the shape { error: { code, message, details? } }.
 * `code` is stable and safe to branch on; `message` is for humans and may change.
 */
export const API_ERROR_CODES = [
  'bad_request',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'event_full',
  'event_closed',
  'not_at_resort',
  'location_required',
  'contact_required',
  'profile_required',
  'handle_taken',
  'rate_limited',
  'payload_too_large',
  'internal',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    /** Field-level validation problems, keyed by dotted path. */
    details?: Record<string, string[]>;
    requestId?: string;
  };
}

export const HUMAN_ERROR: Record<ApiErrorCode, string> = {
  bad_request: 'Something in that request was not valid.',
  unauthorized: 'Sign in to continue.',
  forbidden: 'You do not have access to that.',
  not_found: 'Not found.',
  conflict: 'That conflicts with something that already exists.',
  event_full: 'This meet-up is already full.',
  event_closed: 'This meet-up is no longer open to join.',
  not_at_resort: 'You need to be at the resort to join this one.',
  location_required:
    'Share your location so we can check you are at the resort.',
  contact_required: 'Add at least one way for people to reach you first.',
  profile_required: 'Finish setting up your profile first.',
  handle_taken: 'That username is taken.',
  rate_limited: 'Slow down a moment and try again.',
  payload_too_large: 'That request was too large.',
  internal: 'Something went wrong on our side.',
};
