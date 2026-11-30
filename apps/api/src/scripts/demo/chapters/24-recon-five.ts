/**
 * Chapter `24-recon-five` — the RECONCILIATION seed (`pnpm seed:recon`, preset `recon-five`). Every master (the real farms, the item catalog, the project
 * chart of accounts and the 12 biological items), then the smallest set of postings that touches stock, the bio-asset register and the GL, with round figures
 * so every balance can be reconciled by hand:
 *
 *   GRN  RECON-GRN-FEED      2 Nov 2026  into the MUL100 store   2000 KG gestation x 0.50 = 1000.00   1000 KG lactation x 0.60 = 600.00   1000 KG grower x 0.55 = 550.00   -> 2150.00
 *   GRN  RECON-GRN-MEDICINE  2 Nov 2026  into the MUL100 store   20 VIAL dewormer x 10.00 = 200.00    100 DOSE parvo x 2.00 = 200.00      50 DOSE PRRS x 4.00 = 200.00     ->  600.00
 *   GRN  RECON-GRN-ANIMALS   2 Nov 2026  into MUL100             5 head, one line per item (below)                                                                 -> 4300.00
 *                                                                                                                                                     total purchases 7050.00
 *   Animals (bio assets): REC-SOW-01 GP-Imp-F 1000 | REC-SOW-02 P-Imp-F 800 | REC-SOW-03 GP-Loc-F 600 | REC-BOAR-01 GP-Imp-M 1200 | REC-BOAR-02 P-Loc-M 700
 *
 * The five animals are put into one Animal Wise batch (RECON-BATCH) and given their costing start dates, so feed issues, daily entries, costing runs, mating,
 * mortality and every other flow can be tested on them. NOTHING else is posted: no consumption, no overhead, no costing run, no opening balance. Every journal
 * in the database is therefore one of the three GRNs, and `verify-recon-five.ts` proves each balances (debit - credit = 0), that the trial balance nets to 0,
 * and that the Inventory Ledger and the Bio Asset Ledger agree with the GL to the cent.
 *
 * Posted through the application's own services. Resume-safe: receipts by reference, animals by RFID, the batch by remarks. Prices are demo facts.
 */
import { eq } from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import { AnimalService } from '../../../modules/piggery/animal/animal.service';
import { BatchService } from '../../../modules/production/batch/batch.service';
import { GoodsReceiptService } from '../../../modules/inventory/goods-receipt/goods-receipt.service';
import { BioCostingStartService } from '../../../modules/finance/bio-costing/bio-costing-start.service';
import * as schema from '../../../core/database/schema';
import type { DemoChapter, DemoContext } from '../chapter';
import { pensForRole } from '../farms';
import { createAnimalWiseBatchEnsurer, createItemLookup, shedForStage } from '../batch-helpers';

export const RECON_DATE = '2026-11-02'; // a Monday, inside the open Apr 2026 - Mar 2027 accounting year
export const RECON_BATCH = 'RECON-BATCH';

export interface ReconLine { ref: string; name: string; qty: number; uom: string; rate: number }
export const RECON_STOCK: ReconLine[] = [
  { ref: 'RECON-GRN-FEED', name: 'Dry Sow Gestation Mash (14% CP)', qty: 2000, uom: 'KG', rate: 0.5 },
  { ref: 'RECON-GRN-FEED', name: 'High-Density Lactation Diet (17.5% CP)', qty: 1000, uom: 'KG', rate: 0.6 },
  { ref: 'RECON-GRN-FEED', name: 'Weaner Grower Mash (18% CP)', qty: 1000, uom: 'KG', rate: 0.55 },
  { ref: 'RECON-GRN-MEDICINE', name: 'Ivermectin 1% Swine Dewormer 100ml', qty: 20, uom: 'VIAL', rate: 10 },
  { ref: 'RECON-GRN-MEDICINE', name: 'Parvo-Shield L5 Swine Vaccine (50 Doses)', qty: 100, uom: 'DOSE', rate: 2 },
  { ref: 'RECON-GRN-MEDICINE', name: 'Ingelvac PRRS MLV Swine Vaccine (50 Doses)', qty: 50, uom: 'DOSE', rate: 4 },
];

