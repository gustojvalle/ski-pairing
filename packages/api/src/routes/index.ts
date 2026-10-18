import type { FastifyInstance } from 'fastify';
import { authRoutes } from './auth.js';
import { eventRoutes } from './events.js';
import { healthRoutes } from './health.js';
import { meRoutes } from './me.js';
import { profileRoutes } from './profiles.js';
import { resortRoutes } from './resorts.js';
import { safetyRoutes } from './safety.js';

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  // Each group is its own encapsulated plugin, so the auth preHandler one
  // registers cannot leak into another.
  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(resortRoutes);
  await app.register(meRoutes);
  await app.register(eventRoutes);
  await app.register(profileRoutes);
  await app.register(safetyRoutes);
}
