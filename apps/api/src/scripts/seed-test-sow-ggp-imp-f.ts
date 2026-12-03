/**
 * Builds a test sow on GGP-IMP-F that lives the same life as PIG-2026-T02 (which was registered on the male item GGP-IMP-M by mistake), so the costing
 * export can be reviewed on the right item. Everything is posted through the application's own services, in date order, as the screens post it.
 *
 *   pnpm nx run api:db-seed-test-sow-ggp-imp-f                    # read-only: the prerequisites and the plan, nothing written
 *   pnpm nx run api:db-seed-test-sow-ggp-imp-f -- --verify        # build, read back, ROLL BACK
 *   pnpm nx run api:db-seed-test-sow-ggp-imp-f -- --apply         # commit
 *   ... --wean                                                    # also wean the litter on 3 Dec 2026: 9 weaned, 1 lost (the litter's cost at weaning)
 *   ... --code PIG-2026-T03                                       # the animal code and RFID (default PIG-2026-T03)
 *
 * T02's life, copied (nf_devco, entered by hand on 1 Dec 2026):
 *   1 Jan 2026   bought for 3,000 on a goods receipt, born the same day (age 0), Quarantine, in an animal-wise bio-asset batch of her own
 *   1 Jan-9 Jul  Quarantine feed: 2.5 kg a day of Dry Sow Gestation Mash at the scheduler line's quantity, posted day by day (stage post-day)
 *   10 Jul       moved to Insemination; AI from boar lot LOT-00007 (1 dose), pregnancy confirmed the same day (as T02's record)
 *   10 Jul-6 Nov Insemination feed (Morning Feed), day by day; the monthly amortisation run by batch after each month (to October, as T02)
 *   7 Nov        moved to Farrowing; farrowed 10 born alive, avg 1.8 kg, piglets at the Weaner stage (as T02's litter)
 * Her own batch, so T02 is not fed twice. The new animal differs from T02 only in her item, so every difference in the export is the item's.
 *
 * Expected on GGP-IMP-F (36 months from week 33, residual 150 kg x 2.05 = 307.50, monthly, 30-day months):
 *   costing start 20 Aug 2026; feed 1 Jan-19 Aug capitalised (231 x 1.25 = 288.75), 20 Aug-6 Nov expensed (79 x 1.25 = 98.75);
 *   amortisation Aug 40.6997, Sep 105.1408, Oct 105.1408. Since 3 Dec 2026 nothing moves at the farrowing: the litter opens at nil and her book value stays
 *   3,000 + 288.75 - 250.9813 = 3,037.7687. At the weaning (--wean) the litter takes her capitalised feed from the mating (10 Jul-19 Aug, 51.25) and her expensed
 *   feed (20 Aug-6 Nov, 98.75): 150.00 over the 9 weaned = 16.6667 a piglet, the lost piglet written off at nil; her book value after = 2,986.5187.
 *   (PIG-2026-T03 itself was applied on 3 Dec 2026 BEFORE that change: her litter took the 150.00 at the farrowing, 15.00 a piglet born alive.)
 */
import { and, eq, sql } from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import { withTenantTransaction } from '../common/tenant-transaction';
import * as schema from '../core/database/schema';
import { AnimalService } from '../modules/piggery/animal/animal.service';
import { BatchService } from '../modules/production/batch/batch.service';
import { GoodsReceiptService } from '../modules/inventory/goods-receipt/goods-receipt.service';
import { BioCostingStartService } from '../modules/finance/bio-costing/bio-costing-start.service';
import { BioCostingRunService } from '../modules/finance/bio-costing/bio-costing-run.service';
import { BreedingService } from '../modules/piggery/breeding/breeding.service';
import { BatchDailyDataService } from '../modules/production/batch-daily-data/batch-daily-data.service';
import {
  MatingType,
  PregCheckMethod,
  ConceptionResult,
} from '../modules/piggery/breeding/dto/breeding.dto';
import { bootApp, buildDemoContext, inTenant } from './demo/harness';
import type { DemoContext } from './demo/chapter';

