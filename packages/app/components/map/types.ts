import type { EventCard, Resort } from '@ski/shared';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface MapRegion extends LatLng {
  /** Roughly half the visible diagonal, in metres. Feeds eventSearchSchema. */
  radiusM: number;
}

/**
 * One interface, two implementations: `EventsMap.web.tsx` (leaflet) and
 * `EventsMap.native.tsx` (react-native-maps). Nothing outside this file knows
 * which one it is talking to.
 */
export interface EventsMapProps {
  center: LatLng;
  radiusM: number;
  events: EventCard[];
  resorts: Resort[];
  onSelectEvent: (event: EventCard) => void;
  onSelectResort?: (resort: Resort) => void;
  /** Fired after the user finishes panning or zooming. */
  onRegionChange?: (region: MapRegion) => void;
  /** Light/dark, so the tiles and pins match the app. */
  scheme?: 'light' | 'dark';
}

const EARTH_RADIUS_M = 6_378_137;

/** Metres between two points. Good enough for "how far did we pan?". */
export function distanceM(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A zoom level that fits a circle of `radiusM` in a viewport `pixels` wide. */
export function zoomForRadius(lat: number, radiusM: number, pixels = 640): number {
  const metresPerPixel = (radiusM * 2.4) / pixels;
  const equatorial = (156_543.03392 * Math.cos((lat * Math.PI) / 180)) / metresPerPixel;
  const zoom = Math.log2(Math.max(equatorial, 1));
  return Math.min(16, Math.max(3, Math.round(zoom)));
}

/** Degrees of latitude/longitude that span `radiusM` around a point. */
export function deltaForRadius(lat: number, radiusM: number): { latitudeDelta: number; longitudeDelta: number } {
  const latitudeDelta = (radiusM * 2.4) / 111_320;
  const cos = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  return { latitudeDelta, longitudeDelta: latitudeDelta / cos };
}
