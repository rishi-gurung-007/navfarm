/**
 * Corrects one litter that was born, weaned and had gilts taken from it while the company had no BIO_LITTER_BIRTH mapping and no gilt item set.
 *
 *   pnpm nx run api:db-fix-litter-gilt-cost -- --lot LIT-000001 --gilt-item GP-LOC-F                 # rehearse: change, read back, ROLL BACK
 *   pnpm nx run api:db-fix-litter-gilt-cost -- --lot LIT-000001 --gilt-item GP-LOC-F --class-rule    # also add the dam line x sire line rule
 *   ... --apply                                                                                       # commit
 *
 * What went wrong (2 Dec 2026, nf_devco, LIT-000001 of PIG-2025-0002):
 *   - With no BIO_LITTER_BIRTH mapping the farrowing moved the sow's capitalised cost ($22.50) to the lot in the bio-asset ledger with no journal, and the
 *     sow's expensed feed from mating to weaning (Finance, 13 Nov: it goes to the litter) was not handed over at all: that move is opt-in on the mapping.
 *   - The gilt selection named no gilt item and no class rule covers the parents, so the gilts were registered as the piglet item, which has no costing
 *     terms: no costing start date, never amortised or revalued. They also left the lot at the cost it had then.
 *
 * What this does, through the application's own services, in one transaction:
 *   1. Adds the BIO_LITTER_BIRTH (Dr Weaners Inventory / Cr the sow's asset) and BIO_GILT_ACQUISITION (Dr the gilt's asset / Cr Weaners Inventory) mappings,
 *      as the demo's full flow switches them on (chapter 15), where the company has none.
 *   2. Posts the birth journal for the capitalised cost already moved, as LitterCostService.allocateAtBirth posts it.
 *   3. Runs LitterCostService.allocateAtBirth and .allocate (the farrowing's and the weaning's calls), which now hand over the expensed feed and overhead.
 *   4. Gives each gilt the lot's corrected cost per head: the difference moves lot -> gilt in the bio-asset ledger (value only, no head).
 *   5. Moves the gilts to the named item (their registration rows too), dates their costing start from it, and posts each one's BIO_GILT_ACQUISITION
 *      journal for her whole cost, as AnimalService posts a born-on-farm registration.
 *   6. With --class-rule, adds the gilt class rule for the dam's and sire's lines, so the next selection picks the item by itself.
 * Every step checks what is already there first, so running it twice changes nothing more. The sow's own ledger and book value are not touched.
 */
