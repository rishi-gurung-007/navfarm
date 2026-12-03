import { BadRequestException, Injectable } from '@nestjs/common';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { and, asc, eq, gt, isNull, like, sql } from 'drizzle-orm';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../../core/database/schema';
import { batchScopeConditions, farmScope } from '../../../common/farm-scope';
import { periodOfKey } from '../../finance/bio-costing/bio-costing.engine';
import { BIO_DOCUMENT_TYPES as D } from '../../inventory/bio-asset-ledger/bio-asset-ledger.types';
import { BatchService } from './batch.service';
import { GlPostingService } from '../../finance/journal/gl-posting.service';
import {
  herdCarryingAccount,
  lotWipAccount,
  LOT_WIP_TYPE,
} from './herd-account';
import { isCurrentBioLot } from './current-bio-lot';
import {
  lotFairValueLine,
  type LotFairValueLine,
} from './lot-fair-value.rules';

export interface LotFairValueResult extends LotFairValueLine {
  batch_id: string;
  batch_no: string;
  item_code: string | null;
  head: number;
  posted: boolean;
  message: string | null;
  /** The lot's WIP still to be recognised as inventory at the period end (nil without a BIO_LOT_WIP mapping). */
  wip_balance: number;
  /** Whether this run recognised it (Dr the lot's inventory / Cr its WIP). */
  wip_recognised: boolean;
}

const today = () => new Date().toISOString().slice(0, 10);
/** How a month's WIP recognition journal is described: written by the run, and read back to tell that a later month has been run for a lot. */
const WIP_RECOGNISED = 'WIP recognised as inventory';

/**
 * The monthly fair value of the weaner and grower lots (BBP-2 S.NO.6: cost to week 17, fair value from week 18, per batch). For each eligible lot it reads the lot's item's
 * Fair Value Rates (the central calendar the user edits), prices the head the lot holds, and revalues the lot through the batch's own fair value posting, so the journal,
 * the ledger row and the carrying value agree. One revaluation per lot and period: a lot already revalued in the period is skipped.
 */
