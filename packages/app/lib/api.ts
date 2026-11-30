import {
  API_ERROR_CODES,
  HUMAN_ERROR,
  type ApiErrorBody,
  type ApiErrorCode,
  type BlockInput,
  type CreateEventInput,
  type CreateProfileInput,
  type CreateReportInput,
  type CreateStayInput,
  type Discipline,
  type EventCard,
  type EventDetail,
  type EventSearchInput,
  type JoinEventInput,
  type LocationPingInput,
  type MyProfile,
  type PublicProfile,
  type Resort,
  type ResortPresence,
  type ResortStay,
  type SocialHandle,
  type SocialsInput,
  type UpdateProfileInput,
  type Visibility,
} from '@ski/shared';

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000';

const isApiErrorCode = (value: unknown): value is ApiErrorCode =>
  typeof value === 'string' && (API_ERROR_CODES as readonly string[]).includes(value);

/**
 * Every non-2xx response becomes one of these. `code` is stable and safe to
 * branch on; `message` comes from the server, `humanMessage` falls back to the
 * shared copy when the server gives us nothing useful.
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details: Record<string, string[]> | undefined;
  readonly requestId: string | undefined;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, string[]>,
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  /** Copy to actually put on screen. */
  get humanMessage(): string {
    return this.message.trim().length > 0 ? this.message : HUMAN_ERROR[this.code];
  }

  /** First validation problem for a field, if the server sent one. */
  fieldError(field: string): string | undefined {
    return this.details?.[field]?.[0];
  }
}

/** Turns anything thrown by a query/mutation into something we can render. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.humanMessage;
  if (error instanceof Error && error.message) {
    // fetch() failures are opaque on purpose; say something actionable instead.
    if (/Network request failed|Failed to fetch|NetworkError/i.test(error.message)) {
      return `Cannot reach the server at ${API_URL}.`;
    }
    return error.message;
  }
  return HUMAN_ERROR.internal;
}

export function errorCode(error: unknown): ApiErrorCode | null {
  return error instanceof ApiError ? error.code : null;
}

// --- token -----------------------------------------------------------------

let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** Called when the server tells us the token is no good. Set by AuthProvider. */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

/**
 * Gets a fresh access token, or null if the session cannot be renewed. Set by
 * AuthProvider when Supabase is in use. A token can expire between the
 * client's refresh timer and the request landing (sleep, clock skew), so a
 * 401 earns exactly one refresh and retry before we give up on the session.
 */
let refresher: (() => Promise<string | null>) | null = null;
let inflightRefresh: Promise<string | null> | null = null;
export function setTokenRefresher(fn: (() => Promise<string | null>) | null): void {
  refresher = fn;
}

function refreshOnce(): Promise<string | null> {
  if (!refresher) return Promise.resolve(null);
  // Many queries 401 at once after a wake-up; they should share one refresh.
  inflightRefresh ??= refresher()
    .catch(() => null)
    .finally(() => {
      inflightRefresh = null;
    });
  return inflightRefresh;
}

// --- transport -------------------------------------------------------------

type QueryValue = string | number | boolean | undefined | null;

function queryString(params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Send no Authorization header (only the dev-token route needs this). */
  anonymous?: boolean;
  signal?: AbortSignal;
}

async function send(path: string, options: RequestOptions, token: string | null): Promise<Response> {
  const { method = 'GET', body, anonymous = false, signal } = options;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (!anonymous && token) headers.Authorization = `Bearer ${token}`;

  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  if (signal) init.signal = signal;

  return fetch(`${API_URL}${path}`, init);
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const sentWith = options.anonymous ? null : accessToken;
  let response = await send(path, options, sentWith);

  // The server rejects a bad token before running anything, so resending
  // (even a POST) after a refresh cannot apply it twice.
  if (response.status === 401 && sentWith) {
    const fresh = accessToken !== sentWith ? accessToken : await refreshOnce();
    if (fresh && fresh !== sentWith) response = await send(path, options, fresh);
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const envelope = parsed as Partial<ApiErrorBody> | null;
    const error = envelope?.error;
    const code = isApiErrorCode(error?.code) ? error.code : fallbackCode(response.status);
    if (code === 'unauthorized') onUnauthorized?.();
    throw new ApiError(
      response.status,
      code,
      typeof error?.message === 'string' ? error.message : '',
      error?.details,
      error?.requestId,
    );
  }

  return parsed as T;
}

function fallbackCode(status: number): ApiErrorCode {
  if (status === 400) return 'bad_request';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 413) return 'payload_too_large';
  if (status === 429) return 'rate_limited';
  return 'internal';
}

// --- endpoints -------------------------------------------------------------

export interface DevTokenResponse {
  accessToken: string;
  userId: string;
}