export const RECON_ANIMALS_REF = 'RECON-GRN-ANIMALS';
export interface ReconAnimal { tag: string; kind: 'SOW' | 'BOAR'; item: string; origin: 'IMPORTED' | 'LOCAL'; price: number; dob: string }
export const RECON_ANIMALS: ReconAnimal[] = [
  { tag: 'REC-SOW-01', kind: 'SOW', item: 'GP-Imp-F', origin: 'IMPORTED', price: 1000, dob: '2026-06-01' },
  { tag: 'REC-SOW-02', kind: 'SOW', item: 'P-Imp-F', origin: 'IMPORTED', price: 800, dob: '2026-06-01' },
  { tag: 'REC-SOW-03', kind: 'SOW', item: 'GP-Loc-F', origin: 'LOCAL', price: 600, dob: '2026-06-01' },
  { tag: 'REC-BOAR-01', kind: 'BOAR', item: 'GP-Imp-M', origin: 'IMPORTED', price: 1200, dob: '2026-05-04' },
  { tag: 'REC-BOAR-02', kind: 'BOAR', item: 'P-Loc-M', origin: 'LOCAL', price: 700, dob: '2026-05-04' },
];

const round2 = (n: number) => Math.round(n * 100) / 100;
export const reconStockTotal = (ref?: string) => round2(RECON_STOCK.filter((l) => !ref || l.ref === ref).reduce((n, l) => n + l.qty * l.rate, 0));
export const reconAnimalsTotal = () => RECON_ANIMALS.reduce((n, a) => n + a.price, 0);
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export const reconFiveChapter: DemoChapter = {
  name: '24-recon-five',

  async run(ctx: DemoContext) {
    const animals = ctx.app.get(AnimalService);
    const batches = ctx.app.get(BatchService);
    const receipts = ctx.app.get(GoodsReceiptService);
    const starts = ctx.app.get(BioCostingStartService);
    const db = ctx.app.get(ClsService).get<MySql2Database<typeof schema>>('tenantDb');
    if (!db) throw new Error('24-recon-five: tenantDb is not set — run through the harness.');

    const farm = ctx.demoFarms.find((f) => f.code === 'MUL100');
    const breed = farm?.sowBreed;
    if (!farm || !breed || !farm.storeId) throw new Error('24-recon-five: MUL100, its sow breed and its store are needed — run with DEMO_FARMS=MUL100,POR100.');
    const item = createItemLookup(db, ctx.companyId);

    const receive = async (ref: string, warehouseId: string, remarks: string, lines: Array<Record<string, unknown>>) => {
      let [receipt] = await db.select({ receipt_id: schema.goodsReceipt.receipt_id, status: schema.goodsReceipt.status }).from(schema.goodsReceipt).where(eq(schema.goodsReceipt.external_reference_no, ref)).limit(1);
      if (!receipt) {
        const created = await receipts.create({ company_id: ctx.companyId, warehouse_id: warehouseId, posting_date: RECON_DATE, external_reference_no: ref, remarks, lines } as any, ctx.tenantId);
        receipt = { receipt_id: created.receipt_id, status: 'DRAFT' };
      }
      if (receipt.status === 'DRAFT') { await receipts.post(receipt.receipt_id, ctx.tenantId); ctx.log(`  goods receipt ${ref} posted (${RECON_DATE})`); }
      return receipt.receipt_id;
    };

    // ── 1. Stock: feed and medicines into the farm store, explicit round rates.
    for (const ref of [...new Set(RECON_STOCK.map((l) => l.ref))]) {
      const lines: Array<Record<string, unknown>> = [];
      for (const l of RECON_STOCK.filter((x) => x.ref === ref)) lines.push({ item_id: (await item(l.name)).item_id, quantity: l.qty, uom: l.uom, rate: l.rate });
      await receive(ref, farm.storeId, `RECON seed: ${ref} (total ${reconStockTotal(ref).toFixed(2)})`, lines);
    }

    // ── 2. The five animals: one receipt, a line per item with a serial for the head.
    const animalsReceipt = await receive(RECON_ANIMALS_REF, farm.farmId, `RECON seed: 3 sows and 2 boars (total ${reconAnimalsTotal().toFixed(2)})`,
      await Promise.all(RECON_ANIMALS.map(async (a) => ({ item_id: (await item(a.item)).item_id, quantity: 1, uom: 'HEAD', rate: a.price, serials: [a.tag] }))));

    const sowStage = breed.lifecycleStages.get('INSEMINATION');
    const boarStage = breed.lifecycleStages.get('QUARANTINE');
    if (!sowStage || !boarStage) throw new Error('24-recon-five: the sow breed needs INSEMINATION and QUARANTINE lifecycle rows.');
    const sowPens = shedForStage(farm, 'INSEMINATION')?.penIds ?? pensForRole(farm, 'DRY_SOW', 'GILT');
    const boarPens = shedForStage(farm, 'QUARANTINE')?.penIds ?? pensForRole(farm, 'BOAR');
    const ids: string[] = [];
    for (const [i, a] of RECON_ANIMALS.entries()) {
      let [row] = await db.select({ animal_id: schema.animalRegister.animal_id }).from(schema.animalRegister).where(eq(schema.animalRegister.rfid_tag, a.tag)).limit(1);
      if (!row) {
        const sow = a.kind === 'SOW';
        const pens = sow ? sowPens : boarPens;
        const created: any = await animals.create({
          company_id: ctx.companyId, animal_type: a.kind, breed_id: breed.breedId, gender: sow ? 'F' : 'M',
          entry_type: a.origin === 'IMPORTED' ? 'PURCHASED_IMPORTED' : 'PURCHASED_LOCAL', entry_date: RECON_DATE, dob: a.dob, source_receipt_id: animalsReceipt,
          item_id: (await item(a.item)).item_id, rfid_tag: a.tag, current_location_id: pens[i % pens.length], current_stage_id: sow ? sowStage : boarStage,
          no_of_teats: sow ? 14 : undefined, tsi: 110 + i * 3, grading: 85 + i,
          sire_serial_no: `${a.tag}-SIRE`, dam_serial_no: `${a.tag}-DAM`, notes: `RECON seed: ${a.origin === 'IMPORTED' ? 'imported' : 'local'} ${a.item}, bought at ${a.price}`,
          expected_cull_date: addDays(RECON_DATE, 365 * 3),
        } as any, ctx.tenantId);
        row = { animal_id: created.animal_id };
        ctx.log(`  registered ${created.animal_code} (${a.tag}): ${a.item}, born ${a.dob}, bought at ${a.price}`);
      }
      ids.push(row.animal_id);
    }

    // ── 3. One Animal Wise batch from the arrival date, and the costing start dates from the items. No run is made.
    const ensureBatch = createAnimalWiseBatchEnsurer(db, batches, ctx);
    const batchId = await ensureBatch({ ref: RECON_BATCH, farm, breedId: breed.breedId, shed: shedForStage(farm, 'INSEMINATION'), startDate: RECON_DATE, animalIds: ids });
    await db.update(schema.schedulerHeader).set({ effective_from: RECON_DATE }).where(eq(schema.schedulerHeader.batch_id, batchId));
    await starts.assignAnimals({ animal_ids: ids } as any, ctx.tenantId, ctx.companyId);
    ctx.log(`  RECON totals: stock ${reconStockTotal().toFixed(2)} + bio assets ${reconAnimalsTotal().toFixed(2)} = ${(reconStockTotal() + reconAnimalsTotal()).toFixed(2)}`);
  },
};
