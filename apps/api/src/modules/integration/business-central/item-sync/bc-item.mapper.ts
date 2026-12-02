/**
 * Business Central item (ODataV4 web service "NavfarmItems") → NAVFarm item_master.
 *
 * No schema change: the item uses the columns item_master already has, and the BC link (source, ETag, BC category,
 * BC units, last sync) is kept under extension_config.bc. BBP-1 §1.5: items are created in BC and only items with
 * "Sync to NAVFarm" ticked reach NAVFarm.
 */

/** The NavfarmItems fields NAVFarm reads. Names are the web service's, exactly. */
export const BC_ITEM_SELECT = [
  'No',
  'Description',
  'Type',
  'Base_Unit_of_Measure',
  'Costing_Method',
  'Item_Category_Code',
  'QC_Item',
  'Item_Tracking',
  'Tracking_Type',
  'Register',
  'Gender',
  'Residual_Value_Applicable',
  'Unit_Cost',
  'NavFarm_Sync',
  'Sync_Status',
  'Navfarm_Sync_Error',
  'Navfarm_Error_Message',
] as const;

export type BcItem = {
  '@odata.etag'?: string;
  No: string;
  Description?: string;
  Type?: string; // Inventory, Non-Inventory, Service
  Base_Unit_of_Measure?: string;
  Costing_Method?: string; // FIFO, LIFO, Specific, Average, Standard
  Item_Category_Code?: string;
  QC_Item?: boolean;
  Item_Tracking?: string; // No / Yes (BC developer's option)
  Tracking_Type?: string; // "Lot No." / "Serial No."
  Register?: boolean; // animal item (bio asset register)
  Gender?: string; // Female / Male — meaningful on Register items only
  Residual_Value_Applicable?: boolean;
  Unit_Cost?: number;
  NavFarm_Sync?: boolean;
  Sync_Status?: string;
  Navfarm_Sync_Error?: boolean;
  Navfarm_Error_Message?: string;
};

export type BcItemUom = { Item_No: string; Code: string; Qty_per_Unit_of_Measure?: number };

/**
 * The BC Item Card (ODataV4 "ItemCardApi") fields NAVFarm also reads. NavfarmItems lacks them, and two matter for the
 * item itself: Item Tracking Code / Lot Nos. (UAT drugs are lot-tracked by code "LOT" while NavfarmItems.Item_Tracking
 * says "No") and Blocked. The rest is shown on the item's Business Central panel.
 */
export const BC_ITEM_CARD_SELECT = [
  'No',
  'Description_2',
  'Blocked',
  'Last_Date_Modified',
  'Inventory',
  'Standard_Cost',
  'Unit_Cost',
  'Last_Direct_Cost',
  'Unit_Price',
  'Inventory_Posting_Group',
  'Gen_Prod_Posting_Group',
  'VAT_Prod_Posting_Group',
  'Item_Tracking_Code',
  'Lot_Nos',
  'Serial_Nos',
  'Expiration_Calculation',
  'Vendor_No',
  'Vendor_Item_No',
  'Purch_Unit_of_Measure',
  'Sales_Unit_of_Measure',
  'Replenishment_System',
  'Lead_Time_Calculation',
  'Safety_Stock_Quantity',
  'Reorder_Point',
] as const;

export type BcItemCard = {
  No: string;
  Description_2?: string;
  Blocked?: boolean;
  Last_Date_Modified?: string;
  Inventory?: number;
  Standard_Cost?: number;
  Unit_Cost?: number;
  Last_Direct_Cost?: number;
  Unit_Price?: number;
  Inventory_Posting_Group?: string;
  Gen_Prod_Posting_Group?: string;
  VAT_Prod_Posting_Group?: string;
  Item_Tracking_Code?: string;
  Lot_Nos?: string;
  Serial_Nos?: string;
  Expiration_Calculation?: string;
  Vendor_No?: string;
  Vendor_Item_No?: string;
  Purch_Unit_of_Measure?: string;
  Sales_Unit_of_Measure?: string;
  Replenishment_System?: string;
  Lead_Time_Calculation?: string;
  Safety_Stock_Quantity?: number;
  Reorder_Point?: number;
};

/** The BC Item Card values kept on the link for the Business Central panel. */
export interface BcItemCardInfo {
  description2: string | null;
  blocked: boolean;
  lastDateModified: string | null;
  inventory: number | null; // BC quantity on hand at the moment of the sync
  standardCost: number | null;
  unitCost: number | null;
  lastDirectCost: number | null;
  unitPrice: number | null;
  inventoryPostingGroup: string | null;
  genProdPostingGroup: string | null;
  vatProdPostingGroup: string | null;
  itemTrackingCode: string | null;
  lotNos: string | null;
  serialNos: string | null;
  expirationCalculation: string | null;
  vendorNo: string | null;
  vendorItemNo: string | null;
  purchUom: string | null;
  salesUom: string | null;
  replenishment: string | null;
  leadTime: string | null;
  safetyStock: number | null;
  reorderPoint: number | null;
}

