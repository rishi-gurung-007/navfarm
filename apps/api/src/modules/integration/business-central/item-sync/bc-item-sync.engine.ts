import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from '../../../../core/database/schema';
import type { BusinessCentralConfig } from '../business-central.config';
import { BcApiError } from '../bc-errors';
import { type BcODataClient, odataString } from '../bc-odata.client';
import { BC_ITEM_CARD_SELECT, BC_ITEM_SELECT, type BcItem, type BcItemCard, type BcItemLink, type BcItemUom, type ItemFromBc } from './bc-item.mapper';
import { bcLinkOf, type ExistingItem, type ItemAction, type ItemSyncPlan } from './bc-item-sync.planner';

type Db = MySql2Database<typeof schema>;

export type ItemSyncTrigger = 'MANUAL' | 'SCHEDULED' | 'SCRIPT' | 'AUTO';

export interface ItemSyncContext {
  tenantId: string;
  companyId: string;
  userId?: string | null;
  trigger: ItemSyncTrigger;
}

export interface ItemSyncResult {
  logId: string | null;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'PREVIEW';
  scope: 'FLAGGED' | 'ALL';
  plan: ItemSyncPlan;
  writtenBack: number;
  writeBackErrors: Array<{ itemNo: string; error: string }>;
  error: string | null;
}

const ts = (d = new Date()) => d.toISOString().slice(0, 19).replace('T', ' ');

const odata = (config: BusinessCentralConfig) => {
  if (!config.companyName) throw new BcApiError('NOT_CONFIGURED', 'BC_COMPANY_NAME is not set (ODataV4 web services address the company by name).');
  return { endpoint: { kind: 'odataV4' as const }, companyName: config.companyName };
};

/** Items in scope from NavfarmItems (paged). */
export function fetchBcItems(client: BcODataClient, config: BusinessCentralConfig): Promise<BcItem[]> {
  return client.getAll<BcItem>(config.item.service, {
    ...odata(config),
    query: {
      select: [...BC_ITEM_SELECT],
      filter: config.item.scope === 'FLAGGED' ? 'NavFarm_Sync eq true' : undefined,
      orderBy: 'No',
    },
  });
}

/**
 * Units of the items in scope (NavfarmItemUOM). BC refuses OR across different fields but accepts it on one field,
 * so a short list is asked for directly (20 items per call); a long one reads the whole table once.
 */
export async function fetchBcItemUoms(client: BcODataClient, config: BusinessCentralConfig, itemNos: string[]): Promise<BcItemUom[]> {
  if (!itemNos.length) return [];
  const base = { ...odata(config), query: { select: ['Item_No', 'Code', 'Qty_per_Unit_of_Measure'] } };
  if (itemNos.length > 200) return client.getAll<BcItemUom>(config.item.uomService, base);
  const out: BcItemUom[] = [];
  for (let i = 0; i < itemNos.length; i += 20) {
    const chunk = itemNos.slice(i, i + 20);
    const filter = chunk.map((no) => `Item_No eq ${odataString(no)}`).join(' or ');
    out.push(...(await client.getAll<BcItemUom>(config.item.uomService, { ...base, query: { ...base.query, filter } })));
  }
  return out;
}

/**
 * BC Item Cards (ItemCardApi) of the items in scope: tracking code, Blocked, posting groups, costs, planning.
 * Same chunking as the units. The card service has no NavFarm_Sync filter of its own, so a long list reads it whole.
 */
export async function fetchBcItemCards(client: BcODataClient, config: BusinessCentralConfig, itemNos: string[]): Promise<BcItemCard[]> {
  if (!itemNos.length || !config.item.cardService) return [];
  const base = { ...odata(config), query: { select: [...BC_ITEM_CARD_SELECT] } };
  if (itemNos.length > 200) return client.getAll<BcItemCard>(config.item.cardService, base);
  const out: BcItemCard[] = [];
  for (let i = 0; i < itemNos.length; i += 20) {
    const filter = itemNos.slice(i, i + 20).map((no) => `No eq ${odataString(no)}`).join(' or ');
    out.push(...(await client.getAll<BcItemCard>(config.item.cardService, { ...base, query: { ...base.query, filter } })));
  }
  return out;
}

const parseJson = (v: unknown): Record<string, unknown> | null => {
  if (v == null) return null;
  if (typeof v === 'object') return v as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(v));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

