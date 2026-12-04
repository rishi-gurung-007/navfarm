/**
 * Highveld Pork Producers, stage 1: the piggery masters, on the existing tenant `example` (nf_example).
 *
 * Unlike seed-triplec.ts this never registers, recreates or clears a tenant: Highveld already exists, with its
 * company, users, farms, stores, ledger and logistics history, and all of that is kept. It adds only what the
 * piggery needs, through the app's own endpoints, and a second run adds only what is missing.
 *
 *   HIGHVELD_PASSWORD=<test password> node --env-file-if-exists=.env --import tsx src/scripts/seed-highveld.ts          # print the plan
 *   HIGHVELD_PASSWORD=<test password> node --env-file-if-exists=.env --import tsx src/scripts/seed-highveld.ts --apply
 *   HIGHVELD_PASSWORD=<test password> node --env-file-if-exists=.env --import tsx src/scripts/seed-highveld.ts --stage4
 *
 * --stage4 adds only stage 4 (the company's accounting months, kill sheets, customers, diseases, alert rules, GM budget, treatments, forecast runs), after the
 * history (seed-triplec-history.ts with HISTORY_LAYOUT=highveld) has been played.
 *
 * Plan: docs/superpowers/plans/2026-12-03-highveld-piggery-showcase.md. The API must be running (NAVFARM_API_URL).
 */
import * as mysql from 'mysql2/promise';
import { drizzle } from 'drizzle-orm/mysql2';
import { tenantDatabaseName } from '../core/database/database-names';
import { assertDatabaseAllowed } from '../core/database/database-allowlist';
import * as tenantSchema from '../core/database/schema';
import { seedActivitiesForTenant } from './seed-activity-master';
import { BBP_STAGE_SEED } from '../core/database/piggery-bbp-stage-seed';
import {
  HV_EXTRA_STAGES,
  HV_HERD_START,
  HV_INTAKE,
  HV_BOAR_BREED,
  HV_OPENING_BATCHES,
  HV_FARMS,
  HV_ITEM_CATEGORIES,
  HV_ITEMS,
  HV_KPI_METRICS,
  HV_KPIS,
  HV_LIFECYCLE,
  HV_REPORTING_MONTHS,
  HV_RESOURCES,
  HV_SHEDS,
  HV_SOW_BREED,
  HV_SPECIES,
  HV_BREEDS,
  HV_BUDGET,
  HV_CUSTOMERS,
  HV_DISEASES,
  HV_ALERT_RULES,
  HV_STAGE4_DAY,
  HV_FORECAST_FARMS,
  HV_HEAD_OF_FARM_GRANTS,
  HV_OVERHEADS,
  HV_REGISTRATION_NO,
} from './lib/highveld-seed-data';
import { buildKillSheet, HV_ABATTOIR } from './lib/highveld-kill-sheets';

const API = (
  process.env.NAVFARM_API_URL || 'http://localhost:2877/api/v1'
).replace(/\/$/, '');
const TENANT_CODE = 'example';
const COMPANY_ADMIN = 'chipo.ndlovu@highveldpork.co.zw';
const PASSWORD = process.env.HIGHVELD_PASSWORD || '';
const NOB_LIVESTOCK = '50000000-5000-5000-5000-000000000002';
const LOB_PIGGERY = '60000000-6000-6000-6000-000000000007';

type Json = Record<string, any>;
let token = '';

async function call(
  method: string,
  path: string,
  body?: Json,
): Promise<{ status: number; data: any }> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* keep the text */
  }
  return { status: res.status, data };
}

const ok = (r: { status: number }) => r.status >= 200 && r.status < 300;
const why = (r: { data: any }) => {
  const m = r.data?.error?.message ?? r.data?.message ?? r.data;
  return Array.isArray(m)
    ? m.join('; ')
    : typeof m === 'string'
      ? m
      : JSON.stringify(m);
};
/** The response's payload, whether or not the app wrapped it in { data }. */
const payload = (r: { data: any }) =>
  r.data && typeof r.data === 'object' && 'data' in r.data
    ? r.data.data
    : r.data;

function connection() {
  const database = tenantDatabaseName(TENANT_CODE);
  assertDatabaseAllowed(database, 'seed-highveld');
  return mysql.createConnection({
    host: process.env.DATABASE_HOST || 'localhost',
    port: Number(process.env.DATABASE_PORT || 3306),
    user: process.env.DATABASE_USERNAME || 'root',
    password: process.env.DATABASE_PASSWORD || '',
    database,
  });
}

async function rows(sql: string, params: unknown[] = []): Promise<any[]> {
  const db = await connection();
  try {
    const [r] = await db.query<any[]>(sql, params);
    return r;
  } finally {
    await db.end();
  }
}

async function login(): Promise<void> {
  if (!PASSWORD)
    throw new Error(
      'Set HIGHVELD_PASSWORD to the test password in docs/EXAMPLE-TENANT.md.',
    );
  const r = await call('POST', '/auth/login', {
    email: COMPANY_ADMIN,
    password: PASSWORD,
  });
  const d = payload(r);
  token = d?.access_token ?? d?.accessToken ?? '';
  if (!ok(r) || !token)
    throw new Error(`Login as ${COMPANY_ADMIN} failed: ${why(r)}`);
  console.log(`  signed in as ${COMPANY_ADMIN}`);
}

async function companyId(): Promise<string> {
  const [c] = await rows(
    'SELECT company_id, company_name FROM company_master WHERE deleted_at IS NULL LIMIT 1',
  );
  if (!c) throw new Error('nf_example has no company.');
  if (c.company_name !== 'Highveld Pork Producers')
    throw new Error(
      `nf_example's company is "${c.company_name}", not Highveld Pork Producers; stopping.`,
    );
  return c.company_id;
}

/**
 * The company's own stages: the platform's piggery set, as the company's copy of the tenant templates (a company
 * workspace only reads its own rows, so a lifecycle cannot point at the templates), and the three grow-out stages.
 * Created MANUAL, as seed-triplec.ts does: the endpoint refuses an event-driven stage without a branch rule.
 */
async function ensureStages(company: string): Promise<void> {
  const wanted = [
    ...BBP_STAGE_SEED.map((s) => ({
      ...s,
      data_entry_form: s.data_entry_form,
    })),
    ...HV_EXTRA_STAGES.map((s) => ({
      ...s,
      min_days_before_move: 0,
      data_entry_form: 'STANDARD',
    })),
  ] as Array<Record<string, any>>;
  const companyStages = async () =>
    new Map(
      (
        await rows(
          'SELECT stage_code, stage_id, next_stage_id FROM stage_master WHERE company_id = ? AND deleted_at IS NULL',
          [company],
        )
      ).map((s) => [s.stage_code, s]),
    );
  const present = await companyStages();
  let created = 0;
  for (const s of wanted) {
    if (present.has(s.stage_code)) continue;
    const r = await call('POST', '/stage', {
      company_id: company,
      nob_id: NOB_LIVESTOCK,
      lob_id: LOB_PIGGERY,
      stage_code: s.stage_code,
      stage_name: s.stage_name,
      stage_category: s.stage_category,
      stage_sequence: s.stage_sequence,
      typical_duration_days: s.typical_duration_days,
      min_days_before_move: s.min_days_before_move ?? 0,
      transition_trigger: 'MANUAL',
      data_entry_form: s.data_entry_form,
      stage_description: s.stage_description,
    });
    if (!ok(r)) throw new Error(`Stage ${s.stage_code}: ${why(r)}`);
    created += 1;
  }
  const after = await companyStages();
  let linked = 0;
  for (const s of wanted) {
    if (!s.next_stage_code) continue;
    const self = after.get(s.stage_code);
    const next = after.get(s.next_stage_code);
    if (!self || !next || self.next_stage_id === next.stage_id) continue;
    const r = await call('PUT', `/stage/${self.stage_id}`, {
      next_stage_id: next.stage_id,
    });
    if (!ok(r)) throw new Error(`Next stage of ${s.stage_code}: ${why(r)}`);
    linked += 1;
  }
  console.log(
    `  stages: ${created} created for the company (${after.size} in all), ${linked} next-stage links set`,
  );
}

