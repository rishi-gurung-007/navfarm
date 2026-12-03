/**
 * Builds a complete fair value walkthrough on the dev tenant through the real services (no row is inserted by hand), so Finance can reconcile it on the screens.
 *
 *   pnpm nx run api:db-fair-value-walkthrough              read-only: says what exists and what it would create
 *   pnpm nx run api:db-fair-value-walkthrough -- --verify  does everything inside one transaction, runs every check, ROLLS BACK
 *   pnpm nx run api:db-fair-value-walkthrough -- --apply   does it and commits (refuses if the walkthrough item already exists)
 *
 * What it makes (all TEST figures, not the client's; the dates are 2026 months that have ended):
 *   1. A GL account 151900 "Fair Value Adjustment - Walkthrough" (Asset; `--account-code=` to choose another code).
 *   2. Posting group FV-WALK: acquisition 151100, FV gain 721100, FV loss 821100, mortality 610400, fair value adjustment = the new account.
 *      Before it, the two wrong adjustment accounts are tried and must be refused: 151100 (its own acquisition account) and 151200 (GP-LOC-M's acquisition account, D3).
 *   3. Item "FV Walkthrough Gilt": Living Asset, Fair Value, female, start period 0 weeks, monthly, posting group FV-WALK.
 *   4. Three fair value rates, from age 0:  01/08/26 live 120 kg x 2.05 = 246.00;  01/09/26 live 150 kg x 62% = 93 kg CDM x 4.00 less 5% = 353.40;
 *      01/10/26 live 200 kg x 62% = 124 kg CDM x 5.00 less 5% = 589.00.
 *   5. Two gilts of the item, born 01/04/26, bought locally on 03/08/26 at 500.00 each, in a pen and in no batch (so no daily data has to be locked first).
 *   6. Runs August, September and October, each calculated then posted: per gilt 500 -> 246 (-254.00), 246 -> 353.40 (+107.40), 353.40 -> 589 (+235.60).
 *      October is then reversed and posted again.
 *   7. The second gilt dies on 15/11/26 (150 kg): the death write-off (589.00) and the fair value moved back to cost (89.00, BIO_FV_EXIT).
 *   8. D1: FV-TEST-GILT (charged, no posting group) is refused LOC-F-FAIR (different accounts) and takes FV-WALK, so it gains the adjustment account.
 *   9. D3: the correcting journal for JE-000154 (GR-000008 debited 1,800.00 to 150210 Accumulated Amortization - GGP-Imp-M; the group had that account as
 *      its acquisition account for ten minutes on 26 Nov): Dr 150200 / Cr 150210 1,800.00 on 01/01/26, a manual journal, posted. Skipped if already posted.
 * Exits non-zero if any check fails.
 */
import { BadRequestException } from '@nestjs/common';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import { withTenantTransaction } from '../common/tenant-transaction';
import * as schema from '../core/database/schema';
import { GlAccountService } from '../modules/finance/gl-account/gl-account.service';
import { GlPostingGroupService } from '../modules/finance/gl-posting-group/gl-posting-group.service';
import { ItemService } from '../modules/master-data/item/item.service';
import { BioCostingItemService } from '../modules/finance/bio-costing/bio-costing-item.service';
import { BioCostingRunService } from '../modules/finance/bio-costing/bio-costing-run.service';
import { AnimalService } from '../modules/piggery/animal/animal.service';
import { JournalService } from '../modules/finance/journal/journal.service';
import { bootApp, buildDemoContext, inTenant } from './demo/harness';
import type { DemoContext } from './demo/chapter';

const ROLLBACK = Symbol('fair-value-walkthrough:rollback');
const MODE = process.argv.includes('--apply')
  ? 'apply'
  : process.argv.includes('--verify')
    ? 'verify'
    : 'plan';
const ITEM_NAME = 'FV Walkthrough Gilt';
const GROUP_CODE = 'FV-WALK';
const ACCOUNT_NAME = 'Fair Value Adjustment - Walkthrough';
/** No number series is configured for G/L accounts, so the account takes a code: 151900, next to the local breeders' 1511xx-1514xx (ours, a test account). */
const ACCOUNT_CODE =
  process.argv.find((a) => a.startsWith('--account-code='))?.split('=')[1] ??
  '151900';
