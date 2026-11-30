/**
 * Every NAVFarm database carries the `nf_` prefix: `nf_master`, `nf_system`,
 * and `nf_<tenant code>` for each tenant (Rishi, 2026-09-24).
 *
 * The test RDP server's MySQL is shared with another application, and the old
 * names — `navfarm_master`, `tenant_system`, `tenant_<code>` — said nothing
 * about whose they were; `tenant_` in particular is a prefix any multi-tenant
 * app might reach for. One prefix makes NAVFarm's databases recognisable at a
 * glance and gives the rebuild a pattern it can drop without touching anyone
 * else's.
 *
 * `NAVFARM_DB_PREFIX` replaces `nf_` so a second instance can run beside the
 * first on one MySQL (`nf2_`, Rishi 2026-11-30). Everything is resolved when
 * asked, not at import, because `.env` may be loaded after this module.
 *
 * Lowercase deliberately. MySQL on Windows stores database names lowercased by
 * default and on Linux keeps them as written, so an uppercase `NF_` would read
 * differently depending on which server it landed on.
 *
 * The system tenant's code is `system`, so `nf_system` is simply that tenant's
 * `nf_<code>`. The master database is not a tenant, which is why `master` is
 * reserved: a tenant signed up with that code would be handed `nf_master`.
 */
export const DB_PREFIX_ENV = 'NAVFARM_DB_PREFIX';
const DEFAULT_DB_PREFIX = 'nf_';
/** The older isolated naming mode of setup-fresh-database.ts, outside the prefix. */
const ISOLATED_MODE_PREFIX = 'piggery_';

/** Databases that must never be removed by any demo reset or seed command. */
export const NEVER_DROP_DATABASES = ['nf_portatestnavfarm'] as const;

/** Tenant codes whose database name would collide with a non-tenant database. */
export const RESERVED_TENANT_CODES = ['master'];

export function navfarmDbPrefix(env: NodeJS.ProcessEnv = process.env): string {
  const prefix = env[DB_PREFIX_ENV] || DEFAULT_DB_PREFIX;
  if (!/^[a-z0-9]+_$/.test(prefix)) {
    throw new Error(`${DB_PREFIX_ENV} must be lowercase letters or digits ending in "_" (got "${prefix}").`);
  }
  return prefix;
}

/**
 * An override that does not carry the prefix is refused: it is what an old
 * `.env` copied into a new instance looks like, and it would point the new
 * instance at the old instance's databases.
 */
function overridableName(variable: string, suffix: string, env: NodeJS.ProcessEnv): string {
  const prefix = navfarmDbPrefix(env);
  const name = env[variable];
  if (!name) return `${prefix}${suffix}`;
  if (!name.startsWith(prefix) && !name.startsWith(ISOLATED_MODE_PREFIX)) {
    throw new Error(`${variable}="${name}" does not begin with the database prefix "${prefix}" (${DB_PREFIX_ENV}).`);
  }
  return name;
}

/**
 * Under a prefix other than the default, another instance shares this MySQL, so
 * a database named by a registry row, a file or an override must carry ours.
 * With the default prefix nothing is checked: older registry rows keep working.
 */
export function assertOwnDatabase(database: string, context: string, env: NodeJS.ProcessEnv = process.env): void {
  const prefix = navfarmDbPrefix(env);
  if (prefix === DEFAULT_DB_PREFIX) return;
  if (!(database ?? '').toLowerCase().startsWith(prefix)) {
    throw new Error(`Refusing database "${database}" (${context}): it does not begin with "${prefix}" (${DB_PREFIX_ENV}).`);
  }
}

/** Variables the scripts accept to name one database directly. */
const DATABASE_OVERRIDES = [
  'DEV_TENANT_DATABASE', 'DEMO_TENANT_DATABASE', 'TENANT_DB_NAME', 'TENANT_DB', 'DATABASE_NAME_TENANT',
  'RESEED_SERIES_TENANT_DB',
];

export function assertOverridesMatchPrefix(env: NodeJS.ProcessEnv = process.env): void {
  for (const variable of DATABASE_OVERRIDES) {
    const database = env[variable];
    if (database) assertOwnDatabase(database, variable, env);
  }
}

export function masterDatabaseName(env: NodeJS.ProcessEnv = process.env): string {
  return overridableName('DATABASE_NAME', 'master', env);
}

export function systemDatabaseName(env: NodeJS.ProcessEnv = process.env): string {
  return overridableName('SYSTEM_TENANT_DATABASE', 'system', env);
}

/** The database a tenant with this code lives in, for a tenant being created now. */
export function tenantDatabaseName(tenantCode: string, env: NodeJS.ProcessEnv = process.env): string {
  return `${navfarmDbPrefix(env)}${tenantCode.toLowerCase()}`;
}

// Scripts read these as `process.env.X || tenantDatabaseName(...)`, which never
// reaches a function here when X is set, so they are checked on import. Scripts
// load .env before importing.
assertOverridesMatchPrefix();
