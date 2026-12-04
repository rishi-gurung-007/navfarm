/**
 * Highveld: this week's tentative feed plan for each farm, and the exchange rates from the base currency.
 *
 * Like seed-highveld-past-requisitions this writes straight to the tenant database: no screen or endpoint in the app
 * creates a feed plan (only the forecast run it cites does), and exchange rates are a reference table. The rows copy
 * the shape of the ones on the Triple C tenant. Invented demo data. Skips what is already there.
 *
 *   node --env-file-if-exists=.env --import tsx src/scripts/seed-highveld-plans-and-rates.ts --apply
 */
import { randomUUID } from 'crypto';
import * as mysql from 'mysql2/promise';
import { tenantDatabaseName } from '../core/database/database-names';
import { assertDatabaseAllowed } from '../core/database/database-allowlist';

const TENANT_CODE = 'example';
const CHIPO = 'f67c69bd-76c5-45b5-baa7-6ed85b9ea7ec';

// The Sunday the plan is produced for, and the week of history it was worked out from.
const PRODUCTION = '2026-12-06';
const PLAN_WEEK = '202649';
const FROM = '2026-11-22';
const TO = '2026-11-29';

const PLANS = [
  {
    farm: 'LOC-003',
    code: 'PLAN-LOC-003-202649-R01',
    lines: [
      { item: 'HV-FEED-GRW-BULK', kg: 3000, actual: 2910, expected: 3000 },
      { item: 'HV-FEED-FIN-BULK', kg: 6000, actual: 5880, expected: 6000 },
    ],
  },
  {
    farm: 'LOC-002',
    code: 'PLAN-LOC-002-202649-R01',
    lines: [
      { item: 'HV-FEED-LACT-BULK', kg: 6000, actual: 5760, expected: 6000 },
      { item: 'HV-FEED-CREEP-BULK', kg: 3000, actual: 2940, expected: 3000 },
      { item: 'HV-FEED-SOW-BULK', kg: 9000, actual: 8700, expected: 9000 },
      { item: 'HV-FEED-GILT-BULK', kg: 3000, actual: 3120, expected: 3000 },
    ],
  },
];
// One US dollar in each.
const RATES = [
  { to: 'ZWG', rate: 26.8 },
  { to: 'ZAR', rate: 18.2 },
  { to: 'GBP', rate: 0.79 },
  { to: 'EUR', rate: 0.92 },
];

async function apply() {
  const database = tenantDatabaseName(TENANT_CODE);
  assertDatabaseAllowed(database, 'seed-highveld-plans-and-rates');
  const db = await mysql.createConnection({
    host: process.env.DATABASE_HOST || 'localhost',
    port: Number(process.env.DATABASE_PORT || 3306),
    user: process.env.DATABASE_USERNAME || 'root',
    password: process.env.DATABASE_PASSWORD || '',
    database,
  });
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.query<any[]>(sql, params))[0] as any[];
  const one = async (sql: string, params: unknown[] = []) =>
    (await q(sql, params))[0];
  const co = await one(
    'SELECT tenant_id, company_id, base_currency_id FROM company_master WHERE deleted_at IS NULL',
  );

  await db.beginTransaction();
  try {
    let plans = 0;
    for (const p of PLANS) {
      if (await one('SELECT 1 x FROM feed_plan WHERE plan_code = ?', [p.code]))
        continue;
      const farm = (
        await one(
          'SELECT location_id FROM location_master WHERE location_code = ? AND deleted_at IS NULL',
          [p.farm],
        )
      ).location_id;
      const run = await one(
        'SELECT run_id FROM feed_forecast_run WHERE farm_id = ? ORDER BY created_at DESC LIMIT 1',
        [farm],
      );
      if (!run) throw new Error(`no feed forecast run for ${p.farm}`);
      const planId = randomUUID();
      await q(
        `INSERT INTO feed_plan (plan_id, plan_code, tenant_id, company_id, farm_id, source_run_id, production_date,
           plan_week, plan_type, version, source_from, source_to, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'TENTATIVE', 1, ?, ?, ?)`,
        [
          planId,
          p.code,
          co.tenant_id,
          co.company_id,
          farm,
          run.run_id,
          PRODUCTION,
          PLAN_WEEK,
          FROM,
          TO,
          CHIPO,
        ],
      );
      for (const l of p.lines) {
        const item = (
          await one(
            'SELECT item_id FROM item_master WHERE item_code = ? AND company_id IS NOT NULL AND deleted_at IS NULL',
            [l.item],
          )
        ).item_id;
        const factor = Number((l.actual / l.expected).toFixed(6));
        await q(
          `INSERT INTO feed_plan_line (plan_line_id, plan_id, item_id, projected_target_kg, adjustment_factor,
             tentative_qty_kg, variance_qty_kg, history_snapshot)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
          [
            randomUUID(),
            planId,
            item,
            l.kg,
            factor,
            Number((l.kg * factor).toFixed(4)),
            JSON.stringify([
              {
                from: FROM,
                to: TO,
                actualKg: l.actual,
                expectedKg: l.expected,
              },
            ]),
          ],
        );
      }
      plans += 1;
    }

    const base = co.base_currency_id;
    const today = new Date().toISOString().slice(0, 10);
    let rates = 0;
    for (const r of RATES) {
      const to = (
        await one(
          'SELECT currency_id FROM currency_master WHERE iso_code = ?',
          [r.to],
        )
      ).currency_id;
      if (to === base) continue;
      if (
        await one(
          'SELECT 1 x FROM exchange_rate WHERE from_currency_id = ? AND to_currency_id = ? AND company_id = ?',
          [base, to, co.company_id],
        )
      )
        continue;
      await q(
        `INSERT INTO exchange_rate (rate_id, from_currency_id, to_currency_id, rate, rate_date, rate_source, company_id)
         VALUES (?, ?, ?, ?, ?, 'DEMO', ?)`,
        [randomUUID(), base, to, r.rate, today, co.company_id],
      );
      rates += 1;
    }
    await db.commit();
    console.log(
      `  feed plans: ${plans} created; exchange rates: ${rates} created`,
    );
  } catch (e) {
    await db.rollback();
    throw e;
  } finally {
    await db.end();
  }
}

if (process.argv.includes('--apply'))
  apply().catch((e: unknown) => {
    console.error(`\nFAILED: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  });
else
  console.log(
    `Would add ${PLANS.length} feed plans and ${RATES.length} exchange rates to tenant ${TENANT_CODE}. Run with --apply.`,
  );
