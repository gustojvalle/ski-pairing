import { blockInputSchema, createReportSchema } from '@ski/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parse } from '../http/validate.js';
import { listBlocked } from '../repos/profiles.js';
import { blockProfile, createReport, unblockProfile } from '../repos/safety.js';
import { enforceRateLimit, ensureProfile } from './helpers.js';

const profileIdParam = z.object({ profileId: z.string().uuid() });

export async function safetyRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.requireAuth);

  app.get('/blocks', async (request) => {
    const blocked = await request.withUser((db) => listBlocked(db));
    return { blocked };
  });

  app.post('/blocks', async (request, reply) => {
    const { profileId } = parse(blockInputSchema, request.body);
    await request.withUser(async (db) => {
      await ensureProfile(db, request.claims!.sub);
      await blockProfile(db, request.claims!.sub, profileId);
    });
    return reply.status(204).send();
  });

  app.delete('/blocks/:profileId', async (request, reply) => {
    const { profileId } = parse(profileIdParam, request.params);
    await request.withUser((db) => unblockProfile(db, request.claims!.sub, profileId));
    return reply.status(204).send();
  });

  app.post('/reports', async (request, reply) => {
    const input = parse(createReportSchema, request.body);
    await enforceRateLimit(request, 'report', 20, 86_400);
    const id = await request.withUser(async (db) => {
      await ensureProfile(db, request.claims!.sub);
      return createReport(db, request.claims!.sub, input);
    });
    return reply.status(201).send({ id });
  });
}
