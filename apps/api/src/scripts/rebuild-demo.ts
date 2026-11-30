/**
 * The one command that rebuilds the NAVFarm demo from empty: platform +
 * tenant schema, every master, then the operational chapters (Task 2) posted
 * through the app's own services. Read-only by default — it only prints the
 * databases it would drop and the ordered command list; nothing is dropped,
 * migrated or seeded until --apply is passed.
 *
 * The ordered chain mirrors seed-demo.ts's master-data path but as standalone
 * scripts run one at a time, so a bad step stops the whole rebuild instead of
 * a one-shot process quietly finishing degraded. Operational seeding
 * (seed-piggery-complete-data.ts, seed-demo-full-coverage.ts, the operational
 * parts of seed-demo-gaps.ts, probe-farm-scope-users.ts, and every repair
 * script) is deliberately excluded — Phase 3 posts operational rows through
 * demo-chapters.ts (Task 2), never by raw insert.
 *
 *   pnpm nx run api:db-rebuild-demo                             # print the plan only
 *   pnpm nx run api:db-rebuild-demo -- --apply                  # rebuild for real
 *   pnpm nx run api:db-rebuild-demo -- --apply --skip-reset     # reseed masters onto the existing schema
 *   pnpm nx run api:db-rebuild-demo -- --apply --chapters-only  # only re-post the demo chapters
 *   pnpm nx run api:db-rebuild-demo -- --apply --volume=light   # rebuild with the small dataset
 *   pnpm nx run api:db-rebuild-demo -- --apply --preset=small   # two farms, light volume
 *   pnpm nx run api:db-reset-seed                               # the same, as the one-command reset (also `pnpm seed`)
 *   pnpm nx run api:db-rebuild-demo -- --apply --preset=project-full # the whole project: 12 items, a GRN of stock and 20 animals, a batch, two parities for 14 sows, semen, AI, litters, gilts, monthly runs, checked (pnpm seed:project)
 *   pnpm nx run api:db-rebuild-demo -- --apply --preset=recon-five # every master, the project chart and 12 items, 3 GRNs (feed, medicine, 5 animals) and nothing else, reconciled to zero (pnpm seed:recon)
 *   pnpm nx run api:db-rebuild-demo -- --apply --preset=costing-conv # two culled sows converted to inventory with Finance approval (a loss and a gain), checked (pnpm seed:costing-conv)
 *   pnpm nx run api:db-rebuild-demo -- --apply --preset=costing-freq # quarterly, monthly (actual days, auto-post) and yearly items driven by the scheduler's own pass, checked (pnpm seed:costing-freq)
 *   pnpm nx run api:db-rebuild-demo -- --apply --preset=costing-fv # two gilts costed by fair value (loss, gain, reversal), checked (pnpm seed:costing-fv)
 *   pnpm nx run api:db-rebuild-demo -- --apply --preset=costing-two # the smallest costing seed: a sow and a boar, six months, checked (pnpm seed:costing-two)
 *   pnpm nx run api:db-rebuild-demo -- --apply --preset=costing # the costing seed: 62-day history, imported + local herd, costing profiles (pnpm seed:costing)
 */
import { execFileSync } from 'node:child_process';
import * as mysql from 'mysql2/promise';
import { assertSafeRebuildTarget, parseRebuildArgs } from './lib/rebuild-guards';
import { DEFAULT_MASTER_DATABASE, DEFAULT_SYSTEM_DATABASE, NAVFARM_DB_PREFIX, NEVER_DROP_DATABASES } from '../core/database/database-names';

const host = process.env.DATABASE_HOST || '127.0.0.1';
const port = Number(process.env.DATABASE_PORT || 3306);
const user = process.env.DATABASE_USERNAME || 'root';
const password = process.env.DATABASE_PASSWORD || '';
const ssl = process.env.DATABASE_SSL === 'true'
  ? { minVersion: 'TLSv1.2' as const, rejectUnauthorized: true }
  : undefined;

export interface Step {
  label: string;
  script: string;
  args: string[];
}

// setup-fresh-database.ts drops and recreates nf_master/nf_system,
// then bootstraps them, but never provisions a dev tenant — that is what the
// rest of this chain does.
export const RESET_STEP: Step = { label: 'Drop and rebuild schema + platform masters', script: 'setup-fresh-database.ts', args: [] };