@Injectable()
export class LotFairValueService {
  constructor(
    private readonly cls: ClsService,
    private readonly batches: BatchService,
    private readonly gl: GlPostingService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const db = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!db)
      throw new Error('Tenant database connection context not established.');
    return db;
  }

  /** What each eligible lot would be revalued by for the month (changes nothing). */
  async preview(
    dto: { period_key: string; batch_id?: string },
    tenantId: string,
  ): Promise<{ period: string; lines: LotFairValueResult[] }> {
    return this.run(dto, false, tenantId);
  }

  /** Revalues every eligible lot for the month, one posting each. A lot that cannot be valued is reported with its reason and does not stop the others. */
  async post(
    dto: { period_key: string; batch_id?: string },
    tenantId: string,
    user?: { userId?: string },
  ): Promise<{ period: string; lines: LotFairValueResult[] }> {
    return this.run(dto, true, tenantId, user);
  }

  /** A lot's WIP balance to a date: what its own postings (journals recorded against its batch number) left on its WIP account. */
  private async wipBalance(
    wipAccount: string,
    batchNo: string,
    companyId: string,
    tenantId: string,
    asOf: string,
  ): Promise<number> {
    const [row] = await this.db
      .select({
        net: sql<string>`COALESCE(SUM(${schema.journalLine.debit_amount} - ${schema.journalLine.credit_amount}), 0)`,
      })
      .from(schema.journalLine)
      .innerJoin(
        schema.journalHeader,
        eq(schema.journalHeader.journal_id, schema.journalLine.journal_id),
      )
      .where(
        and(
          eq(schema.journalHeader.tenant_id, tenantId),
          eq(schema.journalHeader.company_id, companyId),
          eq(schema.journalHeader.status, 'POSTED'),
          eq(schema.journalHeader.source_document_no, batchNo),
          sql`${schema.journalHeader.posting_date} <= ${asOf}`,
          eq(schema.journalLine.gl_account_id, wipAccount),
        ),
      );
    return Math.round((Number(row?.net ?? 0) || 0) * 1e4) / 1e4;
  }

  /**
   * The latest date after `after` on which a month's WIP was recognised for the lot, or null: a later month has been run for it. A recognition since
   * reversed does not count.
   */
  private async laterWipRecognition(
    batchNo: string,
    companyId: string,
    tenantId: string,
    after: string,
  ): Promise<string | null> {
    const J = schema.journalHeader;
    const [row] = await this.db
      .select({
        last: sql<
          string | null
        >`DATE_FORMAT(MAX(${J.posting_date}), '%Y-%m-%d')`,
      })
      .from(J)
      .where(
        and(
          eq(J.tenant_id, tenantId),
          eq(J.company_id, companyId),
          eq(J.status, 'POSTED'),
          eq(J.source_document_no, batchNo),
          like(J.description, `${WIP_RECOGNISED} %`),
          gt(J.posting_date, after),
          sql`NOT EXISTS (SELECT 1 FROM journal_header r WHERE r.tenant_id = ${J.tenant_id} AND r.status = 'POSTED' AND r.description = CONCAT('Reversal of ', ${J.journal_no}))`,
        ),
      );
    return row?.last ?? null;
  }

  private async run(
    dto: { period_key: string; batch_id?: string },
    post: boolean,
    tenantId: string,
    user?: { userId?: string },
  ) {
    const period = periodOfKey('MONTHLY', dto.period_key);
    if (!period)
      throw new BadRequestException(
        `'${dto.period_key}' is not a month (use YYYY-MM).`,
      );
    if (post && period.end > today())
      throw new BadRequestException(`Period ${period.key} has not ended yet.`);

    const lots = await this.db
      .select({ batch: schema.batchHeader, state: schema.batchBioAssetState })
      .from(schema.batchHeader)
      .innerJoin(
        schema.batchBioAssetState,
        eq(schema.batchBioAssetState.batch_id, schema.batchHeader.batch_id),
      )
      .where(
        and(
          eq(schema.batchHeader.tenant_id, tenantId),
          eq(schema.batchHeader.status, 'ACTIVE'),
          eq(schema.batchHeader.costing_method, 'BIO_ASSET'),
          eq(schema.batchHeader.tracking_mode, 'BATCH_WISE'),
          isNull(schema.batchHeader.deleted_at),
          ...(dto.batch_id
            ? [eq(schema.batchHeader.batch_id, dto.batch_id)]
            : []),
          ...batchScopeConditions(farmScope(this.cls)),
        ),
      )
      .orderBy(asc(schema.batchHeader.batch_no));
    if (dto.batch_id && !lots.length)
      throw new BadRequestException(
        'That batch is not an active head-count bio-asset batch in this workspace.',
      );

    const lines: LotFairValueResult[] = [];
    for (const { batch, state } of lots) {
      if (
        !isCurrentBioLot({
          is_litter_lot: batch.is_litter_lot,
          tracking_mode: batch.tracking_mode,
          current_stage_code: batch.current_stage_code,
        })
      )
        continue;
      const [input] = await this.db
        .select({ item_id: schema.batchInputLine.item_id })
        .from(schema.batchInputLine)
        .where(eq(schema.batchInputLine.batch_id, batch.batch_id))
        .limit(1);
      const [item] = input
        ? await this.db
            .select()
            .from(schema.itemMaster)
            .where(eq(schema.itemMaster.item_id, input.item_id))
            .limit(1)
        : [];
      const rates = item
        ? (
            await this.db
              .select()
              .from(schema.itemFairValueRate)
              .where(eq(schema.itemFairValueRate.item_id, item.item_id))
          ).map((r) => ({
            farm_id: r.farm_id,
            age_week_from: r.age_week_from,
            effective_from: String(r.effective_from).slice(0, 10),
            expected_weight_kg: Number(r.expected_weight_kg),
            price_per_kg: Number(r.price_per_kg),
            costs_to_sell_pct:
              r.costs_to_sell_pct == null ? null : Number(r.costs_to_sell_pct),
            cdm_based: !!r.cdm_based,
            dressing_pct:
              r.dressing_pct == null ? null : Number(r.dressing_pct),
          }))
        : [];
      const [done] = await this.db
        .select({ n: sql<string>`COUNT(*)` })
        .from(schema.bioAssetLedger)
        .where(
          and(
            eq(schema.bioAssetLedger.batch_id, batch.batch_id),
            eq(schema.bioAssetLedger.document_type, D.BATCH_FAIR_VALUE),
            sql`${schema.bioAssetLedger.posting_date} BETWEEN ${period.start} AND ${period.end}`,
          ),
        );
      // The lot as it stood at the period's end: today's head and carrying value hold the next month's feed, births and exits.
      const at = await this.batches.herdStandingAt(
        batch.batch_id,
        period.end,
        state,
      );
      const head = at.head;
      // A later month already run for the lot (its WIP recognised, or its fair value posted) closes this one: its WIP is in the later recognition, and its
      // valuation stands in the carrying value. Run now, the month would recognise its WIP a second time and overwrite the later valuation.
      const wipAccount = await lotWipAccount(this.gl, batch, tenantId);
      const laterWip = wipAccount
        ? await this.laterWipRecognition(
            batch.batch_no,
            batch.company_id,
            tenantId,
            period.end,
          )
        : null;
      const laterRun =
        [at.later_fair_value, laterWip]
          .filter((d): d is string => !!d)
          .sort()
          .pop() ?? null;
      const line = lotFairValueLine({
        item_method: item?.bio_costing_method ?? null,
        start_age_weeks: Number(item?.bio_start_age_weeks ?? 0),
        start_age_days: item?.bio_start_age_days ?? 0,
        start_date: String(batch.start_date).slice(0, 10),
        farm_id: batch.farm_id ?? null,
        head,
        carrying_value: at.carrying_value,
        period,
        rates,
        already_run: Number(done?.n ?? 0) > 0,
        later_run: laterRun,
      });
      const result: LotFairValueResult = {
        ...line,
        batch_id: batch.batch_id,
        batch_no: batch.batch_no,
        item_code: item?.item_code ?? null,
        head,
        posted: false,
        message: null,
        wip_balance: 0,
        wip_recognised: false,
      };
      if (line.skip_reason === 'LATER_RUN') {
        result.message = `A later month was already run for ${batch.batch_no} (posted ${laterRun}); months are run in order, so ${period.key} is not run behind it.`;
        lines.push(result);
        continue;
      }

      // First the month's WIP is recognised as the lot's inventory (BBP-2 S.NO.6: post to WIP, recognise inventory, then run fair value), whether or not the
      // lot is valued this month. Its value does not change: it only moves from the WIP account to the account the lot is carried in.
      if (wipAccount) {
        result.wip_balance = await this.wipBalance(
          wipAccount,
          batch.batch_no,
          batch.company_id,
          tenantId,
          period.end,
        );
        if (post && Math.abs(result.wip_balance) >= 0.005) {
          const inventory =
            (await herdCarryingAccount(
              this.db,
              this.gl,
              batch,
              state.stage,
              tenantId,
            )) ??
            (await this.gl.mappedAccount(
              tenantId,
              batch.company_id,
              LOT_WIP_TYPE,
              'credit',
              {
                nobId: batch.nob_id,
                lobId: batch.lob_id,
                stageId: batch.stage_id,
              },
            ));
          try {
            await this.gl.postBatchCostEntry({
              tenantId,
              companyId: batch.company_id,
              transactionType: LOT_WIP_TYPE,
              amount: Math.abs(result.wip_balance),
              documentNo: batch.batch_no,
              postingDate: period.end,
              description: `${WIP_RECOGNISED} ${period.key} - ${batch.batch_no}`,
              nobId: batch.nob_id ?? undefined,
              lobId: batch.lob_id ?? undefined,
              stageId: batch.stage_id ?? undefined,
              userId: user?.userId,
              debitAccountId: inventory,
              creditAccountId: wipAccount,
              // A credit balance on WIP (more taken out than put in) is put back the other way.
              reverseDirection: result.wip_balance < 0,
            });
            result.wip_recognised = true;
          } catch (error) {
            result.message = `WIP not recognised: ${error instanceof Error ? error.message : String(error)}`;
          }
        }
      }

      if (post && line.status === 'ADJUST') {
        try {
          // The gain and the loss go to the accounts the lot's item names (Item Card: Fair Value Gain / Loss, Fair Value Loss), so a weaner lot's valuation
          // reaches FV Gain - Weaners and FV Loss - Weaners and a finisher lot's the Finisher ones; with none named, the mapping's single account.
          await this.batches.recordFairValue(
            batch.batch_id,
            {
              posting_date: period.end,
              fair_value_per_unit: line.fair_value_per_head!,
            },
            tenantId,
            user,
            {
              gainAccountId: item?.bio_fv_gain_loss_gl_id ?? null,
              lossAccountId: item?.bio_fv_loss_gl_id ?? null,
            },
          );
          result.posted = true;
        } catch (error) {
          result.message =
            error instanceof Error ? error.message : String(error);
        }
      }
      lines.push(result);
    }
    return { period: period.key, lines };
  }
}
