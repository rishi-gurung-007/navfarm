/**
 * Feed requisitions (Feed Forecast Plan B; Requisition and Loading Sheet §1–§2
 * and §4 steps 1–5). Stored on the existing requisition tables as doc_type
 * FEED. Every number on a drafted line comes from feed-requisition.rules.ts;
 * this service loads, locks and writes. Farm scope is resolved exactly as the
 * forecast resolves it (FeedForecastService.resolveFarm, D13), and every
 * read runs under that farm (withFarmScope) — a by-id read resolves the row's
 * own farm first (Ruling H3), so an id is never a way round the farm check.
 *
 * Ruling C2: this is its own module and controller. The generic
 * RequisitionModule is mounted since Part E Task 13 (C2 lifted) but refuses
 * every mutation on a FEED row; nothing here imports it.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  notInArray,
  or,
  sql,
  ne,
} from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { alias } from 'drizzle-orm/mysql-core';
import { ClsService } from 'nestjs-cls';
import { randomUUID } from 'node:crypto';
import * as schema from '../../../core/database/schema';
import {
  farmScope,
  requisitionFarmLobCondition,
} from '../../../common/farm-scope';
import { isFarmBoundUserType } from '../../../common/user-type-hierarchy';
import { userHasPermission } from '../../../common/permissions';
import { resolveItemFeedForm } from '../../../common/feed-form';
import { withTenantTransaction } from '../../../common/tenant-transaction';
import { AuditLogService } from '../../system/audit-log/audit-log.service';
import { closeShortProblem, settledShortfallKg } from './feed-rest.rules';
import { isDuplicateEntry } from '../../../common/filters/http-exception.filter';
import {
  draftForecastRange,
  FeedForecastService,
  MAX_SPAN_DAYS,
  type FeedForecastResponse,
} from '../../inventory/feed-forecast/feed-forecast.service';
import {
  addDays,
  utcTimestamp,
  todayInZone,
  type ForecastSource,
} from '../../inventory/feed-forecast/feed-forecast.engine';
import {
  buildOutputSnapshot,
  buildRunLineSnapshots,
  FORECAST_RUN_OUTPUT_HASH_VERSION,
  type ForecastRunLineSnapshot,
  type ForecastRunOutputSnapshot,
} from '../../inventory/feed-forecast/feed-forecast-run.rules';
import { FeedAlertService } from '../../inventory/feed-alert/feed-alert.service';
import { SiloFeedService } from '../../inventory/silo-feed/silo-feed.service';
import { itemKindCondition } from '../../master-data/item/item-kind-filter';
import { InventoryLedgerService } from '../../inventory/inventory-ledger/inventory-ledger.service';
import { ApprovalService } from '../../production/approval/approval.service';
import type { ApprovalRequestRow } from '../../production/approval/approval.service';
import { FeedSettingsService } from '../../inventory/feed-settings/feed-settings.service';
import {
  StockTransferService,
  FeedReceiptControls,
} from '../../inventory/stock-transfer/stock-transfer.service';
import type { SourceBalancePoint } from '../../inventory/feed-forecast/feed-forecast.engine';
import { toFarmFeedSettings } from '../../inventory/feed-settings/feed-settings.rules';
import { maySelfApprove } from '../requisition/requisition.rules';
import {
  ApprovalLine,
  DEFAULT_FEED_SETTINGS,
  DestinationInfo,
  DraftLine,
  EXCEPTION_PREFIX,
  FarmFeedSettings,
  FeedType,
  LineBreakdownRow,
  approvalProblems,
  bagCountFor,
  buildLineBreakdown,
  diffDaysIso,
  exceedsCapacity,
  exceptionReasonOf,
  feedTypeOf,
  lifecycleRefLabel,
  lineChangeProblems,
  lineKey,
  isSundayDay,
  sendGateProblems,
  dailyLimitProblems,
  runLineEvidence,
  countedRequisitions,
  requisitionCover,
  type OpenRequisitionLine,
  projectedSiloStockKg,
  quantityProblems,
  planDraftUpsert,
  productionCycle,
  recommendLines,
  requiredItemForManualLine,
  roundOrderKg,
  runKeyFor,
  serverToday,
  wasEdited,
  feedListStatusFilter,
  approvalUrgency,
  type UrgencyLine,
} from './feed-requisition.rules';
import {
  AutoDraftFeedRequisitionDto,
  CreateFeedRequisitionFromRunDto,
  CreateManualFeedRequisitionDto,
  FeedLineEditInput,
  QueryFeedRequisitionDto,
  UpdateFeedRequisitionDto,
  FeedRequisitionReceiptDto,
  FeedRequisitionShipmentDto,
  CloseShortDto,
} from './dto/feed-requisition.dto';
import { activeBinAssignments as activeBinAssignmentsQuery } from './feed-bin-assignments.query';
import {
  feedReleaseBlockReason,
  groupFeedTransferLines,
  resolveLoadingBinId,
  type FeedBinAssignmentInput,
} from './feed-requisition-transfer.rules';
import { FeedLoadingService } from './feed-loading.service';

/** The caller as the JWT carries it. userType is required by resolveFarm, which fails closed without it. */
export type UserCtx = { userId?: string; userType?: string; email?: string };

export const FEED_DOC_TYPE = 'FEED';
/** Statuses Plan B treated as open. Kept for the REQ_DEADLINE facts and the auto-draft cycle, which still count a requisition waiting for approval as "not approved". */
export const OPEN_FEED_STATUSES = ['AUTO_DRAFT', 'DRAFT', 'PENDING_APPROVAL'];
/** D25: the approval_request doc_type a feed requisition is submitted as. */
export const FEED_APPROVAL_DOC_TYPE = 'FEED_REQUISITION';
const STATUS_WORDS: Record<string, string> = {
  PENDING_APPROVAL: 'waiting for approval',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
};

/**
 * D25: a requisition the farm may still change and submit — a draft, or a
 * PENDING_APPROVAL one Plan B left with no approval request (nothing in the
 * inbox can decide it, so the farm submits it again). Once submitted it is
 * the approver's, and changes wait for a rejection or a withdrawal.
 */
export function isEditableFeedRequisition(row: {
  status: string;
  approval_request_id: string | null;
}): boolean {
  return (
    row.status === 'AUTO_DRAFT' ||
    row.status === 'DRAFT' ||
    (row.status === 'PENDING_APPROVAL' && !row.approval_request_id)
  );
}
/** Statuses that take a requisition out of its cycle: its lines no longer cover a silo and item (row 9). */
const DEAD_FEED_STATUSES = ['REJECTED', 'CANCELLED'];
/** Statuses that do not count toward the daily order limit: not sent yet, or refused. */
const UNSENT_OR_DEAD_FEED_STATUSES = [
  'DRAFT',
  'AUTO_DRAFT',
  ...DEAD_FEED_STATUSES,
];
export const NUMBERING_CLASH =
  'Another requisition was numbered at the same moment — try again.';

/** MySQL 1213: InnoDB rolled the transaction back to break a deadlock. Drizzle wraps the driver error in `cause`. */
function isDeadlock(error: unknown): boolean {
  for (
    let e: any = error, depth = 0;
    e && typeof e === 'object' && depth < 5;
    e = e.cause, depth++
  ) {
    if (e.code === 'ER_LOCK_DEADLOCK' || e.errno === 1213) return true;
  }
  return false;
}

const dec = (n: number | null | undefined) => (n == null ? null : String(n));
/** approved_at / deleted_at in the one Plan B timestamp convention: UTC, as utcTimestamp documents in the engine. */
/** A feed line has no priority level (Rishi, 2 Nov): the column is kept for history but never sent. */
const withoutPriority = <T extends { priority?: unknown }>({
  priority: _priority,
  ...rest
}: T) => rest;

