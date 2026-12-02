# Database prefix setting and second test-server instance — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `NAVFARM_DB_PREFIX` decides every database name, so a second instance can run as `nf2_…` beside the old `nf_…` one.

**Architecture:** One module (`core/database/database-names.ts`) resolves all names from the environment at call time. The API, the scripts and the rebuild guard ask it instead of writing `nf_`.

**Tech Stack:** NestJS, Drizzle, mysql2, Jest, Nx.

**Spec:** `docs/superpowers/specs/2026-11-30-database-prefix-new-instance-design.md`

## Global Constraints

- Default prefix is `nf_`; with no setting, names are exactly as today.
- A prefix matches `^[a-z0-9]+_$`; anything else stops startup.
- `DATABASE_NAME` and `SYSTEM_TENANT_DATABASE` override the defaults but must begin with the prefix.
- Stay literal: `nf_portatestnavfarm` protection and `repair-protected-tenant-registry.ts`, `seed-kill-sheet-integration-fixture.ts`, `scripts/tmp-exp/`, root `scripts/*cccshow*`.
- The working tree holds uncommitted Monthly Ops work: do not touch, stage or revert those files.
- No commit or push until Rishi asks.
- No new failures in API typecheck or tests. Cap Jest workers (`--maxWorkers=2`).
- Never drop a database during verification.

## Review Focus

- `NAVFARM_DB_PREFIX=` (empty line in `.env`): behaves as unset.
- `NF2_`, `nf2`, `nf2-`: refused with a message naming the setting.
- Old `.env` copied into the new folder (`DATABASE_NAME=nf_master`, prefix `nf2_`): refused. The reverse (`nf2_master`, no prefix): refused.
- Env loaded after the module is imported: names still follow it.
- The existing `piggery_…` isolated mode keeps working: names beginning `piggery_` are exempt from the guard (builder's call, preserves today's behaviour).

---

### Task 1: Names resolve from the setting

**Files:**
- Modify: `apps/api/src/core/database/database-names.ts`, `core/database/database.module.ts`, `config/database.config.ts`, `scripts/bootstrap-database.ts`, `scripts/lib/rebuild-guards.ts`, `scripts/rebuild-demo.ts`, `scripts/setup-fresh-database.ts`, `apps/api/.env.example`
- Test: `apps/api/src/core/database/database-names.spec.ts` (new), `scripts/lib/rebuild-guards.spec.ts`

**Interfaces (all take `env: NodeJS.ProcessEnv = process.env`):**
- `navfarmDbPrefix(env): string`
- `masterDatabaseName(env): string` — `DATABASE_NAME` or `<prefix>master`, guarded
- `systemDatabaseName(env): string` — `SYSTEM_TENANT_DATABASE` or `<prefix>system`, guarded
- `tenantDatabaseName(code: string, env): string`
- Removed: `NAVFARM_DB_PREFIX`, `DEFAULT_MASTER_DATABASE`, `DEFAULT_SYSTEM_DATABASE`. `NEVER_DROP_DATABASES` and `RESERVED_TENANT_CODES` stay.

- [ ] **Step 1: Write the failing tests**

```ts
it('defaults to nf_', () => {
  expect([masterDatabaseName({}), systemDatabaseName({}), tenantDatabaseName('DevCo', {})])
    .toEqual(['nf_master', 'nf_system', 'nf_devco']);
  expect(navfarmDbPrefix({ NAVFARM_DB_PREFIX: '' })).toBe('nf_');
});
it('follows the prefix', () => {
  const env = { NAVFARM_DB_PREFIX: 'nf2_' };
  expect([masterDatabaseName(env), systemDatabaseName(env), tenantDatabaseName('devco', env)])
    .toEqual(['nf2_master', 'nf2_system', 'nf2_devco']);
});
it.each(['NF2_', 'nf2', 'nf2-', '_', 'nf 2_'])('refuses prefix %s', (p) => {
  expect(() => navfarmDbPrefix({ NAVFARM_DB_PREFIX: p })).toThrow('NAVFARM_DB_PREFIX');
});
it('refuses names outside the prefix', () => {
  expect(() => masterDatabaseName({ NAVFARM_DB_PREFIX: 'nf2_', DATABASE_NAME: 'nf_master' })).toThrow('DATABASE_NAME');
  expect(() => systemDatabaseName({ NAVFARM_DB_PREFIX: 'nf2_', SYSTEM_TENANT_DATABASE: 'nf_system' })).toThrow('SYSTEM_TENANT_DATABASE');
  expect(() => masterDatabaseName({ DATABASE_NAME: 'nf2_master' })).toThrow('DATABASE_NAME');
});
it('leaves the piggery isolated mode alone', () => {
  expect(masterDatabaseName({ DATABASE_NAME: 'piggery_master' })).toBe('piggery_master');
});
it('reads the environment when called', () => {
  process.env.NAVFARM_DB_PREFIX = 'nf2_';      // restore in finally
  expect(tenantDatabaseName('devco')).toBe('nf2_devco');
});
```

