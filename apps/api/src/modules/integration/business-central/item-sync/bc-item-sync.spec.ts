import { DEFAULT_ITEM_TYPE_MAP, parseTypeMap, readBusinessCentralConfig } from '../business-central.config';
import { type BcItem, type BcItemCard, mapBcItem } from './bc-item.mapper';
import { itemWriteBackPatch } from './bc-item-sync.engine';
import { type ExistingItem, planItemSync } from './bc-item-sync.planner';

// Shapes copied from the live SandboxUAT NavfarmItems response (25 Nov 2026): descriptions padded with spaces,
// Tracking_Type "Lot No." with Item_Tracking "No", Gender "Female" on every item.
const bcItem = (over: Partial<BcItem> = {}): BcItem => ({
  '@odata.etag': 'W/"JzE5OzE3ODk3NzA4OTgwOTY1OTc4MTgxOzAwOyc="',
  No: 'DRG000002',
  Description: 'ADVOCIN                                 ',
  Type: 'Inventory',
  Base_Unit_of_Measure: 'EACH',
  Costing_Method: 'Average',
  Item_Category_Code: 'DRUGS',
  QC_Item: false,
  Item_Tracking: 'No',
  Tracking_Type: 'Lot No.',
  Register: false,
  Gender: 'Female',
  Residual_Value_Applicable: false,
  Unit_Cost: 66.52742,
  NavFarm_Sync: true,
  Sync_Status: ' ',
  Navfarm_Sync_Error: false,
  Navfarm_Error_Message: '',
  ...over,
});

const opts = { typeMap: DEFAULT_ITEM_TYPE_MAP, defaultType: 'CONSUMABLE' };
const validTypes = new Set(['MEDICINE', 'FEED', 'RAW_MATERIAL', 'LIVING_ASSET', 'CONSUMABLE', 'VACCINE']);

const existingFrom = (v: BcItem, over: Partial<ExistingItem> = {}): ExistingItem => {
  const m = mapBcItem(v, opts);
  if (!m.ok) throw new Error('bad fixture');
  const it = m.item;
  return {
    item_id: `id-${it.item_code}`,
    item_code: it.item_code,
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
    is_active: true,
    deleted_at: null,
    extension_config: { bc: it.bc, diet: 'kept' },
    ...over,
  };
};

