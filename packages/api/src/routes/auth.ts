import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/errors.js';
import { parse } from '../http/validate.js';

const devTokenSchema = z.object({ email: z.string().email() });

/**
 * Development-only sign-in. It exists so the app can be run end to end
 * without a Supabase project; it is never registered when NODE_ENV=production
 * (loadConfig() also refuses to start in that combination), and it needs an
 * elevated ADMIN_DATABASE_URL that production deployments do not hand out.
 */
export async function authRoutes(app: FastifyInstance): Promise<void> {
  if (!app.config.DEV_AUTH_ENABLED || app.config.isProduction) return;

  const mint = app.verifier.mintDevToken;
  if (!mint) return;

  app.post('/auth/dev-token', async (request, reply) => {
    const { email } = parse(devTokenSchema, request.body);
    if (!app.db.admin) {
      throw ApiError.badRequest('Dev auth needs ADMIN_DATABASE_URL to be set.');
    }

    // Stands in for what Supabase Auth would have written.
    const { rows } = await app.db.admin.query<{ id: string }>(
      `insert into auth.users (email) values ($1)
       on conflict (email) do update set updated_at = now()
       returning id`,
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) throw new ApiError('internal');

    app.log.warn({ email }, 'issued a development token');
    return reply.send({ accessToken: await mint(userId, email), userId });
  });
}
