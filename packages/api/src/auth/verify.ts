import { createRemoteJWKSet, decodeJwt, decodeProtectedHeader, jwtVerify, SignJWT } from 'jose';
import type { JWTPayload } from 'jose';
import type { Config } from '../config.js';
import type { JwtClaims } from '../db/pool.js';
import { ApiError } from '../http/errors.js';

export const DEV_ISSUER = 'ski-pairing-dev';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TokenVerifier {
  verify(token: string): Promise<JwtClaims>;
  /** Present only when dev auth is enabled. */
  mintDevToken?(userId: string, email: string): Promise<string>;
}

export function createTokenVerifier(config: Config): TokenVerifier {
  const encoder = new TextEncoder();

  // Asymmetric project keys. jose caches the key set and handles rotation.
  const jwks = config.SUPABASE_URL
    ? createRemoteJWKSet(new URL('/auth/v1/.well-known/jwks.json', config.SUPABASE_URL), {
        cacheMaxAge: 10 * 60 * 1000,
        cooldownDuration: 30 * 1000,
      })
    : null;

  const legacySecret = config.SUPABASE_JWT_SECRET
    ? encoder.encode(config.SUPABASE_JWT_SECRET)
    : null;

  const devSecret =
    config.DEV_AUTH_ENABLED && config.DEV_AUTH_SECRET
      ? encoder.encode(config.DEV_AUTH_SECRET)
      : null;

  function toClaims(payload: JWTPayload): JwtClaims {
    const sub = payload.sub;
    if (typeof sub !== 'string' || !UUID_RE.test(sub)) {
      throw ApiError.unauthorized('Token subject is not a user id.');
    }
    // `role` is what the database will see. Pin it: a token must never be able
    // to talk us into publishing `service_role` into request.jwt.claims.
    const role = payload.role;
    if (role !== undefined && role !== 'authenticated') {
      throw ApiError.unauthorized('Token role is not accepted.');
    }
    // Supabase anonymous sign-ins also carry role=authenticated. Anyone can
    // mint one, so they are not an identity this app accepts.
    if (payload.is_anonymous === true) {
      throw ApiError.unauthorized('Sign in with an account.');
    }
    const email = typeof payload.email === 'string' ? payload.email : undefined;
    return email ? { sub, role: 'authenticated', email } : { sub, role: 'authenticated' };
  }

  return {
    async verify(token: string): Promise<JwtClaims> {
      if (!token || token.length > 8192) throw ApiError.unauthorized();

      let header: { alg?: string };
      let unverifiedIssuer: string | undefined;
      try {
        header = decodeProtectedHeader(token);
        unverifiedIssuer = decodeJwt(token).iss;
      } catch {
        throw ApiError.unauthorized('Malformed token.');
      }

      // The unverified issuer only picks which key to check the signature
      // with. Nothing is trusted until jwtVerify() succeeds below.
      const useDev = devSecret !== null && unverifiedIssuer === DEV_ISSUER;
      const useSymmetric = header.alg?.startsWith('HS') ?? false;

      try {
        if (useDev) {
          const { payload } = await jwtVerify(token, devSecret!, {
            issuer: DEV_ISSUER,
            audience: config.SUPABASE_JWT_AUD,
            clockTolerance: 5,
          });
          return toClaims(payload);
        }

        const options = {
          audience: config.SUPABASE_JWT_AUD,
          clockTolerance: 5,
          ...(config.SUPABASE_JWT_ISSUER ? { issuer: config.SUPABASE_JWT_ISSUER } : {}),
        };

        if (useSymmetric) {
          if (!legacySecret) throw ApiError.unauthorized('Unsupported token.');
          const { payload } = await jwtVerify(token, legacySecret, {
            ...options,
            algorithms: ['HS256'],
          });
          return toClaims(payload);
        }

        if (!jwks) throw ApiError.unauthorized('Unsupported token.');
        const { payload } = await jwtVerify(token, jwks, {
          ...options,
          algorithms: ['RS256', 'ES256'],
        });
        return toClaims(payload);
      } catch (err) {
        if (err instanceof ApiError) throw err;
        throw ApiError.unauthorized();
      }
    },

    ...(devSecret
      ? {
          async mintDevToken(userId: string, email: string) {
            return new SignJWT({ role: 'authenticated', email })
              .setProtectedHeader({ alg: 'HS256' })
              .setSubject(userId)
              .setIssuer(DEV_ISSUER)
              .setAudience(config.SUPABASE_JWT_AUD)
              .setIssuedAt()
              .setExpirationTime('12h')
              .sign(devSecret);
          },
        }
      : {}),
  };
}