/** The company's species and its two breeds (the tenant has them only as templates). */
async function ensureBreeds(company: string): Promise<void> {
  const [species] = await rows(
    'SELECT species_id FROM species_master WHERE company_id = ? AND species_code = ? AND deleted_at IS NULL',
    [company, HV_SPECIES.species_code],
  );
  if (!species) {
    const r = await call('POST', '/species', {
      company_id: company,
      nob_id: NOB_LIVESTOCK,
      lob_id: LOB_PIGGERY,
      ...HV_SPECIES,
    });
    if (!ok(r))
      throw new Error(`Species ${HV_SPECIES.species_code}: ${why(r)}`);
  }
  // The app keeps breed codes in upper case (Tempo is stored as TEMPO).
  const present = new Set(
    (
      await rows(
        'SELECT breed_code FROM breed_master WHERE company_id = ? AND deleted_at IS NULL',
        [company],
      )
    ).map((b) => String(b.breed_code).toUpperCase()),
  );
  let created = 0;
  for (const breed of HV_BREEDS) {
    if (present.has(breed.breed_code.toUpperCase())) continue;
    const r = await call('POST', '/breed', {
      company_id: company,
      nob_id: NOB_LIVESTOCK,
      lob_id: LOB_PIGGERY,
      species: HV_SPECIES.species_name,
      ...breed,
    });
    if (!ok(r)) throw new Error(`Breed ${breed.breed_code}: ${why(r)}`);
    created += 1;
  }
  console.log(
    `  species ${species ? 'already present' : 'created'}; breeds: ${created} created of ${HV_BREEDS.length}`,
  );
}

async function locationIds(): Promise<Map<string, any>> {
  return new Map(
    (
      await rows(
        'SELECT location_code, location_id, location_address FROM location_master WHERE deleted_at IS NULL',
      )
    ).map((l) => [l.location_code, l]),
  );
}

async function ensureSheds(company: string): Promise<void> {
  const ids = await locationIds();
  let created = 0;
  for (const shed of HV_SHEDS) {
    if (ids.has(shed.code)) continue;
    const farm = ids.get(HV_FARMS[shed.farm]);
    if (!farm) throw new Error(`Farm ${HV_FARMS[shed.farm]} is missing.`);
    const r = await call('POST', '/location', {
      company_id: company,
      nob_id: NOB_LIVESTOCK,
      lob_id: LOB_PIGGERY,
      location_code: shed.code,
      location_name: shed.name,
      location_type: 'SHED',
      parent_location_id: farm.location_id,
      location_address: farm.location_address,
      max_capacity: shed.capacity,
      capacity_uom: 'HEAD',
      downtime_days_required: shed.downtimeDays,
    });
    if (!ok(r)) throw new Error(`Shed ${shed.code}: ${why(r)}`);
    created += 1;
  }
  console.log(
    `  houses: ${created} created of ${HV_SHEDS.length} (Hillside ${HV_SHEDS.filter((s) => s.farm === 'HILLSIDE').length}, Riverside ${HV_SHEDS.filter((s) => s.farm === 'RIVERSIDE').length})`,
  );
}

async function ensureItems(company: string): Promise<void> {
  let categories = new Map(
    (
      await rows(
        'SELECT category_name, category_id FROM item_category_master WHERE deleted_at IS NULL',
      )
    ).map((c) => [c.category_name, c.category_id]),
  );
  for (const c of HV_ITEM_CATEGORIES) {
    if (categories.has(c.name)) continue;
    const r = await call('POST', '/item-category', {
      company_id: company,
      nob_id: NOB_LIVESTOCK,
      lob_id: LOB_PIGGERY,
      category_name: c.name,
      item_type: c.itemType,
    });
    if (!ok(r)) throw new Error(`Item category ${c.name}: ${why(r)}`);
    console.log(`  item category ${c.name} created`);
  }
  categories = new Map(
    (
      await rows(
        'SELECT category_name, category_id FROM item_category_master WHERE deleted_at IS NULL',
      )
    ).map((c) => [c.category_name, c.category_id]),
  );
  const present = new Set(
    (
      await rows('SELECT item_code FROM item_master WHERE deleted_at IS NULL')
    ).map((i) => i.item_code),
  );
  let created = 0;
  for (const item of HV_ITEMS) {
    if (present.has(item.code)) continue;
    const category = categories.get(item.category);
    if (!category)
      throw new Error(`Item category ${item.category} is missing.`);
    const r = await call('POST', '/item', {
      company_id: company,
      nob_id: NOB_LIVESTOCK,
      lob_id: LOB_PIGGERY,
      item_code: item.code,
      item_name: item.name,
      item_type: item.type,
      category_id: category,
      uom_primary: item.uom,
      valuation_method: item.valuation,
      standard_cost: item.standardCost,
      is_lot_tracked: false,
      is_serial_tracked: false,
      is_biological_asset: !!item.bio,
      shelf_life_days: item.shelfLifeDays,
      withdrawal_days: item.withdrawalDays,
      feed_form: item.feedForm,
      reorder_level: item.reorderLevel,
      ...(item.semen ? { is_semen: true } : {}),
    });
    if (!ok(r)) throw new Error(`Item ${item.code}: ${why(r)}`);
    created += 1;
  }
  // An item made before the flag was in this list: switched on as the item card does it.
  for (const item of HV_ITEMS.filter((x) => x.semen)) {
    const [row] = await rows(
      'SELECT item_id, is_semen FROM item_master WHERE item_code = ? AND company_id = ? AND deleted_at IS NULL',
      [item.code, company],
    );
    if (!row || Number(row.is_semen) === 1) continue;
    const r = await call('PUT', `/item/${row.item_id}`, { is_semen: true });
    if (!ok(r)) throw new Error(`Semen flag on ${item.code}: ${why(r)}`);
    console.log(`  ${item.code}: marked as the semen item`);
  }
  console.log(
    `  items: ${created} created of ${HV_ITEMS.length} (feeds, medicines, vaccines, semen, living assets)`,
  );
}

async function ensureResources(company: string): Promise<void> {
  const present = new Set(
    (
      await rows(
        'SELECT resource_code FROM resource_master WHERE deleted_at IS NULL',
      )
    ).map((r) => r.resource_code),
  );
  let created = 0;
  for (const res of HV_RESOURCES) {
    if (present.has(res.resource_code)) continue;
    const r = await call('POST', '/resource', {
      company_id: company,
      nob_id: NOB_LIVESTOCK,
      lob_id: LOB_PIGGERY,
      ...res,
    });
    if (!ok(r)) throw new Error(`Resource ${res.resource_code}: ${why(r)}`);
    created += 1;
  }
  console.log(`  resources: ${created} created of ${HV_RESOURCES.length}`);
}

