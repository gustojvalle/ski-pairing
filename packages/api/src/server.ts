import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import { createTokenVerifier } from './auth/verify.js';
import type { TokenVerifier } from './auth/verify.js';
import { translatePgError } from './db/errors.js';
import { createDatabase } from './db/pool.js';
import type { DatabaseHandles, Db, JwtClaims } from './db/pool.js';
import { ApiError, isApiError } from './http/errors.js';
import { registerRoutes } from './routes/index.js';

declare module 'fastify' {
  interface FastifyInstance {
    config: Config;
    db: DatabaseHandles;
    verifier: TokenVerifier;
    /** preHandler: rejects anonymous callers and populates request.claims. */
    requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    claims: JwtClaims | null;
    /** Why a presented token was refused; surfaced by requireAuth. */
    authError: ApiError | null;
    /** Runs a handler in one transaction as the signed-in user, with RLS on. */
    withUser: <T>(fn: (db: Db) => Promise<T>) => Promise<T>;
  }
}

export async function buildServer(config: Config): Promise<FastifyInstance> {
  const app = Fastify({
    // A hop count trusts exactly that many proxies in front of us (the same
    // rule proxy-addr applies to a number; Fastify's types just lack it).
    trustProxy:
      typeof config.TRUST_PROXY === 'number'
        ? (_address: string, hop: number) => hop < (config.TRUST_PROXY as number)
        : config.TRUST_PROXY,
    bodyLimit: config.BODY_LIMIT_BYTES,
    genReqId: () => randomUUID(),
    logger: {
      level: config.LOG_LEVEL,
      // Anything that could carry a token, a contact handle or a coordinate
      // is removed before a line is written. Positions travel in query strings
      // (GET /events?lat=..&lng=..), so the logged URL is the path alone --
      // redacting `req.query.*` would not help, since the default serializer
      // writes the raw `req.url`.
      serializers: {
        req: (req: FastifyRequest) => ({
          method: req.method,
          url: req.url.split('?')[0],
          host: req.host,
          remoteAddress: req.ip,
        }),
      },
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.body.password',
          'req.body.accessToken',
          'req.body.lat',
          'req.body.lng',
          'res.headers["set-cookie"]',
        ],
        censor: '[redacted]',
      },
      ...(config.isProduction ? {} : { transport: undefined }),
    },
  });

  const db = createDatabase(config, app.log);
  const verifier = createTokenVerifier(config);

  app.decorate('config', config);
  app.decorate('db', db);
  app.decorate('verifier', verifier);
  app.decorateRequest('claims', null);
  app.decorateRequest('authError', null);
  app.decorateRequest('withUser', null as never);

  await app.register(helmet, {
    // The API serves JSON only; a strict CSP costs nothing and blocks a whole
    // class of "someone opened an API URL in a browser" problems.
    contentSecurityPolicy: {
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], sandbox: [] },
    },
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: config.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
  });

  await app.register(cors, {
    // Exact-match allow-list. Never reflect an arbitrary Origin back.
    origin: (origin, callback) => {
      if (!origin) return callback(null, true); // curl, native apps, health checks
      callback(null, config.CORS_ORIGINS.includes(origin));
    },
    credentials: false,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  });

  // A presented token is verified here, before anything else runs, so the
  // limiter below can key on the verified user. A bad token is not refused
  // yet: public routes ignore it, and requireAuth reports it on private ones.
  app.addHook('onRequest', async (request) => {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) return;
    try {
      request.claims = await verifier.verify(header.slice('Bearer '.length).trim());
    } catch (err) {
      request.authError = isApiError(err) ? err : ApiError.unauthorized();
    }
  });

  // First line of defence, per instance. The per-user limits that actually
  // matter live in the database (app.consume_rate_limit) so they hold across
  // however many instances are running. Runs at preHandler -- after the
  // onRequest hook above -- so signed-in callers are keyed by user, not by an
  // IP they may share (or, behind a misconfigured proxy, spoof).
  await app.register(rateLimit, {
    global: true,
    hook: 'preHandler',
    max: 300,
    timeWindow: '1 minute',
    keyGenerator: (request) => request.claims?.sub ?? request.ip,
    errorResponseBuilder: () => {
      const err = new ApiError('rate_limited');
      return { statusCode: err.status, error: { code: err.code, message: err.message } };
    },
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    request.withUser = async <T>(fn: (client: Db) => Promise<T>) => {
      if (!request.claims) throw ApiError.unauthorized();
      return db.asUser(request.claims, fn);
    };
  });

  app.decorate('requireAuth', async (request: FastifyRequest) => {
    if (request.authError) throw request.authError;
    if (!request.claims) throw ApiError.unauthorized();
  });

  app.setNotFoundHandler(async (request, reply) => {
    void request;
    return reply.status(404).send({ error: { code: 'not_found', message: 'Not found.' } });
  });

  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;

    if (error instanceof ZodError) {
      const details: Record<string, string[]> = {};
      for (const issue of error.issues) {
        (details[issue.path.join('.') || '_'] ??= []).push(issue.message);
      }
      const apiError = ApiError.badRequest('Some fields need fixing.', details);
      return reply.status(apiError.status).send(bodyFor(apiError, requestId));
    }

    const translated = isApiError(error) ? error : translatePgError(error);
    if (translated) {
      if (translated.status >= 500) request.log.error({ err: error }, 'request failed');
      else {
        // Keep the Postgres SQLSTATE and constraint on the log line: without
        // them a 403 from a policy is indistinguishable from a 403 from a
        // missing grant, and both look identical to the client.
        const pg = error as { code?: string; constraint?: string; routine?: string };
        request.log.info(
          { code: translated.code, sqlstate: pg.code, constraint: pg.constraint, pgMessage: (error as Error).message },
          'request rejected',
        );
      }
      return reply.status(translated.status).send(bodyFor(translated, requestId));
    }

    if ((error as { statusCode?: number }).statusCode === 413) {
      const apiError = new ApiError('payload_too_large');
      return reply.status(apiError.status).send(bodyFor(apiError, requestId));
    }
    if ((error as { statusCode?: number }).statusCode === 400) {
      const apiError = ApiError.badRequest();
      return reply.status(apiError.status).send(bodyFor(apiError, requestId));
    }

    // Anything unrecognised is a bug. Log it in full, tell the client nothing:
    // driver messages carry table, column and constraint names.
    request.log.error({ err: error }, 'unhandled error');
    const fallback = new ApiError('internal');
    return reply.status(fallback.status).send(bodyFor(fallback, requestId));
  });

  await app.register(registerRoutes, { prefix: '/v1' });

  app.addHook('onClose', async () => {
    await db.close();
  });

  return app;
}

function bodyFor(error: ApiError, requestId: string) {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
      requestId,
    },
  };
}
