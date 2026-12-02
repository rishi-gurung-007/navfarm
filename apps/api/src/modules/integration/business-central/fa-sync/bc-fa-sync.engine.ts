import { randomUUID } from 'node:crypto';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from '../../../../core/database/schema';
import type { BusinessCentralConfig } from '../business-central.config';
import { BcApiError } from '../bc-errors';
import { type BcODataClient, odataString } from '../bc-odata.client';
import { BC_FA_SELECT, type BcBioAsset, type BcDeprBook } from './bc-fa.mapper';
import type { FaSyncPlan, NavfarmAnimal, NavfarmProfile } from './bc-fa-sync.planner';

type Db = MySql2Database<typeof schema>;

export type FaSyncTrigger = 'MANUAL' | 'SCHEDULED' | 'SCRIPT';

export interface FaSyncContext {
  tenantId: string;
  companyId: string;
  userId?: string | null;
  trigger: FaSyncTrigger;
}

const ts = (d = new Date()) => d.toISOString().slice(0, 19).replace('T', ' ');

const odata = (config: BusinessCentralConfig) => {
  if (!config.companyName) throw new BcApiError('NOT_CONFIGURED', 'BC_COMPANY_NAME is not set (ODataV4 web services address the company by name).');
  return { endpoint: { kind: 'odataV4' as const }, companyName: config.companyName };
};

/** Every bio-asset FA (parents = categories, children = animals). */
export function fetchBcBioAssets(client: BcODataClient, config: BusinessCentralConfig): Promise<BcBioAsset[]> {
  return client.getAll<BcBioAsset>(config.fa.service, {
    ...odata(config),
    query: { select: [...BC_FA_SELECT], filter: 'Bio_Asset eq true', orderBy: 'No' },
  });
}

/** Depreciation-book lines of the given FAs in the configured book (20 FAs per call; OR on one field is allowed). */
export async function fetchBcDeprBooks(client: BcODataClient, config: BusinessCentralConfig, faNos: string[]): Promise<BcDeprBook[]> {
  const out: BcDeprBook[] = [];
  const select = ['FA_No', 'Depreciation_Book_Code', 'FA_Posting_Group', 'Depreciation_Method', 'Depreciation_Starting_Date', 'BookValue'];
  for (let i = 0; i < faNos.length; i += 20) {
    const ors = faNos.slice(i, i + 20).map((no) => `FA_No eq ${odataString(no)}`).join(' or ');
    out.push(
      ...(await client.getAll<BcDeprBook>(config.fa.deprBookService, {
        ...odata(config),
        query: { select, filter: `(${ors}) and Depreciation_Book_Code eq ${odataString(config.fa.depreciationBook)}` },
      })),
    );
  }
  return out;
}

const parseJson = (v: unknown): Record<string, unknown> | null => {
  if (v == null) return null;
  if (typeof v === 'object') return v as Record<string, unknown>;
  try {
    const p = JSON.parse(String(v));
    return p && typeof p === 'object' ? p : null;
  } catch {
    return null;
  }
};

/** Costing profiles: living-asset items with a bio costing method (GGP-IMP-F … P-LOC-M). */
export async function loadProfiles(db: Db, tenantId: string, companyId: string): Promise<NavfarmProfile[]> {
  const i = schema.itemMaster;
  const rows = await db
    .select({
      item_id: i.item_id,
      item_code: i.item_code,
      item_name: i.item_name,
      bio_costing_method: i.bio_costing_method,
      bio_useful_life_months: i.bio_useful_life_months,
      bio_residual_rule: i.bio_residual_rule,
      bio_gender: i.bio_gender,
      extension_config: i.extension_config,
    })
    .from(i)
    .where(and(eq(i.tenant_id, tenantId), eq(i.company_id, companyId), isNotNull(i.bio_costing_method), isNull(i.deleted_at)));
  return rows.map((r) => ({ ...r, extension_config: parseJson(r.extension_config) })) as NavfarmProfile[];
}

/** Breeding animals still on the farm (no disposal date). */
export async function loadAnimals(db: Db, tenantId: string, companyId: string): Promise<NavfarmAnimal[]> {
  const a = schema.animalRegister;
  const rows = await db
    .select({ animal_id: a.animal_id, animal_code: a.animal_code, rfid_tag: a.rfid_tag, item_id: a.item_id, book_value: a.book_value })
    .from(a)
    .where(and(eq(a.tenant_id, tenantId), eq(a.company_id, companyId), isNull(a.disposal_date)));
  return rows as NavfarmAnimal[];
}

/**
 * Writes the parent-FA link onto each matched profile item (extension_config.bcFa), keeping every other key.
 * Never changes the profile's costing settings, animals or values: differences are reported, not applied.
 */
export async function applyFaPlan(db: Db, plan: FaSyncPlan, profiles: NavfarmProfile[], now = new Date()): Promise<number> {
  const byId = new Map(profiles.map((p) => [p.item_id, p]));
  const stamp = ts(now);
  let written = 0;
  for (const parent of plan.parents) {
    if (!parent.profileItemId || !parent.link || !parent.linkChanged) continue;
    const profile = byId.get(parent.profileItemId);
    await db
      .update(schema.itemMaster)
      // An object, not a string: Drizzle's json() column serialises it (a pre-stringified value would be stored as a JSON string).
      .set({ extension_config: { ...(profile?.extension_config ?? {}), bcFa: { ...parent.link, syncedAt: stamp } } as any })
      .where(eq(schema.itemMaster.item_id, parent.profileItemId));
    written++;
  }
  return written;
}

export async function startFaSyncLog(db: Db, ctx: FaSyncContext): Promise<string> {
  const logId = randomUUID();
  await db.insert(schema.integrationSyncLog).values({
    log_id: logId,
    tenant_id: ctx.tenantId,
    company_id: ctx.companyId,
    external_system: 'BC',
    entity: 'FA',
    sync_trigger: ctx.trigger,
    status: 'RUNNING',
    triggered_by: ctx.userId ?? null,
  });
  return logId;
}

export async function finishFaSyncLog(
  db: Db,
  logId: string,
  r: { status: 'SUCCESS' | 'PARTIAL' | 'FAILED'; plan: FaSyncPlan | null; linksWritten: number; error: string | null },
): Promise<void> {
  const p = r.plan;
  await db
    .update(schema.integrationSyncLog)
    .set({
      status: r.status,
      finished_at: sql`now()` as any,
      fetched_count: p?.fetched ?? 0,
      updated_count: r.linksWritten,
      unchanged_count: p ? p.counts.parentsLinked - r.linksWritten : 0,
      failed_count: p ? p.counts.parentsUnmatched + p.counts.childrenUnmatched : 0,
      error_message: r.error ? r.error.slice(0, 1000) : null,
      details: p
        ? {
            counts: p.counts,
            issues: p.issues,
            parents: p.parents.map((x) => ({ faNo: x.faNo, profile: x.profileCode, matchedBy: x.matchedBy, differences: x.differences })),
            children: p.children.slice(0, 500).map((c) => ({ faNo: c.faNo, animal: c.animalCode, bc: c.bcBookValue, navfarm: c.navfarmBookValue, issues: c.issues })),
            unclassified: p.unclassified,
            animalsWithoutFa: p.animalsWithoutFa.slice(0, 500),
          }
        : null,
    })
    .where(eq(schema.integrationSyncLog.log_id, logId));
}
