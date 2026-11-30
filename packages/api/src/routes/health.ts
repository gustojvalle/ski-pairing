import type { FastifyInstance } from 'fastify';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Public: up or not, nothing else. Pool occupancy and uptime help an attacker
 * time a flood or spot a restart, so they are only shown to a caller on the
 * host itself (`curl localhost:4000/v1/health`). `request.ip` honours
 * TRUST_PROXY, and with a hop count or proxy list a remote client cannot pass
 * itself off as loopback.
 */
export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/health', async (request, reply) => {
    const healthy = await app.db.healthy();
    const status = healthy ? 'ok' : 'degraded';
    const body = LOOPBACK.has(request.ip)
      ? { status, pool: app.db.stats(), uptimeSeconds: Math.round(process.uptime()) }
      : { status };
    return reply.status(healthy ? 200 : 503).send(body);
  });
}
