import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MySql2Database } from 'drizzle-orm/mysql2';
import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  like,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';
import { randomUUID } from 'node:crypto';
import * as schema from '../../../core/database/schema';
import { withTenantTransaction } from '../../../common/tenant-transaction';
import { assertPostingPeriodOpen } from '../../../common/period-close';
import { isDuplicateEntry } from '../../../common/filters/http-exception.filter';
import { assertCompanyInScope, farmScope } from '../../../common/farm-scope';
import { AuditLogService } from '../../system/audit-log/audit-log.service';
import { JournalService } from '../journal/journal.service';
import { GlPostingService } from '../journal/gl-posting.service';
import { AnimalBookValueService } from '../../inventory/bio-asset-ledger/animal-book-value.service';
import {
  addDays,
  amortisationLine,
  birthDate,
  daysBetween,
  fairValueLine,
  periodFor,
  periodOfKey,
  pickRate,
  runActiveKey,
  type AnimalFacts,
  type Period,
  type RunLine,
} from './bio-costing.engine';
import {
  fairValueAssetAccount,
  REQUIRED_GL,
  resolveResidual,
} from './bio-costing.rules';
import { BioCostingSubjectService } from './bio-costing-subject.service';
import {
  itemHasCostingTerms,
  type CostingSubject,
} from './bio-costing-subject';
import { runsOfItem, runsSharingAnimalsWith } from './bio-costing-history';
import {
  dataEntryPendingMessage,
  pendingDataEntry,
  type PendingBatch,
} from './bio-costing-data-entry';
import type {
  CalculateBatchBioCostingRunDto,
  CalculateBioCostingRunDto,
  QueryBioCostingRunDto,
} from './bio-costing-run.dto';
import {
  animalExitCondition,
  bioCodes,
  reverseBioCodes,
} from '../../inventory/bio-asset-ledger/bio-asset-ledger.types';

type Run = typeof schema.bioCostingRun.$inferSelect;
const today = () => new Date().toISOString().slice(0, 10);
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

interface Candidate {
  facts: AnimalFacts;
  item_id: string;
  nob_id: string;
  lob_id: string;
  stage_id: string | null;
  batch_id: string | null;
  farm_id: string | null;
  cache_book_value: number;
}
interface BuiltLine extends RunLine {
  animal: Candidate;
}

/**
 * The bio-asset costing run: Calculate (a preview that posts nothing and can be repeated), Post (one ledger row per charged animal
 * and one journal, reconciled before it commits) and Reverse (the exact mirror). One run per item and period; one charge per animal, method and period, enforced by unique keys in the database as well as here.
 */