export async function loadExistingItems(db: Db, tenantId: string, companyId: string): Promise<ExistingItem[]> {
  const i = schema.itemMaster;
  const rows = await db
    .select({
      item_id: i.item_id,
      item_code: i.item_code,
      item_name: i.item_name,
      item_type: i.item_type,
      uom_primary: i.uom_primary,
      valuation_method: i.valuation_method,
      standard_cost: i.standard_cost,
      is_lot_tracked: i.is_lot_tracked,
      is_serial_tracked: i.is_serial_tracked,
      is_qc_required: i.is_qc_required,
      is_biological_asset: i.is_biological_asset,
      bio_gender: i.bio_gender,
      is_inventoriable: i.is_inventoriable,
      is_blocked: i.is_blocked,
      is_active: i.is_active,
      deleted_at: i.deleted_at,
      extension_config: i.extension_config,
    })
    .from(i)
    .where(and(eq(i.tenant_id, tenantId), eq(i.company_id, companyId)));
  return rows.map((r) => ({ ...r, extension_config: parseJson(r.extension_config) })) as ExistingItem[];
}

/** Active item type codes of the company — the same lookup ItemService.assertItemTypeExists makes. */
export async function loadValidItemTypes(db: Db, tenantId: string, companyId: string): Promise<Set<string>> {
  const t = schema.itemTypeMaster;
  const rows = await db
    .select({ code: t.type_code })
    .from(t)
    .where(and(eq(t.tenant_id, tenantId), eq(t.company_id, companyId), eq(t.is_active, true), isNull(t.deleted_at)));
  return new Set(rows.map((r) => r.code));
}

const ownedColumns = (it: ItemFromBc) => ({
  item_name: it.item_name,
  item_type: it.item_type,
  uom_primary: it.uom_primary,
  valuation_method: it.valuation_method,
  standard_cost: it.standard_cost,
  is_lot_tracked: it.is_lot_tracked,
  is_serial_tracked: it.is_serial_tracked,
  is_qc_required: it.is_qc_required,
  is_biological_asset: it.is_biological_asset,
  bio_gender: it.bio_gender,
  is_inventoriable: it.is_inventoriable,
  is_blocked: it.is_blocked,
});

/**
 * extension_config with the BC link replaced; every other key NAVFarm keeps there is preserved. Returned as an object:
 * Drizzle's json() column serialises it itself, so a pre-stringified value would be stored as a JSON string, which
 * MySQL's JSON functions (json_extract) cannot read into.
 */
const withLink = (ext: Record<string, unknown> | null, link: BcItemLink): Record<string, unknown> => ({ ...(ext ?? {}), bc: link });

/** Writes the plan into item_master. Call inside a transaction. */
export async function applyItemPlan(db: Db, plan: ItemSyncPlan, existing: ExistingItem[], ctx: ItemSyncContext, now = new Date()): Promise<void> {
  const i = schema.itemMaster;
  const stamp = ts(now);
  const byId = new Map(existing.map((r) => [r.item_id, r]));
  const byCode = new Map(existing.map((r) => [r.item_code.toUpperCase(), r]));
  for (const action of plan.actions) {
    switch (action.type) {
      case 'CREATE': {
        const it = action.item;
        await db.insert(i).values({
          item_id: randomUUID(),
          tenant_id: ctx.tenantId,
          company_id: ctx.companyId,
          item_code: it.item_code,
          ...ownedColumns(it),
          posting_group: it.item_type, // ItemService's own default for a new item
          is_active: true,
          status: 'ACTIVE',
          extension_config: withLink(null, { ...it.bc, syncedAt: stamp, syncError: null }) as any,
          created_by: ctx.userId ?? null,
          updated_by: ctx.userId ?? null,
        });
        break;
      }
      case 'UPDATE': {
        const row = byId.get(action.itemId);
        await db
          .update(i)
          .set({
            ...ownedColumns(action.item),
            is_active: true,
            status: 'ACTIVE',
            ...(row?.deleted_at ? { deleted_at: null } : {}),
            extension_config: withLink(row?.extension_config ?? null, { ...action.item.bc, syncedAt: stamp, syncError: null }) as any,
            updated_by: ctx.userId ?? null,
            updated_at: stamp,
          })
          .where(eq(i.item_id, action.itemId));
        break;
      }
      case 'UNCHANGED': {
        if (!action.linkChanged) break;
        const row = byId.get(action.itemId);
        await db
          .update(i)
          .set({ extension_config: withLink(row?.extension_config ?? null, { ...action.item.bc, syncedAt: stamp, syncError: null }) as any })
          .where(eq(i.item_id, action.itemId));
        break;
      }
      case 'DEACTIVATE': {
        const row = byId.get(action.itemId);
        const link = row ? bcLinkOf(row) : null;
        await db
          .update(i)
          .set({
            is_active: false,
            status: 'INACTIVE',
            ...(link ? { extension_config: withLink(row!.extension_config, { ...link, syncedAt: stamp, syncError: action.reason }) as any } : {}),
            updated_at: stamp,
          })
          .where(eq(i.item_id, action.itemId));
        break;
      }
      case 'FAILED': {
        const row = action.itemNo ? byCode.get(action.itemNo.toUpperCase()) : undefined;
        const link = row ? bcLinkOf(row) : null;
        if (row && link) {
          await db
            .update(i)
            .set({ extension_config: withLink(row.extension_config, { ...link, syncError: action.reason.slice(0, 250) }) as any })
            .where(eq(i.item_id, row.item_id));
        }
        break;
      }
    }
  }
}

