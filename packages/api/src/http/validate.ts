import { z } from 'zod';
import { ApiError } from './errors.js';

/**
 * Parses untrusted input and turns zod's issue list into the field-keyed
 * `details` map the clients expect. Nothing reaches a repo unparsed.
 */
export function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;

  const details: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '_';
    (details[path] ??= []).push(issue.message);
  }
  throw ApiError.badRequest('Some fields need fixing.', details);
}

export const uuidParam = z.object({ id: z.string().uuid() });
