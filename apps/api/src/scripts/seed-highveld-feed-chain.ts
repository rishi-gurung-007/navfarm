/**
 * Highveld stage 5: the feed mill, silo, requisition, stock and quality screens that stages 1-4 leave empty. Highveld
 * began with bagged feed in farm stores; this adds a mill with two bins at Green Valley, bulk grower and finisher
 * meal, and two silos at Riverside, and moves Riverside's grower and finisher feeding to them from here on. Every
 * record is written through the app's own endpoints, dated today or yesterday; all of it is invented demo data.
 * Feed plans are not seeded: no part of the app writes them.
 *
 * Each step skips what is already there, so a rerun adds only what is missing.
 *
 *   HIGHVELD_PASSWORD=<test password> node --env-file-if-exists=.env --import tsx src/scripts/seed-highveld-feed-chain.ts --apply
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

const day = (offset: number) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const TODAY = day(0);
const YESTERDAY = day(-1);
const TOMORROW = day(1);

const BULK = [
  {
    code: 'HV-FEED-GRW-BULK',
    name: 'Grower Meal Bulk',
    cost: 0.39,
    diet: 1,
    stage: 'GROWER',
    bagged: 'ICAT-001-ITM-0001',
    silo: 'RS-SILO-GRW',
    sheds: ['RS-GRO1', 'RS-GRO2', 'RS-GRO3'],
    bin: 'HV-MILL/BIN-1',
    formula: 'FF-HV-GROWER',
    mix: [640, 230, 100, 30],
    produced: 9000,
    ordered: 6000,
  },
  {
    code: 'HV-FEED-FIN-BULK',
    name: 'Finisher Meal Bulk',
    cost: 0.37,
    diet: 2,
    stage: 'FINISHER',
    bagged: 'ICAT-001-ITM-0002',
    silo: 'RS-SILO-FIN',
    sheds: ['RS-FIN1', 'RS-FIN2', 'RS-FIN3'],
    bin: 'HV-MILL/BIN-2',
    formula: 'FF-HV-FINISH',
    mix: [680, 180, 115, 25],
    produced: 12000,
    ordered: 9000,
  },
];
const RAW = [
  { code: 'HV-RM-MAIZE', name: 'Maize Grain', cost: 0.28 },
  { code: 'HV-RM-SOYA', name: 'Soya Bean Meal', cost: 0.62 },
  { code: 'HV-RM-BRAN', name: 'Wheat Bran', cost: 0.18 },
  { code: 'HV-RM-PREMIX', name: 'Pig Vitamin and Mineral Premix', cost: 1.9 },
];
const QC_PARAMS = [
  {
    param_code: 'LIVE-WT',
    param_name: 'Live Weight at Sale',
    param_type: 'NUMERIC',
    uom: 'KG',
    min_value: 95,
    max_value: 125,
    target_value: 110,
  },
  {
    param_code: 'BACKFAT',
    param_name: 'Backfat P2',
    param_type: 'NUMERIC',
    uom: 'MM',
    min_value: 8,
    max_value: 16,
    target_value: 12,
  },
  {
    param_code: 'HEALTHY',
    param_name: 'Free of Lesions',
    param_type: 'BOOLEAN',
  },
];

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
type Reply = Awaited<ReturnType<typeof call>>;
const ok = (r: Reply) => r.status >= 200 && r.status < 300;
const why = (r: Reply) => {
  const m = r.data?.error?.message ?? r.data?.message ?? r.data;
  return `${r.status} ${typeof m === 'string' ? m : JSON.stringify(m)}`;
};
async function must(method: string, path: string, body?: unknown) {
  const r = await call(method, path, body);
  if (!ok(r)) throw new Error(`${method} ${path}: ${why(r)}`);
  return r.data && typeof r.data === 'object' && 'data' in r.data
    ? r.data.data
    : r.data;
}

let db: mysql.Connection;
async function rows(sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await db.query<any[]>(sql, params);
  return r;
}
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
  assertDatabaseAllowed(database, 'seed-highveld-feed-chain');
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
  const riverside = (await locationId('LOC-003'))!;
  const riversideAddress = (
    await one(
      'SELECT location_address FROM location_master WHERE location_id = ?',
      [riverside],
    )
  ).location_address;
  const greenValleyAddress = (
    await one(
      "SELECT location_address FROM location_master WHERE location_code = 'LOC-001'",
    )
  ).location_address;

  await step('feed and raw material items', async () => {
    const category = (
      await one(
        "SELECT category_id FROM item_master WHERE item_code = 'ICAT-001-ITM-0001'",
      )
    ).category_id;
    let made = 0;
    for (const f of BULK) {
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
    for (const r of RAW) {
      if (await itemId(r.code)) continue;
      await must('POST', '/item', {
        company_id: company,
        item_code: r.code,
        item_name: r.name,
        item_type: 'RAW_MATERIAL',
        category_id: category,
        uom_primary: 'KG',
        valuation_method: 'FIFO',
        is_lot_tracked: false,
        standard_cost: r.cost,
      });
      made += 1;
    }
    return `${made} created`;
  });

  await step('feed formulas', async () => {
    let made = 0;
    for (const f of BULK) {
      if (
        await one(
          'SELECT 1 x FROM feed_formula_master WHERE formula_code = ?',
          [f.formula],
        )
      )
        continue;
      const ingredients: Record<string, unknown>[] = [];
      for (const [i, r] of RAW.entries())
        ingredients.push({
          item_id: await itemId(r.code),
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

  await step('mill and bins', async () => {
    let mill = await locationId('HV-MILL');
    let made = 0;
    if (!mill) {
      const m = await must('POST', '/location', {
        company_id: company,
        nob_id: NOB_LIVESTOCK,
        lob_id: LOB_PIGGERY,
        location_code: 'HV-MILL',
        location_name: 'Green Valley Feed Mill',
        location_type: 'MILL',
        location_address: greenValleyAddress,
        mill_daily_capacity_ton: 60,
        mill_hourly_capacity_ton: 6,
        mill_bulk_daily_allocation_ton: 45,
        mill_bagged_daily_allocation_ton: 15,
      });
      mill = m.location_id;
      made += 1;
    }
    for (const [i, f] of BULK.entries()) {
      if (await locationId(f.bin)) continue;
      await must('POST', '/location', {
        company_id: company,
        nob_id: NOB_LIVESTOCK,
        lob_id: LOB_PIGGERY,
        location_code: f.bin,
        location_name: `${f.name} Bin ${i + 1}`,
        location_type: 'BIN',
        parent_location_id: mill,
        location_address: greenValleyAddress,
        bin_capacity_ton: 30,
        bin_feed_type: 'BULK',
      });
      made += 1;
    }
    return `${made} locations created`;
  });

  await step('silos and shed links', async () => {
    let made = 0;
    for (const f of BULK) {
      if (await locationId(f.silo)) continue;
      const sheds: (string | undefined)[] = [];
      for (const s of f.sheds) sheds.push(await locationId(s));
      const silo = await must('POST', '/location', {
        company_id: company,
        nob_id: NOB_LIVESTOCK,
        lob_id: LOB_PIGGERY,
        location_code: f.silo,
        location_name: `Riverside ${f.name} Silo`,
        location_type: 'SILO',
        parent_location_id: riverside,
        location_address: riversideAddress,
        silo_capacity_kg: 20000,
        silo_capacity_uom: 'KG',
        silo_reorder_days: 3,
        low_level_kg: 4000,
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
    return `${made} silos created`;
  });

  await step('bin diet assignments', async () => {
    let made = 0;
    for (let offset = -1; offset <= 13; offset += 1)
      for (const f of BULK) {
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

  await step('mill production output', async () => {
    let made = 0;
    for (const f of BULK) {
      const bin = await locationId(f.bin);
      for (const date of [YESTERDAY, TODAY]) {
        const a = await one(
          'SELECT assignment_id FROM bin_diet_assignment WHERE bin_location_id = ? AND production_date = ? AND deleted_at IS NULL',
          [bin, date],
        );
        if (
          await one(
            'SELECT 1 x FROM mill_production_output WHERE assignment_id = ?',
            [a.assignment_id],
          )
        )
          continue;
        await must('POST', '/mill-output', {
          company_id: company,
          production_date: date,
          assignment_id: a.assignment_id,
          quantity_kg: f.produced,
          remarks: 'DEMO mill run',
        });
        made += 1;
      }
    }
    return `${made} posted`;
  });

  await step('Riverside lifecycle feed moved to bulk', async () => {
    let changed = 0;
    for (const f of BULK) {
      const bagged = await itemId(f.bagged);
      const bulk = await itemId(f.code);
      for (const r of await rows(
        'SELECT lifecycle_id FROM breed_lifecycle_stages WHERE retired_at IS NULL AND feed_item_id = ? AND farm_id = ?',
        [bagged, riverside],
      )) {
        await must('PUT', `/breed-lifecycle-stage/${r.lifecycle_id}`, {
          feed_item_id: bulk,
        });
        changed += 1;
      }
    }
    return `${changed} bands`;
  });

  await step('Riverside active batch feed lines moved to bulk', async () => {
    let changed = 0;
    for (const f of BULK) {
      const lines = await rows(
        `SELECT l.line_id, l.scheduler_id, l.standard_qty, l.qty_basis FROM scheduler_line l
           JOIN scheduler_header h ON h.scheduler_id = l.scheduler_id
           JOIN stage_master s ON s.stage_id = h.stage_id
           JOIN batch_header b ON b.batch_id = h.batch_id
           JOIN location_master sh ON sh.location_id = b.shed_id
          WHERE b.status = 'ACTIVE' AND sh.farm_id = ? AND s.stage_code = ? AND l.is_active = 1 AND l.item_id = ?`,
        [riverside, f.stage, await itemId(f.bagged)],
      );
      for (const l of lines) {
        await must(
          'PUT',
          `/scheduler-header/${l.scheduler_id}/lines/${l.line_id}`,
          {
            item_id: await itemId(f.code),
            standard_qty: Number(l.standard_qty),
            qty_basis: l.qty_basis,
            item_description: f.name,
            activity_name: `${f.stage === 'GROWER' ? 'Grower' : 'Finisher'} Feed — ${f.name}`,
          },
        );
        changed += 1;
      }
    }
    return `${changed} lines`;
  });

  await step('feed requisitions', async () => {
    if (await one("SELECT 1 x FROM requisition WHERE doc_type = 'FEED'"))
      return 'already there';
    const line = async (f: (typeof BULK)[number], kg: number) => ({
      destination_location_id: await locationId(f.silo),
      item_id: await itemId(f.code),
      quantity_kg: kg,
      proposed_delivery_date: TOMORROW,
    });
    const make = async (remarks: string, lines: unknown[], submit: boolean) => {
      const r = await must('POST', '/feed-requisition', {
        farmId: riverside,
        requisition_date: TODAY,
        remarks,
        lines,
      });
      if (submit)
        await must(
          'POST',
          `/feed-requisition/${r.requisition_id ?? r.id}/submit`,
          {},
        );
    };
    await make(
      'Riverside silo first fill (DEMO)',
      [await line(BULK[0], 6000), await line(BULK[1], 9000)],
      true,
    );
    await make('Finisher top-up (DEMO)', [await line(BULK[1], 3000)], true);
    await make(
      'Grower top-up, still being checked (DEMO)',
      [await line(BULK[0], 3000)],
      false,
    );
    return '3 created (2 submitted, 1 draft)';
  });

  await step('feed requisition approvals', async () => {
    let n = 0;
    for (const a of await rows(
      "SELECT request_id FROM approval_request WHERE doc_type = 'FEED_REQUISITION' AND status = 'PENDING'",
    )) {
      await must('POST', `/approval/${a.request_id}/approve`, {
        remarks: 'Approved for the mill (DEMO)',
      });
      n += 1;
    }
    return `${n} approved`;
  });

  await step('quality parameters', async () => {
    let made = 0;
    for (const p of QC_PARAMS) {
      if (
        await one('SELECT 1 x FROM qc_parameter_master WHERE param_code = ?', [
          p.param_code,
        ])
      )
        continue;
      await must('POST', '/qc-parameter', {
        company_id: company,
        lob_id: LOB_PIGGERY,
        ...p,
      });
      made += 1;
    }
    return `${made} created`;
  });

  await step('quality inspection', async () => {
    if (await one('SELECT 1 x FROM qc_batch_detail')) return 'already there';
    const batch = await one(
      `SELECT b.batch_id, b.batch_no FROM batch_header b JOIN stage_master s ON s.stage_id = b.stage_id
        WHERE b.status = 'ACTIVE' AND s.stage_code = 'FINISHER' ORDER BY b.batch_no LIMIT 1`,
    );
    const params = await rows(
      'SELECT param_id, param_code, param_type FROM qc_parameter_master',
    );
    await must('POST', '/qc', {
      company_id: company,
      source_batch_id: batch.batch_id,
      qc_date: TODAY,
      total_qty_received: 20,
      pass_qty: 19,
      fail_qty: 1,
      disposition: 'ACCEPT',
      qc_notes: 'Pre-sale inspection (DEMO)',
      results: params.map((p) => ({
        param_id: p.param_id,
        actual_value:
          p.param_code === 'LIVE-WT'
            ? '108'
            : p.param_code === 'BACKFAT'
              ? '12'
              : p.param_type === 'GRADE'
                ? 'A'
                : 'true',
        ...(p.param_type === 'GRADE' ? { grade_assigned: 'A' } : {}),
      })),
    });
    return `1 on ${batch.batch_no}`;
  });

  await step('item requisitions', async () => {
    if (await one("SELECT 1 x FROM requisition WHERE doc_type = 'ITEM'"))
      return 'already there';
    const farm = (await locationId('LOC-002'))!;
    const item = await one(
      "SELECT item_id, standard_cost FROM item_master WHERE item_code = 'HV-FEED-LACT'",
    );
    const ids: string[] = [];
    for (const [remarks, qty] of [
      ['Lactation meal for December farrowings (DEMO)', 3000],
      ['Extra lactation meal before the holidays (DEMO)', 5000],
      ['Buffer stock for the store (DEMO)', 1000],
    ] as const) {
      const r = await must('POST', '/requisition', {
        company_id: company,
        farm_id: farm,
        doc_type: 'ITEM',
        purpose: 'PURCHASE',
        requisition_date: TODAY,
        required_date: day(5),
        remarks,
        justification: remarks,
        lines: [
          {
            item_id: item.item_id,
            quantity: qty,
            uom: 'KG',
            est_rate: Number(item.standard_cost),
          },
        ],
      });
      const id = r.requisition_id ?? r.id;
      await must('POST', `/requisition/${id}/submit`, {});
      ids.push(id);
    }
    await must('POST', `/requisition/${ids[0]}/approve`, {});
    await must('POST', `/requisition/${ids[1]}/reject`, {
      rejection_reason: 'Stock is sufficient (DEMO)',
    });
    return '3 created (approved, rejected, waiting)';
  });

  await step('store stock adjustment', async () => {
    if (await one('SELECT 1 x FROM stock_adjustment')) return 'already there';
    const r = await must('POST', '/stock-adjustment', {
      company_id: company,
      warehouse_id: await locationId('LOC-002/STORE-001'),
      posting_date: TODAY,
      reason: 'COUNT_DIFFERENCE',
      remarks: 'Hillside store count (DEMO)',
      lines: [
        {
          item_id: await itemId('HV-FEED-LACT'),
          quantity: -50,
          uom: 'KG',
          remarks: 'One torn bag',
        },
      ],
    });
    await must('POST', `/stock-adjustment/${r.adjustment_id ?? r.id}/post`, {});
    return '1 posted';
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
    `Would add to tenant ${TENANT_CODE}: bulk and raw items, formulas, a mill with bins, Riverside silos, bin diets, mill output, requisitions, quality records and a stock adjustment. Run with --apply.`,
  );
