/**
 * Highveld stage 6: logistics route stops and item templates, the last two empty screens the app can write to. Every
 * record goes through the app's own endpoints; all of it is invented demo data. Each step skips what is already
 * there, so a rerun adds only what is missing.
 *
 *   HIGHVELD_PASSWORD=<test password> node --env-file-if-exists=.env --import tsx src/scripts/seed-highveld-stage6.ts --apply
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

// Stops add up to each route's distance (GV-HS 85 km, GV-RS 140 km). Stops are only a map aid: they do not change a
// route's distance or any cost estimate.
const STOPS = [
  { route: 'GV-HS', seq: 1, name: 'Norton toll gate', km: 38, minutes: 10 },
  { route: 'GV-HS', seq: 2, name: 'Hillside farm gate', km: 47, minutes: 20 },
  { route: 'GV-RS', seq: 1, name: 'Kadoma weighbridge', km: 70, minutes: 15 },
  { route: 'GV-RS', seq: 2, name: 'Riverside farm gate', km: 70, minutes: 20 },
];
const TEMPLATES = [
  { code: 'MED-VIAL', description: 'Medicine by the vial', type: 'MEDICINE' },
  { code: 'VAC-DOSE', description: 'Vaccine by the dose', type: 'VACCINE' },
  { code: 'FEED-BULK', description: 'Bulk feed, lot tracked', type: 'FEED' },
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
const one = async (sql: string, params: unknown[] = []) =>
  ((await db.query<any[]>(sql, params))[0] as any[])[0];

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
  assertDatabaseAllowed(database, 'seed-highveld-stage6');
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

  await step('route stops', async () => {
    let made = 0;
    for (const s of STOPS) {
      const route = await one(
        'SELECT route_id FROM logistics_route WHERE route_code = ? AND deleted_at IS NULL',
        [s.route],
      );
      if (!route) throw new Error(`route ${s.route} not found`);
      if (
        await one(
          'SELECT 1 x FROM logistics_route_stop WHERE route_id = ? AND stop_seq = ? AND deleted_at IS NULL',
          [route.route_id, s.seq],
        )
      )
        continue;
      await must('POST', '/logistics/route-stop', {
        route_id: route.route_id,
        stop_seq: s.seq,
        stop_name: s.name,
        distance_from_previous_km: s.km,
        stop_minutes: s.minutes,
      });
      made += 1;
    }
    return `${made} created`;
  });

  await step('item templates', async () => {
    // Highveld's company-level item and lot number series.
    const series = async (code: string) =>
      (
        await one(
          'SELECT id FROM no_series WHERE code = ? AND company_id IS NOT NULL AND deleted_at IS NULL',
          [code],
        )
      )?.id;
    const itemSeries = await series('ITEM');
    const lotSeries = await series('ITEM_LOT');
    if (!itemSeries || !lotSeries)
      throw new Error('item or lot number series not found');
    let made = 0;
    for (const t of TEMPLATES) {
      if (
        await one('SELECT 1 x FROM item_template WHERE template_code = ?', [
          t.code,
        ])
      )
        continue;
      await must('POST', '/item-template', {
        company_id: company,
        template_code: t.code,
        template_description: t.description,
        no_series_id: itemSeries,
        item_type: t.type,
        valuation_method: 'FIFO',
        item_tracking: 'LOT',
        item_tracking_no_series_id: lotSeries,
        inventory_type: 'INVENTORY',
        qr_code_enabled: false,
      });
      made += 1;
    }
    return `${made} created`;
  });

  await step('system schedulers', async () => {
    // One per stage, copied from the batch scheduler in use that has the most activities (Triple C was built the same way).
    const sources: any[] = (
      await db.query<any[]>(
        `SELECT h.stage_id, st.stage_code, h.breed_id, h.scheduler_id,
                (SELECT COUNT(*) FROM scheduler_line l WHERE l.scheduler_id = h.scheduler_id) AS n_lines
           FROM scheduler_header h JOIN stage_master st ON st.stage_id = h.stage_id
          WHERE h.breed_id IS NOT NULL`,
      )
    )[0] as any[];
    const best = new Map<string, any>();
    for (const r of sources) {
      const key = `${r.stage_id}|${r.breed_id}`;
      if (
        r.n_lines > 0 &&
        (!best.has(key) || r.n_lines > best.get(key).n_lines)
      )
        best.set(key, r);
    }
    let made = 0;
    for (const r of best.values()) {
      if (
        await one(
          'SELECT 1 x FROM system_scheduler WHERE stage_id = ? AND breed_id = ?',
          [r.stage_id, r.breed_id],
        )
      )
        continue;
      const name = String(r.stage_code)
        .toLowerCase()
        .split('_')
        .map((w: string) => w[0].toUpperCase() + w.slice(1))
        .join(' ');
      const created = await must('POST', '/system-scheduler', {
        company_id: company,
        stage_id: r.stage_id,
        breed_id: r.breed_id,
        scheduler_name: `${name} standard`,
        data_entry_level: 'SHED',
        notes: 'Copied from the batch schedulers in use',
      });
      await must(
        'POST',
        `/system-scheduler/${created.system_scheduler_id}/copy-lines`,
        {
          source_type: 'BATCH',
          source_id: r.scheduler_id,
        },
      );
      made += 1;
    }
    return `${made} created from ${best.size} stages`;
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
    `Would add to tenant ${TENANT_CODE}: ${STOPS.length} route stops and ${TEMPLATES.length} item templates. Run with --apply.`,
  );