export interface EventSearchParams {
  lat: number;
  lng: number;
  radiusM?: number;
  from?: string;
  to?: string;
  discipline?: Discipline;
  limit?: number;
}

export interface ResortSearchParams {
  query?: string;
  lat?: number;
  lng?: number;
  radiusM?: number;
  limit?: number;
}

export const api = {
  devToken: (email: string) =>
    request<DevTokenResponse>('/v1/auth/dev-token', {
      method: 'POST',
      body: { email },
      anonymous: true,
    }),

  // me
  me: () => request<{ profile: MyProfile | null }>('/v1/me'),
  createProfile: (input: CreateProfileInput) =>
    request<{ profile: MyProfile }>('/v1/me', { method: 'POST', body: input }),
  updateProfile: (input: UpdateProfileInput) =>
    request<{ profile: MyProfile }>('/v1/me', { method: 'PATCH', body: input }),
  socials: () => request<{ socials: SocialHandle[] }>('/v1/me/socials'),
  putSocials: (input: SocialsInput) =>
    request<{ socials: SocialHandle[] }>('/v1/me/socials', { method: 'PUT', body: input }),
  stays: () => request<{ stays: ResortStay[] }>('/v1/me/stays'),
  createStay: (input: CreateStayInput) =>
    request<{ stay: ResortStay }>('/v1/me/stays', { method: 'POST', body: input }),
  updateStay: (id: string, input: { visibility: Visibility }) =>
    request<{ stay: ResortStay }>(`/v1/me/stays/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: input,
    }),
  deleteStay: (id: string) =>
    request<void>(`/v1/me/stays/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  putLocation: (ping: LocationPingInput) =>
    request<{ ok: true }>('/v1/me/location', { method: 'PUT', body: ping }),
  forgetLocation: () => request<void>('/v1/me/location', { method: 'DELETE' }),
  myEvents: (params: { role?: 'hosting' | 'joined'; when?: 'upcoming' | 'past' } = {}) =>
    request<{ events: EventCard[] }>(`/v1/me/events${queryString({ ...params })}`),

  // resorts
  resorts: (params: ResortSearchParams) =>
    request<{ resorts: Resort[] }>(`/v1/resorts${queryString({ ...params })}`),
  resort: (idOrSlug: string) =>
    request<{ resort: Resort }>(`/v1/resorts/${encodeURIComponent(idOrSlug)}`),
  /**
   * Where I stand relative to this resort. Only ever about me -- the API has
   * no shape that answers this about anybody else.
   */
  resortPresence: (idOrSlug: string) =>
    request<{ presence: ResortPresence }>(
      `/v1/resorts/${encodeURIComponent(idOrSlug)}/presence`,
    ),

  // events
  events: (params: EventSearchParams) =>
    request<{ events: EventCard[] }>(`/v1/events${queryString({ ...params })}`),
  event: (id: string) => request<{ event: EventDetail }>(`/v1/events/${encodeURIComponent(id)}`),
  createEvent: (input: CreateEventInput) =>
    request<{ event: EventDetail }>('/v1/events', { method: 'POST', body: input }),
  updateEvent: (id: string, input: Partial<Omit<CreateEventInput, 'resortId'>>) =>
    request<{ event: EventDetail }>(`/v1/events/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: input,
    }),
  cancelEvent: (id: string) =>
    request<{ event: EventDetail }>(`/v1/events/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    }),
  deleteEvent: (id: string) =>
    request<void>(`/v1/events/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  joinEvent: (id: string, input: JoinEventInput = {}) =>
    request<{ event: EventDetail }>(`/v1/events/${encodeURIComponent(id)}/join`, {
      method: 'POST',
      body: input,
    }),
  leaveEvent: (id: string) =>
    request<{ event: EventDetail }>(`/v1/events/${encodeURIComponent(id)}/leave`, {
      method: 'POST',
    }),
  removeParticipant: (eventId: string, profileId: string) =>
    request<void>(
      `/v1/events/${encodeURIComponent(eventId)}/participants/${encodeURIComponent(profileId)}`,
      { method: 'DELETE' },
    ),

  // profiles
  profile: (handle: string) =>
    request<{ profile: PublicProfile }>(`/v1/profiles/${encodeURIComponent(handle)}`),

  // safety
  blocks: () => request<{ blocked: PublicProfile[] }>('/v1/blocks'),
  block: (input: BlockInput) => request<void>('/v1/blocks', { method: 'POST', body: input }),
  unblock: (profileId: string) =>
    request<void>(`/v1/blocks/${encodeURIComponent(profileId)}`, { method: 'DELETE' }),
  report: (input: CreateReportInput) =>
    request<{ id: string }>('/v1/reports', { method: 'POST', body: input }),
};
