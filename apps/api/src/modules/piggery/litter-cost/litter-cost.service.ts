import { BadRequestException, Injectable } from '@nestjs/common';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../../core/database/schema';
import { AnimalBookValueService } from '../../inventory/bio-asset-ledger/animal-book-value.service';
import { GlPostingService } from '../../finance/journal/gl-posting.service';
import {
  BIO_DOCUMENT_TYPES as D,
  bioCodes,
  bioEventCondition,
  bioEventsCondition,
} from '../../inventory/bio-asset-ledger/bio-asset-ledger.types';
import { herdClassAccount } from '../../production/batch/herd-account';

const LACTATION_DOC = 'LITTER_COST';
const BIRTH_DOC = 'LITTER_BIRTH_COST';

/**
 * Arun, 3 Dec 2026 (replacing the move at birth): ALL of a sow's cost for a litter goes to it AT THE WEANING, over the piglets weaned: her cost from the mating to the
 * day before the farrowing (the pregnancy window, document types LITTER_BIRTH_*) and from the farrowing to the weaning (the lactation window, LITTER_COST_*). The
 * litter opens at nil at the farrowing, so a piglet that dies before the weaning is written off at nil and the piglets weaned carry the whole cost. A gilt picked
 * before the weaning takes the sow's cost to that day (both windows), over the head then in the lot; the weaning moves the rest.
 * Finance, 13 Nov 2026: a mature sow's feed and overhead go to her litter.
 * Once she is past her costing start her feed is expensed, so none of it sits in her WIP. It is handed over by a reclass, not by changing her book value: Dr the
 * piglet lot / Cr the expense account it was charged to. Her amortisation is never part of it (BBP-2 S.NO.3, S.NO.6). One document type per window and kind of cost,
 * so each is moved once however often the move is asked for.
 */
const EXPENSED_KINDS = [
  {
    cost: 'FEED' as const,
    txType: 'CONSUMPTION',
    expenseMapping: 'BIO_CONSUMPTION_MATURE',
    birth: D.LITTER_BIRTH_EXP_FEED,
    lactation: D.LITTER_COST_EXP_FEED,
    label: 'feed',
  },
  {
    cost: 'OVERHEAD' as const,
    txType: 'OVERHEAD',
    expenseMapping: 'BIO_OVERHEAD_MATURE',
    birth: D.LITTER_BIRTH_EXP_OH,
    lactation: D.LITTER_COST_EXP_OH,
    label: 'overhead',
  },
];
const ALL_ALLOCATION_DOCS = [
  D.LITTER_BIRTH_COST,
  D.LITTER_COST,
  D.LITTER_BIRTH_EXP_FEED,
  D.LITTER_BIRTH_EXP_OH,
  D.LITTER_COST_EXP_FEED,
  D.LITTER_COST_EXP_OH,
];

/**
 * What a sow has cost her litter, worked out per sow and moved into the litter's piglet lot (BBP: the piglets' cost comes from the sow's accumulated WIP
 * cost, per sow, not from a batch average). The sow's lactation feed, drug and overhead that are still capitalised, from the farrowing to a date, move from
 * her (and her batch's share) into the lot, with the same journal the birth posts where BIO_LITTER_BIRTH is mapped (`journalCapitalisedMove`). It can be
 * done more than once for a litter (before the weaning, when gilts are picked, and at the weaning): each time moves, and journals, only what has not been
 * moved yet.
 */