/** BC sync-status fields to write for one item; null when BC already shows exactly that. */
export function itemWriteBackPatch(action: ItemAction, bcItem: BcItem | undefined, cfg: BusinessCentralConfig['item']): Record<string, unknown> | null {
  if (!bcItem || action.type === 'DEACTIVATE') return null;
  const failed = action.type === 'FAILED';
  const wanted: Record<string, unknown> = { Navfarm_Sync_Error: failed, Navfarm_Error_Message: failed ? action.reason.slice(0, 250) : '' };
  const status = failed ? cfg.syncStatusError : cfg.syncStatusSynced;
  if (status) wanted.Sync_Status = status;
  const current: Record<string, unknown> = {
    Navfarm_Sync_Error: !!bcItem.Navfarm_Sync_Error,
    Navfarm_Error_Message: bcItem.Navfarm_Error_Message ?? '',
    Sync_Status: bcItem.Sync_Status ?? '',
  };
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(wanted)) if (current[k] !== v) patch[k] = v;
  return Object.keys(patch).length ? patch : null;
}

/** PATCHes the sync result onto each BC item (If-Match ETag). Never changes item data in BC. */
export async function writeItemResultsToBc(
  client: BcODataClient,
  config: BusinessCentralConfig,
  plan: ItemSyncPlan,
  bcItems: BcItem[],
): Promise<{ written: number; errors: Array<{ itemNo: string; error: string }> }> {
  const byNo = new Map(bcItems.map((v) => [String(v.No).toUpperCase(), v]));
  let written = 0;
  const errors: Array<{ itemNo: string; error: string }> = [];
  for (const action of plan.actions) {
    const bcItem = byNo.get(action.itemNo.toUpperCase());
    const patch = itemWriteBackPatch(action, bcItem, config.item);
    if (!patch || !bcItem?.['@odata.etag']) continue;
    try {
      await client.patch(`${config.item.service}(${encodeURIComponent(odataString(bcItem.No))})`, patch, bcItem['@odata.etag'], odata(config));
      written++;
    } catch (error) {
      errors.push({ itemNo: action.itemNo, error: (error as Error).message.slice(0, 300) });
    }
  }
  return { written, errors };
}

export async function startItemSyncLog(db: Db, ctx: ItemSyncContext): Promise<string> {
  const logId = randomUUID();
  await db.insert(schema.integrationSyncLog).values({
    log_id: logId,
    tenant_id: ctx.tenantId,
    company_id: ctx.companyId,
    external_system: 'BC',
    entity: 'ITEM',
    sync_trigger: ctx.trigger,
    status: 'RUNNING',
    triggered_by: ctx.userId ?? null,
  });
  return logId;
}

export async function finishItemSyncLog(db: Db, logId: string, result: Omit<ItemSyncResult, 'logId'>): Promise<void> {
  const failures = result.plan.actions
    .filter((a): a is Extract<ItemAction, { type: 'FAILED' }> => a.type === 'FAILED')
    .map((a) => ({ itemNo: a.itemNo, reason: a.reason }));
  const changed = result.plan.actions
    .filter((a) => a.type === 'CREATE' || a.type === 'UPDATE' || a.type === 'DEACTIVATE')
    .map((a) => ({ itemNo: a.itemNo, action: a.type, fields: a.type === 'UPDATE' ? a.changes.map((c) => c.field) : undefined }));
  const warnings = result.plan.actions
    .filter((a): a is Extract<ItemAction, { type: 'CREATE' | 'UPDATE' }> => (a.type === 'CREATE' || a.type === 'UPDATE') && a.warnings.length > 0)
    .map((a) => ({ itemNo: a.itemNo, warnings: a.warnings }));
  await db
    .update(schema.integrationSyncLog)
    .set({
      status: result.status === 'PREVIEW' ? 'SUCCESS' : result.status,
      finished_at: sql`now()` as any,
      fetched_count: result.plan.fetched,
      created_count: result.plan.counts.create,
      updated_count: result.plan.counts.update,
      unchanged_count: result.plan.counts.unchanged,
      deactivated_count: result.plan.counts.deactivate,
      failed_count: result.plan.counts.failed,
      written_back_count: result.writtenBack,
      error_message: result.error ? result.error.slice(0, 1000) : null,
      details: { scope: result.scope, failures, changed: changed.slice(0, 500), warnings: warnings.slice(0, 500), writeBackErrors: result.writeBackErrors },
    })
    .where(eq(schema.integrationSyncLog.log_id, logId));
}
