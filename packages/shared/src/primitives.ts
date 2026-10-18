import { z } from 'zod';

export const uuidSchema = z.string().uuid();

export const isoDateTimeSchema = z
  .string()
  .datetime({ offset: true })
  .describe('ISO-8601 timestamp with offset');

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const latitudeSchema = z.number().finite().min(-90).max(90);
export const longitudeSchema = z.number().finite().min(-180).max(180);

export const coordinatesSchema = z.object({
  lat: latitudeSchema,
  lng: longitudeSchema,
});
export type Coordinates = z.infer<typeof coordinatesSchema>;

/**
 * Usernames are lowercase, 3-24 chars, and cannot start or end with an
 * underscore. Mirrors the CHECK constraint on public.profiles.handle.
 */
export const handleSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9_]{1,22})[a-z0-9]$/, 'Use 3-24 letters, numbers or underscores');

const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/g;

/** Strips control characters and collapses whitespace before length checks. */
export const cleanText = (max: number, min = 1) =>
  z
    .string()
    .transform((s) => s.replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(min).max(max));

export const httpsUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((u) => u.startsWith('https://'), 'Must be an https:// URL')
  .refine((u) => u.length <= 2048, 'URL is too long');

export const countryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'Expected a two-letter country code');
