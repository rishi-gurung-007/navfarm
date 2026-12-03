/**
 * Puts one feed category's stock in ONE inventory account: the account it is bought into is the account it is issued, moved and counted from.
 *
 *   pnpm nx run api:db-fix-feed-inventory-account -- --keep 170100                     # read-only: what posts where today, nothing written
 *   pnpm nx run api:db-fix-feed-inventory-account -- --keep 170100 --verify            # change, read back, ROLL BACK
 *   ... --date 2026-12-31                                                               # the reclass journal's posting date (default: today)
 *   ... --apply                                                                         # commit
 *   ... --category ICAT-004                                                             # the feed category (default ICAT-004 Swine Feeds)
 *
 * What went wrong (found 3 Dec 2026, nf_devco):
 *   - GLMAP-037 (made on the GL Mapping screen, 26 Nov 2026) sends a POSITIVE PURCHASE of ICAT-004 Swine Feeds to 170110 Feed Raw Material Inventory.
 *   - ICAT-004 has no row of its own for CONSUMPTION, BIO_CONSUMPTION_PREMATURE / _MATURE, TRANSFER_* or VARIANCE_*, so those fall to the company's
 *     general rows, which credit / debit 170100 Feed Inventory.
 *   - So 170110 keeps growing (bought, never issued) and 170100 is relieved of feed it never received. The two together equal the stock ledger;
 *     neither does on its own.
 *
 * What this does, in one transaction:
 *   --keep 170100  1. Points GLMAP-037's debit at 170100 (the category's purchase then lands where it is issued from).
 *                  2. Reclass: Dr 170100 / Cr 170110 for the category's net balance in 170110.
 *   --keep 170110  1. Adds ICAT-004 rows for every type that touches the category's stock today through a general 170100 row, each a copy of that general
 *                     row with 170100 replaced by 170110 (same NOB, LOB, entry type).
 *                  2. Reclass: Dr 170110 / Cr 170100 for the category's net balance in 170100.
 * Both then check, through the application's own mapping lookup, that every stock posting of the category resolves to the kept account, that the other
 * account holds nothing of the category, and that the kept account equals the stock ledger's value for the category. A second pass changes nothing.
 * Posted journals are never edited: the reclass is a new journal (source GL_RECLASS, document RECLASS-<category>-<from>-<to>).
 */