In `rebuild-guards.spec.ts`:

```ts
it('under nf2_, drops only nf2_ databases', () => {
  const env = { ...local, NAVFARM_DB_PREFIX: 'nf2_' };
  expect(() => assertSafeRebuildTarget(env, ['nf2_devco'])).not.toThrow();
  expect(() => assertSafeRebuildTarget(env, ['nf_devco'])).toThrow('Refusing to drop nf_devco');
});
```

- [ ] **Step 2: Run, expect FAIL** — `pnpm nx test api --testPathPatterns="database-names|rebuild-guards" --maxWorkers=2`
- [ ] **Step 3: Implement** the interfaces; switch the listed consumers to them. `database.config.ts` uses `masterDatabaseName()` (today it falls back to `navfarm_db`). The demo tenant default is `tenantDatabaseName('devco')`. Document the setting in `.env.example`.
- [ ] **Step 4: Run, expect PASS** (same command)

### Task 2: No script writes `nf_` itself

**Files:**
- Modify: every file under `apps/api/src/scripts/` with a literal fallback or `nf_${…}`, and `apps/api/drizzle.master.config.ts`
- Test: `apps/api/src/core/database/database-literals.spec.ts` (new)

**Interfaces:** Consumes Task 1's functions.

- [ ] **Step 1: Write the failing test** — read every `.ts` under `src/scripts` (minus the stay-literal list), strip comments, and assert no match for `/['"`]nf_(master|system|devco|ccc)['"`]|nf_\$\{|'navfarm_master'|'tenant_system'/`. The failure lists `file:line`.
- [ ] **Step 2: Run, expect FAIL** — `pnpm nx test api --testPathPatterns=database-literals --maxWorkers=2`
- [ ] **Step 3: Replace** each hit: master → `masterDatabaseName()`, system → `systemDatabaseName()`, tenant → `tenantDatabaseName(code)`. Existing env and `--database` overrides keep precedence. `seed-demo.ts` builds all targets this way. `DATABASE` values written inside user messages use the resolved name.
- [ ] **Step 4: Run, expect PASS**; then `pnpm nx typecheck api` and `pnpm nx test api --maxWorkers=2`, no new failures against a baseline measured before Task 1.

### Task 3: Prove it on local MySQL

- [ ] **Step 1:** Record `SHOW DATABASES` and, for `nf_master` and `nf_devco`, `information_schema.tables` names with `CREATE_TIME`, plus `CHECKSUM TABLE nf_master.tenant_master`.
- [ ] **Step 2:** With `NAVFARM_DB_PREFIX=nf2_ DATABASE_NAME=nf2_master SYSTEM_TENANT_DATABASE=nf2_system` on each command: `db-bootstrap`, `db-seed-demo` (never `--fresh`), `db-migrate-all-tenants`. Expected: no FAILED line.
- [ ] **Step 3:** Start the built API with those variables on a spare port, sign up one tenant through the API, expect `nf2_<code>` and a `db_name` row in `nf2_master.tenant_master`.
- [ ] **Step 4:** Repeat Step 1. Expected: the `nf_` readings are identical; only `nf2_` databases are new.
- [ ] **Step 5:** With `NAVFARM_DB_PREFIX=nf2_` and the local `.env`'s `DATABASE_NAME=nf_master`, start the API. Expected: it stops naming `DATABASE_NAME`.

Leave the local `nf2_` databases in place and ask Rishi before dropping them.

### Task 4: Server runbook

**Files:** Create `docs/RELEASE-2026-11-30-test-server-new-instance.md`

- [ ] **Step 1:** Write Windows `cmd` steps for the spec's "Server setup", in order: back up every `nf_` database to `C:\navfarm-backups`; pull in `C:\Users\rishi.gurung\Desktop\ins2\navfarm`; `pnpm install --frozen-lockfile`; both env files; create `C:\navfarm-data2\{uploads,logs}`; stop old services and `sc config <name> start= demand`; build; `db-bootstrap`; `db-seed-demo`; NSSM `NAVFarm2-API` (depends `MySQL84`) and `NAVFarm2-Web` (depends `NAVFarm2-API`); health checks on 2877, 3002 and the public URL; rollback.
- [ ] **Step 2:** State the warnings: never `pnpm seed`, `seed:*`, `--fresh` or `web:start` on the server; leave `DEMO_TENANT_DATABASE`, `DEV_TENANT_DATABASE` and `TENANT_DB_NAME` unset.
- [ ] **Step 3:** Check every nx target and script named exists in `apps/api/package.json`.
