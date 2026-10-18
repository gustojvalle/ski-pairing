# API contract

Base URL: `http://localhost:4000` in development. Every route below is under `/v1`.

- All request and response bodies are JSON, camelCase.
- Timestamps are ISO-8601 with offset (`2026-02-14T09:00:00Z`). Dates are `YYYY-MM-DD`.
- Authentication: `Authorization: Bearer <supabase access token>`.
- Request/response shapes are defined once, in `@ski/shared`. Import the zod
  schemas and TypeScript types from there rather than re-declaring them.

## Errors

Non-2xx responses always look like:

```json
{ "error": { "code": "not_at_resort", "message": "…", "details": { "field": ["…"] }, "requestId": "…" } }
```

`code` is one of `ApiErrorCode` in `@ski/shared`. Branch on `code`, show
`message`.

## Auth

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/v1/auth/dev-token` | Development only. Body `{ email }`. Returns `{ accessToken, userId }`. Disabled when `NODE_ENV=production`. |

## Me

| Method | Path | Body / Query | Response |
| --- | --- | --- | --- |
| `GET` | `/v1/me` | – | `{ profile: MyProfile \| null }` — `null` before onboarding |
| `POST` | `/v1/me` | `createProfileSchema` | `{ profile: MyProfile }` |
| `PATCH` | `/v1/me` | `updateProfileSchema` | `{ profile: MyProfile }` |
| `DELETE` | `/v1/me` | – | `204` — soft delete |
| `GET` | `/v1/me/socials` | – | `{ socials: SocialHandle[] }` |
| `PUT` | `/v1/me/socials` | `socialsPayloadSchema` | `{ socials: SocialHandle[] }` — replaces the whole set |
| `GET` | `/v1/me/stays` | – | `{ stays: ResortStay[] }` |
| `POST` | `/v1/me/stays` | `createStaySchema` | `{ stay: ResortStay }` |
| `PATCH` | `/v1/me/stays/:id` | `updateStaySchema` | `{ stay: ResortStay }` |
| `DELETE` | `/v1/me/stays/:id` | – | `204` |
| `PUT` | `/v1/me/location` | `locationPingSchema` | `{ ok: true }` |
| `DELETE` | `/v1/me/location` | – | `204` — forget my position |
| `GET` | `/v1/me/events` | `?role=hosting\|joined&when=upcoming\|past` | `{ events: EventCard[] }` |

## Resorts

| Method | Path | Query | Response |
| --- | --- | --- | --- |
| `GET` | `/v1/resorts` | `resortSearchSchema` (`query` or `lat`+`lng`) | `{ resorts: Resort[] }` |
| `GET` | `/v1/resorts/:idOrSlug` | – | `{ resort: Resort }` |
| `GET` | `/v1/resorts/:idOrSlug/presence` | – | `{ presence: ResortPresence }` — whether *you* are close enough to host or RSVP here. Never about anyone else. |

## Events

| Method | Path | Body / Query | Response |
| --- | --- | --- | --- |
| `GET` | `/v1/events` | `eventSearchSchema` | `{ events: EventCard[] }` — the map feed |
| `POST` | `/v1/events` | `createEventSchema` | `201 { event: EventDetail }` |
| `GET` | `/v1/events/:id` | – | `{ event: EventDetail }` |
| `PATCH` | `/v1/events/:id` | `updateEventSchema` | `{ event: EventDetail }` — host only |
| `POST` | `/v1/events/:id/cancel` | – | `{ event: EventDetail }` — host only |
| `DELETE` | `/v1/events/:id` | – | `204` — host only, and only while nobody else has joined |
| `POST` | `/v1/events/:id/join` | `joinEventSchema` | `{ event: EventDetail }` |
| `POST` | `/v1/events/:id/leave` | – | `{ event: EventDetail }` |
| `DELETE` | `/v1/events/:id/participants/:profileId` | – | `204` — host removes someone |

### Join failures worth handling in the UI

| HTTP | `code` | Meaning |
| --- | --- | --- |
| 409 | `event_full` | Someone took the last spot first |
| 409 | `event_closed` | Cancelled, or already finished |
| 403 | `not_at_resort` | A position is on file and it is too far from the resort. `EventDetail.viewerDistanceToResortM` says how far |
| 412 | `location_required` | No usable position on file — never shared, or stale. Ask for the permission, do not tell them they are too far |
| 412 | `contact_required` | Viewer has published no contact handles |
| 412 | `profile_required` | Viewer has not completed onboarding |

## Profiles

| Method | Path | Response |
| --- | --- | --- |
| `GET` | `/v1/profiles/:handle` | `{ profile: PublicProfile }` — `socials` present only when the viewer shares a revealed event |

## Safety

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| `GET` | `/v1/blocks` | – | `{ blocked: PublicProfile[] }` |
| `POST` | `/v1/blocks` | `blockInputSchema` | `204` |
| `DELETE` | `/v1/blocks/:profileId` | – | `204` |
| `POST` | `/v1/reports` | `createReportSchema` | `201 { id }` |

`POST /v1/events` returns the same `not_at_resort` code when the host is
outside the resort's (wider) region radius. Check
`GET /v1/resorts/:idOrSlug/presence` when a resort is picked, so the fence is
explained before the form is filled in rather than after.

## Two rules the UI must respect

1. **Personal details are not in the payload until they are earned.**
   `EventCard.meetingPoint`, `EventDetail.meetingPointLat/Lng` and
   `PublicProfile.socials` are `null`/absent unless the viewer has joined the
   event *and* the reveal window is open (from local midnight on the day of the
   event until a day after it ends). Render the absence, do not fabricate a
   placeholder that implies the data exists.

2. **The map pin is deliberately approximate.** `EventCard.pin` is a stable,
   blurred point near the resort — never the meeting point. Only
   `EventDetail.meetingPointLat/Lng`, when non-null, is exact.