import { and, eq, inArray, isNull, like, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { ClsService } from 'nestjs-cls';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import { withTenantTransaction } from '../common/tenant-transaction';
import * as schema from '../core/database/schema';
import { GlPostingService } from '../modules/finance/journal/gl-posting.service';
import { bootApp, buildDemoContext, inTenant } from './demo/harness';
import type { DemoContext } from './demo/chapter';

const args = process.argv.slice(2);
const opt = (name: string) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const APPLY = args.includes('--apply');
const VERIFY = args.includes('--verify');
const KEEP = opt('--keep');
const CATEGORY = opt('--category') ?? 'ICAT-004';
const DATE = opt('--date') ?? new Date().toISOString().slice(0, 10);
const known = new Set([
  '--apply',
  '--verify',
  '--keep',
  '--category',
  '--date',
]);
const unknown = args.filter((a) => a.startsWith('--') && !known.has(a));
if (
  unknown.length ||
  (KEEP !== '170100' && KEEP !== '170110') ||
  !/^\d{4}-\d{2}-\d{2}$/.test(DATE)
) {
  console.error(
    unknown.length
      ? `Unknown option(s): ${unknown.join(' ')}`
      : 'Usage: --keep 170100|170110 [--category ICAT-004] [--date YYYY-MM-DD] [--verify | --apply]',
  );
  process.exit(2);
}
const OTHER = KEEP === '170100' ? '170110' : '170100';

/** The types that move a stock item's inventory value, and the side the inventory account is on. */
const STOCK_TYPES: Array<{
  type: string;
  side: 'debit' | 'credit';
  entryType?: string;
}> = [
  { type: 'PURCHASE', side: 'debit', entryType: 'POSITIVE' },
  { type: 'CONSUMPTION', side: 'credit', entryType: 'NEGATIVE' },
  { type: 'BIO_CONSUMPTION_PREMATURE', side: 'credit', entryType: 'NEGATIVE' },
  { type: 'BIO_CONSUMPTION_MATURE', side: 'credit', entryType: 'NEGATIVE' },
  { type: 'TRANSFER_SHIPMENT', side: 'credit', entryType: 'NEGATIVE' },
  { type: 'TRANSFER_RECEIPT', side: 'debit', entryType: 'POSITIVE' },
  { type: 'VARIANCE_NEGATIVE', side: 'credit', entryType: 'NEGATIVE' },
  { type: 'VARIANCE_POSITIVE', side: 'debit', entryType: 'POSITIVE' },
];

const ROLLBACK = Symbol('fix-feed-inventory-account:rollback');
const r2 = (n: number) => Math.round(n * 100) / 100;

let failures = 0;
let readOnly = false;
const check = (label: string, actual: unknown, expected: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(
    `  ${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `\n          expected ${JSON.stringify(expected)}\n          actual   ${JSON.stringify(actual)}`}`,
  );
};

async function scenario(ctx: DemoContext) {
  const cls = ctx.app.get(ClsService);
  const db = () => cls.get<MySql2Database<typeof schema>>('tenantDb')!;
  const gl = ctx.app.get(GlPostingService);
  const tenantId = ctx.tenantId;
  const userId = ctx.actor.userId;
  const G = schema.glAccountMaster;
  const M = schema.glMappingMaster;
  const J = schema.journalHeader;
  const JL = schema.journalLine;
  const IL = schema.inventoryLedger;

  const [category] = await db()
    .select()
    .from(schema.itemCategoryMaster)
    .where(
      and(
        eq(schema.itemCategoryMaster.category_code, CATEGORY),
        isNull(schema.itemCategoryMaster.deleted_at),
      ),
    )
    .limit(1);
  if (!category) throw new Error(`No item category ${CATEGORY}.`);
  const accounts = await db()
    .select()
    .from(G)
    .where(and(inArray(G.account_code, [KEEP!, OTHER]), isNull(G.deleted_at)));
  const keep = accounts.find((a) => a.account_code === KEEP);
  const other = accounts.find((a) => a.account_code === OTHER);
  if (!keep || !other)
    throw new Error(`The chart has no ${!keep ? KEEP : OTHER}.`);
  const companyId = keep.company_id!;
  const codeOf = new Map(
    (
      await db()
        .select({ id: G.gl_account_id, code: G.account_code })
        .from(G)
        .where(eq(G.company_id, companyId))
    ).map((r) => [r.id, String(r.code)]),
  );
  const name = (id: string | null | undefined) =>
    id ? (codeOf.get(id) ?? id) : 'none';

  // The category's net in an account, from the journals its own stock ledger rows posted plus this script's reclass.
  const reclassNo = `RECLASS-${CATEGORY}-${OTHER}-${KEEP}`;
  const categoryNet = async (accountId: string) => {
    const [row] = await db()
      .select({
        v: sql<string>`COALESCE(SUM(${JL.debit_amount} - ${JL.credit_amount}), 0)`,
      })
      .from(JL)
      .innerJoin(J, eq(J.journal_id, JL.journal_id))
      .leftJoin(IL, eq(IL.ledger_id, J.source_ledger_id))
      .where(
        and(
          eq(JL.gl_account_id, accountId),
          eq(J.status, 'POSTED'),
          isNull(J.deleted_at),
          sql`(${IL.category_id} = ${category.category_id} OR ${J.source_document_no} = ${reclassNo})`,
        ),
      );
    return r2(Number(row.v));
  };
  const stockValue = async () => {
    const [row] = await db()
      .select({ v: sql<string>`COALESCE(SUM(${IL.amount}), 0)` })
      .from(IL)
      .where(eq(IL.category_id, category.category_id));
    return r2(Number(row.v));
  };
  // The application's own lookup, as postInventoryLedgerEntry calls it for a row of this category.
  const resolved = async (type: string, entryType?: string) => {
    const general = await db()
      .select()
      .from(M)
      .where(
        and(
          eq(M.company_id, companyId),
          eq(M.transaction_type, type),
          isNull(M.deleted_at),
          eq(M.is_active, true),
        ),
      )
      .limit(1);
    const m = await (gl as any).resolveMapping(tenantId, companyId, type, {
      categoryId: category.category_id,
      nobId: general[0]?.nob_id,
      lobId: general[0]?.lob_id,
      entryType,
    });
    return m as typeof M.$inferSelect;
  };

  console.log(
    `${APPLY ? 'APPLYING' : VERIFY ? 'VERIFY (written, then rolled back)' : 'READ-ONLY (nothing written)'}: ${CATEGORY} ${category.category_name}: keep ${KEEP} ${keep.account_name}, empty ${OTHER} ${other.account_name}; reclass dated ${DATE}.`,
  );
  const before = {
    keep: await categoryNet(keep.gl_account_id),
    other: await categoryNet(other.gl_account_id),
    stock: await stockValue(),
  };
  console.log(
    `  before: ${KEEP} ${before.keep.toFixed(2)}, ${OTHER} ${before.other.toFixed(2)}, stock ledger ${before.stock.toFixed(2)}`,
  );
  for (const t of STOCK_TYPES) {
    const m = await resolved(t.type, t.entryType).catch(() => null);
    console.log(
      `    ${t.type.padEnd(26)} -> ${m ? `${m.mapping_code} Dr ${name(m.debit_gl_account_id)} / Cr ${name(m.credit_gl_account_id)}${m.item_category_id ? ` (${CATEGORY} row)` : ' (general row)'}` : 'NO MAPPING'}`,
    );
  }

  if (!APPLY && !VERIFY) {
    readOnly = true;
    console.log(
      `\n  ${OTHER} would be emptied of ${before.other.toFixed(2)} into ${KEEP}. Run with --verify to rehearse, --apply to keep.`,
    );
    throw ROLLBACK;
  }

  for (const pass of [1, 2]) {
    console.log(
      `\n${pass === 1 ? '1. Mappings' : 'Asking again (must change nothing)'}`,
    );
    let changed = 0;
    const codes = await db()
      .select({ c: M.mapping_code })
      .from(M)
      .where(like(M.mapping_code, 'GLMAP-%'));
    let next = Math.max(
      0,
      ...codes.map((c) => Number(String(c.c).slice(6)) || 0),
    );
    for (const t of STOCK_TYPES) {
      const m = await resolved(t.type, t.entryType).catch(() => null);
      if (!m) {
        console.log(
          `  ${t.type}: no mapping at all, left alone (nothing posts it today)`,
        );
        continue;
      }
      const stockSide =
        t.side === 'debit' ? m.debit_gl_account_id : m.credit_gl_account_id;
      if (stockSide === keep.gl_account_id) {
        console.log(`  ${t.type}: already ${KEEP}`);
        continue;
      }
      if (stockSide !== other.gl_account_id) {
        console.log(
          `  ${t.type}: posts to ${stockSide}, neither account: left alone`,
        );
        continue;
      }
      const patch =
        t.side === 'debit'
          ? { debit_gl_account_id: keep.gl_account_id }
          : { credit_gl_account_id: keep.gl_account_id };
      changed++;
      if (m.item_category_id === category.category_id) {
        // The category's own row: repoint its stock side.
        await db()
          .update(M)
          .set({
            ...patch,
            updated_by: userId,
            updated_at: sql`CURRENT_TIMESTAMP`,
          } as any)
          .where(eq(M.mapping_id, m.mapping_id));
        console.log(
          `  ${t.type}: ${m.mapping_code} ${t.side} ${OTHER} -> ${KEEP}`,
        );
      } else {
        // A general row serves other categories too: leave it, and give this category a row of its own (a copy, stock side replaced).
        next += 1;
        const code = `GLMAP-${String(next).padStart(3, '0')}`;
        await db()
          .insert(M)
          .values({
            mapping_id: randomUUID(),
            tenant_id: m.tenant_id,
            company_id: m.company_id,
            item_category_id: category.category_id,
            nob_id: m.nob_id,
            lob_id: m.lob_id,
            stage_id: m.stage_id,
            valuation_method: m.valuation_method,
            entry_type: m.entry_type,
            mapping_code: code,
            transaction_type: m.transaction_type,
            debit_gl_account_id: m.debit_gl_account_id,
            credit_gl_account_id: m.credit_gl_account_id,
            ...patch,
            is_active: true,
            status: 'ACTIVE',
            created_by: userId,
          } as any);
        console.log(
          `  ${t.type}: added ${code} for ${CATEGORY}, copy of ${m.mapping_code} with ${t.side} ${KEEP}`,
        );
      }
    }

    console.log(pass === 1 ? '\n2. Reclass journal' : '');
    const net = await categoryNet(other.gl_account_id);
    const [existing] = await db()
      .select()
      .from(J)
      .where(
        and(
          eq(J.source_document_no, reclassNo),
          eq(J.status, 'POSTED'),
          isNull(J.deleted_at),
        ),
      )
      .limit(1);
    if (Math.abs(net) < 0.005)
      console.log(
        `  ${OTHER} holds nothing of ${CATEGORY}${existing ? ` (${existing.journal_no} already moved it)` : ''}: nothing to post`,
      );
    else {
      changed++;
      // A debit balance in the account being emptied moves Dr kept / Cr other; a credit balance the other way round.
      const posted = await gl.postAccountTransfer({
        tenantId,
        companyId,
        postingDate: DATE,
        sourceDocumentType: 'GL_RECLASS',
        documentNo: reclassNo,
        description: `${CATEGORY} ${category.category_name}: stock carried in ${KEEP} ${keep.account_name}, moved from ${OTHER} ${other.account_name}`,
        debitAccountId: net > 0 ? keep.gl_account_id : other.gl_account_id,
        creditAccountId: net > 0 ? other.gl_account_id : keep.gl_account_id,
        amount: net,
        userId,
      });
      console.log(
        `  posted ${(posted as any)?.journal_no ?? 'a journal'}: Dr ${net > 0 ? KEEP : OTHER} / Cr ${net > 0 ? OTHER : KEEP} ${Math.abs(net).toFixed(2)}, dated ${DATE}`,
      );
    }
    if (pass === 2) check('a second pass changes nothing', changed, 0);
  }

  console.log('\nChecks');
  for (const t of STOCK_TYPES) {
    const m = await resolved(t.type, t.entryType).catch(() => null);
    if (!m) continue;
    check(
      `${t.type} of ${CATEGORY} ${t.side === 'debit' ? 'debits' : 'credits'} ${KEEP}`,
      name(t.side === 'debit' ? m.debit_gl_account_id : m.credit_gl_account_id),
      KEEP,
    );
  }
  const after = {
    keep: await categoryNet(keep.gl_account_id),
    other: await categoryNet(other.gl_account_id),
    stock: await stockValue(),
  };
  check(`${OTHER} holds nothing of ${CATEGORY}`, after.other, 0);
  check(
    `${KEEP} equals the stock ledger's value of ${CATEGORY}`,
    after.keep,
    after.stock,
  );
  check(
    'the two accounts together did not change',
    r2(after.keep + after.other),
    r2(before.keep + before.other),
  );
  const unbalanced = await db()
    .select({ n: sql<string>`COUNT(*)` })
    .from(J)
    .where(
      and(
        eq(J.source_document_no, reclassNo),
        sql`ABS(${J.total_debit} - ${J.total_credit}) > 0.0001`,
      ),
    );
  check('the reclass journal balances', Number(unbalanced[0].n), 0);
  console.log(
    `\n  after: ${KEEP} ${after.keep.toFixed(2)}, ${OTHER} ${after.other.toFixed(2)}, stock ledger ${after.stock.toFixed(2)}`,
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