// Master-only path, in the order db-seed-demo builds them, minus everything
// that seed-demo.ts does inline and minus every operational stage.
// seed-company-master-templates.ts fills a gap seed-demo.ts does NOT have:
// seed-demo.ts's own adoptCompanyTemplates runs copyCompanyMasterTemplates
// after seedDevTenant, and seed-dev-tenant.ts raw-inserts the company without
// ever calling it, so this step must run here too — right after the tenant
// and its tenant-scope masters exist (seed-dev-tenant.ts, migrate-all-tenants.ts,
// seed-system-master-data.ts, seed-activity-master.ts all only add tenant- or
// already-company-scoped rows, never remove or add to no_series after
// this point) and before the farm-data loaders, which switch off the
// synthetic company-scoped rows this step creates.
// seed-farm-locations.ts / seed-farm-masters.ts overwrite the synthetic demo
// farm with Triple C's submitted templates and are not part of seed-demo.ts
// at all, but the client's real data is the source of truth for masters now,
// so they belong in every rebuild regardless. stamp-master-nob-lob.ts and
// align-production-permissions.ts are the two alignment passes seed-demo.ts
// runs (the first inline, as its own last stage) that touch masters only,
// never operational rows.
export const MASTER_STEPS: Step[] = [
  { label: 'Dev tenant, companies, users, starter masters', script: 'seed-dev-tenant.ts', args: [] },
  { label: 'Apply pending tenant-schema migrations', script: 'migrate-all-tenants.ts', args: [] },
  { label: 'System reference masters (UOM, species, ...)', script: 'seed-system-master-data.ts', args: [] },
  { label: 'Standard activity master catalog', script: 'seed-activity-master.ts', args: [] },
  { label: "Adopt tenant master templates into Triple C (no_series etc.)", script: 'seed-company-master-templates.ts', args: ['--apply'] },
  // reason_master is empty on a fresh tenant: nothing else in the chain seeds it, and mortality, disposal,
  // transfer and adjustment entries all pick a reason from it. The 57 documented rows go in per company.
  { label: 'Documented reasons (mortality, disposal, transfer, adjustment ...)', script: 'seed-documented-reasons.ts', args: ['--apply'] },
  // Accounting periods (12 months from April) and posting groups built from the starter chart: both masters are new with migrations 0250 and 0252, so they come after migrate-all-tenants and the starter chart.
  { label: 'Accounting periods (Apr 2026 - Mar 2027) and posting groups', script: 'seed-accounting-periods-posting-groups.ts', args: ['--apply'] },
  { label: "Triple C's real farms and locations", script: 'seed-farm-locations.ts', args: ['--apply'] },
  { label: "Triple C's real resource and breed masters", script: 'seed-farm-masters.ts', args: ['--apply'] },
  // The demo item catalog (feed/vaccine/medicine/bio items) must exist before
  // the nine-farm lifecycles: seed-nine-farm-demo.ts refuses to seed a
  // lifecycle whose feed items are missing. It once pulled these rows from
  // seed-piggery-complete-data.ts — the old two-company placeholder seed the
  // rebuild excludes — so the chain as first committed could never run clean
  // from empty.
  { label: "Demo item catalog for Triple C's company scope", script: 'seed-demo-item-catalog.ts', args: ['--apply'] },
  // The nine-farm demo master set (decision of 2026-09-15). It sits here, and
  // nowhere else, for three reasons. It reuses MUL100 and POR100 by id, so it
  // must follow seed-farm-locations.ts; it copies its tenant/company/NOB/LOB
  // scope from the company-scoped locations those two steps establish, and
  // seed-farm-masters.ts switches off every breed that is not in its own seed
  // list — running before it would have that step deactivate the nine farms'
  // breeds the moment they were created. It must also precede the two
  // alignment passes below, which are what stamp NOB/LOB on, and grant
  // PRODUCTION permissions over, the masters it adds.
  //
  // Retired from the active chain (plan 2026-09-30, Task 3): the demo matrix
  // is now the four-farm feed fixture, and this script's one-silo-per-shed
  // shape is what Task 4 removes from the operational chapters. It remains in
  // the repo — it is the only seeder of the Triple C submitted farm data —
  // run it directly via db-seed-nine-farm-demo when that data is wanted.
  // { label: 'Nine-farm demo masters (farms, sheds/pens/silos, stages, breeds, lifecycles, logins)', script: 'seed-nine-farm-demo.ts', args: ['--apply'] },
  // The four-farm replacement: topology comes from the validated fixture
  // (1:1, shared-silo, many-to-many, mixed), locations go through the
  // LOCATION series, and the silo_shed_link graph is written after every
  // location exists. Sits in the same slot as the step it replaces — after
  // the farms/locations/breeds steps establish company scope, before the
  // NOB/LOB and permission alignment passes stamp what it added.
  { label: 'Four-farm feed demo masters (validated fixture: farms, sheds/pens/silos, silo_shed_link)', script: 'seed-four-farm-feed-demo.ts', args: ['--apply'] },
  { label: 'Stamp NOB/LOB on every master', script: 'stamp-master-nob-lob.ts', args: ['--apply'] },
  { label: 'Align PRODUCTION role permissions', script: 'align-production-permissions.ts', args: ['--apply'] },
];