/** The standard activity catalogue, as seed-triplec.ts lays it down (no endpoint creates it). */
async function ensureActivities(): Promise<void> {
  const [{ n }] = await rows('SELECT COUNT(*) n FROM activity_master');
  if (Number(n) > 0) return console.log(`  activities: ${n} already present`);
  const [{ tenant_id }] = await rows(
    'SELECT tenant_id FROM company_master LIMIT 1',
  );
  const database = tenantDatabaseName(TENANT_CODE);
  assertDatabaseAllowed(database, 'seed-highveld activities');
  const pool = mysql.createPool({
    host: process.env.DATABASE_HOST || 'localhost',
    port: Number(process.env.DATABASE_PORT || 3306),
    user: process.env.DATABASE_USERNAME || 'root',
    password: process.env.DATABASE_PASSWORD || '',
    database,
  });
  try {
    await seedActivitiesForTenant(
      drizzle(pool, { schema: tenantSchema, mode: 'default' }),
      tenant_id,
    );
  } finally {
    await pool.end();
  }
  const [{ m }] = await rows('SELECT COUNT(*) m FROM activity_master');
  console.log(`  activities: ${m} created from the standard catalogue`);
}

async function ensureReportingPeriods(company: string): Promise<void> {
  const present = new Set(
    (
      await rows(
        'SELECT period_code FROM reporting_period WHERE deleted_at IS NULL',
      )
    ).map((p) => p.period_code),
  );
  const [y0, m0] = HV_REPORTING_MONTHS.first.split('-').map(Number);
  let created = 0;
  // A period ends on its month's last Saturday, the stock-take day the app requires, and starts the day after
  // the month before ended.
  const lastSaturday = (y: number, m: number) => {
    const d = new Date(Date.UTC(y, m + 1, 0));
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 1) % 7));
    return d;
  };
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  for (let i = 0; i < HV_REPORTING_MONTHS.months; i += 1) {
    const month = new Date(Date.UTC(y0, m0 - 1 + i, 1));
    const code = month.toISOString().slice(0, 7);
    if (present.has(code)) continue;
    const start = lastSaturday(month.getUTCFullYear(), month.getUTCMonth() - 1);
    start.setUTCDate(start.getUTCDate() + 1);
    const end = lastSaturday(month.getUTCFullYear(), month.getUTCMonth());
    const r = await call('POST', '/reporting-period', {
      company_id: company,
      period_code: code,
      start_date: iso(start),
      end_date: iso(end),
      stock_take_date: iso(end),
    });
    if (!ok(r)) throw new Error(`Reporting period ${code}: ${why(r)}`);
    created += 1;
  }
  console.log(
    `  reporting periods: ${created} created (months ending on their last Saturday, from ${HV_REPORTING_MONTHS.first})`,
  );
}

async function ensureKpiMetrics(company: string): Promise<void> {
  const present = new Set(
    (await rows('SELECT metric_code FROM kpi_metric_master')).map(
      (m) => m.metric_code,
    ),
  );
  let created = 0;
  for (const m of HV_KPI_METRICS) {
    if (present.has(m.metric_code)) continue;
    const r = await call('POST', '/kpi-metric', { ...m, company_id: company });
    if (!ok(r)) throw new Error(`KPI metric ${m.metric_code}: ${why(r)}`);
    created += 1;
  }
  console.log(`  KPI metrics: ${created} created`);
}

/** The production standards, with each band's KPI targets, scoped to the farm the stage is kept on. */
async function ensureLifecycle(company: string): Promise<void> {
  const [breed] = await rows(
    'SELECT breed_id FROM breed_master WHERE company_id = ? AND UPPER(breed_code) = UPPER(?) AND deleted_at IS NULL',
    [company, HV_SOW_BREED],
  );
  if (!breed) throw new Error(`Breed ${HV_SOW_BREED} is missing.`);
  const stages = new Map(
    (
      await rows(
        'SELECT stage_code, stage_id FROM stage_master WHERE company_id = ? AND deleted_at IS NULL',
        [company],
      )
    ).map((s) => [s.stage_code, s.stage_id]),
  );
  const items = new Map(
    (
      await rows(
        'SELECT item_name, item_id FROM item_master WHERE company_id = ? AND deleted_at IS NULL',
        [company],
      )
    ).map((i) => [i.item_name, i.item_id]),
  );
  const farms = await locationIds();
  const existing = new Set(
    (
      await rows(
        'SELECT stage_id, farm_id, period_from, period_to FROM breed_lifecycle_stages WHERE breed_id = ? AND retired_at IS NULL',
        [breed.breed_id],
      )
    ).map((l) => `${l.stage_id}|${l.farm_id}|${l.period_from}|${l.period_to}`),
  );
  let created = 0;
  let targets = 0;
  for (const row of HV_LIFECYCLE) {
    const stageId = stages.get(row.stage);
    if (!stageId) throw new Error(`Stage ${row.stage} is missing.`);
    const farmId = farms.get(HV_FARMS[row.farm])?.location_id;
    if (!farmId) throw new Error(`Farm ${HV_FARMS[row.farm]} is missing.`);
    if (existing.has(`${stageId}|${farmId}|${row.from}|${row.to}`)) continue;
    const feedItemId = row.feed ? items.get(row.feed) : undefined;
    if (row.feed && !feedItemId)
      throw new Error(`Feed item "${row.feed}" is missing.`);
    const kpis =
      HV_KPIS.find(
        (k) => k.stage === row.stage && k.from === row.from && k.to === row.to,
      )?.kpis ?? [];
    const r = await call('POST', '/breed-lifecycle-stage', {
      company_id: company,
      breed_id: breed.breed_id,
      stage_id: stageId,
      farm_id: farmId,
      calc_unit: 'WEEK',
      period_from: row.from,
      period_to: row.to,
      feed_item_id: feedItemId,
      feed_qty_per_head_per_day_kg: row.feedKg,
      std_body_weight_kg: row.bodyWeightKg,
      std_adg_gpd:
        row.adgKg === undefined ? undefined : Math.round(row.adgKg * 1000),
      std_fcr: row.fcr,
      std_mortality_rate_pct: row.mortalityPct,
      // A KPI is checked once a week; with no period the scheduler would ask for it every day.
      kpi_alert_period: 'WEEKLY',
      kpi_thresholds: kpis.length
        ? kpis.map((k) => ({ severity: 'WARNING', kpi_period: 'WEEKLY', ...k }))
        : undefined,
    });
    if (!ok(r))
      throw new Error(
        `Lifecycle ${row.stage} ${row.from}-${row.to}: ${why(r)}`,
      );
    created += 1;
    targets += kpis.length;
  }
  console.log(
    `  lifecycle standards: ${created} created for ${HV_SOW_BREED} (${HV_LIFECYCLE.length} bands), ${targets} KPI targets attached`,
  );
}

/** Living assets are received into a store before an animal can be registered from them. */
const HERD_STORE = 'LOC-002/STORE-001'; // HILLSIDE STORE
const AREA_CODE = 'PIG';

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000)
    .toISOString()
    .slice(0, 10);

/**
 * Stage 2: the opening herd on HV_HERD_START. Breeding stock is bought in on one posted receipt a batch (the only
 * place the app reads an animal's cost from) and registered head by head into an animal-wise batch; the young pigs
 * already on the farm are home-bred counted batches with a nil acquisition. Every batch is then activated and its
 * schedulers generated from the lifecycle standards.
 */
