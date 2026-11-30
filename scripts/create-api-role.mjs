// Creates (or resets) the login role the API connects as on a hosted
// Supabase project. Supabase manages `authenticator`'s password itself, so we
// cannot log in as it; `ski_api` takes its place with the same shape:
//
//   - LOGIN NOINHERIT: it can connect, but holds no privileges of its own.
//   - Member of anon/authenticated: every request does SET LOCAL ROLE to one.
//   - No BYPASSRLS, owns nothing: scripts/verify-rls.mjs checks both.
//
// Idempotent. Takes its password from API_DB_PASSWORD, which must match the
// one in DATABASE_URL.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { withAdmin } from './db.mjs';

/**
 * The SCRAM-SHA-256 verifier Postgres would store for `password`. Sending
 * this instead of the password keeps the password out of the server's
 * statement logs (Supabase logs DDL) -- Postgres stores a verifier as given.
 */
function scramVerifier(password) {
  const iterations = 4096;
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(password.normalize('NFKC'), salt, iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  const b64 = (buf) => buf.toString('base64');
  return `SCRAM-SHA-256$${iterations}:${b64(salt)}$${b64(storedKey)}:${b64(serverKey)}`;
}

const ROLE = 'ski_api';
const password = process.env.API_DB_PASSWORD ?? '';
if (password.length < 24) {
  throw new Error('Set API_DB_PASSWORD (24+ random characters) before creating the API role.');
}
if (!process.env.DATABASE_CA_CERT) {
  // Even hashed, credentials should not cross the network in plain text.
  throw new Error('Set DATABASE_CA_CERT first so the password only travels over verified TLS.');
}

await withAdmin(async (client) => {
  const attrs = 'login noinherit nosuperuser nocreatedb nocreaterole nobypassrls noreplication';
  const literal = client.escapeLiteral(scramVerifier(password));

  await client.query('begin');
  try {
    const { rowCount } = await client.query('select 1 from pg_roles where rolname = $1', [ROLE]);
    await client.query(
      rowCount
        ? `alter role ${ROLE} with ${attrs} password ${literal}`
        : `create role ${ROLE} with ${attrs} password ${literal}`,
    );
    await client.query(`grant anon, authenticated to ${ROLE}`);
    // Bounded so a runaway deploy cannot exhaust the project's connections.
    await client.query(`alter role ${ROLE} connection limit 60`);
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
  console.log(`role ${ROLE} is ready`);
});