/** What NAVFarm keeps about the BC record, in extension_config.bc. */
export interface BcItemLink {
  source: 'BC';
  no: string;
  etag: string | null;
  category: string | null;
  costingMethod: string | null;
  units: Array<{ code: string; qtyPerBase: number }>;
  register: boolean;
  type: string | null;
  itemTracking: string | null;
  trackingType: string | null;
  qcItem: boolean;
  gender: string | null;
  residualApplicable: boolean;
  navfarmSync: boolean;
  /** From the BC Item Card (ItemCardApi); null when the card was not read. */
  card: BcItemCardInfo | null;
  syncedAt?: string;
  syncError?: string | null;
}

/** The item_master columns the sync owns. Everything else on the row is NAVFarm's and is never touched. */
export interface ItemFromBc {
  item_code: string;
  item_name: string;
  item_type: string;
  uom_primary: string;
  valuation_method: string | null;
  standard_cost: string | null;
  is_lot_tracked: boolean;
  is_serial_tracked: boolean;
  is_qc_required: boolean;
  is_biological_asset: boolean;
  bio_gender: 'F' | 'M' | null;
  is_inventoriable: boolean;
  is_blocked: boolean;
  bc: BcItemLink;
}

/** The BC-owned columns, in the order they are compared and written. */
export const BC_OWNED_ITEM_FIELDS = [
  'item_name',
  'item_type',
  'uom_primary',
  'valuation_method',
  'standard_cost',
  'is_lot_tracked',
  'is_serial_tracked',
  'is_qc_required',
  'is_biological_asset',
  'bio_gender',
  'is_inventoriable',
  'is_blocked',
] as const satisfies ReadonlyArray<keyof ItemFromBc>;

/** BC Costing Method → NAVFarm valuation_method (STANDARD, FIFO, AVG, BIO_ASSET). LIFO / Specific have no NAVFarm equivalent. */
export const COSTING_METHOD_MAP: Record<string, string> = { FIFO: 'FIFO', AVERAGE: 'AVG', STANDARD: 'STANDARD' };

const text = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const t = value.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100000) / 100000 : null);
const bcDate = (v: unknown): string | null => {
  const t = text(v, 10);
  return t && !t.startsWith('0001') ? t : null;
};

export function mapBcItemCard(c: BcItemCard | undefined): BcItemCardInfo | null {
  if (!c) return null;
  return {
    description2: text(c.Description_2, 100),
    blocked: !!c.Blocked,
    lastDateModified: bcDate(c.Last_Date_Modified),
    inventory: num(c.Inventory),
    standardCost: num(c.Standard_Cost),
    unitCost: num(c.Unit_Cost),
    lastDirectCost: num(c.Last_Direct_Cost),
    unitPrice: num(c.Unit_Price),
    inventoryPostingGroup: text(c.Inventory_Posting_Group, 20),
    genProdPostingGroup: text(c.Gen_Prod_Posting_Group, 20),
    vatProdPostingGroup: text(c.VAT_Prod_Posting_Group, 20),
    itemTrackingCode: text(c.Item_Tracking_Code, 20),
    lotNos: text(c.Lot_Nos, 20),
    serialNos: text(c.Serial_Nos, 20),
    expirationCalculation: text(c.Expiration_Calculation, 20),
    vendorNo: text(c.Vendor_No, 20),
    vendorItemNo: text(c.Vendor_Item_No, 50),
    purchUom: text(c.Purch_Unit_of_Measure, 10),
    salesUom: text(c.Sales_Unit_of_Measure, 10),
    replenishment: text(c.Replenishment_System, 30),
    leadTime: text(c.Lead_Time_Calculation, 20),
    safetyStock: num(c.Safety_Stock_Quantity),
    reorderPoint: num(c.Reorder_Point),
  };
}

export type ItemMapResult = { ok: true; item: ItemFromBc; warnings: string[] } | { ok: false; itemNo: string; reason: string };