async function ensureHerd(company: string): Promise<void> {
  const [area] = await rows(
    'SELECT area_id FROM operational_area_master WHERE area_code = ? AND deleted_at IS NULL',
    [AREA_CODE],
  );
  if (!area) throw new Error(`Operational area ${AREA_CODE} is missing.`);
  const [breed] = await rows(
    'SELECT breed_id FROM breed_master WHERE company_id = ? AND UPPER(breed_code) = UPPER(?) AND deleted_at IS NULL',
    [company, HV_SOW_BREED],
  );
  const stages = new Map(
    (
      await rows(
        'SELECT stage_code, stage_id FROM stage_master WHERE company_id = ? AND deleted_at IS NULL',
        [company],
      )
    ).map((s) => [s.stage_code, s.stage_id]),
  );
  const items = new Map(
    (
      await rows(
        'SELECT item_code, item_id FROM item_master WHERE company_id = ? AND deleted_at IS NULL',
        [company],
      )
    ).map((i) => [i.item_code, i.item_id]),
  );
  const places = await locationIds();
  const store = places.get(HERD_STORE);
  if (!store) throw new Error(`Store ${HERD_STORE} is missing.`);
  const made = new Set(
    (
      await rows('SELECT remarks FROM batch_header WHERE deleted_at IS NULL')
    ).map((b) => String(b.remarks ?? '')),
  );

  const [boarBreed] = await rows(
    'SELECT breed_id FROM breed_master WHERE company_id = ? AND UPPER(breed_code) = UPPER(?) AND deleted_at IS NULL',
    [company, HV_BOAR_BREED],
  );
  if (!breed || !boarBreed)
    throw new Error('Breeds TN70 and TEMPO are missing.');
  const areaFields = {
    company_id: company,
    lob_id: LOB_PIGGERY,
    operational_area_id: area.area_id,
    costing_method: 'BIO_ASSET',
    start_date: HV_HERD_START,
    uom: 'HEAD',
  };
  const batchByRemarks = async (key: string) =>
    (
      await rows(
        'SELECT batch_id, batch_no, status FROM batch_header WHERE remarks = ? AND deleted_at IS NULL',
        [key],
      )
    )[0];

  // 1. Bought in: each group on its own goods receipt into the Hillside store, every animal registered into quarantine.
  const groups = HV_OPENING_BATCHES.filter(
    (p) => p.animalWise && !made.has(p.key),
  );
  const intakeStage = stages.get(HV_INTAKE.stage);
  const intakeShed = places.get(HV_INTAKE.shed);
  if (!intakeStage || !intakeShed)
    throw new Error('Quarantine stage or intake house missing.');
  const idsOf = new Map<string, string[]>();
  let animals = 0;
  for (const plan of groups) {
    const itemId = items.get(plan.itemCode);
    if (!itemId) throw new Error(`${plan.key}: item ${plan.itemCode} missing.`);
    const codes = Array.from(
      { length: plan.head },
      (_, i) => `${plan.tagPrefix}${String(i + 1).padStart(3, '0')}`,
    );
    const known = new Map(
      (
        await rows(
          `SELECT animal_code, animal_id FROM animal_register WHERE animal_code IN (${codes.map(() => '?').join(',')})`,
          codes,
        )
      ).map((a) => [a.animal_code, a.animal_id]),
    );
    if (known.size < codes.length && known.size > 0)
      throw new Error(
        `${plan.key}: only some of its animals are registered; restore the backup and run again.`,
      );
    if (!known.size) {
      const receipt = await call('POST', '/goods-receipt', {
        company_id: company,
        warehouse_id: store.location_id,
        posting_date: HV_HERD_START,
        remarks: `Breeding stock bought in for ${plan.key}`,
        lines: [
          {
            item_id: itemId,
            quantity: plan.head,
            uom: 'HEAD',
            rate: plan.rate,
          },
        ],
      });
      const receiptId = payload(receipt)?.receipt_id;
      if (!ok(receipt) || !receiptId)
        throw new Error(`${plan.key} receipt: ${why(receipt)}`);
      const posted = await call('POST', `/goods-receipt/${receiptId}/post`, {});
      if (!ok(posted))
        throw new Error(`${plan.key} receipt post: ${why(posted)}`);
      for (const [i, code] of codes.entries()) {
        const r = await call('POST', '/animal', {
          company_id: company,
          nob_id: NOB_LIVESTOCK,
          lob_id: LOB_PIGGERY,
          animal_code: code,
          animal_type: plan.animalType,
          breed_id:
            plan.animalType === 'BOAR' ? boarBreed.breed_id : breed.breed_id,
          gender: plan.gender ?? 'F',
          // A few days apart, so the gilts reach service on different days.
          dob: addDays(HV_HERD_START, -(plan.ageDays + (i + 1) * 3)),
          entry_type: 'PURCHASED_LOCAL',
          entry_date: HV_HERD_START,
          source_receipt_id: receiptId,
          item_id: itemId,
          current_stage_id: intakeStage,
          current_location_id: intakeShed.location_id,
          ...(plan.gender === 'M' ? {} : { no_of_teats: 14 }),
          rfid_tag: code,
        });
        const id = payload(r)?.animal_id;
        if (!ok(r) || !id) throw new Error(`Animal ${code}: ${why(r)}`);
        known.set(code, id);
        animals += 1;
      }
    }
    idsOf.set(
      plan.key,
      codes.map((c) => known.get(c)!),
    );
  }

  // 2. The quarantine batch, holding every animal that arrived.
  let intake = await batchByRemarks(HV_INTAKE.key);
  if (groups.length && !intake) {
    const r = await call('POST', '/batch', {
      ...areaFields,
      breed_id: breed.breed_id,
      stage_id: intakeStage,
      shed_id: intakeShed.location_id,
      remarks: HV_INTAKE.key,
      tracking_mode: 'ANIMAL_WISE',
      animal_ids: [...idsOf.values()].flat(),
    });
    if (!ok(r)) throw new Error(`Intake batch: ${why(r)}`);
    intake = await batchByRemarks(HV_INTAKE.key);
    const a = await call('POST', `/batch/${intake.batch_id}/activate`, {});
    if (!ok(a)) throw new Error(`Intake activate: ${why(a)}`);
    // Who was where on a day is read from the movement log in the order the rows were written, to the second. The
    // arrival and the move out of quarantine share a date, so the move is written in a later second than the arrival:
    // in the same second, data entry may place an animal in quarantine still and refuse her stage's entries.
    await new Promise((done) => setTimeout(done, 1100));
  }

  // 3. Each group out of quarantine into its stage batch: a draft at the stage, the animals transferred in, then opened.
  let batches = 0;
  for (const plan of groups) {
    const stageId = stages.get(plan.stage);
    const shed = places.get(plan.shed);
    if (!stageId || !shed)
      throw new Error(`${plan.key}: stage or house missing.`);
    let target = await batchByRemarks(plan.key);
    if (!target) {
      const r = await call('POST', '/batch', {
        ...areaFields,
        breed_id:
          plan.animalType === 'BOAR' ? boarBreed.breed_id : breed.breed_id,
        stage_id: stageId,
        shed_id: shed.location_id,
        remarks: plan.key,
        tracking_mode: 'ANIMAL_WISE',
        animal_ids: [],
      });
      if (!ok(r)) throw new Error(`Batch ${plan.key}: ${why(r)}`);
      target = await batchByRemarks(plan.key);
      batches += 1;
    }
    const t = await call('POST', `/batch-transfer/from/${intake.batch_id}`, {
      company_id: company,
      to_batch_id: target.batch_id,
      transfer_date: HV_HERD_START,
      animal_ids: idsOf.get(plan.key),
      to_stage_id: stageId,
      to_location_id: shed.location_id,
      reason: 'Out of quarantine',
    });
    if (!ok(t)) throw new Error(`Transfer ${plan.key}: ${why(t)}`);
  }
  if (intake && intake.status !== 'CLOSED' && groups.length) {
    const c = await call('POST', `/batch/${intake.batch_id}/close`, {
      actual_end_date: HV_HERD_START,
    });
    if (!ok(c)) throw new Error(`Close intake: ${why(c)}`);
  }

  for (const plan of HV_OPENING_BATCHES) {
    if (made.has(plan.key) || plan.animalWise) continue;
    const stageId = stages.get(plan.stage);
    const shed = places.get(plan.shed);
    const itemId = items.get(plan.itemCode);
    if (!stageId || !shed || !itemId)
      throw new Error(`${plan.key}: stage, house or item missing.`);
    const common = {
      ...areaFields,
      breed_id: breed.breed_id,
      stage_id: stageId,
      shed_id: shed.location_id,
      remarks: plan.key,
    };
    // Home-bred and counted by head: no purchase, so the input line carries no rate.
    const body: Json = {
      ...common,
      tracking_mode: 'BATCH_WISE',
      opening_quantity: plan.head,
      input_lines: [
        { item_id: itemId, quantity: plan.head, uom: 'HEAD', rate: 0 },
      ],
    };
    const b = await call('POST', '/batch', body);
    if (!ok(b)) throw new Error(`Batch ${plan.key}: ${why(b)}`);
    batches += 1;
  }
  console.log(
    `  opening herd: ${batches} batches created of ${HV_OPENING_BATCHES.length}, ${animals} breeding animals registered`,
  );

  const opened = await rows(
    `SELECT batch_id, batch_no, status, remarks FROM batch_header WHERE deleted_at IS NULL AND remarks LIKE 'HV-OPEN-%' AND status <> 'CLOSED'`,
  );
  let activated = 0;
  for (const b of opened.filter((x) => x.status !== 'ACTIVE')) {
    const r = await call('POST', `/batch/${b.batch_id}/activate`, {});
    if (!ok(r))
      throw new Error(`Activate ${b.batch_no} (${b.remarks}): ${why(r)}`);
    activated += 1;
  }
  let scheduled = 0;
  for (const b of opened) {
    const [{ n }] = await rows(
      'SELECT COUNT(*) n FROM scheduler_header WHERE batch_id = ?',
      [b.batch_id],
    );
    if (Number(n) > 0) continue;
    const r = await call('POST', '/scheduler-header/generate', {
      batch_id: b.batch_id,
    });
    if (!ok(r))
      throw new Error(`Schedulers for ${b.batch_no} (${b.remarks}): ${why(r)}`);
    scheduled += 1;
  }
  console.log(
    `  batches activated: ${activated}; schedulers generated for ${scheduled} batches that had none`,
  );
}