@Injectable()
export class LitterCostService {
  constructor(
    private readonly cls: ClsService,
    private readonly animalBookValue: AnimalBookValueService,
    private readonly glPosting: GlPostingService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const db = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!db)
      throw new Error('Tenant database connection context not established.');
    return db;
  }

  /**
   * What is still capitalised for a sow over a period: her own feed, drug and overhead rows on the bio-asset ledger (net of any reversal), and her equal
   * share of the batch-level overhead rows. Read from the ledger, not from what was posted: a cost posted at expense never entered her value, so there is
   * nothing of it to hand on.
   */
  async capitalisedLactationCost(
    sow: typeof schema.animalRegister.$inferSelect,
    batchId: string,
    from: string,
    to: string,
    tenantId: string,
  ): Promise<{ own: number; shared: number }> {
    const L = schema.bioAssetLedger;
    const rows = await this.db
      .select({
        animal_id: L.animal_id,
        total: sql<string>`COALESCE(SUM(${L.cost_amount}), 0)`,
      })
      .from(L)
      .where(
        and(
          eq(L.tenant_id, tenantId),
          eq(L.batch_id, batchId),
          bioEventsCondition(L, ['CONSUMPTION', 'OVERHEAD_COST']),
          sql`${L.posting_date} BETWEEN ${from} AND ${to}`,
          sql`(${L.animal_id} = ${sow.animal_id} OR ${L.animal_id} IS NULL)`,
        ),
      )
      .groupBy(L.animal_id);
    const [{ head }] = await this.db
      .select({ head: sql<number>`COUNT(*)` })
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.current_batch_id, batchId),
          eq(schema.animalRegister.is_active, true),
        ),
      );
    const share = Number(head) > 0 ? 1 / Number(head) : 0;
    const own = rows
      .filter((r) => r.animal_id === sow.animal_id)
      .reduce((n, r) => n + Number(r.total), 0);
    const shared =
      rows
        .filter((r) => !r.animal_id)
        .reduce((n, r) => n + Number(r.total), 0) * share;
    const round = (n: number) => Math.max(0, Math.round(n * 1e4) / 1e4);
    return { own: round(own), shared: round(shared) };
  }

  /** What has already been moved into this litter's lot from its sow, of one kind: the cost at birth, or the lactation cost (the positive allocation rows on the lot). */
  async alreadyAllocated(
    lotBatchId: string,
    tenantId: string,
    kind: 'LACTATION' | 'BIRTH' = 'LACTATION',
  ): Promise<number> {
    const L = schema.bioAssetLedger;
    const [row] = await this.db
      .select({ total: sql<string>`COALESCE(SUM(${L.cost_amount}), 0)` })
      .from(L)
      .where(
        and(
          eq(L.tenant_id, tenantId),
          eq(L.batch_id, lotBatchId),
          bioEventCondition(L, 'COST_ALLOCATION'),
          eq(L.document_type, kind === 'BIRTH' ? BIRTH_DOC : LACTATION_DOC),
          sql`${L.cost_amount} > 0`,
        ),
      );
    return Number(row?.total ?? 0) || 0;
  }

  /** Everything moved into a litter's lot from its sow: the capitalised cost and the expensed cost handed over, birth and lactation. */
  async totalAllocated(lotBatchId: string, tenantId: string): Promise<number> {
    const L = schema.bioAssetLedger;
    const [row] = await this.db
      .select({ total: sql<string>`COALESCE(SUM(${L.cost_amount}), 0)` })
      .from(L)
      .where(
        and(
          eq(L.tenant_id, tenantId),
          eq(L.batch_id, lotBatchId),
          bioEventCondition(L, 'COST_ALLOCATION'),
          inArray(L.document_type, ALL_ALLOCATION_DOCS),
          sql`${L.cost_amount} > 0`,
        ),
      );
    return Number(row?.total ?? 0) || 0;
  }

  /**
   * What a sow's expensed feed and overhead in a window still owe her litter: her batch transactions of the kind, dated on or after her costing start (before it
   * they were capitalised and the ordinary move carries them), not reversed, less what is already on the lot for this window. Nothing for a sow with no costing
   * start (all her cost is capitalised) or a lot with no GL mapping to journal the reclass (the value would otherwise move with no journal).
   */
  private async expensedPlan(
    kind: 'LACTATION' | 'BIRTH',
    farrow: typeof schema.farrowingRecord.$inferSelect,
    sow: typeof schema.animalRegister.$inferSelect,
    win: { from: string; to: string },
    tenantId: string,
  ) {
    const empty = {
      lot: null as typeof schema.batchHeader.$inferSelect | null,
      items: [] as Array<{
        kind: (typeof EXPENSED_KINDS)[number];
        total: number;
        already: number;
        toMove: number;
        expenseAccount: string | undefined;
      }>,
      mapped: false,
    };
    const start = sow.costing_start_date
      ? String(sow.costing_start_date).slice(0, 10)
      : null;
    if (!start || !farrow.piglet_batch_id) return empty;
    const from = start > win.from ? start : win.from;
    if (from > win.to) return empty;
    const [lot] = await this.db
      .select()
      .from(schema.batchHeader)
      .where(eq(schema.batchHeader.batch_id, farrow.piglet_batch_id))
      .limit(1);
    if (!lot) return empty;
    const ctx = { nobId: lot.nob_id, lobId: lot.lob_id };
    if (
      !(await this.glPosting.hasMapping(
        tenantId,
        lot.company_id,
        'BIO_LITTER_BIRTH',
        ctx,
      ))
    )
      return { ...empty, lot };
    const T = schema.batchTransaction;
    const L = schema.bioAssetLedger;
    const items: typeof empty.items = [];
    for (const k of EXPENSED_KINDS) {
      const [t] = await this.db
        .select({ total: sql<string>`COALESCE(SUM(ABS(${T.amount})), 0)` })
        .from(T)
        .where(
          and(
            eq(T.animal_id, sow.animal_id),
            eq(T.transaction_type, k.txType),
            isNull(T.reversed_at),
            sql`${T.transaction_date} BETWEEN ${from} AND ${win.to}`,
          ),
        );
      const [a] = await this.db
        .select({ total: sql<string>`COALESCE(SUM(${L.cost_amount}), 0)` })
        .from(L)
        .where(
          and(
            eq(L.tenant_id, tenantId),
            eq(L.batch_id, lot.batch_id),
            eq(L.document_type, kind === 'BIRTH' ? k.birth : k.lactation),
            sql`${L.cost_amount} > 0`,
          ),
        );
      const total = Math.round((Number(t?.total ?? 0) || 0) * 1e4) / 1e4;
      const already = Number(a?.total ?? 0) || 0;
      const expenseAccount = await this.glPosting.mappedAccount(
        tenantId,
        lot.company_id,
        k.expenseMapping,
        'debit',
        ctx,
      );
      const toMove = expenseAccount
        ? Math.max(0, Math.round((total - already) * 1e4) / 1e4)
        : 0;
      items.push({ kind: k, total, already, toMove, expenseAccount });
    }
    return { lot, items, mapped: true };
  }

  /**
   * Hands the sow's expensed feed and overhead for the window to her litter: a positive allocation row on the lot (the lot's value rises) and a journal, Dr the lot's
   * account (the BIO_LITTER_BIRTH debit) / Cr the expense account the cost was charged to. The sow's own book value, ledger and amortisation are untouched.
   */
  private async moveExpensed(
    kind: 'LACTATION' | 'BIRTH',
    farrow: typeof schema.farrowingRecord.$inferSelect,
    sow: typeof schema.animalRegister.$inferSelect,
    win: { from: string; to: string; asOf: string },
    tenantId: string,
    userPayload?: { userId?: string },
  ): Promise<{ moved: number; note: string; journal: string | null }> {
    const plan = await this.expensedPlan(kind, farrow, sow, win, tenantId);
    const lot = plan.lot;
    const todo = plan.items.filter((i) => i.toMove >= 0.005);
    if (!lot || !todo.length) return { moved: 0, note: '', journal: null };
    const [lotState] = await this.db
      .select()
      .from(schema.batchBioAssetState)
      .where(eq(schema.batchBioAssetState.batch_id, lot.batch_id))
      .limit(1);
    const [lotEntry] = await this.db
      .select({ item_id: schema.bioAssetLedger.bio_asset_item_id })
      .from(schema.bioAssetLedger)
      .where(
        and(
          eq(schema.bioAssetLedger.batch_id, lot.batch_id),
          bioEventCondition(schema.bioAssetLedger, 'ACQUISITION'),
        ),
      )
      .limit(1);
    if (!lotState || !lotEntry) return { moved: 0, note: '', journal: null };

    let moved = 0;
    let journal: string | null = null;
    const parts: string[] = [];
    for (const it of todo) {
      const posted: any = await this.glPosting.postBatchCostEntry({
        tenantId,
        companyId: lot.company_id,
        transactionType: 'BIO_LITTER_BIRTH',
        amount: it.toMove,
        documentNo: lot.batch_no,
        documentLineId: farrow.farrow_id,
        postingDate: win.asOf,
        nobId: lot.nob_id ?? undefined,
        lobId: lot.lob_id ?? undefined,
        userId: userPayload?.userId,
        description:
          `${sow.animal_code}'s ${it.kind.label} to her litter ${farrow.piglet_lot_no ?? ''} (${kind === 'BIRTH' ? 'mating to farrowing' : 'farrowing to weaning'})`.trim(),
        // Out of the expense account the cost was charged to when it was posted.
        creditAccountId: it.expenseAccount,
      });
      journal = journal ?? posted?.journal_no ?? posted?.journal_id ?? 'posted';
      await this.db.insert(schema.bioAssetLedger).values({
        entry_id: randomUUID(),
        tenant_id: tenantId,
        company_id: lot.company_id,
        bio_asset_item_id: lotEntry.item_id,
        animal_id: null,
        entry_type: 'TRANSFER',
        transaction_type: 'TRANSFER_RECEIPT',
        document_type: kind === 'BIRTH' ? it.kind.birth : it.kind.lactation,
        document_no: lot.batch_no,
        batch_id: lot.batch_id,
        batch_no: lot.batch_no,
        lot_no: farrow.piglet_lot_no,
        posting_date: win.asOf,
        stage: lotState.stage,
        quantity: '0',
        cost_amount: it.toMove.toFixed(4),
        costing_method: 'COST_ACCUMULATION',
        nob_id: lot.nob_id,
        lob_id: lot.lob_id,
        created_by: userPayload?.userId || null,
      });
      moved += it.toMove;
      parts.push(`${it.toMove.toFixed(2)} ${it.kind.label}`);
    }
    await this.db
      .update(schema.batchBioAssetState)
      .set({
        nca_book_value: String(
          (Number(lotState.nca_book_value) + moved).toFixed(4),
        ),
      })
      .where(eq(schema.batchBioAssetState.batch_id, lot.batch_id));
    return {
      moved: Math.round(moved * 1e4) / 1e4,
      journal,
      note: ` ${sow.animal_code}'s expensed ${parts.join(' and ')} (${kind === 'BIRTH' ? 'mating to farrowing' : 'farrowing to weaning'}) handed to the litter by a reclass from the expense account; her amortisation is not included.`,
    };
  }

  /** How much more the sow could hand to her litter on `asOf` than she has (not moved: a preview). */
  async pending(
    farrow: typeof schema.farrowingRecord.$inferSelect,
    sow: typeof schema.animalRegister.$inferSelect,
    asOf: string,
    tenantId: string,
  ): Promise<number> {
    const sowBatchId = farrow.batch_id ?? sow.current_batch_id;
    if (!farrow.piglet_batch_id || !sowBatchId) return 0;
    const farrowingDate = String(farrow.farrowing_date).slice(0, 10);
    if (!isDay(farrowingDate)) return 0;
    const from = await this.pregnancyStart(farrow);
    // Both windows, each less what the lot already holds of it, capped by what her batch carries.
    const preg = await this.capitalisedLactationCost(
      sow,
      sowBatchId,
      from,
      addDays(farrowingDate, -1),
      tenantId,
    );
    const lact = await this.capitalisedLactationCost(
      sow,
      sowBatchId,
      farrowingDate,
      asOf,
      tenantId,
    );
    const [sowState] = await this.db
      .select()
      .from(schema.batchBioAssetState)
      .where(eq(schema.batchBioAssetState.batch_id, sowBatchId))
      .limit(1);
    const owed =
      Math.max(
        0,
        preg.own +
          preg.shared -
          (await this.alreadyAllocated(
            farrow.piglet_batch_id,
            tenantId,
            'BIRTH',
          )),
      ) +
      Math.max(
        0,
        lact.own +
          lact.shared -
          (await this.alreadyAllocated(
            farrow.piglet_batch_id,
            tenantId,
            'LACTATION',
          )),
      );
    const capitalised = Math.max(
      0,
      Math.min(owed, Number(sowState?.nca_book_value) || 0),
    );
    // Plus the expensed feed and overhead a mature sow still owes her litter (Finance, 13 Nov), in both windows.
    const owedExpensed = async (
      kind: 'BIRTH' | 'LACTATION',
      win: { from: string; to: string },
    ) =>
      (await this.expensedPlan(kind, farrow, sow, win, tenantId)).items.reduce(
        (n, i) => n + i.toMove,
        0,
      );
    const expensed =
      (await owedExpensed('BIRTH', { from, to: addDays(farrowingDate, -1) })) +
      (await owedExpensed('LACTATION', { from: farrowingDate, to: asOf }));
    return Number((capitalised + expensed).toFixed(4));
  }

  /**
   * Moves everything the sow has not yet handed her litter, to `asOf`, into the litter's lot: her pregnancy cost (mating to the day before the farrowing) and her
   * lactation cost (farrowing to `asOf`), capitalised and expensed. Called at the weaning (`divisor` = the piglets weaned) and before a gilt is taken from an
   * unweaned litter (`divisor` = the head in the lot then). The sow's own capitalised part is written against HER ledger (her card falls by it), the rest against
   * her batch, and the whole to the lot. Returns what to add to a message, the litter's cost per piglet (all it was given over `divisor`), and what moved.
   */
  async allocate(
    farrow: typeof schema.farrowingRecord.$inferSelect,
    sow: typeof schema.animalRegister.$inferSelect,
    opts: { asOf: string; divisor: number },
    tenantId: string,
    userPayload?: { userId?: string },
  ): Promise<{
    note: string;
    perPiglet: string | null;
    moved: number;
    journal: string | null;
  }> {
    const farrowingDate = String(farrow.farrowing_date).slice(0, 10);
    const lactation = { from: farrowingDate, to: opts.asOf, asOf: opts.asOf };
    // A farrowing with no date has no pregnancy window to read (it cannot happen through the screens; kept as the lactation-only move it was).
    const windows: Array<
      readonly [
        'BIRTH' | 'LACTATION',
        { from: string; to: string; asOf: string },
      ]
    > = isDay(farrowingDate)
      ? [
          [
            'BIRTH',
            {
              from: await this.pregnancyStart(farrow),
              to: addDays(farrowingDate, -1),
              asOf: opts.asOf,
            },
          ],
          ['LACTATION', lactation],
        ]
      : [['LACTATION', lactation]];
    let moved = 0;
    let journal: string | null = null;
    let note = '';
    let perPiglet: string | null = null;
    for (const [kind, win] of windows) {
      const capitalised = await this.move(
        kind,
        farrow,
        sow,
        { ...win, divisor: opts.divisor },
        tenantId,
        userPayload,
      );
      // The capitalised part is journalled (Dr Piglets Inventory / Cr the sow's asset, and her batch's share out of the batch's account).
      const capitalisedJournal =
        capitalised.moved >= 0.005
          ? await this.journalCapitalisedMove(
              kind,
              farrow,
              sow,
              capitalised,
              opts.asOf,
              tenantId,
              userPayload,
            )
          : null;
      const expensed = await this.moveExpensed(
        kind,
        farrow,
        sow,
        win,
        tenantId,
        userPayload,
      );
      moved += capitalised.moved + expensed.moved;
      journal = journal ?? capitalisedJournal ?? expensed.journal;
      note +=
        capitalised.note +
        (capitalisedJournal
          ? ` Journal ${capitalisedJournal} posted (Dr Piglets Inventory / Cr the sow's asset).`
          : '') +
        expensed.note;
      perPiglet = capitalised.perPiglet ?? perPiglet;
    }
    // The litter's cost per piglet is everything the lot has been given, capitalised and expensed, both windows, over the piglets it is spread over.
    if (farrow.piglet_batch_id && opts.divisor > 0) {
      const total = await this.totalAllocated(farrow.piglet_batch_id, tenantId);
      perPiglet =
        total >= 0.005 ? (total / opts.divisor).toFixed(6) : perPiglet;
    }
    return { note, perPiglet, moved: Math.round(moved * 1e4) / 1e4, journal };
  }

  /** The first day of the pregnancy window: the mating the farrowing names, else 116 days before the farrowing. */
  private async pregnancyStart(
    farrow: typeof schema.farrowingRecord.$inferSelect,
  ): Promise<string> {
    const farrowingDate = String(farrow.farrowing_date).slice(0, 10);
    const [mating] = farrow.breeding_id
      ? await this.db
          .select({ d: schema.breedingRecord.mating_date })
          .from(schema.breedingRecord)
          .where(eq(schema.breedingRecord.breeding_id, farrow.breeding_id))
          .limit(1)
      : [];
    return mating?.d
      ? String(mating.d).slice(0, 10)
      : addDays(farrowingDate, -116);
  }

  private async move(
    kind: 'LACTATION' | 'BIRTH',
    farrow: typeof schema.farrowingRecord.$inferSelect,
    sow: typeof schema.animalRegister.$inferSelect,
    win: { from: string; to: string; asOf: string; divisor: number },
    tenantId: string,
    userPayload?: { userId?: string },
  ): Promise<{
    note: string;
    perPiglet: string | null;
    moved: number;
    own: number;
    shared: number;
  }> {
    const none = { note: '', perPiglet: null, moved: 0, own: 0, shared: 0 };
    const sowBatchId = farrow.batch_id ?? sow.current_batch_id;
    if (!farrow.piglet_batch_id || !sowBatchId || !(win.divisor > 0))
      return none;

    const held = await this.capitalisedLactationCost(
      sow,
      sowBatchId,
      win.from,
      win.to,
      tenantId,
    );
    const already = await this.alreadyAllocated(
      farrow.piglet_batch_id,
      tenantId,
      kind,
    );
    const other = await this.alreadyAllocated(
      farrow.piglet_batch_id,
      tenantId,
      kind === 'BIRTH' ? 'LACTATION' : 'BIRTH',
    );
    const [sowState] = await this.db
      .select()
      .from(schema.batchBioAssetState)
      .where(eq(schema.batchBioAssetState.batch_id, sowBatchId))
      .limit(1);
    const [lotState] = await this.db
      .select()
      .from(schema.batchBioAssetState)
      .where(eq(schema.batchBioAssetState.batch_id, farrow.piglet_batch_id))
      .limit(1);
    if (!sowState || !lotState) return none;
    const wanted = Math.max(0, held.own + held.shared - already);
    const total = Number(
      Math.min(wanted, Number(sowState.nca_book_value) || 0).toFixed(4),
    );
    // Nothing more to move is not the same as no cost: what the lot already carries (the cost at birth, earlier lactation moves) is still its cost per piglet, and
    // the caller writes this figure over the farrowing record's, so returning null here wiped the cost per piglet a litter was born with.
    if (!(total >= 0.005)) {
      const carried = other + already;
      return {
        ...none,
        perPiglet: carried >= 0.005 ? (carried / win.divisor).toFixed(6) : null,
      };
    }
    // Her own part first; if the batch carries less than the two, both give in proportion.
    const heldTotal = held.own + held.shared;
    const ownPart =
      heldTotal > 0 ? Number(((total * held.own) / heldTotal).toFixed(4)) : 0;
    const batchPart = Number((total - ownPart).toFixed(4));

    const [sowBatch] = await this.db
      .select()
      .from(schema.batchHeader)
      .where(eq(schema.batchHeader.batch_id, sowBatchId))
      .limit(1);
    const [lot] = await this.db
      .select()
      .from(schema.batchHeader)
      .where(eq(schema.batchHeader.batch_id, farrow.piglet_batch_id))
      .limit(1);
    const [lotEntry] = await this.db
      .select({ item_id: schema.bioAssetLedger.bio_asset_item_id })
      .from(schema.bioAssetLedger)
      .where(
        and(
          eq(schema.bioAssetLedger.batch_id, farrow.piglet_batch_id),
          bioEventCondition(schema.bioAssetLedger, 'ACQUISITION'),
        ),
      )
      .limit(1);
    if (!lot || !sowBatch || !lotEntry) return none;

    await this.db
      .update(schema.batchBioAssetState)
      .set({
        nca_book_value: String(
          Math.max(0, Number(sowState.nca_book_value) - total).toFixed(4),
        ),
      })
      .where(eq(schema.batchBioAssetState.batch_id, sowBatchId));
    await this.db
      .update(schema.batchBioAssetState)
      .set({
        nca_book_value: String(
          (Number(lotState.nca_book_value) + total).toFixed(4),
        ),
      })
      .where(eq(schema.batchBioAssetState.batch_id, farrow.piglet_batch_id));

    // The litter's cost per piglet is everything moved to it, at birth and since, over the piglets it is spread over.
    const perPiglet = (other + already + total) / win.divisor;
    const row = (
      batch: typeof lot,
      amount: number,
      state: typeof lotState,
      itemId: string,
      animalId: string | null,
    ) => ({
      entry_id: randomUUID(),
      tenant_id: tenantId,
      company_id: batch.company_id,
      bio_asset_item_id: itemId,
      animal_id: animalId,
      // The sow's side hands cost over (negative); the litter's side takes it.
      ...bioCodes.costAllocation({
        gives: amount < 0,
        lactation: kind !== 'BIRTH',
      }),
      document_no: lot.batch_no,
      batch_id: batch.batch_id,
      batch_no: batch.batch_no,
      lot_no: farrow.piglet_lot_no,
      posting_date: win.asOf,
      stage: state.stage,
      quantity: '0',
      cost_amount: amount.toFixed(4),
      cost_amount_each_unit: perPiglet.toFixed(4),
      costing_method: 'COST_ACCUMULATION',
      nob_id: batch.nob_id,
      lob_id: batch.lob_id,
      created_by: userPayload?.userId || null,
    });
    const rows = [
      ...(ownPart >= 0.005
        ? [
            row(
              sowBatch,
              -ownPart,
              sowState,
              sow.item_id ?? lotEntry.item_id,
              sow.animal_id,
            ),
          ]
        : []),
      ...(batchPart >= 0.005
        ? [row(sowBatch, -batchPart, sowState, lotEntry.item_id, null)]
        : []),
      row(lot, total, lotState, lotEntry.item_id, null),
    ];
    await this.db.insert(schema.bioAssetLedger).values(rows);
    if (ownPart >= 0.005)
      await this.animalBookValue.refreshCache([sow.animal_id]);
    return {
      note:
        kind === 'BIRTH'
          ? ` Pregnancy cost ${total.toFixed(2)} (${sow.animal_code}'s capitalised cost from mating to farrowing) moved to the piglet lot.`
          : ` Lactation cost ${total.toFixed(2)} moved from ${sow.animal_code} to the piglet lot (${perPiglet.toFixed(4)} per piglet).`,
      perPiglet: perPiglet.toFixed(6),
      moved: total,
      own: ownPart,
      shared: batchPart,
    };
  }

  /**
   * The journal for capitalised cost moved from a sow to her litter, at birth or over her lactation: Dr the lot's account (the BIO_LITTER_BIRTH debit) / Cr the
   * account the cost was capitalised into. Her own part comes out of her asset account; her batch's share (cost entered for the batch, not for her) out of the
   * account the batch's capitalised cost went into (its animals' one class account, else the mapping's credit), so each account gives back what it took.
   * Opt-in: with no BIO_LITTER_BIRTH mapping the value still moves in the bio-asset ledger and nothing is posted (null) until Finance adds the mapping.
   */
  private async journalCapitalisedMove(
    kind: 'LACTATION' | 'BIRTH',
    farrow: typeof schema.farrowingRecord.$inferSelect,
    sow: typeof schema.animalRegister.$inferSelect,
    moved: { own: number; shared: number; perPiglet: string | null },
    postingDate: string,
    tenantId: string,
    userPayload?: { userId?: string },
  ): Promise<string | null> {
    const sowBatchId = farrow.batch_id ?? sow.current_batch_id;
    if (!farrow.piglet_batch_id) return null;
    const [lot] = await this.db
      .select()
      .from(schema.batchHeader)
      .where(eq(schema.batchHeader.batch_id, farrow.piglet_batch_id))
      .limit(1);
    const per = moved.perPiglet ? Number(moved.perPiglet).toFixed(4) : '';
    const what =
      kind === 'BIRTH'
        ? `${sow.animal_code}'s pregnancy cost to her litter ${farrow.piglet_lot_no ?? ''} (mating to farrowing, moved ${postingDate}): cost per piglet ${per}`
        : `${sow.animal_code}'s lactation cost to her litter ${farrow.piglet_lot_no ?? ''} (farrowing to ${postingDate}): cost per piglet ${per}`;
    const parts = [
      {
        amount: moved.own,
        description: what,
        credit: () => this.glPosting.animalAssetAccountId(sow.animal_id),
      },
      {
        amount: moved.shared,
        description: `${what} (her batch's share)`,
        credit: async () =>
          sowBatchId
            ? herdClassAccount(this.db, this.glPosting, sowBatchId)
            : undefined,
      },
    ];
    let journal: string | null = null;
    for (const part of parts) {
      if (!(part.amount >= 0.005)) continue;
      try {
        const posted: any = await this.glPosting.postBatchCostEntry({
          tenantId,
          companyId: farrow.company_id ?? sow.company_id,
          transactionType: 'BIO_LITTER_BIRTH',
          amount: part.amount,
          documentNo: lot?.batch_no ?? String(farrow.piglet_lot_no ?? ''),
          documentLineId: farrow.farrow_id,
          postingDate,
          description: part.description,
          nobId: lot?.nob_id ?? undefined,
          lobId: lot?.lob_id ?? undefined,
          userId: userPayload?.userId,
          creditAccountId: await part.credit(),
        });
        journal =
          journal ?? posted?.journal_no ?? posted?.journal_id ?? 'posted';
      } catch (error) {
        // No mapping is set up for BIO_LITTER_BIRTH: the value still moves in the bio-asset ledger, with no journal until Finance adds the mapping.
        if (
          !(error instanceof BadRequestException) ||
          !/No GL mapping/.test(error.message)
        )
          throw error;
        return null;
      }
    }
    return journal;
  }
}

const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
