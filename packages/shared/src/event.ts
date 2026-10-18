import { z } from 'zod';
import {
  disciplineSchema,
  eventStatusSchema,
  participantStatusSchema,
  skillLevelSchema,
  skillRank,
  visibilitySchema,
} from './enums.js';
import type { Discipline, EventStatus, SkillLevel, Visibility } from './enums.js';
import {
  cleanText,
  isoDateTimeSchema,
  latitudeSchema,
  longitudeSchema,
  uuidSchema,
} from './primitives.js';
import type { PublicProfile } from './profile.js';

export const MAX_EVENT_HOURS = 24;

const eventCoreSchema = z.object({
  resortId: uuidSchema,
  title: cleanText(80, 3),
  description: cleanText(1000, 0).optional(),
  discipline: disciplineSchema,
  skillMin: skillLevelSchema.default('first_timer'),
  skillMax: skillLevelSchema.default('expert'),
  startsAt: isoDateTimeSchema,
  endsAt: isoDateTimeSchema,
  capacity: z.number().int().min(2).max(20).default(4),
  visibility: visibilitySchema.default('public'),
  /**
   * Where exactly to meet. Only ever released to people who joined, and only
   * from the start of the event's local day -- see docs/PRIVACY.md.
   */
  meetingPoint: cleanText(200, 3),
  meetingPointLat: latitudeSchema.optional(),
  meetingPointLng: longitudeSchema.optional(),
});

const withTimingRules = <T extends z.ZodTypeAny>(schema: T) =>
  schema.superRefine((value: Record<string, unknown>, ctx: z.RefinementCtx) => {
    const startsAt = value.startsAt as string | undefined;
    const endsAt = value.endsAt as string | undefined;
    const skillMin = value.skillMin as SkillLevel | undefined;
    const skillMax = value.skillMax as SkillLevel | undefined;

    if (startsAt && endsAt) {
      const start = Date.parse(startsAt);
      const end = Date.parse(endsAt);
      if (end <= start) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['endsAt'],
          message: 'The end time has to be after the start time.',
        });
      } else if (end - start > MAX_EVENT_HOURS * 3600 * 1000) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['endsAt'],
          message: `A meet-up can span at most ${MAX_EVENT_HOURS} hours.`,
        });
      }
    }

    if (skillMin && skillMax && skillRank(skillMin) > skillRank(skillMax)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['skillMax'],
        message: 'The upper skill level has to be at least the lower one.',
      });
    }

    const lat = value.meetingPointLat;
    const lng = value.meetingPointLng;
    if ((lat === undefined) !== (lng === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['meetingPointLng'],
        message: 'Give both a latitude and a longitude, or neither.',
      });
    }
  });

export const createEventSchema = withTimingRules(eventCoreSchema);
export type CreateEventInput = z.infer<typeof eventCoreSchema>;

export const updateEventSchema = withTimingRules(
  eventCoreSchema.omit({ resortId: true }).partial(),
);
export type UpdateEventInput = Partial<Omit<CreateEventInput, 'resortId'>>;

export const eventSearchSchema = z.object({
  lat: z.coerce.number().pipe(latitudeSchema),
  lng: z.coerce.number().pipe(longitudeSchema),
  radiusM: z.coerce.number().int().min(100).max(500_000).default(50_000),
  from: isoDateTimeSchema.optional(),
  to: isoDateTimeSchema.optional(),
  discipline: disciplineSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type EventSearchInput = z.infer<typeof eventSearchSchema>;

export const joinEventSchema = z.object({
  /**
   * Optional fresh fix sent alongside the RSVP. The server records it and then
   * re-checks proximity in the database; it never trusts a client's own
   * assertion that it is "at the resort".
   */
  lat: latitudeSchema.optional(),
  lng: longitudeSchema.optional(),
  accuracyM: z.number().min(0).max(100_000).optional(),
  capturedAt: isoDateTimeSchema.optional(),
});
export type JoinEventInput = z.infer<typeof joinEventSchema>;

export interface EventHostSummary {
  id: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface EventResortSummary {
  id: string;
  slug: string;
  name: string;
  lat: number;
  lng: number;
}

/** What the map and list views render. Never contains private details. */
export interface EventCard {
  id: string;
  title: string;
  description: string | null;
  discipline: Discipline;
  skillMin: SkillLevel;
  skillMax: SkillLevel;
  startsAt: string;
  endsAt: string;
  capacity: number;
  participantCount: number;
  spotsLeft: number;
  status: EventStatus;
  /** When personal details unlock: local midnight of the event's day. */
  revealAt: string;
  host: EventHostSummary;
  resort: EventResortSummary;
  /** Pin position on the map. Deliberately approximate until details unlock. */
  pin: { lat: number; lng: number };
  distanceM: number | null;
  viewerIsMember: boolean;
  /**
   * Populated only once the viewer has joined AND the reveal window is open.
   * Null in every other case -- including for the same event a minute earlier.
   */
  meetingPoint: string | null;
}

export interface EventDetail extends EventCard {
  visibility: Visibility;
  viewerIsHost: boolean;
  canJoin: boolean;
  /** Why the viewer cannot join, when canJoin is false. */
  joinBlockedReason: JoinBlockedReason;
  /**
   * How far the viewer is from the resort, in metres, from their own last
   * position. Null when they have never shared a position, or it is stale.
   * Only ever the viewer's own distance -- never anyone else's.
   */
  viewerDistanceToResortM: number | null;
  meetingPointLat: number | null;
  meetingPointLng: number | null;
  participants: EventParticipant[];
}

export type JoinBlockedReason =
  | 'full'
  | 'closed'
  /** No usable position on file: the viewer has not shared one, or it is stale. */
  | 'location_required'
  /** Position is on file, and it is too far from the resort. */
  | 'not_at_resort'
  | 'contact_required'
  | 'blocked'
  | null;

export interface EventParticipant {
  profile: PublicProfile;
  status: z.infer<typeof participantStatusSchema>;
  joinedAt: string;
  isHost: boolean;
}

export const eventStatusValues = eventStatusSchema.options;
export const participantStatusValues = participantStatusSchema.options;
