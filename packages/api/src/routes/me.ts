import {
  createProfileSchema,
  createStaySchema,
  locationPingSchema,
  socialsPayloadSchema,
  updateProfileSchema,
  updateStaySchema,
} from '@ski/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { listMyEvents } from '../repos/events.js';
import {
  createStay,
  deleteStay,
  forgetLocation,
  listMyStays,
  recordLocation,
  updateStayVisibility,
} from '../repos/presence.js';
import {
  createProfile,
  findMyProfile,
  listSocials,
  replaceSocials,
  softDeleteProfile,
  updateProfile,
} from '../repos/profiles.js';
import { assertAvatarAllowed, enforceRateLimit, ensureProfile } from './helpers.js';

const idParam = z.object({ id: z.string().uuid() });

const myEventsQuery = z.object({
  role: z.enum(['hosting', 'joined', 'all']).default('all'),
  when: z.enum(['upcoming', 'past']).default('upcoming'),
});

export async function meRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.requireAuth);

  app.get('/me', async (request) => {
    const profile = await request.withUser((db) => findMyProfile(db, request.claims!.sub));
    return { profile };
  });

  app.post('/me', async (request, reply) => {
    const input = parse(createProfileSchema, request.body);
    assertAvatarAllowed(app.config, input.avatarUrl);
    const profile = await request.withUser(async (db) => {
      const existing = await findMyProfile(db, request.claims!.sub);
      if (existing) throw ApiError.conflict('You already have a profile.');
      return createProfile(db, request.claims!.sub, input);
    });
    return reply.status(201).send({ profile });
  });

  app.patch('/me', async (request) => {
    const input = parse(updateProfileSchema, request.body);
    assertAvatarAllowed(app.config, input.avatarUrl);
    const profile = await request.withUser((db) => updateProfile(db, request.claims!.sub, input));
    return { profile };
  });

  app.delete('/me', async (request, reply) => {
    await request.withUser((db) => softDeleteProfile(db, request.claims!.sub));
    return reply.status(204).send();
  });

  app.get('/me/socials', async (request) => {
    const socials = await request.withUser((db) => listSocials(db, request.claims!.sub));
    return { socials };
  });

  app.put('/me/socials', async (request) => {
    const { socials } = parse(socialsPayloadSchema, request.body);
    const saved = await request.withUser(async (db) => {
      await ensureProfile(db, request.claims!.sub);
      return replaceSocials(db, request.claims!.sub, socials);
    });
    return { socials: saved };
  });

  app.get('/me/stays', async (request) => {
    const stays = await request.withUser((db) => listMyStays(db, request.claims!.sub));
    return { stays };
  });

  app.post('/me/stays', async (request, reply) => {
    const input = parse(createStaySchema, request.body);
    const stay = await request.withUser(async (db) => {
      await ensureProfile(db, request.claims!.sub);
      return createStay(db, request.claims!.sub, input);
    });
    return reply.status(201).send({ stay });
  });

  app.patch('/me/stays/:id', async (request) => {
    const { id } = parse(idParam, request.params);
    const { visibility } = parse(updateStaySchema, request.body);
    const stay = await request.withUser((db) =>
      updateStayVisibility(db, request.claims!.sub, id, visibility),
    );
    return { stay };
  });

  app.delete('/me/stays/:id', async (request, reply) => {
    const { id } = parse(idParam, request.params);
    await request.withUser((db) => deleteStay(db, request.claims!.sub, id));
    return reply.status(204).send();
  });

  /**
   * Position updates. Deliberately a PUT of a single latest fix rather than an
   * append-only stream, so there is no movement history to leak.
   */
  app.put('/me/location', async (request) => {
    const ping = parse(locationPingSchema, request.body);
    await enforceRateLimit(request, 'loc', 60, 60);
    await request.withUser(async (db) => {
      await ensureProfile(db, request.claims!.sub);
      await recordLocation(db, request.claims!.sub, ping);
    });
    return { ok: true };
  });

  /**
   * Forgetting really deletes the row -- including the previous fix the
   * implausible-movement check compares against. That is the honest reading of
   * "forget my location", and it does mean a spoofer can clear the trail and
   * re-share somewhere else. The cycle is what gets capped: five a day is
   * generous for anyone actually managing their privacy, and useless for
   * anyone hopping between resorts.
   */
  app.delete('/me/location', async (request, reply) => {
    await enforceRateLimit(request, 'loc:forget', 5, 86_400);
    await request.withUser((db) => forgetLocation(db, request.claims!.sub));
    return reply.status(204).send();
  });

  app.get('/me/events', async (request) => {
    const { role, when } = parse(myEventsQuery, request.query);
    const events = await request.withUser((db) =>
      listMyEvents(db, request.claims!.sub, role, when),
    );
    return { events };
  });
}