// Task 2. Does not exist yet at the time this orchestrator was written —
// referenced here so the plan is complete; --apply will fail at this step
// until it lands.
// --force-on-existing: the guard inside demo-chapters.ts refuses to post when
// batch_header already holds rows. That is the right refusal for a bare run of
// the chapter script, but inside the orchestrator an earlier --apply that died
// mid-chapters (the item-catalog gap it once had) leaves exactly that state,
// and the chapters themselves are resume-safe — each document is located by
// its DEMO reference and skipped if already posted. Force is therefore always
// correct here; the guard's value is preserved for direct invocations.
const CHAPTERS_STEP: Step = { label: 'Post demo operational chapters (Task 2)', script: 'demo-chapters.ts', args: ['--apply', '--force-on-existing'] };

/**
 * The small preset (`--preset=small`, `pnpm seed`): the two real Triple C farms the chapters are
 * written around, at the light volume, with their stock and registered animals but no batches or
 * schedulers. The four-farm feed fixture is swapped for the role-structured
 * sheds those chapters need (gilt, dry sow, farrowing, weaner, grower, finisher, boar houses with
 * silos, pens and lifecycle stages), restricted to these farms through DEMO_FARMS.
 */
export const SMALL_PRESET = { farms: 'MUL100,POR100', volume: 'light' } as const;
/** pnpm seed rebuilds only the reviewed Porta master sources. */
export const PORTA_PRESET = { farm: 'PORTA' } as const;
const FOUR_FARM_STEP_SCRIPT = 'seed-four-farm-feed-demo.ts';
const PORTA_LIFECYCLE_STEP: Step = { label: "Porta's source breed lifecycle stages and feed references", script: 'seed-porta-breed-lifecycles.ts', args: ['--apply'] };
const PORTA_DEVICE_STEP: Step = { label: "Porta's device-entered animals and operational records", script: 'seed-porta-device-data.ts', args: ['--apply'] };
const PORTA_FEED_STEP: Step = { label: "Porta's feed forecast topology, stock, mill and BIN fixture", script: 'seed-porta-feed-planning-data.ts', args: ['--apply'] };
const PORTA_REQUISITION_HISTORY_STEP: Step = { label: "Porta's batch-based historical feed requisitions", script: 'seed-porta-requisition-history.ts', args: ['--apply'] };
const SMALL_FARM_STEP: Step = { label: 'Role-structured sheds, silos, breeds and lifecycles for the small preset farms', script: 'seed-nine-farm-demo.ts', args: ['--apply'] };

/**
 * The full preset (`--preset=full`, `pnpm seed:full`): every master, then every operational chapter on all
 * nine Triple C farms, then the reconciliation. The operational chapters (batches, daily entries, breeding,
 * harvests, batch and stock transfers, mortality) are written around the nine-farm topology, so this swaps the
 * four-farm feed fixture for the nine-farm masters and, as its last step, runs verify-demo-flow.ts, which reads
 * MySQL and fails the run if the batch, inventory, transfer and output tables do not agree with one another.
 */
