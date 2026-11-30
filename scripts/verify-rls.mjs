// Asserts the security posture the migrations depend on. Run it in CI and
// after any schema change: the RLS design in supabase/migrations/0006 has a
// written assumption that the API's login role can never bypass a policy, and
// this is what checks that the assumption still holds.
import { withAdmin } from './db.mjs';

function apiRoleName() {
  try {
    const user = decodeURIComponent(new URL(process.env.DATABASE_URL ?? '').username);
    return user.split('.')[0] || 'authenticator';
  } catch {
    return 'authenticator';
  }
}

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

await withAdmin(async (client) => {
  const q = (sql, params) => client.query(sql, params).then((r) => r.rows);

  // 1. The role the API logs in as must be powerless on its own. Locally
  //    that is `authenticator`; on hosted Supabase, `ski_api` (see
  //    scripts/create-api-role.mjs). Supavisor spells it `<role>.<ref>`.
  const apiRole = apiRoleName();
  const [role] = await q(
    `select rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
       from pg_roles where rolname = $1`,
    [apiRole],
  );
  check(role, `role "${apiRole}" does not exist`);
  if (role) {
    check(!role.rolsuper, `${apiRole} is a superuser`);
    check(!role.rolbypassrls, `${apiRole} has BYPASSRLS`);
    check(!role.rolcreatedb, `${apiRole} can create databases`);
    check(!role.rolcreaterole, `${apiRole} can create roles`);
  }

  // 2. It must not own anything, or it would be exempt from its own policies.
  const owned = await q(
    `select c.relname from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       join pg_roles r on r.oid = c.relowner
      where n.nspname in ('public', 'app') and r.rolname in ($1, 'authenticated', 'anon')`,
    [apiRole],
  );
  check(owned.length === 0, `client roles own objects: ${owned.map((o) => o.relname).join(', ')}`);

  // 3. Every base table in public must have RLS switched on.
  const unprotected = await q(
    `select c.relname from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
        and c.relname not in ('spatial_ref_sys')`,
  );
  check(
    unprotected.length === 0,
    `tables without RLS: ${unprotected.map((t) => t.relname).join(', ')}`,
  );

  // 4. And at least one policy, or RLS just denies everything silently.
  const policyless = await q(
    `select c.relname from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
        and not exists (select 1 from pg_policy p where p.polrelid = c.oid)`,
  );
  check(
    policyless.length === 0,
    `tables with RLS but no policy: ${policyless.map((t) => t.relname).join(', ')}`,
  );

  // 5. Nothing of ours in public may be granted to PUBLIC. PostGIS installs
  //    its own metadata views there and grants them world-readable; those are
  //    reference data with no user content in them.
  const POSTGIS_OBJECTS = ['spatial_ref_sys', 'geography_columns', 'geometry_columns'];
  const worldGrants = await q(
    `select table_name, privilege_type from information_schema.role_table_grants
      where table_schema = 'public' and grantee = 'PUBLIC'
        and table_name <> all($1::text[])`,
    [POSTGIS_OBJECTS],
  );
  check(
    worldGrants.length === 0,
    `grants to PUBLIC: ${worldGrants.map((g) => `${g.table_name}:${g.privilege_type}`).join(', ')}`,
  );

  // 6. The anonymous role sees reference data and nothing else. Everything
  //    user-generated -- profiles, socials, events, positions -- requires a
  //    token before a policy is even consulted.
  const ANON_READABLE = ['resorts'];
  const anonReads = await q(
    `select distinct table_name from information_schema.role_table_grants
      where table_schema = 'public' and grantee = 'anon' and privilege_type = 'SELECT'
        and table_name <> all($1::text[])`,
    [ANON_READABLE],
  );
  check(
    anonReads.length === 0,
    `anon can read more than reference data: ${anonReads.map((t) => t.table_name).join(', ')}`,
  );

  // 6b. `deleted_at` is writable by its owner but must never be selectable:
  //     whether an account was deleted is nobody else's business.
  const deletedAtReadable = await q(
    `select grantee from information_schema.column_privileges
      where table_schema = 'public' and table_name = 'profiles'
        and column_name = 'deleted_at' and privilege_type = 'SELECT'
        and grantee in ('anon', 'authenticated')`,
  );
  check(deletedAtReadable.length === 0, 'profiles.deleted_at is readable by a client role');

  // 7. anon must be read-only.
  const anonWrites = await q(
    `select table_name, privilege_type from information_schema.role_table_grants
      where table_schema = 'public' and grantee = 'anon'
        and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')`,
  );
  check(
    anonWrites.length === 0,
    `anon can write: ${anonWrites.map((g) => `${g.table_name}:${g.privilege_type}`).join(', ')}`,
  );

  // 8. SECURITY DEFINER functions must pin search_path, or a caller can
  //    shadow the objects they reference.
  const looseDefiners = await q(
    `select p.proname, n.nspname
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.prosecdef and n.nspname in ('public', 'app')
        and (p.proconfig is null or not exists (
              select 1 from unnest(p.proconfig) c where c like 'search_path=%'))`,
  );
  check(
    looseDefiners.length === 0,
    `SECURITY DEFINER without search_path: ${looseDefiners
      .map((f) => `${f.nspname}.${f.proname}`)
      .join(', ')}`,
  );

  // 9. The `app` schema is internal. Only a named allow-list may be executed
  //    by a client role, and nothing on that list takes a user id -- every
  //    entry is either about auth.uid(), a setting, or a trigger function.
  //
  //    This exists because the predicates originally took a user id and were
  //    executable by anyone, which turned them into an oracle:
  //    app.is_near_resort(<anyone>, <resort>) located any user. Note the use
  //    of has_function_privilege(): it accounts for privileges inherited from
  //    PUBLIC, which a query against information_schema does not.
  const CLIENT_CALLABLE = new Set([
    // self-scoped predicates
    'my_presence', 'viewer_is_near', 'viewer_in_region', 'viewer_is_member',
    'viewer_is_reachable', 'viewer_is_blocked_with', 'viewer_blocked_by',
    'viewer_can_see_event_pii', 'viewer_shares_revealed_event',
    // settings and pure helpers
    'host_requires_presence', 'join_requires_presence', 'skill_rank',
    'is_valid_timezone', 'is_authenticated', 'max_plausible_kmh', 'location_max_accuracy_m',
    'open_event_count', 'blur_point', 'consume_rate_limit',
    // trigger functions (firing a trigger checks the writer's EXECUTE right)
    'touch_updated_at', 'events_before_write', 'events_after_insert',
    'participants_before_write', 'participants_after_write',
    'user_locations_before_write',
  ]);

  const callable = await q(
    `select distinct p.proname
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app'
        and (has_function_privilege('authenticated', p.oid, 'EXECUTE')
             or has_function_privilege('anon', p.oid, 'EXECUTE'))`,
  );
  const unexpected = callable.map((f) => f.proname).filter((name) => !CLIENT_CALLABLE.has(name));
  check(
    unexpected.length === 0,
    `app functions a client role can execute but should not: ${unexpected.join(', ')}. ` +
      'If one is genuinely needed, it must not accept a user id -- wrap it so it ' +
      'only ever answers about auth.uid(), then add it to CLIENT_CALLABLE.',
  );

  // 9b. Named explicitly as well, because these are the ones that leak if the
  //     allow-list above is ever loosened without thinking.
  const ORACLES = [
    'presence_of', 'is_near_resort', 'is_in_resort_region', 'is_event_member',
    'is_reachable', 'is_blocked', 'has_blocked', 'can_see_event_pii',
    'shares_revealed_event', 'event_reveal_open',
  ];
  const reachable = await q(
    `select p.proname
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname = any($1::text[])
        and (has_function_privilege('authenticated', p.oid, 'EXECUTE')
             or has_function_privilege('anon', p.oid, 'EXECUTE')
             or has_function_privilege('public', p.oid, 'EXECUTE'))`,
    [ORACLES],
  );
  check(
    reachable.length === 0,
    `these answer questions about OTHER users and must stay internal: ${reachable
      .map((f) => f.proname)
      .join(', ')}`,
  );

  // 10. Both geofences must be on. Turning one off is a deliberate local
  //     convenience, never something that should reach a deployed database.
  const [fences] = await q(
    'select app.join_requires_presence() as join_fence, app.host_requires_presence() as host_fence',
  );
  check(fences?.join_fence === true, 'app.join_requires_presence() is off: anyone can RSVP anywhere');
  check(fences?.host_fence === true, 'app.host_requires_presence() is off: anyone can post anywhere');
});

if (failures.length > 0) {
  console.error('RLS verification failed:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('RLS verification passed');
