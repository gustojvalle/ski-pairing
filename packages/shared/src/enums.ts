import { z } from 'zod';

export const disciplineSchema = z.enum(['ski', 'snowboard', 'both']);
export type Discipline = z.infer<typeof disciplineSchema>;

export const skillLevelSchema = z.enum([
  'first_timer',
  'beginner',
  'intermediate',
  'advanced',
  'expert',
]);
export type SkillLevel = z.infer<typeof skillLevelSchema>;

/** Ordering used for "this event suits riders from X to Y". */
export const SKILL_ORDER: readonly SkillLevel[] = [
  'first_timer',
  'beginner',
  'intermediate',
  'advanced',
  'expert',
];

export const skillRank = (level: SkillLevel): number => SKILL_ORDER.indexOf(level);

export const visibilitySchema = z.enum(['public', 'private']);
export type Visibility = z.infer<typeof visibilitySchema>;

export const eventStatusSchema = z.enum(['open', 'cancelled', 'completed']);
export type EventStatus = z.infer<typeof eventStatusSchema>;

export const participantStatusSchema = z.enum(['joined', 'left', 'removed']);
export type ParticipantStatus = z.infer<typeof participantStatusSchema>;

export const socialPlatformSchema = z.enum([
  'instagram',
  'whatsapp',
  'telegram',
  'strava',
  'x',
  'tiktok',
  'phone',
  'email',
]);
export type SocialPlatform = z.infer<typeof socialPlatformSchema>;

export const reportReasonSchema = z.enum([
  'harassment',
  'no_show',
  'unsafe_behaviour',
  'spam',
  'impersonation',
  'other',
]);
export type ReportReason = z.infer<typeof reportReasonSchema>;

export const DISCIPLINE_LABEL: Record<Discipline, string> = {
  ski: 'Ski',
  snowboard: 'Snowboard',
  both: 'Both',
};

export const SKILL_LABEL: Record<SkillLevel, string> = {
  first_timer: 'First timer',
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
  expert: 'Expert',
};

export const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  strava: 'Strava',
  x: 'X',
  tiktok: 'TikTok',
  phone: 'Phone',
  email: 'Email',
};