/**
 * The lean preset (`--preset=lean`, `pnpm seed:lean`): the whole flow on the smallest data that still shows it —
 * two Animal Wise and two Batch Wise batches on MUL100 (its sow herd and a group split out for service; a weaner
 * batch and the one litter's piglet lot), POR100 only as a stocked store for the transfers. Same masters as the
 * small preset (the two real farms), the same chapters as the full one with `--lean`, and the same
 * reconciliation at the end.
 */
const FULL_FARM_STEP: Step = { label: 'Nine-farm demo masters (farms, sheds/pens/silos, stages, breeds, lifecycles, logins)', script: 'seed-nine-farm-demo.ts', args: ['--apply'] };
const PROJECT_FULL_VERIFY_STEP: Step = { label: 'Check the whole project: every figure read back from MySQL against its own arithmetic', script: 'verify-project-full.ts', args: [] };
const COSTING_CONV_VERIFY_STEP: Step = { label: 'Check the FA to inventory conversion: every case read back from MySQL against its own arithmetic', script: 'verify-costing-conv.ts', args: [] };
const COSTING_FREQ_VERIFY_STEP: Step = { label: 'Check the frequencies, day basis, auto-post and scheduler: every case read back from MySQL against its own arithmetic', script: 'verify-costing-freq.ts', args: [] };
const COSTING_FV_VERIFY_STEP: Step = { label: 'Check the fair value costing: every case read back from MySQL against its own arithmetic', script: 'verify-costing-fv.ts', args: [] };
const COSTING_TWO_VERIFY_STEP: Step = { label: 'Check the two-animal costing: every case read back from MySQL against its own arithmetic', script: 'verify-costing-two.ts', args: [] };
const COSTING_TEST_VERIFY_STEP: Step = { label: 'Check the costing test: every case read back from MySQL against its own arithmetic', script: 'verify-costing-test.ts', args: [] };
const RECON_FIVE_VERIFY_STEP: Step = { label: 'Reconcile: every journal balanced, trial balance 0, inventory and bio-asset ledgers equal to the GL', script: 'verify-recon-five.ts', args: [] };
const VERIFY_STEP: Step = { label: 'Reconcile batches, inventory, transfers and outputs against each other', script: 'verify-demo-flow.ts', args: [] };

/**
 * The ledger-check preset (`pnpm seed:ledger-check`): the whole lean flow, then the costing test (4 sows and 4 boars lived day by day, their
 * costing start dates assigned), then one posting of every Entry Type / Transaction Type pair, and three read-backs from MySQL. It is what to
 * seed when the Inventory Ledger, the Bio Asset Ledger and the costing are to be checked by hand: docs/MANUAL-CHECK-LEDGERS-AND-COSTING.md.
 * Chapters 16 and 17 are on-demand chapters that add to a tenant that already has batches, so they run as steps of their own after the
 * lean chapters; `--costing-test` brings the costing prices and the item costing terms chapter 16 relies on (the lean chapters make none). The costing runs themselves are left for the person checking to calculate and post.
 */
const COSTING_TEST_CHAPTER_STEP: Step = { label: 'Costing test: 4 sows and 4 boars in 2 batches, lived day by day (chapter 16)', script: 'demo-chapters.ts', args: ['--apply', '--force-on-existing', '--costing-test', '--lean', '--volume=costing'] };
const LEDGER_TYPES_CHAPTER_STEP: Step = { label: 'One posting of every Entry Type / Transaction Type pair (chapter 17)', script: 'demo-chapters.ts', args: ['--apply', '--force-on-existing', '--chapter=17-ledger-types', '--lean'] };
const COSTING_TEST_SHARED_VERIFY_STEP: Step = { label: 'Check the costing test against the ledgers (beside the lean demo herd)', script: 'verify-costing-test.ts', args: ['--shared-tenant'] };
const LEDGER_TYPES_VERIFY_STEP: Step = { label: 'Check every Entry Type / Transaction Type pair in both ledgers, read back from MySQL', script: 'verify-ledger-types.ts', args: [] };

