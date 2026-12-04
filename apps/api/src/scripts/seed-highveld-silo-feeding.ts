/**
 * Highveld: every animal is fed from a silo, none from a store. Riverside's Grower and Finisher silos came with the
 * feed-chain seed; this gives Hillside silos for its lactation, creep, sow-and-weaner and gilt feeds, links each silo
 * to the sheds that draw from it, stocks them, and moves the lifecycle feed bands and the active batch and system
 * scheduler feed lines from the bagged items to the bulk ones. Everything goes through the app's own endpoints; all of
 * it is invented demo data. Each step skips what is already there.
 *
 *   HIGHVELD_PASSWORD=<test password> node --env-file-if-exists=.env --import tsx src/scripts/seed-highveld-silo-feeding.ts --apply
 */
import * as mysql from 'mysql2/promise';
import { tenantDatabaseName } from '../core/database/database-names';
import { assertDatabaseAllowed } from '../core/database/database-allowlist';

const API = (
  process.env.NAVFARM_API_URL || 'http://localhost:2877/api/v1'
).replace(/\/$/, '');
const TENANT_CODE = 'example';
const COMPANY_ADMIN = 'chipo.ndlovu@highveldpork.co.zw';
const PASSWORD = process.env.HIGHVELD_PASSWORD || '';
const NOB_LIVESTOCK = '50000000-5000-5000-5000-000000000002';
const LOB_PIGGERY = '60000000-6000-6000-6000-000000000007';

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

// The raw materials and mixes are the feed-chain seed's. Hillside's feeds: one silo each, one feed item per silo.
const RAW = ['HV-RM-MAIZE', 'HV-RM-SOYA', 'HV-RM-BRAN', 'HV-RM-PREMIX'];
const FEEDS = [
  {
    code: 'HV-FEED-LACT-BULK',
    name: 'Lactation Meal Bulk',
    cost: 0.42,
    diet: 3,
    bagged: 'HV-FEED-LACT',
    silo: 'HS-SILO-LACT',
    sheds: ['HS-FAR1', 'HS-FAR2', 'HS-FAR3', 'HS-FAR4'],
    bin: 'HV-MILL/BIN-3',
    formula: 'FF-HV-LACT',
    mix: [600, 270, 100, 30],
    kg: 12000,
  },
  {
    code: 'HV-FEED-CREEP-BULK',
    name: 'Creep Feed Bulk',
    cost: 0.55,
    diet: 4,
    bagged: 'HV-FEED-CREEP',
    silo: 'HS-SILO-CREEP',
    sheds: [
      'HS-FAR1',
      'HS-FAR2',
      'HS-FAR3',
      'HS-FAR4',
      'HS-WEA1',
      'HS-WEA2',
      'HS-WEA3',
      'HS-WEA4',
    ],
    bin: 'HV-MILL/BIN-4',
    formula: 'FF-HV-CREEP',
    mix: [560, 320, 90, 30],
    kg: 6000,
  },
  {
    code: 'HV-FEED-SOW-BULK',
    name: 'Sow and Weaner Pellets Bulk',
    cost: 0.4,
    diet: 5,
    bagged: 'ICAT-001-ITM-0003',
    silo: 'HS-SILO-SOW',
    sheds: [
      'HS-GST1',
      'HS-GST2',
      'HS-SVC',
      'HS-BOAR',
      'HS-WEA1',
      'HS-WEA2',
      'HS-WEA3',
      'HS-WEA4',
    ],
    bin: 'HV-MILL/BIN-5',
    formula: 'FF-HV-SOWWEA',
    mix: [650, 220, 105, 25],
    kg: 15000,
  },
  {
    code: 'HV-FEED-GILT-BULK',
    name: 'Gilt Developer Meal Bulk',
    cost: 0.41,
    diet: 6,
    bagged: 'HV-FEED-GILT',
    silo: 'HS-SILO-GILT',
    sheds: ['HS-GDU'],
    bin: 'HV-MILL/BIN-6',
    formula: 'FF-HV-GILT',
    mix: [630, 240, 100, 30],
    kg: 6000,
  },
];
// Riverside's bagged items already have bulk twins from the feed-chain seed; the system schedulers still carry them.
const EXTRA_MAP: Record<string, string> = {
  'ICAT-001-ITM-0001': 'HV-FEED-GRW-BULK',
  'ICAT-001-ITM-0002': 'HV-FEED-FIN-BULK',
};

let token = '';
let headers: Record<string, string> = {};
async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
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
async function must(method: string, path: string, body?: unknown) {
  const r = await call(method, path, body);
  if (r.status < 200 || r.status >= 300) {
    const m = r.data?.error?.message ?? r.data?.message ?? r.data;
    throw new Error(
      `${method} ${path}: ${r.status} ${typeof m === 'string' ? m : JSON.stringify(m)}`,
    );
  }
  return r.data && typeof r.data === 'object' && 'data' in r.data
    ? r.data.data
    : r.data;
}