export function mapBcItem(
  v: BcItem,
  options: { typeMap: Record<string, string>; defaultType: string; units?: BcItemUom[]; card?: BcItemCard },
): ItemMapResult {
  const no = text(v.No, 20);
  if (!no) return { ok: false, itemNo: String(v.No ?? ''), reason: 'Item No. is empty.' };
  const name = text(v.Description, 200);
  if (!name) return { ok: false, itemNo: no, reason: 'Description is empty in Business Central.' };
  const baseUom = text(v.Base_Unit_of_Measure, 20)?.toUpperCase();
  if (!baseUom) return { ok: false, itemNo: no, reason: 'Base Unit of Measure is empty in Business Central.' };

  const warnings: string[] = [];
  const category = text(v.Item_Category_Code, 50)?.toUpperCase() ?? null;
  const register = !!v.Register;
  // An animal (Register) item is a living asset whatever its category; otherwise the category decides.
  let itemType = register ? 'LIVING_ASSET' : (category && options.typeMap[category]) || options.defaultType;
  if (!register && (!category || !options.typeMap[category])) {
    warnings.push(`BC category ${category ?? '(blank)'} has no item type mapping; ${options.defaultType} used.`);
  }
  itemType = itemType.toUpperCase();

  const costing = text(v.Costing_Method, 20)?.toUpperCase() ?? null;
  const valuation = costing ? COSTING_METHOD_MAP[costing] ?? null : null;
  if (costing && !valuation) warnings.push(`BC costing method ${costing} has no NAVFarm valuation method.`);

  // Tracking: the BC Item Card's Item Tracking Code is what BC itself posts with (UAT: "LOT" on 3,234 items, "SN" on
  // 2,687, blank on 34, while NavfarmItems.Item_Tracking says "No" everywhere). The code decides; the Lot/Serial
  // number series do not (many LOT items also carry series SN1). Without the card, NavfarmItems' Item_Tracking +
  // Tracking_Type decide; every UAT item carries Tracking_Type "Lot No." by default, so that alone never tracks.
  const card = mapBcItemCard(options.card);
  const trackingType = (text(v.Tracking_Type, 20) ?? '').toUpperCase();
  let isLot: boolean;
  let isSerial: boolean;
  if (options.card) {
    const code = (card?.itemTrackingCode ?? '').toUpperCase();
    isLot = code.includes('LOT');
    isSerial = /^SN|SERIAL/.test(code);
  } else {
    const tracked = (text(v.Item_Tracking, 10) ?? 'No').toUpperCase() !== 'NO';
    isLot = tracked && trackingType.startsWith('LOT');
    isSerial = tracked && trackingType.startsWith('SERIAL');
  }

  // NAVFarm rule (item.service): a biological asset is registered, not received into stock — never QC required.
  const qc = !!v.QC_Item && itemType !== 'LIVING_ASSET';
  if (v.QC_Item && itemType === 'LIVING_ASSET') warnings.push('QC Item ignored: a living asset is not QC-inspected.');

  // Gender defaults to "Female" on every UAT item; it means something only on an animal (Register) item.
  const gender = (text(v.Gender, 10) ?? '').toUpperCase();
  const bioGender = register ? (gender.startsWith('M') ? 'M' : gender.startsWith('F') ? 'F' : null) : null;

  const unitCost = typeof v.Unit_Cost === 'number' && Number.isFinite(v.Unit_Cost) ? v.Unit_Cost : null;
  // NAVFarm's standard_cost is its STANDARD-costing figure: BC's Standard Cost when the card was read, else Unit Cost.
  const standardSource = card?.standardCost ? card.standardCost : unitCost;
  const units = (options.units ?? [])
    .filter((u) => u.Item_No?.toUpperCase() === no.toUpperCase() && u.Code)
    .map((u) => ({ code: u.Code.toUpperCase(), qtyPerBase: Number(u.Qty_per_Unit_of_Measure) || 1 }))
    .sort((a, b) => a.code.localeCompare(b.code));

  return {
    ok: true,
    warnings,
    item: {
      item_code: no,
      item_name: name,
      item_type: itemType,
      uom_primary: baseUom,
      valuation_method: valuation,
      // standard_cost is NAVFarm's STANDARD-costing figure: copy BC's unit cost only for Standard-costed items.
      standard_cost: valuation === 'STANDARD' && standardSource != null ? standardSource.toFixed(6) : null,
      is_lot_tracked: isLot,
      is_serial_tracked: isSerial,
      is_qc_required: qc,
      is_biological_asset: register,
      bio_gender: bioGender,
      is_inventoriable: (text(v.Type, 20) ?? 'Inventory').toUpperCase() === 'INVENTORY',
      is_blocked: card?.blocked ?? false,
      bc: {
        source: 'BC',
        no,
        etag: text(v['@odata.etag'], 200),
        category,
        costingMethod: costing,
        units,
        register,
        type: text(v.Type, 20),
        itemTracking: text(v.Item_Tracking, 10),
        trackingType: text(v.Tracking_Type, 20),
        qcItem: !!v.QC_Item,
        gender: text(v.Gender, 10),
        residualApplicable: !!v.Residual_Value_Applicable,
        navfarmSync: !!v.NavFarm_Sync,
        card,
      },
    },
  };
}
