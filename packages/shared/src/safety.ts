import { z } from 'zod';
import { reportReasonSchema } from './enums.js';
import { cleanText, uuidSchema } from './primitives.js';

export const createReportSchema = z.object({
  subjectProfileId: uuidSchema,
  eventId: uuidSchema.optional(),
  reason: reportReasonSchema,
  details: cleanText(2000, 0).optional(),
});
export type CreateReportInput = z.infer<typeof createReportSchema>;