export function buildPlan(opts: { chaptersOnly: boolean; skipReset: boolean; volume?: string; preset?: string }): Step[] {
  if (opts.preset === 'porta') {
    if (opts.chaptersOnly) return [];
    const steps: Step[] = [];
    if (!opts.skipReset) steps.push(RESET_STEP);
    // The Porta preset is workbook-backed master data only. The item catalog
    // is a fixed demo fixture and has no source row in the supplied workbooks,
    // so it must not be part of `pnpm seed`.
    const portaMasters = MASTER_STEPS.filter((step) =>
      step.script !== FOUR_FARM_STEP_SCRIPT && step.script !== 'seed-demo-item-catalog.ts');
    const alignIndex = portaMasters.findIndex((step) => step.script === 'stamp-master-nob-lob.ts');
    portaMasters.splice(alignIndex < 0 ? portaMasters.length : alignIndex, 0, PORTA_LIFECYCLE_STEP);
    const lifecycleIndex = portaMasters.findIndex((step) => step.script === PORTA_LIFECYCLE_STEP.script);
    portaMasters.splice(lifecycleIndex + 1, 0, PORTA_DEVICE_STEP);
    const deviceIndex = portaMasters.findIndex((step) => step.script === PORTA_DEVICE_STEP.script);
    portaMasters.splice(deviceIndex + 1, 0, PORTA_FEED_STEP);
    const feedIndex = portaMasters.findIndex((step) => step.script === PORTA_FEED_STEP.script);
    portaMasters.splice(feedIndex + 1, 0, PORTA_REQUISITION_HISTORY_STEP);
    steps.push(...portaMasters);
    return steps;
  }
  // --volume=<full|standard|light> sizes the chapters' data; left out, the chapters use their own default.
  // The small preset seeds no batches or schedulers (`--no-batches`): the person using the app creates them.
  const extra = [
    ...(opts.volume ? [`--volume=${opts.volume}`] : []),
    ...(opts.preset === 'small' ? ['--no-batches'] : []),
    ...(opts.preset === 'lean' || opts.preset === 'ledger-check' ? ['--lean'] : []),
    // The costing preset is the lean layout with the costing volume: batches started 62 days ago and an imported lot, with no daily entry posted (--no-daily-entries): the person testing enters the days. --volume comes last so it wins over --lean's.
    ...(opts.preset === 'costing' ? ['--lean', '--volume=costing', '--no-daily-entries'] : []),
    // The costing-test preset posts no demo herd at all: the masters, the items' costing terms and then ONE chapter (16-costing-test) that buys and lives 4 sows and 4 boars in 2 batches.
    ...(opts.preset === 'costing-test' ? ['--costing-test', '--lean', '--volume=costing'] : []),
    // The costing-two preset is the smallest: the same masters and ONE chapter (18-costing-two-animals) that buys and lives a sow and a boar.
    ...(opts.preset === 'costing-two' ? ['--costing-two', '--lean', '--volume=costing'] : []),
    ...(opts.preset === 'costing-fv' ? ['--costing-fv', '--lean', '--volume=costing'] : []),
    ...(opts.preset === 'costing-freq' ? ['--costing-freq', '--lean', '--volume=costing'] : []),
    ...(opts.preset === 'costing-conv' ? ['--costing-conv', '--lean', '--volume=costing'] : []),
    // The project-full preset: the masters, the 12 items, then ONE chapter (22-project-full) that buys 20 animals and lives them through two parities.
    ...(opts.preset === 'project-full' ? ['--project-full', '--lean', '--volume=costing'] : []),
    // The recon-five preset: the same masters and items as project-full, then ONE chapter (24-recon-five): three GRNs and five animals, nothing else posted.
    ...(opts.preset === 'recon-five' ? ['--recon-five', '--lean', '--volume=costing'] : []),
  ];
  const chapters: Step = extra.length ? { ...CHAPTERS_STEP, args: [...CHAPTERS_STEP.args, ...extra] } : CHAPTERS_STEP;
  // --chapters-only means exactly that: skip the reset and every master step,
  // and only re-post the chapters onto whatever masters already exist.
  if (opts.chaptersOnly) return opts.preset === 'ledger-check' ? [chapters, COSTING_TEST_CHAPTER_STEP, LEDGER_TYPES_CHAPTER_STEP] : [chapters];
  const steps: Step[] = [];
  if (!opts.skipReset) steps.push(RESET_STEP);
  const farmStep = opts.preset === 'small' || opts.preset === 'lean' || opts.preset === 'costing' || opts.preset === 'costing-test' || opts.preset === 'costing-two' || opts.preset === 'costing-fv' || opts.preset === 'costing-freq' || opts.preset === 'costing-conv' || opts.preset === 'project-full' || opts.preset === 'ledger-check' || opts.preset === 'recon-five' ? SMALL_FARM_STEP : opts.preset === 'full' ? FULL_FARM_STEP : null;
  const masters = farmStep
    ? MASTER_STEPS.map((step) => (step.script === FOUR_FARM_STEP_SCRIPT ? farmStep : step))
    : MASTER_STEPS;
  steps.push(...masters, chapters);
  // Each part is read back before the next adds to it: chapter 16's gilt batch has no scheduler line, which the lean flow's head-count check is right to flag, and chapter 17 books
  // feed and amortisation to the same GL accounts the costing test reconciles to the cent.
  if (opts.preset === 'ledger-check') steps.push(VERIFY_STEP, COSTING_TEST_CHAPTER_STEP, COSTING_TEST_SHARED_VERIFY_STEP, LEDGER_TYPES_CHAPTER_STEP);
  if (opts.preset === 'full' || opts.preset === 'lean' || opts.preset === 'costing') steps.push(VERIFY_STEP);
  if (opts.preset === 'ledger-check') steps.push(LEDGER_TYPES_VERIFY_STEP);
  if (opts.preset === 'costing-test') steps.push(COSTING_TEST_VERIFY_STEP);
  if (opts.preset === 'costing-two') steps.push(COSTING_TWO_VERIFY_STEP);
  if (opts.preset === 'costing-fv') steps.push(COSTING_FV_VERIFY_STEP);
  if (opts.preset === 'costing-freq') steps.push(COSTING_FREQ_VERIFY_STEP);
  if (opts.preset === 'costing-conv') steps.push(COSTING_CONV_VERIFY_STEP);
  if (opts.preset === 'project-full') steps.push(PROJECT_FULL_VERIFY_STEP);
  if (opts.preset === 'recon-five') steps.push(RECON_FIVE_VERIFY_STEP);
  return steps;
}