describe('mapBcItem', () => {
  it('maps a BC drug to a NAVFarm medicine item, trimming BC padding', () => {
    const m = mapBcItem(bcItem(), opts);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(m.item).toMatchObject({
      item_code: 'DRG000002',
      item_name: 'ADVOCIN',
      item_type: 'MEDICINE',
      uom_primary: 'EACH',
      valuation_method: 'AVG',
      standard_cost: null, // BC unit cost is copied only for Standard-costed items
      is_lot_tracked: false, // "Lot No." alone does not switch tracking on
      is_serial_tracked: false,
      is_biological_asset: false,
      bio_gender: null, // the BC default "Female" means nothing on a non-animal item
      is_inventoriable: true,
    });
    expect(m.item.bc).toMatchObject({ source: 'BC', no: 'DRG000002', category: 'DRUGS', costingMethod: 'AVERAGE' });
  });

  it('turns tracking on only when BC tracks the item, lot or serial', () => {
    const lot = mapBcItem(bcItem({ Item_Tracking: 'Yes', Tracking_Type: 'Lot No.' }), opts);
    const serial = mapBcItem(bcItem({ Item_Tracking: 'Yes', Tracking_Type: 'Serial No.' }), opts);
    expect(lot.ok && [lot.item.is_lot_tracked, lot.item.is_serial_tracked]).toEqual([true, false]);
    expect(serial.ok && [serial.item.is_lot_tracked, serial.item.is_serial_tracked]).toEqual([false, true]);
  });

  it('makes a Register item a living asset with its gender, whatever its category, and never QC', () => {
    const m = mapBcItem(bcItem({ Register: true, Gender: 'Male', Item_Category_Code: 'GEN- ITEMS', QC_Item: true }), opts);
    expect(m.ok && m.item).toMatchObject({ item_type: 'LIVING_ASSET', is_biological_asset: true, bio_gender: 'M', is_qc_required: false });
    expect(m.ok && m.warnings).toContain('QC Item ignored: a living asset is not QC-inspected.');
  });

  it('copies the unit cost of a Standard-costed item as its standard cost', () => {
    const m = mapBcItem(bcItem({ Costing_Method: 'Standard', Unit_Cost: 12.5 }), opts);
    expect(m.ok && [m.item.valuation_method, m.item.standard_cost]).toEqual(['STANDARD', '12.500000']);
  });

  it('falls back to the default type for an unmapped category and says so', () => {
    const m = mapBcItem(bcItem({ Item_Category_Code: 'PARTS' }), opts);
    expect(m.ok && m.item.item_type).toBe('CONSUMABLE');
    expect(m.ok && m.warnings[0]).toMatch(/BC category PARTS has no item type mapping/);
  });

  it('refuses an item without a description or base unit (18 and 21 such items in UAT)', () => {
    expect(mapBcItem(bcItem({ Description: '   ' }), opts)).toEqual({ ok: false, itemNo: 'DRG000002', reason: 'Description is empty in Business Central.' });
    expect(mapBcItem(bcItem({ Base_Unit_of_Measure: '' }), opts)).toMatchObject({ ok: false, reason: /Base Unit of Measure is empty/ });
  });

  // Shape of the live SandboxUAT ItemCardApi (29 Nov 2026): Item Tracking Code LOT on 3,234 items, SN on 2,687; many
  // LOT items also carry Serial Nos. series "SN1".
  const card = (over: Partial<BcItemCard> = {}): BcItemCard => ({
    No: 'DRG000002',
    Blocked: false,
    Item_Tracking_Code: 'LOT',
    Lot_Nos: 'LOT',
    Serial_Nos: 'SN1',
    Inventory_Posting_Group: 'DRUGS',
    Gen_Prod_Posting_Group: 'DRUGS',
    Standard_Cost: 0,
    Unit_Cost: 66.52742,
    Last_Date_Modified: '0001-01-01',
    ...over,
  });

  it('takes tracking from the BC Item Tracking Code when the card was read, not from the number series', () => {
    const lot = mapBcItem(bcItem(), { ...opts, card: card() });
    const sn = mapBcItem(bcItem(), { ...opts, card: card({ Item_Tracking_Code: 'SN', Lot_Nos: '', Serial_Nos: 'SN1' }) });
    const none = mapBcItem(bcItem({ Item_Tracking: 'Yes' }), { ...opts, card: card({ Item_Tracking_Code: '', Lot_Nos: '', Serial_Nos: '' }) });
    expect(lot.ok && [lot.item.is_lot_tracked, lot.item.is_serial_tracked]).toEqual([true, false]);
    expect(sn.ok && [sn.item.is_lot_tracked, sn.item.is_serial_tracked]).toEqual([false, true]);
    expect(none.ok && [none.item.is_lot_tracked, none.item.is_serial_tracked]).toEqual([false, false]);
  });

  it('copies BC Blocked onto the item and keeps the card values on the link', () => {
    const m = mapBcItem(bcItem(), { ...opts, card: card({ Blocked: true }) });
    expect(m.ok && m.item.is_blocked).toBe(true);
    expect(m.ok && m.item.bc.card).toMatchObject({
      blocked: true,
      itemTrackingCode: 'LOT',
      inventoryPostingGroup: 'DRUGS',
      unitCost: 66.52742,
      lastDateModified: null, // BC's 0001-01-01 means blank
    });
    const noCard = mapBcItem(bcItem(), opts);
    expect(noCard.ok && [noCard.item.is_blocked, noCard.item.bc.card]).toEqual([false, null]);
  });

  it('keeps the BC units of the item on the link, sorted', () => {
    const m = mapBcItem(bcItem(), {
      ...opts,
      units: [
        { Item_No: 'DRG000002', Code: 'EACH', Qty_per_Unit_of_Measure: 1 },
        { Item_No: 'DRG000002', Code: 'BOX', Qty_per_Unit_of_Measure: 12 },
        { Item_No: 'OTHER', Code: 'KG', Qty_per_Unit_of_Measure: 1 },
      ],
    });
    expect(m.ok && m.item.bc.units).toEqual([{ code: 'BOX', qtyPerBase: 12 }, { code: 'EACH', qtyPerBase: 1 }]);
  });
});