@Injectable()
export class BioCostingRunService {
  constructor(
    private readonly cls: ClsService,
    private readonly audit: AuditLogService,
    private readonly journals: JournalService,
    private readonly gl: GlPostingService,
    private readonly animalBookValue: AnimalBookValueService,
    private readonly subjects: BioCostingSubjectService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const db = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!db)
      throw new Error('Tenant database connection context not established.');
    return db;
  }

  /** What a new run is made for: the item named by the caller. */
  private async loadSubject(
    dto: { item_id?: string },
    tenantId: string,
  ): Promise<CostingSubject> {
    if (dto.item_id) return this.subjects.loadItem(dto.item_id, tenantId);
    throw new BadRequestException('Name the item to run.');
  }

  /** The runs that say a later period is already posted: the item's own, and the old runs a costing profile made that charged its animals. */
  private ownRuns(subject: { id: string }) {
    return runsOfItem(subject.id);
  }

  private async loadRun(id: string, tenantId: string): Promise<Run> {
    const [r] = await this.db
      .select()
      .from(schema.bioCostingRun)
      .where(
        and(
          eq(schema.bioCostingRun.run_id, id),
          eq(schema.bioCostingRun.tenant_id, tenantId),
        ),
      )
      .limit(1);
    if (!r) throw new NotFoundException('Costing run not found.');
    assertCompanyInScope(farmScope(this.cls), r.company_id);
    return r;
  }

  private async nextRunNo(
    tenantId: string,
    companyId: string,
  ): Promise<string> {
    const year = today().slice(0, 4);
    const [row] = await this.db
      .select({ no: schema.bioCostingRun.run_no })
      .from(schema.bioCostingRun)
      .where(
        and(
          eq(schema.bioCostingRun.tenant_id, tenantId),
          eq(schema.bioCostingRun.company_id, companyId),
          like(schema.bioCostingRun.run_no, `BCR-${year}-%`),
        ),
      )
      .orderBy(desc(schema.bioCostingRun.run_no))
      .limit(1);
    const last = row ? Number(row.no.split('-')[2]) || 0 : 0;
    return `BCR-${year}-${String(last + 1).padStart(5, '0')}`;
  }

  /** The period to run, and the controls that depend on it alone: it must have ended (V4) and lie in an open reporting period (V5). */
  private resolvePeriod(
    subject: CostingSubject,
    dto: Pick<CalculateBioCostingRunDto, 'period_date' | 'period_key'>,
  ): Period {
    let period: Period | null = null;
    if (dto.period_key) {
      period = periodOfKey(subject.run_frequency, dto.period_key);
      if (!period)
        throw new BadRequestException(
          `'${dto.period_key}' is not a ${subject.run_frequency.toLowerCase()} period (expected e.g. 2026-10, 2026-W43, 2026-Q4 or 2026).`,
        );
    } else if (dto.period_date) {
      period = periodFor(subject.run_frequency, dto.period_date);
    } else {
      throw new BadRequestException(
        'Give the period to run: a period_key or any period_date inside it.',
      );
    }
    if (period.end > today())
      throw new BadRequestException(
        `Period ${period.key} ends on ${period.end}, which has not happened yet. Only a finished period can be run.`,
      );
    return period;
  }

  /**
   * Two runs can touch the same animal when either covers the whole herd or both name the same batch. A later posted run of that kind is what
   * stops a period being run behind it; runs for two different batches share no animal, so they do not.
   */
  private sameHerd(batchId: string | null) {
    const R = schema.bioCostingRun;
    return batchId
      ? or(isNull(R.batch_id), eq(R.batch_id, batchId))!
      : sql`1 = 1`;
  }

  private async assertRunnable(
    subject: CostingSubject,
    period: Period,
    tenantId: string,
    ignoreRunId?: string,
    batchId: string | null = null,
  ) {
    if (subject.not_runnable)
      throw new BadRequestException(subject.not_runnable);
    await assertPostingPeriodOpen(this.db, {
      tenantId,
      companyId: subject.company_id,
      postingDate: period.end,
    });
    await this.assertNoAnimalAhead(subject, period, ignoreRunId, batchId);
  }

  /**
   * Book values are carried period to period for each animal, so each animal is costed month after month in order. Asked of the animals, not the item:
   * an animal registered after her item's other animals were costed for later months is held neither by their runs nor to their pace, and catches
   * up from her own costing start. Two refusals, each naming the animal:
   *  - behind: a later period is already posted for her (reverse it first);
   *  - ahead: her costing began before this period and the period before it is not yet posted for her (cost that one first).
   * An animal this period has already dealt with is left out of the run anyway, so she stops nothing.
   */
  private async assertNoAnimalAhead(
    subject: CostingSubject,
    period: Period,
    ignoreRunId: string | undefined,
    batchId: string | null,
  ) {
    const A = schema.animalRegister;
    const L = schema.bioCostingRunLine;
    const R = schema.bioCostingRun;
    const candidates = await this.db
      .select({
        id: A.animal_id,
        code: A.animal_code,
        start: A.costing_start_date,
      })
      .from(A)
      .where(
        and(
          eq(A.item_id, subject.id),
          eq(A.company_id, subject.company_id),
          ...(batchId ? [eq(A.current_batch_id, batchId)] : []),
          or(eq(A.is_active, true), gt(A.disposal_date, period.start)),
        ),
      );
    if (!candidates.length) return;
    const ids = candidates.map((c) => c.id);
    const prev = periodFor(subject.run_frequency, addDays(period.start, -1));
    // Every posted line of these animals for this period, the one before it, or later (DISTINCT needs what it orders by in its list).
    const posted = await this.db
      .selectDistinct({
        animal_id: L.animal_id,
        no: R.run_no,
        key: R.period_key,
        end: R.period_end,
      })
      .from(L)
      .innerJoin(R, eq(R.run_id, L.run_id))
      .where(
        and(
          this.ownRuns(subject),
          eq(R.status, 'POSTED'),
          inArray(L.animal_id, ids),
          gte(R.period_end, prev.end),
          ...(ignoreRunId ? [sql`${R.run_id} <> ${ignoreRunId}`] : []),
        ),
      )
      .orderBy(R.period_end);
    const dealt = new Set(
      posted.filter((p) => p.key === period.key).map((p) => p.animal_id),
    );
    const owed = candidates.filter((c) => !dealt.has(c.id));
    const ahead = posted.find(
      (p) =>
        String(p.end).slice(0, 10) > period.end &&
        owed.some((c) => c.id === p.animal_id),
    );
    if (ahead) {
      const code = candidates.find((c) => c.id === ahead.animal_id)?.code;
      throw new BadRequestException(
        `Run ${ahead.no} for ${ahead.key} is already posted after ${period.key} for ${code}. Reverse it first; a period cannot be run behind a later one.`,
      );
    }
    const hadPrev = new Set(
      posted.filter((p) => p.key === prev.key).map((p) => p.animal_id),
    );
    const skipped = owed.find(
      (c) =>
        c.start &&
        String(c.start).slice(0, 10) < period.start &&
        !hadPrev.has(c.id),
    );
    if (skipped) {
      // Name the earliest month she still owes, from her own costing start.
      const hers = await this.db
        .selectDistinct({ key: R.period_key })
        .from(L)
        .innerJoin(R, eq(R.run_id, L.run_id))
        .where(
          and(
            this.ownRuns(subject),
            eq(R.status, 'POSTED'),
            eq(L.animal_id, skipped.id),
          ),
        );
      const done = new Set(hers.map((h) => h.key));
      let first = periodFor(
        subject.run_frequency,
        String(skipped.start).slice(0, 10),
      );
      while (first.end < period.start && done.has(first.key))
        first = periodFor(subject.run_frequency, addDays(first.end, 1));
      throw new BadRequestException(
        `${skipped.code} has not been costed for ${first.key} yet (her costing starts ${String(skipped.start).slice(0, 10)}). Months are costed in order for each animal: ` +
          `cost ${first.key}${batchId ? ' for this batch' : ''} first.`,
      );
    }
  }

  /** The batches whose daily data is not yet entered and locked through the end of the period, for the animals this run would cost. */
  async dataEntryPending(
    subject: Pick<CostingSubject, 'id' | 'company_id'>,
    period: Period,
    batchId: string | null = null,
  ): Promise<PendingBatch[]> {
    return pendingDataEntry(this.db, {
      itemId: subject.id,
      companyId: subject.company_id,
      period,
      batchId,
      today: today(),
    });
  }

  /** A month is costed only on complete data: see bio-costing-data-entry.ts. */
  private async assertDataEntryComplete(
    subject: CostingSubject,
    period: Period,
    batchId: string | null,
  ) {
    const pending = await this.dataEntryPending(subject, period, batchId);
    if (pending.length)
      throw new BadRequestException(
        dataEntryPendingMessage(subject.code, period.key, pending),
      );
  }

  /** The lines of a run: every animal the item costs, her book value from her own ledger, and what the engine makes of it. */
  private async buildLines(
    subject: CostingSubject,
    period: Period,
    daysEnforced: number | null,
    batchId: string | null = null,
  ): Promise<BuiltLine[]> {
    const A = schema.animalRegister;
    const I = schema.itemMaster;
    const ofSubject = and(
      eq(A.item_id, subject.id),
      eq(A.company_id, subject.company_id),
    )!;
    const rows = await this.db
      .select({ a: A, farm_id: schema.locationMaster.farm_id })
      .from(A)
      .innerJoin(I, eq(I.item_id, A.item_id))
      .leftJoin(
        schema.locationMaster,
        eq(schema.locationMaster.location_id, A.current_location_id),
      )
      .where(
        and(
          ofSubject,
          ...(batchId ? [eq(A.current_batch_id, batchId)] : []),
          or(eq(A.is_active, true), gt(A.disposal_date, period.start)),
        ),
      )
      .orderBy(A.animal_code);
    // An animal already charged for this period and method by another posted run (a batch run, say, beside a whole-herd one) is left out:
    // the database allows one such charge, and a run that kept her would fail at Post.
    const taken = rows.length
      ? await this.db
          .select({ k: schema.bioCostingRunLine.active_key })
          .from(schema.bioCostingRunLine)
          .where(
            inArray(
              schema.bioCostingRunLine.active_key,
              rows.map(
                (r) =>
                  `${r.a.animal_id}|${subject.costing_method}|${period.key}`,
              ),
            ),
          )
      : [];
    const alreadyCosted = new Set(taken.map((t) => t.k));
    for (let i = rows.length - 1; i >= 0; i--)
      if (
        alreadyCosted.has(
          `${rows[i].a.animal_id}|${subject.costing_method}|${period.key}`,
        )
      )
        rows.splice(i, 1);
    // Nor does a run list an animal that a posted run of this item and period already dealt with, even to skip her (a batch run beside a whole-herd one):
    // the second run would only repeat that line, and an unposted preview of it blocks the item's next period.
    const dealtWith = rows.length
      ? await this.db
          .selectDistinct({ id: schema.bioCostingRunLine.animal_id })
          .from(schema.bioCostingRunLine)
          .innerJoin(
            schema.bioCostingRun,
            eq(schema.bioCostingRun.run_id, schema.bioCostingRunLine.run_id),
          )
          .where(
            and(
              eq(schema.bioCostingRun.status, 'POSTED'),
              eq(schema.bioCostingRun.item_id, subject.id),
              eq(schema.bioCostingRun.period_key, period.key),
              inArray(
                schema.bioCostingRunLine.animal_id,
                rows.map((r) => r.a.animal_id),
              ),
            ),
          )
      : [];
    const dealt = new Set(dealtWith.map((d) => d.id));
    for (let i = rows.length - 1; i >= 0; i--)
      if (dealt.has(rows[i].a.animal_id)) rows.splice(i, 1);
    const values = await this.animalBookValue.valuesFor(
      rows.map((r) => r.a.animal_id),
      period.end,
    );
    // Animals whose exit (a death, sale, cull, slaughter) was written after the period: her book value as of the period's end does not show it.
    const exitIds = rows.map((r) => r.a.animal_id);
    const exits = exitIds.length
      ? await this.db
          .select({
            animal_id: schema.bioAssetLedger.animal_id,
            date: sql<string>`DATE_FORMAT(MIN(${schema.bioAssetLedger.posting_date}), '%Y-%m-%d')`,
          })
          .from(schema.bioAssetLedger)
          .where(
            and(
              inArray(schema.bioAssetLedger.animal_id, exitIds),
              animalExitCondition(schema.bioAssetLedger),
              gt(schema.bioAssetLedger.posting_date, period.end),
            ),
          )
          .groupBy(schema.bioAssetLedger.animal_id)
      : [];
    const exitDateOf = new Map(
      exits.map((e) => [e.animal_id as string, String(e.date).slice(0, 10)]),
    );
    // An exit with nothing to write off leaves no ledger row; her register's disposal date still says she left after the period.
    const leftAfter = (a: (typeof rows)[number]['a']) => {
      const d = a.disposal_date ? String(a.disposal_date).slice(0, 10) : null;
      return !a.is_active && d && d > period.end ? d : null;
    };
    const rates =
      subject.costing_method === 'FAIR_VALUE'
        ? await this.subjects.ratesOf(subject)
        : [];
    if (subject.costing_method === 'FAIR_VALUE' && !rates.length)
      throw new BadRequestException(
        `Item ${subject.code} has no fair-value rate; add one before running it.`,
      );
    const terms = subject.terms;

    return rows.map(({ a, farm_id }) => {
      const v = values.get(a.animal_id);
      const bv = v?.hasRows ? v.bookValue : Number(a.book_value ?? 0);
      const cand: Candidate = {
        facts: {
          animal_id: a.animal_id,
          gender: a.gender,
          dob: a.dob,
          entry_date: a.entry_date,
          age_at_entry_weeks: a.age_at_entry_weeks,
          costing_start_date: a.costing_start_date,
          is_active: !!a.is_active,
          disposal_date: a.disposal_date,
          exit_date: exitDateOf.get(a.animal_id) ?? leftAfter(a),
        },
        item_id: a.item_id,
        nob_id: a.nob_id,
        lob_id: a.lob_id,
        stage_id: a.current_stage_id,
        batch_id: a.current_batch_id,
        farm_id,
        cache_book_value: Number(a.book_value ?? 0),
      };
      let line: RunLine;
      if (subject.costing_method === 'AMORTIZATION') {
        // The item's residual: it is set on the item, not on the animal.
        const residual = resolveResidual({ terms, gender: a.gender }).value;
        line = amortisationLine({
          terms,
          animal: cand.facts,
          period,
          bookValueBefore: bv,
          daysEnforced,
          residual,
        });
      } else {
        const birth = birthDate(cand.facts);
        const ageWeeks = birth
          ? Math.floor(daysBetween(birth, period.end) / 7)
          : 0;
        const picked = pickRate(
          rates.map((r) => ({ ...r })),
          farm_id,
          ageWeeks,
          period.end,
        );
        line = fairValueLine({
          animal: cand.facts,
          period,
          bookValueBefore: bv,
          rate: picked
            ? {
                expected_weight_kg: Number(picked.expected_weight_kg),
                price_per_kg: Number(picked.price_per_kg),
                costs_to_sell_pct:
                  picked.costs_to_sell_pct == null
                    ? null
                    : Number(picked.costs_to_sell_pct),
                cdm_based: !!picked.cdm_based,
                dressing_pct:
                  picked.dressing_pct == null
                    ? null
                    : Number(picked.dressing_pct),
              }
            : null,
        });
      }
      return { ...line, animal: cand };
    });
  }

  private async writeLines(runId: string, lines: BuiltLine[]) {
    await this.db
      .delete(schema.bioCostingRunLine)
      .where(eq(schema.bioCostingRunLine.run_id, runId));
    for (const l of lines) {
      await this.db.insert(schema.bioCostingRunLine).values({
        line_id: randomUUID(),
        run_id: runId,
        animal_id: l.animal.facts.animal_id,
        batch_id: l.animal.batch_id,
        status: l.status,
        skip_reason: l.skip_reason,
        days: l.days?.toString() ?? null,
        remaining_days: l.remaining_days,
        book_value_before: l.book_value_before.toString(),
        residual: l.residual.toString(),
        charge: l.charge.toString(),
        book_value_after: l.book_value_after.toString(),
        costing_start_date: l.costing_start_date,
        life_end_date: l.life_end_date,
      });
    }
  }

  private totals(lines: BuiltLine[], method: string) {
    const charged = lines.filter((l) => l.status === 'CHARGED');
    return {
      animal_count: lines.length,
      charged_count: charged.length,
      skipped_count: lines.length - charged.length,
      total_charge: r4(charged.reduce((n, l) => n + l.charge, 0)),
      method,
    };
  }

  /**
   * Calculate, and when the item is set to auto-post, post at once: the Finance screen's Calculate for such an item leaves no preview to post by hand.
   * A post that fails (a missing GL account, a closed period) leaves the run Calculated, and says why in `auto_post_error`.
   * The scheduler does not use this: it posts on its own, one period after another.
   */
  async calculateAndAutoPost(
    dto: CalculateBioCostingRunDto,
    tenantId: string,
    userId?: string,
  ) {
    const run = await this.calculate(dto, tenantId, userId);
    if (
      run.status !== 'CALCULATED' ||
      !(await this.subjects.ofRun(run, tenantId)).auto_post
    )
      return { ...run, auto_post_error: null as string | null };
    // Posting this period while the one before it is still open would lock that one out (a period cannot be run behind a posted later one),
    // so a period calculated out of order stays a preview.
    const behind = await this.earlierPeriodOpen(run);
    if (behind) return { ...run, auto_post_error: behind };
    try {
      return {
        ...(await this.post(run.run_id, tenantId, userId)),
        auto_post_error: null as string | null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ...(await this.findOne(run.run_id, tenantId)),
        auto_post_error: message,
      };
    }
  }

  /** Why the period before a run's is still open, or null: it has an unposted run, or animals of the item to cost and no posted run. */
  private async earlierPeriodOpen(run: {
    item_id: string | null;
    frequency: string;
    period_start: string | Date;
    batch_id: string | null;
  }): Promise<string | null> {
    if (!run.item_id) return null;
    const R = schema.bioCostingRun;
    const A = schema.animalRegister;
    const start = String(
      run.period_start instanceof Date
        ? run.period_start.toISOString()
        : run.period_start,
    ).slice(0, 10);
    const prev = periodFor(run.frequency, addDays(start, -1));
    const [waiting] = await this.db
      .select({ no: R.run_no, key: R.period_key })
      .from(R)
      .where(
        and(
          eq(R.item_id, run.item_id),
          eq(R.status, 'CALCULATED'),
          lte(R.period_end, prev.end),
          this.sameHerd(run.batch_id),
        ),
      )
      .orderBy(R.period_end)
      .limit(1);
    if (waiting)
      return `Not posted automatically: ${waiting.key} (${waiting.no}) is still waiting to be posted. Post the earlier months first, in order.`;
    const [posted] = await this.db
      .select({ no: R.run_no })
      .from(R)
      .where(
        and(
          eq(R.item_id, run.item_id),
          eq(R.status, 'POSTED'),
          eq(R.period_key, prev.key),
          this.sameHerd(run.batch_id),
        ),
      )
      .limit(1);
    if (posted) return null;
    const [owed] = await this.db
      .select({ id: A.animal_id })
      .from(A)
      .where(
        and(
          eq(A.item_id, run.item_id),
          lte(A.costing_start_date, prev.end),
          ...(run.batch_id ? [eq(A.current_batch_id, run.batch_id)] : []),
        ),
      )
      .limit(1);
    return owed
      ? `Not posted automatically: ${prev.key} has not been posted yet. Run and post the earlier months first, in order.`
      : null;
  }

  async calculate(
    dto: CalculateBioCostingRunDto,
    tenantId: string,
    userId?: string,
    trigger: 'MANUAL' | 'SCHEDULED' = 'MANUAL',
  ) {
    const subject = await this.loadSubject(dto, tenantId);
    const batchId = dto.batch_id ?? null;
    if (batchId) await this.assertBatch(batchId, subject.company_id, tenantId);
    const period = this.resolvePeriod(subject, dto);
    await this.assertRunnable(subject, period, tenantId, undefined, batchId);
    await this.assertDataEntryComplete(subject, period, batchId);
    const activeKey = runActiveKey(subject.id, period.key, batchId);

    const runId = await withTenantTransaction(this.cls, async () => {
      const [existing] = await this.db
        .select()
        .from(schema.bioCostingRun)
        .where(eq(schema.bioCostingRun.active_key, activeKey))
        .limit(1);
      if (existing?.status === 'POSTED')
        throw new BadRequestException(
          `Period ${period.key} has already been run for ${subject.code}${batchId ? ' in this batch' : ''} (${existing.run_no}). Reverse that run first to run it again${batchId ? '' : ', or, for an animal registered since, calculate the period for her batch'}.`,
        );
      const lines = await this.buildLines(
        subject,
        period,
        dto.days_enforced ?? null,
        batchId,
      );
      // Nothing left to cost: a preview with no lines would only block the item's next period until someone posts it, so none is made.
      if (!lines.length && !existing) {
        throw new BadRequestException(
          `Nothing to run for ${subject.code} in ${period.key}: every animal of it is already costed by a posted run for this period, or it has no animals${batchId ? ' in this batch' : ''}.`,
        );
      }
      const t = this.totals(lines, subject.costing_method);
      const values = {
        animal_count: t.animal_count,
        charged_count: t.charged_count,
        skipped_count: t.skipped_count,
        total_charge: t.total_charge.toString(),
        days_enforced: dto.days_enforced ?? null,
        description: dto.description ?? null,
        requested_by: userId ?? null,
      };
      if (existing) {
        // a repeated Calculate replaces its own preview
        await this.db
          .update(schema.bioCostingRun)
          .set(values)
          .where(eq(schema.bioCostingRun.run_id, existing.run_id));
        await this.writeLines(existing.run_id, lines);
        return existing.run_id;
      }
      const id = randomUUID();
      const runNo = await this.nextRunNo(tenantId, subject.company_id);
      try {
        await this.db.insert(schema.bioCostingRun).values({
          run_id: id,
          tenant_id: tenantId,
          company_id: subject.company_id,
          run_no: runNo,
          batch_id: batchId,
          method: subject.costing_method,
          item_id: subject.id,
          frequency: subject.run_frequency,
          period_key: period.key,
          period_start: period.start,
          period_end: period.end,
          trigger,
          status: 'CALCULATED',
          active_key: activeKey,
          ...values,
        });
      } catch (error) {
        if (isDuplicateEntry(error))
          throw new ConflictException(
            `Another run for ${subject.code} and this period was created at the same moment; try again.`,
          );
        throw error;
      }
      await this.writeLines(id, lines);
      return id;
    });
    return this.findOne(runId, tenantId);
  }

  private async assertBatch(
    batchId: string,
    companyId: string,
    tenantId: string,
  ) {
    const [b] = await this.db
      .select({ id: schema.batchHeader.batch_id })
      .from(schema.batchHeader)
      .where(
        and(
          eq(schema.batchHeader.batch_id, batchId),
          eq(schema.batchHeader.tenant_id, tenantId),
          eq(schema.batchHeader.company_id, companyId),
        ),
      )
      .limit(1);
    if (!b)
      throw new BadRequestException(
        'That batch is not a batch of this company.',
      );
  }

  /**
   * The run screen's Calculate: cost one batch (or the whole herd). A batch holds animals of several items, and an item fixes the method, life, residual
   * and GL accounts, so one run is made for each item the batch's animals belong to, each restricted to the batch. Left without a batch, one whole-herd run
   * per item. A run that cannot be made does not stop the others; it is reported with its reason.
   */
  async calculateBatch(
    dto: CalculateBatchBioCostingRunDto,
    tenantId: string,
    companyId: string,
    userId?: string,
  ) {
    const A = schema.animalRegister;
    const I = schema.itemMaster;
    if (dto.batch_id) await this.assertBatch(dto.batch_id, companyId, tenantId);
    const standing = await this.db
      .selectDistinct({
        item_id: I.item_id,
        item_code: I.item_code,
        is_bio: I.is_biological_asset,
        method: I.bio_costing_method,
      })
      .from(A)
      .innerJoin(I, eq(I.item_id, A.item_id))
      .where(
        and(
          eq(A.tenant_id, tenantId),
          eq(A.company_id, companyId),
          eq(A.is_active, true),
          ...(dto.batch_id ? [eq(A.current_batch_id, dto.batch_id)] : []),
        ),
      );
    const targets = standing
      .filter((s) =>
        itemHasCostingTerms({
          is_biological_asset: s.is_bio,
          bio_costing_method: s.method,
        }),
      )
      .filter((s) => !dto.item_id || s.item_id === dto.item_id)
      .sort((a, b) => a.item_code.localeCompare(b.item_code));
    if (!targets.length) {
      throw new BadRequestException(
        dto.batch_id
          ? 'No animal of this batch belongs to an item with costing terms yet.'
          : 'No animal belongs to an item with costing terms yet.',
      );
    }
    const runs: unknown[] = [];
    const failed: Array<{ item_code: string; error: string }> = [];
    for (const t of targets) {
      try {
        const run = await this.calculateAndAutoPost(
          {
            item_id: t.item_id,
            batch_id: dto.batch_id,
            period_date: dto.period_date,
            period_key: dto.period_key,
            days_enforced: dto.days_enforced,
            description: dto.description,
          },
          tenantId,
          userId,
        );
        runs.push(run);
        if (run.auto_post_error)
          failed.push({
            item_code: t.item_code,
            error: `Calculated, but could not be posted automatically: ${run.auto_post_error}`,
          });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failed.push({ item_code: t.item_code, error: message });
      }
    }
    if (!runs.length) {
      // Every item said the same thing (all already costed): say it once, not once for each item.
      if (failed.every((f) => f.error.startsWith('Nothing to run'))) {
        throw new BadRequestException(
          `Nothing to run: every animal of ${failed.map((f) => f.item_code).join(', ')} is already costed by a posted run for this period${dto.batch_id ? ' in this batch' : ''}.`,
        );
      }
      throw new BadRequestException(
        failed.map((f) => `${f.item_code}: ${f.error}`).join(' '),
      );
    }
    return { runs, failed };
  }

  /**
   * A run that could not be made, kept as a FAILED header with the reason: it claims no period (no active_key), posts nothing, and lets
   * the scheduler count its attempts so it stops retrying a period that keeps failing.
   */
  async recordFailure(
    subject: Pick<
      CostingSubject,
      'id' | 'company_id' | 'costing_method' | 'run_frequency'
    >,
    period: Period,
    message: string,
    tenantId: string,
    trigger: 'MANUAL' | 'SCHEDULED' = 'SCHEDULED',
  ) {
    const runNo = await this.nextRunNo(tenantId, subject.company_id);
    await this.db.insert(schema.bioCostingRun).values({
      run_id: randomUUID(),
      tenant_id: tenantId,
      company_id: subject.company_id,
      run_no: runNo,
      method: subject.costing_method,
      item_id: subject.id,
      frequency: subject.run_frequency,
      period_key: period.key,
      period_start: period.start,
      period_end: period.end,
      trigger,
      status: 'FAILED',
      error_message: message.slice(0, 500),
    });
    return runNo;
  }

  async post(runId: string, tenantId: string, userId?: string) {
    const run = await this.loadRun(runId, tenantId);
    if (run.status === 'POSTED')
      throw new BadRequestException(`Run ${run.run_no} is already posted.`);
    if (run.status !== 'CALCULATED')
      throw new BadRequestException(
        `Run ${run.run_no} is ${run.status} and cannot be posted; calculate it again.`,
      );
    const subject = await this.subjects.ofRun(run, tenantId);
    const gl = subject.gl;
    const period = periodOfKey(run.frequency, run.period_key)!;
    if (period.end > today())
      throw new BadRequestException(`Period ${period.key} has not ended yet.`);
    await this.assertRunnable(
      subject,
      period,
      tenantId,
      run.run_id,
      run.batch_id,
    );
    // Data could have been reopened since the preview was calculated.
    await this.assertDataEntryComplete(subject, period, run.batch_id);
    const missing = (REQUIRED_GL[subject.costing_method] ?? []).filter(
      (g) => !(gl as unknown as Record<string, unknown>)[g.column],
    );
    if (missing.length)
      throw new BadRequestException(
        `Item ${subject.code} is missing GL accounts: ${missing.map((m) => m.label).join(', ')}.`,
      );

    await withTenantTransaction(this.cls, async () => {
      // Re-run the arithmetic now: the numbers posted are the ones from this moment, not from the preview.
      const lines = await this.buildLines(
        subject,
        period,
        run.days_enforced,
        run.batch_id,
      );
      await this.writeLines(run.run_id, lines);
      const rows = await this.db
        .select()
        .from(schema.bioCostingRunLine)
        .where(eq(schema.bioCostingRunLine.run_id, run.run_id));
      const byAnimal = new Map(lines.map((l) => [l.animal.facts.animal_id, l]));
      const isAmort = subject.costing_method === 'AMORTIZATION';
      // A fair value run moves the item's adjustment account where it names one (cost stays in acquisition), else the acquisition account as before.
      const fvAsset = isAmort ? null : fairValueAssetAccount(gl);

      // one ledger row per charged animal; no batch_id on it - the batch figure and the GL hold capitalised cost only (D8)
      const entryByLine = new Map<string, string>();
      for (const row of rows.filter((r) => r.status === 'CHARGED')) {
        const l = byAnimal.get(row.animal_id)!;
        const amount = isAmort ? -l.charge : l.charge;
        const entryId = randomUUID();
        await this.db.insert(schema.bioAssetLedger).values({
          entry_id: entryId,
          tenant_id: tenantId,
          company_id: run.company_id,
          bio_asset_item_id: l.animal.item_id,
          animal_id: row.animal_id,
          run_id: run.run_id,
          ...(isAmort
            ? bioCodes.amortisation({ source: 'RUN' })
            : bioCodes.fairValue({ source: 'RUN', gain: amount >= 0 })),
          document_no: run.run_no,
          posting_date: run.period_end,
          stage: l.animal.stage_id,
          status: 'ACTIVE',
          uom: 'HEAD',
          quantity: '1.0000',
          cost_amount: amount.toString(),
          cost_amount_each_unit: amount.toString(),
          costing_method: isAmort ? 'AMORTIZED_COST' : 'FAIR_VALUE',
          nob_id: l.animal.nob_id,
          lob_id: l.animal.lob_id,
          created_by: userId ?? null,
        });
        entryByLine.set(row.line_id, entryId);
      }

      // the journal: charges grouped by business line so the dimensions stay right
      const journalLines: Array<{
        glAccountId: string;
        debitAmount: number;
        creditAmount: number;
        nobId: string;
        lobId: string;
        description: string;
      }> = [];
      const groups = new Map<
        string,
        { nob: string; lob: string; gain: number; loss: number }
      >();
      for (const row of rows.filter((r) => r.status === 'CHARGED')) {
        const l = byAnimal.get(row.animal_id)!;
        const k = `${l.animal.nob_id}|${l.animal.lob_id}`;
        const g = groups.get(k) ?? {
          nob: l.animal.nob_id,
          lob: l.animal.lob_id,
          gain: 0,
          loss: 0,
        };
        if (l.charge >= 0) g.gain += l.charge;
        else g.loss += -l.charge;
        groups.set(k, g);
      }
      for (const g of groups.values()) {
        const gain = r4(g.gain),
          loss = r4(g.loss);
        if (isAmort) {
          if (gain > 0)
            journalLines.push(
              {
                glAccountId: gl.amort_expense_gl_id!,
                debitAmount: gain,
                creditAmount: 0,
                nobId: g.nob,
                lobId: g.lob,
                description: `Amortization ${run.period_key}`,
              },
              {
                glAccountId: gl.accum_amort_gl_id!,
                debitAmount: 0,
                creditAmount: gain,
                nobId: g.nob,
                lobId: g.lob,
                description: `Amortization ${run.period_key}`,
              },
            );
        } else {
          if (gain > 0)
            journalLines.push(
              {
                glAccountId: fvAsset!,
                debitAmount: gain,
                creditAmount: 0,
                nobId: g.nob,
                lobId: g.lob,
                description: `Fair value gain ${run.period_key}`,
              },
              {
                glAccountId: gl.fv_gain_loss_gl_id!,
                debitAmount: 0,
                creditAmount: gain,
                nobId: g.nob,
                lobId: g.lob,
                description: `Fair value gain ${run.period_key}`,
              },
            );
          if (loss > 0)
            journalLines.push(
              // The item's loss account where it splits gain from loss (COA: FV Gain / FV Loss), else the one gain / loss account.
              {
                glAccountId: (gl.fv_loss_gl_id ?? gl.fv_gain_loss_gl_id)!,
                debitAmount: loss,
                creditAmount: 0,
                nobId: g.nob,
                lobId: g.lob,
                description: `Fair value loss ${run.period_key}`,
              },
              {
                glAccountId: fvAsset!,
                debitAmount: 0,
                creditAmount: loss,
                nobId: g.nob,
                lobId: g.lob,
                description: `Fair value loss ${run.period_key}`,
              },
            );
        }
      }
      let journalId: string | null = null;
      if (journalLines.length) {
        const journal = await this.journals.createAndPostSystemJournal({
          tenantId,
          companyId: run.company_id,
          postingDate: run.period_end,
          sourceDocumentType: 'BIO_COSTING_RUN',
          sourceDocumentNo: run.run_no,
          description: `${isAmort ? 'Amortization' : 'Fair value'} ${run.period_key} - ${subject.code}`,
          lines: journalLines,
          userId,
        });
        journalId = (journal as { journal_id: string }).journal_id;
      }

      // V9: what the lines say, what the ledger holds and what the journal posted must be one number
      const charged = lines.filter((l) => l.status === 'CHARGED');
      const expectedLedger = r4(
        charged.reduce((n, l) => n + (isAmort ? -l.charge : l.charge), 0),
      );
      const [ledgerSum] = await this.db
        .select({
          total: sql<string>`COALESCE(SUM(${schema.bioAssetLedger.cost_amount}), 0)`,
        })
        .from(schema.bioAssetLedger)
        .where(eq(schema.bioAssetLedger.run_id, run.run_id));
      const journalDebit = r4(
        journalLines.reduce((n, l) => n + l.debitAmount, 0),
      );
      const expectedDebit = r4(
        charged.reduce((n, l) => n + Math.abs(l.charge), 0),
      );
      if (
        Math.abs(Number(ledgerSum?.total ?? 0) - expectedLedger) > 0.0001 ||
        Math.abs(journalDebit - expectedDebit) > 0.0001
      ) {
        throw new BadRequestException(
          `Run ${run.run_no} does not reconcile (lines ${expectedLedger}, ledger ${ledgerSum?.total}, journal ${journalDebit} against ${expectedDebit}); nothing was posted.`,
        );
      }

      for (const row of rows) {
        const set: Record<string, unknown> = {
          journal_id: row.status === 'CHARGED' ? journalId : null,
          ledger_entry_id: entryByLine.get(row.line_id) ?? null,
        };
        if (row.status === 'CHARGED')
          set.active_key = `${row.animal_id}|${run.method}|${run.period_key}`;
        try {
          await this.db
            .update(schema.bioCostingRunLine)
            .set(set)
            .where(eq(schema.bioCostingRunLine.line_id, row.line_id));
        } catch (error) {
          if (isDuplicateEntry(error))
            throw new ConflictException(
              'An animal in this run has already been charged for this period by another posted run.',
            );
          throw error;
        }
      }
      const t = this.totals(lines, subject.costing_method);
      await this.db
        .update(schema.bioCostingRun)
        .set({
          status: 'POSTED',
          journal_id: journalId,
          fv_asset_gl_id: isAmort ? null : fvAsset,
          posted_by: userId ?? null,
          posted_at: sql`CURRENT_TIMESTAMP`, // the database's clock, as created_at is: a UTC string here read 5½ hours early
          animal_count: t.animal_count,
          charged_count: t.charged_count,
          skipped_count: t.skipped_count,
          total_charge: t.total_charge.toString(),
        })
        .where(eq(schema.bioCostingRun.run_id, run.run_id));
      await this.animalBookValue.refreshCache(
        charged.map((l) => l.animal.facts.animal_id),
      );
      await this.audit.log({
        tenantId,
        companyId: run.company_id,
        userId,
        action: 'POST',
        entityName: 'bio_costing_run',
        entityId: run.run_id,
        newValues: {
          run_no: run.run_no,
          period: run.period_key,
          ...t,
          journal_id: journalId,
        },
      });
    });
    return this.findOne(runId, tenantId);
  }

  async reverse(
    runId: string,
    reason: string,
    tenantId: string,
    userId?: string,
  ) {
    const run = await this.loadRun(runId, tenantId);
    if (run.status !== 'POSTED')
      throw new BadRequestException(
        `Run ${run.run_no} is ${run.status}; only a posted run can be reversed.`,
      );
    // Per animal: a later posted run that costed any of this run's animals must be reversed first. Runs that share no animal with it
    // (another batch's, or an animal registered later catching up) do not hold it.
    const [later] = await this.db
      .select({ no: schema.bioCostingRun.run_no })
      .from(schema.bioCostingRun)
      .where(
        and(
          runsSharingAnimalsWith(run.run_id),
          sql`${schema.bioCostingRun.run_id} <> ${run.run_id}`,
          eq(schema.bioCostingRun.status, 'POSTED'),
          gt(schema.bioCostingRun.period_end, run.period_end),
        ),
      )
      .limit(1);
    if (later)
      throw new BadRequestException(
        `Run ${later.no} was posted after this one; reverse the latest run first.`,
      );
    // An animal that has left the herd since this period had her exit written off at a value that includes this run's charge: taking
    // the charge back (and running the month again) would leave her below nil. Her exit has to be settled first.
    const charged = await this.db
      .select({ animal_id: schema.bioAssetLedger.animal_id })
      .from(schema.bioAssetLedger)
      .where(
        and(
          eq(schema.bioAssetLedger.run_id, run.run_id),
          isNull(schema.bioAssetLedger.source_entry_id),
        ),
      );
    const chargedIds = [
      ...new Set(
        charged.map((c) => c.animal_id).filter((x): x is string => !!x),
      ),
    ];
    if (chargedIds.length) {
      const [left] = await this.db
        .select({
          code: schema.animalRegister.animal_code,
          date: schema.bioAssetLedger.posting_date,
        })
        .from(schema.bioAssetLedger)
        .innerJoin(
          schema.animalRegister,
          eq(schema.animalRegister.animal_id, schema.bioAssetLedger.animal_id),
        )
        .where(
          and(
            inArray(schema.bioAssetLedger.animal_id, chargedIds),
            animalExitCondition(schema.bioAssetLedger),
            gt(schema.bioAssetLedger.posting_date, run.period_end),
          ),
        )
        .limit(1);
      if (left)
        throw new BadRequestException(
          `${left.code} left the herd on ${String(left.date).slice(0, 10)}, after this period, and the exit was valued with this run's charge in it, so run ${run.run_no} cannot be reversed.`,
        );
    }
    await assertPostingPeriodOpen(this.db, {
      tenantId,
      companyId: run.company_id,
      postingDate: run.period_end,
    });

    await withTenantTransaction(this.cls, async () => {
      const originals = await this.db
        .select()
        .from(schema.bioAssetLedger)
        .where(
          and(
            eq(schema.bioAssetLedger.run_id, run.run_id),
            isNull(schema.bioAssetLedger.source_entry_id),
          ),
        );
      for (const o of originals) {
        await this.db.insert(schema.bioAssetLedger).values({
          entry_id: randomUUID(),
          tenant_id: tenantId,
          company_id: o.company_id,
          bio_asset_item_id: o.bio_asset_item_id,
          animal_id: o.animal_id,
          run_id: run.run_id,
          source_entry_id: o.entry_id,
          ...reverseBioCodes(o),
          document_no: run.run_no,
          posting_date: o.posting_date,
          stage: o.stage,
          status: 'ACTIVE',
          uom: o.uom,
          quantity: o.quantity,
          cost_amount: (-Number(o.cost_amount)).toString(),
          cost_amount_each_unit: (-Number(o.cost_amount_each_unit)).toString(),
          costing_method: o.costing_method,
          nob_id: o.nob_id,
          lob_id: o.lob_id,
          created_by: userId ?? null,
        });
      }
      if (run.journal_id)
        await this.gl.reverseJournal(
          run.journal_id,
          run.period_end,
          `Reversal of run ${run.run_no}`,
          userId,
        );
      await this.db
        .update(schema.bioCostingRunLine)
        .set({ active_key: null })
        .where(eq(schema.bioCostingRunLine.run_id, run.run_id));
      await this.db
        .update(schema.bioCostingRun)
        .set({
          status: 'REVERSED',
          active_key: null,
          reversed_by: userId ?? null,
          reversed_at: sql`CURRENT_TIMESTAMP`,
          reverse_reason: reason,
        })
        .where(eq(schema.bioCostingRun.run_id, run.run_id));
      await this.animalBookValue.refreshCache(
        originals.map((o) => o.animal_id).filter((x): x is string => !!x),
      );
      await this.audit.log({
        tenantId,
        companyId: run.company_id,
        userId,
        action: 'REVERSE',
        entityName: 'bio_costing_run',
        entityId: run.run_id,
        newValues: { run_no: run.run_no, reason },
      });
    });
    return this.findOne(runId, tenantId);
  }

  /**
   * Each run with the code of what it was made for, so a list can name it without a second lookup: its item's, or, for a run made before items costed
   * animals (it names no item), the items of the animals on its lines, joined.
   */
  private async withSubjectCodes<
    T extends { run_id: string; item_id: string | null },
  >(rows: T[]): Promise<Array<T & { subject_code: string | null }>> {
    const itemIds = [
      ...new Set(rows.map((r) => r.item_id).filter((x): x is string => !!x)),
    ];
    const items = itemIds.length
      ? await this.db
          .select({
            id: schema.itemMaster.item_id,
            code: schema.itemMaster.item_code,
            name: schema.itemMaster.item_name,
          })
          .from(schema.itemMaster)
          .where(inArray(schema.itemMaster.item_id, itemIds))
      : [];
    const code = new Map(items.map((x) => [x.id, x.code]));
    const nameOf = new Map(items.map((x) => [x.id, x.name]));
    const oldIds = rows.filter((r) => !r.item_id).map((r) => r.run_id);
    const viaLines = oldIds.length
      ? await this.db
          .selectDistinct({
            run_id: schema.bioCostingRunLine.run_id,
            code: schema.itemMaster.item_code,
          })
          .from(schema.bioCostingRunLine)
          .innerJoin(
            schema.animalRegister,
            eq(
              schema.animalRegister.animal_id,
              schema.bioCostingRunLine.animal_id,
            ),
          )
          .innerJoin(
            schema.itemMaster,
            eq(schema.itemMaster.item_id, schema.animalRegister.item_id),
          )
          .where(inArray(schema.bioCostingRunLine.run_id, oldIds))
      : [];
    const codesOf = new Map<string, string[]>();
    for (const v of viaLines)
      codesOf.set(v.run_id, [...(codesOf.get(v.run_id) ?? []), v.code].sort());
    return rows.map((r) => ({
      ...r,
      subject_code: r.item_id
        ? (code.get(r.item_id) ?? null)
        : (codesOf.get(r.run_id)?.join(', ') ?? null),
      subject_name: r.item_id ? (nameOf.get(r.item_id) ?? null) : null,
    }));
  }

  async findAll(
    query: QueryBioCostingRunDto,
    tenantId: string,
    companyId?: string,
  ) {
    const co = query.companyId ?? companyId;
    const found = await this.db
      .select()
      .from(schema.bioCostingRun)
      .where(
        and(
          eq(schema.bioCostingRun.tenant_id, tenantId),
          ...(co ? [eq(schema.bioCostingRun.company_id, co)] : []),
          ...(query.item_id
            ? [eq(schema.bioCostingRun.item_id, query.item_id)]
            : []),
          ...(query.batch_id
            ? [eq(schema.bioCostingRun.batch_id, query.batch_id)]
            : []),
          ...(query.status
            ? [eq(schema.bioCostingRun.status, query.status)]
            : []),
        ),
      )
      .orderBy(desc(schema.bioCostingRun.created_at));
    return this.withSubjectCodes(found);
  }

  async findOne(id: string, tenantId: string) {
    const loaded = await this.loadRun(id, tenantId);
    const [run] = await this.withSubjectCodes([loaded]);
    const lines = await this.db
      .select({
        line: schema.bioCostingRunLine,
        animal_code: schema.animalRegister.animal_code,
        gender: schema.animalRegister.gender,
      })
      .from(schema.bioCostingRunLine)
      .innerJoin(
        schema.animalRegister,
        eq(schema.animalRegister.animal_id, schema.bioCostingRunLine.animal_id),
      )
      .where(eq(schema.bioCostingRunLine.run_id, id))
      .orderBy(schema.animalRegister.animal_code);
    return {
      ...run,
      lines: lines.map((l) => ({
        ...l.line,
        animal_code: l.animal_code,
        gender: l.gender,
      })),
    };
  }
}