const args = process.argv.slice(2);
const opt = (name: string) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const APPLY = args.includes('--apply');
const VERIFY = args.includes('--verify');
const CODE = opt('--code') ?? 'PIG-2026-T03';
const known = new Set(['--apply', '--verify', '--code', '--diag', '--wean']);
const WEAN = args.includes('--wean');
const WEANING = '2026-12-03';
const WEANED = 9;
const unknown = args.filter((a) => a.startsWith('--') && !known.has(a));
if (unknown.length) {
  console.error(
    `Unknown option(s): ${unknown.join(' ')}. Usage: [--code PIG-2026-T03] [--verify | --apply]`,
  );
  process.exit(2);
}

const MODEL = 'PIG-2026-T02';
const ITEM = 'GGP-IMP-F';
const PRICE = 3000;
const ENTRY = '2026-01-01';
const MATING = '2026-07-10';
const FARROWING = '2026-11-07';
const LAST_FEED = '2026-11-06';
const RUN_MONTHS = ['2026-08', '2026-09', '2026-10'];
const SEMEN_LOT = 'LOT-00007';

const ROLLBACK = Symbol('seed-test-sow:rollback');
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);
const monthEnd = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
};
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const day = (d: unknown) => String(d).slice(0, 10);

let failures = 0;
let readOnly = false;
const check = (label: string, actual: unknown, expected: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(
    `  ${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `\n          expected ${JSON.stringify(expected)}\n          actual   ${JSON.stringify(actual)}`}`,
  );
};
const near = (label: string, actual: number, expected: number) =>
  check(label, r4(actual), r4(expected));