const nowTs = () => utcTimestamp();
/** A farm code is data, not a pattern: `_` or `%` in it must not widen the req_no LIKE. */
const likePrefix = (prefix: string) =>
  `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

interface FarmRow {
  code: string;
  settings: FarmFeedSettings;
}
type Destination = DestinationInfo & {
  code: string;
  farmId: string | null;
  isActive: boolean;
  rawType: string;
};

/**
 * The feed requisition list's columns (review A1, 27 Sep). The two totals are
 * correlated subqueries, and the outer reference is written as raw SQL on
 * purpose: in a single-table select Drizzle renders a column interpolated
 * into sql`` without its table, so `${schema.requisition.requisition_id}`
 * came out as a bare `requisition_id` that MySQL bound to requisition_line
 * itself — every row counted every line of the farm. Exported so the
 * rendered SQL is pinned by feed-requisition.list-sql.spec.ts.
 */
export function requisitionListFields() {
  const R = schema.requisition;
  const outer = sql.raw('`requisition`.`requisition_id`');
  return {
    requisition_id: R.requisition_id,
    req_no: R.req_no,
    requisition_type: R.requisition_type,
    // A1 (10 Oct): the list links the farm (W3).
    farm_id: R.farm_id,
    status: R.status,
    document_status: R.document_status,
    fulfilment_status: R.fulfilment_status,
    required_date: R.required_date,
    submission_deadline: R.submission_deadline,
    created_at: R.created_at,
    approval_request_id: R.approval_request_id,
    line_count: sql<number>`(SELECT COUNT(*) FROM requisition_line rl WHERE rl.requisition_id = ${outer})`,
    requested_kg: sql<string>`(SELECT COALESCE(SUM(rl.quantity), 0) FROM requisition_line rl WHERE rl.requisition_id = ${outer})`,
  };
}

@Injectable()
export class FeedRequisitionService implements OnModuleInit {
  private readonly logger = new Logger(FeedRequisitionService.name);

  constructor(
    private readonly cls: ClsService,
    private readonly forecast: FeedForecastService,
    // Approve/reject record their decision through its document-scoped path (Ruling C1).
    private readonly approvals: ApprovalService,
    private readonly feedAlerts: FeedAlertService,
    // Ruling I4: the balance a line snapshots is the one FEED_BELOW_L1 alerts on — read the same way.
    private readonly siloFeed: SiloFeedService,
    private readonly ledger: InventoryLedgerService,
    // Task 5: the farm's draft-rounding settings (bulk multiple, bag size, truck target, production weekday,
    // safety stock) come from Feed Planning Settings now, not location_master's own feed_* columns.
    private readonly feedSettings: FeedSettingsService,
    @Optional() private readonly stockTransfers?: StockTransferService,
    @Optional() private readonly loading?: FeedLoadingService,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const tenantDb = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!tenantDb)
      throw new Error('Tenant database connection context not established.');
    return tenantDb;
  }

  /** D25: tells the approval engine what approving, rejecting and withdrawing a feed requisition does. */
  onModuleInit(): void {
    this.approvals.registerDocumentHandler(FEED_APPROVAL_DOC_TYPE, {
      decide: (request, decision, remarks, tenantId, user) =>
        this.decideFromApproval(request, decision, remarks, tenantId, user),
      withdraw: (request, tenantId, user) =>
        this.withdrawFromApproval(request, tenantId, user),
      afterDecide: async (request, tenantId) => {
        await this.feedAlerts.evaluateFarmSafely(
          request.farm_id,
          request.company_id,
          tenantId,
        );
      },
    });
  }

  /** The same farm/LOB bound requisition.service.ts applies. */
  private scopeConditions(): SQL[] {
    const scope = farmScope(this.cls);
    const conditions: SQL[] = [];
    if (scope.farmId)
      conditions.push(eq(schema.requisition.farm_id, scope.farmId));
    // WP1e: the shared farm-LOB helper — the old raw-SQL filter read
    // company_master.lob_id, a column in no database, 500ing restricted users.
    const lob = requisitionFarmLobCondition(scope, schema.requisition.farm_id);
    if (lob) conditions.push(lob);
    return conditions;
  }

  private async loadFarm(
    farmId: string,
    companyId: string,
    tenantId: string,
  ): Promise<FarmRow> {
    const [row] = await this.db
      .select({ location_code: schema.locationMaster.location_code })
      .from(schema.locationMaster)
      .where(
        and(
          eq(schema.locationMaster.location_id, farmId),
          eq(schema.locationMaster.tenant_id, tenantId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Farm not found.');
    return {
      code: row.location_code,
      settings: toFarmFeedSettings(
        await this.feedSettings.resolveForFeedPlanning(companyId, farmId),
      ),
    };
  }

  /**
   * Ruling M10: the farm's own location_master row, locked for the rest of the
   * transaction. Two auto-drafts (or a draft and a manual entry) of one farm
   * queue here — before the open-draft lookup, which on a first run finds no
   * requisition row to lock — and the req_no they allocate is read under it.
   */
  private async lockFarm(farmId: string, tenantId: string): Promise<void> {
    const [row] = await this.db
      .select({ location_id: schema.locationMaster.location_id })
      .from(schema.locationMaster)
      .where(
        and(
          eq(schema.locationMaster.location_id, farmId),
          eq(schema.locationMaster.tenant_id, tenantId),
        ),
      )
      .limit(1)
      .for('update');
    if (!row) throw new NotFoundException('Farm not found.');
  }

  private async loadDestinations(
    ids: string[],
    tenantId: string,
  ): Promise<Map<string, Destination>> {
    const map = new Map<string, Destination>();
    if (!ids.length) return map;
    const rows = await this.db
      .select({
        location_id: schema.locationMaster.location_id,
        location_code: schema.locationMaster.location_code,
        location_type: schema.locationMaster.location_type,
        farm_id: schema.locationMaster.farm_id,
        is_active: schema.locationMaster.is_active,
        feed_in_bags: schema.locationMaster.feed_in_bags,
        low_level_kg: schema.locationMaster.low_level_kg,
        silo_capacity_kg: schema.locationMaster.silo_capacity_kg,
      })
      .from(schema.locationMaster)
      .where(
        and(
          eq(schema.locationMaster.tenant_id, tenantId),
          inArray(schema.locationMaster.location_id, [...new Set(ids)]),
        ),
      );
    for (const r of rows) {
      map.set(r.location_id, {
        locationId: r.location_id,
        locationType: r.location_type === 'STORE' ? 'STORE' : 'SILO',
        rawType: r.location_type,
        feedInBags: r.feed_in_bags,
        lowLevelKg: r.low_level_kg == null ? null : Number(r.low_level_kg),
        // Always canonical KG (schema.ts): the service converts TON to KG on write, silo_capacity_uom is display only.
        capacityKg:
          r.silo_capacity_kg == null ? null : Number(r.silo_capacity_kg),
        code: r.location_code,
        farmId: r.farm_id,
        isActive: r.is_active,
      });
    }
    return map;
  }

  /**
   * Requisition §1 row 5: REQ-FarmCode-YYYY-NNNNN (Q11). Called only inside the
   * transaction that holds the farm row (lockFarm), so two requisitions of one
   * farm cannot read the same last number; the read itself is a locking one
   * too, so it sees the latest committed number rather than the transaction's
   * snapshot. Two farms of different companies that share a code share the
   * prefix but not the farm lock, so they can read the same last number: the
   * second insert then fails req_no's unique key (or InnoDB breaks the
   * resulting gap-lock deadlock). numbered() runs the whole transaction once
   * more — it reads the number the first committed — and answers 409 only if
   * that clashes too. A duplicate number is never written.
   *
   * `today` is the farm-zone day (D16) — both callers already hold it from
   * their own farmToday call, so a requisition made after midnight in Harare
   * but before midnight on the server numbers into the year that has already
   * turned for the farm, not the one still current on the server.
   */
  private async nextReqNo(
    farmCode: string,
    tenantId: string,
    today: string,
  ): Promise<string> {
    const prefix = `REQ-${farmCode}-${today.slice(0, 4)}-`;
    const [last] = await this.db
      .select({ req_no: schema.requisition.req_no })
      .from(schema.requisition)
      .where(
        and(
          eq(schema.requisition.tenant_id, tenantId),
          like(schema.requisition.req_no, likePrefix(prefix)),
        ),
      )
      .orderBy(desc(schema.requisition.req_no))
      .limit(1)
      .for('update');
    const lastSeq = last ? Number(last.req_no.slice(prefix.length)) : 0;
    return `${prefix}${String((Number.isFinite(lastSeq) ? lastSeq : 0) + 1).padStart(5, '0')}`;
  }

  /**
   * Runs a transaction that allocates a req_no, once more if its number
   * clashed with another farm's of the same code (see nextReqNo). Inside an
   * outer transaction there is nothing to retry — the clash has already
   * spoiled it — so it is left to the caller.
   */
  private async numbered<T>(transaction: () => Promise<T>): Promise<T> {
    const clash = (e: unknown) => isDuplicateEntry(e) || isDeadlock(e);
    if (this.cls.get('tenantPostingTransaction') === true) return transaction();
    try {
      return await transaction();
    } catch (error) {
      if (!clash(error)) throw error;
    }
    try {
      return await transaction();
    } catch (error) {
      if (clash(error)) throw new ConflictException(NUMBERING_CLASH);
      throw error;
    }
  }

  /**
   * Every live feed requisition of this farm's cycle, locked. Read under the
   * farm lock and as a locking read, so a caller that waited sees what the
   * transaction before it committed rather than its own stale snapshot.
   */
  private async lockCycle(
    farmId: string,
    tenantId: string,
    submissionDeadline: string,
  ) {
    return this.db
      .select({
        requisition_id: schema.requisition.requisition_id,
        req_no: schema.requisition.req_no,
        status: schema.requisition.status,
        requisition_type: schema.requisition.requisition_type,
      })
      .from(schema.requisition)
      .where(
        and(
          eq(schema.requisition.tenant_id, tenantId),
          eq(schema.requisition.farm_id, farmId),
          eq(schema.requisition.doc_type, FEED_DOC_TYPE),
          eq(schema.requisition.submission_deadline, submissionDeadline),
          notInArray(schema.requisition.status, DEAD_FEED_STATUSES),
          // A fully received requisition no longer covers its silo/item for the
          // cycle.  Partial or unposted fulfilment must continue to block a new
          // requisition, so the same guard applies to both manual and forecast
          // creation paths.
          sql`(${schema.requisition.fulfilment_status} IS NULL OR ${schema.requisition.fulfilment_status} <> 'RECEIVED')`,
          isNull(schema.requisition.deleted_at),
        ),
      )
      .for('update');
  }

  /**
   * The draft-time snapshot columns of a line (Requisition §2). A feed line has no priority level (Rishi,
   * 2 Nov): the farm's Priority No. orders it for the mill, and approval urgency is worked out at submit.
   */
  private lineValues(
    line: DraftLine,
    forecastRunLineIds: string[] | null | undefined,
  ) {
    return {
      item_id: line.itemId,
      description: line.itemName.slice(0, 200),
      uom: 'KG',
      destination_location_id: line.destinationLocationId,
      source_type: line.sourceType,
      feed_type: line.feedType,
      is_next_diet: line.isNextDiet,
      days_before_diet_change: line.daysBeforeDietChange,
      lifecycle_ref_id: line.lifecycleRefId,
      system_balance_kg: dec(line.systemBalanceKg),
      daily_requirement_kg: dec(line.dailyRequirementKg),
      // B2: Silo Balance row 9 "Displayed to 1 decimal" — decimal(6,1) since 0143, so the engine's one decimal is kept.
      days_remaining: dec(line.daysRemaining),
      first_shortage_date: line.firstShortageDate,
      unrounded_need_kg: dec(line.unroundedNeedKg),
      recommended_qty_kg: dec(line.recommendedQtyKg),
      bag_count: line.bagCount,
      recommended_delivery_date: line.recommendedDeliveryDate,
      proposed_delivery_date: line.proposedDeliveryDate,
      exceeds_silo_capacity: line.exceedsSiloCapacity,
      needs_silo_changeover: line.needsSiloChangeover,
      feed_forecast_run_line_ids: forecastRunLineIds?.length
        ? forecastRunLineIds
        : null,
    };
  }

  /**
   * B1: the batch/house breakdown rows of one order line, from the forecast's
   * daily rows (buildLineBreakdown). Nothing to write for a line no batch draws
   * on in the window — drizzle refuses an empty insert.
   */
  private async writeBreakdown(
    lineId: string,
    rows: LineBreakdownRow[] | undefined,
  ) {
    if (!rows?.length) return;
    await this.db.insert(schema.requisitionLineBatch).values(
      rows.map((r) => ({
        line_batch_id: randomUUID(),
        line_id: lineId,
        batch_id: r.batchId,
        stage_id: r.stageId,
        shed_id: r.shedId,
        heads: r.heads,
        feed_rate_kg: dec(r.feedRateKg),
        lifecycle_ref_id: r.lifecycleRefId,
        demand_kg: String(r.demandKg),
        first_demand_date: r.firstDemandDate,
      })),
    );
  }

  /**
   * A persisted run may explain a system draft only when it contains the
   * exact engine inputs, material engine output and requisition settings used
   * for this calculation. Both the live run lines and the fresh calculation
   * must reproduce the immutable header's versioned output hash.
   * A requisition line aggregates every dated run line for its destination +
   * item; retaining all IDs avoids falsely presenting an arbitrary first day
   * as the sole origin of an aggregate quantity.
   */
  private async matchingPersistedRun(
    forecast: {
      planningDate: string;
      from?: string;
      to: string;
      sourceSnapshot?: { hash?: string };
      sources: ForecastSource[];
      daily: FeedForecastResponse['daily'];
    },
    settings: FarmFeedSettings,
    wanted: DraftLine[],
    farmId: string,
    companyId: string,
    tenantId: string,
  ): Promise<{
    runId: string;
    runCode: string;
    linesBySource: Map<string, string[]>;
  } | null> {
    const [run] = await this.db
      .select({
        run_id: schema.feedForecastRun.run_id,
        run_code: schema.feedForecastRun.run_code,
        version: schema.feedForecastRun.version,
        source_snapshot: schema.feedForecastRun.source_snapshot,
        output_snapshot: schema.feedForecastRun.output_snapshot,
        config_snapshot: schema.feedForecastRun.config_snapshot,
        planning_date: schema.feedForecastRun.planning_date,
        from_date: schema.feedForecastRun.from_date,
        to_date: schema.feedForecastRun.to_date,
      })
      .from(schema.feedForecastRun)
      .where(
        and(
          eq(schema.feedForecastRun.tenant_id, tenantId),
          eq(schema.feedForecastRun.company_id, companyId),
          eq(schema.feedForecastRun.farm_id, farmId),
          eq(schema.feedForecastRun.planning_date, forecast.planningDate),
          eq(schema.feedForecastRun.view, 'CUSTOM'),
          eq(
            schema.feedForecastRun.from_date,
            forecast.from ?? forecast.planningDate,
          ),
          eq(schema.feedForecastRun.to_date, forecast.to),
          isNull(schema.feedForecastRun.period_id),
        ),
      )
      .orderBy(desc(schema.feedForecastRun.version))
      .limit(1);
    if (!run) return null;
    // M6 (final whole-branch review): defence-in-depth against a mis-built WHERE —
    // unlike the WHERE above, this re-check IS reachable through a test double that
    // records calls but does not evaluate SQL predicates, so it is what actually
    // lets the date-pinning path be tested directly.
    if (
      run.from_date !== (forecast.from ?? forecast.planningDate) ||
      run.to_date !== forecast.to ||
      run.planning_date !== forecast.planningDate
    )
      return null;
    const runSource = run.source_snapshot as { hash?: unknown } | null;
    const runOutput =
      run.output_snapshot as Partial<ForecastRunOutputSnapshot> | null;
    const runConfig = run.config_snapshot as {
      values?: { requisitionDraftSettings?: Partial<FarmFeedSettings> };
    } | null;
    const savedSettings = runConfig?.values?.requisitionDraftSettings;
    if (
      !forecast.sourceSnapshot?.hash ||
      runSource?.hash !== forecast.sourceSnapshot.hash ||
      !savedSettings
    )
      return null;
    const settingKeys: Array<keyof FarmFeedSettings> = [
      'bulkMultipleKg',
      'bagSizeKg',
      'truckTargetKg',
      'productionWeekday',
    ];
    if (settingKeys.some((key) => savedSettings[key] !== settings[key]))
      return null;
    // System Balance is read from the live ledger after the forecast because
    // it includes postings made today. Such a posting can leave the engine's
    // start-of-day input hash unchanged, so it is an additional equality
    // boundary: do not label a changed draft as evidence from the old run.
    const sourceByKey = new Map(
      forecast.sources.map((source) => [
        lineKey(source.locationId, source.itemId),
        source,
      ]),
    );
    if (
      wanted.some((line) => {
        const source = sourceByKey.get(line.key);
        return (
          !source || Math.abs(line.systemBalanceKg - source.balanceKg) > 1e-6
        );
      })
    )
      return null;
    const lines = await this.db
      .select({
        run_line_id: schema.feedForecastRunLine.run_line_id,
        forecast_date: schema.feedForecastRunLine.forecast_date,
        batch_id: schema.feedForecastRunLine.batch_id,
        shed_id: schema.feedForecastRunLine.shed_id,
        destination_location_id:
          schema.feedForecastRunLine.destination_location_id,
        required_item_id: schema.feedForecastRunLine.required_item_id,
        current_item_id: schema.feedForecastRunLine.current_item_id,
        head_count: schema.feedForecastRunLine.head_count,
        feed_rate_kg: schema.feedForecastRunLine.feed_rate_kg,
        opening_stock_kg: schema.feedForecastRunLine.opening_stock_kg,
        confirmed_receipt_kg: schema.feedForecastRunLine.confirmed_receipt_kg,
        daily_demand_kg: schema.feedForecastRunLine.daily_demand_kg,
        projected_closing_kg: schema.feedForecastRunLine.projected_closing_kg,
        shortage_date: schema.feedForecastRunLine.shortage_date,
        recommended_qty_kg: schema.feedForecastRunLine.recommended_qty_kg,
        provenance_snapshot: schema.feedForecastRunLine.provenance_snapshot,
      })
      .from(schema.feedForecastRunLine)
      .where(eq(schema.feedForecastRunLine.run_id, run.run_id))
      .orderBy(
        schema.feedForecastRunLine.forecast_date,
        schema.feedForecastRunLine.run_line_id,
      );
    const persistedMaterial: ForecastRunLineSnapshot[] = lines.map((line) => ({
      forecastDate: line.forecast_date,
      batchId: line.batch_id,
      shedId: line.shed_id,
      destinationLocationId: line.destination_location_id,
      requiredItemId: line.required_item_id,
      currentItemId: line.current_item_id,
      headCount: line.head_count,
      feedRateKg: Number(line.feed_rate_kg),
      openingStockKg: Number(line.opening_stock_kg),
      confirmedReceiptKg: Number(line.confirmed_receipt_kg),
      dailyDemandKg: Number(line.daily_demand_kg),
      projectedClosingKg: Number(line.projected_closing_kg),
      shortageDate: line.shortage_date,
      recommendedQtyKg: Number(line.recommended_qty_kg),
      provenanceSnapshot: line.provenance_snapshot,
    }));
    const freshOutput = buildOutputSnapshot(buildRunLineSnapshots(forecast));
    const persistedOutput = buildOutputSnapshot(persistedMaterial);
    if (
      runOutput?.version !== FORECAST_RUN_OUTPUT_HASH_VERSION ||
      runOutput.hash !== freshOutput.hash ||
      runOutput.lineCount !== freshOutput.lineCount ||
      runOutput.hash !== persistedOutput.hash ||
      runOutput.lineCount !== persistedOutput.lineCount
    )
      return null;
    const linesBySource = new Map<string, string[]>();
    for (const line of lines) {
      if (!line.destination_location_id) continue;
      const key = lineKey(line.destination_location_id, line.required_item_id);
      const ids = linesBySource.get(key) ?? [];
      ids.push(line.run_line_id);
      linesBySource.set(key, ids);
    }
    // A header link is all-or-nothing. If even one aggregate draft line has
    // no dated contributors in this run, leave the header and every line
    // detached instead of creating partial/misleading provenance.
    if (wanted.some((line) => !linesBySource.get(line.key)?.length))
      return null;
    return { runId: run.run_id, runCode: run.run_code, linesBySource };
  }

  /**
   * Ruling I4: every source's ledger balance as it stands now, keyed by
   * lineKey — what a drafted line snapshots as System Balance and tests
   * against the silo's low level (and so what CRITICAL_FIRST_PRIORITY rests
   * on). The forecast's `balanceKg` is the start of the planning day, which
   * leaves out feed already posted today (VIL100/SILO-004: 2,700 against a
   * ledger of 2,684); FEED_BELOW_L1 reads the ledger now, and a requisition
   * that disagreed with the alert about one silo's stock would help no one.
   * So a silo is read exactly as the alert reads it (SiloFeedService.currentItems:
   * the resident item's on-hand), and a store — which can hold several items —
   * from the same getStockBalance, its item's KG rows (the forecast refuses a
   * source held in any other unit before this runs). Called inside
   * withFarmScope, so the ledger read carries the farm bound the alert's does.
   */
  private async currentBalances(
    sources: ForecastSource[],
    companyId: string,
    tenantId: string,
  ): Promise<Map<string, number>> {
    const balances = new Map<string, number>();
    const siloIds = [
      ...new Set(
        sources.filter((s) => s.sourceType === 'SILO').map((s) => s.locationId),
      ),
    ];
    const storeIds = [
      ...new Set(
        sources
          .filter((s) => s.sourceType === 'STORE')
          .map((s) => s.locationId),
      ),
    ];
    if (siloIds.length) {
      const residents = await this.siloFeed.currentItems(
        siloIds,
        companyId,
        tenantId,
      );
      for (const [siloId, resident] of residents)
        if (resident)
          balances.set(lineKey(siloId, resident.item_id), resident.on_hand_qty);
    }
    for (const storeId of storeIds) {
      const rows = await this.ledger.getStockBalance(
        { companyId, warehouseId: storeId } as any,
        tenantId,
      );
      for (const r of rows) {
        if (r.uom !== 'KG') continue;
        const key = lineKey(storeId, r.item_id);
        balances.set(key, (balances.get(key) ?? 0) + r.on_hand_qty);
      }
    }
    return balances;
  }

  private async savedRunDraft(runId: string, tenantId: string, user: UserCtx) {
    const [run] = await this.db
      .select()
      .from(schema.feedForecastRun)
      .where(
        and(
          eq(schema.feedForecastRun.run_id, runId),
          eq(schema.feedForecastRun.tenant_id, tenantId),
        ),
      )
      .limit(1);
    if (!run)
      throw new NotFoundException('Saved feed forecast calculation not found.');
    const { farmId, companyId } = await this.forecast.resolveFarm(
      run.farm_id,
      tenantId,
      user?.userType,
    );
    return this.forecast.withFarmScope(farmId, companyId, async () => {
      const runLines = await this.db
        .select({
          run_line_id: schema.feedForecastRunLine.run_line_id,
          destination_location_id:
            schema.feedForecastRunLine.destination_location_id,
          item_id: schema.feedForecastRunLine.required_item_id,
          recommended_qty_kg: schema.feedForecastRunLine.recommended_qty_kg,
          shortage_date: schema.feedForecastRunLine.shortage_date,
          forecast_date: schema.feedForecastRunLine.forecast_date,
          opening_stock_kg: schema.feedForecastRunLine.opening_stock_kg,
          daily_demand_kg: schema.feedForecastRunLine.daily_demand_kg,
          provenance_snapshot: schema.feedForecastRunLine.provenance_snapshot,
        })
        .from(schema.feedForecastRunLine)
        .where(eq(schema.feedForecastRunLine.run_id, runId));
      const material = runLines.filter(
        (line) =>
          line.destination_location_id && Number(line.recommended_qty_kg) > 0,
      );
      if (!material.length)
        throw new BadRequestException(
          'This saved calculation has no feed shortage to requisition.',
        );
      const itemIds = [...new Set(material.map((line) => line.item_id))];
      const destinationIds = [
        ...new Set(material.map((line) => line.destination_location_id!)),
      ];
      const [items, destinations, existing] = await Promise.all([
        this.db
          .select({
            item_id: schema.itemMaster.item_id,
            item_code: schema.itemMaster.item_code,
            item_name: schema.itemMaster.item_name,
            item_type: schema.itemMaster.item_type,
            feed_form: schema.itemMaster.feed_form,
          })
          .from(schema.itemMaster)
          .where(inArray(schema.itemMaster.item_id, itemIds)),
        this.db
          .select({
            location_id: schema.locationMaster.location_id,
            location_code: schema.locationMaster.location_code,
            location_name: schema.locationMaster.location_name,
            location_type: schema.locationMaster.location_type,
            feed_in_bags: schema.locationMaster.feed_in_bags,
          })
          .from(schema.locationMaster)
          .where(
            and(
              eq(schema.locationMaster.tenant_id, tenantId),
              inArray(schema.locationMaster.location_id, destinationIds),
            ),
          ),
        this.db
          .select({ requisition_id: schema.requisition.requisition_id })
          .from(schema.requisition)
          .where(
            and(
              eq(schema.requisition.tenant_id, tenantId),
              eq(schema.requisition.feed_forecast_run_id, runId),
              isNull(schema.requisition.deleted_at),
            ),
          )
          .limit(1),
      ]);
      const itemOf = new Map(items.map((item) => [item.item_id, item]));
      const destinationOf = new Map(
        destinations.map((destination) => [
          destination.location_id,
          destination,
        ]),
      );
      const grouped = new Map<string, typeof material>();
      for (const line of material) {
        const key = lineKey(line.destination_location_id!, line.item_id);
        grouped.set(key, [...(grouped.get(key) ?? []), line]);
      }
      const config = run.config_snapshot as {
        values?: { requisitionDraftSettings?: Partial<FarmFeedSettings> };
      } | null;
      const effectiveSettings = {
        ...DEFAULT_FEED_SETTINGS,
        ...(config?.values?.requisitionDraftSettings ?? {}),
      };
      const draft = {
        runId: run.run_id,
        runCode: run.run_code,
        planningDate: run.planning_date,
        farmId,
        existingRequisitionId: existing[0]?.requisition_id ?? null,
        settings: effectiveSettings,
        lines: [...grouped.values()].map((lines) => {
          const first = lines[0];
          const item = itemOf.get(first.item_id);
          const destination = destinationOf.get(first.destination_location_id!);
          const shortage =
            lines
              .map((line) => line.shortage_date)
              .filter((date): date is string => !!date)
              .sort()[0] ?? run.to_date;
          const unroundedQuantity = Math.max(
            ...lines.map((line) => Number(line.recommended_qty_kg)),
          );
          const feedType: FeedType =
            (item ? resolveItemFeedForm(item) : null) ??
            (destination?.location_type === 'STORE' || destination?.feed_in_bags
              ? 'BAGGED'
              : 'BULK');
          const quantity = roundOrderKg(
            unroundedQuantity,
            feedType,
            effectiveSettings,
          );
          return {
            destination_location_id: first.destination_location_id!,
            destination_code: destination?.location_code ?? '',
            destination_name: destination?.location_name ?? '',
            item_id: first.item_id,
            item_code: item?.item_code ?? '',
            item_name: item?.item_name ?? '',
            recommended_qty_kg: quantity,
            quantity_kg: quantity,
            proposed_delivery_date: addDays(shortage, -2),
            /** The run-down this line answers: its unrounded need by its first shortage (requisitionCover). */
            need_kg: unroundedQuantity,
            shortage_date:
              lines
                .map((line) => line.shortage_date)
                .filter((date): date is string => !!date)
                .sort()[0] ?? null,
            feed_type: feedType,
            source_type:
              destination?.location_type === 'STORE' ? 'STORE' : 'SILO',
            run_line_ids: lines.map((line) => line.run_line_id),
            // Every run line of this silo and item, not only those short of feed: the balance and use are the day's.
            ...(() => {
              const evidence = runLineEvidence(
                runLines
                  .filter(
                    (line) =>
                      line.destination_location_id ===
                        first.destination_location_id &&
                      line.item_id === first.item_id,
                  )
                  .map((line) => ({
                    ...line,
                    forecast_date: String(line.forecast_date),
                  })),
                String(run.planning_date),
              );
              return {
                system_balance_kg: evidence.systemBalanceKg,
                daily_requirement_kg: evidence.dailyRequirementKg,
                days_remaining: evidence.daysRemaining,
                first_shortage_date: evidence.firstShortageDate,
                is_next_diet: evidence.isNextDiet,
                days_before_diet_change: evidence.daysBeforeDietChange,
                lifecycle_ref_id: evidence.lifecycleRefId,
              };
            })(),
          };
        }),
      };
      // Rishi, 31 Oct: a line another open requisition would already solve is not offered again, whichever run or
      // hand drafted that requisition. The run's own requisition is existingRequisitionId, handled by the caller.
      const open = await this.openFeedRequisitionLines(
        farmId,
        tenantId,
        draft.existingRequisitionId,
      );
      const counted = countedRequisitions(
        (
          run.output_snapshot as {
            display?: { sourceBalances?: unknown[] };
          } | null
        )?.display?.sourceBalances,
      );
      const covered: Array<{
        destination_code: string;
        item_name: string;
        covered_by: string[];
      }> = [];
      const lines = draft.lines.filter((line) => {
        const cover = requisitionCover(
          {
            destinationLocationId: line.destination_location_id,
            itemId: line.item_id,
            needKg: line.need_kg,
            shortageDate: line.shortage_date,
          },
          open,
          counted,
        );
        if (cover.covered)
          covered.push({
            destination_code: line.destination_code,
            item_name: line.item_name,
            covered_by: cover.by,
          });
        return !cover.covered;
      });
      return { ...draft, lines, covered_lines: covered };
    });
  }

  /**
   * A farm's open feed requisition lines (Rishi, 31 Oct): not deleted, rejected, cancelled or received — what
   * requisitionCover reads. `excludeRequisitionId` leaves out the one being asked about.
   */
  async openFeedRequisitionLines(
    farmId: string,
    tenantId: string,
    excludeRequisitionId?: string | null,
  ): Promise<OpenRequisitionLine[]> {
    const R = schema.requisition;
    const L = schema.requisitionLine;
    const rows = await this.db
      .select({
        requisition_id: R.requisition_id,
        req_no: R.req_no,
        status: R.status,
        approval_status: R.approval_status,
        document_status: R.document_status,
        destination_location_id: L.destination_location_id,
        item_id: L.item_id,
        quantity: L.quantity,
        proposed_delivery_date: L.proposed_delivery_date,
      })
      .from(R)
      .innerJoin(L, eq(L.requisition_id, R.requisition_id))
      .where(
        and(
          eq(R.tenant_id, tenantId),
          eq(R.farm_id, farmId),
          eq(R.doc_type, FEED_DOC_TYPE),
          isNull(R.deleted_at),
        ),
      );
    const closed = new Set(['REJECTED', 'CANCELLED', 'CLOSED', 'RECEIVED']);
    return rows
      .filter((r) => r.requisition_id !== excludeRequisitionId)
      .filter(
        (r) =>
          !closed.has(String(r.status)) &&
          !closed.has(String(r.approval_status ?? '')) &&
          !closed.has(String(r.document_status ?? '')),
      )
      .map((r) => ({
        requisition_id: r.requisition_id,
        req_no: r.req_no,
        destination_location_id: r.destination_location_id,
        item_id: r.item_id,
        quantity: Number(r.quantity),
        proposed_delivery_date: r.proposed_delivery_date
          ? String(r.proposed_delivery_date).slice(0, 10)
          : null,
      }));
  }

  /** GET /feed-requisition/open-lines: a farm's open feed requisition lines, for the Calculation's own cover check. */
  async openLines(
    farmIdIn: string | undefined,
    tenantId: string,
    user: UserCtx,
  ) {
    const { farmId, companyId } = await this.forecast.resolveFarm(
      farmIdIn,
      tenantId,
      user?.userType,
    );
    return this.forecast.withFarmScope(farmId, companyId, () =>
      this.openFeedRequisitionLines(farmId, tenantId),
    );
  }

  async previewFromRun(runId: string, tenantId: string, user: UserCtx) {
    let draft = await this.savedRunDraft(runId, tenantId, user);
    // Rishi, 30 Oct: the form checks Requested Qty against the silo's capacity on the date picked, as
    // assertQuantityRules will on create — each silo's capacity and its projected stock on every forecast day.
    const { companyId } = await this.forecast.resolveFarm(
      draft.farmId,
      tenantId,
      user?.userType,
    );
    return this.forecast.withFarmScope(draft.farmId, companyId, async () => {
      // The Breed Lifecycle Row as the requisition document words it (lifecycleRefLabel).
      const lifecycleIds = [
        ...new Set(
          draft.lines
            .map((l) => l.lifecycle_ref_id)
            .filter((id): id is string => !!id),
        ),
      ];
      const lifecycle = schema.breedLifecycleStages;
      const labelRows = lifecycleIds.length
        ? await this.db
            .select({
              lifecycle_id: lifecycle.lifecycle_id,
              breed_code: schema.breedMaster.breed_code,
              stage_code: schema.stageMaster.stage_code,
              period_from: lifecycle.period_from,
              period_to: lifecycle.period_to,
              calc_unit: lifecycle.calc_unit,
            })
            .from(lifecycle)
            .leftJoin(
              schema.breedMaster,
              eq(schema.breedMaster.breed_id, lifecycle.breed_id),
            )
            .leftJoin(
              schema.stageMaster,
              eq(schema.stageMaster.stage_id, lifecycle.stage_id),
            )
            .where(
              and(
                eq(lifecycle.tenant_id, tenantId),
                inArray(lifecycle.lifecycle_id, lifecycleIds),
              ),
            )
        : [];
      const labelOf = new Map(
        labelRows.map((r) => [r.lifecycle_id, lifecycleRefLabel(r)]),
      );
      draft = {
        ...draft,
        lines: draft.lines.map((l) => ({
          ...l,
          lifecycle_ref_label: l.lifecycle_ref_id
            ? (labelOf.get(l.lifecycle_ref_id) ?? null)
            : null,
        })),
      };
      const destinations = await this.loadDestinations(
        draft.lines.map((l) => l.destination_location_id),
        tenantId,
      );
      const siloIds = [
        ...new Set(
          draft.lines
            .map((l) => l.destination_location_id)
            .filter((id) => destinations.get(id)?.locationType === 'SILO'),
        ),
      ];
      if (!siloIds.length) return draft;
      const clock = await this.forecast.farmToday(companyId, tenantId);
      const forecast = await this.forecast.computeForFarm(
        draft.farmId,
        companyId,
        tenantId,
        draftForecastRange(clock.today, undefined),
        clock,
      );
      const onHand = await this.siloFeed.currentItems(
        siloIds,
        companyId,
        tenantId,
      );
      // Every day a delivery can be dated for: today to 60 days on (the forecast horizon is 45).
      const dates = Array.from({ length: 61 }, (_, i) =>
        addDays(clock.today, i),
      );
      return {
        ...draft,
        lines: draft.lines.map((line) => {
          const dest = destinations.get(line.destination_location_id);
          if (dest?.locationType !== 'SILO') return line;
          const onHandKg =
            onHand.get(line.destination_location_id)?.on_hand_qty ?? 0;
          return {
            ...line,
            silo_capacity_kg: dest.capacityKg,
            silo_on_hand_kg: Math.max(0, onHandKg),
            // The silo's projected stock each morning (projectedSiloStockKg, as the create check reads it).
            silo_stock_by_date: Object.fromEntries(
              dates.map((date) => [
                date,
                projectedSiloStockKg(
                  forecast.sourceBalances,
                  line.destination_location_id,
                  date,
                  onHandKg,
                ),
              ]),
            ),
          };
        }),
      };
    });
  }

  async createFromRun(
    runId: string,
    dto: CreateFeedRequisitionFromRunDto,
    tenantId: string,
    user: UserCtx,
  ) {
    const preview = await this.savedRunDraft(runId, tenantId, user);
    if (preview.existingRequisitionId)
      throw new ConflictException(
        'This saved calculation already has a feed requisition.',
      );
    const expected = new Map(
      preview.lines.map((line) => [
        lineKey(line.destination_location_id, line.item_id),
        line,
      ]),
    );
    if (dto.lines.length !== expected.size)
      throw new BadRequestException(
        'The requisition lines must match the saved calculation.',
      );
    const received = new Set<string>();
    for (const line of dto.lines) {
      const key = lineKey(line.destination_location_id, line.item_id);
      if (!expected.has(key)) {
        throw new BadRequestException(
          'A requisition destination or feed item does not belong to the saved calculation.',
        );
      }
      if (received.has(key)) {
        throw new BadRequestException(
          'Each saved calculation line must appear exactly once.',
        );
      }
      received.add(key);
    }
    const { companyId } = await this.forecast.resolveFarm(
      preview.farmId,
      tenantId,
      user?.userType,
    );
    const farm = await this.loadFarm(preview.farmId, companyId, tenantId);
    const clock = await this.forecast.farmToday(companyId, tenantId);
    const settings = { ...DEFAULT_FEED_SETTINGS, ...(preview.settings ?? {}) };
    // The form showed the saved calculation's Bulk Order Multiple and bag size; the quantities are held to those.
    await this.forecast.withFarmScope(preview.farmId, companyId, () =>
      this.assertQuantityRules(
        dto.lines.map((line, i) => {
          const source = expected.get(
            lineKey(line.destination_location_id, line.item_id),
          )!;
          return {
            label: `Line ${(i + 1) * 10000}`,
            itemName: source.item_name,
            quantityKg: line.quantity_kg,
            feedType: source.feed_type as FeedType,
            destinationLocationId: line.destination_location_id,
            deliveryDate: line.proposed_delivery_date,
          };
        }),
        preview.farmId,
        companyId,
        tenantId,
        { settings },
      ),
    );
    const cycle = productionCycle(
      preview.planningDate,
      settings.productionWeekday,
    );
    let requisitionId = '';
    try {
      requisitionId = await withTenantTransaction(this.cls, async () => {
        await this.lockFarm(preview.farmId, tenantId);
        const [lockedRun] = await this.db
          .select({ run_id: schema.feedForecastRun.run_id })
          .from(schema.feedForecastRun)
          .where(
            and(
              eq(schema.feedForecastRun.run_id, runId),
              eq(schema.feedForecastRun.tenant_id, tenantId),
            ),
          )
          .limit(1)
          .for('update');
        if (!lockedRun)
          throw new NotFoundException(
            'Saved feed forecast calculation not found.',
          );
        const [duplicate] = await this.db
          .select({ requisition_id: schema.requisition.requisition_id })
          .from(schema.requisition)
          .where(
            and(
              eq(schema.requisition.tenant_id, tenantId),
              eq(schema.requisition.feed_forecast_run_id, runId),
              isNull(schema.requisition.deleted_at),
            ),
          )
          .limit(1)
          .for('update');
        if (duplicate)
          throw new ConflictException(
            'This saved calculation already has a feed requisition.',
          );
        const id = randomUUID();
        await this.db.insert(schema.requisition).values({
          requisition_id: id,
          tenant_id: tenantId,
          company_id: companyId,
          farm_id: preview.farmId,
          req_no: await this.nextReqNo(farm.code, tenantId, clock.today),
          doc_type: FEED_DOC_TYPE,
          status: 'DRAFT',
          approval_status: 'OPEN',
          document_status: 'OPEN',
          fulfilment_status: 'NOT_APPLICABLE',
          requisition_type: 'FEED_FORECAST',
          source: 'AUTO_FORECAST',
          purpose: 'INTERNAL_TRANSFER',
          supply_source: 'MILL',
          feed_forecast_run_id: runId,
          forecast_run_key: preview.runCode,
          requisition_date: clock.today,
          required_date: dto.lines
            .map((line) => line.proposed_delivery_date)
            .sort()[0],
          production_date: cycle.productionDate,
          submission_deadline: cycle.submissionDeadline,
          remarks: dto.remarks?.trim() || null,
          created_by: user?.userId ?? null,
          updated_by: user?.userId ?? null,
        });
        await this.db.insert(schema.requisitionLine).values(
          dto.lines.map((line, index) => {
            const source = expected.get(
              lineKey(line.destination_location_id, line.item_id),
            )!;
            return {
              line_id: randomUUID(),
              requisition_id: id,
              line_seq: (index + 1) * 10000,
              item_id: line.item_id,
              description: source.item_name.slice(0, 200),
              quantity: String(line.quantity_kg),
              uom: 'KG',
              destination_location_id: line.destination_location_id,
              source_type: source.source_type,
              feed_type: source.feed_type,
              recommended_qty_kg: String(source.recommended_qty_kg),
              recommended_delivery_date: source.proposed_delivery_date,
              proposed_delivery_date: line.proposed_delivery_date,
              priority_no: line.priority_no ?? null,
              // The forecast figures the saved run held for this line (runLineEvidence).
              system_balance_kg: dec(source.system_balance_kg),
              daily_requirement_kg: dec(source.daily_requirement_kg),
              days_remaining: dec(source.days_remaining),
              first_shortage_date: source.first_shortage_date,
              is_next_diet: source.is_next_diet,
              days_before_diet_change: source.days_before_diet_change,
              lifecycle_ref_id: source.lifecycle_ref_id,
              quantity_edited:
                Math.abs(line.quantity_kg - source.recommended_qty_kg) > 1e-6,
              bag_count: bagCountFor(
                line.quantity_kg,
                source.feed_type as FeedType,
                settings,
              ),
              feed_forecast_run_line_ids: source.run_line_ids,
            };
          }),
        );
        return id;
      });
    } catch (error) {
      if (isDuplicateEntry(error))
        throw new ConflictException(
          'This saved calculation already has a feed requisition.',
        );
      throw error;
    }
    return this.forecast.withFarmScope(preview.farmId, companyId, () =>
      this.readView(requisitionId, tenantId, user),
    );
  }

  async autoDraft(
    dto: AutoDraftFeedRequisitionDto,
    tenantId: string,
    user: UserCtx,
  ) {
    const { farmId, companyId } = await this.forecast.resolveFarm(
      dto.farmId,
      tenantId,
      user?.userType,
    );
    // D16: the forecast plans from today in the farm's time zone, so `to` is held to the same day —
    // and the clock is handed on (M6) so the forecast plans on exactly the day `to` was checked against.
    const clock = await this.forecast.farmToday(companyId, tenantId);
    const { today } = clock;
    if (
      dto.to &&
      (dto.to < today || diffDaysIso(today, dto.to) > MAX_SPAN_DAYS)
    ) {
      throw new BadRequestException(
        `to must be between today and ${MAX_SPAN_DAYS} days ahead.`,
      );
    }
    const outcome = await this.forecast.withFarmScope(
      farmId,
      companyId,
      async () => {
        const forecast = await this.forecast.computeForFarm(
          farmId,
          companyId,
          tenantId,
          draftForecastRange(today, dto.to),
          clock,
        );
        const farm = await this.loadFarm(farmId, companyId, tenantId);
        const destinations = await this.loadDestinations(
          forecast.sources.map((s) => s.locationId),
          tenantId,
        );
        // Task 3 carry: recommendLines synthesizes a destination it is not
        // handed, with no low level — a silo at its low level would then draft
        // as an ordinary line and the requisition lose CRITICAL_FIRST_PRIORITY
        // without a trace. Every source is a silo or store the forecast just
        // read, so a missing one is a broken invariant, not something to draft around.
        const orphan = forecast.sources.find(
          (s) => !destinations.has(s.locationId),
        );
        if (orphan) {
          throw new InternalServerErrorException(
            `Feed source ${orphan.sourceCode} has no location record; the draft was not written.`,
          );
        }
        // Plan R (Ruling I4) — intended changes to Plan B's drafts: the need is the forecast's shortfall to the
        // low level with booked transfers counted (D19/Q3), the line is dated Required On (Q4), priority follows
        // D19's run-down, and System Balance / the low-level test read the ledger now, as FEED_BELOW_L1 does.
        const currentBalanceKg = await this.currentBalances(
          forecast.sources,
          companyId,
          tenantId,
        );
        const wanted = recommendLines({
          planningDate: forecast.planningDate,
          to: forecast.to,
          sources: forecast.sources,
          destinations,
          settings: farm.settings,
          currentBalanceKg,
          itemForms: await this.loadItemForms(
            forecast.sources.map((x) => x.itemId),
            tenantId,
          ),
        });
        const cycle = productionCycle(
          forecast.planningDate,
          farm.settings.productionWeekday,
        );
        // B1: per (silo, item) order line, which batches in which houses it is for.
        const breakdown = buildLineBreakdown(
          forecast.daily ?? [],
          forecast.planningDate,
          forecast.to,
        );
        let persistedRun = await this.matchingPersistedRun(
          forecast,
          farm.settings,
          wanted,
          farmId,
          companyId,
          tenantId,
        );
        // Engine Step 9 "Preserve run ID": a draft cites a saved run. With none that matches this window, save one
        // (the run service's own transaction, so before ours: a failed save leaves no half-written draft) and look
        // again; the same lookup then also reuses it on a rerun over unchanged inputs instead of piling up duplicates.
        if (!persistedRun && wanted.length) {
          await this.forecast.saveRun(
            {
              farmId,
              planningDate: forecast.planningDate,
              view: 'CUSTOM',
              from: forecast.from ?? forecast.planningDate,
              to: forecast.to,
            },
            tenantId,
            user,
          );
          persistedRun = await this.matchingPersistedRun(
            forecast,
            farm.settings,
            wanted,
            farmId,
            companyId,
            tenantId,
          );
        }

        return this.numbered(() =>
          withTenantTransaction(this.cls, async () => {
            await this.lockFarm(farmId, tenantId);
            const cycleRows = await this.lockCycle(
              farmId,
              tenantId,
              cycle.submissionDeadline,
            );
            const draft = cycleRows.find(
              (r) =>
                r.status === 'AUTO_DRAFT' &&
                r.requisition_type === 'FEED_FORECAST',
            );
            const otherIds = cycleRows
              .filter((r) => r !== draft)
              .map((r) => r.requisition_id);

            const covered = new Set<string>();
            if (otherIds.length) {
              const otherLines = await this.db
                .select({
                  dest: schema.requisitionLine.destination_location_id,
                  item: schema.requisitionLine.item_id,
                })
                .from(schema.requisitionLine)
                .where(
                  inArray(schema.requisitionLine.requisition_id, otherIds),
                );
              for (const l of otherLines)
                if (l.dest && l.item) covered.add(lineKey(l.dest, l.item));
            }

            const existing = draft
              ? await this.db
                  .select({
                    line_id: schema.requisitionLine.line_id,
                    line_seq: schema.requisitionLine.line_seq,
                    dest: schema.requisitionLine.destination_location_id,
                    item: schema.requisitionLine.item_id,
                    quantity: schema.requisitionLine.quantity,
                    recommended: schema.requisitionLine.recommended_qty_kg,
                    edited: schema.requisitionLine.quantity_edited,
                    recommended_date:
                      schema.requisitionLine.recommended_delivery_date,
                    proposed_date:
                      schema.requisitionLine.proposed_delivery_date,
                  })
                  .from(schema.requisitionLine)
                  .where(
                    eq(
                      schema.requisitionLine.requisition_id,
                      draft.requisition_id,
                    ),
                  )
              : [];
            const plan = planDraftUpsert(
              existing
                .filter((l) => l.dest && l.item)
                .map((l) => ({
                  lineId: l.line_id,
                  key: lineKey(l.dest!, l.item!),
                  quantityKg: Number(l.quantity),
                  recommendedQtyKg:
                    l.recommended == null ? null : Number(l.recommended),
                  quantityEdited: !!l.edited,
                  recommendedDeliveryDate: l.recommended_date ?? null,
                  proposedDeliveryDate: l.proposed_date ?? null,
                })),
              covered,
              wanted,
            );

            // A farm-edited line retained outside the current forecast cannot be
            // explained by the current run. In that mixed case detach the entire
            // editable document rather than link only some lines to its header.
            const draftRun = plan.keep.length ? null : persistedRun;
            const runKey = draftRun?.runCode ?? runKeyFor(farm.code);
            const runLinesFor = (line: DraftLine) =>
              draftRun?.linesBySource.get(
                lineKey(line.destinationLocationId, line.itemId),
              ) ?? null;

            const drafted = [...plan.insert, ...plan.update.map((u) => u.line)];
            const header = {
              // A rerun that drafts nothing new but keeps the farm's own lines leaves
              // the required date as it was rather than blanking it.
              ...(drafted.length
                ? {
                    required_date:
                      [
                        ...plan.insert.map((l) => l.proposedDeliveryDate),
                        ...plan.update.map((u) =>
                          u.keepDeliveryDate
                            ? u.priorProposedDeliveryDate!
                            : u.line.proposedDeliveryDate,
                        ),
                      ].sort()[0] ?? null,
                  }
                : {}),
              forecast_run_key: runKey,
              feed_forecast_run_id: draftRun?.runId ?? null,
              production_date: cycle.productionDate,
              submission_deadline: cycle.submissionDeadline,
              updated_by: user?.userId ?? null,
            };

            if (!draft) {
              if (!plan.insert.length)
                return {
                  requisitionId: null as string | null,
                  created: false,
                  linesDrafted: 0,
                };
              const requisitionId = randomUUID();
              await this.db.insert(schema.requisition).values({
                requisition_id: requisitionId,
                tenant_id: tenantId,
                company_id: companyId,
                farm_id: farmId,
                req_no: await this.nextReqNo(farm.code, tenantId, today),
                doc_type: FEED_DOC_TYPE,
                status: 'AUTO_DRAFT',
                requisition_type: 'FEED_FORECAST',
                source: 'AUTO_FORECAST',
                purpose: 'INTERNAL_TRANSFER',
                supply_source: 'MILL',
                requisition_date: today, // Req. §1 row 6
                created_by: user?.userId ?? null,
                ...header,
              });
              const inserted = plan.insert.map((line, i) => ({
                // By position in what is actually inserted: a line dropped as already covered must not leave 20000 as a first number.
                line_id: randomUUID(),
                requisition_id: requisitionId,
                line_seq: (i + 1) * 10000,
                quantity: String(line.recommendedQtyKg),
                quantity_edited: false,
                ...this.lineValues(line, runLinesFor(line)),
              }));
              await this.db.insert(schema.requisitionLine).values(inserted);
              for (const [i, line] of plan.insert.entries())
                await this.writeBreakdown(
                  inserted[i].line_id,
                  breakdown.get(line.key),
                );
              return {
                requisitionId,
                created: true,
                linesDrafted: plan.insert.length,
              };
            }

            if (plan.remove.length) {
              await this.db
                .delete(schema.requisitionLine)
                .where(inArray(schema.requisitionLine.line_id, plan.remove));
            }
            for (const u of plan.update) {
              const { proposed_delivery_date: draftedDate, ...refreshed } =
                this.lineValues(u.line, runLinesFor(u.line));
              await this.db
                .update(schema.requisitionLine)
                .set({
                  ...refreshed,
                  // Req. row 29: a date the farm moved is not written back; only the recommendation beside it is refreshed.
                  ...(u.keepDeliveryDate
                    ? {}
                    : { proposed_delivery_date: draftedDate }),
                  // line_seq is deliberately NOT written here. It is user-visible (requisitions-panel.tsx,
                  // requisition-approval-detail.tsx) and requisition_line carries no unique index on it, so
                  // renumbering an already-drafted matched line to its current draft-order position on every
                  // rerun would both move a number someone already saw and risk two live lines sharing one once
                  // an insert below picks a number a concurrent-looking update also claims. Sparse 10000-stepping
                  // exists precisely so an existing line's identity is stable and new lines slot in between
                  // (Requisition §1 row 42) — a matched line keeps the line_seq it already has.
                  // M9: an edited line keeps the farm's quantity (and its flag); only
                  // the snapshot and the recommendation beside it are refreshed.
                  ...(u.keepQuantity
                    ? {
                        bag_count: bagCountFor(
                          u.priorQuantityKg,
                          u.line.feedType,
                          farm.settings,
                        ),
                      }
                    : { quantity: String(u.line.recommendedQtyKg) }),
                  // Engine Step 8: the capacity warning follows the quantity that will actually be delivered.
                  exceeds_silo_capacity: exceedsCapacity(
                    u.keepQuantity
                      ? u.priorQuantityKg
                      : u.line.recommendedQtyKg,
                    u.line.deliveryDayOpeningKg,
                    u.line.capacityKg,
                  ),
                })
                .where(eq(schema.requisitionLine.line_id, u.lineId));
              // B1: a rerun replaces the matched line's breakdown with this forecast's.
              await this.db
                .delete(schema.requisitionLineBatch)
                .where(eq(schema.requisitionLineBatch.line_id, u.lineId));
              await this.writeBreakdown(u.lineId, breakdown.get(u.line.key));
            }
            if (plan.insert.length) {
              // Three feed writers of line_seq (this one, the fresh draft above, and manual createManual) share the
              // same 10000-step convention (Requisition §1 row 42). `existing` already carries every currently
              // persisted line's real line_seq (matched, kept and about-to-be-removed alike — the update loop above
              // never changes it), so a plain max over it is enough to place an appended line after everything
              // already on the requisition. Without the *10000 step a second append after a 10000/20000 first draft
              // landed on 20001, 20002 — in sequence, but off the NAV-style convention every other line follows.
              const maxSeq = Math.max(0, ...existing.map((l) => l.line_seq));
              const appended = plan.insert.map((line, i) => ({
                line_id: randomUUID(),
                requisition_id: draft.requisition_id,
                line_seq: maxSeq + (i + 1) * 10000,
                quantity: String(line.recommendedQtyKg),
                quantity_edited: false,
                ...this.lineValues(line, runLinesFor(line)),
              }));
              await this.db.insert(schema.requisitionLine).values(appended);
              for (const [i, line] of plan.insert.entries())
                await this.writeBreakdown(
                  appended[i].line_id,
                  breakdown.get(line.key),
                );
            }
            // A kept edited line has no current forecast source. Once the header
            // advances (or detaches) it must not retain provenance from an older
            // run, which would make the header and line contradict one another.
            for (const keptLineId of plan.keep) {
              await this.db
                .update(schema.requisitionLine)
                .set({ feed_forecast_run_line_ids: null })
                .where(eq(schema.requisitionLine.line_id, keptLineId));
            }
            if (!drafted.length && !plan.keep.length) {
              // Nothing is needed any more and the farm kept nothing: the draft goes, rather than lingering empty.
              await this.db
                .update(schema.requisition)
                .set({ deleted_at: nowTs(), updated_by: user?.userId ?? null })
                .where(
                  eq(schema.requisition.requisition_id, draft.requisition_id),
                );
              return {
                requisitionId: null as string | null,
                created: false,
                linesDrafted: 0,
              };
            }
            await this.db
              .update(schema.requisition)
              .set(header)
              .where(
                eq(schema.requisition.requisition_id, draft.requisition_id),
              );
            return {
              requisitionId: draft.requisition_id as string | null,
              created: false,
              linesDrafted: drafted.length,
            };
          }),
        );
      },
    );

    // Checkpoint 20: the draft's deadline reminders start from here. Only now,
    // after the transaction committed — inside it the evaluator skips itself
    // (it must not read figures that may yet roll back) — and it never throws.
    await this.feedAlerts.evaluateFarmSafely(farmId, companyId, tenantId);
    const requisition = outcome.requisitionId
      ? await this.forecast.withFarmScope(farmId, companyId, () =>
          this.readView(outcome.requisitionId!, tenantId),
        )
      : null;
    // Requisition row 80 (W5A): tell the Farm Manager a draft was created or refreshed. One open notice per requisition,
    // so a rerun that only refreshes the same draft raises nothing new; it closes when the draft is submitted.
    if (outcome.requisitionId && outcome.linesDrafted > 0) {
      const reqNo = (requisition as any)?.req_no ?? 'A feed requisition';
      await this.feedAlerts.raiseEventSafely(
        { farmId, companyId, tenantId },
        {
          eventType: 'AUTO_DRAFTED',
          subjectType: 'REQUISITION',
          subjectId: outcome.requisitionId,
          observedValue: outcome.linesDrafted,
          title: `Requisition auto-drafted: ${reqNo}`,
          message: `${reqNo} was ${outcome.created ? 'drafted' : 'updated'} from the feed forecast with ${outcome.linesDrafted} line${outcome.linesDrafted === 1 ? '' : 's'}. Review and submit it before the submission deadline.`,
        },
      );
    }
    return { ...outcome, requisition };
  }

  /**
   * What the New requisition dialog offers (F3, review I3). It used to read
   * GET /location and GET /item, which are Master Data routes under the
   * master scope: in the tenant-wide workspace those answer with the tenant
   * templates or with nothing, and a farm login holds no Master Data grant at
   * all — while the same screen lists the farm quite happily. These options
   * follow the module's own rule instead: resolveFarm decides the farm, and
   * what comes back is that farm's active silos and stores and its company's
   * active feed items.
   */
  async options(farmIdIn: string | undefined, tenantId: string, user: UserCtx) {
    const { farmId, companyId } = await this.forecast.resolveFarm(
      farmIdIn,
      tenantId,
      user?.userType,
    );
    return this.forecast.withFarmScope(farmId, companyId, async () => {
      const destinations = await this.db
        .select({
          location_id: schema.locationMaster.location_id,
          location_code: schema.locationMaster.location_code,
          location_name: schema.locationMaster.location_name,
          location_type: schema.locationMaster.location_type,
          feed_in_bags: schema.locationMaster.feed_in_bags,
        })
        .from(schema.locationMaster)
        .where(
          and(
            eq(schema.locationMaster.tenant_id, tenantId),
            eq(schema.locationMaster.company_id, companyId),
            eq(schema.locationMaster.farm_id, farmId),
            inArray(schema.locationMaster.location_type, ['SILO', 'STORE']),
            eq(schema.locationMaster.is_active, true),
            isNull(schema.locationMaster.deleted_at),
          ),
        );
      const items = await this.db
        .select({
          item_id: schema.itemMaster.item_id,
          item_code: schema.itemMaster.item_code,
          item_name: schema.itemMaster.item_name,
          uom_primary: schema.itemMaster.uom_primary,
          item_type: schema.itemMaster.item_type,
          feed_form: schema.itemMaster.feed_form,
        })
        .from(schema.itemMaster)
        .where(this.feedItemConditions(tenantId, companyId));
      const byCode = (
        a: { location_code: string },
        b: { location_code: string },
      ) => a.location_code.localeCompare(b.location_code);
      return {
        farmId,
        companyId,
        // feed_in_bags (null = not set) lets the New dialog apply feedTypeOf's rule exactly.
        destinations: destinations
          .map((d) => ({ ...d, feed_in_bags: d.feed_in_bags ?? null }))
          .sort(byCode),
        items: [...items].sort((a, b) =>
          a.item_code.localeCompare(b.item_code),
        ),
      };
    });
  }

  /** Bulk/Bagged of each item (feed_form first, then its type code); items that state none are left out. */
  private async loadItemForms(
    itemIds: string[],
    tenantId: string,
  ): Promise<Map<string, FeedType>> {
    const ids = [...new Set(itemIds)];
    const out = new Map<string, FeedType>();
    if (!ids.length) return out;
    const rows = await this.db
      .select({
        item_id: schema.itemMaster.item_id,
        item_type: schema.itemMaster.item_type,
        feed_form: schema.itemMaster.feed_form,
      })
      .from(schema.itemMaster)
      .where(
        and(
          eq(schema.itemMaster.tenant_id, tenantId),
          inArray(schema.itemMaster.item_id, ids),
        ),
      );
    for (const row of rows) {
      const form = resolveItemFeedForm(row);
      if (form) out.set(row.item_id, form);
    }
    return out;
  }

  /**
   * An item a feed requisition may name: this company's own, of a FEED kind,
   * live. "Of a FEED kind" rather than item_type = 'FEED' because a tenant
   * names its own item types — Porta Farm's is "FEED-001" (item kinds, 29 Sep),
   * and on that tenant this condition matched nothing at all.
   */
  private feedItemConditions(tenantId: string, companyId: string): SQL {
    return and(
      eq(schema.itemMaster.tenant_id, tenantId),
      eq(schema.itemMaster.company_id, companyId),
      itemKindCondition('FEED', tenantId, companyId), // this path already knows its company
      eq(schema.itemMaster.is_active, true),
      eq(schema.itemMaster.is_blocked, false),
      isNull(schema.itemMaster.deleted_at),
    )!;
  }

  private async activeReason(
    reasonId: string,
    companyId: string,
    tenantId: string,
  ) {
    const [reason] = await this.db
      .select({
        reason_id: schema.reasonMaster.reason_id,
        reason_code: schema.reasonMaster.reason_code,
        reason_name: schema.reasonMaster.reason_name,
      })
      .from(schema.reasonMaster)
      .where(
        and(
          eq(schema.reasonMaster.reason_id, reasonId),
          eq(schema.reasonMaster.tenant_id, tenantId),
          eq(schema.reasonMaster.company_id, companyId),
          eq(schema.reasonMaster.is_active, true),
          isNull(schema.reasonMaster.deleted_at),
        ),
      )
      .limit(1);
    if (!reason)
      throw new BadRequestException(
        `Reason ${reasonId} is not an active Reason Master record of this company.`,
      );
    return {
      ...reason,
      label: `${reason.reason_code} — ${reason.reason_name}`,
    };
  }

  async createManual(
    dto: CreateManualFeedRequisitionDto,
    tenantId: string,
    user: UserCtx,
  ) {
    const { farmId, companyId } = await this.forecast.resolveFarm(
      dto.farmId,
      tenantId,
      user?.userType,
    );
    const requisitionId = await this.forecast.withFarmScope(
      farmId,
      companyId,
      async () => {
        const farm = await this.loadFarm(farmId, companyId, tenantId);
        const destinations = await this.loadDestinations(
          dto.lines.map((l) => l.destination_location_id),
          tenantId,
        );
        const seen = new Set<string>();
        for (const line of dto.lines) {
          const dest = destinations.get(line.destination_location_id);
          if (
            !dest ||
            dest.farmId !== farmId ||
            !dest.isActive ||
            !['SILO', 'STORE'].includes(dest.rawType)
          ) {
            throw new BadRequestException(
              `Destination ${dest?.code ?? line.destination_location_id} must be an active silo or store of farm ${farm.code}.`,
            );
          }
          // Requisition §1 row 9: one line per silo per feed item.
          const key = lineKey(line.destination_location_id, line.item_id);
          if (seen.has(key))
            throw new BadRequestException(
              `Destination ${dest.code} has the same feed item on two lines.`,
            );
          seen.add(key);
        }
        const itemIds = [...new Set(dto.lines.map((l) => l.item_id))];
        // F3: the tenant alone is not a boundary — another company's item, a
        // tenant template, a medicine or a blocked item was accepted here, and
        // its name copied onto the line. The options endpoint offers exactly
        // this set.
        const items = await this.db
          .select({
            item_id: schema.itemMaster.item_id,
            item_name: schema.itemMaster.item_name,
            item_type: schema.itemMaster.item_type,
            feed_form: schema.itemMaster.feed_form,
          })
          .from(schema.itemMaster)
          .where(
            and(
              this.feedItemConditions(tenantId, companyId),
              inArray(schema.itemMaster.item_id, itemIds),
            ),
          );
        const nameOf = new Map(items.map((i) => [i.item_id, i.item_name]));
        const formOf = new Map(
          items.map((i) => [i.item_id, resolveItemFeedForm(i)]),
        );
        const missing = itemIds.find((id) => !nameOf.has(id));
        if (missing)
          throw new BadRequestException(
            `Feed item ${missing} is not an active feed item of this company.`,
          );
        const reasonOf = new Map<
          number,
          { reason_id: string; label: string }
        >();
        for (const [i, line] of dto.lines.entries()) {
          if (line.reason_id)
            reasonOf.set(
              i,
              await this.activeReason(line.reason_id, companyId, tenantId),
            );
        }

        // D16: the requisition cycle is dated by the farm's day, the same one the forecast plans from.
        const clock = await this.forecast.farmToday(companyId, tenantId);
        const manualToday = clock.today;
        const reqDate = dto.requisition_date ?? manualToday;
        // §6a / Req. row 13 and checkpoint 4 for a manual line — the same two rules an edited line meets
        // (lineChangeProblems), with the requirement read from the forecast's demand at that destination.
        // Task 9 had explicitly exempted a manual line ("nothing to differ from"): either entry point
        // could order any feed into any silo unchallenged. The forecast is the only source of the
        // requirement here (no second calculation of it).
        const demand = await this.forecast.computeForFarm(
          farmId,
          companyId,
          tenantId,
          draftForecastRange(clock.today, undefined),
          clock,
        );
        const siloIds = dto.lines
          .map((l) => l.destination_location_id)
          .filter((id) => destinations.get(id)?.locationType === 'SILO');
        const held = siloIds.length
          ? await this.siloFeed.currentItems(siloIds, companyId, tenantId)
          : new Map();
        const exceptionOf = new Map<number, string>();
        dto.lines.forEach((line, i) => {
          const dest = destinations.get(line.destination_location_id)!;
          const resident = held.get(line.destination_location_id) ?? null;
          const requiredItemId = requiredItemForManualLine(
            demand.sources,
            line.destination_location_id,
            line.item_id,
          );
          const problems = lineChangeProblems({
            requiredItemId,
            itemId: line.item_id,
            exceptionReason:
              reasonOf.get(i)?.label ?? line.exception_reason?.trim() ?? null,
            destination: {
              locationType: dest.locationType,
              heldItemId: resident?.item_id ?? null,
              heldBalanceKg: resident?.on_hand_qty ?? 0,
            },
          });
          if (problems.length)
            throw new BadRequestException(
              problems.map((p) => `Line ${i + 1}: ${p}`).join(' '),
            );
          if (requiredItemId !== null && requiredItemId !== line.item_id)
            exceptionOf.set(
              i,
              reasonOf.get(i)?.label ?? line.exception_reason!.trim(),
            );
        });
        // A manual request has the same evidence columns as an event-created
        // request. The four entered values remain authoritative, while the
        // current forecast supplies a read-only snapshot wherever the selected
        // destination/item has calculable demand.
        const currentBalanceKg = await this.currentBalances(
          demand.sources,
          companyId,
          tenantId,
        );
        const selectedKeys = new Set(
          dto.lines.map((line) =>
            lineKey(line.destination_location_id, line.item_id),
          ),
        );
        const manualEvidence = recommendLines({
          planningDate: demand.planningDate,
          to: demand.to,
          sources: demand.sources,
          destinations,
          settings: farm.settings,
          currentBalanceKg,
          itemForms: await this.loadItemForms(
            demand.sources.map((x) => x.itemId),
            tenantId,
          ),
          includeZeroNeed: true,
        }).filter((line) => selectedKeys.has(line.key));
        const evidenceOf = new Map(
          manualEvidence.map((line) => [line.key, line]),
        );
        const cycle = productionCycle(reqDate, farm.settings.productionWeekday);
        const [requester] = user?.userId
          ? await this.db
              .select({
                full_name: schema.userMaster.full_name,
                department_id: schema.userMaster.department_id,
              })
              .from(schema.userMaster)
              .where(
                and(
                  eq(schema.userMaster.user_id, user.userId),
                  eq(schema.userMaster.tenant_id, tenantId),
                ),
              )
              .limit(1)
          : [];
        await this.assertQuantityRules(
          dto.lines.map((line, i) => ({
            label: `Line ${(i + 1) * 10000}`,
            itemName: nameOf.get(line.item_id) ?? '',
            quantityKg: line.quantity_kg,
            feedType: feedTypeOf(
              destinations.get(line.destination_location_id)!,
              formOf.get(line.item_id),
            ),
            destinationLocationId: line.destination_location_id,
            deliveryDate: line.proposed_delivery_date,
          })),
          farmId,
          companyId,
          tenantId,
          {
            settings: farm.settings,
            destinations,
            sourceBalances: demand.sourceBalances ?? [],
            onHandKg: new Map(
              [...held].map(([id, r]) => [id, r?.on_hand_qty ?? 0]),
            ),
          },
        );
        return this.numbered(() =>
          withTenantTransaction(this.cls, async () => {
            await this.lockFarm(farmId, tenantId);
            await this.supersedeCoverage(
              dto.lines,
              destinations,
              nameOf,
              farmId,
              tenantId,
              cycle.submissionDeadline,
              user,
            );
            const id = randomUUID();
            await this.db.insert(schema.requisition).values({
              requisition_id: id,
              tenant_id: tenantId,
              company_id: companyId,
              farm_id: farmId,
              req_no: await this.nextReqNo(farm.code, tenantId, reqDate),
              doc_type: FEED_DOC_TYPE,
              status: 'DRAFT',
              requisition_type: 'MANUAL',
              source: 'MANUAL_ENTRY',
              purpose: 'INTERNAL_TRANSFER',
              supply_source: 'MILL',
              remarks: dto.remarks?.trim() || null,
              requisition_date: reqDate, // Req. §1 row 6
              required_date: dto.lines
                .map((l) => l.proposed_delivery_date)
                .sort()[0],
              production_date: cycle.productionDate,
              submission_deadline: cycle.submissionDeadline,
              requester_user_id: user?.userId ?? null,
              requester_name: requester?.full_name ?? null,
              requester_department_id: requester?.department_id ?? null,
              created_by: user?.userId ?? null,
              updated_by: user?.userId ?? null,
            });
            await this.db.insert(schema.requisitionLine).values(
              dto.lines.map((line, i) => {
                const dest = destinations.get(line.destination_location_id)!;
                const feedType: FeedType = feedTypeOf(
                  dest,
                  formOf.get(line.item_id),
                );
                const evidence = evidenceOf.get(
                  lineKey(line.destination_location_id, line.item_id),
                );
                return {
                  ...(evidence ? this.lineValues(evidence, null) : {}),
                  requisition_id: id,
                  // Requisition §1 row 42: the same NAV-style 10000-step convention the auto-drafted lines use.
                  line_seq: (i + 1) * 10000,
                  item_id: line.item_id,
                  reason_id: reasonOf.get(i)?.reason_id ?? null,
                  // Stored exactly as the edit path stores it (changeLineTarget): an exception reason
                  // (exception_reason is non-empty here — lineChangeProblems already refused the line
                  // otherwise), or the item's own name.
                  description: (exceptionOf.has(i)
                    ? `${EXCEPTION_PREFIX}${exceptionOf.get(i)}`
                    : (nameOf.get(line.item_id) ?? '')
                  ).slice(0, 200),
                  quantity: String(line.quantity_kg),
                  uom: 'KG',
                  destination_location_id: line.destination_location_id,
                  source_type: dest.locationType,
                  feed_type: feedType,
                  bag_count: bagCountFor(
                    line.quantity_kg,
                    feedType,
                    farm.settings,
                  ),
                  proposed_delivery_date: line.proposed_delivery_date,
                  // The farm's order for the mill (Rishi, 2 Nov), as the from-calculation form stores it.
                  priority_no: line.priority_no ?? null,
                  quantity_edited: true,
                };
              }),
            );
            return id;
          }),
        );
      },
    );
    // After commit, as autoDraft: a manual requisition also counts for the deadline reminders.
    await this.feedAlerts.evaluateFarmSafely(farmId, companyId, tenantId);
    return this.forecast.withFarmScope(farmId, companyId, () =>
      this.readView(requisitionId, tenantId),
    );
  }

  /**
   * Requisition §1 row 9 across requisitions: one line per silo per feed item
   * in a cycle. Called under the farm lock, before the manual requisition is
   * written. A (destination, item) already on a requisition the farm or an
   * approver has acted on — another manual one, one pending or approved, or
   * an auto-draft line whose quantity the farm made its own — is refused
   * with 409. One covered only by an untouched AUTO_DRAFT line is the
   * system's suggestion, which the manual line supersedes: that line is
   * removed, and a draft left with no lines goes with it, as a rerun that
   * drafts nothing removes it.
   */
  private async supersedeCoverage(
    lines: CreateManualFeedRequisitionDto['lines'],
    destinations: Map<string, Destination>,
    nameOf: Map<string, string>,
    farmId: string,
    tenantId: string,
    submissionDeadline: string,
    user: UserCtx,
  ): Promise<void> {
    const cycleRows = await this.lockCycle(
      farmId,
      tenantId,
      submissionDeadline,
    );
    if (!cycleRows.length) return;
    const byId = new Map(cycleRows.map((r) => [r.requisition_id, r]));
    const existing = await this.db
      .select({
        line_id: schema.requisitionLine.line_id,
        requisition_id: schema.requisitionLine.requisition_id,
        dest: schema.requisitionLine.destination_location_id,
        item: schema.requisitionLine.item_id,
        quantity: schema.requisitionLine.quantity,
        recommended: schema.requisitionLine.recommended_qty_kg,
        edited: schema.requisitionLine.quantity_edited,
      })
      .from(schema.requisitionLine)
      .where(inArray(schema.requisitionLine.requisition_id, [...byId.keys()]));
    const wanted = new Set(
      lines.map((l) => lineKey(l.destination_location_id, l.item_id)),
    );
    const superseded: typeof existing = [];
    for (const line of existing) {
      if (
        !line.dest ||
        !line.item ||
        !wanted.has(lineKey(line.dest, line.item))
      )
        continue;
      const req = byId.get(line.requisition_id)!;
      const untouchedSuggestion =
        req.status === 'AUTO_DRAFT' &&
        req.requisition_type === 'FEED_FORECAST' &&
        !wasEdited({
          quantityKg: Number(line.quantity),
          recommendedQtyKg:
            line.recommended == null ? null : Number(line.recommended),
          quantityEdited: !!line.edited,
        });
      if (!untouchedSuggestion) {
        throw new ConflictException(
          `${destinations.get(line.dest)?.code ?? line.dest} already has ${nameOf.get(line.item) ?? line.item} on requisition ${req.req_no} (${req.status}) this cycle — change that line instead.`,
        );
      }
      superseded.push(line);
    }
    if (!superseded.length) return;
    await this.db.delete(schema.requisitionLine).where(
      inArray(
        schema.requisitionLine.line_id,
        superseded.map((l) => l.line_id),
      ),
    );
    for (const draftId of new Set(superseded.map((l) => l.requisition_id))) {
      const left = existing.filter(
        (l) => l.requisition_id === draftId && !superseded.includes(l),
      );
      if (!left.length) {
        await this.db
          .update(schema.requisition)
          .set({ deleted_at: nowTs(), updated_by: user?.userId ?? null })
          .where(eq(schema.requisition.requisition_id, draftId));
      }
    }
  }

  async findAll(
    query: QueryFeedRequisitionDto,
    tenantId: string,
    user: UserCtx,
  ) {
    const scope = farmScope(this.cls);
    const allFarms = !query.farmId && !isFarmBoundUserType(user?.userType);
    const selected =
      allFarms && typeof (this.forecast as any).listFarms === 'function'
        ? await this.forecast.listFarms(tenantId, user?.userType)
        : [
            await this.forecast.resolveFarm(
              query.farmId,
              tenantId,
              user?.userType,
            ),
          ].map((farm) => ({ farmId: farm.farmId, companyId: farm.companyId }));
    const farmIds = selected.map((farm) => farm.farmId);
    const companyIds = [...new Set(selected.map((farm) => farm.companyId))];
    const conditions = [
      eq(schema.requisition.tenant_id, tenantId),
      inArray(schema.requisition.farm_id, farmIds),
      eq(schema.requisition.doc_type, FEED_DOC_TYPE),
      isNull(schema.requisition.deleted_at),
    ];
    if (companyIds.length === 1)
      conditions.push(eq(schema.requisition.company_id, companyIds[0]));
    if (!allFarms) conditions.push(...this.scopeConditions());
    if (query.status) {
      // A1 (10 Oct): RELEASED / the transfer states live in their own columns, not requisition.status.
      const filter = feedListStatusFilter(query.status);
      conditions.push(eq(schema.requisition[filter.column], filter.value));
    }
    return this.db
      .select({
        ...requisitionListFields(),
        farm_code: schema.locationMaster.location_code,
        farm_name: schema.locationMaster.location_name,
      })
      .from(schema.requisition)
      .leftJoin(
        schema.locationMaster,
        eq(schema.locationMaster.location_id, schema.requisition.farm_id),
      )
      .where(and(...conditions))
      .orderBy(desc(schema.requisition.created_at))
      .limit(200);
  }

  /**
   * Ruling H3: the row is loaded first, then its own farm is resolved for this
   * caller exactly as a query farmId would be (company-bound, LOB-bound for a
   * restricted user, the pinned farm for a STANDARD_USER), and the read runs
   * under that farm. A requisition of a farm or company the caller may not see
   * is not found — the same answer as an id that does not exist — and an
   * admin who switched farms on the page opens the chosen farm's requisition
   * without re-pinning the header.
   */
  async findOne(requisitionId: string, tenantId: string, user: UserCtx) {
    const { farmId, companyId } = await this.resolveOwnFarm(
      requisitionId,
      tenantId,
      user,
    );
    return this.forecast.withFarmScope(farmId, companyId, () =>
      this.readView(requisitionId, tenantId, user),
    );
  }

  /**
   * Turn an approved feed requisition into one or more mill-BIN → farm-SILO
   * stock transfers. The requisition row lock serializes concurrent Release
   * clicks and the surrounding tenant transaction owns every transfer link.
   */
  async release(requisitionId: string, tenantId: string, user: UserCtx) {
    await this.assertMayDecide(user);
    const { farmId, companyId } = await this.resolveOwnFarm(
      requisitionId,
      tenantId,
      user,
    );
    return this.forecast.withFarmScope(farmId, companyId, async () => {
      await withTenantTransaction(this.cls, async () => {
        const [row] = await this.db
          .select()
          .from(schema.requisition)
          .where(
            and(
              eq(schema.requisition.requisition_id, requisitionId),
              eq(schema.requisition.tenant_id, tenantId),
              eq(schema.requisition.company_id, companyId),
              eq(schema.requisition.farm_id, farmId),
              eq(schema.requisition.doc_type, FEED_DOC_TYPE),
              isNull(schema.requisition.deleted_at),
              ...this.scopeConditions(),
            ),
          )
          .limit(1)
          .for('update');
        if (!row)
          throw new NotFoundException(
            `Requisition '${requisitionId}' not found.`,
          );
        if ((row.document_status ?? '') === 'RELEASED') return;
        if (
          (row.approval_status ?? row.status) !== 'APPROVED' ||
          (row.document_status ?? 'OPEN') !== 'OPEN'
        ) {
          throw new BadRequestException(
            `Feed requisition ${row.req_no} must be Approved and Open before Release.`,
          );
        }
        // Older finalized sheets may have the immutable line snapshot but a
        // missing header back-link. Resolve that relation from the snapshot so
        // a valid consolidated requisition is not incorrectly blocked.
        let consolidationId = row.feed_consolidation_id;
        if (!consolidationId) {
          const [linked] = await this.db
            .select({
              consolidationId: schema.feedConsolidationLine.consolidation_id,
            })
            .from(schema.feedConsolidationLine)
            .innerJoin(
              schema.feedConsolidation,
              eq(
                schema.feedConsolidation.consolidation_id,
                schema.feedConsolidationLine.consolidation_id,
              ),
            )
            .where(
              and(
                eq(schema.feedConsolidationLine.requisition_id, requisitionId),
                eq(schema.feedConsolidation.tenant_id, tenantId),
              ),
            )
            .orderBy(desc(schema.feedConsolidation.created_at))
            .limit(1);
          consolidationId = linked?.consolidationId ?? null;
        }
        if (!consolidationId) {
          throw new BadRequestException(
            `Feed requisition ${row.req_no} must be included in a Mill Consolidation Sheet before Release.`,
          );
        }
        const [consolidation] = await this.db
          .select({
            status: schema.feedConsolidation.status,
            consolidation_no: schema.feedConsolidation.consolidation_no,
          })
          .from(schema.feedConsolidation)
          .where(
            and(
              eq(schema.feedConsolidation.consolidation_id, consolidationId),
              eq(schema.feedConsolidation.tenant_id, tenantId),
            ),
          )
          .limit(1);
        if (!consolidation || consolidation.status !== 'CONSOLIDATED') {
          throw new BadRequestException(
            `Feed requisition ${row.req_no} can be released only after Mill Consolidation ${consolidation?.consolidation_no ?? 'the linked sheet'} is finalized.`,
          );
        }
        if (!row.production_date) {
          throw new BadRequestException(
            `Feed requisition ${row.req_no} has no production date and cannot be released.`,
          );
        }
        if (!this.stockTransfers)
          throw new InternalServerErrorException(
            'Stock transfer service is unavailable.',
          );

        const existingLinks = await this.db
          .select({ transfer_id: schema.feedRequisitionTransfer.transfer_id })
          .from(schema.feedRequisitionTransfer)
          .where(
            and(
              eq(schema.feedRequisitionTransfer.tenant_id, tenantId),
              eq(schema.feedRequisitionTransfer.requisition_id, requisitionId),
            ),
          );
        if (existingLinks.length) {
          throw new ConflictException(
            `Feed requisition ${row.req_no} already has released transfers.`,
          );
        }

        const lines = await this.db
          .select({
            line_id: schema.requisitionLine.line_id,
            item_id: schema.requisitionLine.item_id,
            item_code: schema.itemMaster.item_code,
            destination_location_id:
              schema.requisitionLine.destination_location_id,
            quantity: schema.requisitionLine.quantity,
            mill_approved_qty_kg:
              schema.feedConsolidationLine.mill_approved_qty_kg,
          })
          .from(schema.requisitionLine)
          .leftJoin(
            schema.itemMaster,
            eq(schema.itemMaster.item_id, schema.requisitionLine.item_id),
          )
          .leftJoin(
            schema.feedConsolidationLine,
            and(
              eq(
                schema.feedConsolidationLine.requisition_line_id,
                schema.requisitionLine.line_id,
              ),
              eq(
                schema.feedConsolidationLine.consolidation_id,
                consolidationId,
              ),
            ),
          )
          .where(eq(schema.requisitionLine.requisition_id, requisitionId));
        if (!lines.length)
          throw new BadRequestException(
            `Feed requisition ${row.req_no} has no lines to release.`,
          );
        for (const line of lines) {
          if (!line.item_id || !line.destination_location_id) {
            throw new BadRequestException(
              `Feed requisition line ${line.line_id} needs both a feed item and destination SILO.`,
            );
          }
          if (line.mill_approved_qty_kg == null) {
            throw new BadRequestException(
              `Feed requisition ${row.req_no} has a line not included in the finalized Mill Consolidation Sheet.`,
            );
          }
        }

        const itemIds = [...new Set(lines.map((line) => line.item_id!))];
        const assignments = await this.activeBinAssignments(
          companyId,
          row.production_date,
          itemIds,
          tenantId,
        );

        const destinationIds = [
          ...new Set(lines.map((line) => line.destination_location_id!)),
        ];
        const destinations = await this.db
          .select({
            location_id: schema.locationMaster.location_id,
            location_type: schema.locationMaster.location_type,
            parent_location_id: schema.locationMaster.parent_location_id,
            farm_id: schema.locationMaster.farm_id,
            is_active: schema.locationMaster.is_active,
            status: schema.locationMaster.status,
            deleted_at: schema.locationMaster.deleted_at,
          })
          .from(schema.locationMaster)
          .where(
            and(
              eq(schema.locationMaster.tenant_id, tenantId),
              eq(schema.locationMaster.company_id, companyId),
              inArray(schema.locationMaster.location_id, destinationIds),
            ),
          );
        const validDestinations = new Set(
          destinations
            .filter(
              (destination) =>
                ['SILO', 'STORE'].includes(destination.location_type) &&
                destination.is_active === true &&
                destination.status === 'ACTIVE' &&
                !destination.deleted_at &&
                (destination.farm_id === farmId ||
                  destination.parent_location_id === farmId),
            )
            .map((destination) => destination.location_id),
        );
        const invalidDestination = destinationIds.find(
          (id) => !validDestinations.has(id),
        );
        if (invalidDestination) {
          throw new BadRequestException(
            `Feed requisition destination ${invalidDestination} must be an active SILO or STORE on farm ${farmId}.`,
          );
        }

        const plans = groupFeedTransferLines(
          lines.map((line) => ({
            lineId: line.line_id,
            itemId: line.item_id!,
            itemLabel: line.item_code ?? line.item_id!,
            destinationLocationId: line.destination_location_id!,
            quantityKg: Number(line.mill_approved_qty_kg),
          })),
          assignments,
          row.production_date,
        );

        for (const plan of plans) {
          const transfer = await this.stockTransfers.createForFeedRelease(
            {
              company_id: companyId,
              from_warehouse_id: plan.sourceLocationId,
              to_warehouse_id: plan.destinationLocationId,
              // Creation date, as the common requisition does; the production date is the requisition's own field.
              posting_date: serverToday(),
              remarks: `Feed requisition ${row.req_no}`,
              lines: plan.lines.map((line) => ({
                item_id: line.itemId,
                quantity: line.quantityKg,
                uom: 'KG',
                requisition_line_id: line.requisitionLineId,
              })),
            },
            tenantId,
            user,
          );
          await this.db.insert(schema.feedRequisitionTransfer).values({
            link_id: randomUUID(),
            tenant_id: tenantId,
            requisition_id: requisitionId,
            transfer_id: transfer.transfer_id,
            bin_assignment_id: plan.assignmentId,
            created_by: user.userId ?? null,
          });
        }
        await this.db
          .update(schema.requisition)
          .set({
            document_status: 'RELEASED',
            fulfilment_status: 'TRANSFER_OPEN',
            released_by: user.userId ?? null,
            released_at: nowTs(),
            updated_by: user.userId ?? null,
          })
          .where(eq(schema.requisition.requisition_id, requisitionId));
      });
      const view = await this.readView(requisitionId, tenantId, user);
      return view;
    });
  }

  private async assertMayShip(user: UserCtx) {
    const may = await userHasPermission(this.db, user, {
      moduleCode: 'INVENTORY',
      resource: 'STOCK_TRANSFER',
      action: 'edit',
    });
    if (!may)
      throw new ForbiddenException(
        'You are not allowed to post transfer shipments.',
      );
  }

  private async linkedTransferForExecution(
    requisitionId: string,
    transferId: string,
    tenantId: string,
  ) {
    const rows = await this.db
      .select({
        transfer_id: schema.stockTransfer.transfer_id,
        company_id: schema.stockTransfer.company_id,
        from_warehouse_id: schema.stockTransfer.from_warehouse_id,
        to_warehouse_id: schema.stockTransfer.to_warehouse_id,
        destination_farm_id: schema.locationMaster.farm_id,
        destination_parent_id: schema.locationMaster.parent_location_id,
        transfer_line_id: schema.stockTransferLine.line_id,
        requisition_line_id: schema.stockTransferLine.requisition_line_id,
      })
      .from(schema.feedRequisitionTransfer)
      .innerJoin(
        schema.stockTransfer,
        eq(
          schema.stockTransfer.transfer_id,
          schema.feedRequisitionTransfer.transfer_id,
        ),
      )
      .innerJoin(
        schema.stockTransferLine,
        eq(
          schema.stockTransferLine.transfer_id,
          schema.stockTransfer.transfer_id,
        ),
      )
      .leftJoin(
        schema.locationMaster,
        eq(
          schema.locationMaster.location_id,
          schema.stockTransfer.to_warehouse_id,
        ),
      )
      .where(
        and(
          eq(schema.feedRequisitionTransfer.tenant_id, tenantId),
          eq(schema.feedRequisitionTransfer.requisition_id, requisitionId),
          eq(schema.feedRequisitionTransfer.transfer_id, transferId),
          eq(schema.stockTransfer.tenant_id, tenantId),
          isNull(schema.stockTransfer.deleted_at),
        ),
      );
    if (!rows.length) {
      throw new NotFoundException(
        `Transfer '${transferId}' is not linked to this feed requisition.`,
      );
    }
    const head = rows[0];
    return {
      transfer: {
        transfer_id: head.transfer_id,
        company_id: head.company_id,
        from_warehouse_id: head.from_warehouse_id,
        to_warehouse_id: head.to_warehouse_id,
        destination_farm_id: head.destination_farm_id,
        destination_parent_id: head.destination_parent_id,
      },
      lines: rows.map((entry) => ({
        transfer_line_id: entry.transfer_line_id,
        requisition_line_id: entry.requisition_line_id,
      })),
    };
  }

  private mapEventLines(
    transferId: string,
    available: Array<{
      transfer_line_id: string;
      requisition_line_id: string | null;
    }>,
    requested: Array<{
      requisition_line_id: string;
      quantity: number;
      variance_reason?: string;
      final_receipt?: boolean;
      bag_count?: number;
      delivery_note_no?: string;
    }>,
  ) {
    const transferLineOf = new Map(
      available.map((line) => [
        line.requisition_line_id,
        line.transfer_line_id,
      ]),
    );
    return requested.map((line) => {
      const transferLineId = transferLineOf.get(line.requisition_line_id);
      if (!transferLineId) {
        throw new BadRequestException(
          `Requisition line '${line.requisition_line_id}' is not part of transfer ${transferId}.`,
        );
      }
      return {
        line_id: transferLineId,
        quantity: line.quantity,
        // W2T: receipt controls ride through to the receipt line (shipments carry none).
        ...(line.variance_reason !== undefined
          ? { variance_reason: line.variance_reason }
          : {}),
        ...(line.final_receipt !== undefined
          ? { final_receipt: line.final_receipt }
          : {}),
        ...(line.bag_count !== undefined ? { bag_count: line.bag_count } : {}),
        ...(line.delivery_note_no !== undefined
          ? { delivery_note_no: line.delivery_note_no }
          : {}),
      };
    });
  }

  /**
   * W2T: per transfer line, what the feed receipt checks — the line's feed type
   * (BAGGED needs a bag count, checkpoint 27), the farm's bag size, and the
   * loading sheet the feed came on (Silo TO Receipt row 18), preferring the one
   * linked to this shipment.
   */
  private async feedReceiptControls(
    lines: Array<{
      transfer_line_id: string;
      requisition_line_id: string | null;
    }>,
    shipmentId: string,
    companyId: string,
    farmId: string,
    tenantId: string,
  ): Promise<FeedReceiptControls> {
    const reqLineIds = lines
      .map((l) => l.requisition_line_id)
      .filter((v): v is string => !!v);
    const reqLines = reqLineIds.length
      ? await this.db
          .select({
            line_id: schema.requisitionLine.line_id,
            line_seq: schema.requisitionLine.line_seq,
            feed_type: schema.requisitionLine.feed_type,
          })
          .from(schema.requisitionLine)
          .innerJoin(
            schema.requisition,
            eq(
              schema.requisition.requisition_id,
              schema.requisitionLine.requisition_id,
            ),
          )
          .where(
            and(
              inArray(schema.requisitionLine.line_id, reqLineIds),
              eq(schema.requisition.tenant_id, tenantId),
              eq(schema.requisition.company_id, companyId),
            ),
          )
      : [];
    const sheets = reqLineIds.length
      ? await this.db
          .select({
            requisition_line_id: schema.feedLoadingSheet.requisition_line_id,
            loading_sheet_id: schema.feedLoadingSheet.loading_sheet_id,
            loading_sheet_no: schema.feedLoadingSheet.loading_sheet_no,
            shipment_id: schema.feedLoadingSheet.shipment_id,
          })
          .from(schema.feedLoadingSheet)
          .where(
            and(
              inArray(schema.feedLoadingSheet.requisition_line_id, reqLineIds),
              eq(schema.feedLoadingSheet.tenant_id, tenantId),
              eq(schema.feedLoadingSheet.company_id, companyId),
            ),
          )
      : [];
    const settings = toFarmFeedSettings(
      await this.feedSettings.resolveForFeedPlanning(companyId, farmId),
    );
    const controls: FeedReceiptControls = {
      bagSizeKg: settings.bagSizeKg,
      lines: new Map(),
    };
    for (const l of lines) {
      const reqLine = reqLines.find((r) => r.line_id === l.requisition_line_id);
      const forLine = sheets.filter(
        (sh) => sh.requisition_line_id === l.requisition_line_id,
      );
      const sheet =
        forLine.find((sh) => sh.shipment_id === shipmentId) ??
        forLine[0] ??
        null;
      controls.lines.set(l.transfer_line_id, {
        label: `Line ${reqLine?.line_seq ?? '?'}`,
        feedType: reqLine?.feed_type ?? null,
        loadingSheetId: sheet?.loading_sheet_id ?? null,
        loadingSheetNo: sheet?.loading_sheet_no ?? null,
      });
    }
    return controls;
  }

  async shipment(
    requisitionId: string,
    dto: FeedRequisitionShipmentDto,
    tenantId: string,
    user: UserCtx,
  ) {
    await this.assertMayShip(user);
    const { farmId, companyId } = await this.resolveOwnFarm(
      requisitionId,
      tenantId,
      user,
    );
    return this.forecast.withFarmScope(farmId, companyId, async () => {
      if (!this.stockTransfers)
        throw new InternalServerErrorException(
          'Stock transfer service is unavailable.',
        );
      const linked = await this.linkedTransferForExecution(
        requisitionId,
        dto.transfer_id,
        tenantId,
      );
      // A shipment goes out on an open loading sheet part; the rest of a part-sent line is scheduled first (scheduleRest).
      const shippedLineIds = dto.lines
        .filter((line) => Number(line.quantity) > 0)
        .map((line) => line.requisition_line_id);
      await this.loading?.assertCanShip(requisitionId, tenantId, shippedLineIds);
      const shipment = await this.stockTransfers.postShipment(
        dto.transfer_id,
        {
          posting_date: dto.posting_date,
          lines: this.mapEventLines(dto.transfer_id, linked.lines, dto.lines),
        },
        tenantId,
        user,
        true,
      );
      if (this.loading && shipment?.shipment_id && shipment.shipment_no)
        await this.loading.linkShipment(
          requisitionId,
          shipment.shipment_id,
          shipment.shipment_no,
          tenantId,
          shippedLineIds,
        );
      return this.readView(requisitionId, tenantId, user);
    });
  }

  /**
   * The receipt shortfalls a Close (short) counts as settled (settledShortfallKg), per requisition and per transfer: for each
   * feed transfer line, its in-transit and its latest receipt's recorded variance and reason.
   */
  private async settledShortfalls(requisitionId: string, transferIds: string[]) {
    const byTransfer = new Map<string, { kg: number; reasons: string[] }>();
    if (!transferIds.length) return { totalKg: 0, byTransfer };
    const TL = schema.stockTransferLine;
    const RL = schema.requisitionLine;
    const lines = await this.db
      .select({
        line_id: TL.line_id,
        transfer_id: TL.transfer_id,
        qty_shipped: RL.qty_shipped,
        qty_received: RL.qty_received,
      })
      .from(TL)
      .innerJoin(RL, eq(RL.line_id, TL.requisition_line_id))
      .where(and(inArray(TL.transfer_id, transferIds), eq(RL.requisition_id, requisitionId)));
    if (!lines?.length) return { totalKg: 0, byTransfer };
    const RCL = schema.transferReceiptLine;
    const RC = schema.transferReceipt;
    const receipts = await this.db
      .select({
        line_id: RCL.line_id,
        variance_qty: RCL.variance_qty,
        variance_reason: RCL.variance_reason,
        created_at: RC.created_at,
        receipt_no: RC.receipt_no,
      })
      .from(RCL)
      .innerJoin(RC, eq(RC.receipt_id, RCL.receipt_id))
      .where(and(inArray(RCL.line_id, lines.map((l) => l.line_id)), isNull(RC.deleted_at)));
    const latest = new Map<string, { variance_qty: string | null; variance_reason: string | null; key: string }>();
    for (const r of receipts ?? []) {
      const key = `${r.created_at ?? ''}|${r.receipt_no}`;
      const current = latest.get(r.line_id);
      if (!current || key > current.key) latest.set(r.line_id, { ...r, key });
    }
    let totalKg = 0;
    for (const line of lines) {
      const receipt = latest.get(line.line_id);
      const kg = settledShortfallKg([
        {
          inTransitKg: Number(line.qty_shipped ?? 0) - Number(line.qty_received ?? 0),
          latestReceipt: receipt
            ? { varianceKg: receipt.variance_qty == null ? null : Number(receipt.variance_qty), varianceReason: receipt.variance_reason }
            : null,
        },
      ]);
      if (!(kg > 0)) continue;
      totalKg += kg;
      const entry = byTransfer.get(line.transfer_id) ?? { kg: 0, reasons: [] };
      entry.kg += kg;
      if (receipt?.variance_reason && !entry.reasons.includes(receipt.variance_reason.trim()))
        entry.reasons.push(receipt.variance_reason.trim());
      byTransfer.set(line.transfer_id, entry);
    }
    return { totalKg, byTransfer };
  }

  /**
   * Close (short), plan 2026-11-26-feed-send-rest-later: the requestor ends a partly received requisition at what arrived. The
   * transfer's unshipped balance is cancelled, open loading sheet parts are cancelled so the mill does not send them, and the
   * requisition is RECEIVED with who closed it and why, which frees its silo and feed for a new requisition. Feed still on the
   * road is received first, never written off here.
   */
  async closeShort(requisitionId: string, dto: CloseShortDto, tenantId: string, user: UserCtx) {
    const { farmId, companyId } = await this.resolveOwnFarm(requisitionId, tenantId, user);
    return this.forecast.withFarmScope(farmId, companyId, async () => {
      if (!this.stockTransfers)
        throw new InternalServerErrorException('Stock transfer service is unavailable.');
      await withTenantTransaction(this.cls, async () => {
        const R = schema.requisition;
        const L = schema.requisitionLine;
        const [row] = await this.db
          .select({
            req_no: R.req_no,
            fulfilment_status: R.fulfilment_status,
            short_closed_at: R.short_closed_at,
            qty_shipped: sql<string>`COALESCE(SUM(${L.qty_shipped}), 0)`,
            qty_received: sql<string>`COALESCE(SUM(${L.qty_received}), 0)`,
          })
          .from(R)
          .innerJoin(L, eq(L.requisition_id, R.requisition_id))
          .where(and(eq(R.requisition_id, requisitionId), eq(R.tenant_id, tenantId)))
          .groupBy(R.requisition_id, R.req_no, R.fulfilment_status, R.short_closed_at)
          .for('update');
        if (!row) throw new NotFoundException(`Requisition '${requisitionId}' not found.`);
        const reason = dto.reason?.trim() ?? '';
        // Release can make one transfer per line; each still open has its unshipped balance cancelled. One already POSTED
        // (everything on it received) or CANCELLED has nothing left to close.
        const links = await this.db
          .select({ transfer_id: schema.feedRequisitionTransfer.transfer_id, status: schema.stockTransfer.status })
          .from(schema.feedRequisitionTransfer)
          .innerJoin(schema.stockTransfer, eq(schema.stockTransfer.transfer_id, schema.feedRequisitionTransfer.transfer_id))
          .where(and(eq(schema.feedRequisitionTransfer.requisition_id, requisitionId), eq(schema.feedRequisitionTransfer.tenant_id, tenantId)));
        const settled = await this.settledShortfalls(requisitionId, (links ?? []).map((l) => l.transfer_id));
        const problem = closeShortProblem({
          fulfilmentStatus: row.fulfilment_status,
          shortClosed: !!row.short_closed_at,
          qtyShipped: Number(row.qty_shipped),
          qtyReceived: Number(row.qty_received),
          settledKg: settled.totalKg,
          reason,
        });
        if (problem) throw new BadRequestException(problem);
        for (const link of links ?? []) {
          if (link.status === 'POSTED' || link.status === 'CANCELLED') continue;
          const shortfall = settled.byTransfer.get(link.transfer_id);
          // A shortfall its receipt explained is written off on the transfer under that receipt's reason, at the value it holds
          // in GL Inventory in Transit; nothing else is (anything unexplained was refused above).
          await this.stockTransfers!.close(
            link.transfer_id,
            tenantId,
            user,
            shortfall
              ? { reason: `${reason} (receipt shortfall: ${shortfall.reasons.join('; ')})`, writeOffInTransit: true }
              : { reason },
          );
        }
        const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
        await this.db
          .update(R)
          .set({
            fulfilment_status: 'RECEIVED',
            document_status: 'RECEIVED',
            short_closed_at: now,
            short_closed_by: user?.userId ?? null,
            short_close_reason: reason,
            updated_by: user?.userId ?? null,
          })
          .where(eq(R.requisition_id, requisitionId));
        // Nothing is on the road (closeShortProblem), so a part that went out has arrived: it is RECEIVED, as a full receipt
        // would leave it. An open part that never carried a shipment is cancelled so the mill does not send it; one that did
        // carry a (now received) shipment arrived too.
        const LS = schema.feedLoadingSheet;
        await this.db
          .update(LS)
          .set({ status: 'RECEIVED' })
          .where(
            and(
              eq(LS.tenant_id, tenantId),
              eq(LS.requisition_id, requisitionId),
              or(
                eq(LS.status, 'DISPATCHED'),
                and(inArray(LS.status, ['DRAFT', 'LOADED']), isNotNull(LS.shipment_id)),
              ),
            ),
          );
        await this.db
          .update(LS)
          .set({ status: 'CANCELLED' })
          .where(
            and(
              eq(LS.tenant_id, tenantId),
              eq(LS.requisition_id, requisitionId),
              inArray(LS.status, ['DRAFT', 'LOADED']),
              isNull(LS.shipment_id),
            ),
          );
        await this.audit?.log({
          tenantId,
          companyId,
          userId: user?.userId,
          action: 'FEED_REQUISITION_CLOSED_SHORT',
          entityName: 'requisition',
          entityId: requisitionId,
          newValues: { req_no: row.req_no, received_kg: Number(row.qty_received), reason },
        });
      });
      return this.readView(requisitionId, tenantId, user);
    });
  }

  async receipt(
    requisitionId: string,
    dto: FeedRequisitionReceiptDto,
    tenantId: string,
    user: UserCtx,
  ) {
    const { farmId, companyId } = await this.resolveOwnFarm(
      requisitionId,
      tenantId,
      user,
    );
    return this.forecast.withFarmScope(farmId, companyId, async () => {
      if (!this.stockTransfers)
        throw new InternalServerErrorException(
          'Stock transfer service is unavailable.',
        );
      const linked = await this.linkedTransferForExecution(
        requisitionId,
        dto.transfer_id,
        tenantId,
      );
      if (
        linked.transfer.destination_farm_id !== farmId &&
        linked.transfer.destination_parent_id !== farmId
      ) {
        throw new ForbiddenException(
          `Transfer ${dto.transfer_id} destination is outside requisition farm ${farmId}.`,
        );
      }
      const controls = await this.feedReceiptControls(
        linked.lines,
        dto.shipment_id,
        companyId,
        farmId,
        tenantId,
      );
      const posted = await this.stockTransfers.postReceipt(
        dto.transfer_id,
        {
          shipment_id: dto.shipment_id,
          posting_date: dto.posting_date,
          lines: this.mapEventLines(dto.transfer_id, linked.lines, dto.lines),
        },
        tenantId,
        user,
        true,
        controls,
      );
      const view = await this.readView(requisitionId, tenantId, user);
      if (this.loading && view.fulfilment_status === 'RECEIVED') {
        await this.loading.markReceivedForRequisition(requisitionId, tenantId);
      }
      // W2T: the receipt just posted — its no. and, per line, the variance and the
      // silo balance after it (Requisition row 150).
      const reqLineOf = new Map(
        linked.lines.map((l) => [l.transfer_line_id, l.requisition_line_id]),
      );
      const receipt = posted
        ? {
            receipt_id: posted.receipt_id,
            receipt_no: posted.receipt_no,
            transfer_id: posted.transfer_id,
            shipment_id: dto.shipment_id,
            lines: (posted.lines ?? []).map((l: any) => ({
              ...l,
              requisition_line_id: reqLineOf.get(l.line_id) ?? null,
            })),
          }
        : null;
      // W4G1 (checkpoint 26; every short receipt since 11 Oct): a receipt that leaves feed short tells Head of Farms and the mill.
      const short = (receipt?.lines ?? []).filter(
        (l: any) => Number(l.variance_qty) > 0,
      );
      if (receipt && short.length) {
        const total = short.reduce(
          (sum: number, l: any) => sum + Number(l.variance_qty),
          0,
        );
        const kg = (n: number) =>
          n.toLocaleString('en-US', { maximumFractionDigits: 4 });
        await this.feedAlerts.raiseEventSafely(
          { farmId, companyId, tenantId },
          {
            eventType: 'RECEIPT_VARIANCE',
            subjectType: 'RECEIPT',
            subjectId: receipt.receipt_id,
            observedValue: total,
            title: `Feed receipt short: ${receipt.receipt_no}`,
            message: `Receipt ${receipt.receipt_no} on ${(view as any).req_no ?? 'the requisition'} is ${kg(total)} KG short of what was outstanding on the shipment (${short.length} line${short.length === 1 ? '' : 's'}).`,
          },
        );
      }
      return { ...view, receipt };
    });
  }

  /** For every by-id path (findOne, update, approve, reject): the row's farm and company, once the caller is proven to see them. */
  protected async resolveOwnFarm(
    requisitionId: string,
    tenantId: string,
    user: UserCtx,
  ): Promise<{ farmId: string; companyId: string }> {
    const notFound = () =>
      new NotFoundException(`Requisition '${requisitionId}' not found.`);
    const [row] = await this.db
      .select({
        farm_id: schema.requisition.farm_id,
        company_id: schema.requisition.company_id,
      })
      .from(schema.requisition)
      .where(
        and(
          eq(schema.requisition.requisition_id, requisitionId),
          eq(schema.requisition.tenant_id, tenantId),
          eq(schema.requisition.doc_type, FEED_DOC_TYPE),
          isNull(schema.requisition.deleted_at),
        ),
      )
      .limit(1);
    if (!row?.farm_id) throw notFound();
    let resolved: { farmId: string; companyId: string };
    try {
      resolved = await this.forecast.resolveFarm(
        row.farm_id,
        tenantId,
        user?.userType,
      );
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      )
        throw notFound();
      throw error;
    }
    if (
      resolved.farmId !== row.farm_id ||
      resolved.companyId !== row.company_id
    )
      throw notFound();
    return resolved;
  }

  /**
   * Checked here as well as by the route's @RequirePermission: approving is
   * the one act on this document that commits the mill to produce, so a
   * future internal caller must not reach it on a create grant alone.
   */
  private async assertMayDecide(user: UserCtx) {
    const may = await userHasPermission(this.db, user, {
      moduleCode: 'PROCUREMENT',
      resource: 'REQUISITION',
      action: 'approve',
    });
    if (!may)
      throw new ForbiddenException(
        'You are not allowed to decide requisitions.',
      );
  }

  /**
   * The open feed requisition, locked for the decision. Called only after
   * resolveOwnFarm and inside withFarmScope for that farm (Ruling H3), and the
   * lock re-applies the farm, the company and the scope conditions — so
   * checkpoint 19 ("cross-farm approval not allowed") holds even if one of the
   * two layers is dropped by a refactor. The status is read under the lock,
   * so two approvers racing each other cannot both decide it.
   */
  private async lockOpen(
    requisitionId: string,
    tenantId: string,
    farmId: string,
    companyId: string,
  ) {
    const [row] = await this.db
      .select()
      .from(schema.requisition)
      .where(
        and(
          eq(schema.requisition.requisition_id, requisitionId),
          eq(schema.requisition.tenant_id, tenantId),
          eq(schema.requisition.doc_type, FEED_DOC_TYPE),
          eq(schema.requisition.farm_id, farmId),
          eq(schema.requisition.company_id, companyId),
          isNull(schema.requisition.deleted_at),
          ...this.scopeConditions(),
        ),
      )
      .limit(1)
      .for('update');
    if (!row)
      throw new NotFoundException(`Requisition '${requisitionId}' not found.`);
    if (!isEditableFeedRequisition(row)) {
      throw new BadRequestException(
        `Requisition ${row.req_no} is ${STATUS_WORDS[row.status] ?? row.status.toLowerCase()} and can no longer be changed.`,
      );
    }
    return row;
  }

  /**
   * Requisition §4 step 3: the farm changes Requested Qty and the delivery
   * date. A changed quantity sets quantity_edited (Ruling M9), which is what
   * keeps it through the next auto-draft rerun; the bag count follows the new
   * quantity (§2 row 54) and the header's required date follows the earliest
   * line (§1 row 29).
   *
   * Task 9: the farm may also change the line's destination silo (rows 43/55)
   * and feed item (row 45). See changeLineTarget.
   */
  private async applyLineEdits(
    requisitionId: string,
    edits: FeedLineEditInput[] | undefined,
    farmId: string,
    companyId: string,
    tenantId: string,
  ) {
    if (!edits?.length) return;
    const farm = await this.loadFarm(farmId, companyId, tenantId);
    const settings = farm.settings;
    let datesChanged = false;
    for (const edit of edits) {
      const [line] = await this.db
        .select({
          line_id: schema.requisitionLine.line_id,
          line_seq: schema.requisitionLine.line_seq,
          feed_type: schema.requisitionLine.feed_type,
          quantity: schema.requisitionLine.quantity,
          item_id: schema.requisitionLine.item_id,
          destination_location_id:
            schema.requisitionLine.destination_location_id,
          lifecycle_ref_id: schema.requisitionLine.lifecycle_ref_id,
          description: schema.requisitionLine.description,
        })
        .from(schema.requisitionLine)
        .where(
          and(
            eq(schema.requisitionLine.line_id, edit.line_id),
            eq(schema.requisitionLine.requisition_id, requisitionId),
          ),
        )
        .limit(1);
      if (!line)
        throw new BadRequestException(
          `Line ${edit.line_id} is not on this requisition.`,
        );
      const target = await this.changeLineTarget(
        requisitionId,
        line,
        edit,
        farmId,
        farm.code,
        companyId,
        tenantId,
      );
      const prior = Number(line.quantity);
      const quantityChanged =
        edit.quantity_kg != null && Math.abs(edit.quantity_kg - prior) > 1e-6;
      const quantity = quantityChanged ? edit.quantity_kg! : prior;
      const feedType = (target?.feed_type ??
        line.feed_type ??
        'BULK') as FeedType;
      if (edit.proposed_delivery_date) datesChanged = true;
      await this.db
        .update(schema.requisitionLine)
        .set({
          ...(target ?? {}),
          ...(quantityChanged
            ? { quantity: String(quantity), quantity_edited: true }
            : {}),
          bag_count: bagCountFor(quantity, feedType, settings),
          ...(edit.proposed_delivery_date
            ? { proposed_delivery_date: edit.proposed_delivery_date }
            : {}),
        })
        .where(eq(schema.requisitionLine.line_id, edit.line_id));
    }
    if (datesChanged) {
      await this.db
        .update(schema.requisition)
        .set({
          required_date: sql`(SELECT MIN(rl.proposed_delivery_date) FROM requisition_line rl WHERE rl.requisition_id = ${requisitionId})`,
        })
        .where(eq(schema.requisition.requisition_id, requisitionId));
    }
  }

  /**
   * Task 9 — a line's feed item (Req. row 45) or destination silo (rows 43/55)
   * changed, or an exception reason given. The destination must be an active
   * silo or store of this farm and the item an active feed item of its company
   * (as a manual line, F3); the pair must not already be on another line of
   * this requisition (row 9). Then lineChangeProblems: an item the lifecycle
   * row does not require needs an exception reason (row 13) — stored in the
   * line's description, prefixed "Exception: " — and a silo still holding
   * another feed with stock is refused (checkpoint 4), its resident read from
   * the same ledger read the draft's System Balance uses (SiloFeedService).
   * A changed line becomes the farm's own (quantity_edited, Ruling M9), so an
   * auto-draft rerun keeps it rather than removing it as an unmatched line.
   * Returns the columns to write, or null when nothing of this kind changed.
   */
  private async changeLineTarget(
    requisitionId: string,
    line: {
      line_id: string;
      line_seq: number;
      item_id: string | null;
      destination_location_id: string | null;
      lifecycle_ref_id: string | null;
      description: string | null;
      reason_id?: string | null;
    },
    edit: FeedLineEditInput,
    farmId: string,
    farmCode: string,
    companyId: string,
    tenantId: string,
  ) {
    const itemId = edit.item_id ?? line.item_id;
    const destinationId =
      edit.destination_location_id ?? line.destination_location_id;
    const itemChanged = !!edit.item_id && edit.item_id !== line.item_id;
    const destinationChanged =
      !!edit.destination_location_id &&
      edit.destination_location_id !== line.destination_location_id;
    const reasonGiven =
      edit.reason_id !== undefined || edit.exception_reason !== undefined;
    if (!itemChanged && !destinationChanged && !reasonGiven) return null;
    if (!itemId || !destinationId)
      throw new BadRequestException(
        `Line ${line.line_seq}: a feed line needs a destination and an item.`,
      );

    const dest = (await this.loadDestinations([destinationId], tenantId)).get(
      destinationId,
    );
    if (
      !dest ||
      dest.farmId !== farmId ||
      !dest.isActive ||
      !['SILO', 'STORE'].includes(dest.rawType)
    ) {
      throw new BadRequestException(
        `Line ${line.line_seq}: destination ${dest?.code ?? destinationId} must be an active silo or store of farm ${farmCode}.`,
      );
    }
    const [requirement] = line.lifecycle_ref_id
      ? await this.db
          .select({ feed_item_id: schema.breedLifecycleStages.feed_item_id })
          .from(schema.breedLifecycleStages)
          .where(
            and(
              eq(
                schema.breedLifecycleStages.lifecycle_id,
                line.lifecycle_ref_id,
              ),
              eq(schema.breedLifecycleStages.tenant_id, tenantId),
            ),
          )
          .limit(1)
      : [];
    const [item] = await this.db
      .select({
        item_id: schema.itemMaster.item_id,
        item_name: schema.itemMaster.item_name,
        item_type: schema.itemMaster.item_type,
        feed_form: schema.itemMaster.feed_form,
      })
      .from(schema.itemMaster)
      .where(
        and(
          this.feedItemConditions(tenantId, companyId),
          eq(schema.itemMaster.item_id, itemId),
        ),
      )
      .limit(1);
    if (!item)
      throw new BadRequestException(
        `Line ${line.line_seq}: feed item ${itemId} is not an active feed item of this company.`,
      );
    if (itemChanged || destinationChanged) {
      // Review finding (Important 2, Task 9): the old query only looked for the same (destination,
      // item) pair (row 9); a second line pointed at the same SILO with a DIFFERENT item passed both
      // this and lineChangeProblems (the silo is empty today, no twin matches) and left the silo
      // holding two feeds after delivery — exactly what checkpoint 4 exists to prevent. Same query,
      // widened to any other line of this requisition at this destination; the item comparison then
      // decides which of the two rules was broken.
      const others = await this.db
        .select({
          line_seq: schema.requisitionLine.line_seq,
          item_id: schema.requisitionLine.item_id,
        })
        .from(schema.requisitionLine)
        .where(
          and(
            eq(schema.requisitionLine.requisition_id, requisitionId),
            sql`${schema.requisitionLine.line_id} <> ${line.line_id}`,
            eq(schema.requisitionLine.destination_location_id, destinationId),
          ),
        );
      const twin = others.find((o) => o.item_id === itemId);
      if (twin)
        throw new BadRequestException(
          `Line ${line.line_seq}: ${dest.code} already has ${item.item_name} on line ${twin.line_seq} (Requisition row 9).`,
        );
      if (dest.locationType === 'SILO' && others.length) {
        throw new BadRequestException(
          `Line ${line.line_seq}: ${dest.code} already receives a different feed on line ${others[0].line_seq}; a silo cannot hold two feeds at once (checkpoint 4).`,
        );
      }
    }
    let held: { item_id: string; on_hand_qty: number } | null = null;
    if (dest.locationType === 'SILO')
      held =
        (
          await this.siloFeed.currentItems([destinationId], companyId, tenantId)
        ).get(destinationId) ?? null;
    const reasonMaster = edit.reason_id
      ? await this.activeReason(edit.reason_id, companyId, tenantId)
      : line.reason_id
        ? await this.activeReason(line.reason_id, companyId, tenantId)
        : null;
    const reason =
      edit.reason_id !== undefined
        ? (reasonMaster?.label ?? null)
        : edit.exception_reason !== undefined
          ? edit.exception_reason?.trim() || null
          : (reasonMaster?.label ?? exceptionReasonOf(line.description));
    const problems = lineChangeProblems({
      requiredItemId: requirement?.feed_item_id ?? null,
      itemId,
      exceptionReason: reason,
      destination: {
        locationType: dest.locationType,
        heldItemId: held?.item_id ?? null,
        heldBalanceKg: held?.on_hand_qty ?? 0,
      },
    });
    if (problems.length)
      throw new BadRequestException(
        problems.map((p) => `Line ${line.line_seq}: ${p}`).join(' '),
      );
    const exception =
      requirement?.feed_item_id && itemId !== requirement.feed_item_id
        ? reason
        : null;
    return {
      item_id: itemId,
      destination_location_id: destinationId,
      source_type: dest.locationType,
      feed_type: feedTypeOf(dest, resolveItemFeedForm(item)),
      reason_id: exception ? (reasonMaster?.reason_id ?? null) : null,
      description: (exception
        ? `${EXCEPTION_PREFIX}${exception}`
        : item.item_name
      ).slice(0, 200),
      ...(itemChanged || destinationChanged
        ? {
            quantity_edited: true,
            // Review finding (Important 3, Task 9): these columns were computed by recommendLines for
            // the OLD (destination, item) pair. Recomputing them here would mean re-running the forecast
            // engine for the new pair inside an edit/submit request — not cleanly possible in this code
            // path — so blank them instead: a visibly absent value (web renders "—") is honest, where the
            // old silo's exceeds_silo_capacity carried over would silently miss a real capacity warning on
            // the new silo. exceeds_silo_capacity itself is NOT NULL; it is set false here and the web
            // (feed-requisition-document.tsx) treats a null system_balance_kg on the row as "unknown" and
            // shows "—" in the warning cell rather than rendering false as a confident "no warning".
            // quantity_edited makes the line the farm's own (Ruling M9): planDraftUpsert's wasEdited keeps
            // it untouched on every later auto-draft rerun (the same treatment the breakdown already gets,
            // Task 9 Concern 3), so these stay blank for the life of this line rather than being silently
            // refreshed — a visible "—" the farm can act on, not a number nobody recomputed.
            system_balance_kg: null,
            daily_requirement_kg: null,
            days_remaining: null,
            first_shortage_date: null,
            recommended_qty_kg: null,
            unrounded_need_kg: null,
            exceeds_silo_capacity: false,
            // M5 (final whole-branch review): recommended_delivery_date is the OLD
            // (destination, item) pair's drafted date, same as the six columns above
            // it — left in place, deliveryDateNeedsRemarks (Req. row 29) would keep
            // comparing a date the farm proposes now against a recommendation that
            // was never computed for this pairing. null here is the same "nothing
            // to differ from" state a manual line starts in (rules.ts).
            recommended_delivery_date: null,
          }
        : {}),
    };
  }

  /** PUT: edit quantities, delivery dates and remarks of an open requisition of the caller's own farm. */
  async update(
    id: string,
    dto: UpdateFeedRequisitionDto,
    tenantId: string,
    user: UserCtx,
  ) {
    const { farmId, companyId } = await this.resolveOwnFarm(id, tenantId, user);
    return this.forecast.withFarmScope(farmId, companyId, async () => {
      await withTenantTransaction(this.cls, async () => {
        await this.lockOpen(id, tenantId, farmId, companyId);
        await this.applyLineEdits(id, dto.lines, farmId, companyId, tenantId);
        if (dto.lines?.length)
          await this.assertQuantityRules(
            this.quantityLinesOf(await this.linesForCheck(id)),
            farmId,
            companyId,
            tenantId,
          );
        await this.db
          .update(schema.requisition)
          .set({
            ...(dto.remarks !== undefined
              ? { remarks: dto.remarks?.trim() || null }
              : {}),
            updated_by: user?.userId ?? null,
          })
          .where(eq(schema.requisition.requisition_id, id));
      });
      return this.readView(id, tenantId);
    });
  }

  /**
   * Rishi, 30 Oct: the quantity rules every feed requisition meets on create, edit, submit and approve
   * (quantityProblems) — whole compartments or bags, and no silo filled past its capacity on the Proposed
   * Delivery Date. The silo's stock that day is the live forecast's projection for the farm. A caller that
   * already holds the settings, destinations, forecast or silo stock passes them (`known`) — `settings` also
   * when the form showed other ones (a saved calculation's); anything not passed is read here.
   */
  private async assertQuantityRules(
    lines: Array<{
      label: string;
      itemName: string;
      quantityKg: number;
      feedType: FeedType | null;
      destinationLocationId: string;
      deliveryDate: string;
    }>,
    farmId: string,
    companyId: string,
    tenantId: string,
    known: {
      settings?: { bulkMultipleKg: number; bagSizeKg: number };
      destinations?: Map<string, Destination>;
      sourceBalances?: SourceBalancePoint[];
      onHandKg?: Map<string, number>;
    } = {},
  ): Promise<void> {
    if (!lines.length) return;
    const { bulkMultipleKg, bagSizeKg } =
      known.settings ??
      toFarmFeedSettings(
        await this.feedSettings.resolveForFeedPlanning(companyId, farmId),
      );
    const destinations =
      known.destinations ??
      (await this.loadDestinations(
        lines.map((l) => l.destinationLocationId),
        tenantId,
      ));
    const checked = lines.map((l) => {
      const dest = destinations.get(l.destinationLocationId);
      return {
        ...l,
        destinationCode: dest?.code ?? '',
        capacityKg: dest?.locationType === 'SILO' ? dest.capacityKg : null,
      };
    });
    let stockOn: (siloId: string, date: string) => number = () => 0;
    const siloIds = [
      ...new Set(
        checked
          .filter((l) => l.capacityKg !== null)
          .map((l) => l.destinationLocationId),
      ),
    ];
    if (siloIds.length) {
      let balances = known.sourceBalances;
      if (!balances) {
        const clock = await this.forecast.farmToday(companyId, tenantId);
        balances = (
          await this.forecast.computeForFarm(
            farmId,
            companyId,
            tenantId,
            draftForecastRange(clock.today, undefined),
            clock,
          )
        ).sourceBalances;
      }
      let onHand = known.onHandKg;
      if (!onHand) {
        const residents = await this.siloFeed.currentItems(
          siloIds,
          companyId,
          tenantId,
        );
        onHand = new Map(
          siloIds.map((id) => [id, residents.get(id)?.on_hand_qty ?? 0]),
        );
      }
      const points = balances ?? [];
      const held = onHand;
      stockOn = (siloId, date) =>
        projectedSiloStockKg(points, siloId, date, held.get(siloId) ?? 0);
    }
    const problems = quantityProblems({
      lines: checked,
      bulkMultipleKg,
      bagSizeKg,
      stockOn,
    });
    if (problems.length) throw new BadRequestException(problems.join(' '));
  }

  /** The lines as approvalProblems and assertQuantityRules read them (checkpoint 18). */
  private async linesForCheck(requisitionId: string): Promise<ApprovalLine[]> {
    const lines = await this.db
      .select({
        line_seq: schema.requisitionLine.line_seq,
        description: schema.requisitionLine.description,
        item_name: schema.itemMaster.item_name,
        quantity: schema.requisitionLine.quantity,
        recommended: schema.requisitionLine.recommended_qty_kg,
        recommended_delivery_date:
          schema.requisitionLine.recommended_delivery_date,
        proposed_delivery_date: schema.requisitionLine.proposed_delivery_date,
        feed_type: schema.requisitionLine.feed_type,
        destination_location_id: schema.requisitionLine.destination_location_id,
      })
      .from(schema.requisitionLine)
      .leftJoin(
        schema.itemMaster,
        eq(schema.itemMaster.item_id, schema.requisitionLine.item_id),
      )
      .where(eq(schema.requisitionLine.requisition_id, requisitionId))
      .orderBy(schema.requisitionLine.line_seq);
    return lines.map((l) => ({
      // Task 9: description may carry an item exception reason ("Exception: …") rather than the item's
      // name — item_name is null only when item_master's join fails to resolve one (M7, final whole-branch
      // review: this used to fall back to '' specifically for an exception line, so its approvalProblems
      // message read "Line 10000 ()" — blank parens, naming nothing). description is always non-empty
      // here, so falling back to it unconditionally gives at least the exception reason, never blank.
      lineSeq: l.line_seq,
      itemName: l.item_name ?? l.description ?? '',
      quantityKg: Number(l.quantity),
      recommendedQtyKg: l.recommended == null ? null : Number(l.recommended),
      recommendedDeliveryDate: l.recommended_delivery_date ?? null,
      proposedDeliveryDate: l.proposed_delivery_date ?? '',
      // Review finding (Important 4, Task 9): header Remarks are also required on an item exception (row 36).
      itemException: exceptionReasonOf(l.description) !== null,
      feedType: (l.feed_type as FeedType | null) ?? null,
      destinationLocationId: l.destination_location_id ?? null,
    }));
  }

  /** The lines' stored balance and first shortage, with their silo's low level, as approvalUrgency reads them. */
  private async urgencyLines(requisitionId: string): Promise<UrgencyLine[]> {
    const L = schema.locationMaster;
    const rows = await this.db
      .select({
        location_type: L.location_type,
        low_level_kg: L.low_level_kg,
        system_balance_kg: schema.requisitionLine.system_balance_kg,
        first_shortage_date: schema.requisitionLine.first_shortage_date,
      })
      .from(schema.requisitionLine)
      .leftJoin(
        L,
        eq(L.location_id, schema.requisitionLine.destination_location_id),
      )
      .where(eq(schema.requisitionLine.requisition_id, requisitionId));
    return rows.map((r) => ({
      isSilo: !!r.location_type && r.location_type !== 'STORE',
      systemBalanceKg:
        r.system_balance_kg == null ? null : Number(r.system_balance_kg),
      lowLevelKg: r.low_level_kg == null ? null : Number(r.low_level_kg),
      firstShortageDate: r.first_shortage_date
        ? String(r.first_shortage_date).slice(0, 10)
        : null,
    }));
  }

  /** linesForCheck as assertQuantityRules reads them. */
  private quantityLinesOf(lines: ApprovalLine[]) {
    return lines
      .filter((l) => !!l.destinationLocationId && !!l.proposedDeliveryDate)
      .map((l) => ({
        label: `Line ${l.lineSeq}`,
        itemName: l.itemName,
        quantityKg: l.quantityKg,
        feedType: l.feedType ?? null,
        destinationLocationId: l.destinationLocationId!,
        deliveryDate: l.proposedDeliveryDate,
      }));
  }

  /**
   * D25 (Rishi, 27 Sep): the farm submits its requisition to the Approvals
   * inbox. Own farm only (resolveOwnFarm, checkpoint 19); last edits are
   * applied first, then the remarks rule is checked (S8: a requisition that
   * needs remarks — more than 20 % off, checkpoint 18, or past its deadline,
   * checkpoint 22 — never reaches an approver without them). The request and
   * the status change commit together; the farm's alerts are re-evaluated
   * after, so the REQ_DEADLINE reminder reads "waiting for approval" at once.
   */
  async submit(
    id: string,
    dto: UpdateFeedRequisitionDto,
    tenantId: string,
    user: UserCtx,
  ) {
    const { farmId, companyId } = await this.resolveOwnFarm(id, tenantId, user);
    await this.forecast.withFarmScope(farmId, companyId, () =>
      withTenantTransaction(this.cls, async () => {
        // The farm first, as createManual locks: two requisitions of one farm cannot both pass the daily limit.
        await this.lockFarm(farmId, tenantId);
        const row = await this.lockOpen(id, tenantId, farmId, companyId);
        await this.applyLineEdits(id, dto.lines, farmId, companyId, tenantId);
        const lines = await this.linesForCheck(id);
        const remarks =
          dto.remarks !== undefined
            ? dto.remarks?.trim() || null
            : row.remarks?.trim() || null;
        const { today } = await this.forecast.farmToday(companyId, tenantId);
        const problems = approvalProblems({
          lines,
          remarks,
          today,
          submissionDeadline: row.submission_deadline,
        });
        if (problems.length) throw new BadRequestException(problems.join(' '));
        await this.assertQuantityRules(
          this.quantityLinesOf(lines),
          farmId,
          companyId,
          tenantId,
        );
        // Inside the transaction and after the edits: a refusal rolls them back, and the pair checked is the one sent.
        const gate = await this.sendGate(id, farmId, companyId, tenantId);
        if (gate.problems.length)
          throw new BadRequestException(gate.problems.join(' '));
        const totalKg = lines.reduce((sum, l) => sum + l.quantityKg, 0);
        const requestId = await this.approvals.submitFarmDocument(
          {
            documentType: FEED_APPROVAL_DOC_TYPE,
            documentId: id,
            documentNo: row.req_no,
            farmId,
            companyId,
            title: `Feed requisition ${row.req_no}`,
            // Rishi, 2 Nov: no line priority; the urgency is worked out now from what the lines stored.
            urgency: approvalUrgency(today, await this.urgencyLines(id)),
            itemOrStage: 'Feed',
            requestedQty: totalKg.toLocaleString('en-US', {
              maximumFractionDigits: 2,
            }),
            uom: 'KG',
            justification: remarks,
          },
          tenantId,
          user,
        );
        await this.db
          .update(schema.requisition)
          .set({
            status: 'PENDING_APPROVAL',
            approval_request_id: requestId,
            remarks,
            updated_by: user?.userId ?? null,
          })
          .where(eq(schema.requisition.requisition_id, id));
      }),
    );
    await this.feedAlerts.evaluateFarmSafely(farmId, companyId, tenantId);
    const view = await this.forecast.withFarmScope(farmId, companyId, () =>
      this.readView(id, tenantId),
    );
    await this.afterSubmitAlerts(view, id, { farmId, companyId, tenantId });
    return view;
  }

  /** Whether the saved lines could be sent now, so the open requisition can say why not. Reads only. */
  async submitGate(id: string, tenantId: string, user: UserCtx) {
    const { farmId, companyId } = await this.resolveOwnFarm(id, tenantId, user);
    return this.forecast.withFarmScope(farmId, companyId, () =>
      this.sendGate(id, farmId, companyId, tenantId),
    );
  }

  /**
   * Client rule (29 Nov): dailyLimitProblems over the saved lines and the farm's other sent feed orders for their
   * delivery dates. Only submit and approval make an order count, and both take the farm lock before their first
   * plain read, so the REPEATABLE READ snapshot these reads answer from already holds every order committed under
   * that lock. Keep that order. The reads lock nothing: a locking sum takes requisition then line, the reverse of
   * shipment and receipt posting (syncRequisitionFulfilment), and the two deadlock. The submit gate only reads.
   */
  private async dailyLimitCheck(
    requisitionId: string,
    farmId: string,
    companyId: string,
    tenantId: string,
  ): Promise<string[]> {
    const { dailyOrderLimitKg } =
      await this.feedSettings.resolveForFeedPlanning(companyId, farmId);
    if (dailyOrderLimitKg == null) return [];
    const L = schema.requisitionLine;
    const R = schema.requisition;
    const fields = {
      deliveryDate: L.proposed_delivery_date,
      quantity: L.quantity,
    };
    const dated = (
      rows: Array<{ deliveryDate: string | null; quantity: string }>,
    ) =>
      rows.map((r) => ({
        deliveryDate: r.deliveryDate,
        quantityKg: Number(r.quantity),
      }));
    const lines = dated(
      await this.db
        .select(fields)
        .from(L)
        .where(eq(L.requisition_id, requisitionId)),
    );
    const dates = [
      ...new Set(
        lines.flatMap((l) => (l.deliveryDate ? [l.deliveryDate] : [])),
      ),
    ];
    if (!dates.length) return [];
    const ordered = dated(
      await this.db
        .select(fields)
        .from(L)
        .innerJoin(R, eq(R.requisition_id, L.requisition_id))
        .where(
          and(
            eq(R.tenant_id, tenantId),
            eq(R.company_id, companyId),
            eq(R.farm_id, farmId),
            eq(R.doc_type, FEED_DOC_TYPE),
            isNull(R.deleted_at),
            ne(R.requisition_id, requisitionId),
            notInArray(R.status, UNSENT_OR_DEAD_FEED_STATUSES),
            inArray(L.proposed_delivery_date, dates),
          ),
        ),
    );
    return dailyLimitProblems({ limitKg: dailyOrderLimitKg, lines, ordered });
  }

  /** The facts sendGateProblems reads: the saved lines, today's posted counts and the silos' ledger history. */
  private async sendGate(
    requisitionId: string,
    farmId: string,
    companyId: string,
    tenantId: string,
  ): Promise<{ allowed: boolean; today: string; problems: string[] }> {
    const { today, timeZone } = await this.forecast.farmToday(
      companyId,
      tenantId,
    );
    const overLimit = await this.dailyLimitCheck(
      requisitionId,
      farmId,
      companyId,
      tenantId,
    );
    const countedPairs = new Set<string>();
    const countedSilos = new Set<string>();
    const countablePairs = new Set<string>();
    const countableSilos = new Set<string>();
    const result = (lines: Parameters<typeof sendGateProblems>[0]['lines']) => {
      const problems = [
        ...sendGateProblems({
          today,
          lines,
          countedPairs,
          countedSilos,
          countablePairs,
          countableSilos,
        }),
        ...overLimit,
      ];
      return { allowed: !problems.length, today, problems };
    };
    // Not Sunday: the rule answers without looking at a line.
    if (!isSundayDay(today)) return result([]);

    const rows = await this.db
      .select({
        line_seq: schema.requisitionLine.line_seq,
        item_id: schema.requisitionLine.item_id,
        destination_location_id: schema.requisitionLine.destination_location_id,
        item_name: schema.itemMaster.item_name,
        location_code: schema.locationMaster.location_code,
        location_type: schema.locationMaster.location_type,
      })
      .from(schema.requisitionLine)
      .leftJoin(
        schema.itemMaster,
        eq(schema.itemMaster.item_id, schema.requisitionLine.item_id),
      )
      .leftJoin(
        schema.locationMaster,
        eq(
          schema.locationMaster.location_id,
          schema.requisitionLine.destination_location_id,
        ),
      )
      .where(eq(schema.requisitionLine.requisition_id, requisitionId))
      .orderBy(schema.requisitionLine.line_seq);
    const lines = rows.map((r) => ({
      lineSeq: r.line_seq,
      itemName: r.item_name ?? '',
      itemId: r.item_id,
      destinationId: r.destination_location_id,
      destinationCode: r.location_code ?? '',
      isStore: r.location_type === 'STORE',
    }));
    const siloIds = [
      ...new Set(
        lines.flatMap((l) =>
          !l.isStore && l.destinationId ? [l.destinationId] : [],
        ),
      ),
    ];
    if (!siloIds.length) return result(lines);

    const C = schema.feedStockCount;
    const CL = schema.feedStockCountLine;
    const since = Math.floor(Date.now() / 1000) - 3 * 86_400;
    const counts = await this.db
      .select({
        silo_id: CL.silo_id,
        item_id: CL.item_id,
        // counted_at holds the session's wall clock (FROM_UNIXTIME): read the instant, never the string.
        epoch: sql<number>`UNIX_TIMESTAMP(${C.counted_at})`,
      })
      .from(CL)
      .innerJoin(C, eq(C.count_id, CL.count_id))
      .where(
        and(
          eq(C.tenant_id, tenantId),
          eq(C.company_id, companyId),
          eq(C.farm_id, farmId),
          eq(C.status, 'POSTED'),
          inArray(CL.silo_id, siloIds),
          sql`${C.counted_at} >= FROM_UNIXTIME(${since})`,
        ),
      );
    for (const c of counts) {
      if (todayInZone(timeZone, Number(c.epoch) * 1000) !== today) continue;
      countedSilos.add(c.silo_id);
      countedPairs.add(lineKey(c.silo_id, c.item_id));
    }

    // The same history a count builds its lines from (InventoryLedgerService.getSiloStockEvidenceAsOf).
    const L = schema.inventoryLedger;
    const history = await this.db
      .select({ warehouse_id: L.warehouse_id, item_id: L.item_id })
      .from(L)
      .where(
        and(
          eq(L.tenant_id, tenantId),
          eq(L.company_id, companyId),
          inArray(L.warehouse_id, siloIds),
          inArray(L.entry_type, ['POSITIVE', 'NEGATIVE', 'TRANSFER']),
        ),
      )
      .groupBy(L.warehouse_id, L.item_id);
    for (const h of history) {
      if (!h.warehouse_id || !h.item_id) continue;
      countableSilos.add(h.warehouse_id);
      countablePairs.add(lineKey(h.warehouse_id, h.item_id));
    }
    return result(lines);
  }

  /**
   * After a submit: the draft notice (AUTO_DRAFTED) closes, and every line into a silo that still holds a different
   * item raises a CHANGEOVER task for the farm (checkpoint 5) — one per requisition and silo, closed by the
   * evaluator once the silo no longer holds the old item. Never fails the submit.
   */
  private async afterSubmitAlerts(
    view: any,
    id: string,
    ctx: { farmId: string; companyId: string; tenantId: string },
  ): Promise<void> {
    try {
      await this.feedAlerts.resolveEvent(
        { companyId: ctx.companyId, tenantId: ctx.tenantId },
        'AUTO_DRAFTED',
        [id],
        'CLOSED',
      );
    } catch (error) {
      this.logger.warn(
        `AUTO_DRAFTED alert not closed: ${(error as Error).message}`,
      );
    }
    const reqNo = view?.req_no ?? 'the requisition';
    for (const line of view?.lines ?? []) {
      if (!line.changeover_warning || !line.destination_location_id) continue;
      await this.feedAlerts.raiseEventSafely(ctx, {
        eventType: 'CHANGEOVER',
        subjectType: 'REQUISITION',
        subjectId: id,
        dedupSuffix: `${id}|${line.destination_location_id}`,
        itemId: line.item_id ?? null,
        title: `Silo changeover needed: ${line.destination_code ?? 'silo'}`,
        message: `${reqNo}: ${line.changeover_warning}`,
      });
    }
  }

  /**
   * The requisition an approval request decides, locked. The request row has
   * already passed the inbox's farm scope for this approver (farmConditions),
   * so the requisition is found by the request's own document, company and
   * farm — never by the caller's pin — and must still be waiting on exactly
   * this request: a withdrawn-and-resubmitted requisition answers only to its
   * newest request.
   */
  private async lockForApproval(request: ApprovalRequestRow, tenantId: string) {
    const [row] = await this.db
      .select()
      .from(schema.requisition)
      .where(
        and(
          eq(schema.requisition.requisition_id, request.document_id ?? ''),
          eq(schema.requisition.tenant_id, tenantId),
          eq(schema.requisition.doc_type, FEED_DOC_TYPE),
          eq(schema.requisition.company_id, request.company_id),
          isNull(schema.requisition.deleted_at),
        ),
      )
      .limit(1)
      .for('update');
    if (!row || row.farm_id !== request.farm_id)
      throw new NotFoundException('Requisition not found.');
    if (
      row.status !== 'PENDING_APPROVAL' ||
      row.approval_request_id !== request.request_id
    ) {
      throw new BadRequestException(
        `Requisition ${row.req_no} is not waiting for this approval.`,
      );
    }
    return row;
  }

  /**
   * D25: the inbox's decision, inside its transaction. Approval needs the
   * requisition approve grant as well as the inbox's (S5: approving commits
   * the mill), and re-checks the remarks rule on the approval day with the
   * approver's remarks or the saved ones — D25 keeps checkpoints 18 and 22 at
   * approval. Either decision appends what the approver wrote to the farm's
   * own remarks; neither replaces them (F6).
   */
  private async decideFromApproval(
    request: ApprovalRequestRow,
    decision: 'APPROVED' | 'REJECTED',
    remarks: string | null,
    tenantId: string,
    user: UserCtx,
  ) {
    // Farm before requisition, the order submit takes them in — and before this transaction's first plain read
    // (assertMayDecide's), which dailyLimitCheck depends on. Everything the inbox read before this was a locking read.
    if (decision === 'APPROVED' && request.farm_id)
      await this.lockFarm(request.farm_id, tenantId);
    await this.assertMayDecide(user);
    const row = await this.lockForApproval(request, tenantId);
    // D25 (Rishi, 1 Oct): a person may not approve a requisition they created;
    // a Farm Manager *may* approve a system-generated forecast draft for their
    // farm, which is the path an auto-drafted cycle takes. So the refusal keys
    // on how the document was raised, not on the user type. decisions.md
    // 2026-10-07 supersedes this for TENANT_ADMIN, COMPANY_ADMIN and OPERATIONAL_ADMIN
    // (maySelfApprove, shared with the common requisition's two enforcement
    // points) — every other type, including SYSTEM_ADMIN (not yet decided),
    // is still refused. This check stays its own inline test rather than
    // calling the common requisition's isSelfApproval: that helper keys on
    // row.created_by / row.requester_user_id only, while this one is
    // deliberately broader — it also refuses on the approval request's own
    // requested_by, which the common row does not carry.
    if (
      decision === 'APPROVED' &&
      user?.userId &&
      !maySelfApprove(user.userType) &&
      row.source === 'MANUAL_ENTRY' &&
      (request.requested_by === user.userId || row.created_by === user.userId)
    ) {
      throw new ForbiddenException(
        'You may not approve a requisition you created. Another authorized approver must decide it.',
      );
    }
    if (decision === 'REJECTED') {
      if (!remarks)
        throw new BadRequestException('A rejection reason is required.');
      await this.db
        .update(schema.requisition)
        .set({
          status: 'REJECTED',
          approval_status: 'REJECTED',
          remarks: row.remarks
            ? `${row.remarks}\nRejected: ${remarks}`
            : `Rejected: ${remarks}`,
          updated_by: user?.userId ?? null,
        })
        .where(eq(schema.requisition.requisition_id, row.requisition_id));
      return;
    }
    const finalRemarks = remarks || row.remarks?.trim() || null;
    const { today } = await this.forecast.farmToday(row.company_id, tenantId);
    const checkLines = await this.linesForCheck(row.requisition_id);
    const problems = approvalProblems({
      lines: checkLines,
      remarks: finalRemarks,
      today,
      submissionDeadline: row.submission_deadline,
    });
    if (problems.length) throw new BadRequestException(problems.join(' '));
    if (row.farm_id) {
      await this.assertQuantityRules(
        this.quantityLinesOf(checkLines),
        row.farm_id,
        row.company_id,
        tenantId,
      );
      const overLimit = await this.dailyLimitCheck(
        row.requisition_id,
        row.farm_id,
        row.company_id,
        tenantId,
      );
      if (overLimit.length) throw new BadRequestException(overLimit.join(' '));
    }
    // F6: append, as a rejection does. Replacing threw away the farm's own
    // justification — the very thing checkpoints 18 and 22 asked it for.
    const storedRemarks = remarks
      ? row.remarks?.trim()
        ? `${row.remarks.trim()}\nApproved: ${remarks}`
        : `Approved: ${remarks}`
      : (row.remarks ?? null);
    await this.db
      .update(schema.requisition)
      .set({
        status: 'APPROVED',
        approval_status: 'APPROVED',
        remarks: storedRemarks,
        approved_by: user?.userId ?? null,
        approved_at: nowTs(),
        updated_by: user?.userId ?? null,
      })
      .where(eq(schema.requisition.requisition_id, row.requisition_id));
  }

  /** S9: a withdrawn request hands the requisition back to the farm as a draft. */
  private async withdrawFromApproval(
    request: ApprovalRequestRow,
    tenantId: string,
    user: UserCtx,
  ) {
    const row = await this.lockForApproval(request, tenantId);
    await this.db
      .update(schema.requisition)
      .set({
        status: 'DRAFT',
        approval_request_id: null,
        updated_by: user?.userId ?? null,
      })
      .where(eq(schema.requisition.requisition_id, row.requisition_id));
  }

  /**
   * The active mill BIN assignments for these feed items on the production
   * date — the read-model's copy of Release's lookup, shared by the Release
   * gate (feedReleaseBlockReason) and each line's Mill Loading Bin
   * (resolveLoadingBinId, Req. r32) so the two never disagree.
   */
  private activeBinAssignments(
    companyId: string,
    productionDate: string | null,
    itemIds: string[],
    tenantId: string,
  ): Promise<FeedBinAssignmentInput[]> {
    return activeBinAssignmentsQuery(
      this.db,
      companyId,
      [productionDate],
      itemIds,
      tenantId,
    );
  }

  /**
   * A1 (10 Oct), Req. §1 r37/r39: who raised the requisition and every
   * transfer it is linked to. The login is user_master.email and the
   * department the Cost Centre Master name, as the common requisition
   * resolves requester_login (requisition.service.ts findOne). A forecast or
   * run-made requisition records no requester, so its creator stands in, with
   * the creator's own department.
   */
  private async readRequesterAndTransfers(
    req: typeof schema.requisition.$inferSelect,
    tenantId: string,
  ) {
    const requesterId = req.requester_user_id ?? req.created_by ?? null;
    const [requester] = requesterId
      ? await this.db
          .select({
            user_id: schema.userMaster.user_id,
            email: schema.userMaster.email,
            department_id: schema.userMaster.department_id,
          })
          .from(schema.userMaster)
          .where(
            and(
              eq(schema.userMaster.tenant_id, tenantId),
              eq(schema.userMaster.user_id, requesterId),
            ),
          )
          .limit(1)
      : [];
    const departmentId =
      req.requester_department_id ?? requester?.department_id ?? null;
    const [department] =
      departmentId && req.company_id
        ? await this.db
            .select({
              cost_center_id: schema.costCenterMaster.cost_center_id,
              cost_center_name: schema.costCenterMaster.cost_center_name,
            })
            .from(schema.costCenterMaster)
            .where(
              and(
                eq(schema.costCenterMaster.tenant_id, tenantId),
                eq(schema.costCenterMaster.company_id, req.company_id),
                eq(schema.costCenterMaster.cost_center_id, departmentId),
              ),
            )
            .limit(1)
        : [];
    const linked = await this.db
      .select({
        transfer_id: schema.stockTransfer.transfer_id,
        transfer_no: schema.stockTransfer.transfer_no,
      })
      .from(schema.feedRequisitionTransfer)
      .innerJoin(
        schema.stockTransfer,
        eq(
          schema.stockTransfer.transfer_id,
          schema.feedRequisitionTransfer.transfer_id,
        ),
      )
      .where(
        and(
          eq(schema.feedRequisitionTransfer.tenant_id, tenantId),
          eq(schema.feedRequisitionTransfer.requisition_id, req.requisition_id),
          isNull(schema.stockTransfer.deleted_at),
        ),
      )
      .orderBy(schema.stockTransfer.transfer_no);
    return {
      requester_login: requester?.email ?? null,
      requester_department_name: department?.cost_center_name ?? null,
      linked_transfers: linked.map((t) => ({
        transfer_id: t.transfer_id,
        transfer_no: t.transfer_no,
      })),
    };
  }

  /**
   * The requisition view, read under the farm scope the caller already set
   * (withFarmScope). Task 9: the document — `header` carries the workbook's
   * §1 fields (rows 6, 9–10, 16, 26–29, 37, 39 and the Engine Step 9 run no.)
   * and each line its §2 display fields and its batch/house breakdown (B1).
   * The top-level farm_total_requested_kg / truck_target_kg / truck_trips stay
   * for callers written before the header existed.
   */
  private async readTransferViews(requisitionId: string, tenantId: string) {
    const transfers = await this.db
      .select({
        transfer_id: schema.stockTransfer.transfer_id,
        transfer_no: schema.stockTransfer.transfer_no,
        status: schema.stockTransfer.status,
        posting_date: schema.stockTransfer.posting_date,
        from_warehouse_id: schema.stockTransfer.from_warehouse_id,
        to_warehouse_id: schema.stockTransfer.to_warehouse_id,
        bin_assignment_id: schema.feedRequisitionTransfer.bin_assignment_id,
        company_id: schema.stockTransfer.company_id,
      })
      .from(schema.feedRequisitionTransfer)
      .innerJoin(
        schema.stockTransfer,
        eq(
          schema.stockTransfer.transfer_id,
          schema.feedRequisitionTransfer.transfer_id,
        ),
      )
      .where(
        and(
          eq(schema.feedRequisitionTransfer.tenant_id, tenantId),
          eq(schema.feedRequisitionTransfer.requisition_id, requisitionId),
          isNull(schema.stockTransfer.deleted_at),
        ),
      );
    const transferIds = transfers.map((transfer) => transfer.transfer_id);
    if (!transferIds.length) return [];

    const transferLines = await this.db
      .select({
        transfer_line_id: schema.stockTransferLine.line_id,
        transfer_id: schema.stockTransferLine.transfer_id,
        requisition_line_id: schema.stockTransferLine.requisition_line_id,
        item_id: schema.stockTransferLine.item_id,
        item_code: schema.itemMaster.item_code,
        item_name: schema.itemMaster.item_name,
        quantity: schema.stockTransferLine.quantity,
        uom: schema.stockTransferLine.uom,
      })
      .from(schema.stockTransferLine)
      .leftJoin(
        schema.itemMaster,
        eq(schema.itemMaster.item_id, schema.stockTransferLine.item_id),
      )
      .where(inArray(schema.stockTransferLine.transfer_id, transferIds));
    const lineIds = transferLines.map((line) => line.transfer_line_id);
    const shipped = lineIds.length
      ? await this.db
          .select({
            line_id: schema.transferShipmentLine.line_id,
            quantity: sql<string>`SUM(${schema.transferShipmentLine.quantity})`,
          })
          .from(schema.transferShipmentLine)
          .where(inArray(schema.transferShipmentLine.line_id, lineIds))
          .groupBy(schema.transferShipmentLine.line_id)
      : [];
    const received = lineIds.length
      ? await this.db
          .select({
            line_id: schema.transferReceiptLine.line_id,
            quantity: sql<string>`SUM(${schema.transferReceiptLine.quantity})`,
          })
          .from(schema.transferReceiptLine)
          .where(inArray(schema.transferReceiptLine.line_id, lineIds))
          .groupBy(schema.transferReceiptLine.line_id)
      : [];
    const shippedByLine = new Map(
      shipped.map((entry) => [entry.line_id, Number(entry.quantity)]),
    );
    const receivedByLine = new Map(
      received.map((entry) => [entry.line_id, Number(entry.quantity)]),
    );

    const shipments = await this.db
      .select({
        shipment_id: schema.transferShipment.shipment_id,
        transfer_id: schema.transferShipment.transfer_id,
        shipment_no: schema.transferShipment.shipment_no,
        shipment_date: schema.transferShipment.shipment_date,
      })
      .from(schema.transferShipment)
      .where(
        and(
          inArray(schema.transferShipment.transfer_id, transferIds),
          isNull(schema.transferShipment.deleted_at),
        ),
      );
    const shipmentIds = shipments.map((shipment) => shipment.shipment_id);
    const shipmentLines = shipmentIds.length
      ? await this.db
          .select({
            shipment_id: schema.transferShipmentLine.shipment_id,
            line_id: schema.transferShipmentLine.line_id,
            quantity: schema.transferShipmentLine.quantity,
          })
          .from(schema.transferShipmentLine)
          .where(inArray(schema.transferShipmentLine.shipment_id, shipmentIds))
      : [];
    const receiptByShipmentLine = shipmentIds.length
      ? await this.db
          .select({
            shipment_id: schema.transferReceipt.shipment_id,
            line_id: schema.transferReceiptLine.line_id,
            quantity: sql<string>`SUM(${schema.transferReceiptLine.quantity})`,
          })
          .from(schema.transferReceiptLine)
          .innerJoin(
            schema.transferReceipt,
            eq(
              schema.transferReceipt.receipt_id,
              schema.transferReceiptLine.receipt_id,
            ),
          )
          .where(
            and(
              inArray(schema.transferReceipt.shipment_id, shipmentIds),
              isNull(schema.transferReceipt.deleted_at),
            ),
          )
          .groupBy(
            schema.transferReceipt.shipment_id,
            schema.transferReceiptLine.line_id,
          )
      : [];
    const receivedForShipment = new Map(
      receiptByShipmentLine.map((entry) => [
        `${entry.shipment_id}:${entry.line_id}`,
        Number(entry.quantity),
      ]),
    );
    // W2T (Requisition row 148): the compartment each line came in, from its loading sheet.
    const reqLineIds = [
      ...new Set(
        transferLines
          .map((line) => line.requisition_line_id)
          .filter((v): v is string => !!v),
      ),
    ];
    const loadingSheets = reqLineIds.length
      ? await this.db
          .select({
            requisition_line_id: schema.feedLoadingSheet.requisition_line_id,
            loading_sheet_id: schema.feedLoadingSheet.loading_sheet_id,
            loading_sheet_no: schema.feedLoadingSheet.loading_sheet_no,
            compartment_no: schema.feedLoadingSheet.compartment_no,
            shipment_id: schema.feedLoadingSheet.shipment_id,
          })
          .from(schema.feedLoadingSheet)
          .where(
            and(
              inArray(schema.feedLoadingSheet.requisition_line_id, reqLineIds),
              eq(schema.feedLoadingSheet.tenant_id, tenantId),
              inArray(schema.feedLoadingSheet.company_id, [
                ...new Set(transfers.map((transfer) => transfer.company_id)),
              ]),
            ),
          )
      : [];
    // W2T: preserve detailed child rows for the receipt read model. The
    // parent compartment_no remains for older consumers; the receipt UI uses
    // these rows to show wrapped compartment + KG facts.
    const loadingSheetIds = loadingSheets.map(
      (sheet) => sheet.loading_sheet_id,
    );
    const loadingCompartments = loadingSheetIds.length
      ? await this.db
          .select({
            loading_sheet_id:
              schema.feedLoadingSheetCompartment.loading_sheet_id,
            compartment_no: schema.feedLoadingSheetCompartment.compartment_no,
            kg_loaded: schema.feedLoadingSheetCompartment.kg_loaded,
            loaded_by: schema.feedLoadingSheetCompartment.loaded_by,
            line_no: schema.feedLoadingSheetCompartment.line_no,
          })
          .from(schema.feedLoadingSheetCompartment)
          .where(
            inArray(
              schema.feedLoadingSheetCompartment.loading_sheet_id,
              loadingSheetIds,
            ),
          )
      : [];
    const compartmentsBySheet = new Map<string, typeof loadingCompartments>();
    for (const compartment of loadingCompartments) {
      const current =
        compartmentsBySheet.get(compartment.loading_sheet_id) ?? [];
      current.push(compartment);
      current.sort((a, b) => a.line_no - b.line_no);
      compartmentsBySheet.set(compartment.loading_sheet_id, current);
    }
    const sheetFor = (requisitionLineId: string | null, shipmentId: string) => {
      const forLine = loadingSheets.filter(
        (sheet) => sheet.requisition_line_id === requisitionLineId,
      );
      return (
        forLine.find((sheet) => sheet.shipment_id === shipmentId) ??
        forLine[0] ??
        null
      );
    };

    return transfers.map((transfer) => {
      const lines = transferLines
        .filter((line) => line.transfer_id === transfer.transfer_id)
        .map((line) => {
          const ordered = Number(line.quantity);
          const qtyShipped = shippedByLine.get(line.transfer_line_id) ?? 0;
          const qtyReceived = receivedByLine.get(line.transfer_line_id) ?? 0;
          return {
            ...line,
            quantity: ordered,
            qty_shipped: qtyShipped,
            qty_received: qtyReceived,
            balance_to_ship: Math.max(0, ordered - qtyShipped),
            remaining_to_receive: Math.max(0, qtyShipped - qtyReceived),
          };
        });
      const openShipments = shipments
        .filter((shipment) => shipment.transfer_id === transfer.transfer_id)
        .map((shipment) => ({
          ...shipment,
          lines: shipmentLines
            .filter((line) => line.shipment_id === shipment.shipment_id)
            .map((line) => {
              const shippedQty = Number(line.quantity);
              const receivedQty =
                receivedForShipment.get(
                  `${shipment.shipment_id}:${line.line_id}`,
                ) ?? 0;
              const transferLine = transferLines.find(
                (entry) => entry.transfer_line_id === line.line_id,
              );
              const sheet = sheetFor(
                transferLine?.requisition_line_id ?? null,
                shipment.shipment_id,
              );
              const compartments = sheet
                ? (compartmentsBySheet.get(sheet.loading_sheet_id) ?? []).map(
                    (compartment) => ({
                      compartment_no: compartment.compartment_no,
                      kg_loaded: Number(compartment.kg_loaded),
                      loaded_by: compartment.loaded_by,
                    }),
                  )
                : [];
              return {
                line_id: line.line_id,
                requisition_line_id: transferLine?.requisition_line_id ?? null,
                loading_sheet_id: sheet?.loading_sheet_id ?? null,
                loading_sheet_no: sheet?.loading_sheet_no ?? null,
                compartment_no: sheet?.compartment_no ?? null,
                compartments,
                loading_total_kg: compartments.length
                  ? compartments.reduce(
                      (total, compartment) => total + compartment.kg_loaded,
                      0,
                    )
                  : null,
                quantity: shippedQty,
                qty_received: receivedQty,
                remaining_to_receive: Math.max(0, shippedQty - receivedQty),
              };
            })
            .filter((line) => line.remaining_to_receive > 0),
        }))
        .filter((shipment) => shipment.lines.length > 0);
      return { ...transfer, lines, open_shipments: openShipments };
    });
  }

  private async readView(
    requisitionId: string,
    tenantId: string,
    _user?: UserCtx,
  ) {
    const [row] = await this.db
      .select({
        req: schema.requisition,
        farm_code: schema.locationMaster.location_code,
        farm_name: schema.locationMaster.location_name,
        approved_by_name: schema.userMaster.full_name,
        linked_transfer_no: schema.stockTransfer.transfer_no,
        forecast_run_no: schema.feedForecastRun.run_code,
      })
      .from(schema.requisition)
      .leftJoin(
        schema.locationMaster,
        eq(schema.locationMaster.location_id, schema.requisition.farm_id),
      )
      .leftJoin(
        schema.userMaster,
        eq(schema.userMaster.user_id, schema.requisition.approved_by),
      )
      .leftJoin(
        schema.stockTransfer,
        eq(
          schema.stockTransfer.transfer_id,
          schema.requisition.linked_transfer_id,
        ),
      )
      .leftJoin(
        schema.feedForecastRun,
        eq(
          schema.feedForecastRun.run_id,
          schema.requisition.feed_forecast_run_id,
        ),
      )
      .where(
        and(
          eq(schema.requisition.requisition_id, requisitionId),
          eq(schema.requisition.tenant_id, tenantId),
          eq(schema.requisition.doc_type, FEED_DOC_TYPE),
          isNull(schema.requisition.deleted_at),
          ...this.scopeConditions(),
        ),
      )
      .limit(1);
    if (!row)
      throw new NotFoundException(`Requisition '${requisitionId}' not found.`);
    let consolidationId = row.req.feed_consolidation_id;
    if (!consolidationId) {
      const [linked] = await this.db
        .select({
          consolidationId: schema.feedConsolidationLine.consolidation_id,
        })
        .from(schema.feedConsolidationLine)
        .innerJoin(
          schema.feedConsolidation,
          eq(
            schema.feedConsolidation.consolidation_id,
            schema.feedConsolidationLine.consolidation_id,
          ),
        )
        .where(
          and(
            eq(schema.feedConsolidationLine.requisition_id, requisitionId),
            eq(schema.feedConsolidation.tenant_id, tenantId),
          ),
        )
        .orderBy(desc(schema.feedConsolidation.created_at))
        .limit(1);
      consolidationId = linked?.consolidationId ?? null;
    }
    const consolidation = consolidationId
      ? ((
          await this.db
            .select({
              status: schema.feedConsolidation.status,
              consolidation_no: schema.feedConsolidation.consolidation_no,
            })
            .from(schema.feedConsolidation)
            .where(
              and(
                eq(schema.feedConsolidation.consolidation_id, consolidationId),
                eq(schema.feedConsolidation.tenant_id, tenantId),
              ),
            )
            .limit(1)
        )[0] ?? null)
      : null;
    // Keep the farm requisition detail explicit about what the mill changed.
    // The document status alone is ambiguous after a sheet is finalized, so
    // return the immutable consolidation-line snapshot alongside each line.
    const consolidationLines = consolidationId
      ? await this.db
          .select({
            requisition_line_id:
              schema.feedConsolidationLine.requisition_line_id,
            requested_qty_kg: schema.feedConsolidationLine.requested_qty_kg,
            mill_approved_qty_kg:
              schema.feedConsolidationLine.mill_approved_qty_kg,
            adjustment_reason: schema.feedConsolidationLine.adjustment_reason,
          })
          .from(schema.feedConsolidationLine)
          .where(
            and(
              eq(
                schema.feedConsolidationLine.consolidation_id,
                consolidationId,
              ),
              eq(schema.feedConsolidationLine.requisition_id, requisitionId),
            ),
          )
      : [];
    const consolidationLineByReqLine = new Map(
      consolidationLines.map((line) => [line.requisition_line_id, line]),
    );
    const destination = schema.locationMaster;
    const lifecycle = schema.breedLifecycleStages;
    const lifecycleFields = {
      breed_code: schema.breedMaster.breed_code,
      stage_code: schema.stageMaster.stage_code,
      period_from: lifecycle.period_from,
      period_to: lifecycle.period_to,
      calc_unit: lifecycle.calc_unit,
    };
    const lines = await this.db
      .select({
        line: schema.requisitionLine,
        item_code: schema.itemMaster.item_code,
        item_name: schema.itemMaster.item_name,
        destination_code: destination.location_code,
        destination_name: destination.location_name,
        destination_type: destination.location_type,
        required_item_id: lifecycle.feed_item_id,
        reason_code: schema.reasonMaster.reason_code,
        reason_name: schema.reasonMaster.reason_name,
        ...lifecycleFields,
      })
      .from(schema.requisitionLine)
      .leftJoin(
        schema.itemMaster,
        eq(schema.itemMaster.item_id, schema.requisitionLine.item_id),
      )
      .leftJoin(
        destination,
        eq(
          destination.location_id,
          schema.requisitionLine.destination_location_id,
        ),
      )
      .leftJoin(
        lifecycle,
        eq(lifecycle.lifecycle_id, schema.requisitionLine.lifecycle_ref_id),
      )
      .leftJoin(
        schema.reasonMaster,
        eq(schema.reasonMaster.reason_id, schema.requisitionLine.reason_id),
      )
      .leftJoin(
        schema.breedMaster,
        eq(schema.breedMaster.breed_id, lifecycle.breed_id),
      )
      .leftJoin(
        schema.stageMaster,
        eq(schema.stageMaster.stage_id, lifecycle.stage_id),
      )
      .where(eq(schema.requisitionLine.requisition_id, requisitionId))
      .orderBy(schema.requisitionLine.line_seq);
    const lineIds = lines.map((l) => l.line.line_id);
    const shed = schema.locationMaster;
    // The group's own stage (requisition_line_batch.stage_id), resolved for display like batch_no is. stage_master is
    // already joined once for the lifecycle row's label, so this second join needs its own alias.
    const groupStage = alias(schema.stageMaster, 'group_stage');
    const breakdownRows = lineIds.length
      ? await this.db
          .select({
            line_id: schema.requisitionLineBatch.line_id,
            batch_id: schema.requisitionLineBatch.batch_id,
            batch_no: schema.batchHeader.batch_no,
            // 9d D2: the stage group's identity stage. It is part of the row's own
            // unique key (line_id, batch_id, stage_id, shed_id) — a REGISTERED
            // batch has several stage groups in one house — so the document needs
            // it to tell two of its breakdown rows apart.
            stage_id: schema.requisitionLineBatch.stage_id,
            group_stage_code: groupStage.stage_code,
            group_stage_name: groupStage.stage_name,
            shed_id: schema.requisitionLineBatch.shed_id,
            shed_code: shed.location_code,
            heads: schema.requisitionLineBatch.heads,
            feed_rate_kg: schema.requisitionLineBatch.feed_rate_kg,
            lifecycle_ref_id: schema.requisitionLineBatch.lifecycle_ref_id,
            demand_kg: schema.requisitionLineBatch.demand_kg,
            first_demand_date: schema.requisitionLineBatch.first_demand_date,
            ...lifecycleFields,
          })
          .from(schema.requisitionLineBatch)
          .leftJoin(
            schema.batchHeader,
            eq(
              schema.batchHeader.batch_id,
              schema.requisitionLineBatch.batch_id,
            ),
          )
          .leftJoin(
            shed,
            eq(shed.location_id, schema.requisitionLineBatch.shed_id),
          )
          .leftJoin(
            lifecycle,
            eq(
              lifecycle.lifecycle_id,
              schema.requisitionLineBatch.lifecycle_ref_id,
            ),
          )
          .leftJoin(
            schema.breedMaster,
            eq(schema.breedMaster.breed_id, lifecycle.breed_id),
          )
          .leftJoin(
            schema.stageMaster,
            eq(schema.stageMaster.stage_id, lifecycle.stage_id),
          )
          .leftJoin(
            groupStage,
            eq(groupStage.stage_id, schema.requisitionLineBatch.stage_id),
          )
          .where(inArray(schema.requisitionLineBatch.line_id, lineIds))
          .orderBy(schema.batchHeader.batch_no, shed.location_code)
      : [];
    const breakdownOf = new Map<string, unknown[]>();
    for (const b of breakdownRows) {
      const list = breakdownOf.get(b.line_id) ?? [];
      list.push({
        batch_id: b.batch_id,
        batch_no: b.batch_no,
        stage_id: b.stage_id,
        stage_code: b.group_stage_code ?? null,
        stage_name: b.group_stage_name ?? null,
        shed_id: b.shed_id,
        shed_code: b.shed_code,
        heads: b.heads,
        feed_rate_kg: b.feed_rate_kg == null ? null : Number(b.feed_rate_kg),
        lifecycle_ref_id: b.lifecycle_ref_id,
        lifecycle_ref_label: lifecycleRefLabel(b),
        demand_kg: Number(b.demand_kg),
        first_demand_date: b.first_demand_date,
      });
      breakdownOf.set(b.line_id, list);
    }
    // Requisition §1 row 26: "Sum of requested bulk quantities this cycle", shown against the 30,000 kg truck target (row 27) — trips, not a cap (checkpoint 17).
    const farmTotal = lines
      .filter((l) => l.line.feed_type === 'BULK')
      .reduce((sum, l) => sum + Number(l.line.quantity), 0);
    // Task 8: the truck target is a feed_planning_setting (farm override, company, 30,000), not a location_master column.
    const settings =
      row.req.company_id && row.req.farm_id
        ? toFarmFeedSettings(
            await this.feedSettings.resolveForFeedPlanning(
              row.req.company_id,
              row.req.farm_id,
            ),
          )
        : DEFAULT_FEED_SETTINGS;
    const truckTarget = settings.truckTargetKg;
    const trips = farmTotal > 0 ? Math.ceil(farmTotal / truckTarget) : 0;
    const approvalStatus =
      row.req.approval_status ??
      (row.req.status === 'APPROVED'
        ? 'APPROVED'
        : row.req.status === 'REJECTED'
          ? 'REJECTED'
          : row.req.status === 'PENDING_APPROVAL'
            ? 'PENDING_APPROVAL'
            : 'OPEN');
    const documentStatus = row.req.document_status ?? 'OPEN';
    const fulfilmentStatus = row.req.fulfilment_status ?? 'NOT_APPLICABLE';
    const transfers =
      documentStatus === 'RELEASED' || fulfilmentStatus !== 'NOT_APPLICABLE'
        ? await this.readTransferViews(requisitionId, tenantId)
        : [];
    const requesterAndTransfers = await this.readRequesterAndTransfers(
      row.req,
      tenantId,
    );
    const lineItemIds = [
      ...new Set(
        lines
          .map(({ line }) => line.item_id)
          .filter((id): id is string => !!id),
      ),
    ];
    const binAssignments = row.req.company_id
      ? await this.activeBinAssignments(
          row.req.company_id,
          row.req.production_date ?? null,
          lineItemIds,
          tenantId,
        )
      : [];
    // Checkpoint 5: before approval, each line into a SILO that still holds a different item says so. A warning, never a block.
    const changeoverWarnings = new Map<string, string>();
    if (
      row.req.company_id &&
      (approvalStatus === 'OPEN' || approvalStatus === 'PENDING_APPROVAL')
    ) {
      for (const l of lines) {
        if (
          l.destination_type !== 'SILO' ||
          !l.line.destination_location_id ||
          !l.line.item_id
        )
          continue;
        try {
          const text = await this.siloFeed.changeoverWarning({
            siloId: l.line.destination_location_id,
            siloName:
              l.destination_code ??
              l.destination_name ??
              l.line.destination_location_id,
            nextItemId: l.line.item_id,
            companyId: row.req.company_id,
            tenantId,
          });
          if (text) changeoverWarnings.set(l.line.line_id, text);
        } catch {
          // A warning that cannot be computed never stops the document opening.
        }
      }
    }
    const hasShipBalance = transfers.some((transfer) =>
      transfer.lines.some((line) => line.balance_to_ship > 0),
    );
    const hasReceiptBalance = transfers.some(
      (transfer) => transfer.open_shipments.length > 0,
    );
    let releaseReason: string | null = null;
    if (approvalStatus !== 'APPROVED')
      releaseReason = 'Approval is required before Release.';
    else if (!row.req.feed_consolidation_id)
      releaseReason =
        'Include this requisition in a Mill Consolidation Sheet before Release.';
    else if (!consolidation || consolidation.status !== 'CONSOLIDATED')
      releaseReason = `Mill Consolidation ${consolidation?.consolidation_no ?? 'sheet'} must be finalized before Release.`;
    else if (documentStatus !== 'OPEN')
      releaseReason = 'This requisition is already released.';
    else {
      const releasableLines = lines.flatMap(({ line, item_code }) =>
        line.item_id && line.destination_location_id
          ? [
              {
                lineId: line.line_id,
                itemId: line.item_id,
                itemLabel: `Line ${line.line_seq}: ${item_code ?? line.item_id}`,
                destinationLocationId: line.destination_location_id,
                quantityKg: Number(line.quantity),
              },
            ]
          : [],
      );
      if (releasableLines.length !== lines.length) {
        releaseReason =
          'Every feed line needs a Feed Item and destination SILO or STORE before Release.';
      } else {
        releaseReason = feedReleaseBlockReason(
          releasableLines,
          binAssignments,
          row.req.production_date,
        );
      }
    }
    // Req. r32 Mill Loading Bin per line: the BIN a released transfer actually ships from, else the
    // assignment Release would pick (resolveLoadingBinId — the loading sheet's rule), else empty.
    const releasedBinOf = new Map(
      transfers.flatMap((transfer) =>
        transfer.lines
          .filter((line) => line.requisition_line_id)
          .map(
            (line) =>
              [line.requisition_line_id!, transfer.from_warehouse_id] as const,
          ),
      ),
    );
    const lineBinId = new Map(
      lines.map(({ line }) => [
        line.line_id,
        releasedBinOf.get(line.line_id) ??
          (line.item_id
            ? resolveLoadingBinId(
                {
                  itemId: line.item_id,
                  productionDate: row.req.production_date,
                },
                binAssignments,
              )
            : null),
      ]),
    );
    const binIds = [
      ...new Set([...lineBinId.values()].filter((id): id is string => !!id)),
    ];
    const binCode = new Map(
      (binIds.length
        ? await this.db
            .select({
              location_id: schema.locationMaster.location_id,
              location_code: schema.locationMaster.location_code,
            })
            .from(schema.locationMaster)
            .where(
              and(
                eq(schema.locationMaster.tenant_id, tenantId),
                inArray(schema.locationMaster.location_id, binIds),
              ),
            )
        : []
      ).map((b) => [b.location_id, b.location_code]),
    );
    const releaseEnabled = releaseReason === null;
    const shipmentEnabled = documentStatus === 'RELEASED' && hasShipBalance;
    const receiptEnabled = documentStatus === 'RELEASED' && hasReceiptBalance;
    return {
      ...row.req,
      feed_consolidation_id: consolidationId,
      approval_status: approvalStatus,
      document_status: documentStatus,
      fulfilment_status: fulfilmentStatus,
      actions: {
        release: { enabled: releaseEnabled, reason: releaseReason },
        shipment: {
          enabled: shipmentEnabled,
          reason: shipmentEnabled
            ? null
            : documentStatus !== 'RELEASED' && documentStatus !== 'RECEIVED'
              ? 'Release the requisition before Transfer Shipment.'
              : 'There is no quantity left to ship.',
        },
        receipt: {
          enabled: receiptEnabled,
          reason: receiptEnabled
            ? null
            : documentStatus !== 'RELEASED' && documentStatus !== 'RECEIVED'
              ? 'Release the requisition before Transfer Receipt.'
              : 'There is no shipped quantity waiting for receipt.',
        },
      },
      transfers,
      farm_code: row.farm_code,
      requester_login: requesterAndTransfers.requester_login,
      requester_department_name:
        requesterAndTransfers.requester_department_name,
      header: {
        // A1 (10 Oct): the ids the document links by (W1 c).
        farm_id: row.req.farm_id ?? null,
        forecast_run_id: row.req.feed_forecast_run_id ?? null,
        consolidation_id: consolidationId,
        linked_transfers: requesterAndTransfers.linked_transfers,
        farm_code: row.farm_code ?? null,
        farm_name: row.farm_name ?? null,
        consolidation_no: consolidation?.consolidation_no ?? null,
        consolidation_status: consolidation?.status ?? null,
        consolidation_next_action:
          consolidation?.status === 'CONSOLIDATED'
            ? documentStatus === 'RELEASED' || documentStatus === 'RECEIVED'
              ? 'TRANSFER_SHIPMENT'
              : 'RELEASE'
            : consolidation
              ? 'FINALIZE_CONSOLIDATION'
              : null,
        // Req. §1 row 6: written since Task 9; a requisition from before carries its creation day.
        requisition_date:
          row.req.requisition_date ??
          (row.req.created_at ? String(row.req.created_at).slice(0, 10) : null),
        is_next_diet_requisition: lines.some((l) => !!l.line.is_next_diet), // row 16
        farm_total_requested_kg: farmTotal, // row 26
        truck_target_kg: truckTarget, // row 27 — a target, never a block
        bulk_multiple_kg: settings.bulkMultipleKg, // row 28
        bag_size_kg: settings.bagSizeKg, // row 26: the bagged total is shown in bags of this size
        trips,
        required_delivery_date: row.req.required_date ?? null, // row 29: the earliest line delivery date
        approved_by_name: row.approved_by_name ?? null, // row 37
        linked_transfer_no: row.linked_transfer_no ?? null, // row 39 (empty until Part B)
        forecast_run_no:
          row.forecast_run_no ?? row.req.forecast_run_key ?? null, // Engine Step 9 "Preserve run ID"
      },
      // A feed line has no priority level (Rishi, 2 Nov); the column stays for history and is not shown.
      lines: lines.map((l) => ({
        ...withoutPriority(l.line),
        item_code: l.item_code,
        item_name: l.item_name,
        item_description: l.item_name ?? null,
        destination_code: l.destination_code,
        destination_name: l.destination_name,
        required_item_id: l.required_item_id ?? null,
        requested_qty_kg:
          consolidationLineByReqLine.get(l.line.line_id)?.requested_qty_kg ==
          null
            ? null
            : Number(
                consolidationLineByReqLine.get(l.line.line_id)!
                  .requested_qty_kg,
              ),
        mill_approved_qty_kg:
          consolidationLineByReqLine.get(l.line.line_id)
            ?.mill_approved_qty_kg == null
            ? null
            : Number(
                consolidationLineByReqLine.get(l.line.line_id)!
                  .mill_approved_qty_kg,
              ),
        adjustment_reason:
          consolidationLineByReqLine.get(l.line.line_id)?.adjustment_reason ??
          null,
        lifecycle_ref_label: lifecycleRefLabel(l),
        changeover_warning: changeoverWarnings.get(l.line.line_id) ?? null,
        reason_id: l.line.reason_id ?? null,
        reason_code: l.reason_code ?? null,
        reason_name: l.reason_name ?? null,
        reason_label: l.reason_name ?? null,
        exception_reason:
          l.reason_name ?? exceptionReasonOf(l.line.description),
        breakdown: breakdownOf.get(l.line.line_id) ?? [],
        mill_loading_bin_id: lineBinId.get(l.line.line_id) ?? null,
        mill_loading_bin_code:
          binCode.get(lineBinId.get(l.line.line_id) ?? '') ?? null,
      })),
      farm_total_requested_kg: farmTotal,
      truck_target_kg: truckTarget,
      truck_trips: trips,
    };
  }
}