let db: mysql.Connection;
const rows = async (sql: string, params: unknown[] = []): Promise<any[]> =>
  (await db.query<any[]>(sql, params))[0] as any[];
const one = async (sql: string, params: unknown[] = []) =>
  (await rows(sql, params))[0];
const locationId = async (code: string): Promise<string | undefined> =>
  (
    await one(
      'SELECT location_id FROM location_master WHERE location_code = ? AND deleted_at IS NULL',
      [code],
    )
  )?.location_id;
const itemId = async (code: string): Promise<string | undefined> =>
  (
    await one(
      'SELECT item_id FROM item_master WHERE item_code = ? AND company_id IS NOT NULL AND deleted_at IS NULL',
      [code],
    )
  )?.item_id;

const failures: string[] = [];
async function step(name: string, fn: () => Promise<string>) {
  try {
    console.log(`  ${name}: ${await fn()}`);
  } catch (e) {
    failures.push(name);
    console.log(`  ${name}: FAILED ${e instanceof Error ? e.message : e}`);
  }
}

async function apply() {
  if (!PASSWORD)
    throw new Error(
      'Set HIGHVELD_PASSWORD to the test password in docs/EXAMPLE-TENANT.md.',
    );
  const database = tenantDatabaseName(TENANT_CODE);
  assertDatabaseAllowed(database, 'seed-highveld-silo-feeding');
  db = await mysql.createConnection({
    host: process.env.DATABASE_HOST || 'localhost',
    port: Number(process.env.DATABASE_PORT || 3306),
    user: process.env.DATABASE_USERNAME || 'root',
    password: process.env.DATABASE_PASSWORD || '',
    database,
  });
  const session = await must('POST', '/auth/login', {
    email: COMPANY_ADMIN,
    password: PASSWORD,
  });
  token = session.access_token ?? session.accessToken;
  const company = (
    await one('SELECT company_id FROM company_master WHERE deleted_at IS NULL')
  ).company_id;
  const area = (
    await one(
      "SELECT area_id FROM operational_area_master WHERE area_code = 'PIG' AND is_active = 1",
    )
  ).area_id;
  headers = {
    'x-active-company-id': company,
    'x-active-operational-area-id': area,
  };
  const hillside = (await locationId('LOC-002'))!;
  const hillsideAddress = (
    await one(
      'SELECT location_address FROM location_master WHERE location_id = ?',
      [hillside],
    )
  ).location_address;
  const greenValleyAddress = (
    await one(
      "SELECT location_address FROM location_master WHERE location_code = 'LOC-001'",
    )
  ).location_address;
  const today = day(0);

  await step('bulk feed items', async () => {
    const category = (
      await one(
        "SELECT category_id FROM item_master WHERE item_code = 'ICAT-001-ITM-0001'",
      )
    ).category_id;
    let made = 0;
    for (const f of FEEDS) {
      if (await itemId(f.code)) continue;
      await must('POST', '/item', {
        company_id: company,
        item_code: f.code,
        item_name: f.name,
        item_type: 'FEED',
        category_id: category,
        uom_primary: 'KG',
        valuation_method: 'FIFO',
        is_lot_tracked: false,
        standard_cost: f.cost,
        feed_form: 'BULK',
        diet_no: f.diet,
      });
      made += 1;
    }
    return `${made} created`;
  });

  await step('feed formulas', async () => {
    let made = 0;
    for (const f of FEEDS) {
      if (
        await one(
          'SELECT 1 x FROM feed_formula_master WHERE formula_code = ?',
          [f.formula],
        )
      )
        continue;
      const ingredients: Record<string, unknown>[] = [];
      for (const [i, code] of RAW.entries())
        ingredients.push({
          item_id: await itemId(code),
          quantity: f.mix[i],
          unit: 'KG',
          inclusion_pct: f.mix[i] / 10,
        });
      await must('POST', '/feed-formula', {
        company_id: company,
        formula_code: f.formula,
        formula_name: `${f.name} — 1 tonne`,
        target_item_id: await itemId(f.code),
        batch_size: 1000,
        batch_unit: 'KG',
        description: 'DEMO formula',
        ingredients,
      });
      made += 1;
    }
    return `${made} created`;
  });

  await step('mill bins', async () => {
    const mill = await locationId('HV-MILL');
    if (!mill)
      throw new Error('HV-MILL not found: run the feed-chain seed first');
    let made = 0;
    for (const f of FEEDS) {
      if (await locationId(f.bin)) continue;
      await must('POST', '/location', {
        company_id: company,
        nob_id: NOB_LIVESTOCK,
        lob_id: LOB_PIGGERY,
        location_code: f.bin,
        location_name: `${f.name} Bin ${f.diet}`,
        location_type: 'BIN',
        parent_location_id: mill,
        location_address: greenValleyAddress,
        bin_capacity_ton: 30,
        bin_feed_type: 'BULK',
      });
      made += 1;
    }
    return `${made} created`;
  });

  await step('silos and shed links', async () => {
    let made = 0;
    for (const f of FEEDS) {
      if (await locationId(f.silo)) continue;
      // The natural sheds plus any shed with an active batch that eats this feed today.
      const codes = new Set(f.sheds);
      for (const r of await rows(
        `SELECT DISTINCT sh.location_code FROM scheduler_line l
           JOIN scheduler_header h ON h.scheduler_id = l.scheduler_id
           JOIN batch_header b ON b.batch_id = h.batch_id
           JOIN location_master sh ON sh.location_id = b.shed_id
          WHERE b.status = 'ACTIVE' AND l.is_active = 1 AND l.item_id = ? AND sh.farm_id = ?`,
        [await itemId(f.bagged), hillside],
      ))
        codes.add(r.location_code);
      const sheds: string[] = [];
      for (const c of codes) {
        const id = await locationId(c);
        if (id) sheds.push(id);
      }
      const silo = await must('POST', '/location', {
        company_id: company,
        nob_id: NOB_LIVESTOCK,
        lob_id: LOB_PIGGERY,
        location_code: f.silo,
        location_name: `Hillside ${f.name} Silo`,
        location_type: 'SILO',
        parent_location_id: hillside,
        location_address: hillsideAddress,
        silo_capacity_kg: 20000,
        silo_capacity_uom: 'KG',
        silo_reorder_days: 3,
        low_level_kg: 3000,
        high_level_kg: 18000,
        silo_feed_type: 'BULK',
        attached_sheds: sheds,
      });
      const row = await one(
        'SELECT status FROM location_master WHERE location_id = ?',
        [silo.location_id],
      );
      if (row.status !== 'ACTIVE')
        await must('PUT', `/location/${silo.location_id}`, {
          status: 'ACTIVE',
          attached_sheds: sheds,
        });
      made += 1;
    }
    return `${made} created`;
  });

  await step('bin diet assignments', async () => {
    let made = 0;
    for (let offset = -1; offset <= 13; offset += 1)
      for (const f of FEEDS) {
        const bin = await locationId(f.bin);
        if (
          await one(
            'SELECT 1 x FROM bin_diet_assignment WHERE bin_location_id = ? AND production_date = ? AND deleted_at IS NULL',
            [bin, day(offset)],
          )
        )
          continue;
        await must('POST', '/bin-diet-assignment', {
          company_id: company,
          bin_location_id: bin,
          feed_item_id: await itemId(f.code),
          production_date: day(offset),
          diet_priority: f.diet,
        });
        made += 1;
      }
    return `${made} created`;
  });

  await step('silo stock', async () => {
    // Feed reaches a silo only through a Transfer Order receipt: bought in to the farm store, then transferred on.
    const store = (await locationId('LOC-002/STORE-001'))!;
    let made = 0;
    for (const f of FEEDS) {
      const silo = (await locationId(f.silo))!;
      if (
        await one(
          'SELECT 1 x FROM inventory_ledger WHERE warehouse_id = ? LIMIT 1',
          [silo],
        )
      )
        continue;
      const item = (await itemId(f.code))!;
      const grn = await must('POST', '/goods-receipt', {
        company_id: company,
        warehouse_id: store,
        posting_date: today,
        external_reference_no: 'Bought-in feed delivery (DEMO)',
        lines: [{ item_id: item, quantity: f.kg, uom: 'KG', rate: f.cost }],
      });
      await must('POST', `/goods-receipt/${grn.receipt_id}/post`, {});
      const to = await must('POST', '/stock-transfer', {
        company_id: company,
        from_warehouse_id: store,
        to_warehouse_id: silo,
        posting_date: today,
        remarks: 'Store to silo (DEMO)',
        lines: [{ item_id: item, quantity: f.kg, uom: 'KG' }],
      });
      await must('POST', `/stock-transfer/${to.transfer_id}/ship`, {});
      await must('POST', `/stock-transfer/${to.transfer_id}/receive`, {});
      made += 1;
    }
    return `${made} silos filled`;
  });

  // Every bagged feed with a bulk twin, whichever farm eats it.
  const twins = new Map<string, { code: string; name: string }>();
  for (const f of FEEDS) twins.set(f.bagged, { code: f.code, name: f.name });
  for (const [bagged, bulk] of Object.entries(EXTRA_MAP)) {
    const name = (
      await one(
        'SELECT item_name FROM item_master WHERE item_code = ? AND company_id IS NOT NULL',
        [bulk],
      )
    )?.item_name;
    if (name) twins.set(bagged, { code: bulk, name });
  }

  await step('lifecycle feed bands', async () => {
    // A stage is several rows (one per feed line) edited through its first row, so the whole stage is saved with
    // feed_lines; saving a later row alone would change the first row's feed instead.
    const itemOf = new Map<string, string>();
    for (const [bagged, bulk] of twins)
      itemOf.set((await itemId(bagged))!, (await itemId(bulk.code))!);
    const all = await rows(
      `SELECT * FROM breed_lifecycle_stages WHERE retired_at IS NULL AND is_active = 1 ORDER BY period_from`,
    );
    const groups = new Map<string, any[]>();
    for (const r of all) {
      const key = [
        r.breed_id,
        r.stage_id,
        r.farm_id,
        r.season_type,
        r.category,
        r.company_id,
      ].join('|');
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    let changed = 0;
    for (const group of groups.values()) {
      if (!group.some((r) => itemOf.has(r.feed_item_id))) continue;
      await must('PUT', `/breed-lifecycle-stage/${group[0].lifecycle_id}`, {
        feed_lines: group.map((r) => ({
          period_from: r.period_from,
          period_to: r.period_to,
          feed_item_id: itemOf.get(r.feed_item_id) ?? r.feed_item_id,
          feed_form: r.feed_form,
          feed_qty_per_head_per_day_kg: Number(
            r.feed_qty_per_head_per_day ?? r.feed_qty_per_head_per_day_kg,
          ),
          feed_qty_uom: r.feed_qty_uom,
          feed_wastage_pct:
            r.feed_wastage_pct == null ? null : Number(r.feed_wastage_pct),
        })),
      });
      changed += 1;
    }
    return `${changed} stages moved`;
  });

  await step('active batch feed lines', async () => {
    let changed = 0;
    for (const [bagged, bulk] of twins) {
      const old = await one(
        'SELECT item_name FROM item_master WHERE item_code = ? AND company_id IS NOT NULL',
        [bagged],
      );
      for (const l of await rows(
        `SELECT l.line_id, l.scheduler_id, l.standard_qty, l.qty_basis, l.activity_name FROM scheduler_line l
           JOIN scheduler_header h ON h.scheduler_id = l.scheduler_id
           JOIN batch_header b ON b.batch_id = h.batch_id
          WHERE b.status = 'ACTIVE' AND l.is_active = 1 AND l.item_id = ?`,
        [await itemId(bagged)],
      )) {
        await must(
          'PUT',
          `/scheduler-header/${l.scheduler_id}/lines/${l.line_id}`,
          {
            item_id: await itemId(bulk.code),
            standard_qty: Number(l.standard_qty),
            qty_basis: l.qty_basis,
            item_description: bulk.name,
            activity_name: String(l.activity_name).replace(
              old.item_name,
              bulk.name,
            ),
          },
        );
        changed += 1;
      }
    }
    return `${changed} lines moved`;
  });

  await step('system scheduler feed lines', async () => {
    let changed = 0;
    for (const [bagged, bulk] of twins) {
      const old = await one(
        'SELECT item_name FROM item_master WHERE item_code = ? AND company_id IS NOT NULL',
        [bagged],
      );
      for (const l of await rows(
        'SELECT line_id, system_scheduler_id, standard_qty, qty_basis, activity_name FROM system_scheduler_line WHERE is_active = 1 AND item_id = ?',
        [await itemId(bagged)],
      )) {
        await must(
          'PUT',
          `/system-scheduler/${l.system_scheduler_id}/lines/${l.line_id}`,
          {
            item_id: await itemId(bulk.code),
            standard_qty: Number(l.standard_qty),
            qty_basis: l.qty_basis,
            item_description: bulk.name,
            activity_name: String(l.activity_name).replace(
              old.item_name,
              bulk.name,
            ),
          },
        );
        changed += 1;
      }
    }
    return `${changed} lines moved`;
  });

  await db.end();
  if (failures.length) {
    console.log(`\n${failures.length} step(s) failed: ${failures.join(', ')}`);
    process.exitCode = 1;
  }
}

if (process.argv.includes('--apply'))
  apply().catch((e: unknown) => {
    console.error(`\nFAILED: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  });
else
  console.log(
    `Would give Hillside ${FEEDS.length} feed silos and move every bagged feed line to bulk. Run with --apply.`,
  );