export interface ResetTargets {
  masterDatabase: string;
  systemDatabase: string;
  demoTenantDatabase: string;
}

/**
 * Derives the databases setup-fresh-database.ts is actually about to drop —
 * by the same rule, from the same env vars (DATABASE_NAME, SYSTEM_TENANT_DATABASE),
 * not by re-filtering SHOW DATABASES through the guard's own naming regex.
 * The reset is deliberately limited to the demo databases. A local MySQL
 * commonly contains retained integration/UAT databases whose names also
 * begin with `nf_`; treating the whole prefix as disposable would make
 * `pnpm seed` destroy unrelated test data.
 *
 * setup-fresh-database.ts also supports a `piggery_*` isolated naming mode
 * (masterDatabase.startsWith('piggery_')) that assertSafeRebuildTarget's
 * naming pattern has no allowance for. Rather than silently producing an
 * empty candidate list under that mode — which is what re-filtering through
 * NAVFARM_DATABASE did before this fix — this refuses to run at all under it,
 * loudly, until it is deliberately supported.
 */
export function deriveResetTargets(env: NodeJS.ProcessEnv): ResetTargets {
  const masterDatabase = env.DATABASE_NAME || DEFAULT_MASTER_DATABASE;
  const isPiggeryIsolated = masterDatabase.startsWith('piggery_');
  if (isPiggeryIsolated) {
    throw new Error(
      `Demo rebuild does not support piggery-isolated database naming (DATABASE_NAME=${masterDatabase}). ` +
      'It only targets nf_master/nf_system/nf_<tenant code>. Refusing to run rather than silently ' +
      'missing what setup-fresh-database.ts would drop under that naming.',
    );
  }
  const systemDatabase = env.SYSTEM_TENANT_DATABASE || DEFAULT_SYSTEM_DATABASE;
  const demoTenantDatabase = env.DEMO_TENANT_DATABASE || `${NAVFARM_DB_PREFIX}devco`;
  return { masterDatabase, systemDatabase, demoTenantDatabase };
}

