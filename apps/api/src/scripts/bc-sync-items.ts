/**
 * Business Central items (NavfarmItems) → NAVFarm Item master, from the command line.
 *
 *   pnpm nx run api:db-bc-sync-items              read-only: fetch BC, print the plan (writes nothing)
 *   pnpm nx run api:db-bc-sync-items --verify     apply inside a transaction, count rows in MySQL, ROLL BACK
 *   pnpm nx run api:db-bc-sync-items --apply      apply and commit (+ write-back when enabled), logged in integration_sync_log
 *
 * Same mapper/planner/engine as POST /integration/business-central/items/sync. Settings: apps/api/.env (BC_*,
 * BC_ITEM_*). BC_ITEM_SYNC_SCOPE=ALL reads all ~6,000 BC items — use it with --verify only.
 */
import mysql from 'mysql2/promise';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/mysql2';
import * as schema from '../core/database/schema';
import * as masterSchema from '../core/database/master-schema';
import { readBusinessCentralConfig } from '../modules/integration/business-central/business-central.config';
import { BcTokenService } from '../modules/integration/business-central/bc-token.service';
import { BcODataClient } from '../modules/integration/business-central/bc-odata.client';
import {
  applyItemPlan,
  fetchBcItems,
  fetchBcItemCards,
  fetchBcItemUoms,
  finishItemSyncLog,
  loadExistingItems,
  loadValidItemTypes,
  startItemSyncLog,
  writeItemResultsToBc,
} from '../modules/integration/business-central/item-sync/bc-item-sync.engine';
import { planItemSync } from '../modules/integration/business-central/item-sync/bc-item-sync.planner';
import { summariseItemResult } from '../modules/integration/business-central/item-sync/bc-item-sync.service';

const ROLLBACK = new Error('verify: rolled back');

async function run() {
  const apply = process.argv.includes('--apply');
  const verify = process.argv.includes('--verify');
  if (process.argv.slice(2).some((a) => !['--apply', '--verify'].includes(a)) || (apply && verify)) {
    throw new Error('Use no flags (read-only), --verify, or --apply.');
  }
  const config = readBusinessCentralConfig();
  if (!config.navfarmTenantCode || !config.navfarmCompanyCode) throw new Error('Set BC_NAVFARM_TENANT_CODE and BC_NAVFARM_COMPANY_CODE in apps/api/.env.');

  const connection = {
    host: process.env.DATABASE_HOST || '127.0.0.1',
    port: Number(process.env.DATABASE_PORT || 3306),
    user: process.env.DATABASE_USERNAME || 'root',
    password: process.env.DATABASE_PASSWORD || '',
    ssl: process.env.DATABASE_SSL === 'true' ? { minVersion: 'TLSv1.2' as const, rejectUnauthorized: true } : undefined,
  };
  const masterConn = await mysql.createConnection({ ...connection, database: process.env.DATABASE_NAME || 'nf_master' });
  const [tenant] = await drizzle(masterConn, { schema: masterSchema, mode: 'default' })
    .select()
    .from(masterSchema.tenantMaster)
    .where(eq(masterSchema.tenantMaster.tenant_code, config.navfarmTenantCode))
    .limit(1);
  await masterConn.end();
  if (!tenant) throw new Error(`Tenant ${config.navfarmTenantCode} not found in nf_master.`);

  const tenantConn = await mysql.createConnection({ ...connection, database: tenant.db_name });
  const db = drizzle(tenantConn, { schema, mode: 'default' });
  try {
    const [company] = await db
      .select({ id: schema.companyMaster.company_id, name: schema.companyMaster.company_name })
      .from(schema.companyMaster)
      .where(and(eq(schema.companyMaster.company_code, config.navfarmCompanyCode), isNull(schema.companyMaster.deleted_at)))
      .limit(1);
    if (!company) throw new Error(`Company ${config.navfarmCompanyCode} not found in ${tenant.db_name}.`);

    const tokens = new BcTokenService(config, fetch);
    const client = new BcODataClient(config, fetch, tokens);
    console.log(`BC ${config.environment} / "${config.companyName}" ${config.item.service} → NAVFarm ${tenant.db_name} / ${company.name}; scope ${config.item.scope}`);

    const bcItems = await fetchBcItems(client, config);
    const units = await fetchBcItemUoms(client, config, bcItems.map((i) => i.No));
    const cards = await fetchBcItemCards(client, config, bcItems.map((i) => i.No));
    const existing = await loadExistingItems(db, tenant.tenant_id, company.id);
    const validTypes = await loadValidItemTypes(db, tenant.tenant_id, company.id);
    const plan = planItemSync(bcItems, existing, { ...config.item, validTypes, units, cards });
    const summary = summariseItemResult({ logId: null, status: 'PREVIEW', scope: config.item.scope, plan, writtenBack: 0, writeBackErrors: [], error: null });
    console.log(`Fetched ${plan.fetched} items, ${units.length} unit rows. Plan: ${JSON.stringify(plan.counts)}`);
    if (plan.blockedReason) console.log(`BLOCKED: ${plan.blockedReason}`);
    for (const a of summary.actions.slice(0, 15)) console.log('  ', JSON.stringify(a));
    if (summary.actions.length > 15) console.log(`   … ${summary.actions.length - 15} more`);
    if (!apply && !verify) return console.log('\nRead-only. Nothing written. Use --verify to rehearse or --apply to commit.');
    if (plan.blockedReason) throw new Error('Refusing to apply a blocked plan.');

    const ctx = { tenantId: tenant.tenant_id, companyId: company.id, userId: null, trigger: 'SCRIPT' as const };
    if (verify) {
      await db
        .transaction(async (tx) => {
          await applyItemPlan(tx as any, plan, existing, ctx);
          const [row] = await tx
            .select({ total: sql<number>`count(*)`, bc: sql<number>`sum(json_unquote(json_extract(extension_config, '$.bc.source')) = 'BC')` })
            .from(schema.itemMaster)
            .where(and(eq(schema.itemMaster.tenant_id, tenant.tenant_id), eq(schema.itemMaster.company_id, company.id)));
          console.log(`\nInside the transaction: ${row.total} items, ${row.bc} from BC.`);
          throw ROLLBACK;
        })
        .catch((e) => {
          if (e !== ROLLBACK) throw e;
        });
      return console.log('Rolled back. Nothing written to NAVFarm or BC.');
    }

    const logId = await startItemSyncLog(db, ctx);
    await db.transaction(async (tx) => applyItemPlan(tx as any, plan, existing, ctx));
    let writtenBack = 0;
    let writeBackErrors: Array<{ itemNo: string; error: string }> = [];
    if (config.item.writeBack) ({ written: writtenBack, errors: writeBackErrors } = await writeItemResultsToBc(client, config, plan, bcItems));
    const status = plan.counts.failed || writeBackErrors.length ? 'PARTIAL' : 'SUCCESS';
    await finishItemSyncLog(db, logId, { status, scope: config.item.scope, plan, writtenBack, writeBackErrors, error: null });
    console.log(`Committed. integration_sync_log ${logId}: ${status}; written back to BC: ${writtenBack}.`);
  } finally {
    await tenantConn.end();
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
