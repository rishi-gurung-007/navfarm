import { BC_OWNED_ITEM_FIELDS, type BcItem, type BcItemCard, type BcItemLink, type BcItemUom, type ItemFromBc, mapBcItem } from './bc-item.mapper';

/** The part of an item_master row the planner needs (extension_config already parsed). */
export interface ExistingItem {
  item_id: string;
  item_code: string;
  item_name: string;
  item_type: string;
  uom_primary: string;
  valuation_method: string | null;
  standard_cost: string | null;
  is_lot_tracked: boolean;
  is_serial_tracked: boolean;
  is_qc_required: boolean;
  is_biological_asset: boolean | null;
  bio_gender: string | null;
  is_inventoriable: boolean;
  is_blocked: boolean;
  is_active: boolean;
  deleted_at: string | null;
  extension_config: Record<string, unknown> | null;
}

export type FieldChange = { field: string; from: unknown; to: unknown };

export type ItemAction =
  | { type: 'CREATE'; itemNo: string; item: ItemFromBc; warnings: string[] }
  | { type: 'UPDATE'; itemNo: string; itemId: string; item: ItemFromBc; changes: FieldChange[]; linkExisting: boolean; restore: boolean; warnings: string[] }
  /** No item column changed; only the BC link (ETag, category, units) may move forward. */
  | { type: 'UNCHANGED'; itemNo: string; itemId: string; item: ItemFromBc; linkChanged: boolean }
  | { type: 'DEACTIVATE'; itemNo: string; itemId: string; reason: string }
  | { type: 'FAILED'; itemNo: string; reason: string; bcItem?: BcItem };

export interface ItemSyncPlan {
  fetched: number;
  actions: ItemAction[];
  counts: { create: number; update: number; unchanged: number; deactivate: number; failed: number };
  blockedReason: string | null;
}

export const bcLinkOf = (row: { extension_config: Record<string, unknown> | null }): BcItemLink | null => {
  const bc = row.extension_config?.bc as BcItemLink | undefined;
  return bc && bc.source === 'BC' ? bc : null;
};

/** Decimal strings from MySQL ("12.500000") and numbers compare by value. */
const norm = (v: unknown) => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (typeof v === 'boolean' || typeof v === 'number') return v;
  return String(v);
};
const same = (a: unknown, b: unknown) => norm(a) === norm(b);

/** The whole link except its sync stamps: any BC value shown on the item's Business Central panel moves it forward. */
const linkDiffers = (a: BcItemLink | null, b: BcItemLink) => {
  if (!a) return true;
  const strip = ({ syncedAt: _s, syncError: _e, ...rest }: BcItemLink) => rest;
  return JSON.stringify(strip(a)) !== JSON.stringify(strip(b));
};

/**
 * Decides what one item sync does. Pure: no database, no HTTP.
 *
 * Matching: by item code = BC Item No. An item NAVFarm created with that code is linked (it becomes BC-sourced).
 * A BC-sourced item whose BC item is no longer in the synced set is deactivated, never deleted — ledgers, GRNs and
 * batches keep pointing at it.
 */
export function planItemSync(
  bcItems: BcItem[],
  existing: ExistingItem[],
  options: {
    typeMap: Record<string, string>;
    defaultType: string;
    validTypes: Set<string>;
    units?: BcItemUom[];
    cards?: BcItemCard[];
    maxDeactivateRatio?: number;
  },
): ItemSyncPlan {
  const actions: ItemAction[] = [];
  const byCode = new Map(existing.map((r) => [r.item_code.toUpperCase(), r]));
  const unitsByItem = new Map<string, BcItemUom[]>();
  for (const u of options.units ?? []) {
    const k = u.Item_No?.toUpperCase();
    if (k) unitsByItem.set(k, [...(unitsByItem.get(k) ?? []), u]);
  }

  const cardByItem = new Map((options.cards ?? []).filter((c) => c?.No).map((c) => [String(c.No).toUpperCase(), c]));

  const seen = new Set<string>();
  for (const bcItem of bcItems) {
    const mapped = mapBcItem(bcItem, {
      typeMap: options.typeMap,
      defaultType: options.defaultType,
      units: unitsByItem.get(String(bcItem.No ?? '').toUpperCase()),
      card: cardByItem.get(String(bcItem.No ?? '').toUpperCase()),
    });
    if (!mapped.ok) {
      actions.push({ type: 'FAILED', itemNo: mapped.itemNo, reason: mapped.reason, bcItem });
      continue;
    }
    const it = mapped.item;
    const key = it.item_code.toUpperCase();
    if (seen.has(key)) {
      actions.push({ type: 'FAILED', itemNo: it.item_code, reason: 'Item No. returned twice by Business Central.', bcItem });
      continue;
    }
    seen.add(key);
    if (!options.validTypes.has(it.item_type)) {
      actions.push({
        type: 'FAILED',
        itemNo: it.item_code,
        reason: `Item type ${it.item_type} (from BC category ${it.bc.category ?? 'blank'}) does not exist in NAVFarm's Item Types.`,
        bcItem,
      });
      continue;
    }

    const row = byCode.get(key);
    if (!row) {
      actions.push({ type: 'CREATE', itemNo: it.item_code, item: it, warnings: mapped.warnings });
      continue;
    }
    const link = bcLinkOf(row);
    const changes: FieldChange[] = [];
    for (const field of BC_OWNED_ITEM_FIELDS) {
      if (!same(row[field as keyof ExistingItem], it[field])) changes.push({ field, from: row[field as keyof ExistingItem], to: it[field] });
    }
    const restore = !!row.deleted_at || !row.is_active;
    if (changes.length || !link || restore) {
      actions.push({ type: 'UPDATE', itemNo: it.item_code, itemId: row.item_id, item: it, changes, linkExisting: !link, restore, warnings: mapped.warnings });
    } else {
      actions.push({ type: 'UNCHANGED', itemNo: it.item_code, itemId: row.item_id, item: it, linkChanged: linkDiffers(link, it.bc) });
    }
  }

  const bcSourced = existing.filter((r) => !!bcLinkOf(r));
  const toDeactivate = bcSourced.filter((r) => !seen.has(r.item_code.toUpperCase()) && r.is_active && !r.deleted_at);
  for (const row of toDeactivate) {
    actions.push({
      type: 'DEACTIVATE',
      itemNo: row.item_code,
      itemId: row.item_id,
      reason: 'No longer synced from Business Central (NavFarm Sync unticked or item removed).',
    });
  }

  const counts = {
    create: actions.filter((a) => a.type === 'CREATE').length,
    update: actions.filter((a) => a.type === 'UPDATE').length,
    unchanged: actions.filter((a) => a.type === 'UNCHANGED').length,
    deactivate: toDeactivate.length,
    failed: actions.filter((a) => a.type === 'FAILED').length,
  };
  const ratio = options.maxDeactivateRatio ?? 0.5;
  const activeBc = bcSourced.filter((r) => r.is_active && !r.deleted_at).length;
  const blockedReason =
    toDeactivate.length > 5 && activeBc > 0 && toDeactivate.length / activeBc > ratio
      ? `Refused: the run would deactivate ${toDeactivate.length} of ${activeBc} active BC items (limit ${Math.round(ratio * 100)}%). ` +
        'Check the BC service, or raise BC_ITEM_MAX_DEACTIVATE_RATIO deliberately.'
      : null;

  return { fetched: bcItems.length, actions, counts, blockedReason };
}