/*
 * Stage 4: the planning and health inputs. Each step skips what is already there, so a second run adds nothing.
 */

/** Customers, diseases and the feed-planning alert rules, by code. */
async function ensureStage4Masters(): Promise<void> {
  const sets: Array<[string, string, string, Array<Record<string, unknown>>]> =
    [
      ['/customer', 'customer_master', 'customer_code', HV_CUSTOMERS],
      ['/disease', 'disease_master', 'disease_code', HV_DISEASES],
      ['/alert-rule', 'alert_rule', 'notification_code', HV_ALERT_RULES],
    ];
  for (const [path, table, column, list] of sets) {
    const have = new Set(
      (
        await rows(`SELECT ${column} c FROM ${table} WHERE deleted_at IS NULL`)
      ).map((r) => String(r.c).toUpperCase()),
    );
    let created = 0;
    for (const row of list) {
      if (have.has(String(row[column]).toUpperCase())) continue;
      const r = await call('POST', path, row);
      if (!ok(r)) throw new Error(`${path} ${row[column]}: ${why(r)}`);
      created += 1;
    }
    console.log(`  ${table}: ${created} created of ${list.length}`);
  }
}

/** One GM budget line per farm, reporting period and metric (HV_BUDGET). */
async function ensureBudget(): Promise<void> {
  const B = HV_BUDGET;
  const periods = await rows(
    `SELECT period_id, period_code, start_date, end_date FROM reporting_period
      WHERE deleted_at IS NULL AND period_code BETWEEN ? AND ? ORDER BY period_code`,
    [B.firstPeriod, B.lastPeriod],
  );
  const farms = await rows(
    `SELECT location_id, location_code FROM location_master
      WHERE location_type = 'FARM' AND parent_location_id IS NULL AND deleted_at IS NULL ORDER BY location_code`,
  );
  const have = new Set(
    (
      await rows(
        'SELECT period_id, farm_id, metric_code FROM gm_budget WHERE is_active = 1 AND deleted_at IS NULL',
      )
    ).map((r) => `${r.period_id}|${r.farm_id}|${r.metric_code}`),
  );
  const perTonne = Math.round(
    (B.liveKg * B.pricePerKg * B.costOfSalesPct) / 100 / (B.cdmKg / 1000),
  );
  let created = 0;
  for (const p of periods) {
    const days =
      (new Date(p.end_date).getTime() - new Date(p.start_date).getTime()) /
        86400000 +
      1;
    const share = days / 28;
    for (const f of farms) {
      const o = B.overheadsPer4Weeks[f.location_code] ?? { staff: 0, other: 0 };
      const staff = Math.round(o.staff * share);
      const other = Math.round(o.other * share);
      const selling = f.location_code === B.sellingFarm;
      const pigs = selling ? Math.round(B.pigsPer4Weeks * share) : 0;
      const revenue = pigs * B.liveKg * B.pricePerKg;
      const cos = Math.round((revenue * B.costOfSalesPct) / 100);
      const gm = Math.round(revenue) - cos;
      const amounts: Record<string, number> = {
        PIGS_TO_SLAUGHTER: pigs,
        AVG_CDM: B.cdmKg,
        COST_OF_SALES: cos,
        COS_PER_TONNE: perTonne,
        GROSS_MARGIN: gm,
        GROSS_MARGIN_PCT: 100 - B.costOfSalesPct,
        OTHER_OVERHEADS: other,
        STAFF_OVERHEADS: staff,
        KG_SOLD_PER_SOW_YEAR: B.kgSoldPerSowYear,
        PBT: gm - staff - other,
      };
      for (const [metric_code, amount] of Object.entries(amounts)) {
        if (have.has(`${p.period_id}|${f.location_id}|${metric_code}`))
          continue;
        const r = await call('POST', '/piggery/budget', {
          period_id: p.period_id,
          farm_id: f.location_id,
          metric_code,
          amount,
          tolerance_pct: B.tolerancePct,
          notes: B.notes,
        });
        if (!ok(r))
          throw new Error(
            `Budget ${p.period_code} ${f.location_code} ${metric_code}: ${why(r)}`,
          );
        created += 1;
      }
    }
  }
  console.log(
    `  GM budget: ${created} lines created (${periods.length} periods x ${farms.length} farms x 10 metrics)`,
  );
}