export async function listResetTargetDatabases(targets: ResetTargets): Promise<string[]> {
  const conn = await mysql.createConnection({ host, port, user, password, ssl });
  try {
    const [rows] = await conn.query<mysql.RowDataPacket[]>('SHOW DATABASES');
    return (rows as Array<{ Database: string }>)
      .map((r) => r.Database)
      .filter((name) => new Set([
        targets.masterDatabase,
        targets.systemDatabase,
        targets.demoTenantDatabase,
      ]).has(name) && !NEVER_DROP_DATABASES.includes(name as (typeof NEVER_DROP_DATABASES)[number]));
  } finally {
    await conn.end();
  }
}

export function formatStep(step: Step): string {
  return step.args.length ? `${step.script} ${step.args.join(' ')}` : step.script;
}

export function runStep(step: Step) {
  console.log(`\n⏳ ${formatStep(step)} — ${step.label}`);
  execFileSync(
    'node',
    // ts-node, not tsx: every step is plain TS, but the chapters step boots the
    // full Nest AppModule, and Nest DI reads design:paramtypes decorator
    // metadata — which esbuild (tsx's transpiler) never emits. The API's own
    // serve path is webpack+tsc, so only these scripts ever hit the gap.
    // ts-node (even transpile-only) drives the real TypeScript compiler and
    // emits it. TS_NODE_PROJECT points at tsconfig.app.json because the
    // nearest tsconfig (the solution-style apps/api/tsconfig.json) carries no
    // compilerOptions, so decorators would be read under the wrong defaults.
    ['--env-file-if-exists=.env', '-r', 'ts-node/register/transpile-only', `src/scripts/${step.script}`, ...step.args],
    { stdio: 'inherit', cwd: process.cwd(), env: { ...process.env, TS_NODE_PROJECT: 'tsconfig.app.json' } },
  );
}

async function main() {
  // Fail before opening a single connection if this is not the local NAVFarm
  // MySQL. Everything below assumes that guarantee already holds.
  assertSafeRebuildTarget(process.env, []);

  const args = parseRebuildArgs(process.argv.slice(2));
  const { apply, chaptersOnly, skipReset } = args;
  // The preset implies its volume unless one was given, and scopes every child step to its farms.
  const volume = args.volume ?? (args.preset === 'small' ? SMALL_PRESET.volume : undefined);
  if (args.preset === 'small' || args.preset === 'lean' || args.preset === 'costing' || args.preset === 'costing-test' || args.preset === 'costing-two' || args.preset === 'costing-fv' || args.preset === 'costing-freq' || args.preset === 'costing-conv' || args.preset === 'project-full' || args.preset === 'ledger-check' || args.preset === 'recon-five') process.env.DEMO_FARMS = SMALL_PRESET.farms;
  if (args.preset === 'porta') process.env.SEED_SOURCE_FARM = PORTA_PRESET.farm;
  const plan = buildPlan({ chaptersOnly, skipReset, volume, preset: args.preset });

  // The real target list, derived the same way setup-fresh-database.ts
  // derives it — not a list pre-filtered by the guard's own regex — asserted
  // on before any subprocess runs, whether or not this run's plan actually
  // includes the reset step.
  const resetTargets = deriveResetTargets(process.env);
  const candidates = await listResetTargetDatabases(resetTargets);
  assertSafeRebuildTarget(process.env, candidates);

  console.log('================================================================');
  console.log('NAVFARM DEMO REBUILD');
  console.log('================================================================');
  console.log(`Would drop (reset step only): ${candidates.length ? candidates.join(', ') : '(none found)'}`);
  if (chaptersOnly) console.log('Mode: --chapters-only — reset and every master step are skipped.');
  else if (skipReset) console.log('Mode: --skip-reset — existing schema and data are kept.');
  console.log('\nOrdered command list:');
  plan.forEach((step, i) => console.log(`  ${i + 1}. ${formatStep(step)}  — ${step.label}`));

  if (!apply) {
    console.log('\nRead-only; no --apply passed. Nothing was dropped, migrated or seeded.');
    return;
  }

  console.log('\n--apply passed: running each step in order, stopping at the first failure.');
  for (const step of plan) {
    runStep(step);
  }
  console.log('\n✅ Demo rebuild complete.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
