import { z } from 'zod';
import { latitudeSchema, longitudeSchema } from './primitives.js';

export const resortSearchSchema = z
  .object({
    query: z.string().trim().min(1).max(80).optional(),
    lat: z.coerce.number().pipe(latitudeSchema).optional(),
    lng: z.coerce.number().pipe(longitudeSchema).optional(),
    radiusM: z.coerce.number().int().min(1000).max(1_000_000).default(150_000),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .refine(
    (v) => v.query !== undefined || (v.lat !== undefined && v.lng !== undefined),
    'Provide either a search term or a lat/lng.',
  );
export type ResortSearchInput = z.infer<typeof resortSearchSchema>;

export interface Resort {
  id: string;
  slug: string;
  name: string;
  countryCode: string;
  region: string | null;
  timezone: string;
  lat: number;
  lng: number;
  /** How close you must be for the app to treat you as at this resort. */
  joinRadiusM: number;
  distanceM?: number;
  openEventCount?: number;
}

/**
 * The viewer's own standing relative to one resort. Answered only about the
 * caller -- there is deliberately no way to ask where somebody else is.
 */
export interface ResortPresence {
  resortId: string;
  /** A position has been shared at all. */
  hasFix: boolean;
  /** That position is recent enough to count. */
  isFresh: boolean;
  /** Metres from the resort, or null when there is no usable fix. */
  distanceM: number | null;
  /** Close enough to RSVP. */
  canJoinHere: boolean;
  /** Close enough to host, which is the wider fence. */
  canHostHere: boolean;
  joinRadiusM: number;
  regionRadiusM: number;
}