async function scenario(ctx: DemoContext) {
  const cls = ctx.app.get(ClsService);
  const db = () => cls.get<MySql2Database<typeof schema>>('tenantDb')!;
  const animals = ctx.app.get(AnimalService);
  const batches = ctx.app.get(BatchService);
  const receipts = ctx.app.get(GoodsReceiptService);
  const starts = ctx.app.get(BioCostingStartService);
  const runs = ctx.app.get(BioCostingRunService);
  const breeding = ctx.app.get(BreedingService);
  const daily = ctx.app.get(BatchDailyDataService);
  const tenantId = ctx.tenantId;
  const actor = {
    userId: ctx.actor.userId,
    userType: ctx.actor.userType,
    email: ctx.actor.email,
  };
  const A = schema.animalRegister;
  const S = schema.stageMaster;

  // ---- everything is copied from T02, so read her first ---------------------------------------------------------------------------------------------
  const [model] = await db()
    .select()
    .from(A)
    .where(eq(A.animal_code, MODEL))
    .limit(1);
  if (!model) throw new Error(`No ${MODEL} to copy.`);
  const [modelBatch] = await db()
    .select()
    .from(schema.batchHeader)
    .where(eq(schema.batchHeader.batch_id, model.current_batch_id!))
    .limit(1);
  const [modelReceipt] = await db()
    .select()
    .from(schema.goodsReceipt)
    .where(eq(schema.goodsReceipt.receipt_id, model.source_receipt_id!))
    .limit(1);
  const [modelMating] = await db()
    .select()
    .from(schema.breedingRecord)
    .where(eq(schema.breedingRecord.sow_animal_id, model.animal_id))
    .limit(1);
  const [modelFarrow] = await db()
    .select()
    .from(schema.farrowingRecord)
    .where(eq(schema.farrowingRecord.sow_animal_id, model.animal_id))
    .limit(1);
  const [modelLitter] = modelFarrow?.piglet_batch_id
    ? await db()
        .select()
        .from(schema.batchHeader)
        .where(eq(schema.batchHeader.batch_id, modelFarrow.piglet_batch_id))
        .limit(1)
    : [];
  const [item] = await db()
    .select()
    .from(schema.itemMaster)
    .where(eq(schema.itemMaster.item_code, ITEM))
    .limit(1);
  // The item T02's litter is held in (the farrowing screen asks for it).
  const modelPigletItem = modelLitter
    ? (
        await db()
          .select({ i: schema.bioAssetLedger.bio_asset_item_id })
          .from(schema.bioAssetLedger)
          .where(eq(schema.bioAssetLedger.batch_id, modelLitter.batch_id))
          .limit(1)
      )[0]?.i
    : undefined;
  // The stages T02 actually went through (a stage code is not unique across stage masters), from her movement log.
  const moves = await db()
    .select({ to: schema.animalMovementLog.to_stage_id, code: S.stage_code })
    .from(schema.animalMovementLog)
    .innerJoin(S, eq(S.stage_id, schema.animalMovementLog.to_stage_id))
    .where(eq(schema.animalMovementLog.animal_id, model.animal_id));
  const stageOf = async (code: string) =>
    moves.find((m) => m.code === code)?.to;
  const quarantine = await stageOf('QUARANTINE');
  const insemination = await stageOf('INSEMINATION');
  const farrowingStage = await stageOf('FARROWING');
  const [lot] = await db()
    .select()
    .from(schema.semenBatch)
    .where(eq(schema.semenBatch.lot_no, SEMEN_LOT))
    .limit(1);
  const [taken] = await db()
    .select({ id: A.animal_id })
    .from(A)
    .where(sql`${A.animal_code} = ${CODE} OR ${A.rfid_tag} = ${CODE}`)
    .limit(1);

  console.log(
    `${APPLY ? 'APPLYING' : VERIFY ? 'VERIFY (built, then rolled back)' : 'READ-ONLY (nothing written)'}: ${CODE} on ${ITEM}, a copy of ${MODEL}'s life.`,
  );
  const missing = [
    !modelBatch && `${MODEL}'s batch`,
    !modelReceipt && `${MODEL}'s receipt`,
    !modelMating && `${MODEL}'s mating`,
    !modelFarrow && `${MODEL}'s farrowing`,
    !item && `item ${ITEM}`,
    !quarantine && 'stage QUARANTINE',
    !insemination && 'stage INSEMINATION',
    !farrowingStage && 'stage FARROWING',
    !lot && `semen lot ${SEMEN_LOT}`,
  ].filter(Boolean);
  if (missing.length) throw new Error(`Missing: ${missing.join(', ')}.`);
  if (taken) throw new Error(`${CODE} already exists: choose another --code.`);
  const dosesLeft =
    Number(lot.doses_collected) -
    Number(lot.doses_used_internal ?? 0) -
    Number(lot.doses_sold ?? 0) -
    Number(lot.doses_destroyed ?? 0);
  console.log(
    `  copies: breed ${model.breed_id}, shed ${modelBatch.shed_id}, farm ${modelBatch.farm_id}, receipt warehouse ${modelReceipt.warehouse_id}, ${model.no_of_teats} teats`,
  );
  console.log(
    `  mating ${MATING} by AI from ${SEMEN_LOT} (${dosesLeft} doses left), farrowing ${FARROWING} with ${modelFarrow.piglets_born_live} born alive, litter stage ${modelLitter?.stage_id}`,
  );
  console.log(
    `  ${ITEM}: ${item.bio_costing_method}, ${item.bio_useful_life_months} months from week ${item.bio_start_age_weeks}, residual ${item.bio_residual_rule}`,
  );
  if (dosesLeft < 1) throw new Error(`${SEMEN_LOT} has no dose left.`);
  if (!APPLY && !VERIFY) {
    readOnly = true;
    throw ROLLBACK;
  }

  // ---- 1. bought on a goods receipt -----------------------------------------------------------------------------------------------------------------
  console.log('\n1. Receipt and registration');
  const created: any = await receipts.create(
    {
      company_id: model.company_id,
      warehouse_id: modelReceipt.warehouse_id,
      posting_date: ENTRY,
      external_reference_no: `TEST-${CODE}`,
      remarks: `Test sow ${CODE}: ${MODEL}'s life on ${ITEM}`,
      lines: [{ item_id: item.item_id, quantity: 1, uom: 'HEAD', rate: PRICE }],
    } as any,
    tenantId,
  );
  await receipts.post(created.receipt_id, tenantId);
  const [receipt] = await db()
    .select()
    .from(schema.goodsReceipt)
    .where(eq(schema.goodsReceipt.receipt_id, created.receipt_id))
    .limit(1);
  console.log(
    `  ${receipt.receipt_no} posted ${ENTRY}: 1 head ${ITEM} at ${PRICE}`,
  );

  const animal: any = await animals.create(
    {
      company_id: model.company_id,
      animal_code: CODE,
      rfid_tag: CODE,
      animal_type: 'SOW',
      breed_id: model.breed_id,
      gender: 'F',
      entry_type: 'PURCHASED_IMPORTED',
      entry_date: ENTRY,
      dob: ENTRY,
      source_receipt_id: receipt.receipt_id,
      item_id: item.item_id,
      current_location_id: model.current_location_id ?? undefined,
      current_stage_id: quarantine,
      no_of_teats: model.no_of_teats ?? undefined,
      notes: `Test sow: ${MODEL}'s life on ${ITEM}`,
    } as any,
    tenantId,
    actor,
  );
  const id: string = animal.animal_id;
  console.log(
    `  registered ${animal.animal_code}: SOW, F, born ${ENTRY}, Quarantine`,
  );

  // ---- 2. her own animal-wise batch ------------------------------------------------------------------------------------------------------------------
  const batch: any = await batches.create(
    {
      company_id: model.company_id,
      lob_id: modelBatch.lob_id,
      tracking_mode: 'ANIMAL_WISE',
      costing_method: 'BIO_ASSET',
      breed_id: modelBatch.breed_id,
      shed_id: modelBatch.shed_id,
      start_date: ENTRY,
      uom: 'HEAD',
      remarks: `Test sow ${CODE}`,
      animal_ids: [id],
    } as any,
    tenantId,
  );
  await db()
    .update(schema.batchHeader)
    .set({
      farm_id: modelBatch.farm_id,
      operational_area_id: modelBatch.operational_area_id,
    })
    .where(eq(schema.batchHeader.batch_id, batch.batch_id));
  await batches.activate(batch.batch_id, tenantId);
  await starts.assignAnimals(
    { animal_ids: [id] } as any,
    tenantId,
    model.company_id,
  );
  const [placed] = await db()
    .select({ start: A.costing_start_date })
    .from(A)
    .where(eq(A.animal_id, id))
    .limit(1);
  console.log(
    `  batch ${batch.batch_no} (animal-wise, bio asset) from ${ENTRY}; costing start ${day(placed.start)}`,
  );

  // ---- 3. her days, in order -------------------------------------------------------------------------------------------------------------------------
  console.log(
    '\n2. Feed day by day, stage moves, mating, monthly runs, farrowing',
  );
  const postDays = async (from: string, to: string, stageId: string) => {
    let n = 0;
    const [header] = await db()
      .select()
      .from(schema.schedulerHeader)
      .where(
        and(
          eq(schema.schedulerHeader.batch_id, batch.batch_id),
          eq(schema.schedulerHeader.stage_id, stageId),
        ),
      )
      .limit(1);
    if (!header)
      throw new Error(
        `${batch.batch_no} has no scheduler for stage ${stageId}.`,
      );
    // T02's scheduler for this stage was edited on the screen (the feed's 2.5 kg a head, the medication lines switched off): the same edits here,
    // line by line by activity, so both animals are asked for the same entries.
    const SL = schema.schedulerLine;
    const SH = schema.schedulerHeader;
    const modelLines = await db()
      .select({
        name: SL.activity_name,
        qty: SL.standard_qty,
        active: SL.is_active,
        basis: SL.qty_basis,
        occurrence: SL.occurrence,
        start: SL.start_day,
        end: SL.end_day,
        dow: SL.day_of_week,
        mandatory: SL.is_mandatory,
        type: SL.line_type,
        item: SL.item_id,
      })
      .from(SL)
      .innerJoin(SH, eq(SH.scheduler_id, SL.scheduler_id))
      .where(
        and(eq(SH.batch_id, modelBatch.batch_id), eq(SH.stage_id, stageId)),
      );
    const mine = await db()
      .select()
      .from(SL)
      .where(eq(SL.scheduler_id, header.scheduler_id));
    for (const l of mine) {
      // Same activity by name; else (T02's "Morning Feed" is today's "Insemination Feed") the same kind of line for the same item.
      const m =
        modelLines.find((x) => x.name === l.activity_name) ??
        modelLines.find(
          (x) =>
            x.active &&
            x.type === l.line_type &&
            x.item &&
            x.item === l.item_id &&
            !mine.some((y) => y.activity_name === x.name),
        );
      const set: Record<string, unknown> = m
        ? {
            is_active: !!m.active,
            standard_qty: m.qty,
            qty_basis: m.basis,
            occurrence: m.occurrence,
            start_day: m.start,
            end_day: m.end,
            day_of_week: m.dow,
            is_mandatory: m.mandatory,
          }
        : { is_active: false };
      const before = {
        is_active: !!l.is_active,
        standard_qty: l.standard_qty,
        qty_basis: l.qty_basis,
        occurrence: l.occurrence,
        start_day: l.start_day,
        end_day: l.end_day,
        day_of_week: l.day_of_week,
        is_mandatory: l.is_mandatory,
      };
      const changes = Object.keys(set).filter(
        (k) => String((before as any)[k] ?? '') !== String(set[k] ?? ''),
      );
      if (changes.length) {
        await db()
          .update(SL)
          .set(set as any)
          .where(eq(SL.line_id, l.line_id));
        console.log(
          `    ${l.activity_name}: ${changes.map((k) => `${k} ${(before as any)[k] ?? 'none'} -> ${set[k] ?? 'none'}`).join(', ')}`,
        );
      }
    }
    console.log(
      `  scheduler ${header.scheduler_no}: lines set as ${MODEL}'s (${modelLines.filter((x) => x.active).length} active)`,
    );
    for (let d = from; d <= to; d = addDays(d, 1)) {
      // The day's due lines as the Daily Data screen lists them (BatchService's own rule), each entered as T02's are: a feed line at its standard
      // quantity (2.5 kg), a KPI or check at 0. Then the day is posted, as the screen's POST Day does.
      const due: Array<{ line: typeof schema.schedulerLine.$inferSelect }> =
        await (batches as any).loadScheduleLinesForHeader(header, d);
      for (const { line } of due) {
        if (
          line.line_type !== 'CONSUMPTION' &&
          line.line_type !== 'DESCRIPTIVE'
        )
          continue;
        await daily.postEntry(
          batch.batch_id,
          {
            line_id: line.line_id,
            animal_id: id,
            entry_date: d,
            entered_value:
              line.line_type === 'CONSUMPTION' ? Number(line.standard_qty) : 0,
          } as any,
          tenantId,
          actor as any,
        );
      }
      // Every animal of the stage is entered, so this locks the day (BatchService's lockOnly path), as the screen's POST Day does then.
      await batches.postStageDay(
        batch.batch_id,
        stageId,
        d,
        tenantId,
        actor as any,
      );
      n++;
      // The month before is run once a day of the next one is posted (when T02's scheduler made hers); the last month is run at its end.
      const prev = addDays(d, -1).slice(0, 7);
      if (d.endsWith('-01') && RUN_MONTHS.includes(prev)) await runMonth(prev);
      if (
        d === to &&
        d === monthEnd(d.slice(0, 7)) &&
        RUN_MONTHS.includes(d.slice(0, 7))
      )
        await runMonth(d.slice(0, 7));
    }
    console.log(`  posted ${n} days ${from} to ${to}`);
  };
  // The month's run: the costing scheduler makes it by itself once the month's last day is posted (T02's runs say SCHEDULED). It is taken as made;
  // one left CALCULATED is posted; with none made, it is calculated and posted here.
  const runMonth = async (m: string) => {
    const R = schema.bioCostingRun;
    const made = async () =>
      (
        await db()
          .select()
          .from(R)
          .where(
            and(
              eq(R.batch_id, batch.batch_id),
              eq(R.period_key, m),
              sql`${R.status} <> 'REVERSED'`,
            ),
          )
          .limit(1)
      )[0];
    let run: any = await made();
    if (!run) {
      const result: any = await runs.calculateBatch(
        { batch_id: batch.batch_id, period_key: m } as any,
        tenantId,
        model.company_id,
        actor.userId,
      );
      for (const f of result.failed ?? [])
        console.log(`  run ${m} ${f.item_code}: NOT MADE - ${f.error}`);
      run = await made();
    }
    if (!run) return;
    if (run.status === 'CALCULATED') {
      await runs.post(run.run_id, tenantId, actor.userId);
      run = await made();
    }
    console.log(
      `  run ${m} ${run.run_no} (${run.trigger}): ${run.status}, ${run.charged_count} charged, total ${run.total_charge}`,
    );
  };
  await postDays(ENTRY, addDays(MATING, -1), quarantine!);
  await animals.transitionStage(
    id,
    { to_stage_id: insemination, transition_date: MATING } as any,
    tenantId,
    actor,
  );
  const mating: any = await breeding.recordMating(
    {
      company_id: model.company_id,
      sow_animal_id: id,
      batch_id: batch.batch_id,
      mating_type: MatingType.AI,
      boar_animal_id: lot.boar_animal_id,
      semen_lot_id: lot.semen_batch_id,
      semen_dose_qty: 1,
      mating_date: MATING,
    } as any,
    tenantId,
    actor,
  );
  if (mating.conception_result !== ConceptionResult.CONFIRMED) {
    await breeding.recordPregnancyCheck(
      mating.breeding_id,
      {
        preg_check_date: MATING,
        preg_check_method: PregCheckMethod.ULTRASOUND,
        conception_result: ConceptionResult.CONFIRMED,
      },
      tenantId,
      actor,
    );
  }
  console.log(
    `  ${MATING}: Insemination; AI from ${SEMEN_LOT}, pregnancy confirmed`,
  );
  await postDays(MATING, LAST_FEED, insemination!);
  await animals.transitionStage(
    id,
    { to_stage_id: farrowingStage, transition_date: FARROWING } as any,
    tenantId,
    actor,
  );
  const farrow: any = await breeding.recordFarrowing(
    {
      company_id: model.company_id,
      sow_animal_id: id,
      breeding_id: mating.breeding_id,
      batch_id: batch.batch_id,
      farrowing_date: FARROWING,
      piglets_born_live: modelFarrow.piglets_born_live,
      piglets_stillborn: modelFarrow.piglets_stillborn ?? 0,
      avg_birth_weight_kg: Number(modelFarrow.avg_birth_weight_kg),
      piglet_stage_id: modelLitter?.stage_id ?? undefined,
      piglet_item_id: modelPigletItem,
    } as any,
    tenantId,
    actor,
  );
  console.log(
    `  ${FARROWING}: Farrowing; ${modelFarrow.piglets_born_live} born alive, cost per piglet ${farrow.cost_per_piglet}, litter ${farrow.piglet_lot_no ?? ''}`,
  );

  // ---- 4. read back -----------------------------------------------------------------------------------------------------------------------------------
  if (args.includes('--diag')) {
    const rows = await db().execute(
      sql`SELECT DATE_FORMAT(il.posting_date,'%Y-%m') m, il.gl_mapping_type t, COUNT(*) n, ROUND(SUM(il.amount),2) amt FROM inventory_ledger il WHERE il.document_no = ${batch.batch_no} GROUP BY 1,2 ORDER BY 1,2`,
    );
    console.log(
      '  DIAG inventory ledger by month',
      JSON.stringify((rows as any)[0]),
    );
    const bl = await db().execute(
      sql`SELECT DATE_FORMAT(posting_date,'%Y-%m') m, transaction_type t, document_type d, animal_id IS NULL herd, COUNT(*) n, ROUND(SUM(cost_amount),2) amt FROM bio_asset_ledger WHERE batch_id = ${batch.batch_id} GROUP BY 1,2,3,4 ORDER BY 1`,
    );
    console.log('  DIAG bio ledger by month', JSON.stringify((bl as any)[0]));
    const bt = await db().execute(
      sql`SELECT DATE_FORMAT(transaction_date,'%Y-%m') m, animal_id IS NULL herd, COUNT(*) n FROM batch_transaction WHERE batch_id = ${batch.batch_id} GROUP BY 1,2 ORDER BY 1`,
    );
    console.log('  DIAG batch tx by month', JSON.stringify((bt as any)[0]));
  }
  console.log('\nChecks');
  const [me] = await db().select().from(A).where(eq(A.animal_id, id)).limit(1);
  const L = schema.bioAssetLedger;
  const sum = async (where: any) =>
    r4(
      Number(
        (
          await db()
            .select({ v: sql<string>`COALESCE(SUM(${L.cost_amount}),0)` })
            .from(L)
            .where(and(eq(L.animal_id, id), where))
        )[0].v,
      ),
    );
  const T = schema.batchTransaction;
  const feed = await db()
    .select({ d: T.transaction_date, a: T.amount })
    .from(T)
    .where(and(eq(T.animal_id, id), eq(T.transaction_type, 'CONSUMPTION')));
  const capitalised = feed.filter((f) => day(f.d) < '2026-08-20');
  check('item GGP-IMP-F', item.item_code, ITEM);
  check(
    'costing start 20 Aug 2026 (birth + 33 weeks)',
    day(me.costing_start_date),
    '2026-08-20',
  );
  check('310 feed days, 2.5 kg each', feed.length, 310);
  near(
    'acquisition 3,000.00 on her ledger',
    await sum(eq(L.document_type, 'ANIMAL_REGISTRATION')),
    PRICE,
  );
  near(
    'feed 1 Jan-19 Aug capitalised: 231 days = 288.75',
    await sum(
      and(eq(L.document_type, 'BATCH'), eq(L.transaction_type, 'CONSUMPTION')),
    ),
    288.75,
  );
  check('231 of the feed days before her start', capitalised.length, 231);
  const lines = await db()
    .select({
      period: schema.bioCostingRun.period_key,
      charge: schema.bioCostingRunLine.charge,
      status: schema.bioCostingRun.status,
    })
    .from(schema.bioCostingRunLine)
    .innerJoin(
      schema.bioCostingRun,
      eq(schema.bioCostingRun.run_id, schema.bioCostingRunLine.run_id),
    )
    .where(eq(schema.bioCostingRunLine.animal_id, id));
  const charge = (p: string) =>
    r4(
      Number(
        lines.find((l) => l.period === p && l.status === 'POSTED')?.charge ??
          NaN,
      ),
    );
  near('August amortisation 40.6997 (20-31 Aug)', charge('2026-08'), 40.6997);
  near('September amortisation 105.1408', charge('2026-09'), 105.1408);
  near('October amortisation 105.1408', charge('2026-10'), 105.1408);
  const charges = 40.6997 + 105.1408 + 105.1408;
  const lotValue = async () =>
    r4(
      Number(
        (
          await db()
            .select({ v: sql<string>`COALESCE(SUM(${L.cost_amount}),0)` })
            .from(L)
            .where(
              and(
                eq(L.batch_id, farrow.piglet_batch_id),
                sql`${L.document_type} LIKE 'LITTER%'`,
              ),
            )
        )[0].v,
      ),
    );
  check(
    'nothing moves at the farrowing: no cost per piglet yet',
    farrow.cost_per_piglet ?? null,
    null,
  );
  near(
    'book value at the farrowing 3,037.7687 (3,000 + 288.75 - the three charges as posted)',
    Number(me.book_value),
    3000 + 288.75 - charges,
  );
  near(
    'the litter lot holds none of her cost before the weaning',
    await lotValue(),
    0,
  );
  near('book value = her ledger', Number(me.book_value), await sum(sql`1=1`));
  if (WEAN) {
    console.log(
      `\n3. Weaning ${WEANING}: ${WEANED} of ${modelFarrow.piglets_born_live} weaned`,
    );
    const weaned: any = await breeding.recordWeaning(
      farrow.farrow_id,
      {
        weaning_date: WEANING,
        piglets_weaned: WEANED,
        avg_weaning_weight_kg: 7,
        move_to_stage_code: 'WEANER',
      } as any,
      tenantId,
      actor,
    );
    console.log(`  ${weaned.message ?? ''}`.slice(0, 600));
    const [f] = await db()
      .select()
      .from(schema.farrowingRecord)
      .where(eq(schema.farrowingRecord.farrow_id, farrow.farrow_id))
      .limit(1);
    const [after] = await db()
      .select()
      .from(A)
      .where(eq(A.animal_id, id))
      .limit(1);
    const byDoc = async (doc: string) =>
      r4(
        Number(
          (
            await db()
              .select({ v: sql<string>`COALESCE(SUM(${L.cost_amount}),0)` })
              .from(L)
              .where(
                and(
                  eq(L.batch_id, farrow.piglet_batch_id),
                  eq(L.document_type, doc),
                  sql`${L.cost_amount} > 0`,
                ),
              )
          )[0].v,
        ),
      );
    const dated = await db()
      .select({ d: L.posting_date })
      .from(L)
      .where(
        and(
          eq(L.batch_id, farrow.piglet_batch_id),
          sql`${L.document_type} LIKE 'LITTER%'`,
        ),
      );
    near(
      'at the weaning the litter took her capitalised pregnancy cost (10 Jul-19 Aug) 51.25',
      await byDoc('LITTER_BIRTH_COST'),
      51.25,
    );
    near(
      'and her expensed pregnancy feed (20 Aug-6 Nov) 98.75',
      await byDoc('LITTER_BIRTH_EXP_FEED'),
      98.75,
    );
    check(
      'every move dated the weaning',
      [...new Set(dated.map((x) => day(x.d)))],
      [WEANING],
    );
    near(
      `cost per piglet 150.00 / ${WEANED} weaned = 16.6667`,
      Number(f.cost_per_piglet),
      150 / WEANED,
    );
    near(
      'her book value after 2,986.5187 (51.25 out of her asset)',
      Number(after.book_value),
      3000 + 288.75 - charges - 51.25,
    );
    near(
      'her book value = her ledger',
      Number(after.book_value),
      await sum(sql`1=1`),
    );
    const lostWrite = await db()
      .select({ v: sql<string>`COALESCE(SUM(${L.cost_amount}),0)` })
      .from(L)
      .where(
        and(
          eq(L.batch_id, farrow.piglet_batch_id),
          sql`${L.document_type} NOT LIKE 'LITTER%'`,
          sql`${L.posting_date} = ${WEANING}`,
          sql`${L.cost_amount} < 0`,
          sql`${L.quantity} < 0`,
          sql`${L.quantity} > -2`,
        ),
      );
    near(
      'the piglet lost before the weaning was written off at nil',
      Number(lostWrite[0].v),
      0,
    );
  }
  const JL = schema.journalLine;
  const J = schema.journalHeader;
  const unbalanced = await db()
    .select({ n: sql<string>`COUNT(*)` })
    .from(J)
    .where(
      and(
        sql`${J.created_at} >= NOW() - INTERVAL 1 DAY`,
        sql`ABS(${J.total_debit} - ${J.total_credit}) > 0.0001`,
      ),
    );
  check('every journal written today balances', Number(unbalanced[0].n), 0);
  void JL;
  console.log(
    `\n  ${CODE}: book value ${Number(me.book_value).toFixed(4)}, batch ${batch.batch_no}, receipt ${receipt.receipt_no}, litter ${farrow.piglet_lot_no ?? ''}`,
  );
  if (!APPLY || failures) throw ROLLBACK;
}

async function main() {
  const app = await bootApp();
  let ctx: DemoContext | undefined;
  let rolledBack = false;
  try {
    ctx = await buildDemoContext(app, () => undefined, 'light');
    await inTenant(ctx, async () => {
      const cls = ctx!.app.get(ClsService);
      try {
        await withTenantTransaction(cls, () => scenario(ctx!));
      } catch (err) {
        if (err !== ROLLBACK) throw err;
        rolledBack = true;
      }
    });
  } finally {
    await Promise.race([
      app.close(),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  }
  return rolledBack;
}

main().then(
  (rolledBack) => {
    if (failures) console.log(`\n${failures} CHECK(S) FAILED: nothing kept`);
    else if (readOnly) console.log('\nREAD-ONLY: nothing written');
    else
      console.log(
        rolledBack
          ? '\nALL CHECKS PASSED (rolled back; run with --apply to keep it)'
          : '\nALL CHECKS PASSED: committed',
      );
    process.exit(failures ? 1 : 0);
  },
  (err) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : err);
    process.exit(1);
  },
);