/**
 * Treatments on the herd's own dates: a pre-farrowing booster for the sows due in December, oxytocin for slow
 * farrowings, amoxicillin for two cases of MMA, and the boars' deworming. Recording one takes no stock.
 */
async function ensureTreatments(): Promise<void> {
  const [{ n }] = await rows('SELECT COUNT(*) n FROM animal_medication_log');
  if (Number(n) > 0) {
    console.log(`  treatments: ${n} already recorded, none added`);
    return;
  }
  const items = new Map(
    (
      await rows(
        `SELECT item_code, item_id FROM item_master WHERE item_code IN ('HV-VAC-PARVO','HV-MED-OXY','HV-MED-AMOX','HV-MED-IVER') AND deleted_at IS NULL`,
      )
    ).map((r) => [r.item_code, r.item_id]),
  );
  const day = (d: Date | string) =>
    typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10);
  const plan: Array<{
    animal_id: string;
    code: string;
    date: string;
    dose: number;
    by: string;
    notes: string;
  }> = [];
  const due = await rows(
    `SELECT a.animal_id FROM animal_register a
       JOIN (SELECT sow_animal_id, MAX(expected_farrowing_date) ef FROM breeding_record GROUP BY sow_animal_id) b
         ON b.sow_animal_id = a.animal_id
      WHERE a.status = 'PREGNANT' AND b.ef BETWEEN '2026-12-03' AND '2026-12-23' ORDER BY a.animal_code`,
  );
  for (const a of due)
    plan.push({
      animal_id: a.animal_id,
      code: 'HV-VAC-PARVO',
      date: '2026-11-25',
      dose: 2,
      by: 'Kudzai Mhlanga',
      notes: 'Pre-farrowing parvovirus and erysipelas booster',
    });
  const farrowed = await rows(
    `SELECT sow_animal_id, farrowing_date FROM farrowing_record
      WHERE farrowing_date >= '2026-11-20' ORDER BY piglets_stillborn DESC, farrowing_date LIMIT 6`,
  );
  for (const f of farrowed.slice(0, 4))
    plan.push({
      animal_id: f.sow_animal_id,
      code: 'HV-MED-OXY',
      date: day(f.farrowing_date),
      dose: 2,
      by: 'Kudzai Mhlanga',
      notes: 'Slow farrowing',
    });
  for (const f of farrowed.slice(4, 6)) {
    const next = new Date(f.farrowing_date);
    next.setUTCDate(next.getUTCDate() + 1);
    plan.push({
      animal_id: f.sow_animal_id,
      code: 'HV-MED-AMOX',
      date: day(next),
      dose: 20,
      by: 'Visiting vet',
      notes: 'MMA: fever and little milk the day after farrowing',
    });
  }
  const boars = await rows(
    `SELECT animal_id FROM animal_register WHERE animal_type = 'BOAR' AND status = 'ACTIVE' ORDER BY animal_code`,
  );
  for (const b of boars)
    plan.push({
      animal_id: b.animal_id,
      code: 'HV-MED-IVER',
      date: '2026-12-01',
      dose: 9,
      by: 'Kudzai Mhlanga',
      notes: 'Routine deworming',
    });
  for (const t of plan) {
    const r = await call('POST', `/animal/${t.animal_id}/medications`, {
      item_id: items.get(t.code),
      administered_date: t.date,
      dose_qty: t.dose,
      uom: 'ML',
      administered_by: t.by,
      notes: t.notes,
    });
    if (!ok(r)) throw new Error(`Treatment ${t.code} on ${t.date}: ${why(r)}`);
  }
  console.log(
    `  treatments: ${plan.length} recorded (${due.length} boosters, ${Math.min(farrowed.length, 4)} oxytocin, ${Math.max(farrowed.length - 4, 0)} MMA, ${boars.length} boars dewormed)`,
  );
}

/** A saved feed forecast run for each farm that keeps pigs, as of the stage 4 day. */
async function ensureForecastRuns(): Promise<void> {
  let created = 0;
  for (const code of HV_FORECAST_FARMS) {
    const [farm] = await rows(
      `SELECT location_id FROM location_master WHERE location_code = ? AND location_type = 'FARM' AND deleted_at IS NULL`,
      [code],
    );
    const [{ n }] = await rows(
      'SELECT COUNT(*) n FROM feed_forecast_run WHERE farm_id = ? AND planning_date = ? AND archived_at IS NULL',
      [farm.location_id, HV_STAGE4_DAY],
    );
    if (Number(n) > 0) continue;
    const r = await call('POST', '/feed-forecast/runs', {
      farmId: farm.location_id,
      planningDate: HV_STAGE4_DAY,
    });
    if (!ok(r)) throw new Error(`Forecast run ${code}: ${why(r)}`);
    created += 1;
  }
  console.log(`  feed forecast runs: ${created} saved for ${HV_STAGE4_DAY}`);
}

/**
 * The company's own accounting months, April 2026 to April 2027, each fiscal year starting in April. The months made
 * with the logistics build on 2 Dec are tenant-wide (no company), and Monthly Ops reads only the company's months,
 * so it found no fiscal year. Nothing else reads them; the tenant-wide months are left as they are.
 */
async function ensureAccountingMonths(company: string): Promise<void> {
  const have = new Set(
    (
      await rows(
        "SELECT DATE_FORMAT(starting_date, '%Y-%m-%d') d FROM accounting_period WHERE company_id = ? AND deleted_at IS NULL",
        [company],
      )
    ).map((r) => r.d),
  );
  let created = 0;
  for (let i = 0; i <= 12; i += 1) {
    const start = new Date(Date.UTC(2026, 3 + i, 1));
    const starting_date = start.toISOString().slice(0, 10);
    if (have.has(starting_date)) continue;
    const r = await call('POST', '/accounting-period', {
      company_id: company,
      starting_date,
      name: start.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' }),
      new_fiscal_year: start.getUTCMonth() === 3,
    });
    if (!ok(r)) throw new Error(`Accounting month ${starting_date}: ${why(r)}`);
    created += 1;
  }
  console.log(`  accounting months: ${created} created for the company`);
}

/**
 * Kudzai Mhlanga's Head of Farm role gets Hillside's piggery work (HV_HEAD_OF_FARM_GRANTS). Saving a role replaces
 * its whole list, so the logistics approval it was made for is sent with it. Skipped when the role already holds
 * exactly this list.
 */
async function ensureHeadOfFarmAccess(): Promise<void> {
  const [role] = await rows(
    `SELECT role_id FROM role_master WHERE role_code = 'HEAD_OF_FARM'`,
  );
  if (!role) throw new Error('No Head of Farm role on this tenant.');
  const ACTIONS = [
    'view',
    'create',
    'edit',
    'delete',
    'approve',
    'export',
    'print',
  ];
  const key = (m: string, r: string, a: string[]) =>
    `${m}.${r}:${[...a].sort().join(',')}`;
  const want = HV_HEAD_OF_FARM_GRANTS.map(([m, r, a]) =>
    key(m, r, a.split(',')),
  ).sort();
  const have = (
    await rows(`SELECT * FROM role_permissions WHERE role_id = ?`, [
      role.role_id,
    ])
  )
    .map((p) =>
      key(
        p.module_code,
        p.resource,
        ACTIONS.filter((a) => Number(p[`can_${a}`]) === 1),
      ),
    )
    .sort();
  if (JSON.stringify(have) === JSON.stringify(want)) {
    console.log(
      '  Head of Farm role: already holds the Hillside piggery access',
    );
    return;
  }
  const r = await call('POST', `/role/permissions/${role.role_id}`, {
    permissions: HV_HEAD_OF_FARM_GRANTS.map(([module_code, resource, a]) => ({
      module_code,
      resource,
      ...Object.fromEntries(a.split(',').map((x) => [`can_${x}`, true])),
    })),
  });
  if (!ok(r)) throw new Error(`Head of Farm permissions: ${why(r)}`);
  console.log(
    `  Head of Farm role: ${HV_HEAD_OF_FARM_GRANTS.length} permission rows (was ${have.length})`,
  );
}

