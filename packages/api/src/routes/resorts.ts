import { resortSearchSchema } from '@ski/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { findResort, myPresenceAtResort, searchResorts } from '../repos/resorts.js';

const slugParam = z.object({ idOrSlug: z.string().trim().min(1).max(80) });

export async function resortRoutes(app: FastifyInstance): Promise<void> {
  // Resorts are reference data. Readable without a token so the map has
  // something to show before sign-in; every RLS policy still applies.
  app.get('/resorts', async (request) => {
    const query = parse(resortSearchSchema, request.query);
    const resorts = await app.db.asAnon((db) => searchResorts(db, query));
    return { resorts };
  });

  app.get('/resorts/:idOrSlug', async (request) => {
    const { idOrSlug } = parse(slugParam, request.params);
    const resort = await app.db.asAnon((db) => findResort(db, idOrSlug));
    if (!resort) throw ApiError.notFound('No such resort.');
    return { resort };
  });

  /**
   * "Am I close enough to this resort to RSVP, or to host?" -- asked about the
   * caller and nobody else. Lets the UI explain the geofence up front instead
   * of letting someone fill in a whole form and then refusing it.
   */
  app.get('/resorts/:idOrSlug/presence', { preHandler: app.requireAuth }, async (request) => {
    const { idOrSlug } = parse(slugParam, request.params);
    const resort = await app.db.asAnon((db) => findResort(db, idOrSlug));
    if (!resort) throw ApiError.notFound('No such resort.');

    const presence = await request.withUser((db) => myPresenceAtResort(db, resort.id));
    if (!presence) throw ApiError.notFound('No such resort.');
    return { presence };
  });
}