describe('planItemSync', () => {
  const plan = (items: BcItem[], existing: ExistingItem[], extra: Partial<Parameters<typeof planItemSync>[2]> = {}) =>
    planItemSync(items, existing, { ...opts, validTypes, ...extra });

  it('creates an item NAVFarm has never seen', () => {
    const p = plan([bcItem()], []);
    expect(p.counts).toEqual({ create: 1, update: 0, unchanged: 0, deactivate: 0, failed: 0 });
  });

  it('leaves an identical item alone and only notes a moved ETag', () => {
    const v = bcItem();
    const p = plan([{ ...v, '@odata.etag': 'W/"new"' }], [existingFrom(v)]);
    expect(p.actions[0]).toMatchObject({ type: 'UNCHANGED', linkChanged: true });
  });

  it('compares MySQL decimal strings by value, not text', () => {
    const v = bcItem({ Costing_Method: 'Standard', Unit_Cost: 12.5 });
    const p = plan([v], [existingFrom(v, { standard_cost: '12.500000' })]);
    expect(p.actions[0].type).toBe('UNCHANGED');
  });

  it('updates only what BC changed', () => {
    const v = bcItem();
    const p = plan([bcItem({ Description: 'ADVOCIN 100ML', Costing_Method: 'FIFO' })], [existingFrom(v)]);
    const a = p.actions[0];
    expect(a.type).toBe('UPDATE');
    if (a.type === 'UPDATE') expect(a.changes.map((c) => c.field).sort()).toEqual(['item_name', 'valuation_method']);
  });

  it('links an item NAVFarm created with the same code', () => {
    const v = bcItem();
    const p = plan([v], [existingFrom(v, { extension_config: null, item_name: 'typed locally' })]);
    expect(p.actions[0]).toMatchObject({ type: 'UPDATE', linkExisting: true });
  });

  it('refuses an item whose mapped type does not exist in NAVFarm', () => {
    const p = plan([bcItem()], [], { validTypes: new Set(['FEED']) });
    expect(p.actions[0]).toMatchObject({ type: 'FAILED', reason: /Item type MEDICINE \(from BC category DRUGS\) does not exist/ });
  });

  it('deactivates — never deletes — a BC item that stopped syncing, and never touches NAVFarm-only items', () => {
    const bcRow = existingFrom(bcItem());
    const local = existingFrom(bcItem({ No: 'ICAT-001-ITM-0001' }), { extension_config: null });
    const p = plan([], [bcRow, local]);
    expect(p.actions).toEqual([expect.objectContaining({ type: 'DEACTIVATE', itemNo: 'DRG000002' })]);
  });

  it('refuses a run that would deactivate most BC items', () => {
    const rows = Array.from({ length: 8 }, (_, i) => existingFrom(bcItem({ No: `DRG00010${i}` })));
    expect(plan([], rows).blockedReason).toMatch(/Refused: the run would deactivate 8 of 8/);
  });
});

describe('planItemSync with BC Item Cards', () => {
  it('matches each card to its item and notes a card-only change on the link', () => {
    const v = bcItem();
    const row = existingFrom(v);
    const p = planItemSync([v], [row], {
      ...opts,
      validTypes,
      cards: [{ No: 'drg000002', Item_Tracking_Code: '', Inventory: 12 }],
    });
    expect(p.actions[0]).toMatchObject({ type: 'UNCHANGED', linkChanged: true });
    const lot = planItemSync([v], [row], { ...opts, validTypes, cards: [{ No: 'DRG000002', Item_Tracking_Code: 'LOT' }] });
    expect(lot.actions[0]).toMatchObject({ type: 'UPDATE', changes: [{ field: 'is_lot_tracked', from: false, to: true }] });
  });
});

describe('item settings and write-back', () => {
  it('reads a BC_ITEM_TYPE_MAP override', () => {
    expect(parseTypeMap('drugs=medicine, PREPACK = FEED')).toEqual({ DRUGS: 'MEDICINE', PREPACK: 'FEED' });
    expect(parseTypeMap('')).toBeNull();
    expect(readBusinessCentralConfig({ BC_ITEM_TYPE_MAP: 'X=FEED' }).item.typeMap).toEqual({ X: 'FEED' });
    expect(readBusinessCentralConfig({}).item).toMatchObject({ service: 'NavfarmItems', scope: 'FLAGGED', masterSource: 'NAVFARM' });
  });

  it('writes the error flag and reason back for a refused item, and nothing for a clean one', () => {
    const cfg = readBusinessCentralConfig({}).item;
    const bad = bcItem({ Description: '' });
    expect(itemWriteBackPatch(planItemSync([bad], [], { ...opts, validTypes }).actions[0], bad, cfg)).toEqual({
      Navfarm_Sync_Error: true,
      Navfarm_Error_Message: 'Description is empty in Business Central.',
    });
    const good = bcItem();
    expect(itemWriteBackPatch(planItemSync([good], [], { ...opts, validTypes }).actions[0], good, cfg)).toBeNull();
  });
});
