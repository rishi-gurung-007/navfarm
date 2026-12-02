/**
 * Business Central bio-asset FAs (NavfarmBioAssets) ↔ NAVFarm costing profiles and animals, from the command line.
 *
 *   pnpm nx run api:db-bc-sync-fa            read-only: match and reconcile, print the report (writes nothing)
 *   pnpm nx run api:db-bc-sync-fa --apply    store the category links on the profile items and log the run
 *
 * Same planner/engine as POST /integration/business-central/fixed-assets/sync.
 */
import mysql from 'mysql2/promise';
import { and, eq, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/mysql2';
import * as schema from '../core/database/schema';
import * as masterSchema from '../core/database/master-schema';
import { readBusinessCentralConfig } from '../modules/integration/business-central/business-central.config';
import { BcTokenService } from '../modules/integration/business-central/bc-token.service';
import { BcODataClient } from '../modules/integration/business-central/bc-odata.client';
import {
  applyFaPlan,
  fetchBcBioAssets,
  fetchBcDeprBooks,
  finishFaSyncLog,
  loadAnimals,
  loadProfiles,
  startFaSyncLog,
} from '../modules/integration/business-central/fa-sync/bc-fa-sync.engine';
import { planFaSync } from '../modules/integration/business-central/fa-sync/bc-fa-sync.planner';

async function run() {
  const apply = process.argv.includes('--apply');
  if (process.argv.slice(2).some((a) => a !== '--apply')) throw new Error('Use no flags (read-only) or --apply.');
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

  const tenantConn = await mysql.createConnection({ ...connection, port: Number(tenant.db_port) || connection.port, database: tenant.db_name });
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
    console.log(`BC ${config.environment} / "${config.companyName}" ${config.fa.service} (book ${config.fa.depreciationBook}) → NAVFarm ${tenant.db_name}:${tenant.db_port} / ${company.name}`);

    const assets = await fetchBcBioAssets(client, config);
    const deprBooks = await fetchBcDeprBooks(client, config, assets.filter((a) => !a.Parent && a.Parent_FA_No).map((a) => a.No));
    const profiles = await loadProfiles(db, tenant.tenant_id, company.id);
    const animals = await loadAnimals(db, tenant.tenant_id, company.id);
    const plan = planFaSync(assets, profiles, animals, deprBooks, { bookValueTolerance: config.fa.bookValueTolerance });

    console.log(`BC bio FAs: ${plan.fetched}. NAVFarm profiles: ${profiles.length}, animals on farm: ${animals.length}.`);
    console.log('Counts:', JSON.stringify(plan.counts));
    for (const p of plan.parents) console.log('  parent', JSON.stringify({ faNo: p.faNo, profile: p.profileCode, matchedBy: p.matchedBy, differences: p.differences }));
    for (const c of plan.children.slice(0, 15)) console.log('  child ', JSON.stringify({ faNo: c.faNo, animal: c.animalCode, bc: c.bcBookValue, navfarm: c.navfarmBookValue, issues: c.issues }));
    for (const u of plan.unclassified) console.log('  unclassified', JSON.stringify(u));
    if (plan.animalsWithoutFa.length) console.log(`  animals without a BC FA: ${plan.animalsWithoutFa.length} (e.g. ${plan.animalsWithoutFa.slice(0, 5).map((a) => a.animalCode).join(', ')})`);
    for (const i of plan.issues) console.log('  ISSUE:', i);
    if (!apply) return console.log('\nRead-only. Nothing written. Use --apply to store the category links.');

    const ctx = { tenantId: tenant.tenant_id, companyId: company.id, userId: null, trigger: 'SCRIPT' as const };
    const logId = await startFaSyncLog(db, ctx);
    const written = await db.transaction(async (tx) => applyFaPlan(tx as any, plan, profiles));
    await finishFaSyncLog(db, logId, { status: plan.issues.length ? 'PARTIAL' : 'SUCCESS', plan, linksWritten: written, error: null });
    console.log(`Committed. ${written} profile link(s) stored; integration_sync_log ${logId}.`);
  } finally {
    await tenantConn.end();
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
