import { z } from 'zod';
import { visibilitySchema } from './enums.js';
import {
  isoDateSchema,
  isoDateTimeSchema,
  latitudeSchema,
  longitudeSchema,
  uuidSchema,
} from './primitives.js';

export const MAX_STAY_DAYS = 60;

export const createStaySchema = z
  .object({
    resortId: uuidSchema,
    startsOn: isoDateSchema,
    endsOn: isoDateSchema,
    visibility: visibilitySchema.default('public'),
  })
  .superRefine((value, ctx) => {
    const start = Date.parse(`${value.startsOn}T00:00:00Z`);
    const end = Date.parse(`${value.endsOn}T00:00:00Z`);
    if (Number.isNaN(start) || Number.isNaN(end)) return;
    if (end < start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsOn'],
        message: 'The last day cannot be before the first.',
      });
    } else if (end - start > MAX_STAY_DAYS * 86_400_000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsOn'],
        message: `A trip can be at most ${MAX_STAY_DAYS} days.`,
      });
    }
  });
export type CreateStayInput = z.infer<typeof createStaySchema>;

export const updateStaySchema = z.object({ visibility: visibilitySchema });

export interface ResortStay {
  id: string;
  resort: { id: string; slug: string; name: string; countryCode: string };
  startsOn: string;
  endsOn: string;
  visibility: z.infer<typeof visibilitySchema>;
  isCurrent: boolean;
}

/**
 * Device position. Stored as a single latest-known row per user and never
 * readable by anyone else -- it exists so the database can answer
 * "is this person at the resort?" with a yes or no.
 */
export const locationPingSchema = z.object({
  lat: latitudeSchema,
  lng: longitudeSchema,
  accuracyM: z.number().min(0).max(100_000),
  capturedAt: isoDateTimeSchema,
});
export type LocationPingInput = z.infer<typeof locationPingSchema>;
