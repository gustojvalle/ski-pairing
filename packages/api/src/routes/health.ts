import type { FastifyInstance } from 'fastify';

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/health', async (_request, reply) => {
    const healthy = await app.db.healthy();
    return reply.status(healthy ? 200 : 503).send({
      status: healthy ? 'ok' : 'degraded',
      pool: app.db.stats(),
      uptimeSeconds: Math.round(process.uptime()),
    });
  });
}
