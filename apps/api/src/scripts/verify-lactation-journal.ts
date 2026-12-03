/**
 * Rehearses "the capitalised lactation cost a sow hands her litter is journalled" (2 Dec 2026) on nf_devco and ROLLS BACK: nothing it posts is kept.
 *
 *   pnpm nx run api:verify-lactation-journal                 # the newest weaned litter with a lot
 *   pnpm nx run api:verify-lactation-journal -- --lot LIT-000001
 *
 * Before the fix the weaning moved a sow's still-capitalised lactation feed from her ledger to her litter's lot with no journal, so the GL kept it on
 * her asset account while the ledger put it on the lot. Inside one transaction, through the application's own services, this:
 *   - makes the sow's lactation feed capitalised (her costing start is moved past the weaning, inside the rehearsal only);
 *   - feeds her once in the lactation window through BatchService.addTransaction, as the daily entry does (it is capitalised: Dr her asset / Cr feed stock);
 *   - runs LitterCostService.allocate, the weaning's call;
 * and checks that the move posted Dr the lot's account / Cr her asset account for exactly what moved, that her asset account and book value end where
 * they began, that the lot's account rose by what the lot rose by, that every journal balances, and that asking again moves and posts nothing.
 * Exits non-zero if any check fails. The tenant is left exactly as found.
 */
import { and, desc, eq, gt, isNotNull, sql } from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import { withTenantTransaction } from '../common/tenant-transaction';
import * as schema from '../core/database/schema';
import { LitterCostService } from '../modules/piggery/litter-cost/litter-cost.service';
import { GlPostingService } from '../modules/finance/journal/gl-posting.service';
import { BatchService } from '../modules/production/batch/batch.service';
import { bootApp, buildDemoContext, inTenant } from './demo/harness';
import type { DemoContext } from './demo/chapter';