/**
 * A Sable Ridge kill sheet for each finisher batch sold (lib/highveld-kill-sheets.ts), filed under the selling farm
 * and killed on the day of the sale: uploaded to preview with its product summary, then confirmed. A batch whose
 * sheet is already imported is skipped; one left at preview is confirmed.
 */
async function ensureKillSheets(): Promise<void> {
  const sold = await rows(
    `SELECT b.batch_id, b.batch_no, b.farm_id, DATE_FORMAT(e.posting_date, '%Y-%m-%d') sold_on, -SUM(e.quantity) head
       FROM bio_asset_ledger e JOIN batch_header b ON b.batch_id = e.batch_id
      WHERE e.document_type = 'BATCH_DISPOSAL' AND e.transaction_type = 'SALES'
      GROUP BY b.batch_id, b.batch_no, b.farm_id, sold_on ORDER BY sold_on`,
  );
  const existing = new Map(
    (
      await rows(
        `SELECT batch_id, import_id, status FROM kill_sheet_import ORDER BY status = 'IMPORTED'`,
      )
    ).map((r) => [r.batch_id, r]),
  );
  let imported = 0;
  let head = 0;
  for (const b of sold) {
    const have = existing.get(b.batch_id);
    if (have?.status === 'IMPORTED') continue;
    let importId = have?.import_id as string | undefined;
    if (!importId) {
      const sheet = buildKillSheet(
        b.batch_no,
        b.sold_on,
        Math.round(Number(b.head)),
        470000000 + Number(String(b.batch_no).replace(/\D/g, '')) * 1000,
      );
      const form = new FormData();
      form.append('farm_id', b.farm_id);
      form.append('batch_id', b.batch_id);
      form.append(
        'individual',
        new Blob([sheet.individual]),
        sheet.individualName,
      );
      form.append('summary', new Blob([sheet.summary]), sheet.summaryName);
      const res = await fetch(`${API}/kill-sheets/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json().catch(() => null);
      const preview = payload({ data });
      if (!res.ok || !preview?.import_id)
        throw new Error(
          `Kill sheet ${b.batch_no}: ${why({ data })} ${preview?.reconciliation ?? ''} ${JSON.stringify(preview?.issues ?? '')}`,
        );
      if (preview.reconciliation_status !== 'MATCHED')
        throw new Error(
          `Kill sheet ${b.batch_no} did not reconcile (${preview.reconciliation_status}); left at preview.`,
        );
      importId = preview.import_id;
    }
    const r = await call('POST', `/kill-sheets/${importId}/confirm`, {});
    if (!ok(r)) throw new Error(`Confirm kill sheet ${b.batch_no}: ${why(r)}`);
    imported += 1;
    head += Math.round(Number(b.head));
  }
  console.log(
    `  kill sheets: ${imported} imported from ${HV_ABATTOIR} (${head} carcasses), of ${sold.length} batches sold`,
  );
}

/** The company's registration number (HV_REGISTRATION_NO), set through the company edit a user makes. */
async function ensureRegistrationNo(company: string): Promise<void> {
  const [c] = await rows(
    'SELECT registration_no FROM company_master WHERE company_id = ?',
    [company],
  );
  if (c?.registration_no === HV_REGISTRATION_NO) {
    console.log(`  registration number: already ${HV_REGISTRATION_NO}`);
    return;
  }
  const r = await call('PUT', `/company/${company}`, {
    registration_no: HV_REGISTRATION_NO,
  });
  if (!ok(r)) throw new Error(`Company registration number: ${why(r)}`);
  console.log(`  registration number: set to ${HV_REGISTRATION_NO}`);
}

/** One FARM cost centre per farm, coded CC-<farm code>, which the GM dashboard reads overheads by. */
async function ensureFarmCostCentres(
  company: string,
): Promise<Map<string, string>> {
  const farms = await rows(
    `SELECT location_code, location_name FROM location_master WHERE location_type = 'FARM' AND deleted_at IS NULL ORDER BY location_code`,
  );
  const have = new Map<string, string>(
    (
      await rows(
        'SELECT cost_center_id, cost_center_code FROM cost_center_master WHERE company_id = ? AND deleted_at IS NULL',
        [company],
      )
    ).map((c) => [c.cost_center_code, c.cost_center_id]),
  );
  let created = 0;
  for (const f of farms) {
    const code = `CC-${f.location_code}`;
    if (have.has(code)) continue;
    const r = await call('POST', '/cost-center', {
      company_id: company,
      cost_center_code: code,
      cost_center_name: f.location_name,
      cost_center_type: 'FARM',
    });
    if (!ok(r)) throw new Error(`Cost centre ${code}: ${why(r)}`);
    have.set(code, payload(r).cost_center_id);
    created += 1;
  }
  console.log(`  farm cost centres: ${created} created, ${farms.length} farms`);
  return have;
}

/**
 * Staff and other overheads for each farm and closed reporting period (HV_OVERHEADS), entered as a journal and posted.
 * A period whose journal for the farm already exists is skipped; one left as a draft is posted.
 */
async function ensureOverheads(company: string): Promise<void> {
  const centres = await ensureFarmCostCentres(company);
  const { staffAccount, otherAccount, bankAccount } = HV_OVERHEADS;
  const accounts = new Map<string, string>(
    (
      await rows(
        'SELECT gl_account_id, account_code FROM gl_account_master WHERE company_id = ? AND account_code IN (?, ?, ?)',
        [company, staffAccount, otherAccount, bankAccount],
      )
    ).map((a) => [a.account_code, a.gl_account_id]),
  );
  for (const code of [staffAccount, otherAccount, bankAccount])
    if (!accounts.has(code))
      throw new Error(`No GL account ${code} for the company.`);
  const periods = await rows(
    `SELECT period_code, DATE_FORMAT(end_date, '%Y-%m-%d') e, DATEDIFF(end_date, start_date) + 1 days
       FROM reporting_period
      WHERE deleted_at IS NULL AND period_code >= ? AND end_date < ? ORDER BY start_date`,
    [HV_OVERHEADS.firstPeriod, HV_STAGE4_DAY],
  );
  const existing = new Map<string, { journal_id: string; status: string }>(
    (
      await rows(
        `SELECT journal_id, description, status FROM journal_header WHERE company_id = ? AND description LIKE 'Overheads %'`,
        [company],
      )
    ).map((j) => [j.description, j]),
  );
  const money = (n: number) => Math.round(n * 100) / 100;
  let created = 0;
  let posted = 0;
  let total = 0;
  for (const p of periods)
    for (const [farm, o] of Object.entries(HV_BUDGET.overheadsPer4Weeks)) {
      const description = `Overheads ${farm} ${p.period_code}`;
      let j = existing.get(description);
      if (!j) {
        const cc = centres.get(`CC-${farm}`);
        if (!cc) throw new Error(`No cost centre CC-${farm}.`);
        const scale = Number(p.days) / 28;
        const staff = money(o.staff * scale);
        const other = money(o.other * scale);
        const r = await call('POST', '/journal', {
          company_id: company,
          posting_date: p.e,
          description,
          lines: [
            {
              gl_account_id: accounts.get(staffAccount),
              cost_center_id: cc,
              debit_amount: staff,
              credit_amount: 0,
              description: `Staff overheads ${p.period_code}`,
            },
            {
              gl_account_id: accounts.get(otherAccount),
              cost_center_id: cc,
              debit_amount: other,
              credit_amount: 0,
              description: `Other overheads ${p.period_code}`,
            },
            {
              gl_account_id: accounts.get(bankAccount),
              debit_amount: 0,
              credit_amount: money(staff + other),
              description: `Overheads paid ${p.period_code}`,
            },
          ],
        });
        if (!ok(r)) throw new Error(`${description}: ${why(r)}`);
        j = { journal_id: payload(r).journal_id, status: 'DRAFT' };
        created += 1;
        total += staff + other;
      }
      if (j.status !== 'POSTED') {
        const r = await call('POST', `/journal/${j.journal_id}/post`, {});
        if (!ok(r)) throw new Error(`Post ${description}: ${why(r)}`);
        posted += 1;
      }
    }
  console.log(
    `  overheads: ${created} journals created (${money(total)}), ${posted} posted, over ${periods.length} periods`,
  );
}

async function stage4(): Promise<void> {
  console.log(`Highveld stage 4 on tenant ${TENANT_CODE}, against ${API}`);
  await login();
  const company = await companyId();
  await ensureAccountingMonths(company);
  await ensureRegistrationNo(company);
  await ensureOverheads(company);
  await ensureStage4Masters();
  await ensureBudget();
  await ensureTreatments();
  await ensureForecastRuns();
  await ensureHeadOfFarmAccess();
  await ensureKillSheets();
  const count = async (sql: string) => Number((await rows(sql))[0].n);
  console.log('\nRead back from MySQL:');
  for (const [label, sql] of [
    [
      'company accounting months',
      'SELECT COUNT(*) n FROM accounting_period WHERE company_id IS NOT NULL AND deleted_at IS NULL',
    ],
    [
      'kill sheets imported',
      "SELECT COUNT(*) n FROM kill_sheet_import WHERE status = 'IMPORTED'",
    ],
    ['carcasses', 'SELECT COUNT(*) n FROM kill_sheet_carcass'],
    [
      'customers',
      'SELECT COUNT(*) n FROM customer_master WHERE deleted_at IS NULL',
    ],
    [
      'diseases',
      'SELECT COUNT(*) n FROM disease_master WHERE deleted_at IS NULL',
    ],
    [
      'alert rules',
      'SELECT COUNT(*) n FROM alert_rule WHERE deleted_at IS NULL',
    ],
    [
      'budget lines',
      'SELECT COUNT(*) n FROM gm_budget WHERE is_active = 1 AND deleted_at IS NULL',
    ],
    ['treatments', 'SELECT COUNT(*) n FROM animal_medication_log'],
    [
      'posted overhead journals',
      "SELECT COUNT(*) n FROM journal_header WHERE description LIKE 'Overheads %' AND status = 'POSTED'",
    ],
    [
      'forecast runs',
      'SELECT COUNT(*) n FROM feed_forecast_run WHERE archived_at IS NULL',
    ],
  ])
    console.log(`  ${label.padEnd(26)}  ${await count(sql)}`);
}

async function report(): Promise<void> {
  const count = async (sql: string) => Number((await rows(sql))[0].n);
  console.log('\nRead back from MySQL:');
  console.log(
    `  houses                ${await count(`SELECT COUNT(*) n FROM location_master WHERE location_type='SHED' AND deleted_at IS NULL`)}`,
  );
  console.log(
    `  company stages        ${await count('SELECT COUNT(*) n FROM stage_master WHERE company_id IS NOT NULL AND deleted_at IS NULL')}`,
  );
  console.log(
    `  company breeds        ${await count('SELECT COUNT(*) n FROM breed_master WHERE company_id IS NOT NULL AND deleted_at IS NULL')}`,
  );
  console.log(
    `  company items         ${await count('SELECT COUNT(*) n FROM item_master WHERE company_id IS NOT NULL AND deleted_at IS NULL')}`,
  );
  console.log(
    `  lifecycle standards   ${await count('SELECT COUNT(*) n FROM breed_lifecycle_stages WHERE retired_at IS NULL')}`,
  );
  console.log(
    `  resources             ${await count('SELECT COUNT(*) n FROM resource_master WHERE deleted_at IS NULL')}`,
  );
  console.log(
    `  activities            ${await count('SELECT COUNT(*) n FROM activity_master')}`,
  );
  console.log(
    `  reporting periods     ${await count('SELECT COUNT(*) n FROM reporting_period WHERE deleted_at IS NULL')}`,
  );
  console.log(
    `  KPI metrics           ${await count('SELECT COUNT(*) n FROM kpi_metric_master')}`,
  );
  console.log(
    `  breeding animals      ${await count(`SELECT COUNT(*) n FROM animal_register WHERE status = 'ACTIVE'`)}`,
  );
  console.log(
    `  active batches        ${await count(`SELECT COUNT(*) n FROM batch_header WHERE status = 'ACTIVE' AND deleted_at IS NULL`)}`,
  );
  console.log(
    `  opening head          ${await count('SELECT COALESCE(SUM(opening_quantity), 0) n FROM batch_header WHERE deleted_at IS NULL')}`,
  );
  console.log(
    `  scheduler headers     ${await count('SELECT COUNT(*) n FROM scheduler_header')}`,
  );
}

async function apply(): Promise<void> {
  console.log(
    `Highveld masters and opening herd on tenant ${TENANT_CODE}, against ${API}`,
  );
  await login();
  const company = await companyId();
  await ensureStages(company);
  await ensureBreeds(company);
  await ensureSheds(company);
  await ensureItems(company);
  await ensureResources(company);
  await ensureActivities();
  await ensureReportingPeriods(company);
  await ensureKpiMetrics(company);
  await ensureLifecycle(company);
  await ensureHerd(company);
  await report();
}

if (process.argv.includes('--stage4')) {
  stage4().catch((e: unknown) => {
    console.error(`\nFAILED: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  });
} else if (process.argv.includes('--apply')) {
  apply().catch((e: unknown) => {
    console.error(`\nFAILED: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  });
} else {
  console.log(
    `Would add to tenant ${TENANT_CODE}: ${BBP_STAGE_SEED.length + HV_EXTRA_STAGES.length} company stages, ${HV_BREEDS.length} breeds, ${HV_SHEDS.length} houses, ${HV_ITEMS.length} items,`,
  );
  console.log(
    `  ${HV_RESOURCES.length} resources, the activity catalogue, ${HV_REPORTING_MONTHS.months} reporting periods, ${HV_KPI_METRICS.length} KPI metrics,`,
  );
  console.log(
    `  ${HV_LIFECYCLE.length} lifecycle standards with KPI targets. Run with --apply.`,
  );
}