const D3_DESCRIPTION =
  'Correction of JE-000154: GR-000008 animal cost posted to Accumulated Amortization - GGP-Imp-M; moved to GGP-Imp-M Acquisition Cost';
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(
    `  ${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `\n          expected ${JSON.stringify(expected)}\n          actual   ${JSON.stringify(actual)}`}`,
  );
};
const refused = async (
  label: string,
  work: () => Promise<unknown>,
  contains: string,
) => {
  try {
    await work();
    check(`${label} is refused`, 'accepted', `refused: ${contains}`);
  } catch (err) {
    const msg =
      err instanceof BadRequestException
        ? JSON.stringify(err.getResponse())
        : String(err);
    check(`${label} is refused (${contains})`, msg.includes(contains), true);
  }
};

async function scenario(ctx: DemoContext) {
  const cls = ctx.app.get(ClsService);
  const db = () => cls.get<MySql2Database<typeof schema>>('tenantDb')!;
  const { tenantId, companyId } = ctx;
  const user = {
    userId: ctx.actor.userId,
    userType: ctx.actor.userType,
    email: ctx.actor.email,
    tenantId,
  };
  const A = schema.glAccountMaster;

  const acct = async (code: string) => {
    const [a] = await db()
      .select({ id: A.gl_account_id })
      .from(A)
      .where(and(eq(A.company_id, companyId), eq(A.account_code, code)))
      .limit(1);
    if (!a)
      throw new Error(`Account ${code} is not in the chart of this company.`);
    return a.id;
  };
  const balance = async (accountId: string, journalIds?: string[]) => {
    const [row] = await db()
      .select({
        n: sql<string>`COALESCE(SUM(${schema.journalLine.debit_amount} - ${schema.journalLine.credit_amount}), 0)`,
      })
      .from(schema.journalLine)
      .innerJoin(
        schema.journalHeader,
        eq(schema.journalHeader.journal_id, schema.journalLine.journal_id),
      )
      .where(
        and(
          eq(schema.journalLine.gl_account_id, accountId),
          eq(schema.journalHeader.status, 'POSTED'),
          ...(journalIds
            ? [
                inArray(
                  schema.journalHeader.journal_id,
                  journalIds.length ? journalIds : ['-'],
                ),
              ]
            : []),
        ),
      );
    return r4(Number(row.n));
  };
  const linesOf = async (journalId: string) =>
    (
      await db()
        .select({
          code: A.account_code,
          d: schema.journalLine.debit_amount,
          c: schema.journalLine.credit_amount,
        })
        .from(schema.journalLine)
        .innerJoin(A, eq(A.gl_account_id, schema.journalLine.gl_account_id))
        .where(eq(schema.journalLine.journal_id, journalId))
        .orderBy(schema.journalLine.line_no)
    ).map(
      (l) =>
        `${Number(l.d) ? 'Dr' : 'Cr'} ${l.code} ${r4(Number(l.d) || Number(l.c)).toFixed(2)}`,
    );

  const [acq, gain, loss, mortality, gpLocM, ggpAcq, ggpAccum] =
    await Promise.all(
      [
        '151100',
        '721100',
        '821100',
        '610400',
        '151200',
        '150200',
        '150210',
      ].map(acct),
    );

  // What exists already
  const [existingItem] = await db()
    .select({
      id: schema.itemMaster.item_id,
      code: schema.itemMaster.item_code,
    })
    .from(schema.itemMaster)
    .where(
      and(
        eq(schema.itemMaster.company_id, companyId),
        eq(schema.itemMaster.item_name, ITEM_NAME),
      ),
    )
    .limit(1);
  const [d3Done] = await db()
    .select({ no: schema.journalHeader.journal_no })
    .from(schema.journalHeader)
    .where(
      and(
        eq(schema.journalHeader.company_id, companyId),
        eq(schema.journalHeader.description, D3_DESCRIPTION),
        eq(schema.journalHeader.status, 'POSTED'),
      ),
    )
    .limit(1);
  const [fvTest] = await db()
    .select()
    .from(schema.itemMaster)
    .where(
      and(
        eq(schema.itemMaster.company_id, companyId),
        eq(schema.itemMaster.item_code, 'FV-TEST-GILT'),
      ),
    )
    .limit(1);
  const [template] = await db()
    .select()
    .from(schema.animalRegister)
    .where(eq(schema.animalRegister.animal_code, 'PIG-2026-0006'))
    .limit(1);
  console.log(
    `Mode: ${MODE}. Walkthrough item: ${existingItem ? `exists (${existingItem.code})` : 'not yet made'}. D3 correction: ${d3Done ? `posted (${d3Done.no})` : 'not yet posted'}.`,
  );
  console.log(
    `150210 balance now ${await balance(ggpAccum)} (debit +). FV-TEST-GILT posting group: ${fvTest?.posting_group_id ?? 'none'}.`,
  );
  if (MODE === 'plan') {
    console.log(
      'Read-only. Run with --verify to rehearse (rolls back) or --apply to commit.',
    );
    return;
  }
  if (existingItem)
    throw new Error(
      `"${ITEM_NAME}" already exists (${existingItem.code}); the walkthrough is made once. Nothing was changed.`,
    );
  if (!template)
    throw new Error(
      'PIG-2026-0006 (used for the breed, stage, pen and business line of the gilts) is not on this tenant.',
    );
  if (!fvTest) throw new Error('FV-TEST-GILT is not on this company.');

  console.log('\n1-2. Adjustment account and posting group');
  const account = (await ctx.app.get(GlAccountService).create(
    {
      company_id: companyId,
      account_code: ACCOUNT_CODE,
      account_name: ACCOUNT_NAME,
      account_type: 'ASSET',
    } as any,
    tenantId,
    user,
  )) as any;
  const adj = account.gl_account_id as string;
  console.log(`  account ${account.account_code} ${account.account_name}`);
  const groups = ctx.app.get(GlPostingGroupService);
  const base = {
    company_id: companyId,
    group_code: GROUP_CODE,
    group_name: 'Fair value walkthrough',
    kind: 'BIOLOGICAL',
    asset_gl_id: acq,
    fv_gain_gl_id: gain,
    fv_loss_gl_id: loss,
    writeoff_gl_id: mortality,
  };
  await refused(
    'the acquisition account (151100) as the adjustment account',
    () =>
      groups.create(
        { ...base, fv_adjustment_gl_id: acq } as any,
        tenantId,
        user,
      ),
    'must be a different account',
  );
  await refused(
    "GP-LOC-M's acquisition account (151200) as the adjustment account",
    () =>
      groups.create(
        { ...base, fv_adjustment_gl_id: gpLocM } as any,
        tenantId,
        user,
      ),
    'is already the acquisition cost account of',
  );
  const group = (await groups.create(
    { ...base, fv_adjustment_gl_id: adj } as any,
    tenantId,
    user,
  )) as any;
  check(
    `${GROUP_CODE} saved with the new adjustment account`,
    group.fv_adjustment_gl_id,
    adj,
  );

  console.log('\n3-4. Item and rates');
  const items = ctx.app.get(ItemService);
  const item = (await items.create(
    {
      company_id: companyId,
      item_name: ITEM_NAME,
      item_type: 'LIVING_ASSET',
      category_id: fvTest.category_id,
      uom_primary: 'HEAD',
      valuation_method: fvTest.valuation_method,
      posting_group: fvTest.posting_group,
      nob_id: fvTest.nob_id,
      lob_id: fvTest.lob_id,
      is_biological_asset: true,
      posting_group_id: group.posting_group_id,
      bio_costing_method: 'FAIR_VALUE',
      bio_gender: 'F',
      bio_start_age_weeks: 0,
      bio_start_age_days: 0,
      bio_run_frequency: 'MONTHLY',
      bio_day_basis: 'FREQUENCY_DAYS',
      bio_auto_post: false,
    } as any,
    tenantId,
    user,
  )) as any;
  const [itemRow] = await db()
    .select()
    .from(schema.itemMaster)
    .where(eq(schema.itemMaster.item_id, item.item_id))
    .limit(1);
  console.log(`  item ${itemRow.item_code} ${itemRow.item_name}`);
  check(
    "the item carries the group's accounts, the adjustment account among them",
    [
      itemRow.bio_acquisition_gl_id,
      itemRow.bio_fv_gain_loss_gl_id,
      itemRow.bio_fv_loss_gl_id,
      itemRow.bio_writeoff_gl_id,
      itemRow.bio_fv_adjustment_gl_id,
    ],
    [acq, gain, loss, mortality, adj],
  );
  const rates = ctx.app.get(BioCostingItemService);
  await rates.addRate(
    item.item_id,
    {
      effective_from: '2026-08-01',
      age_week_from: 0,
      expected_weight_kg: 120,
      price_per_kg: 2.05,
      cdm_based: false,
    },
    tenantId,
    user.userId,
  );
  await rates.addRate(
    item.item_id,
    {
      effective_from: '2026-09-01',
      age_week_from: 0,
      expected_weight_kg: 150,
      price_per_kg: 4,
      cdm_based: true,
      dressing_pct: 62,
      costs_to_sell_pct: 5,
    },
    tenantId,
    user.userId,
  );
  await rates.addRate(
    item.item_id,
    {
      effective_from: '2026-10-01',
      age_week_from: 0,
      expected_weight_kg: 200,
      price_per_kg: 5,
      cdm_based: true,
      dressing_pct: 62,
      costs_to_sell_pct: 5,
    },
    tenantId,
    user.userId,
  );
  await refused(
    'a dressing % on a live-weight rate',
    () =>
      rates.addRate(
        item.item_id,
        {
          effective_from: '2026-10-01',
          expected_weight_kg: 200,
          price_per_kg: 5,
          cdm_based: false,
          dressing_pct: 62,
        },
        tenantId,
        user.userId,
      ),
    'needs a CDM-based rate',
  );
  check(
    'three rates stored',
    ((await rates.listRates(item.item_id, tenantId)) as any[]).length,
    3,
  );

  console.log('\n5. Two gilts, in a pen, in no batch');
  const animals = ctx.app.get(AnimalService);
  const gilt = async () =>
    animals.create(
      {
        company_id: companyId,
        nob_id: template.nob_id,
        lob_id: template.lob_id,
        animal_type: 'GILT',
        breed_id: template.breed_id,
        gender: 'F',
        no_of_teats: template.no_of_teats ?? 14,
        dob: '2026-04-01',
        entry_type: 'PURCHASED_LOCAL',
        entry_date: '2026-08-03',
        item_id: item.item_id,
        acquisition_cost: 500,
        current_stage_id: template.current_stage_id,
        current_location_id: template.current_location_id,
        status: 'ACTIVE',
      } as any,
      tenantId,
      user,
    ) as Promise<any>;
  const g1 = await gilt();
  const g2 = await gilt();
  const ar = schema.animalRegister;
  const giltRows = await db()
    .select()
    .from(ar)
    .where(inArray(ar.animal_id, [g1.animal_id, g2.animal_id]))
    .orderBy(ar.animal_code);
  for (const g of giltRows)
    console.log(
      `  ${g.animal_code}: book ${Number(g.book_value)}, costing from ${String(g.costing_start_date).slice(0, 10)}, batch ${g.current_batch_id ?? 'none'}`,
    );
  check(
    'both gilts at 500.00, costed from 03/08/26, in no batch',
    giltRows.map((g) => [
      Number(g.book_value),
      String(g.costing_start_date).slice(0, 10),
      g.current_batch_id,
    ]),
    [
      [500, '2026-08-03', null],
      [500, '2026-08-03', null],
    ],
  );

  console.log('\n6. August, September, October');
  const runs = ctx.app.get(BioCostingRunService);
  const runMonth = async (key: string, before: number, after: number) => {
    const calc = (await runs.calculate(
      { item_id: item.item_id, period_key: key } as any,
      tenantId,
      user.userId,
    )) as any;
    const posted = (await runs.post(calc.run_id, tenantId, user.userId)) as any;
    const lines = (posted.lines as any[]).map((l) => [
      l.status,
      r4(Number(l.book_value_before)),
      r4(Number(l.charge)),
      r4(Number(l.book_value_after)),
    ]);
    const change = r4(after - before);
    check(
      `${key} ${posted.run_no}: each gilt ${before} -> ${after} (${change >= 0 ? '+' : ''}${change.toFixed(2)})`,
      lines,
      [
        ['CHARGED', before, change, after],
        ['CHARGED', before, change, after],
      ],
    );
    const [run] = await db()
      .select()
      .from(schema.bioCostingRun)
      .where(eq(schema.bioCostingRun.run_id, calc.run_id))
      .limit(1);
    const [j] = await db()
      .select()
      .from(schema.journalHeader)
      .where(eq(schema.journalHeader.journal_id, run.journal_id!))
      .limit(1);
    const total = Math.abs(change * 2).toFixed(2);
    const expected =
      change < 0
        ? [`Dr 821100 ${total}`, `Cr ${account.account_code} ${total}`]
        : [`Dr ${account.account_code} ${total}`, `Cr 721100 ${total}`];
    check(
      `${j.journal_no} (BIO_COSTING_RUN): ${expected.join(' / ')}; the run records the adjustment account`,
      [await linesOf(j.journal_id), run.fv_asset_gl_id],
      [expected, adj],
    );
    return { run, journal: j };
  };
  await runMonth('2026-08', 500, 246);
  await runMonth('2026-09', 246, 353.4);
  const oct = await runMonth('2026-10', 353.4, 589);
  await runs.reverse(
    oct.run.run_id,
    'Walkthrough: reverse and post again',
    tenantId,
    user.userId,
  );
  const afterReverse = await db()
    .select({ v: ar.book_value })
    .from(ar)
    .where(inArray(ar.animal_id, [g1.animal_id, g2.animal_id]));
  check(
    'reversing October puts both gilts back to 353.40',
    afterReverse.map((r) => Number(r.v)),
    [353.4, 353.4],
  );
  await runMonth('2026-10', 353.4, 589);
  check(
    'the adjustment account holds 2 x 89.00 = 178.00 (-254 + 107.40 + 235.60 per gilt)',
    await balance(adj),
    178,
  );

  console.log('\n7. The second gilt dies on 15/11/26');
  await animals.dispose(
    g2.animal_id,
    {
      disposal_type: 'DIED',
      disposal_date: '2026-11-15',
      exit_weight_kg: 150,
      notes: 'Fair value walkthrough',
    } as any,
    tenantId,
    user,
  );
  const exitJournals = await db()
    .select()
    .from(schema.journalHeader)
    .where(
      and(
        eq(schema.journalHeader.source_document_no, giltRows[1].animal_code),
        inArray(schema.journalHeader.source_document_type, [
          'BIO_FV_EXIT',
          'ANIMAL_EXIT',
        ]),
      ),
    )
    .orderBy(schema.journalHeader.journal_no);
  const shown = await Promise.all(
    exitJournals.map(
      async (j) =>
        `${j.journal_no} ${j.source_document_type}: ${(await linesOf(j.journal_id)).join(' / ')}`,
    ),
  );
  shown.forEach((s) => console.log(`  ${s}`));
  check(
    'BIO_FV_EXIT moves 89.00 back to cost, and the write-off (tagged ANIMAL_EXIT) takes 589.00 out of 151100',
    shown.map((s) => s.replace(/^JE-\d+ /, '')).sort(),
    [
      `ANIMAL_EXIT: Dr 610400 589.00 / Cr 151100 589.00`,
      `BIO_FV_EXIT: Dr 151100 89.00 / Cr ${account.account_code} 89.00`,
    ],
  );
  check(
    "the adjustment account now holds only the living gilt's 89.00",
    await balance(adj),
    89,
  );

  console.log('\n8. D1: a charged item with no posting group');
  const [locF] = await db()
    .select()
    .from(schema.glPostingGroup)
    .where(
      and(
        eq(schema.glPostingGroup.company_id, companyId),
        eq(schema.glPostingGroup.group_code, 'LOC-F-FAIR'),
      ),
    )
    .limit(1);
  if (locF)
    await refused(
      'FV-TEST-GILT taking LOC-F-FAIR (acquisition 151300, not the 151100 it was charged in)',
      () =>
        items.update(
          fvTest.item_id,
          { posting_group_id: locF.posting_group_id } as any,
          tenantId,
          user,
        ),
      'cannot be changed',
    );
  await items.update(
    fvTest.item_id,
    { posting_group_id: group.posting_group_id } as any,
    tenantId,
    user,
  );
  const [fvAfter] = await db()
    .select()
    .from(schema.itemMaster)
    .where(eq(schema.itemMaster.item_id, fvTest.item_id))
    .limit(1);
  check(
    `FV-TEST-GILT takes ${GROUP_CODE} and with it the adjustment account`,
    [
      fvAfter.posting_group_id,
      fvAfter.bio_fv_adjustment_gl_id,
      fvAfter.bio_acquisition_gl_id,
    ],
    [group.posting_group_id, adj, acq],
  );

  console.log('\n9. D3: correct JE-000154');
  if (d3Done) console.log(`  already posted (${d3Done.no}); nothing to do.`);
  else {
    const journals = ctx.app.get(JournalService);
    const draft = (await journals.create(
      {
        company_id: companyId,
        posting_date: '2026-01-01',
        description: D3_DESCRIPTION,
        lines: [
          {
            gl_account_id: ggpAcq,
            debit_amount: 1800,
            credit_amount: 0,
            description: 'GR-000008 animal cost to its acquisition account',
          },
          {
            gl_account_id: ggpAccum,
            debit_amount: 0,
            credit_amount: 1800,
            description:
              'Out of accumulated amortization (posted there by JE-000154)',
          },
        ],
      } as any,
      tenantId,
      user,
    )) as any;
    const posted = (await journals.post(
      draft.journal_id,
      tenantId,
      user,
    )) as any;
    console.log(
      `  ${posted.journal_no}: ${(await linesOf(draft.journal_id)).join(' / ')}`,
    );
  }
  const [runAccum] = await db()
    .select({
      n: sql<string>`COALESCE(SUM(${schema.journalLine.credit_amount} - ${schema.journalLine.debit_amount}), 0)`,
    })
    .from(schema.journalLine)
    .innerJoin(
      schema.journalHeader,
      eq(schema.journalHeader.journal_id, schema.journalLine.journal_id),
    )
    .where(
      and(
        eq(schema.journalLine.gl_account_id, ggpAccum),
        eq(schema.journalHeader.status, 'POSTED'),
        like(schema.journalHeader.source_document_type, 'BIO_%'),
      ),
    );
  check(
    "150210 now holds only what the runs amortised (its credit balance equals the run journals' net)",
    r4(-(await balance(ggpAccum))),
    r4(Number(runAccum.n)),
  );

  console.log(
    `\n${failures ? `${failures} check(s) FAILED` : 'All checks passed'}.`,
  );
  if (failures || MODE === 'verify') throw ROLLBACK;
}

async function main() {
  const app = await bootApp();
  let rolledBack = false;
  try {
    const ctx = await buildDemoContext(app, () => undefined, 'light');
    await inTenant(ctx, async () => {
      const cls = ctx.app.get(ClsService);
      try {
        await withTenantTransaction(cls, () => scenario(ctx));
      } catch (err) {
        if (err !== ROLLBACK) throw err;
        rolledBack = true;
      }
    });
    if (MODE !== 'plan')
      console.log(rolledBack ? 'Rolled back: nothing was kept.' : 'Committed.');
  } finally {
    await Promise.race([
      app.close(),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  }
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
