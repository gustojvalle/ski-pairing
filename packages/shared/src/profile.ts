import { z } from 'zod';
import { disciplineSchema, skillLevelSchema, socialPlatformSchema } from './enums.js';
import type { Discipline, SkillLevel } from './enums.js';
import {
  cleanText,
  countryCodeSchema,
  handleSchema,
  httpsUrlSchema,
  uuidSchema,
} from './primitives.js';

/**
 * Contact handles. Validated per platform so a handle is never rendered into
 * a link without having been checked -- see contactUrl().
 */
export const socialHandleSchema = z
  .object({
    platform: socialPlatformSchema,
    handle: z.string().trim().min(2).max(120),
  })
  .superRefine((value, ctx) => {
    const fail = (message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['handle'], message });

    switch (value.platform) {
      case 'instagram':
      case 'tiktok':
      case 'x':
        if (!/^@?[A-Za-z0-9._]{1,30}$/.test(value.handle)) fail('Use just the username.');
        break;
      case 'telegram':
        if (!/^@?[A-Za-z0-9_]{5,32}$/.test(value.handle)) fail('Use just the username.');
        break;
      case 'strava':
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(value.handle)) {
          fail('Use your Strava athlete id or slug.');
        }
        break;
      case 'whatsapp':
      case 'phone':
        if (!/^\+[1-9]\d{6,14}$/.test(value.handle)) {
          fail('Use full international format, e.g. +41791234567.');
        }
        break;
      case 'email':
        if (!z.string().email().safeParse(value.handle).success) fail('That is not a valid email.');
        break;
    }
  });
export type SocialHandle = z.infer<typeof socialHandleSchema>;

export const socialsPayloadSchema = z.object({
  socials: z.array(socialHandleSchema).min(1).max(6),
});
export type SocialsInput = z.infer<typeof socialsPayloadSchema>;

/** Builds a safe outbound link from an already-validated handle. */
export function contactUrl(social: SocialHandle): string | null {
  const bare = social.handle.replace(/^@/, '');
  switch (social.platform) {
    case 'instagram':
      return `https://instagram.com/${encodeURIComponent(bare)}`;
    case 'tiktok':
      return `https://tiktok.com/@${encodeURIComponent(bare)}`;
    case 'x':
      return `https://x.com/${encodeURIComponent(bare)}`;
    case 'telegram':
      return `https://t.me/${encodeURIComponent(bare)}`;
    case 'strava':
      return `https://strava.com/athletes/${encodeURIComponent(bare)}`;
    case 'whatsapp':
      return `https://wa.me/${bare.replace(/\D/g, '')}`;
    case 'phone':
      return `tel:${bare.replace(/[^\d+]/g, '')}`;
    case 'email':
      return `mailto:${encodeURIComponent(bare)}`;
    default:
      return null;
  }
}

export const createProfileSchema = z.object({
  handle: handleSchema,
  displayName: cleanText(60),
  discipline: disciplineSchema,
  skillLevel: skillLevelSchema.default('intermediate'),
  bio: cleanText(500, 0).optional(),
  avatarUrl: httpsUrlSchema.optional(),
  homeCountry: countryCodeSchema.optional(),
});
export type CreateProfileInput = z.infer<typeof createProfileSchema>;

export const updateProfileSchema = createProfileSchema.partial();
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export interface PublicProfile {
  id: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  discipline: Discipline;
  skillLevel: SkillLevel;
  bio: string | null;
  homeCountry: string | null;
  createdAt: string;
  /** Present only when the viewer has earned access (shared, revealed event). */
  socials?: SocialHandle[];
}

export interface MyProfile extends PublicProfile {
  socials: SocialHandle[];
}

export const blockInputSchema = z.object({ profileId: uuidSchema });
export type BlockInput = z.infer<typeof blockInputSchema>;
