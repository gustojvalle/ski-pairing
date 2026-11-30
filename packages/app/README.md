# @ski/app

The ski-pairing frontend. Expo (SDK 57) + expo-router, TypeScript strict,
written for **web first** via react-native-web but with no DOM API outside a
`.web.tsx` file, so `npx expo run:ios` remains possible.

## Running it

```bash
npm install                 # from the repo root
npm run dev -w @ski/app     # expo start --web
```

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run dev -w @ski/app` | `expo start --web` |
| `npm run start -w @ski/app` | `expo start` (pick a platform) |
| `npm run typecheck -w @ski/app` | `tsc --noEmit` |
| `npm run build:web -w @ski/app` | `expo export --platform web` → `dist/` |

The API needs to be running separately (`npm run dev:api` from the root, with
the database up). Make sure the API's `CORS_ORIGINS` includes the origin Expo
serves on — `http://localhost:8081` by default.

## Environment

Copy `.env.example` to `.env` in this directory. Only `EXPO_PUBLIC_*` variables
reach the client; Expo inlines them **at bundle time**, so change one and
restart the bundler (`--clear` if it sticks).

| Variable | Default | Purpose |
| --- | --- | --- |
| `EXPO_PUBLIC_API_URL` | `http://localhost:4000` | Base URL of `@ski/api`. |
| `EXPO_PUBLIC_DEV_AUTH` | – | `true` turns on the development sign-in that calls `POST /v1/auth/dev-token`. No Supabase project needed. |
| `EXPO_PUBLIC_SUPABASE_URL` | – | Supabase project URL. |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | – | Supabase anon key. |

### Auth

Two paths, both ending in an `Authorization: Bearer <token>` header on every
API call:

- **Supabase** (`@supabase/supabase-js`, PKCE flow). Used when
  `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` are set.
  Email + password, Google and Apple, and password reset. Every redirect
  (OAuth, the sign-up confirmation email, the reset email) comes back with a
  one-time `?code=` that is only redeemable on the device that started the
  flow: `app/(auth)/callback.tsx` redeems it for sign-in, and
  `app/reset-password.tsx` redeems it for a recovery session and then sets
  the new password. On web OAuth is a full-page redirect; on native it runs
  in an `expo-web-browser` auth session. Token refreshes are followed through
  `onAuthStateChange`, and on native the refresh timer is paused in the
  background through `AppState`.
- **Development token.** With `EXPO_PUBLIC_DEV_AUTH=true` the sign-in screen
  offers a button that posts an email to `/v1/auth/dev-token` and stores the
  returned `accessToken`. The API disables that route when
  `NODE_ENV=production`.

Tokens are stored through `lib/storage.ts`, which Metro resolves per platform:
`storage.web.ts` uses `localStorage` (guarded — private-mode Safari throws) and
`storage.native.ts` uses `expo-secure-store`, splitting values into chunks
because a Supabase session is larger than SecureStore's 2048-byte limit. `storage.ts` itself is the shared
interface plus an in-memory fallback, and is what TypeScript checks against.

A `401` from the API triggers one shared token refresh and one retry; if that
also fails, the session is cleared.

## The map: one interface, two implementations

`components/map/types.ts` defines `EventsMapProps`
(`center`, `radiusM`, `events`, `resorts`, `onSelectEvent`, `onSelectResort`,
`onRegionChange`, `scheme`). Nothing outside the map folder knows which
implementation it is talking to — screens just
`import EventsMap from '../../components/map/EventsMap'`.

| File | Platform | Library |
| --- | --- | --- |
| `EventsMap.web.tsx` | web | `react-leaflet` 5 + `leaflet` 1.9 (`leaflet/dist/leaflet.css` is imported) |
| `EventsMap.native.tsx` | iOS / Android | `react-native-maps` |
| `EventsMap.tsx` | anything else | plain `View` fallback — and the file TypeScript type-checks callers against, since `tsc` does not understand platform extensions |

Notes on the web build:

- Tiles are **standard OpenStreetMap** (no API key). `map.web.css` applies a
  grayscale filter in light mode and a grayscale + invert filter in dark mode,
  which keeps the map inside the app's near-monochrome palette without a second
  tile provider. Markers live in a different Leaflet pane and are unaffected.
- Pins are `L.divIcon` elements built from theme colours, not image markers.
  That avoids Leaflet's default marker PNGs, which Metro cannot resolve from
  inside `leaflet.css` (it warns `Importing local resources in CSS is not
  supported yet` for those rules — harmless, nothing references them).
- The map keeps two separate notions of position: an **anchor**
  (`center`/`radiusM`, moved only when you pick a resort or share your
  location) and a **viewport** (updated from `onRegionChange`, debounced 400 ms,
  and used for the query). Feeding the viewport back into the anchor would make
  the map chase itself.

## Behaviour worth knowing

- **Location.** `expo-location` permission is asked for with the reason on
  screen first. `PUT /v1/me/location` runs before every join attempt and on a
  2-minute interval while the map is open. Declining is fine: everything works
  except joining, which returns `403 not_at_resort` and renders as a plain
  sentence with a "Share my location" retry.
- **Joining is never optimistic.** Two people can race for the last spot, so
  the join mutation waits for the server and re-renders from its `EventDetail`.
  Leaving *is* optimistic and rolls back on error.
- Join failures are branched by `code`: `event_full`, `event_closed`,
  `not_at_resort`, `contact_required`, `profile_required` — each with its own
  copy and, where it makes sense, an action (retry, add contacts, finish
  profile).
- **Nothing is fabricated.** `EventCard.meetingPoint` and
  `PublicProfile.socials` are absent until earned; the UI says when they unlock
  instead of showing a placeholder.
- Onboarding is enforced in `app/_layout.tsx`: no profile → `/(onboarding)/profile`,
  no contact handles → `/(onboarding)/contacts`.

## Layout

```
app/                      expo-router routes
  _layout.tsx             providers + the signed-out / onboarding / app gate
  (auth)/sign-in.tsx
  (onboarding)/profile.tsx, contacts.tsx
  (tabs)/map.tsx, events.tsx, profile.tsx
  events/[id].tsx, events/new.tsx
  profile/[handle].tsx
  settings/profile.tsx, settings/contacts.tsx     edit what onboarding collected
  trips/new.tsx, trips/[id].tsx
components/               ui/ primitives, map/, forms/
lib/                      api client, react-query hooks, auth, location, storage, formatting
theme/index.ts            colors, spacing, radii, type — the only place colours exist
```

Types and zod schemas come from `@ski/shared`; no request or response shape is
re-declared here.

## Design

Near-monochrome neutral ramp with one accent, used only for the primary action
and the "you're going" state. One type scale, hairline separators instead of
cards with shadows, no gradients, no emoji standing in for icons (the tab bar
is text). Light and dark both come from `useColorScheme()`. Touch targets are
at least 44 px. Every list has real loading, empty and error states.

## Versions, and one compromise

Pinned to what Expo SDK 57 ships: React 19.2.3, React Native 0.86.3,
react-native-web 0.21. `react-leaflet` 5.0.0 works under Metro as-is, so the
imperative-Leaflet fallback was not needed.

`typescript` is not listed here — the app type-checks with the root
workspace's TypeScript (5.9) rather than pulling in the TS 6 preview the Expo
template suggests.

A trip can only have its visibility changed after creation (that is all
`updateStaySchema` allows), so `trips/[id].tsx` offers the public/private
toggle and delete, and the same toggle is inline on the profile tab.
