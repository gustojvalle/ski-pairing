import {
  createEventSchema,
  eventSearchSchema,
  joinEventSchema,
  updateEventSchema,
} from '@ski/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parse } from '../http/validate.js';
import {
  cancelEvent,
  createEvent,
  deleteEvent,
  joinEvent,
  leaveEvent,
  removeParticipant,
  requireEvent,
  searchEvents,
  updateEvent,
} from '../repos/events.js';
import { recordLocation } from '../repos/presence.js';
import { enforceRateLimit } from '../repos/safety.js';
import { ensureProfile } from './helpers.js';

const idParam = z.object({ id: z.string().uuid() });
const participantParams = z.object({
  id: z.string().uuid(),
  profileId: z.string().uuid(),
});

export async function eventRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.requireAuth);

  app.get('/events', async (request) => {
    const query = parse(eventSearchSchema, request.query);
    const events = await request.withUser((db) => searchEvents(db, query));
    return { events };
  });

  app.get('/events/:id', async (request) => {
    const { id } = parse(idParam, request.params);
    const event = await request.withUser((db) => requireEvent(db, id));
    return { event };
  });

  app.post('/events', async (request, reply) => {
    const input = parse(createEventSchema, request.body);
    const event = await request.withUser(async (db) => {
      await ensureProfile(db, request.claims!.sub);
      await enforceRateLimit(db, 'event:create', 10, 3600);
      return createEvent(db, request.claims!.sub, input);
    });
    return reply.status(201).send({ event });
  });

  app.patch('/events/:id', async (request) => {
    const { id } = parse(idParam, request.params);
    const input = parse(updateEventSchema, request.body);
    const event = await request.withUser((db) => updateEvent(db, id, input));
    return { event };
  });

  app.post('/events/:id/cancel', async (request) => {
    const { id } = parse(idParam, request.params);
    const event = await request.withUser((db) => cancelEvent(db, id));
    return { event };
  });

  app.delete('/events/:id', async (request, reply) => {
    const { id } = parse(idParam, request.params);
    await request.withUser((db) => deleteEvent(db, id));
    return reply.status(204).send();
  });

  /**
   * RSVP. A fresh position may ride along with the request; it is stored and
   * then re-checked by the database's own proximity predicate. The client's
   * claim that it is "at the resort" is never taken at face value -- and a
   * spoofed GPS fix is still possible, which is why the reveal of personal
   * details is gated on time as well as on attendance.
   */
  app.post('/events/:id/join', async (request) => {
    const { id } = parse(idParam, request.params);
    const ping = parse(joinEventSchema, request.body ?? {});

    const event = await request.withUser(async (db) => {
      await ensureProfile(db, request.claims!.sub);
      await enforceRateLimit(db, 'event:join', 30, 3600);
      if (ping.lat !== undefined && ping.lng !== undefined) {
        await recordLocation(db, request.claims!.sub, {
          lat: ping.lat,
          lng: ping.lng,
          accuracyM: ping.accuracyM ?? 50,
          capturedAt: ping.capturedAt ?? new Date().toISOString(),
        });
      }
      return joinEvent(db, id, request.claims!.sub);
    });
    return { event };
  });

  app.post('/events/:id/leave', async (request) => {
    const { id } = parse(idParam, request.params);
    const event = await request.withUser((db) => leaveEvent(db, id, request.claims!.sub));
    return { event };
  });

  app.delete('/events/:id/participants/:profileId', async (request, reply) => {
    const { id, profileId } = parse(participantParams, request.params);
    await request.withUser((db) => removeParticipant(db, id, profileId));
    return reply.status(204).send();
  });
}