import { and, eq, inArray, isNull, like, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { ClsService } from 'nestjs-cls';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import { withTenantTransaction } from '../common/tenant-transaction';
import * as schema from '../core/database/schema';
import { LitterCostService } from '../modules/piggery/litter-cost/litter-cost.service';
import { GlPostingService } from '../modules/finance/journal/gl-posting.service';
import { AnimalBookValueService } from '../modules/inventory/bio-asset-ledger/animal-book-value.service';
import { BioCostingStartService } from '../modules/finance/bio-costing/bio-costing-start.service';
import { GiltClassRuleService } from '../modules/master-data/breeding-line/gilt-class-rule.service';
import { bioCodes } from '../modules/inventory/bio-asset-ledger/bio-asset-ledger.types';
import { bootApp, buildDemoContext, inTenant } from './demo/harness';
import type { DemoContext } from './demo/chapter';

const args = process.argv.slice(2);
const opt = (name: string) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const APPLY = args.includes('--apply');
const CLASS_RULE = args.includes('--class-rule');
const LOT_NO = opt('--lot');
const GILT_ITEM = opt('--gilt-item');
const known = new Set(['--apply', '--class-rule', '--lot', '--gilt-item']);
const unknown = args.filter((a) => a.startsWith('--') && !known.has(a));
if (unknown.length || !LOT_NO || !GILT_ITEM) {
  console.error(
    unknown.length
      ? `Unknown option(s): ${unknown.join(' ')}`
      : 'Usage: --lot <piglet lot batch no> --gilt-item <item code> [--class-rule] [--apply]',
  );
  process.exit(2);
}

const ROLLBACK = Symbol('fix-litter-gilt-cost:rollback');
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const day = (d: unknown) => String(d).slice(0, 10);
const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

let failures = 0;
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
  const litterCost = ctx.app.get(LitterCostService);
  const gl = ctx.app.get(GlPostingService);
  const bookValue = ctx.app.get(AnimalBookValueService);
  const costingStart = ctx.app.get(BioCostingStartService);
  const classRules = ctx.app.get(GiltClassRuleService);
  const tenantId = ctx.tenantId;
  const userPayload = { userId: ctx.actor.userId };
  const L = schema.bioAssetLedger;
  const A = schema.animalRegister;

  // ---- what we are correcting -------------------------------------------------------------------------------------------------------------------------
  const [lot] = await db()
    .select()
    .from(schema.batchHeader)
    .where(
      and(
        eq(schema.batchHeader.tenant_id, tenantId),
        eq(schema.batchHeader.batch_no, LOT_NO!),
      ),
    )
    .limit(1);
  if (!lot) throw new Error(`No batch ${LOT_NO}.`);
  const [farrow] = await db()
    .select()
    .from(schema.farrowingRecord)
    .where(eq(schema.farrowingRecord.piglet_batch_id, lot.batch_id))
    .limit(1);
  if (!farrow) throw new Error(`${LOT_NO} is not a litter's piglet lot.`);
  if (!farrow.weaning_date)
    throw new Error(
      `${LOT_NO} is not weaned yet: its lactation cost is still moving; nothing to correct.`,
    );
  const [sow] = await db()
    .select()
    .from(A)
    .where(eq(A.animal_id, farrow.sow_animal_id))
    .limit(1);
  const [item] = await db()
    .select()
    .from(schema.itemMaster)
    .where(
      and(
        eq(schema.itemMaster.tenant_id, tenantId),
        eq(schema.itemMaster.item_code, GILT_ITEM!),
      ),
    )
    .limit(1);
  if (!item) throw new Error(`No item ${GILT_ITEM}.`);
  if (!item.bio_costing_method)
    throw new Error(
      `${GILT_ITEM} has no costing terms; moving the gilts to it would leave them uncosted.`,
    );
  const [mating] = farrow.breeding_id
    ? await db()
        .select()
        .from(schema.breedingRecord)
        .where(eq(schema.breedingRecord.breeding_id, farrow.breeding_id))
        .limit(1)
    : [];
  const [boar] = mating?.boar_animal_id
    ? await db()
        .select()
        .from(A)
        .where(eq(A.animal_id, mating.boar_animal_id))
        .limit(1)
    : [];
  const gilts = await db()
    .select()
    .from(A)
    .where(
      and(
        eq(A.source_batch_id, lot.batch_id),
        eq(A.entry_type, 'BORN_ON_FARM'),
      ),
    );
  const farrowingDate = day(farrow.farrowing_date);
  const weanDate = day(farrow.weaning_date);
  const liveBorn = Number(farrow.piglets_born_live) || 0;
  const weaned = Number(farrow.piglets_weaned) || 0;
  console.log(
    `${APPLY ? 'APPLYING' : 'REHEARSAL (rolled back)'}: ${LOT_NO} (${farrow.piglet_lot_no}) of ${sow.animal_code}; mating ${mating ? day(mating.mating_date) : '?'}, farrowing ${farrowingDate}, weaning ${weanDate}; ${liveBorn} born alive, ${weaned} weaned; gilts ${gilts.map((g) => g.animal_code).join(', ') || 'none'} -> ${item.item_code}.`,
  );

  // A gilt that has been fed, run or exited on her current item cannot just change item.
  for (const g of gilts) {
    const rows = await db()
      .select({ doc: L.document_type })
      .from(L)
      .where(eq(L.animal_id, g.animal_id));
    const other = rows.filter((r) => r.doc !== 'ANIMAL_REGISTRATION');
    const runs = await db()
      .select({ id: schema.bioCostingRunLine.line_id })
      .from(schema.bioCostingRunLine)
      .where(eq(schema.bioCostingRunLine.animal_id, g.animal_id))
      .limit(1);
    const txs = await db()
      .select({ id: schema.batchTransaction.transaction_id })
      .from(schema.batchTransaction)
      .where(eq(schema.batchTransaction.animal_id, g.animal_id))
      .limit(1);
    if (other.length || runs.length || txs.length || !g.is_active)
      throw new Error(
        `${g.animal_code} already has bookings beyond her registration (or has left): correct her by hand.`,
      );
  }

  const lotValue = async () =>
    Number(
      (
        await db()
          .select({ v: schema.batchBioAssetState.nca_book_value })
          .from(schema.batchBioAssetState)
          .where(eq(schema.batchBioAssetState.batch_id, lot.batch_id))
      )[0].v,
    );
  const lotLedger = async () =>
    r4(
      Number(
        (
          await db()
            .select({ v: sql<string>`COALESCE(SUM(${L.cost_amount}),0)` })
            .from(L)
            .where(eq(L.batch_id, lot.batch_id))
        )[0].v,
      ),
    );
  const sowRows = async () =>
    Number(
      (
        await db()
          .select({ n: sql<string>`COUNT(*)` })
          .from(L)
          .where(eq(L.animal_id, sow.animal_id))
      )[0].n,
    );
  const sowBook = async () =>
    Number(
      (
        await db()
          .select({ v: A.book_value })
          .from(A)
          .where(eq(A.animal_id, sow.animal_id))
      )[0].v,
    );
  const before = {
    sowRows: await sowRows(),
    sowBook: await sowBook(),
    lotValue: await lotValue(),
    lotLedger: await lotLedger(),
  };
  console.log(
    `  before: lot ${before.lotValue.toFixed(2)} (ledger ${before.lotLedger.toFixed(2)}), sow book value ${before.sowBook.toFixed(4)}, gilts ${gilts.map((g) => Number(g.acquisition_cost).toFixed(2)).join(' / ')}`,
  );

  // ---- 1. the two mappings ---------------------------------------------------------------------------------------------------------------------------
  console.log('\n1. GL mappings');
  const G = schema.glAccountMaster;
  const [weaners] = await db()
    .select()
    .from(G)
    .where(and(eq(G.account_code, '170400'), isNull(G.deleted_at)))
    .limit(1);
  const [premature] = await db()
    .select()
    .from(G)
    .where(and(eq(G.account_code, '152100'), isNull(G.deleted_at)))
    .limit(1);
  if (!weaners || !premature)
    throw new Error(
      'The chart has no 170400 Weaners Inventory or 152100 Biological Assets - Pre-mature.',
    );
  const M = schema.glMappingMaster;
  const codes = await db()
    .select({ c: M.mapping_code })
    .from(M)
    .where(like(M.mapping_code, 'GLMAP-%'));
  let next = Math.max(
    0,
    ...codes.map((c) => Number(String(c.c).slice(6)) || 0),
  );
  for (const m of [
    {
      type: 'BIO_LITTER_BIRTH',
      debit: weaners.gl_account_id,
      credit: premature.gl_account_id,
      said: "Dr 170400 Weaners Inventory / Cr 152100 (the sow's own asset account at posting)",
    },
    {
      type: 'BIO_GILT_ACQUISITION',
      debit: premature.gl_account_id,
      credit: weaners.gl_account_id,
      said: "Dr 152100 (the gilt's item asset account at posting) / Cr 170400 Weaners Inventory",
    },
  ]) {
    if (
      await gl.hasMapping(tenantId, lot.company_id, m.type, {
        nobId: lot.nob_id,
        lobId: lot.lob_id,
      })
    ) {
      console.log(`  ${m.type}: already set up`);
      continue;
    }
    next += 1;
    // Written as the demo writes them (chapter 15): GlMappingService takes Inventory Ledger types only, and these are bio postings. Scoped as the
    // company's other BIO_ mappings are (company, NOB, LOB).
    await db()
      .insert(M)
      .values({
        mapping_id: randomUUID(),
        tenant_id: tenantId,
        company_id: lot.company_id,
        nob_id: lot.nob_id,
        lob_id: lot.lob_id,
        mapping_code: `GLMAP-${String(next).padStart(3, '0')}`,
        transaction_type: m.type,
        debit_gl_account_id: m.debit,
        credit_gl_account_id: m.credit,
        is_active: true,
        status: 'ACTIVE',
        created_by: userPayload.userId,
      } as any);
    console.log(
      `  ${m.type}: added GLMAP-${String(next).padStart(3, '0')}, ${m.said}`,
    );
  }
  const lotAccount = await gl.mappedAccount(
    tenantId,
    lot.company_id,
    'BIO_LITTER_BIRTH',
    'debit',
    { nobId: lot.nob_id, lobId: lot.lob_id },
  );
  check(
    'the lot now resolves to 170400 Weaners Inventory',
    lotAccount,
    weaners.gl_account_id,
  );

  // ---- 2. the birth journal for what was already moved -----------------------------------------------------------------------------------------------
  console.log('\n2. Birth journal for the capitalised cost already moved');
  const birthCapitalised = r4(
    await litterCost.alreadyAllocated(lot.batch_id, tenantId, 'BIRTH'),
  );
  const lactCapitalised = r4(
    await litterCost.alreadyAllocated(lot.batch_id, tenantId, 'LACTATION'),
  );
  const J = schema.journalHeader;
  const birthJournals = await db()
    .select()
    .from(J)
    .where(
      and(
        eq(J.source_document_no, lot.batch_no),
        like(J.description, `Litter % born to ${sow.animal_code}%`),
        isNull(J.deleted_at),
      ),
    );
  if (lactCapitalised >= 0.005)
    console.log(
      `  NOTE: ${lactCapitalised.toFixed(2)} of capitalised lactation cost was moved ledger-only (LitterCostService does not journal it); left as it is.`,
    );
  if (birthCapitalised >= 0.005 && !birthJournals.length) {
    const sowAccount = await gl.animalAssetAccountId(sow.animal_id);
    const posted: any = await gl.postBatchCostEntry({
      tenantId,
      companyId: lot.company_id,
      transactionType: 'BIO_LITTER_BIRTH',
      amount: birthCapitalised,
      documentNo: lot.batch_no,
      documentLineId: farrow.farrow_id,
      postingDate: farrowingDate,
      description: `Litter ${farrow.piglet_lot_no ?? ''} born to ${sow.animal_code}: cost per piglet ${(birthCapitalised / (liveBorn || 1)).toFixed(4)}`,
      nobId: lot.nob_id ?? undefined,
      lobId: lot.lob_id ?? undefined,
      userId: userPayload.userId,
      creditAccountId: sowAccount,
    });
    console.log(
      `  posted ${posted?.journal_no ?? 'a journal'} for ${birthCapitalised.toFixed(2)} dated ${farrowingDate}`,
    );
  } else {
    console.log(
      `  nothing to post (capitalised at birth ${birthCapitalised.toFixed(2)}, birth journals already there: ${birthJournals.length})`,
    );
  }

  // ---- 3. the sow's expensed feed and overhead, as the farrowing and the weaning hand them over ----------------------------------------------------
  console.log("\n3. Sow's expensed feed and overhead to the litter");
  // Applied on 2 Dec 2026. Since 3 Dec the weaning's move carries both windows (mating to farrowing, farrowing to weaning); there is no move at birth.
  const wean = await litterCost.allocate(
    farrow,
    sow,
    { asOf: weanDate, divisor: weaned || liveBorn },
    tenantId,
    userPayload,
  );
  console.log(
    `  at weaning (mating to ${weanDate}): moved ${wean.moved.toFixed(2)}`,
  );

  // ---- 4. the gilts take the lot's corrected cost per head -------------------------------------------------------------------------------------------
  console.log("\n4. Gilts to the lot's corrected cost per head");
  const [lotState] = await db()
    .select()
    .from(schema.batchBioAssetState)
    .where(eq(schema.batchBioAssetState.batch_id, lot.batch_id))
    .limit(1);
  const head = Number(lot.closing_quantity ?? lot.opening_quantity) || 0;
  const giltsValue = gilts.reduce((n, g) => n + Number(g.acquisition_cost), 0);
  // What the lot's value per head would have been had the gilts been released after the correction (holding.per_head in GiltSelectionService).
  const perHead = r4(
    (Number(lotState.nca_book_value) + giltsValue) / (head + gilts.length),
  );
  console.log(
    `  lot ${Number(lotState.nca_book_value).toFixed(2)} for ${head} head + gilts ${giltsValue.toFixed(2)} for ${gilts.length} = ${perHead.toFixed(4)} a head`,
  );
  const [lotEntry] = await db()
    .select({ item_id: L.bio_asset_item_id })
    .from(L)
    .where(and(eq(L.batch_id, lot.batch_id), eq(L.document_type, 'BATCH')))
    .limit(1);
  const selections = await db()
    .select()
    .from(schema.giltSelectionGilt)
    .where(
      inArray(
        schema.giltSelectionGilt.animal_id,
        gilts.map((g) => g.animal_id).concat(['-']),
      ),
    );
  let movedToGilts = 0;
  for (const g of gilts) {
    const delta = r4(perHead - Number(g.acquisition_cost));
    const sel = selections.find((s) => s.animal_id === g.animal_id);
    const [selection] = sel
      ? await db()
          .select()
          .from(schema.giltSelection)
          .where(eq(schema.giltSelection.selection_id, sel.selection_id))
          .limit(1)
      : [];
    if (Math.abs(delta) < 0.005) {
      console.log(`  ${g.animal_code}: already ${perHead.toFixed(2)}`);
      continue;
    }
    const common = {
      tenant_id: tenantId,
      company_id: lot.company_id,
      lot_no: farrow.piglet_lot_no,
      posting_date: day(g.entry_date),
      quantity: '0',
      cost_amount_each_unit: perHead.toFixed(4),
      costing_method: 'COST_ACCUMULATION',
      nob_id: lot.nob_id,
      lob_id: lot.lob_id,
      created_by: userPayload.userId,
    };
    await db()
      .insert(L)
      .values([
        {
          ...common,
          entry_id: randomUUID(),
          bio_asset_item_id: lotEntry?.item_id ?? g.item_id,
          animal_id: null,
          ...bioCodes.giltSelection(),
          document_no: selection?.selection_no ?? lot.batch_no,
          batch_id: lot.batch_id,
          batch_no: lot.batch_no,
          stage: lotState.stage,
          cost_amount: (-delta).toFixed(4),
        },
        {
          ...common,
          entry_id: randomUUID(),
          bio_asset_item_id: item.item_id,
          animal_id: g.animal_id,
          ...bioCodes.registration(),
          document_no: g.animal_code,
          cost_amount: delta.toFixed(4),
        },
      ] as any);
    await db()
      .update(A)
      .set({
        acquisition_cost: perHead.toFixed(4),
        total_opening_asset_value: perHead.toFixed(4),
      })
      .where(eq(A.animal_id, g.animal_id));
    if (sel)
      await db()
        .update(schema.giltSelectionGilt)
        .set({ acquisition_cost: perHead.toFixed(4) })
        .where(eq(schema.giltSelectionGilt.gilt_id, sel.gilt_id));
    if (selection)
      await db()
        .update(schema.giltSelection)
        .set({
          value_released: (
            Number(selection.value_released ?? 0) + delta
          ).toFixed(4),
        })
        .where(eq(schema.giltSelection.selection_id, selection.selection_id));
    movedToGilts += delta;
    console.log(
      `  ${g.animal_code}: ${Number(g.acquisition_cost).toFixed(2)} -> ${perHead.toFixed(2)} (${delta.toFixed(2)} from the lot)`,
    );
  }
  if (Math.abs(movedToGilts) >= 0.005) {
    await db()
      .update(schema.batchBioAssetState)
      .set({
        nca_book_value: (
          Number(lotState.nca_book_value) - movedToGilts
        ).toFixed(4),
      })
      .where(eq(schema.batchBioAssetState.batch_id, lot.batch_id));
  }
  await db()
    .update(schema.farrowingRecord)
    .set({ cost_per_piglet: perHead.toFixed(4) })
    .where(eq(schema.farrowingRecord.farrow_id, farrow.farrow_id));

  // ---- 5. the gilts' item, costing start and registration journal ------------------------------------------------------------------------------------
  console.log(`\n5. Gilts to ${item.item_code}`);
  for (const g of gilts) {
    if (g.item_id !== item.item_id) {
      await db()
        .update(A)
        .set({ item_id: item.item_id })
        .where(eq(A.animal_id, g.animal_id));
      await db()
        .update(L)
        .set({ bio_asset_item_id: item.item_id })
        .where(eq(L.animal_id, g.animal_id));
    }
    const start = await costingStart.assignAnimal(g.animal_id, tenantId);
    const [acqJournal] = await db()
      .select()
      .from(J)
      .where(
        and(
          eq(J.source_document_type, 'ANIMAL_REGISTRATION'),
          eq(J.source_document_no, g.animal_code),
          isNull(J.deleted_at),
        ),
      )
      .limit(1);
    let journalNo: string = acqJournal?.journal_no ?? '';
    if (!acqJournal) {
      // As AnimalService.postAcquisitionJournal posts a born-on-farm registration: Dr her item's asset / Cr Weaners Inventory, for her whole cost.
      const posted: any = await gl.postBatchCostEntry({
        tenantId,
        companyId: g.company_id,
        transactionType: 'BIO_GILT_ACQUISITION',
        amount: perHead,
        documentNo: g.animal_code,
        postingDate: day(g.entry_date),
        description: `Born on farm — ${g.animal_code}`,
        nobId: g.nob_id || undefined,
        lobId: g.lob_id || undefined,
        sourceDocumentType: 'ANIMAL_REGISTRATION',
        userId: userPayload.userId,
        debitAccountId: await gl.assetAccountForItem(
          tenantId,
          g.company_id,
          item.item_id,
        ),
      });
      journalNo = posted?.journal_no ?? 'posted';
    }
    console.log(
      `  ${g.animal_code}: item ${item.item_code}, costing start ${(start as any).costing_start_date ?? (start as any).reason}, journal ${journalNo}`,
    );
  }
  await bookValue.refreshCache(gilts.map((g) => g.animal_id));

  // ---- 6. the class rule ------------------------------------------------------------------------------------------------------------------------------
  if (CLASS_RULE) {
    console.log('\n6. Gilt class rule');
    if (!sow.breed_id || !boar?.breed_id)
      throw new Error(
        'The sow or the boar has no breed: no rule can be keyed.',
      );
    const existing = await classRules.resolve(
      sow.breed_id,
      boar.breed_id,
      tenantId,
      lot.company_id,
    );
    if (existing)
      console.log(
        `  a rule already covers this pair (-> ${(existing as any).gilt_item_id === item.item_id ? item.item_code : (existing as any).gilt_item_id})`,
      );
    else {
      await classRules.create(
        {
          company_id: lot.company_id,
          dam_breed_id: sow.breed_id,
          sire_breed_id: boar.breed_id,
          gilt_item_id: item.item_id,
        },
        tenantId,
        userPayload,
      );
      console.log(
        `  added: dam line ${sow.breed_id} x sire line ${boar.breed_id} -> ${item.item_code}`,
      );
    }
  }

  // ---- checks ------------------------------------------------------------------------------------------------------------------------------------------
  console.log('\nChecks');
  const after = {
    sowRows: await sowRows(),
    sowBook: await sowBook(),
    lotValue: await lotValue(),
    lotLedger: await lotLedger(),
  };
  check(
    "the sow's own ledger rows and book value are untouched",
    [after.sowRows, r4(after.sowBook)],
    [before.sowRows, r4(before.sowBook)],
  );
  near(
    "the lot's carried value equals its ledger",
    after.lotValue,
    after.lotLedger,
  );
  near(
    "the lot's value is its head x the cost per head",
    after.lotValue,
    head * perHead,
  );
  const giltsNow = await db()
    .select()
    .from(A)
    .where(inArray(A.animal_id, gilts.map((g) => g.animal_id).concat(['-'])));
  for (const g of giltsNow) {
    const ledger = r4(
      Number(
        (
          await db()
            .select({ v: sql<string>`COALESCE(SUM(${L.cost_amount}),0)` })
            .from(L)
            .where(eq(L.animal_id, g.animal_id))
        )[0].v,
      ),
    );
    check(
      `${g.animal_code}: item, cost, book value and ledger agree`,
      [
        g.item_id,
        r4(Number(g.acquisition_cost)),
        r4(Number(g.book_value)),
        ledger,
      ],
      [item.item_id, perHead, perHead, perHead],
    );
    check(
      `${g.animal_code}: has a costing start date`,
      !!g.costing_start_date,
      true,
    );
  }

  // The GL: every journal on the lot and the gilts balances, and Weaners Inventory holds what the lot holds.
  const docs = [lot.batch_no, ...gilts.map((g) => g.animal_code)];
  const lines = await db()
    .select({
      journal: J.journal_no,
      account: schema.journalLine.gl_account_id,
      dr: schema.journalLine.debit_amount,
      cr: schema.journalLine.credit_amount,
      tdr: J.total_debit,
      tcr: J.total_credit,
    })
    .from(J)
    .innerJoin(
      schema.journalLine,
      eq(schema.journalLine.journal_id, J.journal_id),
    )
    .where(and(inArray(J.source_document_no, docs), isNull(J.deleted_at)));
  const net = (account?: string) =>
    r4(
      lines
        .filter((l) => l.account === account)
        .reduce((n, l) => n + Number(l.dr) - Number(l.cr), 0),
    );
  check(
    'every journal balances',
    lines.every((l) => Math.abs(Number(l.tdr) - Number(l.tcr)) < 0.0001),
    true,
  );
  near(
    '170400 Weaners Inventory holds what the lot holds',
    net(weaners.gl_account_id),
    after.lotValue,
  );
  near(
    `${item.item_code}'s asset account holds what the gilts hold`,
    net(await gl.assetAccountForItem(tenantId, lot.company_id, item.item_id)),
    perHead * gilts.length,
  );
  const sowAccount = await gl.animalAssetAccountId(sow.animal_id);
  near(
    "the sow's asset account gave the litter its capitalised cost at birth",
    -net(sowAccount),
    birthCapitalised,
  );

  console.log('\nAsking again');
  const again2 = await litterCost.allocate(
    farrow,
    sow,
    { asOf: weanDate, divisor: weaned || liveBorn },
    tenantId,
    userPayload,
  );
  near('moves nothing more at weaning', again2.moved, 0);

  console.log(
    `\n  after: lot ${after.lotValue.toFixed(2)} for ${head} head, cost per piglet ${perHead.toFixed(4)}, gilts ${giltsNow.map((g) => `${g.animal_code} ${Number(g.book_value).toFixed(2)}`).join(', ')}`,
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
