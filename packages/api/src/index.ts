import { loadConfig } from './config.js';
import { buildServer } from './server.js';

const config = loadConfig();
const app = await buildServer(config);

try {
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
  app.log.info({ corsOrigins: config.CORS_ORIGINS }, 'CORS allow-list');
} catch (err) {
  app.log.error({ err }, 'failed to start');
  process.exit(1);
}

// Drain in-flight requests and close the pool before exiting, so a rolling
// deploy does not cut transactions mid-flight.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    const timer = setTimeout(() => process.exit(1), 10_000);
    timer.unref();
    app
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  });
}
