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
const TENANT_ADMIN = 'farai.mutasa@highveldpork.co.zw';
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

  // Riverside's two silos: feed reaches a silo only through a Transfer Order receipt, so a bought-in delivery is
  // received into the farm store and transferred on. One feed item per silo.
  const SILOS = [
    {
      silo: 'RS-SILO-GRW',
      item: 'HV-FEED-GRW-BULK',
      kg: 6000,
      rate: 0.39,
      counted: 5880,
    },
    {
      silo: 'RS-SILO-FIN',
      item: 'HV-FEED-FIN-BULK',
      kg: 9000,
      rate: 0.37,
      counted: 8920,
    },
  ];
  const riverside = (
    await one(
      "SELECT location_id FROM location_master WHERE location_code = 'LOC-003' AND deleted_at IS NULL",
    )
  ).location_id;
  const today = new Date().toISOString().slice(0, 10);

  await step('silo stock', async () => {
    const store = (
      await one(
        "SELECT location_id FROM location_master WHERE location_code = 'LOC-003/STORE-001' AND deleted_at IS NULL",
      )
    ).location_id;
    let made = 0;
    for (const x of SILOS) {
      const silo = (
        await one(
          'SELECT location_id FROM location_master WHERE location_code = ? AND deleted_at IS NULL',
          [x.silo],
        )
      ).location_id;
      if (
        await one(
          'SELECT 1 x FROM inventory_ledger WHERE warehouse_id = ? LIMIT 1',
          [silo],
        )
      )
        continue;
      const item = (
        await one(
          'SELECT item_id FROM item_master WHERE item_code = ? AND company_id IS NOT NULL AND deleted_at IS NULL',
          [x.item],
        )
      ).item_id;
      const grn = await must('POST', '/goods-receipt', {
        company_id: company,
        warehouse_id: store,
        posting_date: today,
        external_reference_no: 'Bought-in feed delivery (DEMO)',
        lines: [{ item_id: item, quantity: x.kg, uom: 'KG', rate: x.rate }],
      });
      await must('POST', `/goods-receipt/${grn.receipt_id}/post`, {});
      const to = await must('POST', '/stock-transfer', {
        company_id: company,
        from_warehouse_id: store,
        to_warehouse_id: silo,
        posting_date: today,
        remarks: 'Store to silo (DEMO)',
        lines: [{ item_id: item, quantity: x.kg, uom: 'KG' }],
      });
      await must('POST', `/stock-transfer/${to.transfer_id}/ship`, {});
      await must('POST', `/stock-transfer/${to.transfer_id}/receive`, {});
      made += 1;
    }
    return `${made} silos filled`;
  });

  await step('silo stock count', async () => {
    if (
      await one('SELECT 1 x FROM feed_stock_count WHERE farm_id = ? LIMIT 1', [
        riverside,
      ])
    )
      return 'already there';
    const reason = (
      await one(
        "SELECT reason_id FROM reason_master WHERE reason_code = 'ADJ-002' AND company_id IS NOT NULL AND deleted_at IS NULL",
      )
    ).reason_id;
    const ev = await must(
      'GET',
      `/feed-stock-count/evidence?companyId=${company}&farmId=${riverside}`,
    );
    if (!ev.pairs.length) throw new Error('no silo stock to count');
    const counted = new Map(SILOS.map((x) => [x.item, x.counted]));
    const count = await must('POST', '/feed-stock-count', {
      companyId: company,
      farmId: riverside,
      countedAt: ev.countedAt,
      scheduleSource: 'ON_DEMAND',
      countType: 'WEEKLY',
      lines: ev.pairs.map((p: any) => ({
        siloId: p.siloId,
        itemId: p.itemId,
        countedQtyKg: counted.get(p.itemCode),
        reasonId: reason,
      })),
    });
    await must('POST', `/feed-stock-count/${count.count_id}/submit`, {});
    // Left waiting for approval on purpose: approving and posting it is a step in the demo.
    return 'created and submitted (waiting for approval)';
  });

  await step('notification settings', async () => {
    let made = 0;
    for (const n of [
      {
        channel: 'EMAIL',
        smtp_host: 'smtp.example.com',
        smtp_port: 587,
        from_email: 'alerts@example.com',
        from_name: 'NAVFarm Highveld (DEMO)',
      },
      {
        channel: 'WEBHOOK',
        webhook_url: 'https://example.com/navfarm-webhook',
      },
    ]) {
      if (
        await one('SELECT 1 x FROM notification_config WHERE channel = ?', [
          n.channel,
        ])
      )
        continue;
      // Switched off: these are placeholders, so nothing is ever sent to an outside server.
      await must('POST', '/notification', {
        company_id: company,
        is_enabled: false,
        ...n,
      });
      made += 1;
    }
    return `${made} created (switched off)`;
  });

  // The feed requisition drafted by stage 5 can be sent only on the farm's Sunday, after a stock count posted that day.
  // On a Sunday this posts that count (approved by the tenant admin, as the app requires) and sends the requisition.
  // HIGHVELD_ANY_DAY=1 runs the count part on any day to rehearse it; the send is then refused by the app.
  await step('requisition send', async () => {
    const draft = await one(
      "SELECT requisition_id FROM requisition WHERE status = 'DRAFT' AND req_no LIKE 'REQ-LOC-003-%' ORDER BY created_at LIMIT 1",
    );
    if (!draft) return 'no draft requisition to send';
    const ev = await must(
      'GET',
      `/feed-stock-count/evidence?companyId=${company}&farmId=${riverside}`,
    );
    const sunday = new Date(`${ev.postingDate}T00:00:00Z`).getUTCDay() === 0;
    if (!sunday && !process.env.HIGHVELD_ANY_DAY)
      return 'waiting for a Sunday: run this script again then';
    const postedToday = await one(
      "SELECT 1 x FROM feed_stock_count WHERE farm_id = ? AND status = 'POSTED' AND DATE(posted_at) = CURDATE() LIMIT 1",
      [riverside],
    );
    if (!postedToday) {
      const reason = (
        await one(
          "SELECT reason_id FROM reason_master WHERE reason_code = 'ADJ-002' AND company_id IS NOT NULL AND deleted_at IS NULL",
        )
      ).reason_id;
      const count = await must('POST', '/feed-stock-count', {
        companyId: company,
        farmId: riverside,
        countedAt: ev.countedAt,
        scheduleSource: 'ON_DEMAND',
        countType: 'WEEKLY',
        lines: ev.pairs.map((p: any) => ({
          siloId: p.siloId,
          itemId: p.itemId,
          countedQtyKg: Math.round(p.systemQtyKg * 0.995),
          reasonId: reason,
        })),
      });
      const submitted = await must(
        'POST',
        `/feed-stock-count/${count.count_id}/submit`,
        {},
      );
      const admin = await call('POST', '/auth/login', {
        email: TENANT_ADMIN,
        password: PASSWORD,
      });
      if (admin.status >= 300) throw new Error('tenant admin login failed');
      const keep = token;
      token = admin.data.access_token ?? admin.data.accessToken;
      try {
        await must(
          'POST',
          `/approval/${submitted.approval_request_id}/approve`,
          {},
        );
      } finally {
        token = keep;
      }
      await must('POST', `/feed-stock-count/${count.count_id}/post`, {});
    }
    await must('POST', `/feed-requisition/${draft.requisition_id}/submit`, {});
    return 'count posted and requisition sent for approval';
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