const ROLLBACK = Symbol('verify-lactation-journal:rollback');
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const day = (d: unknown) => String(d).slice(0, 10);
const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);
const args = process.argv.slice(2);
const LOT_NO = args.includes('--lot')
  ? args[args.indexOf('--lot') + 1]
  : undefined;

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
  const litter = ctx.app.get(LitterCostService);
  const gl = ctx.app.get(GlPostingService);
  const batches = ctx.app.get(BatchService);
  const tenantId = ctx.tenantId;
  const F = schema.farrowingRecord;
  const A = schema.animalRegister;
  const L = schema.bioAssetLedger;
  const J = schema.journalHeader;
  const JL = schema.journalLine;

  // The litter: the one named, else the newest weaned litter with a lot.
  let farrow: typeof F.$inferSelect | undefined;
  if (LOT_NO) {
    const [lot] = await db()
      .select()
      .from(schema.batchHeader)
      .where(eq(schema.batchHeader.batch_no, LOT_NO))
      .limit(1);
    [farrow] = lot
      ? await db()
          .select()
          .from(F)
          .where(eq(F.piglet_batch_id, lot.batch_id))
          .limit(1)
      : [];
  } else {
    [farrow] = await db()
      .select()
      .from(F)
      .where(
        and(
          eq(F.tenant_id, tenantId),
          isNotNull(F.piglet_batch_id),
          isNotNull(F.weaning_date),
        ),
      )
      .orderBy(desc(F.farrowing_date))
      .limit(1);
  }
  if (!farrow?.piglet_batch_id || !farrow.weaning_date)
    throw new Error('No weaned litter with a piglet lot to rehearse on.');
  const [sow0] = await db()
    .select()
    .from(A)
    .where(eq(A.animal_id, farrow.sow_animal_id))
    .limit(1);
  const sowBatchId = farrow.batch_id ?? sow0.current_batch_id;
  if (!sowBatchId)
    throw new Error(
      `${sow0.animal_code} is in no batch: no feed can be entered for her.`,
    );
  const [lot] = await db()
    .select()
    .from(schema.batchHeader)
    .where(eq(schema.batchHeader.batch_id, farrow.piglet_batch_id))
    .limit(1);
  const farrowingDate = day(farrow.farrowing_date);
  const weanDate = day(farrow.weaning_date);
  const feedDate =
    addDays(farrowingDate, 14) < weanDate
      ? addDays(farrowingDate, 14)
      : farrowingDate;
  console.log(
    `Litter ${lot.batch_no} (${farrow.piglet_lot_no}) of ${sow0.animal_code}: farrowing ${farrowingDate}, weaning ${weanDate}; feed entered on ${feedDate}.`,
  );

  const lotAccount = await gl.mappedAccount(
    tenantId,
    lot.company_id,
    'BIO_LITTER_BIRTH',
    'debit',
    { nobId: lot.nob_id, lobId: lot.lob_id },
  );
  const sowAccount = await gl.animalAssetAccountId(sow0.animal_id);
  check(
    "the BIO_LITTER_BIRTH mapping and the sow's asset account are set up",
    [!!lotAccount, !!sowAccount],
    [true, true],
  );

  // Her lactation feed is capitalised: a costing start past the weaning (inside this rehearsal only).
  await db()
    .update(A)
    .set({ costing_start_date: addDays(weanDate, 180) })
    .where(eq(A.animal_id, sow0.animal_id));
  const sowBook = async () =>
    Number(
      (
        await db()
          .select({ v: A.book_value })
          .from(A)
          .where(eq(A.animal_id, sow0.animal_id))
      )[0].v,
    );
  const lotValue = async () =>
    Number(
      (
        await db()
          .select({ v: schema.batchBioAssetState.nca_book_value })
          .from(schema.batchBioAssetState)
          .where(eq(schema.batchBioAssetState.batch_id, lot.batch_id))
      )[0].v,
    );
  const [{ maxJ }] = await db()
    .select({ maxJ: sql<string>`COALESCE(MAX(${J.journal_no}), '')` })
    .from(J);
  const before = { book: await sowBook(), lot: await lotValue() };

  console.log('\nThe feed, through BatchService.addTransaction');
  const [lastFeed] = await db()
    .select()
    .from(schema.batchTransaction)
    .where(
      and(
        eq(schema.batchTransaction.animal_id, sow0.animal_id),
        eq(schema.batchTransaction.transaction_type, 'CONSUMPTION'),
      ),
    )
    .orderBy(desc(schema.batchTransaction.transaction_date))
    .limit(1);
  if (!lastFeed?.item_id)
    throw new Error(
      `${sow0.animal_code} has never been fed: no feed item to enter.`,
    );
  await batches.addTransaction(
    sowBatchId,
    {
      transaction_type: 'CONSUMPTION',
      transaction_date: feedDate,
      item_id: lastFeed.item_id,
      quantity: 2.5,
      uom: lastFeed.uom ?? 'KG',
      animal_id: sow0.animal_id,
      remarks: 'verify-lactation-journal (rolled back)',
    } as any,
    tenantId,
    ctx.actor as any,
  );
  const [fed] = await db()
    .select()
    .from(L)
    .where(
      and(eq(L.animal_id, sow0.animal_id), eq(L.posting_date, feedDate as any)),
    )
    .orderBy(desc(L.created_at))
    .limit(1);
  const feedCost = r4(Number(fed?.cost_amount ?? 0));
  console.log(`  capitalised on her ledger: ${feedCost.toFixed(4)}`);
  check(
    'the feed was capitalised onto her (a ledger row of positive cost)',
    feedCost > 0,
    true,
  );
  near('her book value rose by it', (await sowBook()) - before.book, feedCost);

  console.log("\nThe weaning's move, LitterCostService.allocate");
  const [sow] = await db()
    .select()
    .from(A)
    .where(eq(A.animal_id, sow0.animal_id))
    .limit(1);
  const weaned =
    Number(farrow.piglets_weaned) || Number(farrow.piglets_born_live) || 1;
  const moved = await litter.allocate(
    farrow,
    sow,
    { asOf: weanDate, divisor: weaned },
    tenantId,
    { userId: ctx.actor.userId },
  );
  console.log(
    `  moved ${moved.moved.toFixed(4)}, journal ${moved.journal}; note:${moved.note}`,
  );
  near(
    'what moved is the feed she was capitalised in the window',
    moved.moved,
    feedCost,
  );
  check('a journal was posted', !!moved.journal, true);

  // Every journal this rehearsal posted, and what it did to the two accounts.
  const lines = await db()
    .select({
      no: J.journal_no,
      src: J.source_document_no,
      desc: J.description,
      account: JL.gl_account_id,
      dr: JL.debit_amount,
      cr: JL.credit_amount,
      tdr: J.total_debit,
      tcr: J.total_credit,
    })
    .from(J)
    .innerJoin(JL, eq(JL.journal_id, J.journal_id))
    .where(gt(J.journal_no, maxJ));
  const move = lines.filter((l) =>
    String(l.desc).includes('lactation cost to her litter'),
  );
  near(
    "the move's journal: Dr the lot's account",
    move
      .filter((l) => l.account === lotAccount)
      .reduce((n, l) => n + Number(l.dr), 0),
    moved.moved,
  );
  near(
    "the move's journal: Cr her asset account",
    move
      .filter((l) => l.account === sowAccount)
      .reduce((n, l) => n + Number(l.cr), 0),
    moved.moved,
  );
  check(
    "the move's journal is against the lot",
    [...new Set(move.map((l) => l.src))],
    [lot.batch_no],
  );
  const net = (account?: string) =>
    r4(
      lines
        .filter((l) => l.account === account)
        .reduce((n, l) => n + Number(l.dr) - Number(l.cr), 0),
    );
  near(
    'her asset account ends where it began (in with the feed, out with the move)',
    net(sowAccount),
    0,
  );
  near('her book value ends where it began', await sowBook(), before.book);
  near(
    "the lot's account rose by what the lot rose by",
    net(lotAccount),
    (await lotValue()) - before.lot,
  );
  check(
    'every journal balances',
    lines.every((l) => Math.abs(Number(l.tdr) - Number(l.tcr)) < 0.0001),
    true,
  );

  console.log('\nAsking again');
  const [{ n: count }] = await db()
    .select({ n: sql<string>`COUNT(*)` })
    .from(J)
    .where(gt(J.journal_no, maxJ));
  const again = await litter.allocate(
    farrow,
    sow,
    { asOf: weanDate, divisor: weaned },
    tenantId,
    { userId: ctx.actor.userId },
  );
  near('moves nothing more', again.moved, 0);
  check(
    'posts nothing more',
    [
      again.journal,
      Number(
        (
          await db()
            .select({ n: sql<string>`COUNT(*)` })
            .from(J)
            .where(gt(J.journal_no, maxJ))
        )[0].n,
      ),
    ],
    [null, Number(count)],
  );

  throw ROLLBACK;
}

async function main() {
  const app = await bootApp();
  let ctx: DemoContext | undefined;
  try {
    ctx = await buildDemoContext(app, () => undefined, 'light');
    await inTenant(ctx, async () => {
      const cls = ctx!.app.get(ClsService);
      try {
        await withTenantTransaction(cls, () => scenario(ctx!));
      } catch (err) {
        if (err !== ROLLBACK) throw err;
      }
    });
  } finally {
    await Promise.race([
      app.close(),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  }
}

main().then(
  () => {
    console.log(
      failures === 0
        ? '\nALL CHECKS PASSED (rolled back)'
        : `\n${failures} CHECK(S) FAILED (rolled back)`,
    );
    process.exit(failures === 0 ? 0 : 1);
  },
  (err) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : err);
    process.exit(1);
  },
);
