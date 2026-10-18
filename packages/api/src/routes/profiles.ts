import { handleSchema } from '@ski/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { findProfileByHandle } from '../repos/profiles.js';

const handleParam = z.object({ handle: handleSchema });

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.requireAuth);

  app.get('/profiles/:handle', async (request) => {
    const { handle } = parse(handleParam, request.params);
    const profile = await request.withUser((db) => findProfileByHandle(db, handle));
    if (!profile) throw ApiError.notFound('No such profile.');
    return { profile };
  });
}
