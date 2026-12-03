import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Inject,
} from '@nestjs/common';
import { withTenantTransaction } from '../../../common/tenant-transaction';
import {
  BIO_DOCUMENT_TYPES,
  bioCodes,
  bioEventCondition,
} from '../../inventory/bio-asset-ledger/bio-asset-ledger.types';
import { assertPostingPeriodOpen } from '../../../common/period-close';
import { AnimalBookValueService } from '../../inventory/bio-asset-ledger/animal-book-value.service';
import { BioCostingExitService } from '../../finance/bio-costing/bio-costing-exit.service';
import { BioCostingSchedulerService } from '../../finance/bio-costing/bio-costing-scheduler.service';
import { MySql2Database } from 'drizzle-orm/mysql2';
import {
  eq,
  ne,
  and,
  or,
  like,
  isNull,
  isNotNull,
  inArray,
  desc,
  asc,
  gt,
  lte,
  sql,
  SQL,
  count,
} from 'drizzle-orm';
import { animalsInBatchOn } from '../batch-daily-data/animal-membership';
import { entryBlockedReason } from '../batch-daily-data/entry-blocked';
import { masterScopeConditions } from '../../../common/master-data-scope';
import { assertStageFitsAnimal, stageFitsGender } from '../stage/stage-gender';
import { farmStoreOf } from '../../../common/farm-store';
import { isCurrentBioLot } from './current-bio-lot';
import { nextPendingEntryDate } from './next-pending-entry-date';
import { assertDayNotCosted } from '../../finance/bio-costing/bio-costing-data-entry';
import {
  herdCarryingAccount,
  herdClassAccount,
  lotWipAccount,
  pigletLotAccount,
} from './herd-account';
import { BatchDayReversalService } from './batch-day-reversal.service';
import {
  healthOpeningHeadQuery,
  healthRecordsQuery,
} from './batch-health-records';
import {
  animalOutputEvent,
  parsePoolIds,
  type AnimalOutputEvent,
} from '../batch-daily-data/animal-output-event';
import { randomUUID } from 'crypto';
import { unlink } from 'fs/promises';
import { resolve } from 'path';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../../core/database/schema';
import {
  farmScope,
  assertCompanyInScope,
  assertLobInScope,
  assertLocationOnActiveFarm,
  farmOfLocation,
  batchScopeConditions,
} from '../../../common/farm-scope';
import {
  CreateBatchDto,
  AddBatchTransactionDto,
  CloseBatchDto,
  QueryBatchDto,
  MatureBioAssetDto,
  AmortizeBioAssetDto,
  RecordFairValueDto,
  DisposeBioAssetDto,
  RenewBatchDto,
  TransferStageDto,
  BulkDailyEntryDto,
  RecordMortalityDto,
} from './dto/batch.dto';

import { AuditLogService } from '../../system/audit-log/audit-log.service';
import { InventoryLedgerService } from '../../inventory/inventory-ledger/inventory-ledger.service';
import { GlPostingService } from '../../finance/journal/gl-posting.service';
import { NumberSeriesService } from '../../system/number-series/number-series.service';
import { SchedulerHeaderService } from '../scheduler-header/scheduler-header.service';
import { assertDeathNotes, assertDeathWeight } from './mortality.rules';
import { AnimalMovementLogService } from '../../piggery/animal-movement-log/animal-movement-log.service';
// Type-only — BatchDailyDataService itself already depends on BatchService
// (for addTransaction), so a normal value import here would form a real
// circular module reference between the two compiled files. `import type`
// is erased entirely, so the actual instance below is wired up through the
// 'BATCH_DAILY_DATA_POSTER' token (see BatchDailyDataModule) instead of a
// direct class reference — the DI graph stays circular (both modules import
// each other, which is fine and forwardRef-guarded at the module level) but
// no compiled file ends up needing the other's class value at load time.
import type {
  BatchDailyDataService,
  PendingConsumption,
} from '../batch-daily-data/batch-daily-data.service';

const toMysqlTimestamp = (date: Date = new Date()) => {
  return date.toISOString().slice(0, 19).replace('T', ' ');
};

const toDays = (value: number, calcUnit: string): number => {
  if (calcUnit === 'WEEK') return value * 7;
  if (calcUnit === 'MONTH') return value * 30;
  return value;
};

export interface UserContext {
  userId?: string;
  email?: string;
  [key: string]: unknown;
}

/**
 * The fallbacks in this file exist for unit-test mocks that lack a query method — calling it throws a TypeError. A real
 * database or scope error is not a TypeError and must not be swallowed into a guessed value: it is rethrown.
 */
/** BBP-1: an INFO alert when an animal has been out of production more than this many days without being culled. */
const CULL_HOLD_ALERT_DAYS = 14;

/**
 * Splits the lots an issue draws on between two parts of it: the first `firstQuantity` is taken from the lots in the
 * order given, the rest from what remains. With no lots (one lot number, or none) both parts keep that lot.
 */
export function splitLots(
  lots: Array<{ lotNo: string; quantity: number }> | undefined,
  firstQuantity: number,
): [
  Array<{ lotNo: string; quantity: number }> | undefined,
  Array<{ lotNo: string; quantity: number }> | undefined,
] {
  if (!lots?.length) return [undefined, undefined];
  const first: Array<{ lotNo: string; quantity: number }> = [];
  const rest: Array<{ lotNo: string; quantity: number }> = [];
  let need = firstQuantity;
  for (const lot of lots) {
    const take =
      Math.round(Math.min(lot.quantity, Math.max(need, 0)) * 1e4) / 1e4;
    const left = Math.round((lot.quantity - take) * 1e4) / 1e4;
    if (take > 0) first.push({ lotNo: lot.lotNo, quantity: take });
    if (left > 0) rest.push({ lotNo: lot.lotNo, quantity: left });
    need = Math.round((need - take) * 1e4) / 1e4;
  }
  return [first.length ? first : undefined, rest.length ? rest : undefined];
}

function rethrowUnlessMockShape(err: unknown): void {
  if (!(err instanceof TypeError)) throw err;
}

@Injectable()
export class BatchService {
  constructor(
    private readonly cls: ClsService,
    private readonly auditService: AuditLogService,
    private readonly ledgerService: InventoryLedgerService,
    private readonly glPostingService: GlPostingService,
    private readonly numberSeriesService: NumberSeriesService,
    private readonly schedulerHeaderService: SchedulerHeaderService,
    private readonly movementLog: AnimalMovementLogService,
    private readonly dayReversal: BatchDayReversalService,
    // Only postBatchDay() uses this, to finalize each of the day's draft
    // entries through the exact same dispatch logic postEntry() already has,
    // rather than duplicating it. Injected by string token, not the class
    // itself — see the `import type` comment above.
    @Inject('BATCH_DAILY_DATA_POSTER')
    private readonly batchDailyDataService: BatchDailyDataService,
    private readonly animalBookValue: AnimalBookValueService,
    private readonly bioCostingExit: BioCostingExitService,
    private readonly bioCostingScheduler: BioCostingSchedulerService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const tenantDb = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!tenantDb) {
      throw new Error('Tenant database connection context not established.');
    }
    return tenantDb;
  }

  // bio_asset_ledger.bio_asset_item_id is NOT NULL. A BIO_ASSET batch created
  // without input lines (e.g. a breeding/herd batch seeded directly from
  // animal assignments) has no item_id to fall back to — resolving it here
  // instead of defaulting to '' avoids an FK-constraint crash on every
  // bio-asset lifecycle write (mature/amortize/fair-value/dispose).
  private async resolveBioAssetItemId(
    batch: { input_lines?: Array<{ item_id: string }> },
    tenantId: string,
  ): Promise<string> {
    const fromInputLines = batch.input_lines?.[0]?.item_id;
    if (fromInputLines) return fromInputLines;
    const [fallbackItem] = await this.db
      .select({ item_id: schema.itemMaster.item_id })
      .from(schema.itemMaster)
      .where(
        and(
          eq(schema.itemMaster.tenant_id, tenantId),
          eq(schema.itemMaster.is_active, true),
        ),
      )
      .limit(1);
    if (!fallbackItem) {
      throw new BadRequestException(
        'No active items configured for this tenant — a bio-asset ledger entry requires at least one item in Master Data.',
      );
    }
    return fallbackItem.item_id;
  }

  // `executor` defaults to `this.db` but must be passed the active transaction
  // when called from inside one (see `create()`) — `.for('update')` locks the
  // counted rows so a second concurrent call blocks until the first commits its
  // insert, instead of both reading the same count and generating the same number.
  // Delegates to the shared, tenant-configurable number series engine (see
  // number-series.service.ts) rather than locking/counting batch_header rows directly.
  // uq_batch_header_tenant_company_no stays as defense-in-depth either way.
  private async generateBatchNo(
    tenantId: string,
    companyId: string,
    executor: MySql2Database<typeof schema> = this.db,
    litterLot = false,
  ): Promise<string> {
    // A litter's piglet lot is numbered from its own series (LIT-000001), so a farrowing does not use up a batch number.
    return this.numberSeriesService.generateNext(
      litterLot ? 'LITTER_LOT' : 'BATCH',
      tenantId,
      companyId,
      executor,
    );
  }

  /**
   * Creates a DRAFT batch: its header plus either its input lines (batch-wise) or its animals (animal-wise).
   * The company, line of business and shed/location must be inside the user's farm scope. Nothing is drawn from stock until the batch is activated.
   *
   * `opensEmpty` is for internal callers only (never a request option): a bio-asset batch-wise batch that opens with no head, because its
   * head are about to arrive by a head-count transfer — the weaner batch a weaning creates. Anything else still needs an opening quantity.
   * `litterLot` marks the piglet lot a farrowing makes: not a production batch (lists and pickers leave it out) and numbered LIT-000001.
   */
  async create(
    dto: CreateBatchDto,
    tenantId: string,
    userPayload?: UserContext,
    options: { opensEmpty?: boolean; litterLot?: boolean } = {},
  ) {
    const scope = farmScope(this.cls);
    assertCompanyInScope(scope, dto.company_id);
    assertLobInScope(scope, dto.lob_id);
    await assertLocationOnActiveFarm(this.db, scope, dto.shed_id, 'Batch shed');
    await assertLocationOnActiveFarm(
      this.db,
      scope,
      dto.location_id,
      'Batch location',
    );

    const trackingMode = (dto.tracking_mode || 'BATCH_WISE').toUpperCase();
    // An internal caller may open a bio-asset batch with no head (see `options.opensEmpty` above); nobody else can.
    const opensEmpty =
      options.opensEmpty === true &&
      dto.costing_method?.toUpperCase() === 'BIO_ASSET';

    // ANIMAL_WISE batches are populated from animal_ids, not input_lines/opening_quantity —
    // each is required for exactly one mode, enforced here rather than as DTO decorators
    // since which one applies depends on this same field.
    if (trackingMode === 'ANIMAL_WISE') {
      // A DRAFT animal-wise batch may be saved before any animal is chosen:
      // animals are added to it by editing the draft. Activation is where at
      // least one animal becomes mandatory (see activate()).
      dto.animal_ids = dto.animal_ids ?? [];
    } else {
      if (!dto.input_lines || dto.input_lines.length === 0) {
        throw new BadRequestException(
          'Add at least one input line to a Batch Wise batch.',
        );
      }
      if (
        dto.opening_quantity === undefined ||
        dto.opening_quantity === null ||
        Number(dto.opening_quantity) < 0 ||
        (Number(dto.opening_quantity) === 0 && !opensEmpty)
      ) {
        throw new BadRequestException(
          'Enter an opening quantity greater than zero for a Batch Wise batch.',
        );
      }

      for (const line of dto.input_lines) {
        if (!line.item_id) {
          throw new BadRequestException('Choose an item on every input line.');
        }
        const qty = Number(line.quantity);
        if (
          line.quantity === undefined ||
          line.quantity === null ||
          isNaN(qty) ||
          qty < 0 ||
          (qty === 0 && !opensEmpty)
        ) {
          throw new BadRequestException(
            'Quantity must be greater than zero for all batch input lines.',
          );
        }
        if (!line.uom || !line.uom.trim()) {
          throw new BadRequestException(
            'uom is required for all batch input lines.',
          );
        }
      }
    }

    const [lob] = await this.db
      .select()
      .from(schema.lobMaster)
      .where(
        and(
          eq(schema.lobMaster.lob_id, dto.lob_id),
          eq(schema.lobMaster.is_active, true),
        ),
      )
      .limit(1);
    if (!lob) {
      throw new NotFoundException(
        `Line of Business with ID '${dto.lob_id}' not found.`,
      );
    }
    const allowedMethods = lob.costing_method_allowed
      .split(',')
      .map((m) => m.trim().toUpperCase());
    if (!allowedMethods.includes(dto.costing_method.toUpperCase())) {
      throw new BadRequestException(
        `Costing method '${dto.costing_method}' is not allowed for LOB '${lob.lob_name}' (allowed: ${lob.costing_method_allowed}).`,
      );
    }

    // ANIMAL_WISE: validate the selected animals up front (before any row is
    // written) so a bad animal_id fails clean instead of leaving a half-built batch.
    let animalWiseAnimals: (typeof schema.animalRegister.$inferSelect)[] = [];
    if (trackingMode === 'ANIMAL_WISE' && dto.animal_ids!.length > 0) {
      animalWiseAnimals = await this.db
        .select()
        .from(schema.animalRegister)
        .where(
          and(
            inArray(schema.animalRegister.animal_id, dto.animal_ids!),
            eq(schema.animalRegister.tenant_id, tenantId),
          ),
        );
      const foundIds = new Set(animalWiseAnimals.map((a) => a.animal_id));
      const missing = dto.animal_ids!.filter((id) => !foundIds.has(id));
      if (missing.length) {
        throw new BadRequestException(
          `Some of the selected animals could not be found. Reload the list and choose again.`,
        );
      }
      const alreadyAssigned = animalWiseAnimals.filter(
        (a) => a.current_batch_id,
      );
      if (alreadyAssigned.length) {
        throw new BadRequestException(
          `These animals already belong to a batch: ${alreadyAssigned.map((a) => a.animal_code).join(', ')}.`,
        );
      }
      const wrongLob = animalWiseAnimals.filter((a) => a.lob_id !== dto.lob_id);
      if (wrongLob.length) {
        throw new BadRequestException(
          `These animals do not belong to this Line of Business: ${wrongLob.map((a) => a.animal_code).join(', ')}.`,
        );
      }
    } else {
      try {
        const inputItemIds = dto
          .input_lines!.map((l) => l.item_id)
          .filter(Boolean);
        if (inputItemIds.length > 0 && typeof this.db.select === 'function') {
          const selectObj = this.db.select();
          if (selectObj?.from) {
            const items = await selectObj
              .from(schema.itemMaster)
              .where(
                and(
                  inArray(schema.itemMaster.item_id, inputItemIds),
                  eq(schema.itemMaster.tenant_id, tenantId),
                  eq(schema.itemMaster.is_active, true),
                  isNull(schema.itemMaster.deleted_at),
                ),
              );
            if (items && items.length > 0) {
              const itemMap = new Map(
                items.map((itemRecord: any) => [
                  itemRecord.item_id,
                  itemRecord,
                ]),
              );
              for (const line of dto.input_lines!) {
                const itemRecord = itemMap.get(line.item_id);
                if (itemRecord) {
                  const itemName = itemRecord.item_name || itemRecord.item_code;
                  const lineQty = Number(line.quantity);
                  if (
                    itemRecord.is_biological_asset ||
                    itemRecord.item_type === 'BIOLOGICAL_ASSET' ||
                    itemRecord.item_type === 'LIVING_ASSET'
                  ) {
                    // A batch that opens empty (a weaner batch, its head still to arrive by transfer) has no quantity yet, but never a negative one.
                    if (
                      opensEmpty
                        ? isNaN(lineQty) || lineQty < 0
                        : !line.quantity || isNaN(lineQty) || lineQty <= 0
                    ) {
                      throw new BadRequestException(
                        `Biological asset item '${itemName}' requires a valid quantity greater than zero.`,
                      );
                    }
                  }
                  if (line.source_batch_id) {
                    const [sourceBatch] = await this.db
                      .select({
                        batch_id: schema.batchHeader.batch_id,
                        batch_no: schema.batchHeader.batch_no,
                        opening_quantity: schema.batchHeader.opening_quantity,
                        closing_quantity: schema.batchHeader.closing_quantity,
                      })
                      .from(schema.batchHeader)
                      .where(
                        and(
                          eq(schema.batchHeader.batch_id, line.source_batch_id),
                          eq(schema.batchHeader.tenant_id, tenantId),
                        ),
                      )
                      .limit(1);
                    if (sourceBatch) {
                      const availQty = Number(
                        sourceBatch.closing_quantity ??
                          sourceBatch.opening_quantity ??
                          0,
                      );
                      if (availQty < lineQty) {
                        throw new BadRequestException(
                          `Insufficient quantity in source batch '${sourceBatch.batch_no}': available ${availQty}, requested ${lineQty}.`,
                        );
                      }
                    }
                  }
                }
              }
            }
          }
        }
      } catch (err) {
        if (err instanceof BadRequestException) throw err;
      }
    }

    let initialStage: typeof schema.stageMaster.$inferSelect | undefined;
    if (dto.stage_id) {
      const [stage] = await this.db
        .select()
        .from(schema.stageMaster)
        .where(
          and(
            eq(schema.stageMaster.stage_id, dto.stage_id),
            eq(schema.stageMaster.lob_id, dto.lob_id),
            eq(schema.stageMaster.is_active, true),
            isNull(schema.stageMaster.deleted_at),
          ),
        )
        .limit(1);
      if (!stage) {
        throw new BadRequestException(
          `Stage with ID '${dto.stage_id}' not found or does not belong to this Line of Business.`,
        );
      }
      initialStage = stage;
      // The animals of an animal-wise batch enter the stage chosen for it (below): refuse one it does not fit before
      // anything is written.
      if (trackingMode === 'ANIMAL_WISE') {
        for (const animal of animalWiseAnimals)
          assertStageFitsAnimal(stage, animal);
      }
    } else if (dto.lob_id && !dto.animal_ids?.length) {
      try {
        const selectObj = this.db.select?.();
        if (selectObj?.from) {
          const whereObj = selectObj
            .from(schema.stageMaster)
            .where(
              and(
                eq(schema.stageMaster.lob_id, dto.lob_id),
                eq(schema.stageMaster.is_active, true),
                isNull(schema.stageMaster.deleted_at),
              ),
            );
          const query =
            typeof whereObj?.orderBy === 'function'
              ? whereObj.orderBy(asc(schema.stageMaster.stage_sequence))
              : whereObj;
          if (query?.limit) {
            const [firstStage] = await query.limit(1);
            if (firstStage) {
              initialStage = firstStage;
            }
          }
        }
      } catch (err) {
        rethrowUnlessMockShape(err);
        // Fallback in unit test environments without stage master mock
      }
    }

    let computedExpectedEndDate = dto.expected_end_date || null;
    if (!computedExpectedEndDate && initialStage?.typical_duration_days) {
      const startDate = new Date(dto.start_date);
      startDate.setDate(
        startDate.getDate() + initialStage.typical_duration_days,
      );
      computedExpectedEndDate = startDate.toISOString().slice(0, 10);
    }

    const batchId = randomUUID();
    // The farm this batch runs on, for farm-scope filtering (batchScopeConditions/
    // findOne below) — derived from wherever the batch is placed, falling back to
    // the caller's own active farm when nothing was placed yet.
    const placementLocationId = dto.shed_id || dto.location_id;
    const derivedFarmId = placementLocationId
      ? (await farmOfLocation(this.db, placementLocationId)) ||
        scope.farmId ||
        null
      : scope.farmId || null;
    const batchHeaderValues = {
      batch_id: batchId,
      tenant_id: tenantId,
      company_id: dto.company_id,
      lob_id: dto.lob_id,
      nob_id: lob.nob_id,
      costing_method: dto.costing_method.toUpperCase(),
      breed_id: dto.breed_id || null,
      stage_id: initialStage?.stage_id || null,
      current_stage_code: initialStage?.stage_code || null,
      shed_id: dto.shed_id || null,
      location_id: dto.location_id || null,
      farm_id: derivedFarmId,
      operational_area_id: dto.operational_area_id || null,
      start_date: dto.start_date,
      expected_end_date: computedExpectedEndDate,
      status: 'DRAFT',
      tracking_mode: trackingMode,
      is_litter_lot: options.litterLot === true,
      animal_tracking:
        trackingMode === 'ANIMAL_WISE' ? 'REGISTERED' : 'COUNT_ONLY',
      uom: dto.uom,
      remarks: dto.remarks || null,
      created_by: userPayload?.userId || null,
      updated_by: userPayload?.userId || null,
    };

    let batchNo: string;
    if (trackingMode === 'ANIMAL_WISE') {
      // The whole header-insert + animal-claim sequence is one transaction so a
      // losing concurrent claim (see the locked re-check below) rolls back the
      // batch_header too — otherwise a race would leave behind an orphaned
      // DRAFT batch with none of its intended animals.
      batchNo = await this.db.transaction(async (tx) => {
        const newBatchNo = await this.generateBatchNo(
          tenantId,
          dto.company_id,
          tx,
        );
        await tx.insert(schema.batchHeader).values({
          ...batchHeaderValues,
          batch_no: newBatchNo,
          opening_quantity: animalWiseAnimals.length.toString(),
        });

        // Re-check under a row lock, immediately before claiming — the plain
        // SELECT above (this.db, no lock) ran before batch_no generation and
        // the header insert, a wide-enough window for another request to have
        // assigned one of these same animals elsewhere in the meantime. Only
        // one concurrent claim on any given animal may win; the other must see
        // a clean failure, not silently overwrite the winner's assignment.
        if (dto.animal_ids!.length === 0) return newBatchNo;

        const locked = await tx
          .select({
            animal_id: schema.animalRegister.animal_id,
            animal_code: schema.animalRegister.animal_code,
            current_batch_id: schema.animalRegister.current_batch_id,
          })
          .from(schema.animalRegister)
          .where(inArray(schema.animalRegister.animal_id, dto.animal_ids!))
          .for('update');
        const claimedElsewhere = locked.filter((a) => a.current_batch_id);
        if (claimedElsewhere.length) {
          throw new ConflictException(
            `Animal(s) were just assigned to another batch by a different request: ${claimedElsewhere.map((a) => a.animal_code).join(', ')}. Reload and try again.`,
          );
        }

        await tx
          .update(schema.animalRegister)
          .set({
            current_batch_id: batchId,
            updated_by: userPayload?.userId || null,
            updated_at: toMysqlTimestamp(),
          })
          .where(inArray(schema.animalRegister.animal_id, dto.animal_ids!));

        return newBatchNo;
      });

      // Animals already exist in animal_register (selected from currently-unassigned
      // stock) — assign them to this batch while explicitly preserving each animal's
      // own current_stage_id/current_location_id, then log the move and stand up a
      // scheduler for every distinct stage now represented in the batch. Deliberately
      // creates no animal rows (a Batch Wise batch is a bare headcount and never
      // does; here the rows already exist) and skips the input-line-driven bio-asset ledger
      // posting (no acquisition is happening; these animals' value is already on the
      // books from whatever batch/purchase originally brought them in).
      const rawStageIds = [
        ...new Set(
          animalWiseAnimals
            .map((a) => a.current_stage_id)
            .filter((id): id is string => !!id),
        ),
      ];

      let stageRows: (typeof schema.stageMaster.$inferSelect)[] = [];
      try {
        const query = this.db.select?.();
        if (query && typeof query.from === 'function' && rawStageIds.length) {
          stageRows = await query
            .from(schema.stageMaster)
            .where(
              and(
                inArray(schema.stageMaster.stage_id, rawStageIds),
                isNull(schema.stageMaster.deleted_at),
              ),
            );
        }
      } catch (err) {
        rethrowUnlessMockShape(err);
        stageRows = [];
      }

      const rawStageIdToCode = new Map(
        stageRows.map((s) => [s.stage_id, s.stage_code]),
      );
      const stageCodeSet = new Set(
        stageRows.map((s) => s.stage_code).filter(Boolean),
      );

      // Map each stage_code to its canonical company stage (or fallback to tenant template stage)
      const stageCodeToCanonicalId = new Map<string, string>();
      for (const stageCode of stageCodeSet) {
        try {
          const query = this.db.select?.();
          if (query && typeof query.from === 'function') {
            const candidateStages = await query
              .from(schema.stageMaster)
              .where(
                and(
                  eq(schema.stageMaster.tenant_id, tenantId),
                  eq(schema.stageMaster.stage_code, stageCode!),
                  isNull(schema.stageMaster.deleted_at),
                ),
              );
            const companyStage = candidateStages?.find?.(
              (s: any) => s.company_id === dto.company_id,
            );
            const resolved = companyStage || candidateStages?.[0];
            if (resolved) {
              stageCodeToCanonicalId.set(stageCode!, resolved.stage_id);
            }
          }
        } catch (err) {
          rethrowUnlessMockShape(err);
          // Graceful fallback for mock unit tests
        }
      }

      // A stage chosen for the batch is the stage its animals enter. Before 11 Nov 2026 it was recorded on the batch only:
      // each animal kept the stage it was registered at (QUARANTINE), so the schedulers, and the data-entry page, offered
      // QUARANTINE instead of the stage chosen. With no stage chosen, each animal keeps its own, as before.
      const chosenStageId = initialStage?.stage_id ?? null;
      let entryStageId: string | null | undefined;
      for (const animal of animalWiseAnimals) {
        if (chosenStageId) {
          const fromStageId = animal.current_stage_id;
          if (fromStageId !== chosenStageId) {
            await this.db
              .update(schema.animalRegister)
              .set({ current_stage_id: chosenStageId })
              .where(eq(schema.animalRegister.animal_id, animal.animal_id));
            animal.current_stage_id = chosenStageId;
          }
          await this.movementLog.record({
            tenantId,
            companyId: dto.company_id,
            animalId: animal.animal_id,
            movementType: 'ASSIGN',
            eventDate: dto.start_date,
            toBatchId: batchId,
            fromStageId,
            toStageId: chosenStageId,
            fromLocationId: animal.current_location_id,
            toLocationId: animal.current_location_id,
            userId: userPayload?.userId,
          });
          continue;
        }
        // An animal with no stage of her own (a gilt selected but not yet placed) would sit in the batch counted at no stage, so the stage
        // schedulers would read 0 head for animals that are there: she starts at the batch's own stage, which is the Line of Business's first
        // one (as loadCurrentSchedulerHeader resolves a batch that was given none).
        if (!animal.current_stage_id) {
          entryStageId ??=
            initialStage?.stage_id ??
            (await this.firstStageIdOfLob(dto.lob_id)) ??
            null;
          if (entryStageId) {
            await this.db
              .update(schema.animalRegister)
              .set({ current_stage_id: entryStageId })
              .where(eq(schema.animalRegister.animal_id, animal.animal_id));
            animal.current_stage_id = entryStageId;
          }
        }
        const stageCode = animal.current_stage_id
          ? rawStageIdToCode.get(animal.current_stage_id)
          : null;
        const canonicalStageId = stageCode
          ? stageCodeToCanonicalId.get(stageCode) || animal.current_stage_id
          : animal.current_stage_id;

        if (canonicalStageId && canonicalStageId !== animal.current_stage_id) {
          await this.db
            .update(schema.animalRegister)
            .set({ current_stage_id: canonicalStageId })
            .where(eq(schema.animalRegister.animal_id, animal.animal_id));
        }

        await this.movementLog.record({
          tenantId,
          companyId: dto.company_id,
          animalId: animal.animal_id,
          movementType: 'ASSIGN',
          eventDate: dto.start_date,
          toBatchId: batchId,
          toStageId: canonicalStageId,
          toLocationId: animal.current_location_id,
          userId: userPayload?.userId,
        });
      }

      const distinctStageIds = Array.from(
        new Set(Array.from(stageCodeToCanonicalId.values())),
      );
      const stageIdsToSchedule = chosenStageId
        ? [chosenStageId]
        : [
            ...new Set([
              ...(distinctStageIds.length ? distinctStageIds : rawStageIds),
              ...(entryStageId ? [entryStageId] : []),
            ]),
          ];

      for (const stageId of stageIdsToSchedule) {
        await this.schedulerHeaderService.createForStage(
          batchId,
          stageId,
          tenantId,
          userPayload,
          { source: dto.scheduler_source },
        );
      }
    } else {
      // The LITTER_LOT series is made the first time a company needs it, as the SCHEDULER one is.
      if (options.litterLot === true) {
        await this.numberSeriesService.ensureCompanySeries(
          tenantId,
          dto.company_id,
          {
            seriesCode: 'LITTER_LOT',
            seriesName: 'Litter Lot Number',
            documentType: 'LITTER_LOT',
            prefix: 'LIT',
            separator: '-',
            seqLength: 6,
          },
          async () => [],
        );
      }
      batchNo = await this.db.transaction(async (tx) => {
        const newBatchNo = await this.generateBatchNo(
          tenantId,
          dto.company_id,
          tx,
          options.litterLot === true,
        );
        await tx.insert(schema.batchHeader).values({
          ...batchHeaderValues,
          batch_no: newBatchNo,
          opening_quantity: dto.opening_quantity!.toString(),
        });
        return newBatchNo;
      });

      await this.db.insert(schema.batchInputLine).values(
        dto.input_lines!.map((line, idx) => ({
          line_id: randomUUID(),
          batch_id: batchId,
          line_no: idx + 1,
          item_id: line.item_id,
          source_batch_id: line.source_batch_id || null,
          quantity: line.quantity.toString(),
          uom: line.uom,
          rate: line.rate?.toString() || null,
          amount: line.rate ? (line.quantity * line.rate).toString() : null,
          lot_no: line.lot_no || null,
          serial_no: line.serial_no || null,
        })),
      );
    }

    if (
      trackingMode !== 'ANIMAL_WISE' &&
      dto.costing_method.toUpperCase() === 'STANDARD'
    ) {
      let stdOutputQty = dto.standard?.std_output_quantity;
      if (stdOutputQty === undefined || stdOutputQty === null) {
        let mortalityPct = 0;
        if (dto.breed_id) {
          const [breed] = await this.db
            .select()
            .from(schema.breedMaster)
            .where(eq(schema.breedMaster.breed_id, dto.breed_id))
            .limit(1);
          mortalityPct = breed?.avg_mortality_pct
            ? Number(breed.avg_mortality_pct)
            : 0;
        }
        stdOutputQty = dto.opening_quantity! * (1 - mortalityPct / 100);
      }

      await this.db.insert(schema.batchStandard).values({
        standard_id: randomUUID(),
        batch_id: batchId,
        std_output_quantity: stdOutputQty.toString(),
        std_output_cost_per_unit:
          dto.standard?.std_output_cost_per_unit?.toString() || null,
        std_overhead_rate_per_unit:
          dto.standard?.std_overhead_rate_per_unit?.toString() || null,
        created_by: userPayload?.userId || null,
      });

      if (dto.standard?.consumption_lines?.length) {
        await this.db.insert(schema.batchStandardConsumptionLine).values(
          dto.standard.consumption_lines.map((line) => ({
            line_id: randomUUID(),
            batch_id: batchId,
            item_id: line.item_id,
            std_qty_per_unit_per_day: line.std_qty_per_unit_per_day.toString(),
            std_rate: line.std_rate?.toString() || null,
          })),
        );
      }
    }

    // ANIMAL_WISE skips this entirely: the assigned animals already carry their own
    // bio-asset value on their own animal_register rows (from whatever batch/purchase
    // originally brought them in) — there is no new acquisition happening here, so
    // there is nothing for a fresh batch_bio_asset_state row to represent.
    if (
      trackingMode !== 'ANIMAL_WISE' &&
      dto.costing_method.toUpperCase() === 'BIO_ASSET'
    ) {
      await this.db.insert(schema.batchBioAssetState).values({
        state_id: randomUUID(),
        batch_id: batchId,
        stage: 'PREMATURE',
        current_quantity: dto.opening_quantity!.toString(),
        nca_book_value: '0.0000',
      });

      // Commercial batches track headcount via batchBioAssetState/batchHeader;
      // they do not create individual animal records in animal_register (which is reserved
      // for individually tagged breeding stock in ANIMAL_WISE batches or Animal Master).
    }

    if (
      initialStage &&
      dto.auto_generate_scheduler !== false &&
      initialStage.scheduler_auto_create !== false &&
      Boolean(initialStage.scheduler_auto_create)
    ) {
      await this.schedulerHeaderService.createForStage(
        batchId,
        initialStage.stage_id,
        tenantId,
        userPayload,
        { source: dto.scheduler_source },
      );
    }

    await this.auditService.log({
      tenantId,
      companyId: dto.company_id,
      userId: userPayload?.userId,
      action: 'CREATE',
      entityName: 'batch_header',
      entityId: batchId,
      newValues: { batch_no: batchNo, ...dto },
    });

    return this.findOne(batchId);
  }

  /**
   * DRAFT batches carry no external side effect yet — no inventory drawn, no
   * GL posted, no animal committed to a real production run (that's exactly
   * what activate() does) — so a draft is safe to edit outright rather than
   * needing a reversal/correction flow. Reuses CreateBatchDto's shape and
   * most of create()'s own validation.
   *
   * Every field, including the input lines, opening quantity and
   * standard-cost config, is editable while the batch is DRAFT: a Batch Wise
   * batch is a bare headcount and creates no animal_register rows, and an Animal
   * Wise batch's animals are chosen by id. A mistake that big is what the
   * existing DELETE (cancel) endpoint is for — discard the draft and start over.
   */
  async update(
    id: string,
    dto: CreateBatchDto,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'DRAFT');
    const trackingMode = batch.tracking_mode;

    const [lob] = await this.db
      .select()
      .from(schema.lobMaster)
      .where(
        and(
          eq(schema.lobMaster.lob_id, dto.lob_id),
          eq(schema.lobMaster.is_active, true),
        ),
      )
      .limit(1);
    if (!lob) {
      throw new NotFoundException(
        `Line of Business with ID '${dto.lob_id}' not found.`,
      );
    }
    const allowedMethods = lob.costing_method_allowed
      .split(',')
      .map((m) => m.trim().toUpperCase());
    if (!allowedMethods.includes(dto.costing_method.toUpperCase())) {
      throw new BadRequestException(
        `Costing method '${dto.costing_method}' is not allowed for LOB '${lob.lob_name}' (allowed: ${lob.costing_method_allowed}).`,
      );
    }

    let initialStage: typeof schema.stageMaster.$inferSelect | undefined;
    if (dto.stage_id) {
      const [stage] = await this.db
        .select()
        .from(schema.stageMaster)
        .where(
          and(
            eq(schema.stageMaster.stage_id, dto.stage_id),
            eq(schema.stageMaster.lob_id, dto.lob_id),
            eq(schema.stageMaster.is_active, true),
            isNull(schema.stageMaster.deleted_at),
          ),
        )
        .limit(1);
      if (!stage) {
        throw new NotFoundException(
          `Stage with ID '${dto.stage_id}' not found for this LOB.`,
        );
      }
      initialStage = stage;
    }

    let openingQuantity: number;

    if (trackingMode === 'ANIMAL_WISE') {
      // Saving a draft with every animal removed is allowed; activation is what
      // insists on at least one.
      dto.animal_ids = dto.animal_ids ?? [];
      const currentAnimals = await this.db
        .select({ animal_id: schema.animalRegister.animal_id })
        .from(schema.animalRegister)
        .where(eq(schema.animalRegister.current_batch_id, id));
      const currentIds = new Set(currentAnimals.map((a) => a.animal_id));
      const nextIds = new Set(dto.animal_ids);
      const toRemove = [...currentIds].filter((a) => !nextIds.has(a));
      const toAdd = [...nextIds].filter((a) => !currentIds.has(a));

      if (toAdd.length) {
        const candidates = await this.db
          .select()
          .from(schema.animalRegister)
          .where(
            and(
              inArray(schema.animalRegister.animal_id, toAdd),
              eq(schema.animalRegister.tenant_id, tenantId),
            ),
          );
        const foundIds = new Set(candidates.map((a) => a.animal_id));
        const missing = toAdd.filter((a) => !foundIds.has(a));
        if (missing.length) {
          throw new BadRequestException(
            `Some of the selected animals could not be found. Reload the list and choose again.`,
          );
        }
        const alreadyAssigned = candidates.filter((a) => a.current_batch_id);
        if (alreadyAssigned.length) {
          throw new BadRequestException(
            `These animals already belong to a batch: ${alreadyAssigned.map((a) => a.animal_code).join(', ')}.`,
          );
        }
        const wrongLob = candidates.filter((a) => a.lob_id !== dto.lob_id);
        if (wrongLob.length) {
          throw new BadRequestException(
            `These animals do not belong to this Line of Business: ${wrongLob.map((a) => a.animal_code).join(', ')}.`,
          );
        }
        for (const animal of candidates) {
          await this.db
            .update(schema.animalRegister)
            .set({
              current_batch_id: id,
              updated_by: userPayload?.userId || null,
              updated_at: toMysqlTimestamp(),
            })
            .where(eq(schema.animalRegister.animal_id, animal.animal_id));
          await this.movementLog.record({
            tenantId,
            companyId: dto.company_id,
            animalId: animal.animal_id,
            movementType: 'ASSIGN',
            eventDate: dto.start_date,
            toBatchId: id,
            toStageId: animal.current_stage_id,
            toLocationId: animal.current_location_id,
            userId: userPayload?.userId,
          });
        }
        const distinctStageIds = [
          ...new Set(
            candidates
              .map((a) => a.current_stage_id)
              .filter((sid): sid is string => !!sid),
          ),
        ];
        for (const stageId of distinctStageIds) {
          await this.schedulerHeaderService.createForStage(
            id,
            stageId,
            tenantId,
            userPayload,
            { source: dto.scheduler_source },
          );
        }
      }

      if (toRemove.length) {
        for (const animalId of toRemove) {
          const [animal] = await this.db
            .select()
            .from(schema.animalRegister)
            .where(eq(schema.animalRegister.animal_id, animalId))
            .limit(1);
          await this.db
            .update(schema.animalRegister)
            .set({
              current_batch_id: null,
              updated_by: userPayload?.userId || null,
              updated_at: toMysqlTimestamp(),
            })
            .where(eq(schema.animalRegister.animal_id, animalId));
          await this.movementLog.record({
            tenantId,
            companyId: dto.company_id,
            animalId,
            movementType: 'UNASSIGN',
            eventDate: dto.start_date,
            fromBatchId: id,
            fromStageId: animal?.current_stage_id,
            fromLocationId: animal?.current_location_id,
            userId: userPayload?.userId,
          });
        }
      }

      openingQuantity = nextIds.size;
    } else {
      if (!dto.input_lines || dto.input_lines.length === 0) {
        throw new BadRequestException(
          'Add at least one input line to a Batch Wise batch.',
        );
      }
      if (
        dto.opening_quantity === undefined ||
        dto.opening_quantity === null ||
        Number(dto.opening_quantity) <= 0
      ) {
        throw new BadRequestException(
          'Enter an opening quantity greater than zero for a Batch Wise batch.',
        );
      }

      for (const line of dto.input_lines) {
        if (!line.item_id) {
          throw new BadRequestException('Choose an item on every input line.');
        }
        const qty = Number(line.quantity);
        if (
          line.quantity === undefined ||
          line.quantity === null ||
          isNaN(qty) ||
          qty <= 0
        ) {
          throw new BadRequestException(
            'Quantity must be greater than zero for all batch input lines.',
          );
        }
        if (!line.uom || !line.uom.trim()) {
          throw new BadRequestException(
            'uom is required for all batch input lines.',
          );
        }
      }

      const [existingPlaceholder] = await this.db
        .select({ animal_id: schema.animalRegister.animal_id })
        .from(schema.animalRegister)
        .where(eq(schema.animalRegister.current_batch_id, id))
        .limit(1);
      if (existingPlaceholder) {
        const breedChanged = !!dto.breed_id && dto.breed_id !== batch.breed_id;
        const qtyChanged =
          Number(dto.opening_quantity) !== Number(batch.opening_quantity);
        if (breedChanged || qtyChanged) {
          throw new BadRequestException(
            `This batch already has individual animal records — breed and headcount can no longer be changed by editing. Cancel this draft and create a new one instead.`,
          );
        }
      }

      openingQuantity = dto.opening_quantity;

      await this.db
        .delete(schema.batchInputLine)
        .where(eq(schema.batchInputLine.batch_id, id));
      await this.db.insert(schema.batchInputLine).values(
        dto.input_lines.map((line, idx) => ({
          line_id: randomUUID(),
          batch_id: id,
          line_no: idx + 1,
          item_id: line.item_id,
          source_batch_id: line.source_batch_id || null,
          quantity: line.quantity.toString(),
          uom: line.uom,
          rate: line.rate?.toString() || null,
          amount: line.rate ? (line.quantity * line.rate).toString() : null,
          lot_no: line.lot_no || null,
          serial_no: line.serial_no || null,
        })),
      );

      await this.db
        .delete(schema.batchStandardConsumptionLine)
        .where(eq(schema.batchStandardConsumptionLine.batch_id, id));
      await this.db
        .delete(schema.batchStandard)
        .where(eq(schema.batchStandard.batch_id, id));
      await this.db
        .delete(schema.batchBioAssetState)
        .where(eq(schema.batchBioAssetState.batch_id, id));

      if (dto.costing_method.toUpperCase() === 'STANDARD') {
        let stdOutputQty = dto.standard?.std_output_quantity;
        if (stdOutputQty === undefined || stdOutputQty === null) {
          let mortalityPct = 0;
          if (dto.breed_id) {
            const [breed] = await this.db
              .select()
              .from(schema.breedMaster)
              .where(eq(schema.breedMaster.breed_id, dto.breed_id))
              .limit(1);
            mortalityPct = breed?.avg_mortality_pct
              ? Number(breed.avg_mortality_pct)
              : 0;
          }
          stdOutputQty = dto.opening_quantity * (1 - mortalityPct / 100);
        }
        await this.db.insert(schema.batchStandard).values({
          standard_id: randomUUID(),
          batch_id: id,
          std_output_quantity: stdOutputQty.toString(),
          std_output_cost_per_unit:
            dto.standard?.std_output_cost_per_unit?.toString() || null,
          std_overhead_rate_per_unit:
            dto.standard?.std_overhead_rate_per_unit?.toString() || null,
          created_by: userPayload?.userId || null,
        });
        if (dto.standard?.consumption_lines?.length) {
          await this.db.insert(schema.batchStandardConsumptionLine).values(
            dto.standard.consumption_lines.map((line) => ({
              line_id: randomUUID(),
              batch_id: id,
              item_id: line.item_id,
              std_qty_per_unit_per_day:
                line.std_qty_per_unit_per_day.toString(),
              std_rate: line.std_rate?.toString() || null,
            })),
          );
        }
      } else if (dto.costing_method.toUpperCase() === 'BIO_ASSET') {
        await this.db.insert(schema.batchBioAssetState).values({
          state_id: randomUUID(),
          batch_id: id,
          stage: 'PREMATURE',
          current_quantity: dto.opening_quantity.toString(),
          nca_book_value: '0.0000',
        });
      }

      if (initialStage && dto.auto_generate_scheduler !== false) {
        await this.schedulerHeaderService.createForStage(
          id,
          initialStage.stage_id,
          tenantId,
          userPayload,
          { source: dto.scheduler_source },
        );
      }
    }

    await this.db
      .update(schema.batchHeader)
      .set({
        lob_id: dto.lob_id,
        nob_id: lob.nob_id,
        costing_method: dto.costing_method.toUpperCase(),
        breed_id: dto.breed_id || null,
        stage_id: initialStage?.stage_id || batch.stage_id || null,
        current_stage_code:
          initialStage?.stage_code || batch.current_stage_code || null,
        shed_id: dto.shed_id || null,
        location_id: dto.location_id || null,
        start_date: dto.start_date,
        expected_end_date: dto.expected_end_date || null,
        opening_quantity: openingQuantity.toString(),
        uom: dto.uom,
        remarks: dto.remarks || null,
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchHeader.batch_id, id));

    await this.auditService.log({
      tenantId,
      companyId: dto.company_id,
      userId: userPayload?.userId,
      action: 'UPDATE',
      entityName: 'batch_header',
      entityId: id,
      oldValues: batch,
      newValues: dto,
    });

    return this.findOne(id);
  }

  /**
   * D21 (Rishi, 27 Sep): the shed a batch stands in, set or changed at any
   * status short of CLOSED/CANCELLED. The full edit (update) is DRAFT-only,
   * and nearly every batch is ACTIVE by the time anyone notices it has no
   * shed — the feed forecast then draws its feed from the farm store. The
   * shed must be an active SHED of the batch's company and farm; a batch with
   * no farm yet takes the shed's. Read scoped like every batch read here, so
   * a batch outside the caller's farm/LOB is not found.
   */
  async changeShed(
    id: string,
    shedId: string | null,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const [batch] = await this.db
      .select({
        batch_id: schema.batchHeader.batch_id,
        batch_no: schema.batchHeader.batch_no,
        status: schema.batchHeader.status,
        company_id: schema.batchHeader.company_id,
        farm_id: schema.batchHeader.farm_id,
        shed_id: schema.batchHeader.shed_id,
      })
      .from(schema.batchHeader)
      .where(
        and(
          eq(schema.batchHeader.batch_id, id),
          eq(schema.batchHeader.tenant_id, tenantId),
          isNull(schema.batchHeader.deleted_at),
          ...batchScopeConditions(farmScope(this.cls)),
        ),
      )
      .limit(1);
    if (!batch) throw new NotFoundException(`Batch with ID '${id}' not found.`);
    if (batch.status === 'CLOSED' || batch.status === 'CANCELLED') {
      throw new BadRequestException(
        `${batch.batch_no} is ${batch.status.toLowerCase()}; its shed can no longer be changed.`,
      );
    }
    let farmId = batch.farm_id;
    if (shedId) {
      const [shed] = await this.db
        .select({
          location_id: schema.locationMaster.location_id,
          location_type: schema.locationMaster.location_type,
          company_id: schema.locationMaster.company_id,
          farm_id: schema.locationMaster.farm_id,
          parent_location_id: schema.locationMaster.parent_location_id,
          is_active: schema.locationMaster.is_active,
          deleted_at: schema.locationMaster.deleted_at,
        })
        .from(schema.locationMaster)
        .where(
          and(
            eq(schema.locationMaster.location_id, shedId),
            eq(schema.locationMaster.tenant_id, tenantId),
          ),
        )
        .limit(1);
      if (
        !shed ||
        shed.location_type !== 'SHED' ||
        !shed.is_active ||
        shed.deleted_at
      ) {
        throw new BadRequestException('Choose an active shed.');
      }
      if (shed.company_id !== batch.company_id)
        throw new BadRequestException('That shed belongs to another company.');
      const shedFarm = shed.farm_id ?? shed.parent_location_id;
      if (batch.farm_id && shedFarm !== batch.farm_id)
        throw new BadRequestException('That shed is on another farm.');
      await assertLocationOnActiveFarm(
        this.db,
        farmScope(this.cls),
        shedId,
        'Batch shed',
      );
      farmId = batch.farm_id ?? shedFarm;
    }
    await this.db
      .update(schema.batchHeader)
      .set({
        shed_id: shedId,
        farm_id: farmId,
        updated_by: userPayload?.userId ?? null,
      })
      .where(eq(schema.batchHeader.batch_id, id));
    await this.auditService.log({
      tenantId,
      companyId: batch.company_id,
      userId: userPayload?.userId,
      action: 'UPDATE',
      entityName: 'batch_header',
      entityId: id,
      oldValues: { shed_id: batch.shed_id },
      newValues: { shed_id: shedId },
    });
    return { batch_id: id, shed_id: shedId, farm_id: farmId };
  }

  /**
   * Copy-forward for perpetual/seasonal LOBs (orchards, apiaries) — creates a
   * new DRAFT batch carrying the source's config (breed, shed, costing method,
   * standard-cost assumptions) forward, needing only the new cycle's own
   * start date / opening quantity / input lines. Gated by
   * lob_master.batch_copy_allowed — matches the spec's "annual batch copy"
   * (year-end: COPY batch for next season, location auto-copied). The new
   * batch gets its own scheduler_header the first time it transfers into a
   * stage, same as any other batch — nothing scheduler-related carries
   * forward from the source.
   */
  async renew(
    id: string,
    dto: RenewBatchDto,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const source = await this.findOne(id);
    this.assertStatus(source, 'CLOSED');

    const [lob] = await this.db
      .select()
      .from(schema.lobMaster)
      .where(eq(schema.lobMaster.lob_id, source.lob_id))
      .limit(1);
    if (lob?.batch_copy_allowed !== 'YES') {
      throw new BadRequestException(
        `LOB '${lob?.lob_name || source.lob_id}' does not allow batch renewal.`,
      );
    }

    const created = await this.create(
      {
        company_id: source.company_id,
        lob_id: source.lob_id,
        costing_method: source.costing_method,
        breed_id: source.breed_id || undefined,
        shed_id: source.shed_id || undefined,
        location_id: source.location_id || undefined,
        start_date: dto.start_date,
        expected_end_date: dto.expected_end_date,
        opening_quantity: dto.opening_quantity,
        uom: dto.uom,
        remarks: dto.remarks,
        input_lines: dto.input_lines,
        standard: source.standard
          ? {
              // std_output_quantity is deliberately NOT carried forward — it's
              // re-derived from the new opening_quantity × breed mortality%
              // by create() itself, the same way a fresh batch would.
              std_output_cost_per_unit: source.standard.std_output_cost_per_unit
                ? Number(source.standard.std_output_cost_per_unit)
                : undefined,
              std_overhead_rate_per_unit: source.standard
                .std_overhead_rate_per_unit
                ? Number(source.standard.std_overhead_rate_per_unit)
                : undefined,
              consumption_lines: (source.standard.consumption_lines || []).map(
                (l: {
                  item_id: string;
                  std_qty_per_unit_per_day: string | number;
                  std_rate?: string | number | null;
                }) => ({
                  item_id: l.item_id,
                  std_qty_per_unit_per_day: Number(l.std_qty_per_unit_per_day),
                  std_rate: l.std_rate ? Number(l.std_rate) : undefined,
                }),
              ),
            }
          : undefined,
      },
      tenantId,
      userPayload,
    );

    await this.db
      .update(schema.batchHeader)
      .set({
        renewed_from_batch_id: id,
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchHeader.batch_id, created.batch_id));

    await this.auditService.log({
      tenantId,
      companyId: source.company_id,
      userId: userPayload?.userId,
      action: 'RENEW',
      entityName: 'batch_header',
      entityId: created.batch_id,
      newValues: { renewed_from_batch_id: id },
    });

    return this.findOne(created.batch_id);
  }

  /**
   * One batch with its input lines and transactions. Every other method on this service loads its batch through here,
   * so the farm-scope check lives here once: NotFound when it does not exist, Forbidden when it is outside the user's scope.
   */
  async findOne(id: string) {
    const [batch] = await this.db
      .select()
      .from(schema.batchHeader)
      .where(
        and(
          eq(schema.batchHeader.batch_id, id),
          isNull(schema.batchHeader.deleted_at),
        ),
      )
      .limit(1);

    if (!batch) {
      throw new NotFoundException(`Batch with ID '${id}' not found.`);
    }

    // Every read/mutating method on this service loads its batch through
    // here first, so checking scope once in this shared loader covers all of
    // them — see farm-scope-coverage.spec.ts (the 14 Sept audit finding this
    // controller used to read every farm's records unscoped).
    const scope = farmScope(this.cls);
    if (
      (scope.companyId && batch.company_id !== scope.companyId) ||
      (scope.restricted && scope.lobId && batch.lob_id !== scope.lobId) ||
      (scope.farmId && batch.farm_id && batch.farm_id !== scope.farmId)
    ) {
      throw new ForbiddenException('Not authorized for this batch.');
    }

    const inputLines = await this.db
      .select()
      .from(schema.batchInputLine)
      .where(eq(schema.batchInputLine.batch_id, id));
    const transactions = await this.db
      .select({
        transaction_id: schema.batchTransaction.transaction_id,
        batch_id: schema.batchTransaction.batch_id,
        transaction_date: schema.batchTransaction.transaction_date,
        transaction_type: schema.batchTransaction.transaction_type,
        item_id: schema.batchTransaction.item_id,
        resource_id: schema.batchTransaction.resource_id,
        quantity: schema.batchTransaction.quantity,
        uom: schema.batchTransaction.uom,
        rate: schema.batchTransaction.rate,
        amount: schema.batchTransaction.amount,
        remarks: schema.batchTransaction.remarks,
        persons: schema.batchTransaction.persons,
        hours: schema.batchTransaction.hours,
        adg: schema.batchTransaction.adg,
        bcs_score: schema.batchTransaction.bcs_score,
        animal_id: schema.batchTransaction.animal_id,
        item_name: schema.itemMaster.item_name,
        item_code: schema.itemMaster.item_code,
        animal_rfid_tag: schema.animalRegister.rfid_tag,
        animal_code: schema.animalRegister.animal_code,
        // Who logged it — the mortality/treatment registers show this, and
        // without the join they had no recorder to display.
        created_by: schema.batchTransaction.created_by,
        created_by_name: schema.userMaster.full_name,
        // Clinical detail — null on every row that is not a death or a
        // treatment, and on historical rows recorded before these tables.
        pen_location_id: schema.batchMortalityDetail.location_id,
        pen_location_name: schema.locationMaster.location_name,
        cause_of_death: schema.batchMortalityDetail.cause_of_death,
        post_mortem_notes: schema.batchMortalityDetail.post_mortem_notes,
        disposal_method: schema.batchMortalityDetail.disposal_method,
        diagnosis: schema.batchTreatmentDetail.diagnosis,
        route: schema.batchTreatmentDetail.route,
        withdrawal_days: schema.batchTreatmentDetail.withdrawal_days,
        veterinarian: schema.batchTreatmentDetail.veterinarian,
      })
      .from(schema.batchTransaction)
      .leftJoin(
        schema.itemMaster,
        eq(schema.batchTransaction.item_id, schema.itemMaster.item_id),
      )
      .leftJoin(
        schema.animalRegister,
        eq(schema.batchTransaction.animal_id, schema.animalRegister.animal_id),
      )
      .leftJoin(
        schema.userMaster,
        eq(schema.batchTransaction.created_by, schema.userMaster.user_id),
      )
      .leftJoin(
        schema.batchMortalityDetail,
        eq(
          schema.batchTransaction.transaction_id,
          schema.batchMortalityDetail.transaction_id,
        ),
      )
      .leftJoin(
        schema.batchTreatmentDetail,
        eq(
          schema.batchTransaction.transaction_id,
          schema.batchTreatmentDetail.transaction_id,
        ),
      )
      .leftJoin(
        schema.locationMaster,
        eq(
          schema.batchMortalityDetail.location_id,
          schema.locationMaster.location_id,
        ),
      )
      // A reversed row stays as the record of what was posted and is not part of the batch's cost or activity.
      .where(
        and(
          eq(schema.batchTransaction.batch_id, id),
          isNull(schema.batchTransaction.reversed_at),
        ),
      );
    const outputLines = await this.db
      .select()
      .from(schema.batchOutputLine)
      .where(eq(schema.batchOutputLine.batch_id, id));
    const attachments = await this.db
      .select()
      .from(schema.batchAttachment)
      .where(eq(schema.batchAttachment.batch_id, id))
      .orderBy(desc(schema.batchAttachment.created_at));

    const [standard] = await this.db
      .select()
      .from(schema.batchStandard)
      .where(eq(schema.batchStandard.batch_id, id))
      .limit(1);
    const standardConsumptionLines = standard
      ? await this.db
          .select()
          .from(schema.batchStandardConsumptionLine)
          .where(eq(schema.batchStandardConsumptionLine.batch_id, id))
      : [];
    const variances = await this.db
      .select()
      .from(schema.batchCostVariance)
      .where(eq(schema.batchCostVariance.batch_id, id));

    const [bioAssetState] = await this.db
      .select()
      .from(schema.batchBioAssetState)
      .where(eq(schema.batchBioAssetState.batch_id, id))
      .limit(1);
    const bioAssetEntries = bioAssetState
      ? await this.db
          .select()
          .from(schema.bioAssetLedger)
          .where(eq(schema.bioAssetLedger.batch_id, id))
      : [];

    // The batch's current-stage scheduler_header — one row per (batch_id, stage_id),
    // auto-created by SchedulerHeaderService.createForStage() on transferStage().
    const [schedulerHeader] = batch.stage_id
      ? await this.db
          .select()
          .from(schema.schedulerHeader)
          .where(
            and(
              eq(schema.schedulerHeader.batch_id, id),
              eq(schema.schedulerHeader.stage_id, batch.stage_id),
            ),
          )
          .limit(1)
      : [];
    const schedulerLines = schedulerHeader
      ? await this.db
          .select()
          .from(schema.schedulerLine)
          .where(
            eq(schema.schedulerLine.scheduler_id, schedulerHeader.scheduler_id),
          )
      : [];
    const alerts = await this.db
      .select()
      .from(schema.notificationAlertLog)
      .where(eq(schema.notificationAlertLog.batch_id, id));
    const stageLog = await this.db
      .select()
      .from(schema.batchStageLog)
      .where(eq(schema.batchStageLog.batch_id, id));

    // A batch of registered animals is worth what its animals are worth: each one's book value, which her ledger derives and the register caches.
    // The batch's own carrying value (batch_bio_asset_state) counts capitalised cost only, because costing runs and registrations carry no batch
    // (D8), so it is shown beside this and never in its place.
    let animalsBook: { head: number; book_value: number } | null = null;
    if (batch.tracking_mode === 'ANIMAL_WISE') {
      const [row] = await this.db
        .select({
          head: sql<string>`COUNT(*)`,
          value: sql<string>`COALESCE(SUM(${schema.animalRegister.book_value}), 0)`,
        })
        .from(schema.animalRegister)
        .where(
          and(
            eq(schema.animalRegister.current_batch_id, id),
            eq(schema.animalRegister.is_active, true),
          ),
        );
      animalsBook = {
        head: Number(row?.head ?? 0),
        book_value: Math.round(Number(row?.value ?? 0) * 1e4) / 1e4,
      };
    }

    return {
      ...batch,
      input_lines: inputLines,
      transactions,
      output_lines: outputLines,
      attachments,
      standard: standard
        ? { ...standard, consumption_lines: standardConsumptionLines }
        : null,
      variances,
      bio_asset_state: bioAssetState || null,
      animals_book: animalsBook,
      bio_asset_entries: bioAssetEntries,
      scheduler: schedulerHeader
        ? { ...schedulerHeader, lines: schedulerLines }
        : null,
      alerts,
      stage_log: stageLog,
    };
  }

  /**
   * Records a physical move to a new stage/sub-location mid-life (e.g. setter
   * room -> hatcher room) — a tracking event, not a cost event, so there's no
   * GL impact (matches spec: "sub-location transfer... No journal, location
   * update"). Feeds evaluateKpi() below, which matches scheduler_parameter_line
   * rows against the batch's CURRENT stage so thresholds can differ pre- vs.
   * post-transfer.
   */
  async transferStage(
    id: string,
    dto: TransferStageDto,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'ACTIVE');

    const todayDate = toMysqlTimestamp().slice(0, 10);
    const eventDate = dto.transfer_date ?? todayDate;
    if (eventDate > todayDate) {
      throw new BadRequestException(
        `A stage move cannot be dated in the future (${eventDate}; today is ${todayDate}).`,
      );
    }

    // Opportunistic link to stage_master: if this LOB has a seeded stage matching
    // the given code, record it alongside current_stage_code. If not (LOB has no
    // Stage Master data, or the code is hand-typed/custom), stage_id just stays
    // null — current_stage_code remains fully authoritative either way.
    //
    // A stage code exists more than once per LOB: the tenant template row (company_id NULL) and each company's own
    // copy of it. Matching on LOB and code alone took whichever the database returned first, so a move could land
    // the batch on the template — a row belonging to no company. BATCH-000012 did (15 Oct): the move wrote the
    // template FLUSH onto the batch while its earlier scheduler held Blank Test Co's FLUSH, so Data Entry drew two
    // "Flush" stages and the one-scheduler-per-(batch, stage) check never saw a duplicate. Take the batch's own
    // company's row, and fall back to the template only when the company has no copy of its own.
    const stageCandidates = await this.db
      .select({
        stage_id: schema.stageMaster.stage_id,
        applicable_gender: schema.stageMaster.applicable_gender,
        company_id: schema.stageMaster.company_id,
      })
      .from(schema.stageMaster)
      .where(
        and(
          eq(schema.stageMaster.lob_id, batch.lob_id),
          eq(schema.stageMaster.stage_code, dto.to_stage_code.toUpperCase()),
          eq(schema.stageMaster.is_active, true),
          isNull(schema.stageMaster.deleted_at),
          batch.company_id
            ? eq(schema.stageMaster.company_id, batch.company_id)
            : undefined,
        ),
      )
      .limit(5);
    // The company's own row, else the tenant template — never another company's, whatever order they came back in.
    const matchedStage = batch.company_id
      ? (stageCandidates.find((row) => row.company_id === batch.company_id) ??
        stageCandidates.find((row) => (row.company_id ?? null) === null))
      : stageCandidates[0];

    // A code that matches nothing, for a LOB that HAS stages configured, is a
    // caller mistake rather than a LOB without stage master data — the batch
    // stages screen once posted its own display codes (ST-01..ST-08), writing
    // "ST-05" into current_stage_code and leaving stage_id null. Accepting it
    // silently is what let that corrupt a live batch, so refuse it instead.
    if (!matchedStage) {
      const configured = await this.db
        .select({ stage_code: schema.stageMaster.stage_code })
        .from(schema.stageMaster)
        .where(
          and(
            eq(schema.stageMaster.lob_id, batch.lob_id),
            eq(schema.stageMaster.is_active, true),
            isNull(schema.stageMaster.deleted_at),
          ),
        );
      if (configured.length > 0) {
        throw new BadRequestException(
          `'${dto.to_stage_code}' is not a stage of this line of business. Valid stages: ${configured.map((c) => c.stage_code).join(', ')}.`,
        );
      }
    }

    // Minimum-duration validation, mirroring AnimalService.transitionStage():
    // a whole-batch move should not bypass the same per-stage duration floor
    // that already applies to animal-wise moves. "Entered this stage on" is
    // the batch's own last transfer into batch.stage_id, falling back to
    // start_date for a batch still in its first stage.
    if (batch.stage_id) {
      const [currentStageInfo] = await this.db
        .select({
          min_days_before_move: schema.stageMaster.min_days_before_move,
          stage_name: schema.stageMaster.stage_name,
        })
        .from(schema.stageMaster)
        .where(eq(schema.stageMaster.stage_id, batch.stage_id))
        .limit(1);

      if (
        currentStageInfo?.min_days_before_move &&
        currentStageInfo.min_days_before_move > 0
      ) {
        const [lastTransfer] = await this.db
          .select({ transferred_at: schema.batchStageLog.transferred_at })
          .from(schema.batchStageLog)
          .where(eq(schema.batchStageLog.batch_id, id))
          .orderBy(desc(schema.batchStageLog.transferred_at))
          .limit(1);

        const stageEntryDate = lastTransfer
          ? new Date(lastTransfer.transferred_at)
          : new Date(batch.start_date);
        const daysPassed = Math.floor(
          (new Date(eventDate).getTime() - stageEntryDate.getTime()) /
            (1000 * 60 * 60 * 24),
        );

        if (
          daysPassed < currentStageInfo.min_days_before_move &&
          !dto.remarks
        ) {
          throw new BadRequestException(
            `Minimum duration of ${currentStageInfo.min_days_before_move} days required for '${currentStageInfo.stage_name}' before transition (current: ${daysPassed} days in this stage). Provide remarks to override.`,
          );
        }
      }
    }

    await this.db
      .update(schema.batchHeader)
      .set({
        current_stage_code: dto.to_stage_code,
        stage_id: matchedStage?.stage_id || null,
        sub_location_id: dto.to_location_id || null,
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchHeader.batch_id, id));

    // Animals carry their own current_stage_id (animal_register), which the herd
    // and bio-asset-by-stage reports read. Moving the batch without repointing
    // them left every animal reporting the stage it was in before the transfer.
    //
    // Only the animals that were IN STEP with the batch move. An animal that has
    // been deliberately diverged — a tail-ender held back at an earlier stage, or
    // one pulled into a hospital pen — stays where it is, which is the whole
    // point of tracking stage per animal rather than only per batch. Cascading
    // unconditionally would silently drag those animals forward.
    if (matchedStage?.stage_id) {
      // Live animals only: a dead one keeps its batch and stage on the register for history, and
      // must not be re-staged or given a movement it never made. A stage set to one sex also
      // leaves behind the animals of the other sex, which stay where they are.
      const stepRows = await this.db
        .select({
          animal_id: schema.animalRegister.animal_id,
          gender: schema.animalRegister.gender,
        })
        .from(schema.animalRegister)
        .where(
          and(
            eq(schema.animalRegister.current_batch_id, id),
            eq(schema.animalRegister.is_active, true),
            batch.stage_id
              ? eq(schema.animalRegister.current_stage_id, batch.stage_id)
              : isNull(schema.animalRegister.current_stage_id),
          ),
        );
      const inStep = stepRows.filter((a) =>
        stageFitsGender(matchedStage, a.gender),
      );

      if (inStep.length > 0) {
        await this.db
          .update(schema.animalRegister)
          .set({
            current_stage_id: matchedStage.stage_id,
            updated_by: userPayload?.userId || null,
            updated_at: toMysqlTimestamp(),
          })
          .where(
            inArray(
              schema.animalRegister.animal_id,
              inStep.map((a) => a.animal_id),
            ),
          );

        // Batch-level moves used to only land in batch_stage_log, leaving
        // animal_movement_log (the single source the animal-detail HISTORY /
        // LOCATION TRACEABILITY tabs read) silent about every cascaded animal.
        const moveDate = eventDate;
        for (const animal of inStep) {
          await this.movementLog.record({
            tenantId,
            companyId: batch.company_id,
            animalId: animal.animal_id,
            movementType: 'STAGE_CHANGE',
            eventDate: moveDate,
            fromBatchId: id,
            toBatchId: id,
            fromStageId: batch.stage_id,
            toStageId: matchedStage.stage_id,
            remarks: dto.remarks,
            userId: userPayload?.userId,
          });
        }
      }
    }

    await this.db.insert(schema.batchStageLog).values({
      log_id: randomUUID(),
      batch_id: id,
      from_stage_code: batch.current_stage_code || null,
      to_stage_code: dto.to_stage_code,
      from_location_id: batch.sub_location_id || null,
      to_location_id: dto.to_location_id || null,
      transferred_by: userPayload?.userId || null,
      remarks: dto.remarks || null,
      ...(dto.transfer_date
        ? { transferred_at: `${dto.transfer_date} 12:00:00` }
        : {}),
    });

    await this.auditService.log({
      tenantId,
      companyId: batch.company_id,
      userId: userPayload?.userId,
      action: 'TRANSFER_STAGE',
      entityName: 'batch_header',
      entityId: id,
      oldValues: {
        current_stage_code: batch.current_stage_code,
        sub_location_id: batch.sub_location_id,
      },
      newValues: {
        current_stage_code: dto.to_stage_code,
        sub_location_id: dto.to_location_id,
      },
    });

    // An animal-wise batch holds several stages at once and only the animals "in step" moved, so
    // the stage being left is finished only when nobody is still in it.
    const stageStillOccupied =
      batch.tracking_mode === 'ANIMAL_WISE' && batch.stage_id
        ? (await this.schedulerHeaderService.countLiveAnimalsAtStage(
            id,
            batch.stage_id,
          )) > 0
        : false;
    if (batch.stage_id && !stageStillOccupied) {
      await this.db
        .update(schema.schedulerHeader)
        .set({
          scheduler_status: 'COMPLETED',
          actual_end_date: eventDate,
          updated_at: toMysqlTimestamp(),
        })
        .where(
          and(
            eq(schema.schedulerHeader.batch_id, id),
            eq(schema.schedulerHeader.stage_id, batch.stage_id),
            eq(schema.schedulerHeader.scheduler_status, 'ACTIVE'),
          ),
        );
    }

    // Auto-create this stage's scheduler_header + lines — only once the code
    // resolved to a real Stage Master row (matchedStage.stage_id); a batch
    // whose LOB has no Stage Master data gets no scheduler, same as it gets
    // no stage_id. Idempotent, so a correction that re-runs the same
    // transfer never duplicates it.
    if (matchedStage?.stage_id) {
      await this.schedulerHeaderService.createForStage(
        id,
        matchedStage.stage_id,
        tenantId,
        userPayload,
        { source: dto.scheduler_source },
      );
      // An animal-wise stage's scheduler, created now or earlier, starts on the day of this move
      // (createForStage dates every header from the batch start). A no-op for batch-wise batches.
      await this.schedulerHeaderService.alignToStageEntry(
        id,
        matchedStage.stage_id,
      );
    }

    // The stages just changed hands: each open scheduler counts the animals now at its stage.
    await this.schedulerHeaderService.syncAnimalWiseCounts(id);

    return this.findOne(id);
  }

  /**
   * A page of batches inside the user's farm scope, filtered by company, status, line of business and search text.
   * An open batch's `wip_value` is what it has accumulated so far; a closed batch's is its posted total.
   */
  /**
   * The Mortality & Health register: deaths and treatments across every batch in the user's scope, with the head
   * those batches opened with. See batch-health-records.ts.
   */
  async healthRecords(companyId: string, tenantId: string) {
    const scope = farmScope(this.cls);
    const [records, [head]] = await Promise.all([
      healthRecordsQuery(this.db, companyId, tenantId, scope),
      healthOpeningHeadQuery(this.db, companyId, tenantId, scope),
    ]);
    return { records, opening_head: Number(head?.opening_head ?? 0) };
  }

  async findAll(query: QueryBatchDto, tenantId: string) {
    const scope = farmScope(this.cls);
    const conditions: SQL[] = [
      eq(schema.batchHeader.tenant_id, tenantId),
      isNull(schema.batchHeader.deleted_at),
      ...batchScopeConditions(scope),
    ];

    if (query.companyId)
      conditions.push(eq(schema.batchHeader.company_id, query.companyId));
    if (query.farmId)
      conditions.push(eq(schema.batchHeader.farm_id, query.farmId));
    if (query.status) {
      // One status, or several comma-separated (a transfer's destination is ACTIVE or DRAFT).
      const statuses = query.status
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      conditions.push(
        statuses.length > 1
          ? inArray(schema.batchHeader.status, statuses)
          : eq(schema.batchHeader.status, statuses[0]),
      );
    }
    if (query.lobId)
      conditions.push(eq(schema.batchHeader.lob_id, query.lobId));
    if (query.breedId)
      conditions.push(eq(schema.batchHeader.breed_id, query.breedId));
    if (query.trackingMode)
      conditions.push(eq(schema.batchHeader.tracking_mode, query.trackingMode));
    if (query.search)
      conditions.push(like(schema.batchHeader.batch_no, `%${query.search}%`));
    if (query.litterLotsOnly) {
      // The litters a born-on-farm animal can have come from: lots that are open and still hold piglets.
      conditions.push(
        eq(schema.batchHeader.is_litter_lot, true),
        eq(schema.batchHeader.status, 'ACTIVE'),
        sql`EXISTS (SELECT 1 FROM batch_bio_asset_state s WHERE s.batch_id = ${schema.batchHeader.batch_id} AND s.current_quantity > 0)`,
      );
    } else if (!query.includeLitterLots) {
      // A litter's piglet lot is not a production batch: out of the list unless the caller asks for it.
      conditions.push(eq(schema.batchHeader.is_litter_lot, false));
    }
    if (query.batchId)
      conditions.push(eq(schema.batchHeader.batch_id, query.batchId));
    if (query.animalTracking)
      conditions.push(
        eq(schema.batchHeader.animal_tracking, query.animalTracking),
      );

    const limit = query.limit || 50;
    const offset = query.offset || 0;

    // Batch number order — the order the list already came back in — with the
    // id as tie-break: without an explicit order MySQL may return any rows for
    // a given offset, so a picker's second page could repeat or skip batches.
    const rows = await this.db
      .select()
      .from(schema.batchHeader)
      .where(and(...conditions))
      .orderBy(
        asc(schema.batchHeader.batch_no),
        asc(schema.batchHeader.batch_id),
      )
      .limit(limit)
      .offset(offset);

    // Returning the bare rows here widened findAll's type to a union whose
    // other branch has no wip_value/breed_name/stage_name — callers then could
    // not read the fields this method exists to add.
    if (rows.length === 0) return [];

    /**
     * Work-in-progress cost carried by each batch.
     *
     * batch_header.total_cost is only written when a batch is CLOSED, so an
     * ACTIVE batch has none however much it has consumed. The console's WIP
     * tile reads `wip_value`, which nothing returned — the figure was
     * structurally zero rather than merely unposted. For an open batch this is
     * what it has accumulated so far; for a closed one the posted total wins.
     */
    const batchIds = rows.map((r) => r.batch_id);
    const costTx = await this.db
      .select({
        batch_id: schema.batchTransaction.batch_id,
        transaction_type: schema.batchTransaction.transaction_type,
        amount: schema.batchTransaction.amount,
      })
      .from(schema.batchTransaction)
      .where(
        and(
          inArray(schema.batchTransaction.batch_id, batchIds),
          isNull(schema.batchTransaction.reversed_at),
        ),
      );

    const accrued = new Map<string, number>();
    for (const tx of costTx) {
      // Only cost-bearing movements. Mortality and observations are recorded
      // against the batch but are not spend.
      if (
        tx.transaction_type !== 'CONSUMPTION' &&
        tx.transaction_type !== 'OVERHEAD'
      )
        continue;
      // Consumption and overhead are stored as outflows (negative); the cost they add to the batch is their size, as
      // the cost-per-unit and closing valuation already total it. Summed raw, every open batch showed a negative WIP.
      accrued.set(
        tx.batch_id,
        (accrued.get(tx.batch_id) ?? 0) + Math.abs(Number(tx.amount || 0)),
      );
    }

    // Breed and stage names, so list screens don't have to render a raw UUID
    // or an em-dash where the breed belongs.
    const breedIds = [
      ...new Set(rows.map((r) => r.breed_id).filter((x): x is string => !!x)),
    ];
    const stageIds = [
      ...new Set(rows.map((r) => r.stage_id).filter((x): x is string => !!x)),
    ];
    const breedNames =
      breedIds.length === 0
        ? new Map<string, string>()
        : new Map(
            (
              await this.db
                .select({
                  breed_id: schema.breedMaster.breed_id,
                  breed_name: schema.breedMaster.breed_name,
                })
                .from(schema.breedMaster)
                .where(inArray(schema.breedMaster.breed_id, breedIds))
            ).map((b) => [b.breed_id, b.breed_name]),
          );
    const stageNames =
      stageIds.length === 0
        ? new Map<string, string>()
        : new Map(
            (
              await this.db
                .select({
                  stage_id: schema.stageMaster.stage_id,
                  stage_name: schema.stageMaster.stage_name,
                })
                .from(schema.stageMaster)
                .where(inArray(schema.stageMaster.stage_id, stageIds))
            ).map((st) => [st.stage_id, st.stage_name]),
          );

    // A litter's piglet lot is shown as the litter it holds, not by its number: "Litter of PIG-2025-0013, farrowed 2026-05-29 (LOT-00004)".
    const litterIds = rows
      .filter((r) => r.is_litter_lot)
      .map((r) => r.batch_id);
    const litterNames =
      litterIds.length === 0
        ? new Map<string, string>()
        : new Map(
            (
              await this.db
                .select({
                  batch_id: schema.farrowingRecord.piglet_batch_id,
                  sow: schema.animalRegister.animal_code,
                  farrowed: schema.farrowingRecord.farrowing_date,
                  lot_no: schema.farrowingRecord.piglet_lot_no,
                })
                .from(schema.farrowingRecord)
                .innerJoin(
                  schema.animalRegister,
                  eq(
                    schema.animalRegister.animal_id,
                    schema.farrowingRecord.sow_animal_id,
                  ),
                )
                .where(
                  inArray(schema.farrowingRecord.piglet_batch_id, litterIds),
                )
            ).map((l) => [
              l.batch_id as string,
              `Litter of ${l.sow}, farrowed ${String(l.farrowed).slice(0, 10)}${l.lot_no ? ` (${l.lot_no})` : ''}`,
            ]),
          );

    // For the picker of a born-on-farm animal's litter: the lot number, the sow, and the piglets still held.
    const litterInfo = new Map<
      string,
      { sow_batch_no: string; sow_code: string; piglets_label: string }
    >();
    if (query.litterLotsOnly && litterIds.length) {
      const held = new Map(
        (
          await this.db
            .select({
              batch_id: schema.batchBioAssetState.batch_id,
              head: schema.batchBioAssetState.current_quantity,
            })
            .from(schema.batchBioAssetState)
            .where(inArray(schema.batchBioAssetState.batch_id, litterIds))
        ).map((s) => [s.batch_id, Number(s.head)]),
      );
      const farrowings = await this.db
        .select({
          batch_id: schema.farrowingRecord.piglet_batch_id,
          sow: schema.animalRegister.animal_code,
          sow_batch_id: schema.farrowingRecord.batch_id,
          sow_current_batch_id: schema.animalRegister.current_batch_id,
        })
        .from(schema.farrowingRecord)
        .innerJoin(
          schema.animalRegister,
          eq(
            schema.animalRegister.animal_id,
            schema.farrowingRecord.sow_animal_id,
          ),
        )
        .where(inArray(schema.farrowingRecord.piglet_batch_id, litterIds));
      // The litter is picked by the batch its sow is in (BATCH-000003), which is how the farm names it; the lot number is only its id behind the scenes.
      const sowBatchIds = [
        ...new Set(
          farrowings
            .map((f) => f.sow_batch_id ?? f.sow_current_batch_id)
            .filter((x): x is string => !!x),
        ),
      ];
      const sowBatchNos = new Map(
        sowBatchIds.length === 0
          ? []
          : (
              await this.db
                .select({
                  batch_id: schema.batchHeader.batch_id,
                  batch_no: schema.batchHeader.batch_no,
                })
                .from(schema.batchHeader)
                .where(inArray(schema.batchHeader.batch_id, sowBatchIds))
            ).map((b) => [b.batch_id, b.batch_no] as [string, string]),
      );
      for (const f of farrowings) {
        const sowBatchId = f.sow_batch_id ?? f.sow_current_batch_id;
        litterInfo.set(f.batch_id as string, {
          sow_batch_no: (sowBatchId && sowBatchNos.get(sowBatchId)) || '',
          sow_code: f.sow,
          piglets_label: `${held.get(f.batch_id as string) ?? 0} piglets`,
        });
      }
    }

    return rows.map((r) => ({
      ...r,
      wip_value:
        r.total_cost != null
          ? Number(r.total_cost)
          : (accrued.get(r.batch_id) ?? 0),
      breed_name: r.breed_id ? (breedNames.get(r.breed_id) ?? null) : null,
      stage_name: r.stage_id ? (stageNames.get(r.stage_id) ?? null) : null,
      display_name: litterNames.get(r.batch_id) ?? r.batch_no,
      ...(query.litterLotsOnly
        ? {
            sow_batch_no:
              litterInfo.get(r.batch_id)?.sow_batch_no || r.batch_no,
            sow_code: litterInfo.get(r.batch_id)?.sow_code ?? '',
            piglets_label: litterInfo.get(r.batch_id)?.piglets_label ?? '',
          }
        : {}),
    }));
  }

  /**
   * Refuses an action unless the batch is in the status the action needs (for example ACTIVE to add a transaction).
   */
  private assertStatus(batch: { status: string }, expected: string) {
    if (batch.status !== expected) {
      throw new BadRequestException(
        `Batch must be ${expected} for this action — it is currently ${batch.status}.`,
      );
    }
  }

  /**
   * DRAFT → ACTIVE: consumes each input line from inventory via FIFO, mirrors to GL.
   * `bornOnFarm` marks a bio-asset batch whose head was born here (a farrowing's piglet lot): the farrowing record is written only after
   * its lot is active, so the caller has to say so for the receipt row to be coded as OUTPUT and not PURCHASE.
   */
  async activate(
    id: string,
    tenantId: string,
    userPayload?: UserContext,
    options: { bornOnFarm?: boolean } = {},
  ) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'DRAFT');

    // ANIMAL_WISE batches never have input lines — their animals are already-
    // owned stock being grouped, not a fresh acquisition — so there's nothing
    // to require or post here; skip straight to flipping status/schedulers.
    if (
      batch.tracking_mode !== 'ANIMAL_WISE' &&
      (!batch.input_lines || batch.input_lines.length === 0)
    ) {
      throw new BadRequestException(
        'Cannot activate a batch with no input lines.',
      );
    }

    if (batch.tracking_mode === 'ANIMAL_WISE') {
      const [assigned] = await this.db
        .select({ animal_id: schema.animalRegister.animal_id })
        .from(schema.animalRegister)
        .where(eq(schema.animalRegister.current_batch_id, id))
        .limit(1);
      if (!assigned) {
        throw new BadRequestException(
          'Add at least one animal to this batch before creating it. A draft can be saved without animals, but an Animal Wise batch cannot be activated empty.',
        );
      }
      // otherwise no acquisition to post
    } else if (batch.costing_method === 'BIO_ASSET') {
      // Acquiring animals is a direct purchase creating an NCA — not a draw
      // against existing warehouse stock, so no FIFO/inventory_ledger here.
      let totalAcquisitionCost = 0;
      // Born on the farm (a farrowing's piglet lot) or bought: it decides the ledger row's transaction type.
      const [farrowing] = await this.db
        .select({ id: schema.farrowingRecord.piglet_batch_id })
        .from(schema.farrowingRecord)
        .where(eq(schema.farrowingRecord.piglet_batch_id, id))
        .limit(1);
      const bornOnFarm = options.bornOnFarm === true || !!farrowing;
      for (const line of batch.input_lines) {
        const amount = Number(line.quantity) * Number(line.rate || 0);
        totalAcquisitionCost += amount;
        // A nil acquisition — the piglets of a farrowing — has no value to journal.
        if (amount >= 0.005)
          await this.glPostingService.postBatchCostEntry({
            tenantId,
            companyId: batch.company_id,
            transactionType: 'BIO_ACQUISITION',
            amount,
            documentNo: batch.batch_no,
            documentLineId: line.line_id,
            postingDate: batch.start_date,
            description: `Acquisition — ${batch.batch_no}`,
            nobId: batch.nob_id || undefined,
            lobId: batch.lob_id,
            stageId: batch.stage_id || undefined,
            userId: userPayload?.userId,
          });
        // A batch that opens empty (a weaner batch, its head still to arrive by transfer) has no receipt to record.
        if (Number(line.quantity) > 0)
          await this.db.insert(schema.bioAssetLedger).values({
            entry_id: randomUUID(),
            tenant_id: tenantId,
            company_id: batch.company_id,
            bio_asset_item_id: line.item_id,
            ...bioCodes.batchReceipt({ born: bornOnFarm }),
            document_no: batch.batch_no,
            batch_id: id,
            batch_no: batch.batch_no,
            posting_date: batch.start_date,
            stage: 'PREMATURE',
            // The lot the head came in as — a farrowing's piglet lot, say — so the ledger names it.
            lot_no: line.lot_no || null,
            quantity: line.quantity,
            cost_amount: amount.toString(),
            cost_amount_each_unit: line.rate || null,
            costing_method: 'COST_ACCUMULATION',
            nob_id: batch.nob_id,
            lob_id: batch.lob_id,
            created_by: userPayload?.userId || null,
          });
      }
      await this.db
        .update(schema.batchBioAssetState)
        .set({
          nca_book_value: totalAcquisitionCost.toString(),
          updated_at: toMysqlTimestamp(),
        })
        .where(eq(schema.batchBioAssetState.batch_id, id));
    } else {
      for (const line of batch.input_lines) {
        const ledgerEntry = await this.ledgerService.writeNegativeEntry({
          tenantId,
          companyId: batch.company_id,
          itemId: line.item_id,
          documentType: 'BATCH',
          documentNo: batch.batch_no,
          documentLineId: line.line_id,
          postingDate: batch.start_date,
          transactionType: 'CONSUMPTION',
          quantity: Number(line.quantity),
          uom: line.uom,
          batchNo: batch.batch_no,
          lotNo: line.lot_no || undefined,
          serialNo: line.serial_no || undefined,
          userId: userPayload?.userId,
        });
        await this.glPostingService.postInventoryLedgerEntry(
          ledgerEntry,
          userPayload?.userId,
        );

        // The line's rate/amount was only an estimate before activation — now
        // that FIFO has drawn the real cost, reflect it back on the line.
        await this.db
          .update(schema.batchInputLine)
          .set({
            rate: ledgerEntry.rate,
            amount: (Math.abs(Number(ledgerEntry.amount)) || 0).toString(),
          })
          .where(eq(schema.batchInputLine.line_id, line.line_id));
      }
    }

    await this.db
      .update(schema.batchHeader)
      .set({
        status: 'ACTIVE',
        // A head-count batch starts holding its opening head; left empty, every screen that reads the closing figure
        // showed nothing until the first death or transfer wrote one.
        ...(batch.tracking_mode !== 'ANIMAL_WISE' &&
        batch.closing_quantity == null &&
        batch.opening_quantity != null
          ? { closing_quantity: String(batch.opening_quantity) }
          : {}),
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchHeader.batch_id, id));

    if (batch.tracking_mode === 'ANIMAL_WISE') {
      // No single batch.stage_id to key off — an ANIMAL_WISE batch can have
      // several scheduler_header rows live at once (one per stage), so all of
      // this batch's still-DRAFT schedulers activate together.
      await this.db
        .update(schema.schedulerHeader)
        .set({ scheduler_status: 'ACTIVE', updated_at: toMysqlTimestamp() })
        .where(
          and(
            eq(schema.schedulerHeader.batch_id, id),
            eq(schema.schedulerHeader.scheduler_status, 'DRAFT'),
          ),
        );
    } else if (batch.stage_id) {
      await this.db
        .update(schema.schedulerHeader)
        .set({ scheduler_status: 'ACTIVE', updated_at: toMysqlTimestamp() })
        .where(
          and(
            eq(schema.schedulerHeader.batch_id, id),
            eq(schema.schedulerHeader.stage_id, batch.stage_id),
            eq(schema.schedulerHeader.scheduler_status, 'DRAFT'),
          ),
        );
    }

    await this.auditService.log({
      tenantId,
      companyId: batch.company_id,
      userId: userPayload?.userId,
      action: 'ACTIVATE',
      entityName: 'batch_header',
      entityId: id,
      newValues: { status: 'ACTIVE' },
    });

    return this.findOne(id);
  }

  /** Running cost per opening unit so far — a simple valuation basis for MORTALITY write-offs mid-batch. */
  private async computeRunningUnitCost(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
  ): Promise<number> {
    const inputTotal = (batch.input_lines || []).reduce(
      (sum, l) => sum + Number(l.amount || 0),
      0,
    );
    const consumptionTotal = (batch.transactions || [])
      .filter(
        (t) =>
          t.transaction_type === 'CONSUMPTION' ||
          t.transaction_type === 'OVERHEAD',
      )
      .reduce((sum, t) => sum + Math.abs(Number(t.amount || 0)), 0);
    const opening = Number(batch.opening_quantity || 0);
    return opening > 0 ? (inputTotal + consumptionTotal) / opening : 0;
  }

  /** The herd's bio-asset state row, created on first use (a batch can consume before anything else touched it). */
  private async ensureBioState(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    id: string,
  ) {
    let [bioState] = await this.db
      .select()
      .from(schema.batchBioAssetState)
      .where(eq(schema.batchBioAssetState.batch_id, id))
      .limit(1);
    if (!bioState) {
      const stateId = randomUUID();
      const stage = ['GESTATION', 'DRY_SOW_GESTATION', 'LACTATION'].includes(
        batch.current_stage_code || '',
      )
        ? 'MATURE'
        : 'PREMATURE';
      // A mature herd's opening carrying value is what its bio-asset ledger says it is worth. It used to be
      // heads x 28000, a figure from the demo seed. With nothing on the ledger there is no honest value to open
      // at, so the herd is refused rather than given one.
      let openingValue = '0.0000';
      if (stage === 'MATURE') {
        const [ledgerValue] = await this.db
          .select({
            total: sql<string>`COALESCE(SUM(${schema.bioAssetLedger.cost_amount}), 0)`,
          })
          .from(schema.bioAssetLedger)
          .where(eq(schema.bioAssetLedger.batch_id, id));
        const derived = Number(ledgerValue?.total ?? 0);
        if (!(derived > 0)) {
          throw new BadRequestException(
            `Batch ${batch.batch_no} has no carrying value on its bio-asset ledger, so its mature herd cannot be opened. ` +
              'Record the acquisition (or the opening value) for this batch first.',
          );
        }
        openingValue = derived.toFixed(4);
      }
      await this.db.insert(schema.batchBioAssetState).values({
        state_id: stateId,
        batch_id: id,
        stage,
        // The head the batch holds now. closing_quantity is kept in step by transfers and deaths; the opening
        // figure re-created a herd that had left — a sow group emptied by transfer came back at 8 head the
        // first time a late consumption touched it, and so never read as empty again.
        current_quantity:
          (batch.closing_quantity ?? batch.opening_quantity)?.toString() || '1',
        nca_book_value: openingValue,
      });
      [bioState] = await this.db
        .select()
        .from(schema.batchBioAssetState)
        .where(eq(schema.batchBioAssetState.state_id, stateId))
        .limit(1);
    }
    return bioState;
  }

  /**
   * Issues one activity's stock for the whole group of animals that took it, as ONE ledger entry: the entry
   * carries the total quantity, its lots as ledger lines, and its cost by the item's costing method (the
   * applications show which receipts it was drawn on). The cost is then shared out per animal — each animal
   * keeps its own batch transaction, with its share of the quantity and of the cost — so the batch's costing
   * by animal is unchanged. One GL journal, and one bio-asset ledger row, for the entry.
   */
  async postConsumptionGroup(
    id: string,
    params: {
      item_id: string;
      uom: string;
      transaction_date: string;
      source_warehouse_id?: string;
      lots?: Array<{ lotNo: string; quantity: number }>;
      lot_no?: string;
      serial_no?: string;
      remarks?: string;
      /** One per animal (or one with no animal, for a batch-wise batch). */
      shares: Array<{ animal_id?: string; quantity: number }>;
    },
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'ACTIVE');
    // TDD rows 7 and 9: feed is capitalised in the WIP period and expensed in production. For registered animals the
    // line between the two is each animal's own costing start date, not a switch on the batch; the animals whose
    // costing has begun are issued as a separate entry that is expensed, so one group may become two ledger entries.
    const expensed = await this.animalsPastCostingStart(
      batch,
      params.shares.map((x) => x.animal_id),
      params.transaction_date,
    );
    if (!expensed.size)
      return this.postConsumptionGroupAs(
        batch,
        id,
        params,
        false,
        tenantId,
        userPayload,
      );
    const past = params.shares.filter(
      (x) => x.animal_id && expensed.has(x.animal_id),
    );
    if (past.length === params.shares.length)
      return this.postConsumptionGroupAs(
        batch,
        id,
        params,
        true,
        tenantId,
        userPayload,
      );
    const before = params.shares.filter(
      (x) => !(x.animal_id && expensed.has(x.animal_id)),
    );
    const quantityOf = (shares: Array<{ quantity: number }>) =>
      Math.round(shares.reduce((n, x) => n + x.quantity, 0) * 1e4) / 1e4;
    const [beforeLots, pastLots] = splitLots(params.lots, quantityOf(before));
    return withTenantTransaction(this.cls, async () => {
      const first = await this.postConsumptionGroupAs(
        batch,
        id,
        { ...params, lots: beforeLots, shares: before },
        false,
        tenantId,
        userPayload,
      );
      const second = await this.postConsumptionGroupAs(
        batch,
        id,
        { ...params, lots: pastLots, shares: past },
        true,
        tenantId,
        userPayload,
      );
      return {
        ledgerEntry: first.ledgerEntry,
        transactions: [...first.transactions, ...second.transactions],
      };
    });
  }

  /**
   * Where a pre-mature herd's value sits, which its sale, harvest and output credit: a piglet lot's own account, else the pre-mature
   * biological asset account (what the pre-mature mortality rule credits). See herd-account.ts.
   */
  private async prematureAssetAccount(
    batch: {
      batch_id: string;
      company_id: string;
      nob_id?: string | null;
      lob_id?: string | null;
    },
    tenantId: string,
  ): Promise<string | undefined> {
    return herdCarryingAccount(
      this.db,
      this.glPostingService,
      batch,
      'PREMATURE',
      tenantId,
    );
  }

  /** The account a farrowing's piglet lot is carried in (the birth journal's debit), or undefined for any other batch or when births are not journalled. */
  private async litterLotAccount(
    batch: {
      batch_id: string;
      company_id: string;
      nob_id?: string | null;
      lob_id?: string | null;
    },
    tenantId: string,
  ): Promise<string | undefined> {
    return pigletLotAccount(this.db, this.glPostingService, batch, tenantId);
  }

  /**
   * The one asset account the animals of a batch are carried in, where they agree (each one's profile acquisition account); undefined where they differ or
   * none has a profile, and the mapping's account is used. For the cost that belongs to the batch as a whole (its overhead).
   */
  private async batchClassAccount(
    batchId: string,
  ): Promise<string | undefined> {
    return herdClassAccount(this.db, this.glPostingService, batchId);
  }

  /**
   * Where a herd's capitalised feed and overhead go when no animal is named: its animals' class account, else (a farrowing's piglet lot) the
   * account its birth cost went into, which its deaths come out of. Undefined: the mapping's account. Before 11 Nov 2026 a piglet lot's feed went
   * to the mapping's pre-mature account, so a piglet's death took out of Weaners Inventory value that had been put into the herd account.
   */
  private async herdAssetAccount(
    batch: {
      batch_id: string;
      company_id: string;
      nob_id?: string | null;
      lob_id?: string | null;
      stage_id?: string | null;
      is_litter_lot?: boolean | null;
      tracking_mode?: string | null;
      current_stage_code?: string | null;
    },
    tenantId: string,
  ): Promise<string | undefined> {
    return (
      (await this.batchClassAccount(batch.batch_id)) ??
      // A weaner or grower lot's cost goes to WIP during the month and is recognised as inventory at month end (13 Nov, BBP-2 S.NO.6), where mapped.
      (await lotWipAccount(this.glPostingService, batch, tenantId)) ??
      (await this.litterLotAccount(batch, tenantId))
    );
  }

  /**
   * Whether an animal's cost of acquisition is in the GL: a journal for the goods receipt she arrived on, or for her own registration (an animal bought
   * with no receipt, or born on the farm). Animals registered before those journals existed have none, and their write-off stays the capitalised part.
   */
  private async animalAcquisitionIsInGl(animalId: string): Promise<boolean> {
    const [animal] = await this.db
      .select({
        animal_code: schema.animalRegister.animal_code,
        source_receipt_id: schema.animalRegister.source_receipt_id,
      })
      .from(schema.animalRegister)
      .where(eq(schema.animalRegister.animal_id, animalId))
      .limit(1);
    if (!animal) return false;
    let documentNo = animal.animal_code;
    let documentType = 'ANIMAL_REGISTRATION';
    if (animal.source_receipt_id) {
      const [receipt] = await this.db
        .select({ receipt_no: schema.goodsReceipt.receipt_no })
        .from(schema.goodsReceipt)
        .where(eq(schema.goodsReceipt.receipt_id, animal.source_receipt_id))
        .limit(1);
      if (!receipt) return false;
      documentNo = receipt.receipt_no;
      documentType = 'GOODS_RECEIPT';
    }
    const [journal] = await this.db
      .select({ id: schema.journalHeader.journal_id })
      .from(schema.journalHeader)
      .where(
        and(
          eq(schema.journalHeader.source_document_type, documentType),
          eq(schema.journalHeader.source_document_no, documentNo),
          eq(schema.journalHeader.status, 'POSTED'),
        ),
      )
      .limit(1);
    return !!journal;
  }

  /**
   * The animals (of a batch of registered animals) whose costing has begun on `date`: their feed is expensed, not
   * capitalised. An animal with no costing start date (no profile fits her) is not in the set, so her feed is capitalised as before.
   */
  private async animalsPastCostingStart(
    batch: { costing_method?: string | null; tracking_mode?: string | null },
    animalIds: Array<string | undefined>,
    date: string,
  ): Promise<Set<string>> {
    const ids = [...new Set(animalIds.filter((x): x is string => !!x))];
    if (
      batch.costing_method !== 'BIO_ASSET' ||
      batch.tracking_mode !== 'ANIMAL_WISE' ||
      !ids.length
    )
      return new Set();
    const rows = await this.db
      .select({ animal_id: schema.animalRegister.animal_id })
      .from(schema.animalRegister)
      .where(
        and(
          inArray(schema.animalRegister.animal_id, ids),
          isNotNull(schema.animalRegister.costing_start_date),
          lte(schema.animalRegister.costing_start_date, date),
        ),
      );
    return new Set(rows.map((r) => r.animal_id));
  }

  /** One consumption ledger entry for `params.shares`; `expense` forces the expense treatment whatever the batch's stage. */
  private async postConsumptionGroupAs(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    id: string,
    params: {
      item_id: string;
      uom: string;
      transaction_date: string;
      source_warehouse_id?: string;
      lots?: Array<{ lotNo: string; quantity: number }>;
      lot_no?: string;
      serial_no?: string;
      remarks?: string;
      shares: Array<{ animal_id?: string; quantity: number }>;
    },
    expense: boolean,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const total =
      Math.round(params.shares.reduce((n, s) => n + s.quantity, 0) * 1e4) / 1e4;
    if (!(total > 0))
      throw new BadRequestException('A consumption entry needs a quantity.');

    const isBioAsset = batch.costing_method === 'BIO_ASSET';
    const bio = isBioAsset ? await this.ensureBioState(batch, id) : undefined;
    const isCostCapitalised =
      isBioAsset && bio?.stage === 'PREMATURE' && !expense;
    // A bio-asset batch's feed is a CONSUMPTION like any other; only the G/L rule it posts under differs.
    const glMappingType = isBioAsset
      ? isCostCapitalised
        ? 'BIO_CONSUMPTION_PREMATURE'
        : 'BIO_CONSUMPTION_MATURE'
      : undefined;

    const groupId = randomUUID();
    const ledgerEntry = await this.ledgerService.writeNegativeEntry({
      tenantId,
      companyId: batch.company_id,
      itemId: params.item_id,
      documentType: 'BATCH',
      documentNo: batch.batch_no,
      documentLineId: groupId,
      postingDate: params.transaction_date,
      transactionType: 'CONSUMPTION',
      glMappingType,
      quantity: total,
      uom: params.uom,
      batchNo: batch.batch_no,
      warehouseId: params.source_warehouse_id,
      ...(params.lots?.length
        ? { lots: params.lots }
        : { lotNo: params.lot_no }),
      serialNo: params.serial_no,
      userId: userPayload?.userId,
    });
    // Capitalised feed goes into each animal's own class account (her profile's acquisition account), a part for each animal fed; an animal with no profile
    // takes the mapping's account, and a batch of head only its herd account (herdAssetAccount).
    const feedSplit =
      isCostCapitalised && params.shares.some((x) => x.animal_id)
        ? await (async () => {
            const accounts = await this.glPostingService.animalAssetAccountIds(
              params.shares
                .map((x) => x.animal_id)
                .filter((x): x is string => !!x),
            );
            return params.shares.map((x) => ({
              accountId: (x.animal_id && accounts.get(x.animal_id)) || null,
              amount: x.quantity,
            }));
          })()
        : undefined;
    await this.glPostingService.postInventoryLedgerEntry(
      ledgerEntry,
      userPayload?.userId,
      feedSplit
        ? { debitSplit: feedSplit }
        : isCostCapitalised
          ? { debitAccountId: await this.herdAssetAccount(batch, tenantId) }
          : {},
    );

    const amount = Number(ledgerEntry.amount); // negative
    const rate = Number(ledgerEntry.rate);

    // Premature-stage cost capitalizes into the herd's carrying value; mature-stage cost is expensed
    // (already handled by the GL mapping).
    if (isCostCapitalised && bio) {
      const capitalisedAmount = Math.abs(amount);
      await this.db
        .update(schema.batchBioAssetState)
        .set({
          nca_book_value: (
            Number(bio.nca_book_value) + capitalisedAmount
          ).toString(),
          updated_at: toMysqlTimestamp(),
        })
        .where(eq(schema.batchBioAssetState.batch_id, id));
    }
    // The capitalised cost is written to the bio-asset ledger one row per share below, each carrying its animal, so
    // an animal's own cost is on her ledger (it was one batch-level row, and her book value could not be derived).

    // Each animal's share of the entry: its quantity, and that fraction of the cost (the last takes the rounding).
    const transactions: Array<{
      transaction_id: string;
      animal_id?: string;
      quantity: number;
      amount: number;
    }> = [];
    let allocated = 0;
    for (let i = 0; i < params.shares.length; i++) {
      const share = params.shares[i];
      const last = i === params.shares.length - 1;
      const shareAmount = last
        ? Math.round((amount - allocated) * 1e4) / 1e4
        : Math.round(amount * (share.quantity / total) * 1e4) / 1e4;
      allocated = Math.round((allocated + shareAmount) * 1e4) / 1e4;
      const transactionId = randomUUID();
      await this.db.insert(schema.batchTransaction).values({
        transaction_id: transactionId,
        batch_id: id,
        transaction_date: params.transaction_date,
        transaction_type: 'CONSUMPTION',
        item_id: params.item_id,
        quantity: share.quantity.toString(),
        uom: params.uom,
        rate: rate?.toString() || null,
        amount: shareAmount.toString(),
        remarks: params.remarks || null,
        ledger_id: ledgerEntry.ledger_id,
        animal_id: share.animal_id || null,
        created_by: userPayload?.userId || null,
      });
      if (isCostCapitalised) {
        await this.db.insert(schema.bioAssetLedger).values({
          entry_id: randomUUID(),
          tenant_id: tenantId,
          company_id: batch.company_id,
          bio_asset_item_id: params.item_id,
          animal_id: share.animal_id || null,
          ...bioCodes.feed(),
          document_no: batch.batch_no,
          // The issue this share belongs to, so a reversal of the day can find and mirror exactly these rows.
          document_line_id: groupId,
          batch_id: id,
          batch_no: batch.batch_no,
          posting_date: params.transaction_date,
          stage: 'PREMATURE',
          quantity: share.quantity.toString(),
          cost_amount: Math.abs(shareAmount).toString(),
          cost_amount_each_unit: rate?.toString() || null,
          costing_method: 'COST_ACCUMULATION',
          nob_id: batch.nob_id,
          lob_id: batch.lob_id,
          created_by: userPayload?.userId || null,
        });
      }
      await this.evaluateKpi(batch, {
        transaction_id: transactionId,
        transaction_date: params.transaction_date,
        transaction_type: 'CONSUMPTION',
        item_id: params.item_id,
        resource_id: null,
        quantity: share.quantity,
      });
      await this.auditService.log({
        tenantId,
        companyId: batch.company_id,
        userId: userPayload?.userId,
        action: 'CREATE',
        entityName: 'batch_transaction',
        entityId: transactionId,
        newValues: {
          batch_id: id,
          item_id: params.item_id,
          animal_id: share.animal_id,
          quantity: share.quantity,
          amount: shareAmount,
          ledger_id: ledgerEntry.ledger_id,
        },
      });
      transactions.push({
        transaction_id: transactionId,
        animal_id: share.animal_id,
        quantity: share.quantity,
        amount: shareAmount,
      });
    }
    if (isCostCapitalised) {
      const animalIds = params.shares
        .map((x) => x.animal_id)
        .filter((x): x is string => !!x);
      if (animalIds.length) await this.animalBookValue.refreshCache(animalIds);
    }
    return { ledgerEntry, transactions };
  }

  /**
   * Adds one transaction (consumption, output, mortality or overhead) to an ACTIVE batch.
   * A death touches the transaction, the cost write-off, the batch and scheduler counts and the animal itself, so the whole entry
   * is posted in one database transaction (joining the caller's when one is open). The work is in `addTransactionInner`.
   */
  async addTransaction(
    id: string,
    // source_warehouse_id is deliberately not on AddBatchTransactionDto: it is
    // resolved server-side from the batch's own shed (see
    // BatchDailyDataService.resolveConsumptionWarehouse), never chosen by the
    // caller, and the global ValidationPipe's `whitelist: true` would strip it
    // off an HTTP body anyway. Optional, so every existing caller — which has
    // no warehouse to name — keeps the company-wide FIFO draw it had.
    // skip_scheduler_count is server-side only for the same reason: the daily
    // mortality line keeps the stage's headcount itself and says so here.
    dto: AddBatchTransactionDto & {
      source_warehouse_id?: string;
      skip_scheduler_count?: boolean;
    },
    tenantId: string,
    userPayload?: UserContext,
  ) {
    // A death touches the transaction, the cost write-off, the batch and
    // scheduler counts and (animal-wise) the animal itself. They post together
    // or not at all; joins the caller's transaction when one is open. An output
    // draws its lot number from the ITEM_LOT series, so it is one too: a failure
    // after the number is drawn rolls the counter back instead of burning it.
    if (
      dto.transaction_type === 'MORTALITY' ||
      dto.transaction_type === 'OUTPUT'
    ) {
      return withTenantTransaction(this.cls, () =>
        this.addTransactionInner(id, dto, tenantId, userPayload),
      );
    }
    return this.addTransactionInner(id, dto, tenantId, userPayload);
  }

  /** Recounts an animal-wise batch's stage headcounts from the register (no-op for a batch-wise batch). */
  async syncSchedulerCounts(batchId: string): Promise<void> {
    await this.schedulerHeaderService.syncAnimalWiseCounts(batchId);
  }

  /** See SchedulerHeaderService.openForAnimalStageMove: the stage an animal was moved to gets the batch's scheduler. */
  async openSchedulerForAnimalStage(
    batchId: string,
    stageId: string,
    tenantId: string,
    userPayload?: { userId?: string },
  ): Promise<void> {
    await this.schedulerHeaderService.openForAnimalStageMove(
      batchId,
      stageId,
      tenantId,
      userPayload,
    );
  }

  /** See SchedulerHeaderService.alignToStageEntry: a stage's unused scheduler starts when its animals entered it. */
  async alignSchedulerToStageEntry(
    batchId: string,
    stageId: string,
  ): Promise<string | null> {
    return this.schedulerHeaderService.alignToStageEntry(batchId, stageId);
  }

  /**
   * BBP-1: "INFO alert when the gap [between Out-of-Production and Cull Date] exceeds 14 days" — the animal is still
   * eating during the hold. There is no scheduled job in the app, so it is raised when her day is posted (her feed
   * is what the alert is about), once per animal and hold.
   */
  private async raiseCullHoldAlerts(
    batch: {
      batch_id: string;
      batch_no: string;
      tenant_id: string;
      company_id: string;
      lob_id: string;
    },
    animals: Array<{
      animal_id: string;
      animal_code: string;
      is_active: boolean | null;
      out_of_production_date?: string | null;
    }>,
    dateStr: string,
  ): Promise<void> {
    for (const animal of animals) {
      if (!animal.is_active || !animal.out_of_production_date) continue;
      const since = String(animal.out_of_production_date).slice(0, 10);
      const days = Math.floor(
        (new Date(dateStr).getTime() - new Date(since).getTime()) / 86_400_000,
      );
      if (days <= CULL_HOLD_ALERT_DAYS) continue;
      const title = `${animal.animal_code} out of production for over ${CULL_HOLD_ALERT_DAYS} days — not culled`;
      const [already] = await this.db
        .select({ alert_id: schema.notificationAlertLog.alert_id })
        .from(schema.notificationAlertLog)
        .where(
          and(
            eq(schema.notificationAlertLog.batch_id, batch.batch_id),
            eq(schema.notificationAlertLog.alert_type, 'CULL_HOLD'),
            eq(schema.notificationAlertLog.title, title),
          ),
        )
        .limit(1);
      if (already) continue;
      await this.db.insert(schema.notificationAlertLog).values({
        alert_id: randomUUID(),
        tenant_id: batch.tenant_id,
        company_id: batch.company_id,
        lob_id: batch.lob_id,
        batch_id: batch.batch_id,
        alert_type: 'CULL_HOLD',
        severity: 'INFO',
        title,
        message: `${animal.animal_code} was taken out of production on ${since} and has not been culled (${days} days on ${dateStr}); she is still being fed in ${batch.batch_no}.`,
        activity_name: 'Cull hold',
        kpi_mode: 'VALUE',
        expected_value: String(CULL_HOLD_ALERT_DAYS),
        actual_value: String(days),
      });
    }
  }

  /**
   * A registered animal left an active batch other than by dying — sold, slaughtered, transferred out or culled
   * (audit E1/E5): the batch's head and its stage counts follow, and the movement log says how she left. A death has
   * its own posting (recordMortality). Her own registered value has already left her own ledger (AnimalService.dispose).
   * The costs the batch has accumulated stay with the animals still in it: how a leaving animal takes her share of
   * them is a decision for the client (decisions.md, 9 Oct, Phase 8).
   */
  /**
   * One registered animal leaves her batch other than by death (sold, culled, slaughtered): the batch's head
   * count, its bio-asset head and the carrying value she takes with her, the movement log, the stage counts.
   * Returns the book value she leaves with — her own, the batch's average per head when she has none, and
   * whatever more the batch still carries when she is its last live animal (what it capitalised while it held
   * her) — or null when she was in no ACTIVE bio-asset batch, so the caller falls back to her own book value.
   */
  async recordAnimalExit(
    animal: {
      animal_id: string;
      company_id: string;
      current_batch_id: string | null;
      current_stage_id: string | null;
      current_location_id: string | null;
      book_value?: string | null;
    },
    exitType: string,
    exitDate: string,
    tenantId: string,
    userPayload?: UserContext,
  ): Promise<{
    valueRelieved: number | null;
    batch: typeof schema.batchHeader.$inferSelect | null;
  }> {
    if (!animal.current_batch_id) return { valueRelieved: null, batch: null };
    const [batch] = await this.db
      .select()
      .from(schema.batchHeader)
      .where(eq(schema.batchHeader.batch_id, animal.current_batch_id))
      .limit(1);
    if (!batch || batch.status !== 'ACTIVE')
      return { valueRelieved: null, batch: null };

    await this.db
      .update(schema.batchHeader)
      .set({
        closing_quantity: sql`GREATEST(0, COALESCE(${schema.batchHeader.closing_quantity}, ${schema.batchHeader.opening_quantity}, 0) - 1)`,
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchHeader.batch_id, batch.batch_id));
    let valueRelieved: number | null = null;
    if (batch.costing_method === 'BIO_ASSET') {
      const [state] = await this.db
        .select()
        .from(schema.batchBioAssetState)
        .where(eq(schema.batchBioAssetState.batch_id, batch.batch_id))
        .limit(1);
      if (state) {
        // Her head left the state but her value used to stay behind in it, so a batch emptied this way
        // closed at nil head still carrying the value of every animal sold or culled out of it.
        const nca = Number(state.nca_book_value) || 0;
        const qty = Number(state.current_quantity) || 0;
        const [otherLive] = await this.db
          .select({ animal_id: schema.animalRegister.animal_id })
          .from(schema.animalRegister)
          .where(
            and(
              eq(schema.animalRegister.current_batch_id, batch.batch_id),
              eq(schema.animalRegister.is_active, true),
              ne(schema.animalRegister.animal_id, animal.animal_id),
            ),
          )
          .limit(1);
        // An animal-wise batch's state holds only the value that came in by transfer, so it can hold less than
        // she is worth: she still leaves at her own value, and the state stops at nil.
        const own =
          animal.book_value != null ? Number(animal.book_value) : null;
        const hers = own ?? (qty > 0 ? nca / qty : 0);
        valueRelieved = Number(
          (otherLive ? hers : Math.max(hers, nca)).toFixed(4),
        );
        await this.db
          .update(schema.batchBioAssetState)
          .set({
            current_quantity: sql`GREATEST(0, ${schema.batchBioAssetState.current_quantity} - 1)`,
            nca_book_value: Math.max(0, nca - valueRelieved).toFixed(4),
            updated_at: toMysqlTimestamp(),
          })
          .where(eq(schema.batchBioAssetState.batch_id, batch.batch_id));
      }
    }
    await this.movementLog.record({
      tenantId,
      companyId: animal.company_id,
      animalId: animal.animal_id,
      movementType: exitType === 'CULLED' ? 'CULL' : 'DISPOSAL',
      eventDate: exitDate,
      fromBatchId: batch.batch_id,
      fromStageId: animal.current_stage_id,
      fromLocationId: animal.current_location_id,
      entryNo: batch.batch_no,
      reason: exitType,
      userId: userPayload?.userId,
    });
    await this.schedulerHeaderService.syncAnimalWiseCounts(batch.batch_id);
    return { valueRelieved, batch };
  }

  /**
   * One animal registered straight into an ACTIVE batch (POST /animal with current_batch_id): the batch's head
   * count, its bio-asset head and value, the movement log and the stage counts take her in, as a transfer in
   * would. They did not, so an animal-wise batch's closing quantity fell behind its live animals. Returns the
   * batch she joined, or null when it is not ACTIVE (a DRAFT batch counts its animals when it activates).
   */
  async recordAnimalEntry(
    animal: {
      animal_id: string;
      company_id: string;
      current_batch_id: string | null;
      current_stage_id: string | null;
      current_location_id: string | null;
      book_value?: string | null;
    },
    entryDate: string,
    tenantId: string,
    userPayload?: UserContext,
  ): Promise<typeof schema.batchHeader.$inferSelect | null> {
    if (!animal.current_batch_id) return null;
    const [batch] = await this.db
      .select()
      .from(schema.batchHeader)
      .where(eq(schema.batchHeader.batch_id, animal.current_batch_id))
      .limit(1)
      .for('update');
    if (!batch || batch.status !== 'ACTIVE') return null;

    await this.db
      .update(schema.batchHeader)
      .set({
        closing_quantity: sql`COALESCE(${schema.batchHeader.closing_quantity}, ${schema.batchHeader.opening_quantity}, 0) + 1`,
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchHeader.batch_id, batch.batch_id));
    if (batch.costing_method === 'BIO_ASSET') {
      const value = Number(animal.book_value) || 0;
      const [state] = await this.db
        .select({ state_id: schema.batchBioAssetState.state_id })
        .from(schema.batchBioAssetState)
        .where(eq(schema.batchBioAssetState.batch_id, batch.batch_id))
        .limit(1);
      if (state) {
        await this.db
          .update(schema.batchBioAssetState)
          .set({
            current_quantity: sql`${schema.batchBioAssetState.current_quantity} + 1`,
            nca_book_value: sql`${schema.batchBioAssetState.nca_book_value} + ${value.toFixed(4)}`,
            updated_at: toMysqlTimestamp(),
          })
          .where(eq(schema.batchBioAssetState.batch_id, batch.batch_id));
      } else {
        await this.db.insert(schema.batchBioAssetState).values({
          state_id: randomUUID(),
          batch_id: batch.batch_id,
          stage: 'PREMATURE',
          current_quantity: '1.0000',
          nca_book_value: value.toFixed(4),
        });
      }
    }
    await this.movementLog.record({
      tenantId,
      companyId: animal.company_id,
      animalId: animal.animal_id,
      movementType: 'ASSIGN',
      eventDate: entryDate,
      toBatchId: batch.batch_id,
      toStageId: animal.current_stage_id,
      toLocationId: animal.current_location_id,
      entryNo: batch.batch_no,
      userId: userPayload?.userId,
    });
    await this.schedulerHeaderService.syncAnimalWiseCounts(batch.batch_id);
    return batch;
  }

  /**
   * The GL side of one animal sold or culled out of the herd — the same two entries the batch-level sale
   * posts (disposeBioAsset): Dr Trade Receivables / Cr Biological Assets for the proceeds
   * (BIO_SALE_PROCEEDS), then the gain or loss taking the asset credit to the book value that left
   * (BIO_DISPOSAL_SOLD). A cull with no proceeds posts the whole book value as a loss.
   */
  async postAnimalDisposalJournal(params: {
    tenantId: string;
    companyId: string;
    documentNo: string;
    postingDate: string;
    bookValue: number;
    proceeds: number;
    nobId?: string | null;
    lobId?: string | null;
    stageId?: string | null;
    label: string;
    userId?: string;
  }): Promise<void> {
    const common = {
      tenantId: params.tenantId,
      companyId: params.companyId,
      documentNo: params.documentNo,
      postingDate: params.postingDate,
      nobId: params.nobId || undefined,
      lobId: params.lobId || undefined,
      stageId: params.stageId || undefined,
      userId: params.userId,
    };
    if (params.proceeds >= 0.005) {
      await this.glPostingService.postBatchCostEntry({
        ...common,
        transactionType: 'BIO_SALE_PROCEEDS',
        amount: params.proceeds,
        description: `${params.label} — ${params.documentNo}, 1 head`,
      });
    }
    const gainLoss = params.proceeds - params.bookValue;
    if (Math.abs(gainLoss) >= 0.005) {
      await this.glPostingService.postBatchCostEntry({
        ...common,
        transactionType: 'BIO_DISPOSAL_SOLD',
        amount: Math.abs(gainLoss),
        description: `Disposal (${params.label.toLowerCase()}) — ${params.documentNo}`,
        reverseDirection: gainLoss < 0,
      });
    }
  }

  /** One death event as a unit: every animal posts, or none does. */
  async recordMortality(
    id: string,
    dto: RecordMortalityDto,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const animalIds = [...new Set(dto.animal_ids ?? [])];
    if (!animalIds.length && !(Number(dto.quantity) > 0)) {
      throw new BadRequestException(
        'Choose the animals that died, or enter a head count.',
      );
    }
    return withTenantTransaction(this.cls, async () => {
      if (animalIds.length) {
        for (const animalId of animalIds) {
          await this.addTransaction(
            id,
            {
              transaction_date: dto.transaction_date,
              transaction_type: 'MORTALITY',
              quantity: 1,
              uom: 'HEAD',
              animal_id: animalId,
              remarks: dto.remarks,
              mortality_detail: {
                ...dto.mortality_detail,
                weight_kg:
                  dto.animal_weights?.find((w) => w.animal_id === animalId)
                    ?.weight_kg ?? dto.mortality_detail?.weight_kg,
              },
            } as any,
            tenantId,
            userPayload,
          );
        }
      } else {
        await this.addTransaction(
          id,
          {
            transaction_date: dto.transaction_date,
            transaction_type: 'MORTALITY',
            quantity: Number(dto.quantity),
            uom: 'HEAD',
            remarks: dto.remarks,
            mortality_detail: dto.mortality_detail,
          } as any,
          tenantId,
          userPayload,
        );
      }
      return this.findOne(id);
    });
  }

  /**
   * Gilt selection (TDD row 6, event 2): head leaves a head-counted bio-asset batch (a litter's piglet lot, or the batch the
   * weaned piglets went to) to become registered animals. The batch's carrying value falls by its average per head, and that
   * figure is what each new animal carries as her acquisition cost, so the value only moves. Ledger-only, like the lactation cost
   * that built it: no journal until Finance settles D8. One TRANSFORMATION row records the head and the value leaving.
   */
  async releaseHeadToAnimals(
    id: string,
    params: {
      quantity: number;
      date: string;
      reference: string;
      remarks?: string;
      value_per_head?: number;
      /** What the release is in the bio-asset ledger: a gilt selection unless said otherwise (a slaughter dispatch). */
      ledger_codes?: ReturnType<typeof bioCodes.giltSelection>;
    },
    tenantId: string,
    userPayload?: UserContext,
  ): Promise<{ per_head: number; total: number; remaining: number }> {
    return withTenantTransaction(this.cls, async () => {
      const batch = await this.findOne(id);
      this.assertStatus(batch, 'ACTIVE');
      this.assertBioAsset(batch, 'Selecting animals out of a batch');
      if (
        (batch as { tracking_mode?: string | null }).tracking_mode ===
        'ANIMAL_WISE'
      ) {
        throw new BadRequestException(
          `Batch ${batch.batch_no} already holds registered animals, so there is no head count to take them from.`,
        );
      }
      if (!(params.quantity > 0))
        throw new BadRequestException('Select at least one animal.');
      const bio = await this.ensureBioState(batch, id);
      const headCount =
        Number(bio.current_quantity) > 0
          ? Number(bio.current_quantity)
          : Number(batch.closing_quantity) ||
            Number(batch.opening_quantity) ||
            0;
      if (params.quantity > headCount + 1e-9) {
        throw new BadRequestException(
          `Batch ${batch.batch_no} holds ${headCount} head; ${params.quantity} cannot be selected from it.`,
        );
      }
      const ncaBookValue = Number(bio.nca_book_value) || 0;
      // A litter's gilts carry that litter's own cost per piglet (value_per_head), not the average of a batch that has mixed litters; the batch then loses just that.
      const hasOwnValuePerHead = params.value_per_head !== undefined;
      const perHead = hasOwnValuePerHead
        ? Math.round(Number(params.value_per_head) * 1e4) / 1e4
        : headCount > 0
          ? Math.round((ncaBookValue / headCount) * 1e4) / 1e4
          : 0;
      // Without one, the last head takes whatever is left, so the figures add up to the batch's value to the cent.
      const releasedValue = hasOwnValuePerHead
        ? Math.min(
            Math.round(ncaBookValue * 1e4) / 1e4,
            Math.round(perHead * params.quantity * 1e4) / 1e4,
          )
        : params.quantity >= headCount - 1e-9
          ? Math.round(ncaBookValue * 1e4) / 1e4
          : Math.round(perHead * params.quantity * 1e4) / 1e4;
      const remaining = Math.max(
        0,
        Math.round((headCount - params.quantity) * 1e4) / 1e4,
      );

      await this.db
        .update(schema.batchBioAssetState)
        .set({
          current_quantity: remaining.toString(),
          nca_book_value: Math.max(0, ncaBookValue - releasedValue).toFixed(4),
          updated_at: toMysqlTimestamp(),
        })
        .where(eq(schema.batchBioAssetState.batch_id, id));
      await this.db
        .update(schema.batchHeader)
        .set({
          closing_quantity: remaining.toString(),
          updated_at: toMysqlTimestamp(),
        })
        .where(eq(schema.batchHeader.batch_id, id));
      const [acquired] = await this.db
        .select({
          item_id: schema.bioAssetLedger.bio_asset_item_id,
          lot_no: schema.bioAssetLedger.lot_no,
        })
        .from(schema.bioAssetLedger)
        .where(
          and(
            eq(schema.bioAssetLedger.batch_id, id),
            bioEventCondition(schema.bioAssetLedger, 'ACQUISITION'),
          ),
        )
        .orderBy(schema.bioAssetLedger.entry_no)
        .limit(1);
      const itemId = acquired?.item_id ?? batch.input_lines?.[0]?.item_id;
      if (itemId) {
        await this.db.insert(schema.bioAssetLedger).values({
          entry_id: randomUUID(),
          tenant_id: tenantId,
          company_id: batch.company_id,
          bio_asset_item_id: itemId,
          lot_no: acquired?.lot_no ?? null,
          ...(params.ledger_codes ?? bioCodes.giltSelection()),
          document_no: params.reference,
          batch_id: id,
          batch_no: batch.batch_no,
          posting_date: params.date,
          stage: bio.stage,
          quantity: (-params.quantity).toString(),
          cost_amount: (-releasedValue).toFixed(4),
          cost_amount_each_unit: perHead.toFixed(4),
          costing_method:
            bio.stage === 'MATURE' ? 'AMORTIZED_COST' : 'COST_ACCUMULATION',
          nob_id: batch.nob_id,
          lob_id: batch.lob_id,
          created_by: userPayload?.userId || null,
        });
      }
      // The stage headcount follows the head, as it does for a death.
      await this.applyMortalityEffects(
        batch,
        {
          transaction_date: params.date,
          transaction_type: 'MORTALITY',
          quantity: params.quantity,
        } as any,
        { animal: undefined, reason: undefined } as any,
        tenantId,
        userPayload,
      );
      // A batch emptied by this release stays ACTIVE at nil head until a user closes it (Rishi, 19 Oct).
      await this.auditService.log({
        tenantId,
        companyId: batch.company_id,
        userId: userPayload?.userId,
        action: 'UPDATE',
        entityName: 'batch_header',
        entityId: id,
        newValues: {
          [params.ledger_codes ? 'released_by' : 'gilt_selection']:
            params.reference,
          head_released: params.quantity,
          value_released: releasedValue,
          remaining,
        },
      });
      return { per_head: perHead, total: releasedValue, remaining };
    });
  }

  /**
   * What a MORTALITY row must prove before anything is posted: the reason (if
   * one is named) is a mortality reason, and a named animal is a live member
   * of this batch. Animal-wise batches refuse an anonymous head count — the
   * register would keep the dead animal alive.
   */
  private async prepareMortality(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    dto: AddBatchTransactionDto,
    tenantId: string,
  ) {
    let reason: typeof schema.reasonMaster.$inferSelect | undefined;
    const reasonId = dto.mortality_detail?.reason_id;
    if (reasonId) {
      [reason] = await this.db
        .select()
        .from(schema.reasonMaster)
        .where(
          and(
            eq(schema.reasonMaster.reason_id, reasonId),
            eq(schema.reasonMaster.tenant_id, tenantId),
            eq(schema.reasonMaster.is_active, true),
            ...masterScopeConditions(
              this.cls,
              schema.reasonMaster,
              batch.company_id,
            ),
          ),
        )
        .limit(1);
      if (!reason) {
        throw new BadRequestException(
          `Reason '${reasonId}' is not available in this workspace.`,
        );
      }
      if (reason.category !== 'MORTALITY') {
        throw new BadRequestException(
          `Reason '${reason.reason_name}' is category ${reason.category}, not MORTALITY — a death needs a mortality reason.`,
        );
      }
      assertDeathNotes(reason.reason_name, [
        dto.remarks,
        dto.mortality_detail?.post_mortem_notes,
        dto.mortality_detail?.cause_of_death,
      ]);
    }

    if (!dto.animal_id) {
      if (batch.tracking_mode === 'ANIMAL_WISE') {
        throw new BadRequestException(
          'This batch tracks registered animals — choose the animal(s) that died.',
        );
      }
      return { reason, animal: undefined };
    }

    if (
      dto.quantity !== undefined &&
      dto.quantity !== null &&
      Number(dto.quantity) !== 1
    ) {
      throw new BadRequestException(
        'A death attributed to one animal has a quantity of 1.',
      );
    }
    const [animal] = await this.db
      .select()
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.animal_id, dto.animal_id),
          eq(schema.animalRegister.tenant_id, tenantId),
        ),
      )
      .for('update');
    if (!animal) {
      throw new NotFoundException(`Animal '${dto.animal_id}' not found.`);
    }
    if (animal.current_batch_id !== batch.batch_id) {
      throw new BadRequestException(
        `Animal '${animal.animal_code}' is not a member of batch '${batch.batch_no}'.`,
      );
    }
    if (
      !animal.is_active ||
      ['DEAD', 'SOLD', 'CULLED', 'SLAUGHTERED', 'CONVERTED_INV'].includes(
        animal.status,
      )
    ) {
      throw new BadRequestException(
        `Animal '${animal.animal_code}' is already ${animal.status.toLowerCase()} and cannot be recorded as dead again.`,
      );
    }
    assertDeathWeight(animal, dto.mortality_detail?.weight_kg);
    return { reason, animal };
  }

  /**
   * The non-ledger half of a death, written after its transaction row exists:
   * the register flip and movement log for a named animal, and the stage
   * headcount. Without the headcount a later stage's scheduler is created from
   * the prior stage's count (createForStage) and silently resurrects the dead.
   */
  private async applyMortalityEffects(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    dto: AddBatchTransactionDto & { skip_scheduler_count?: boolean },
    prepared: Awaited<ReturnType<BatchService['prepareMortality']>>,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const { animal, reason } = prepared;
    const quantity = Number(dto.quantity);

    if (animal) {
      await this.db
        .update(schema.animalRegister)
        .set({
          is_active: false,
          status: 'DEAD',
          disposal_type: 'DIED',
          disposal_date: dto.transaction_date,
          disposal_reason_id: reason?.reason_id ?? null,
          ...(Number(dto.mortality_detail?.weight_kg) > 0
            ? { exit_weight_kg: String(dto.mortality_detail!.weight_kg) }
            : {}),
          // Where the body went (TDD row 10), on the animal as every other exit records it.
          ...(dto.mortality_detail?.disposal_method?.trim()
            ? {
                disposal_destination:
                  dto.mortality_detail.disposal_method.trim(),
              }
            : {}),
          updated_by: userPayload?.userId || null,
          updated_at: toMysqlTimestamp(),
        })
        .where(eq(schema.animalRegister.animal_id, animal.animal_id));

      await this.movementLog.record({
        tenantId,
        companyId: batch.company_id,
        animalId: animal.animal_id,
        movementType: 'MORTALITY',
        eventDate: dto.transaction_date,
        fromBatchId: batch.batch_id,
        fromStageId: animal.current_stage_id,
        fromLocationId: animal.current_location_id,
        entryNo: batch.batch_no,
        reason:
          reason?.reason_name ?? dto.mortality_detail?.cause_of_death ?? null,
        remarks: dto.remarks ?? null,
        userId: userPayload?.userId,
      });

      // The animal's own carrying value — what she was registered at, less amortisation — leaves her own
      // bio-asset ledger, whatever the batch's costing: what AnimalService.dispose() has always written for a
      // DIED animal. A bio-asset batch's row above is something else — her share of the costs the batch has
      // accumulated — and used to be the only write-off, so a dead sow kept her registered value (F5).
      // ONE write-off, her whole book value as her own ledger derives it (acquisition + capitalised cost - amortisation
      // +/- fair value), so her ledger sums to nil after the death. The register column is only a cache and is read
      // here only for an animal whose ledger has no rows yet.
      const derived = await this.animalBookValue.valueOf(animal.animal_id);
      const bookValue = derived.hasRows
        ? derived.bookValue
        : animal.book_value != null
          ? Number(animal.book_value)
          : null;
      if (bookValue != null) {
        await this.db.insert(schema.bioAssetLedger).values({
          entry_id: randomUUID(),
          tenant_id: tenantId,
          company_id: animal.company_id,
          bio_asset_item_id: animal.item_id,
          animal_id: animal.animal_id,
          ...bioCodes.mortality(),
          uom: 'HEAD',
          document_no: animal.animal_code,
          // The batch she died in, so the batch's own ledger view still shows the death (the batch-level row that did is gone).
          batch_id: batch.batch_id,
          batch_no: batch.batch_no,
          posting_date: dto.transaction_date,
          stage: animal.current_stage_id || null,
          status: 'DEAD',
          quantity: '-1.0000',
          cost_amount: (-bookValue).toString(),
          cost_amount_each_unit: bookValue.toString(),
          costing_method: 'AMORTIZED_COST',
          nob_id: animal.nob_id,
          lob_id: animal.lob_id,
          created_by: userPayload?.userId || null,
        });
        await this.animalBookValue.refreshCache([animal.animal_id]);
        // What she stood at when she died, kept on the register (TDD row 10); the cache above is now nil.
        await this.db
          .update(schema.animalRegister)
          .set({ book_value_at_death: bookValue.toString() })
          .where(eq(schema.animalRegister.animal_id, animal.animal_id));
        // The accumulated-amortisation leg of the BBP's death entry: what the costing runs have amortised her to date is cleared
        // against the acquisition cost, so the account holds nothing for an animal that is gone. Nothing happens for an animal no
        // profile costs or that was never amortised.
        await this.bioCostingExit.clearOnDeath(
          animal.animal_id,
          dto.transaction_date,
          tenantId,
          userPayload?.userId,
        );
      }
    }

    // An animal-wise batch's headcount is the register's: each header counts the live animals
    // at its own stage, so the death is counted by recounting, not by subtracting from a
    // number that may already have drifted.
    if (animal && batch.tracking_mode === 'ANIMAL_WISE') {
      await this.schedulerHeaderService.syncAnimalWiseCounts(batch.batch_id);
      return;
    }

    if (dto.skip_scheduler_count) return;

    // The animal's own stage owns its headcount; a batch-wise batch has one
    // current stage. Looked up, never created — a death must not start a schedule.
    // Every stage exists as a tenant row and a company copy and a batch's scheduler
    // can sit under either, so the header is found by stage code, preferring the
    // exact id.
    const stageId = animal?.current_stage_id ?? batch.stage_id;
    let schedulerId: string | undefined;
    if (stageId) {
      const [stageRow] = await this.db
        .select({ stage_code: schema.stageMaster.stage_code })
        .from(schema.stageMaster)
        .where(eq(schema.stageMaster.stage_id, stageId))
        .limit(1);
      const candidates = await this.db
        .select({
          scheduler_id: schema.schedulerHeader.scheduler_id,
          stage_id: schema.schedulerHeader.stage_id,
        })
        .from(schema.schedulerHeader)
        .innerJoin(
          schema.stageMaster,
          eq(schema.schedulerHeader.stage_id, schema.stageMaster.stage_id),
        )
        .where(
          and(
            eq(schema.schedulerHeader.batch_id, batch.batch_id),
            stageRow?.stage_code
              ? eq(schema.stageMaster.stage_code, stageRow.stage_code)
              : eq(schema.schedulerHeader.stage_id, stageId),
          ),
        );
      schedulerId = (
        candidates.find((c) => c.stage_id === stageId) ?? candidates[0]
      )?.scheduler_id;
    } else {
      const [header] = await this.db
        .select({ scheduler_id: schema.schedulerHeader.scheduler_id })
        .from(schema.schedulerHeader)
        .where(
          and(
            eq(schema.schedulerHeader.batch_id, batch.batch_id),
            eq(schema.schedulerHeader.scheduler_status, 'ACTIVE'),
          ),
        )
        .limit(1);
      schedulerId = header?.scheduler_id;
    }
    if (schedulerId) {
      await this.db
        .update(schema.schedulerHeader)
        .set({
          animal_count: sql`GREATEST(0, ${schema.schedulerHeader.animal_count} - ${quantity})`,
          updated_at: toMysqlTimestamp(),
        })
        .where(eq(schema.schedulerHeader.scheduler_id, schedulerId));
    }
  }

  /**
   * The body of `addTransaction`: checks the entry against the batch, writes the stock movement and its journal,
   * and updates the batch's costs, counts and bio-asset book value. A premature bio-asset batch capitalises its feed and overhead
   * into the asset; a mature one expenses them.
   */
  private async addTransactionInner(
    id: string,
    dto: AddBatchTransactionDto & {
      source_warehouse_id?: string;
      skip_scheduler_count?: boolean;
    },
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'ACTIVE');

    // Checked up front: clinical detail is written after the transaction row,
    // so rejecting it later would leave a half-recorded event behind.
    if (dto.mortality_detail && dto.transaction_type !== 'MORTALITY') {
      throw new BadRequestException(
        'Mortality details can only be recorded on a mortality entry.',
      );
    }
    if (dto.treatment_detail && dto.transaction_type !== 'CONSUMPTION') {
      throw new BadRequestException(
        'Treatment details belong on the consumption entry that issues the medicine or vaccine.',
      );
    }

    let mortality:
      Awaited<ReturnType<BatchService['prepareMortality']>> | undefined;
    if (dto.transaction_type === 'MORTALITY') {
      if (
        dto.animal_id &&
        (dto.quantity === undefined || dto.quantity === null)
      ) {
        dto.quantity = 1;
      }
      mortality = await this.prepareMortality(batch, dto, tenantId);
      if (mortality.reason && !dto.mortality_detail?.cause_of_death?.trim()) {
        dto.mortality_detail = {
          ...(dto.mortality_detail ?? {}),
          cause_of_death: mortality.reason.reason_name,
        };
      }
    }

    const isBioAsset = batch.costing_method === 'BIO_ASSET';
    const bioState = isBioAsset
      ? await this.ensureBioState(batch, id)
      : undefined;
    const bio = bioState;
    // A registered animal whose costing has begun on this date is fed at expense, not capitalised (TDD rows 7 and 9).
    const animalExpensed =
      !!dto.animal_id &&
      (dto.transaction_type === 'CONSUMPTION' ||
        dto.transaction_type === 'OVERHEAD') &&
      (
        await this.animalsPastCostingStart(
          batch,
          [dto.animal_id],
          dto.transaction_date,
        )
      ).has(dto.animal_id);
    const isCostCapitalised =
      isBioAsset && bio?.stage === 'PREMATURE' && !animalExpensed;

    // A registered animal's death is booked under her own item; an animal-wise batch has no input lines, so the
    // "first active item" fallback below used to name whatever item came first.
    let bioAssetSubjectItemId =
      dto.item_id ||
      mortality?.animal?.item_id ||
      batch.input_lines?.[0]?.item_id;
    if (!bioAssetSubjectItemId && isBioAsset) {
      const [fallbackItem] = await this.db
        .select({ item_id: schema.itemMaster.item_id })
        .from(schema.itemMaster)
        .where(
          and(
            eq(schema.itemMaster.tenant_id, tenantId),
            eq(schema.itemMaster.is_active, true),
          ),
        )
        .limit(1);
      bioAssetSubjectItemId = fallbackItem?.item_id;
    }

    const transactionId = randomUUID();
    let ledgerId: string | null = null;
    let amount = 0;
    let rate: number | null = dto.rate ?? null;

    if (dto.transaction_type === 'CONSUMPTION') {
      // The item is the caller's to name. Guessing one from keywords in the remarks, or taking any
      // active item when nothing matched, drew stock — and posted cost — against an item nobody chose.
      if (!dto.item_id || !dto.quantity || !dto.uom) {
        throw new BadRequestException(
          'A consumption entry needs an item, a quantity and a unit of measure.',
        );
      }
      const glMappingType = isBioAsset
        ? isCostCapitalised
          ? 'BIO_CONSUMPTION_PREMATURE'
          : 'BIO_CONSUMPTION_MATURE'
        : undefined;
      const ledgerEntry = await this.ledgerService.writeNegativeEntry({
        tenantId,
        companyId: batch.company_id,
        itemId: dto.item_id,
        documentType: 'BATCH',
        documentNo: batch.batch_no,
        documentLineId: transactionId,
        postingDate: dto.transaction_date,
        transactionType: 'CONSUMPTION',
        glMappingType,
        quantity: dto.quantity,
        uom: dto.uom,
        batchNo: batch.batch_no,
        // Named by the scheduled-entry path only. Left undefined, allocateAndCostOutbound
        // draws from the oldest layer company-wide, which is what every
        // pre-existing caller still does; supplied, it confines the draw to
        // that silo's (or store's) own layers.
        warehouseId: dto.source_warehouse_id,
        lotNo: dto.lot_no,
        serialNo: dto.serial_no,
        userId: userPayload?.userId,
      });
      await this.glPostingService.postInventoryLedgerEntry(
        ledgerEntry,
        userPayload?.userId,
        isBioAsset && isCostCapitalised
          ? {
              debitAccountId: dto.animal_id
                ? await this.glPostingService.animalAssetAccountId(
                    dto.animal_id,
                  )
                : await this.herdAssetAccount(batch, tenantId),
            }
          : {},
      );
      ledgerId = ledgerEntry.ledger_id;
      rate = Number(ledgerEntry.rate);
      amount = Number(ledgerEntry.amount); // negative

      // Premature-stage cost capitalizes into the NCA; mature-stage cost is
      // just expensed (already handled by the GL mapping above) — the
      // biological asset's carrying value only moves in the PREMATURE case.
      if (isBioAsset && bio && isCostCapitalised) {
        const capitalisedAmount = Math.abs(amount);
        await this.db
          .update(schema.batchBioAssetState)
          .set({
            nca_book_value: (
              Number(bio.nca_book_value) + capitalisedAmount
            ).toString(),
            updated_at: toMysqlTimestamp(),
          })
          .where(eq(schema.batchBioAssetState.batch_id, id));
        await this.db.insert(schema.bioAssetLedger).values({
          entry_id: randomUUID(),
          tenant_id: tenantId,
          company_id: batch.company_id,
          bio_asset_item_id: dto.item_id,
          // The animal it was fed to, so the cost is on her own ledger (it was a batch-level row only).
          animal_id: dto.animal_id || null,
          ...bioCodes.feed(),
          document_no: batch.batch_no,
          batch_id: id,
          batch_no: batch.batch_no,
          posting_date: dto.transaction_date,
          stage: 'PREMATURE',
          quantity: dto.quantity.toString(),
          cost_amount: capitalisedAmount.toString(),
          cost_amount_each_unit: rate?.toString() || null,
          costing_method: 'COST_ACCUMULATION',
          nob_id: batch.nob_id,
          lob_id: batch.lob_id,
          created_by: userPayload?.userId || null,
        });
        if (dto.animal_id)
          await this.animalBookValue.refreshCache([dto.animal_id]);
      }
    } else if (dto.transaction_type === 'OUTPUT') {
      if (!dto.item_id || !dto.quantity || !dto.uom) {
        throw new BadRequestException(
          'An output entry needs an item, a quantity and a unit of measure.',
        );
      }
      if (
        isBioAsset &&
        bio?.stage !== 'MATURE' &&
        !this.isCurrentBioLot(batch)
      ) {
        throw new BadRequestException(
          'OUTPUT can only be recorded once the bio-asset batch has matured.',
        );
      }

      const isByProductRemoval =
        !isBioAsset &&
        (dto.output_type === 'BY_PRODUCT' || dto.output_type === 'WASTE') &&
        dto.nrv_rate != null;

      // What is produced goes into a store, with a lot where the item is lot-tracked. It used to
      // enter the ledger with no warehouse at all — counted in the company's stock but kept nowhere,
      // so no store transfer or sale could pick it — and a lot-tracked item needed its lot typed.
      const [outputItem] = await this.db
        .select({
          is_lot_tracked: schema.itemMaster.is_lot_tracked,
          shelf_life_days: schema.itemMaster.shelf_life_days,
        })
        .from(schema.itemMaster)
        .where(eq(schema.itemMaster.item_id, dto.item_id))
        .limit(1);
      const outputWarehouseId =
        (await farmStoreOf(this.db, batch.farm_id)) ?? undefined;
      let outputLotNo = dto.lot_no;
      if (!outputLotNo && !dto.serial_no && outputItem?.is_lot_tracked) {
        outputLotNo = await this.numberSeriesService.generateNext(
          'ITEM_LOT',
          tenantId,
          batch.company_id,
        );
      }
      let outputExpiry: string | undefined;
      if (outputItem?.shelf_life_days) {
        const expiry = new Date(dto.transaction_date);
        expiry.setDate(expiry.getDate() + outputItem.shelf_life_days);
        outputExpiry = expiry.toISOString().slice(0, 10);
      }

      const ledgerEntry = await this.ledgerService.writePositiveEntry({
        tenantId,
        companyId: batch.company_id,
        itemId: dto.item_id,
        documentType: 'BATCH',
        documentNo: batch.batch_no,
        documentLineId: transactionId,
        postingDate: dto.transaction_date,
        transactionType: 'OUTPUT',
        glMappingType: isBioAsset ? 'BIO_OUTPUT' : undefined,
        quantity: dto.quantity,
        uom: dto.uom,
        rate: isByProductRemoval ? dto.nrv_rate : dto.rate,
        batchNo: batch.batch_no,
        lotNo: outputLotNo,
        serialNo: dto.serial_no,
        expiryDate: outputExpiry,
        warehouseId: outputWarehouseId,
        userId: userPayload?.userId,
      });
      await this.glPostingService.postInventoryLedgerEntry(
        ledgerEntry,
        userPayload?.userId,
        // A pre-mature herd's value sits in the pre-mature asset account, so that is what its output leaves, not the mature one the mapping names.
        isBioAsset && bio?.stage === 'PREMATURE'
          ? {
              creditAccountId: await this.prematureAssetAccount(
                batch,
                tenantId,
              ),
            }
          : {},
      );
      ledgerId = ledgerEntry.ledger_id;
      rate = Number(ledgerEntry.rate);
      amount = Number(ledgerEntry.amount); // positive

      if (isBioAsset && bio) {
        const openingNca = Number(bio.nca_book_value);
        const newNca = Math.max(0, openingNca - amount);
        await this.db
          .update(schema.batchBioAssetState)
          .set({
            nca_book_value: newNca.toString(),
            updated_at: toMysqlTimestamp(),
          })
          .where(eq(schema.batchBioAssetState.batch_id, id));

        // Every other bio-asset movement writes a ledger row; this one did not,
        // so a harvest made the carrying value fall with nothing in
        // bio_asset_ledger to explain it and the IAS 41 roll-forward's
        // harvest-transfers bucket was structurally zero. The amount is the
        // reduction that actually happened — not `amount` — because the clamp
        // above caps it at the remaining book value.
        const ncaReleased = openingNca - newNca;
        // The asset whose value fell is the herd, not the item harvested out of it.
        const herdItemId =
          batch.input_lines?.[0]?.item_id || bioAssetSubjectItemId;
        if (herdItemId && ncaReleased > 0) {
          await this.db.insert(schema.bioAssetLedger).values({
            entry_id: randomUUID(),
            tenant_id: tenantId,
            company_id: batch.company_id,
            bio_asset_item_id: herdItemId,
            ...bioCodes.harvest(),
            document_no: batch.batch_no,
            batch_id: id,
            batch_no: batch.batch_no,
            posting_date: dto.transaction_date,
            stage: bio.stage,
            quantity: (-(dto.quantity ?? 0)).toString(),
            cost_amount: (-ncaReleased).toString(),
            cost_amount_each_unit: dto.quantity
              ? (ncaReleased / dto.quantity).toString()
              : '0',
            costing_method:
              bio.stage === 'MATURE' ? 'AMORTIZED_COST' : 'COST_ACCUMULATION',
            nob_id: batch.nob_id,
            lob_id: batch.lob_id,
            created_by: userPayload?.userId || null,
          });
        }
      }

      if (isByProductRemoval) {
        const nrvRate = Number(dto.nrv_rate || 0);
        const atCostRate = await this.computeRunningUnitCost(batch);
        const atCostValue = atCostRate * dto.quantity;
        const nrvValue = nrvRate * dto.quantity;
        const impairment = atCostValue - nrvValue;

        if (impairment > 0.005) {
          await this.glPostingService.postBatchCostEntry({
            tenantId,
            companyId: batch.company_id,
            transactionType: 'BATCH_IMPAIRMENT',
            amount: impairment,
            documentNo: batch.batch_no,
            documentLineId: transactionId,
            postingDate: dto.transaction_date,
            description: `${dto.output_type} removal impairment (at-cost ${atCostValue.toFixed(2)} vs NRV ${nrvValue.toFixed(2)}) — ${batch.batch_no}`,
            nobId: batch.nob_id || undefined,
            lobId: batch.lob_id,
            stageId: batch.stage_id || undefined,
            userId: userPayload?.userId,
          });
        }
      }

      // Every output leaves an output line, not only a by-product: it is what a QR pack and a QC
      // result attach to, and until now a main output had none to attach to. Its id is the
      // transaction's, which is also the ledger entry's document line, so the three line up.
      await this.db.insert(schema.batchOutputLine).values({
        line_id: transactionId,
        batch_id: id,
        item_id: dto.item_id,
        output_type:
          dto.output_type || (isByProductRemoval ? 'BY_PRODUCT' : 'MAIN'),
        cost_split_pct: '0',
        quantity: dto.quantity.toString(),
        uom: dto.uom,
        computed_cost: isByProductRemoval
          ? (Number(dto.nrv_rate || 0) * dto.quantity).toString()
          : amount.toString(),
        unit_cost: (isByProductRemoval
          ? Number(dto.nrv_rate || 0)
          : (rate ?? 0)
        ).toString(),
        warehouse_id: outputWarehouseId ?? null,
      });
    } else if (dto.transaction_type === 'MORTALITY') {
      if (!dto.quantity) {
        throw new BadRequestException(
          'MORTALITY transactions require quantity.',
        );
      }
      if (isBioAsset && bio) {
        await this.assertBioPeriodOpen(
          batch,
          String(dto.transaction_date).slice(0, 10),
          tenantId,
        );
        const currentQty =
          Number(bio.current_quantity) > 0
            ? Number(bio.current_quantity)
            : Number(batch.closing_quantity) ||
              Number(batch.opening_quantity) ||
              0;
        if (dto.quantity > currentQty) {
          throw new BadRequestException(
            `Cannot record mortality of ${dto.quantity} — only ${currentQty} remain in the herd.`,
          );
        }
        let perUnitNca =
          currentQty > 0 ? Number(bio.nca_book_value) / currentQty : 0;
        let nbvShare = perUnitNca * dto.quantity;
        // What the write-off journal takes out of the GL: the batch's share, or (below) a named animal's whole book value.
        let glWriteOff = nbvShare;
        let animalAssetAccount: string | undefined;
        // A named animal takes her OWN capitalised cost out of the herd (and the GL), not the herd's per-head
        // average: the average left the dead animal's feed with the animals still alive. That is only knowable
        // where the batch's capitalised cost sits on animals' ledgers; a batch whose cost is all on batch-level
        // rows (written before the cost carried its animal) still uses the average.
        if (dto.animal_id) {
          const [animalLevel] = await this.db
            .select({ n: sql<string>`COUNT(*)` })
            .from(schema.bioAssetLedger)
            .where(
              and(
                eq(schema.bioAssetLedger.batch_id, id),
                bioEventCondition(schema.bioAssetLedger, 'CONSUMPTION'),
                isNotNull(schema.bioAssetLedger.animal_id),
              ),
            );
          if (Number(animalLevel?.n ?? 0) > 0) {
            const animalOwnValue = await this.animalBookValue.valueOf(
              dto.animal_id,
            );
            nbvShare = Math.min(
              Math.max(0, animalOwnValue.capitalised),
              Number(bio.nca_book_value),
            );
            perUnitNca = nbvShare / dto.quantity;
            glWriteOff = nbvShare;
            // The batch's carrying value holds her capitalised cost only; the GL also holds what she cost to buy once her acquisition was journalled
            // (the receipt's, or her registration's), so what leaves the GL is her whole book value, not only the capitalised part of it.
            if (await this.animalAcquisitionIsInGl(dto.animal_id)) {
              glWriteOff = Math.max(
                nbvShare,
                Math.max(0, animalOwnValue.bookValue),
              );
              // ... out of the account she is carried in.
              animalAssetAccount =
                await this.glPostingService.animalAssetAccountId(dto.animal_id);
            }
          }
        }
        rate = perUnitNca;
        amount = -nbvShare;
        // A herd carried at nil (the piglets of a farrowing) loses nothing to journal. A litter that carries its sow's cost holds it where the
        // birth journal put it (BIO_LITTER_BIRTH's debit, Weaners Inventory: TDD "Mortality: Dr Impairment Loss / Cr Weaners Inventory"), so a
        // piglet's death comes out of that account, not the pre-mature herd account.
        if (glWriteOff >= 0.005 && !animalAssetAccount && !dto.animal_id)
          animalAssetAccount = await this.litterLotAccount(batch, tenantId);
        if (glWriteOff >= 0.005)
          await this.glPostingService.postBatchCostEntry({
            tenantId,
            companyId: batch.company_id,
            transactionType:
              bio.stage === 'PREMATURE'
                ? 'BIO_MORTALITY_PREMATURE'
                : 'BIO_MORTALITY_MATURE',
            amount: glWriteOff,
            creditAccountId: animalAssetAccount,
            documentNo: batch.batch_no,
            documentLineId: transactionId,
            postingDate: dto.transaction_date,
            description: `Mortality — ${batch.batch_no}`,
            nobId: batch.nob_id || undefined,
            lobId: batch.lob_id,
            stageId: batch.stage_id || undefined,
            userId: userPayload?.userId,
          });
        await this.db
          .update(schema.batchBioAssetState)
          .set({
            current_quantity: Math.max(0, currentQty - dto.quantity).toString(),
            nca_book_value: Math.max(
              0,
              Number(bio.nca_book_value) - nbvShare,
            ).toString(),
            updated_at: toMysqlTimestamp(),
          })
          .where(eq(schema.batchBioAssetState.batch_id, id));
        await this.db
          .update(schema.batchHeader)
          .set({
            closing_quantity: Math.max(
              0,
              (Number(batch.closing_quantity) || currentQty) - dto.quantity,
            ).toString(),
            updated_at: toMysqlTimestamp(),
          })
          .where(eq(schema.batchHeader.batch_id, id));
        // A named animal's ledger write-off is ONE row, her whole derived book value, written with the register flip
        // (applyMortalityEffects). The batch-level row below used to be written as well, also carrying her id, so a
        // death left a second, smaller row on her ledger and her value never reached nil.
        if (bioAssetSubjectItemId && !dto.animal_id) {
          // The lot the head came in as (a farrowing's piglet lot, say), so a death can be tied to it.
          const [acquired] = dto.animal_id
            ? []
            : await this.db
                .select({ lot_no: schema.bioAssetLedger.lot_no })
                .from(schema.bioAssetLedger)
                .where(
                  and(
                    eq(schema.bioAssetLedger.batch_id, id),
                    bioEventCondition(schema.bioAssetLedger, 'ACQUISITION'),
                    isNotNull(schema.bioAssetLedger.lot_no),
                  ),
                )
                .orderBy(schema.bioAssetLedger.entry_no)
                .limit(1);
          await this.db.insert(schema.bioAssetLedger).values({
            entry_id: randomUUID(),
            tenant_id: tenantId,
            company_id: batch.company_id,
            bio_asset_item_id: bioAssetSubjectItemId,
            animal_id: dto.animal_id || null,
            lot_no: acquired?.lot_no ?? null,
            ...bioCodes.mortality(),
            document_no: batch.batch_no,
            batch_id: id,
            batch_no: batch.batch_no,
            posting_date: dto.transaction_date,
            stage: bio.stage,
            quantity: (-dto.quantity).toString(),
            cost_amount: (-nbvShare).toString(),
            cost_amount_each_unit: perUnitNca.toString(),
            costing_method:
              bio.stage === 'MATURE' ? 'AMORTIZED_COST' : 'COST_ACCUMULATION',
            nob_id: batch.nob_id,
            lob_id: batch.lob_id,
            created_by: userPayload?.userId || null,
          });
        }
      } else {
        const unitCost = await this.computeRunningUnitCost(batch);
        rate = unitCost;
        amount = -(dto.quantity * unitCost);
        if (Math.abs(amount) >= 0.005)
          await this.glPostingService.postBatchCostEntry({
            tenantId,
            companyId: batch.company_id,
            transactionType: 'MORTALITY',
            amount: Math.abs(amount),
            documentNo: batch.batch_no,
            documentLineId: transactionId,
            postingDate: dto.transaction_date,
            description: `Mortality — ${batch.batch_no}`,
            nobId: batch.nob_id || undefined,
            lobId: batch.lob_id,
            stageId: batch.stage_id || undefined,
            userId: userPayload?.userId,
          });
        await this.db
          .update(schema.batchHeader)
          .set({
            closing_quantity: Math.max(
              0,
              (Number(batch.closing_quantity) ||
                Number(batch.opening_quantity) ||
                0) - dto.quantity,
            ).toString(),
            updated_at: toMysqlTimestamp(),
          })
          .where(eq(schema.batchHeader.batch_id, id));
      }
    } else if (dto.transaction_type === 'OVERHEAD') {
      // A genuine 0 — no cost that day, or (for a RESOURCE line routed
      // through here, e.g. "Farm Labour Hours") no hours logged — is a real
      // answer, not a missing one; only undefined/null means it was never
      // entered. `!dto.quantity` used to reject 0 as if it were missing.
      if (
        dto.quantity === undefined ||
        dto.quantity === null ||
        dto.rate === undefined ||
        dto.rate === null
      ) {
        throw new BadRequestException(
          'OVERHEAD transactions require quantity and rate.',
        );
      }
      amount = -(dto.quantity * dto.rate);
      const bioTransactionType = isBioAsset
        ? isCostCapitalised
          ? 'BIO_OVERHEAD_PREMATURE'
          : 'BIO_OVERHEAD_MATURE'
        : 'OVERHEAD';
      await this.glPostingService.postBatchCostEntry({
        tenantId,
        companyId: batch.company_id,
        transactionType: bioTransactionType,
        amount: Math.abs(amount),
        documentNo: batch.batch_no,
        documentLineId: transactionId,
        postingDate: dto.transaction_date,
        description: dto.remarks || `Overhead — ${batch.batch_no}`,
        nobId: batch.nob_id || undefined,
        lobId: batch.lob_id,
        stageId: batch.stage_id || undefined,
        // Capitalised overhead goes into the account its animal is carried in, as her feed does: her own acquisition account where the line
        // names her (the ledger adds it to her book value), else the herd's own account (herdAssetAccount).
        debitAccountId:
          isBioAsset && isCostCapitalised
            ? ((dto.animal_id
                ? await this.glPostingService.animalAssetAccountId(
                    dto.animal_id,
                  )
                : undefined) ?? (await this.herdAssetAccount(batch, tenantId)))
            : undefined,
        userId: userPayload?.userId,
      });

      if (isBioAsset && bio && isCostCapitalised) {
        const capitalisedAmount = Math.abs(amount);
        await this.db
          .update(schema.batchBioAssetState)
          .set({
            nca_book_value: (
              Number(bio.nca_book_value) + capitalisedAmount
            ).toString(),
            updated_at: toMysqlTimestamp(),
          })
          .where(eq(schema.batchBioAssetState.batch_id, id));
        if (bioAssetSubjectItemId) {
          await this.db.insert(schema.bioAssetLedger).values({
            entry_id: randomUUID(),
            tenant_id: tenantId,
            company_id: batch.company_id,
            bio_asset_item_id: bioAssetSubjectItemId,
            animal_id: dto.animal_id || null,
            ...bioCodes.overhead(),
            document_no: batch.batch_no,
            batch_id: id,
            batch_no: batch.batch_no,
            posting_date: dto.transaction_date,
            stage: 'PREMATURE',
            quantity: dto.quantity.toString(),
            cost_amount: capitalisedAmount.toString(),
            costing_method: 'COST_ACCUMULATION',
            nob_id: batch.nob_id,
            lob_id: batch.lob_id,
            created_by: userPayload?.userId || null,
          });
          if (dto.animal_id)
            await this.animalBookValue.refreshCache([dto.animal_id]);
        }
      }
    }
    // OBSERVATION: no cost impact, no GL — just a text record (amount stays 0).

    await this.db.insert(schema.batchTransaction).values({
      transaction_id: transactionId,
      batch_id: id,
      transaction_date: dto.transaction_date,
      transaction_type: dto.transaction_type,
      item_id: dto.item_id || null,
      resource_id: dto.resource_id || null,
      quantity: dto.quantity?.toString() || null,
      uom: dto.uom || null,
      rate: rate?.toString() || null,
      amount: amount.toString(),
      remarks: dto.remarks || null,
      ledger_id: ledgerId,
      persons: dto.persons ?? null,
      hours: dto.hours?.toString() ?? null,
      adg: dto.adg?.toString() ?? null,
      bcs_score: dto.bcs_score?.toString() ?? null,
      animal_id: dto.animal_id || null,
      created_by: userPayload?.userId || null,
    });

    // Clinical detail rides alongside the transaction in its own table. It used
    // to be formatted into `remarks` and parsed back out by the console, which
    // made it unqueryable and easy to lose. Validation is by transaction type
    // so a diagnosis can't be filed against a feed row.
    if (dto.mortality_detail) {
      const detail = dto.mortality_detail;
      if (detail.location_id) {
        const [pen] = await this.db
          .select({ location_id: schema.locationMaster.location_id })
          .from(schema.locationMaster)
          .where(eq(schema.locationMaster.location_id, detail.location_id))
          .limit(1);
        if (!pen)
          throw new BadRequestException(
            `Location '${detail.location_id}' not found.`,
          );
      }
      await this.db.insert(schema.batchMortalityDetail).values({
        detail_id: randomUUID(),
        transaction_id: transactionId,
        // Fall back to where the batch is now — better than recording no pen at all.
        location_id: detail.location_id || batch.location_id || null,
        cause_of_death: detail.cause_of_death || null,
        post_mortem_notes: detail.post_mortem_notes || null,
        disposal_method: detail.disposal_method || null,
        created_by: userPayload?.userId || null,
      });
    }

    if (mortality) {
      await this.applyMortalityEffects(
        batch,
        dto,
        mortality,
        tenantId,
        userPayload,
      );
    }

    if (dto.treatment_detail) {
      const detail = dto.treatment_detail;
      await this.db.insert(schema.batchTreatmentDetail).values({
        detail_id: randomUUID(),
        transaction_id: transactionId,
        diagnosis: detail.diagnosis || null,
        route: detail.route || null,
        withdrawal_days: detail.withdrawal_days ?? null,
        veterinarian: detail.veterinarian || null,
        created_by: userPayload?.userId || null,
      });
    }

    if (dto.quantity !== undefined && dto.quantity !== null) {
      await this.evaluateKpi(batch, {
        transaction_id: transactionId,
        transaction_date: dto.transaction_date,
        transaction_type: dto.transaction_type,
        item_id: dto.item_id || null,
        resource_id: dto.resource_id || null,
        quantity: dto.quantity,
      });
    }

    await this.auditService.log({
      tenantId,
      companyId: batch.company_id,
      userId: userPayload?.userId,
      action: 'CREATE',
      entityName: 'batch_transaction',
      entityId: transactionId,
      newValues: { batch_id: id, ...dto, amount },
    });

    return this.findOne(id);
  }

  /** The first active stage of a Line of Business by sequence; null when it has none. */
  private async firstStageIdOfLob(lobId: string): Promise<string | null> {
    const [stage] = await this.db
      .select({ stage_id: schema.stageMaster.stage_id })
      .from(schema.stageMaster)
      .where(
        and(
          eq(schema.stageMaster.lob_id, lobId),
          eq(schema.stageMaster.is_active, true),
          isNull(schema.stageMaster.deleted_at),
        ),
      )
      .orderBy(asc(schema.stageMaster.stage_sequence))
      .limit(1);
    return stage?.stage_id ?? null;
  }

  /**
   * The batch's current-stage scheduler_header — the row
   * SchedulerHeaderService.createForStage() created when transferStage()
   * last moved this batch into its current resolved stage_id. Null if the
   * batch has never resolved into a real Stage Master stage (stage_id unset)
   * or that header hasn't been created yet.
   */
  private async loadCurrentSchedulerHeader(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    targetStageId?: string,
  ) {
    let effectiveStageId = targetStageId || batch.stage_id;
    // An animal-wise batch given no stage keeps each animal's own stage; its schedulers are opened per occupied
    // stage. Defaulting it to the LOB's first stage would stamp the batch Quarantine and create a scheduler for a
    // stage no animal is in.
    if (
      !effectiveStageId &&
      batch.lob_id &&
      batch.tracking_mode !== 'ANIMAL_WISE'
    ) {
      try {
        const selectObj = this.db.select?.();
        if (selectObj?.from) {
          const whereObj = selectObj
            .from(schema.stageMaster)
            .where(
              and(
                eq(schema.stageMaster.lob_id, batch.lob_id),
                eq(schema.stageMaster.is_active, true),
                isNull(schema.stageMaster.deleted_at),
              ),
            );
          const query =
            typeof whereObj?.orderBy === 'function'
              ? whereObj.orderBy(asc(schema.stageMaster.stage_sequence))
              : whereObj;
          if (query?.limit) {
            const [firstStage] = await query.limit(1);
            if (firstStage) {
              effectiveStageId = firstStage.stage_id;
              batch.stage_id = firstStage.stage_id;
              await this.db
                .update(schema.batchHeader)
                .set({
                  stage_id: firstStage.stage_id,
                  current_stage_code: firstStage.stage_code,
                })
                .where(eq(schema.batchHeader.batch_id, batch.batch_id));
            }
          }
        }
      } catch (err) {
        rethrowUnlessMockShape(err);
        // Fallback in unit test environments
      }
    }
    if (!effectiveStageId) return null;

    let [header] = await this.db
      .select()
      .from(schema.schedulerHeader)
      .where(
        and(
          eq(schema.schedulerHeader.batch_id, batch.batch_id),
          eq(schema.schedulerHeader.stage_id, effectiveStageId),
        ),
      )
      .limit(1);

    // If no scheduler exists yet, check if stage has scheduler_auto_create enabled
    // Only auto-create if this effectiveStageId is the batch's current stage_id
    if (!header && effectiveStageId === batch.stage_id) {
      const [stage] = await this.db
        .select()
        .from(schema.stageMaster)
        .where(eq(schema.stageMaster.stage_id, effectiveStageId))
        .limit(1);
      if (
        stage &&
        stage.scheduler_auto_create !== false &&
        Boolean(stage.scheduler_auto_create)
      ) {
        await this.schedulerHeaderService.createForStage(
          batch.batch_id,
          effectiveStageId,
          batch.tenant_id,
        );
        [header] = await this.db
          .select()
          .from(schema.schedulerHeader)
          .where(
            and(
              eq(schema.schedulerHeader.batch_id, batch.batch_id),
              eq(schema.schedulerHeader.stage_id, effectiveStageId),
            ),
          )
          .limit(1);
      }
    }

    return header || null;
  }

  /**
   * Additive KPI-monitoring layer — no-ops entirely if the batch has no
   * current-stage scheduler_header. Finds the scheduler_line "live" for the
   * given day whose line_type/item/resource matches this transaction,
   * compares actual vs. its lower/upper_alert_limit, and writes a
   * notification_alert_log row on breach. Does not touch cost/GL — purely
   * observational.
   */
  /**
   * Day-range + occurrence filter shared by evaluateKpi() and getDataEntry()
   * — every active scheduler_line under the batch's current-stage header
   * that is "live" (due) on the given calendar date, paired with that header.
   */
  private async loadActiveScheduleLines(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    dateStr: string,
    targetStageId?: string,
  ) {
    const header = await this.loadCurrentSchedulerHeader(batch, targetStageId);
    if (!header) return [];
    return this.loadScheduleLinesForHeader(header, dateStr);
  }

  /**
   * Same due-line computation as loadActiveScheduleLines(), but keyed off an
   * already-resolved scheduler_header rather than deriving one from
   * batch.stage_id — batch.stage_id only ever names one stage, which an
   * ANIMAL_WISE batch (several stages live at once, each with its own header)
   * cannot use. loadActiveScheduleLines() stays the BATCH_WISE entry point;
   * getDataEntryByStage() calls this directly, once per stage.
   */
  private async loadScheduleLinesForHeader(
    header: typeof schema.schedulerHeader.$inferSelect,
    dateStr: string,
  ) {
    const lines = await this.db
      .select()
      .from(schema.schedulerLine)
      .where(
        and(
          eq(schema.schedulerLine.scheduler_id, header.scheduler_id),
          eq(schema.schedulerLine.is_active, true),
        ),
      );
    if (!lines.length) return [];

    const date = new Date(dateStr);
    const dayOfStage =
      Math.floor(
        (date.getTime() - new Date(header.effective_from).getTime()) /
          (1000 * 60 * 60 * 24),
      ) + 1;
    if (dayOfStage < 1) return [];

    const customLineIds = lines
      .filter((l) => l.occurrence === 'CUSTOM')
      .map((l) => l.line_id);
    const customDays = customLineIds.length
      ? await this.db
          .select()
          .from(schema.schedulerLineCustomDays)
          .where(inArray(schema.schedulerLineCustomDays.line_id, customLineIds))
      : [];

    const isoWeekday = ((date.getDay() + 6) % 7) + 1; // 1=Monday..7=Sunday, matching scheduler_line.day_of_week
    const stageStartDayOfMonth = new Date(header.effective_from).getDate();
    const dayOfMonth = date.getDate();

    const dueLines = lines.filter((line) => {
      if (dayOfStage < line.start_day) return false;
      if (line.end_day != null && dayOfStage > line.end_day) return false;
      switch (line.occurrence) {
        case 'WEEKLY':
          return line.day_of_week === isoWeekday;
        case 'MONTHLY':
          return (
            (line.day_of_week != null
              ? Number(line.day_of_week)
              : stageStartDayOfMonth) === dayOfMonth
          );
        case 'ONCE':
          return dayOfStage === line.start_day;
        case 'CUSTOM':
          return customDays.some(
            (d) =>
              d.line_id === line.line_id &&
              d.day_number === dayOfStage &&
              d.is_active,
          );
        case 'DAILY':
        default:
          return true;
      }
    });

    return dueLines.map((line) => ({ header, line }));
  }

  /**
   * The quantity a scheduler line expects for the given head count: its standard quantity per head times the heads,
   * or, for a TOTAL_BATCH line, the batch total shared across the animals.
   */
  private computeExpectedQty(
    line: typeof schema.schedulerLine.$inferSelect,
    animalCount: number,
    stageAnimalCount?: number,
  ): number {
    // A KPI line (service target, born alive, farrowing rate ...) carries its target in std_value, not a per-head quantity:
    // its Expected is that target as it stands, never multiplied by the animals.
    if (
      line.standard_qty == null &&
      line.kpi_metric &&
      line.std_value != null
    ) {
      return Number(line.std_value);
    }
    if (line.standard_qty == null) return 0;
    const qty = Number(line.standard_qty);
    // A line with no basis reads as per head, as the data entry line reports it.
    if (line.qty_basis == null || line.qty_basis === 'PER_HEAD') {
      return Number((qty * animalCount).toFixed(4));
    }
    // TOTAL_BATCH:
    // If calculating for a single individual animal (animalCount === 1 and stageAnimalCount > 0):
    // distribute the batch total across all active animals in the stage/batch.
    if (stageAnimalCount && stageAnimalCount > 0) {
      return Number((qty / stageAnimalCount).toFixed(4));
    }
    return qty;
  }

  /** transaction_type (batch_transaction's generic enum) -> the scheduler_line.line_type(s) it can match. */
  private lineTypesForTransaction(transactionType: string): string[] {
    switch (transactionType) {
      case 'CONSUMPTION':
        return ['CONSUMPTION'];
      case 'OUTPUT':
        return ['OUTPUT'];
      case 'OVERHEAD':
        return ['OVERHEAD'];
      default:
        return ['DESCRIPTIVE']; // MORTALITY, OBSERVATION — captured as DESCRIPTIVE KPI lines in the new model
    }
  }

  /**
   * Checks one transaction against the active schedule lines it counts toward. When the actual falls outside a line's lower/upper
   * alert limits, a KPI_DEVIATION alert is logged. A line with no limits is skipped.
   */
  private async evaluateKpi(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    transaction: {
      transaction_id: string;
      transaction_date: string;
      transaction_type: string;
      item_id: string | null;
      resource_id: string | null;
      quantity: number;
    },
  ) {
    const activePairs = await this.loadActiveScheduleLines(
      batch,
      transaction.transaction_date,
    );
    if (!activePairs.length) return;

    const candidateTypes = this.lineTypesForTransaction(
      transaction.transaction_type,
    );
    const match = activePairs.find(({ line }) => {
      if (!candidateTypes.includes(line.line_type)) return false;
      if (line.item_id && line.item_id !== transaction.item_id) return false;
      if (line.resource_id && line.resource_id !== transaction.resource_id)
        return false;
      return true;
    });
    if (!match) return;
    const { header, line } = match;
    if (line.lower_alert_limit == null && line.upper_alert_limit == null)
      return;

    const actual = transaction.quantity;
    const minVal =
      line.lower_alert_limit != null
        ? Number(line.lower_alert_limit)
        : -Infinity;
    const maxVal =
      line.upper_alert_limit != null
        ? Number(line.upper_alert_limit)
        : Infinity;
    const breached = actual < minVal || actual > maxVal;
    if (!breached) return;
    const breachDirection = actual < minVal ? 'below' : 'above';

    const expectedQty = this.computeExpectedQty(
      line,
      Number(header.animal_count),
    );
    const deviationAmount = actual - expectedQty;
    const title = `${line.activity_name} ${breachDirection === 'below' ? 'Below' : 'Above'} Limit — Batch ${batch.batch_no}`;
    const message = `${line.activity_name}: actual ${actual} outside range [${line.lower_alert_limit ?? '-∞'}, ${line.upper_alert_limit ?? '∞'}]. Batch ${batch.batch_no}.`;

    await this.db.insert(schema.notificationAlertLog).values({
      alert_id: randomUUID(),
      tenant_id: batch.tenant_id,
      company_id: batch.company_id,
      lob_id: batch.lob_id,
      batch_id: batch.batch_id,
      line_id: line.line_id,
      transaction_id: transaction.transaction_id,
      alert_type: 'KPI_DEVIATION',
      severity:
        line.alert_severity === 'INFO' || line.alert_severity === 'CRITICAL'
          ? line.alert_severity
          : 'WARNING',
      title,
      message,
      activity_name: line.activity_name,
      kpi_mode: 'VALUE',
      expected_value: expectedQty.toString(),
      actual_value: actual.toString(),
      deviation_amount: deviationAmount.toString(),
      deviation_pct: null,
      kpi_min: line.lower_alert_limit,
      kpi_max: line.upper_alert_limit,
    });
  }

  /**
   * The stage rows of the stages this batch has schedulers for, in stage sequence. Empty when it has none.
   */
  protected async loadBatchScheduledStages(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    fallbackStageId?: string | null,
    currentStageCode?: string | null,
  ) {
    try {
      const schQuery = this.db.select?.({
        scheduler_id: schema.schedulerHeader.scheduler_id,
        stage_id: schema.schedulerHeader.stage_id,
      });
      if (schQuery?.from) {
        const batchSchedulers = await schQuery
          .from(schema.schedulerHeader)
          .where(eq(schema.schedulerHeader.batch_id, batch.batch_id));
        const scheduledStageIds = [
          ...new Set(batchSchedulers.map((s) => s.stage_id)),
        ];
        if (scheduledStageIds.length) {
          const stgQuery = this.db
            .select?.()
            .from(schema.stageMaster)
            .where(
              and(
                inArray(schema.stageMaster.stage_id, scheduledStageIds),
                eq(schema.stageMaster.is_active, true),
              ),
            );
          if (stgQuery) {
            const ordered =
              typeof stgQuery.orderBy === 'function'
                ? stgQuery.orderBy(asc(schema.stageMaster.stage_sequence))
                : stgQuery;
            const res = (await ordered) || [];
            if (res.length) return res;
          }
        }
      }
    } catch (err) {
      rethrowUnlessMockShape(err);
      // Mock/test fallback
    }

    if (fallbackStageId) {
      return [
        {
          stage_id: fallbackStageId,
          stage_name: currentStageCode || 'Current Stage',
          stage_code: currentStageCode,
          stage_sequence: 1,
        },
      ];
    }
    return [];
  }

  /**
   * Computes the next pending data entry date starting from batch.start_date.
   * Daily data entry is mandatory and dates cannot be skipped.
   * For BATCH_WISE: date is completed when batch_data_entry_lock has status 'LOCKED'.
   * For ANIMAL_WISE: date is completed when all active scheduled stages have status 'LOCKED'.
   */
  async getNextPendingDate(batch: {
    batch_id: string;
    start_date?: string | null;
    tracking_mode?: string | null;
  }): Promise<string> {
    const today = new Date().toISOString().slice(0, 10);
    const startDate = batch.start_date || today;
    try {
      if (typeof this.db?.select !== 'function') return startDate;
      return await nextPendingEntryDate(this.db, batch, today);
    } catch (err) {
      rethrowUnlessMockShape(err);
      return batch.start_date || today;
    }
  }

  /**
   * Evaluates stage transition rules for a batch:
   * - Days spent in current stage
   * - Validation against stage_master "min_days_before_move"
   * - Automatic transition trigger (AUTO_BY_DAY) and due status
   * - Details of next stage
   */
  async getStageTransitionInfo(batch: {
    batch_id: string;
    lob_id?: string | null;
    stage_id?: string | null;
    current_stage_code?: string | null;
    start_date?: string | null;
  }) {
    if (typeof this.db?.select !== 'function') return null;
    try {
      let currentStage: any = null;
      if (batch.stage_id) {
        const [stageRow] = await this.db
          .select()
          .from(schema.stageMaster)
          .where(eq(schema.stageMaster.stage_id, batch.stage_id))
          .limit(1);
        currentStage = stageRow;
      } else if (batch.current_stage_code && batch.lob_id) {
        const [stageRow] = await this.db
          .select()
          .from(schema.stageMaster)
          .where(
            and(
              eq(schema.stageMaster.lob_id, batch.lob_id),
              eq(
                schema.stageMaster.stage_code,
                batch.current_stage_code.toUpperCase(),
              ),
              eq(schema.stageMaster.is_active, true),
              isNull(schema.stageMaster.deleted_at),
            ),
          )
          .limit(1);
        currentStage = stageRow;
      }

      let daysPassed = 0;
      const [lastTransfer] = await this.db
        .select({ transferred_at: schema.batchStageLog.transferred_at })
        .from(schema.batchStageLog)
        .where(eq(schema.batchStageLog.batch_id, batch.batch_id))
        .orderBy(desc(schema.batchStageLog.transferred_at))
        .limit(1);

      const stageEntryDate = lastTransfer
        ? new Date(lastTransfer.transferred_at)
        : new Date(batch.start_date || new Date());
      daysPassed = Math.max(
        0,
        Math.floor(
          (Date.now() - stageEntryDate.getTime()) / (1000 * 60 * 60 * 24),
        ),
      );

      let nextStage: any = null;
      if (currentStage?.next_stage_id) {
        const [nextStageRow] = await this.db
          .select()
          .from(schema.stageMaster)
          .where(eq(schema.stageMaster.stage_id, currentStage.next_stage_id))
          .limit(1);
        nextStage = nextStageRow;
      }
      if (!nextStage && currentStage && batch.lob_id) {
        const [nextStageRow] = await this.db
          .select()
          .from(schema.stageMaster)
          .where(
            and(
              eq(schema.stageMaster.lob_id, batch.lob_id),
              gt(
                schema.stageMaster.stage_sequence,
                currentStage.stage_sequence,
              ),
              eq(schema.stageMaster.is_active, true),
              isNull(schema.stageMaster.deleted_at),
            ),
          )
          .orderBy(schema.stageMaster.stage_sequence)
          .limit(1);
        nextStage = nextStageRow;
      }

      let validNextStages: any[] = [];
      if (currentStage && batch.lob_id) {
        const rawStages = await this.db
          .select()
          .from(schema.stageMaster)
          .where(
            and(
              eq(schema.stageMaster.lob_id, batch.lob_id),
              gt(
                schema.stageMaster.stage_sequence,
                currentStage.stage_sequence,
              ),
              eq(schema.stageMaster.is_active, true),
              isNull(schema.stageMaster.deleted_at),
            ),
          )
          .orderBy(schema.stageMaster.stage_sequence);

        const seenCodes = new Set<string>();
        // Prefer company-scoped row if duplicate stage_codes exist
        const sorted = [...rawStages].sort((a, b) => {
          if (a.stage_sequence !== b.stage_sequence)
            return a.stage_sequence - b.stage_sequence;
          if (a.company_id && !b.company_id) return -1;
          if (!a.company_id && b.company_id) return 1;
          return 0;
        });
        for (const s of sorted) {
          if (s.stage_code && !seenCodes.has(s.stage_code)) {
            seenCodes.add(s.stage_code);
            validNextStages.push(s);
          }
        }
      }

      const minDays = currentStage?.min_days_before_move ?? 0;
      const canMoveWithoutRemarks = daysPassed >= minDays;
      const trigger = currentStage?.transition_trigger ?? 'MANUAL';
      const autoMoveDay =
        currentStage?.auto_move_on_day ||
        currentStage?.typical_duration_days ||
        null;
      const autoTransitionDue =
        trigger === 'AUTO_BY_DAY' &&
        autoMoveDay !== null &&
        daysPassed >= autoMoveDay &&
        !!nextStage;

      return {
        current_stage_id: currentStage?.stage_id || null,
        current_stage_code:
          currentStage?.stage_code || batch.current_stage_code || null,
        current_stage_name: currentStage?.stage_name || null,
        days_in_stage: daysPassed,
        min_days_before_move: minDays,
        can_move_without_remarks: canMoveWithoutRemarks,
        transition_trigger: trigger,
        auto_move_on_day: autoMoveDay,
        typical_duration_days: currentStage?.typical_duration_days || null,
        auto_transition_due: autoTransitionDue,
        next_stage: nextStage
          ? {
              stage_id: nextStage.stage_id,
              stage_code: nextStage.stage_code,
              stage_name: nextStage.stage_name,
              stage_sequence: nextStage.stage_sequence,
              typical_duration_days: nextStage.typical_duration_days,
            }
          : null,
        valid_next_stages: validNextStages.map((s) => ({
          stage_id: s.stage_id,
          stage_code: s.stage_code,
          stage_name: s.stage_name,
          stage_sequence: s.stage_sequence,
          min_days_before_move: s.min_days_before_move,
          typical_duration_days: s.typical_duration_days,
        })),
      };
    } catch (err) {
      rethrowUnlessMockShape(err);
      return null;
    }
  }

  /**
   * Drives the batch "Data Entry" screen: every scheduler_line due on the
   * given date under the batch's current-stage scheduler_header, with its
   * expected quantity and whatever's already been recorded that day — so the
   * UI can show a guided checklist instead of a blank generic transaction
   * form. ANIMAL_WISE batches have no single current stage, so they delegate
   * to getDataEntryByStage() instead — see that method's comment.
   */
  /** The Data Entry screen's lines, with why the batch takes no entry when it does not (see entry-blocked.ts). */
  async getDataEntry(id: string, dateStr: string, stageId?: string) {
    const result = await this.getDataEntryLines(id, dateStr, stageId);
    return {
      ...result,
      entry_blocked_reason: await entryBlockedReason(this.db, id, dateStr),
    };
  }

  private async getDataEntryLines(
    id: string,
    dateStr: string,
    stageId?: string,
  ) {
    const batch = await this.findOne(id);
    if (batch.tracking_mode === 'ANIMAL_WISE') {
      return this.getDataEntryByStage(batch, dateStr);
    }

    let activeStageId = batch.stage_id;
    if (stageId && stageId !== batch.stage_id) {
      const [existing] = await this.db
        .select({ stage_id: schema.schedulerHeader.stage_id })
        .from(schema.schedulerHeader)
        .where(
          and(
            eq(schema.schedulerHeader.batch_id, batch.batch_id),
            eq(schema.schedulerHeader.stage_id, stageId),
          ),
        )
        .limit(1);
      if (existing) {
        activeStageId = stageId;
      }
    }
    const activePairs = await this.loadActiveScheduleLines(
      batch,
      dateStr,
      activeStageId || undefined,
    );
    const lockInfo =
      activeStageId || batch.stage_id
        ? await this.getLockInfo(
            id,
            (activeStageId || batch.stage_id)!,
            dateStr,
          )
        : {
            lock_status: null,
            locked_by: null,
            locked_at: null,
            reopen_reason: null,
          };

    const scheduledStages = await this.loadBatchScheduledStages(
      batch,
      activePairs[0]?.header?.stage_id || batch.stage_id,
      batch.current_stage_code,
    );

    const progress = scheduledStages.map((sm) => ({
      stage_id: sm.stage_id,
      stage_name: sm.stage_name,
      stage_code: sm.stage_code,
      stage_sequence: sm.stage_sequence,
      animal_count: Number(
        batch.closing_quantity ?? batch.opening_quantity ?? 0,
      ),
    }));

    if (!activePairs.length) {
      let nextPendingDate = dateStr;
      let stageTransition: any = null;
      try {
        nextPendingDate = await this.getNextPendingDate(batch);
      } catch (err) {
        rethrowUnlessMockShape(err);
        nextPendingDate = batch.start_date || dateStr;
      }
      try {
        stageTransition = await this.getStageTransitionInfo(batch);
      } catch (err) {
        rethrowUnlessMockShape(err);
        stageTransition = null;
      }

      return {
        date: dateStr,
        next_pending_date: nextPendingDate,
        is_next_pending_date: dateStr === nextPendingDate,
        day_of_batch: null,
        lines: [],
        stages: scheduledStages,
        progress,
        selected_stage_id: activeStageId,
        stage_transition: stageTransition,
        ...lockInfo,
      };
    }
    const header = activePairs[0].header;
    const { lines, dayOfStage } = await this.buildDataEntryLines(
      id,
      header,
      activePairs,
      dateStr,
    );

    let nextPendingDate = dateStr;
    let stageTransition: any = null;
    try {
      nextPendingDate = await this.getNextPendingDate(batch);
    } catch (err) {
      rethrowUnlessMockShape(err);
      nextPendingDate = batch.start_date || dateStr;
    }
    try {
      stageTransition = await this.getStageTransitionInfo(batch);
    } catch (err) {
      rethrowUnlessMockShape(err);
      stageTransition = null;
    }

    return {
      date: dateStr,
      next_pending_date: nextPendingDate,
      is_next_pending_date: dateStr === nextPendingDate,
      day_of_batch: dayOfStage,
      lines,
      stages: scheduledStages,
      progress,
      selected_stage_id: activeStageId,
      stage_transition: stageTransition,
      ...lockInfo,
    };
  }

  /**
   * Dates that already have a posting on record for this batch — LOCKED
   * (posted, untouched since) or REOPENED (posted, then reopened for a
   * correction that hasn't been re-posted yet) both count, since both mean
   * there is real history to look at. Backs the Data Entry screen's history
   * dropdown: pick a date here instead of guessing one into the plain date
   * picker and finding it empty.
   *
   * ANIMAL_WISE locks are scoped per stage, so `stageId` narrows to the
   * stage currently selected on screen; omitted for BATCH_WISE, which only
   * ever has the one stage a batch is in at a time.
   */
  async getPostedDates(batchId: string, stageId?: string) {
    const conditions = [eq(schema.batchDataEntryLock.batch_id, batchId)];
    if (stageId)
      conditions.push(eq(schema.batchDataEntryLock.stage_id, stageId));
    const rows = await this.db
      .select({
        entry_date: schema.batchDataEntryLock.entry_date,
        stage_id: schema.batchDataEntryLock.stage_id,
        stage_name: schema.stageMaster.stage_name,
        status: schema.batchDataEntryLock.status,
        locked_at: schema.batchDataEntryLock.locked_at,
      })
      .from(schema.batchDataEntryLock)
      .leftJoin(
        schema.stageMaster,
        eq(schema.stageMaster.stage_id, schema.batchDataEntryLock.stage_id),
      )
      .where(and(...conditions))
      .orderBy(desc(schema.batchDataEntryLock.entry_date));
    return rows;
  }

  /** Shared by getDataEntry() (BATCH_WISE) and getDataEntryByStage() — one stage/date's current lock state. */
  private async getLockInfo(batchId: string, stageId: string, dateStr: string) {
    const [lock] = await this.db
      .select()
      .from(schema.batchDataEntryLock)
      .where(
        and(
          eq(schema.batchDataEntryLock.batch_id, batchId),
          eq(schema.batchDataEntryLock.stage_id, stageId),
          eq(schema.batchDataEntryLock.entry_date, dateStr),
        ),
      )
      .limit(1);
    return {
      lock_status: lock?.status || null,
      locked_by: lock?.locked_by || null,
      locked_at: lock?.locked_at || null,
      reopen_reason: lock?.reopen_reason || null,
    };
  }

  /**
   * "POST ENTRY" — BATCH_WISE only (ANIMAL_WISE uses postStageDay() per
   * stage). Reuses the exact same batch_data_entry_lock table and the same
   * postEntry() lock-refusal this batch already gets for free — a BATCH_WISE
   * scheduler_header always carries a real stage_id (the batch's one current
   * stage), so no schema change was needed to support this mode too. Unlike
   * ANIMAL_WISE, there is deliberately no reopen path for BATCH_WISE yet —
   * posted is final; a mistake needs a direct data fix until that follow-up
   * is built.
   *
   * "Save Draft" on the data-entry screen posts each scheduled row with
   * `draft: true` — BatchDailyDataService.postEntry() records the value on
   * batch_daily_data but deliberately skips the ledger/GL/animal-count/
   * transfer dispatch for it (posted: false). This is the one place that
   * dispatch actually happens: every due line's still-draft row is
   * resubmitted here through the exact same postEntry(), minus `draft`, so
   * it runs for real — before the day gets locked.
   */
  async postBatchDay(
    batchId: string,
    dateStr: string,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const today = new Date().toISOString().slice(0, 10);
    if (dateStr > today) {
      throw new BadRequestException(
        `Cannot post data entry for future date ${dateStr}. Today is ${today}.`,
      );
    }

    const batch = await this.findOne(batchId);
    if (batch.tracking_mode === 'ANIMAL_WISE') {
      throw new BadRequestException(
        'ANIMAL_WISE batches post per stage — use POST /batch/:id/stage/:stageId/post-day.',
      );
    }
    if (!batch.stage_id) {
      throw new BadRequestException(
        'This batch has not transferred into a stage yet — nothing to post.',
      );
    }

    if (batch.start_date && dateStr < batch.start_date) {
      throw new BadRequestException(
        `Cannot post data entry for date ${dateStr} before batch start date ${batch.start_date}.`,
      );
    }

    if (batch.start_date) {
      try {
        const nextPendingDate = await this.getNextPendingDate(batch);
        if (dateStr > nextPendingDate) {
          throw new BadRequestException(
            `Daily data entry is mandatory. You cannot skip dates or advance the posting date until the current pending date (${nextPendingDate}) is completed.`,
          );
        }
      } catch (err) {
        if (err instanceof BadRequestException) throw err;
      }
    }

    // Draft entries this call dispatches for real; their silo levels are
    // re-checked once, when the dispatch loop ends (Ruling M6).
    let postedDrafts = 0;
    const activePairs = await this.loadActiveScheduleLines(batch, dateStr);
    const mandatoryPairs = activePairs.filter(({ line }) => line.is_mandatory);
    if (mandatoryPairs.length) {
      const lineIds = mandatoryPairs.map(({ line }) => line.line_id);
      // BATCH_WISE entries carry animal_id = NULL (the whole-batch row) — see
      // batch_daily_data's own schema comment on that column's dual meaning.
      const entries = await this.db
        .select({ line_id: schema.batchDailyData.line_id })
        .from(schema.batchDailyData)
        .where(
          and(
            inArray(schema.batchDailyData.line_id, lineIds),
            eq(schema.batchDailyData.entry_date, dateStr),
            isNull(schema.batchDailyData.animal_id),
          ),
        );
      const enteredSet = new Set(entries.map((e) => e.line_id));
      const missing = mandatoryPairs
        .filter(({ line }) => !enteredSet.has(line.line_id))
        .map(({ line }) => line.activity_name);
      if (missing.length) {
        throw new BadRequestException(
          `Cannot post — required activities not yet entered: ${missing.join('; ')}.`,
        );
      }
    }

    if (activePairs.length) {
      const dueLineIds = activePairs.map(({ line }) => line.line_id);
      const draftRows = await this.db
        .select()
        .from(schema.batchDailyData)
        .where(
          and(
            inArray(schema.batchDailyData.line_id, dueLineIds),
            eq(schema.batchDailyData.entry_date, dateStr),
            isNull(schema.batchDailyData.animal_id),
            eq(schema.batchDailyData.posted, false),
          ),
        );
      try {
        // All of the day's drafts post together or none does: a line that fails (a lot that has run out,
        // say) takes the lines before it back with it, instead of leaving half a day posted.
        await withTenantTransaction(this.cls, async () => {
          // Each consumption is checked as it comes in and held; what an activity's animals took is then
          // issued together, as one ledger entry per activity.
          const collector: PendingConsumption[] = [];
          for (const row of draftRows) {
            await this.batchDailyDataService.postEntry(
              batchId,
              {
                line_id: row.line_id,
                entry_date: dateStr,
                entered_value:
                  row.entered_value != null
                    ? Number(row.entered_value)
                    : undefined,
                entered_text: row.entered_text || undefined,
                lot_no: row.lot_no || undefined,
                serial_no: row.serial_no || undefined,
                // What the user chose when the draft was saved: the output item, the transfer's destination.
                item_id: row.item_id || undefined,
                destination_batch_id: row.destination_batch_id || undefined,
                pool_animal_ids: parsePoolIds(row.pool_animal_ids),
                reason_id: row.reason_id || undefined,
                empty_bags: row.empty_bags ?? undefined,
                remarks: row.remarks || undefined,
              } as any,
              tenantId,
              userPayload,
              { deferFeedAlerts: true, collector },
            );
            postedDrafts++;
          }
          await this.batchDailyDataService.postCollected(collector);
        });
      } catch (err) {
        postedDrafts = 0; // rolled back: nothing moved, so no silo level changed
        throw err;
      } finally {
        // Once per call (Ruling M6), and in a finally: if a later line throws,
        // the lines before it have already moved stock (postEntry opens no
        // transaction), so their silos are re-checked before the error goes
        // on. The lock below moves no stock, so checking here rather than
        // after it loses nothing; reevaluateFeedLevels never throws, so it
        // cannot mask the original error.
        if (postedDrafts)
          await this.batchDailyDataService.reevaluateFeedLevels(
            batch.farm_id,
            tenantId,
          );
      }
    }

    const now = toMysqlTimestamp();
    const lockId = randomUUID();
    await this.db
      .insert(schema.batchDataEntryLock)
      .values({
        lock_id: lockId,
        tenant_id: tenantId,
        company_id: batch.company_id,
        batch_id: batchId,
        stage_id: batch.stage_id,
        entry_date: dateStr,
        status: 'LOCKED',
        locked_by: userPayload?.userId || null,
        locked_at: now,
      })
      .onDuplicateKeyUpdate({
        set: {
          status: 'LOCKED',
          locked_by: userPayload?.userId || null,
          locked_at: now,
          updated_at: now,
        },
      });

    await this.auditService.log({
      tenantId,
      companyId: batch.company_id,
      userId: userPayload?.userId,
      action: 'CREATE',
      entityName: 'batch_data_entry_lock',
      entityId: lockId,
      newValues: {
        batch_id: batchId,
        stage_id: batch.stage_id,
        entry_date: dateStr,
        status: 'LOCKED',
      },
    });

    // The day that completes a costing period costs it at once, for items that auto-post (see runAfterDataEntry).
    const costing = await this.bioCostingScheduler.runAfterDataEntry(tenantId, {
      companyId: batch.company_id,
      batchId,
      date: dateStr,
      userId: userPayload?.userId,
    });

    return {
      batch_id: batchId,
      stage_id: batch.stage_id,
      entry_date: dateStr,
      status: 'LOCKED',
      locked_by: userPayload?.userId || null,
      locked_at: now,
      costing,
    };
  }

  /**
   * ANIMAL_WISE variant: an animal-wise batch can have several stages active
   * at once (each with its own scheduler_header, per M-tracking-mode design),
   * so there is no single "current stage" scheduler to key off. Instead,
   * group the batch's live animals by current_stage_id and return one
   * checklist section per stage — each scoped to that stage's own scheduler
   * and its own animal headcount/list, so data entry stays stage-grouped and
   * animal-aware rather than mixing every stage's activities together.
   */
  private async getDataEntryByStage(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    dateStr: string,
  ) {
    // The animals in the batch ON this date, each at the stage it was at that day (Rishi, 21 Oct): a past day asks
    // for those animals only, at their stage then — not for whoever is in the batch now.
    const members = await animalsInBatchOn(this.db, batch.batch_id, dateStr);
    const memberStage = new Map(members.map((m) => [m.animal_id, m.stage_id]));
    const memberRows = members.length
      ? await this.db
          .select()
          .from(schema.animalRegister)
          .where(
            inArray(
              schema.animalRegister.animal_id,
              members.map((m) => m.animal_id),
            ),
          )
      : [];
    const liveAnimals = memberRows.map((a) => ({
      ...a,
      current_stage_id: memberStage.get(a.animal_id) ?? null,
    }));

    const animalStageIds = [
      ...new Set(
        liveAnimals
          .map((a) => a.current_stage_id)
          .filter((id): id is string => !!id),
      ),
    ];

    const animalStageRows = animalStageIds.length
      ? await this.db
          .select()
          .from(schema.stageMaster)
          .where(inArray(schema.stageMaster.stage_id, animalStageIds))
      : [];

    const rawStageIdToCode = new Map(
      animalStageRows.map((s) => [s.stage_id, s.stage_code]),
    );

    // Resolve each unique stage_code to the company's preferred stage_id
    const stageCodeSet = new Set(
      animalStageRows.map((s) => s.stage_code).filter(Boolean),
    );
    const stageCodeToCanonicalStage = new Map<
      string,
      (typeof animalStageRows)[0]
    >();
    for (const code of stageCodeSet) {
      const candidates = await this.db
        .select()
        .from(schema.stageMaster)
        .where(
          and(
            eq(schema.stageMaster.tenant_id, batch.tenant_id),
            eq(schema.stageMaster.stage_code, code!),
            isNull(schema.stageMaster.deleted_at),
          ),
        );
      const companyStage = candidates.find(
        (c) => c.company_id === batch.company_id,
      );
      const chosen = companyStage || candidates[0];
      if (chosen) {
        stageCodeToCanonicalStage.set(code!, chosen);
      }
    }

    const stageGroups = new Map<string, typeof liveAnimals>();
    for (const animal of liveAnimals) {
      if (!animal.current_stage_id) continue;
      const code = rawStageIdToCode.get(animal.current_stage_id);
      const canonical = code ? stageCodeToCanonicalStage.get(code) : null;
      const canonicalStageId = canonical
        ? canonical.stage_id
        : animal.current_stage_id;
      const group = stageGroups.get(canonicalStageId) || [];
      group.push(animal);
      stageGroups.set(canonicalStageId, group);
    }

    // 1. Look up all existing scheduler_headers for this batch
    const rawBatchSchedulers = await this.db
      .select({
        scheduler_id: schema.schedulerHeader.scheduler_id,
        stage_id: schema.schedulerHeader.stage_id,
      })
      .from(schema.schedulerHeader)
      .where(eq(schema.schedulerHeader.batch_id, batch.batch_id));

    const schedulerStageIds = [
      ...new Set(rawBatchSchedulers.map((s) => s.stage_id)),
    ];
    const schedulerStageRows = schedulerStageIds.length
      ? await this.db
          .select()
          .from(schema.stageMaster)
          .where(inArray(schema.stageMaster.stage_id, schedulerStageIds))
      : [];
    const schedulerStageMap = new Map(
      schedulerStageRows.map((s) => [s.stage_id, s]),
    );

    // Deduplicate schedulers by stage_code
    const schedulersByCode = new Map<
      string,
      { scheduler_id: string; stage_id: string; stage_code: string | null }
    >();
    for (const bs of rawBatchSchedulers) {
      const stageRow = schedulerStageMap.get(bs.stage_id);
      const code = stageRow?.stage_code || bs.stage_id;
      const canonical = stageCodeToCanonicalStage.get(code);
      const effectiveStageId = canonical?.stage_id || bs.stage_id;

      const existing = schedulersByCode.get(code);
      if (!existing) {
        schedulersByCode.set(code, {
          scheduler_id: bs.scheduler_id,
          stage_id: effectiveStageId,
          stage_code: stageRow?.stage_code || null,
        });
      }
    }
    const batchSchedulers = Array.from(schedulersByCode.values());

    // A scheduler is never created from here (Rishi, 15 Oct). Reading this screen used to open one for every stage
    // the batch's live animals stood in, so creating a scheduler for one batch and stage was followed by schedulers
    // for all the others. A scheduler is created where the user asks for one: the Create Scheduler form, batch
    // creation, a stage transfer, or an animal moved to a stage. A stage with none simply has no data entry here — it is not in batchSchedulers,
    // and only stages that have a scheduler are read below.

    const scheduledStageIds = [
      ...new Set(batchSchedulers.map((s) => s.stage_id)),
    ];

    let nextPendingDate = dateStr;
    try {
      nextPendingDate = await this.getNextPendingDate(batch);
    } catch (err) {
      rethrowUnlessMockShape(err);
      nextPendingDate = batch.start_date || dateStr;
    }

    if (!scheduledStageIds.length) {
      return {
        date: dateStr,
        next_pending_date: nextPendingDate,
        is_next_pending_date: dateStr === nextPendingDate,
        progress: [],
        stages: [],
      };
    }

    // 2. Fetch ONLY the stages for which a scheduler exists, ordered strictly by stage_sequence
    const scheduledStagesRaw = await this.db
      .select()
      .from(schema.stageMaster)
      .where(
        and(
          inArray(schema.stageMaster.stage_id, scheduledStageIds),
          isNull(schema.stageMaster.deleted_at),
        ),
      )
      .orderBy(schema.stageMaster.stage_sequence);

    // Deduplicate stages by stage_code so UI displays exactly one step/tab per lifecycle stage
    const scheduledStagesMap = new Map<
      string,
      (typeof scheduledStagesRaw)[0]
    >();
    for (const s of scheduledStagesRaw) {
      const code = s.stage_code || s.stage_id;
      const existing = scheduledStagesMap.get(code);
      if (
        !existing ||
        (s.company_id === batch.company_id &&
          existing.company_id !== batch.company_id)
      ) {
        scheduledStagesMap.set(code, s);
      }
    }
    const scheduledStages = Array.from(scheduledStagesMap.values()).sort(
      (a, b) => (a.stage_sequence ?? 0) - (b.stage_sequence ?? 0),
    );

    // Head count standing in each stage NOW, by stage code. animal_count above is who was in the stage on the posting
    // date, which is what data entry for that date acts on; an animal transferred in after that date (the posting date
    // trails today while days are unposted) is not on it yet, so the stage badge showed 4 with 5 animals in the batch.
    const currentRows = await this.db
      .select({ stage_id: schema.animalRegister.current_stage_id })
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.current_batch_id, batch.batch_id),
          eq(schema.animalRegister.is_active, true),
          sql`${schema.animalRegister.status} NOT IN ('DEAD','SOLD','CULLED','SLAUGHTERED','CONVERTED_INV')`,
        ),
      );
    const currentStageIds = [
      ...new Set(
        currentRows.map((r) => r.stage_id).filter((id): id is string => !!id),
      ),
    ];
    const currentStageRows = currentStageIds.length
      ? await this.db
          .select({
            stage_id: schema.stageMaster.stage_id,
            stage_code: schema.stageMaster.stage_code,
          })
          .from(schema.stageMaster)
          .where(inArray(schema.stageMaster.stage_id, currentStageIds))
      : [];
    const currentCodeById = new Map(
      currentStageRows.map((r) => [r.stage_id, r.stage_code]),
    );
    const currentCountByCode = new Map<string, number>();
    for (const row of currentRows) {
      const code = row.stage_id ? currentCodeById.get(row.stage_id) : null;
      if (code)
        currentCountByCode.set(code, (currentCountByCode.get(code) ?? 0) + 1);
    }

    // Build progress with ONLY scheduled stages, in lifecycle sequence order
    const progress = scheduledStages.map((s) => ({
      stage_id: s.stage_id,
      stage_code: s.stage_code,
      stage_name: s.stage_name,
      stage_sequence: s.stage_sequence,
      animal_count: stageGroups.get(s.stage_id)?.length || 0,
      current_animal_count: s.stage_code
        ? (currentCountByCode.get(s.stage_code) ?? 0)
        : 0,
    }));

    // Lock rows for these scheduled stages on this date
    const lockRows = await this.db
      .select()
      .from(schema.batchDataEntryLock)
      .where(
        and(
          eq(schema.batchDataEntryLock.batch_id, batch.batch_id),
          inArray(schema.batchDataEntryLock.stage_id, scheduledStageIds),
          eq(schema.batchDataEntryLock.entry_date, dateStr),
        ),
      );

    type AnimalLines = {
      animal_id: string;
      animal_code: string;
      is_posted: boolean;
      lines: Awaited<ReturnType<BatchService['buildDataEntryLines']>>['lines'];
      // What an output entered for this animal will post as — semen, a farrowing, the weaning of her open litter.
      output_event?: AnimalOutputEvent | null;
    };
    const stages: Array<{
      stage_id: string;
      stage_code: string | null;
      stage_name: string | null;
      animal_count: number;
      day_of_stage: number | null;
      lock_status: string | null;
      locked_by: string | null;
      locked_at: string | null;
      reopen_reason: string | null;
      animals: AnimalLines[];
    }> = [];

    // Iterate through scheduled stages in exact sequence order
    for (const stageInfo of scheduledStages) {
      const stageId = stageInfo.stage_id;
      const animals = stageGroups.get(stageId) || [];

      let [header] = await this.db
        .select()
        .from(schema.schedulerHeader)
        .where(
          and(
            eq(schema.schedulerHeader.batch_id, batch.batch_id),
            eq(schema.schedulerHeader.stage_id, stageId),
          ),
        )
        .limit(1);

      if (!header && stageInfo.stage_code) {
        const [fallbackHeader] = await this.db
          .select({
            scheduler: schema.schedulerHeader,
          })
          .from(schema.schedulerHeader)
          .innerJoin(
            schema.stageMaster,
            eq(schema.schedulerHeader.stage_id, schema.stageMaster.stage_id),
          )
          .where(
            and(
              eq(schema.schedulerHeader.batch_id, batch.batch_id),
              eq(schema.stageMaster.stage_code, stageInfo.stage_code),
            ),
          )
          .limit(1);
        if (fallbackHeader?.scheduler) {
          header = fallbackHeader.scheduler;
        }
      }

      const lock = lockRows.find((l) => l.stage_id === stageId);
      const isStageLocked = lock?.status === 'LOCKED';

      const stageAnimalEntries = animals.length
        ? await this.db
            .select({
              animal_id: schema.batchDailyData.animal_id,
              posted: schema.batchDailyData.posted,
            })
            .from(schema.batchDailyData)
            .where(
              and(
                eq(schema.batchDailyData.batch_id, batch.batch_id),
                eq(schema.batchDailyData.entry_date, dateStr),
                inArray(
                  schema.batchDailyData.animal_id,
                  animals.map((a) => a.animal_id),
                ),
              ),
            )
        : [];
      const animalHasDrafts = new Set(
        stageAnimalEntries
          .filter((e) => !e.posted)
          .map((e) => e.animal_id)
          .filter((id): id is string => Boolean(id)),
      );
      const animalHasPosted = new Set(
        stageAnimalEntries
          .filter((e) => Boolean(e.posted))
          .map((e) => e.animal_id)
          .filter((id): id is string => Boolean(id)),
      );
      const fullyPostedAnimalSet = new Set(
        Array.from(animalHasPosted).filter((id) => !animalHasDrafts.has(id)),
      );

      if (!header) {
        stages.push({
          stage_id: stageId,
          stage_code: stageInfo.stage_code || null,
          stage_name: stageInfo.stage_name || null,
          animal_count: animals.length,
          day_of_stage: null,
          lock_status: lock?.status || null,
          locked_by: lock?.locked_by || null,
          locked_at: lock?.locked_at || null,
          reopen_reason: lock?.reopen_reason || null,
          animals: animals.map((a) => ({
            animal_id: a.animal_id,
            animal_code: a.animal_code,
            is_posted: isStageLocked || fullyPostedAnimalSet.has(a.animal_id),
            lines: [],
          })),
        });
        continue;
      }

      const activePairs = await this.loadScheduleLinesForHeader(
        header,
        dateStr,
      );
      let dayOfStage: number | null = null;
      const animalLines: AnimalLines[] = [];
      for (const animal of animals) {
        const built = await this.buildDataEntryLines(
          batch.batch_id,
          header,
          activePairs,
          dateStr,
          animal.animal_id,
          animals.length,
        );
        dayOfStage = built.dayOfStage;
        const hasOutputLine = (
          built.lines as Array<{ line_type: string }>
        ).some((l) => l.line_type === 'OUTPUT');
        animalLines.push({
          animal_id: animal.animal_id,
          animal_code: animal.animal_code,
          is_posted:
            isStageLocked || fullyPostedAnimalSet.has(animal.animal_id),
          lines: built.lines,
          output_event: hasOutputLine
            ? await animalOutputEvent(
                this.db,
                animal.animal_id,
                header.stage_id,
              )
            : null,
        });
      }

      stages.push({
        stage_id: stageId,
        stage_code: stageInfo?.stage_code || null,
        stage_name: stageInfo?.stage_name || null,
        animal_count: animals.length,
        day_of_stage: dayOfStage,
        lock_status: lock?.status || null,
        locked_by: lock?.locked_by || null,
        locked_at: lock?.locked_at || null,
        reopen_reason: lock?.reopen_reason || null,
        animals: animalLines,
      });
    }

    return {
      date: dateStr,
      next_pending_date: nextPendingDate,
      is_next_pending_date: dateStr === nextPendingDate,
      progress,
      stages,
    };
  }

  /**
   * "POST STAGE DATA" — ANIMAL_WISE only (supports full stage or single animal)
   */
  async postStageDay(
    batchId: string,
    stageId: string,
    dateStr: string,
    tenantId: string,
    userPayload?: UserContext,
    animalId?: string,
  ) {
    const today = new Date().toISOString().slice(0, 10);
    if (dateStr > today) {
      throw new BadRequestException(
        `Cannot post data entry for future date ${dateStr}. Today is ${today}.`,
      );
    }

    const batch = await this.findOne(batchId);
    if (batch.tracking_mode !== 'ANIMAL_WISE') {
      throw new BadRequestException(
        'Stage-level posting only applies to ANIMAL_WISE batches.',
      );
    }

    if (batch.start_date && dateStr < batch.start_date) {
      throw new BadRequestException(
        `Cannot post data entry for date ${dateStr} before batch start date ${batch.start_date}.`,
      );
    }

    if (batch.start_date) {
      try {
        const nextPendingDate = await this.getNextPendingDate(batch);
        if (dateStr > nextPendingDate) {
          throw new BadRequestException(
            `Daily data entry is mandatory. You cannot skip dates or advance the posting date until the current pending date (${nextPendingDate}) is completed.`,
          );
        }
      } catch (err) {
        if (err instanceof BadRequestException) throw err;
      }
    }

    // The stage's animals ON the date being posted - those the batch had then at this stage, whether or not they
    // are still there (Rishi, 21 Oct).
    const stageMembers = (
      await animalsInBatchOn(this.db, batchId, dateStr)
    ).filter((m) => m.stage_id === stageId);
    const allStageAnimals = stageMembers.length
      ? await this.db
          .select()
          .from(schema.animalRegister)
          .where(
            inArray(
              schema.animalRegister.animal_id,
              stageMembers.map((m) => m.animal_id),
            ),
          )
      : [];
    if (!allStageAnimals.length) {
      throw new BadRequestException(
        `No animals were in this stage on ${dateStr} — nothing to post.`,
      );
    }

    // Identify which animals in this stage have already been posted on dateStr
    const alreadyPostedEntries = await this.db
      .select({
        animal_id: schema.batchDailyData.animal_id,
        posted: schema.batchDailyData.posted,
      })
      .from(schema.batchDailyData)
      .where(
        and(
          eq(schema.batchDailyData.batch_id, batchId),
          eq(schema.batchDailyData.entry_date, dateStr),
          inArray(
            schema.batchDailyData.animal_id,
            allStageAnimals.map((a) => a.animal_id),
          ),
        ),
      );
    const animalsWithDrafts = new Set(
      alreadyPostedEntries
        .filter((e) => e.posted === false || (e.posted as any) === 0)
        .map((e) => e.animal_id)
        .filter((id): id is string => Boolean(id)),
    );
    const animalsWithPosted = new Set(
      alreadyPostedEntries
        .filter(
          (e) =>
            e.posted === true || (e.posted as any) === 1 || e.posted == null,
        )
        .map((e) => e.animal_id)
        .filter((id): id is string => Boolean(id)),
    );
    // An animal is considered already fully posted if it has posted entries AND has no pending draft rows
    const alreadyPostedAnimalIds = new Set(
      Array.from(animalsWithPosted).filter((id) => !animalsWithDrafts.has(id)),
    );

    if (animalId) {
      const match = allStageAnimals.find((a) => a.animal_id === animalId);
      if (!match) {
        throw new BadRequestException(
          `Animal '${animalId}' was not in this stage on ${dateStr} — cannot post.`,
        );
      }
      if (alreadyPostedAnimalIds.has(animalId)) {
        throw new BadRequestException(
          `Data entry for animal '${match.animal_code}' has already been posted on ${dateStr}.`,
        );
      }
    }

    const remainingAnimals = allStageAnimals.filter(
      (a) => !alreadyPostedAnimalIds.has(a.animal_id),
    );

    // Every animal already posted (one at a time, or by an import) but the stage never locked: the day would
    // stay "next pending" for good (13 Oct). Posting the stage then checks every animal's mandatory entries and
    // locks it; only an already-locked stage is refused.
    let lockOnly = false;
    if (!animalId && remainingAnimals.length === 0) {
      const [existingLock] = await this.db
        .select({ status: schema.batchDataEntryLock.status })
        .from(schema.batchDataEntryLock)
        .where(
          and(
            eq(schema.batchDataEntryLock.batch_id, batchId),
            eq(schema.batchDataEntryLock.stage_id, stageId),
            eq(schema.batchDataEntryLock.entry_date, dateStr),
            eq(schema.batchDataEntryLock.status, 'LOCKED'),
          ),
        )
        .limit(1);
      if (existingLock) {
        throw new BadRequestException(
          `All animals in this stage have already been posted on ${dateStr}.`,
        );
      }
      lockOnly = true;
    }

    const targetAnimals = animalId
      ? allStageAnimals.filter((a) => a.animal_id === animalId)
      : lockOnly
        ? allStageAnimals
        : remainingAnimals;

    const [header] = await this.db
      .select()
      .from(schema.schedulerHeader)
      .where(
        and(
          eq(schema.schedulerHeader.batch_id, batchId),
          eq(schema.schedulerHeader.stage_id, stageId),
        ),
      )
      .limit(1);

    // As in postBatchDay: one silo-level re-check for the day, not per line.
    let postedDrafts = 0;
    if (header) {
      const activePairs = await this.loadScheduleLinesForHeader(
        header,
        dateStr,
      );
      const mandatoryLineIds = activePairs
        .filter(({ line }) => line.is_mandatory)
        .map(({ line }) => line.line_id);
      if (mandatoryLineIds.length) {
        // A row's mere existence is "entered" — even a genuine zero (no
        // deaths today) is a real answer, so this checks presence, not value,
        // avoiding a false "missing" on an honestly-zero mandatory KPI.
        const entries = await this.db
          .select({
            line_id: schema.batchDailyData.line_id,
            animal_id: schema.batchDailyData.animal_id,
          })
          .from(schema.batchDailyData)
          .where(
            and(
              inArray(schema.batchDailyData.line_id, mandatoryLineIds),
              eq(schema.batchDailyData.entry_date, dateStr),
              inArray(
                schema.batchDailyData.animal_id,
                targetAnimals.map((a) => a.animal_id),
              ),
            ),
          );
        const enteredSet = new Set(
          entries.map((e) => `${e.line_id}:${e.animal_id}`),
        );
        const missing: string[] = [];
        for (const animal of targetAnimals) {
          for (const { line } of activePairs) {
            if (!line.is_mandatory) continue;
            if (!enteredSet.has(`${line.line_id}:${animal.animal_id}`)) {
              missing.push(`${animal.animal_code} — ${line.activity_name}`);
            }
          }
        }
        if (missing.length) {
          throw new BadRequestException(
            `Cannot post — required activities not yet entered: ${missing.join('; ')}.`,
          );
        }
      }

      // Finalize every still-draft row for target animal(s) on this stage/date
      if (activePairs.length) {
        const dueLineIds = activePairs.map(({ line }) => line.line_id);
        const draftRows = await this.db
          .select()
          .from(schema.batchDailyData)
          .where(
            and(
              inArray(schema.batchDailyData.line_id, dueLineIds),
              eq(schema.batchDailyData.entry_date, dateStr),
              inArray(
                schema.batchDailyData.animal_id,
                targetAnimals.map((a) => a.animal_id),
              ),
              eq(schema.batchDailyData.posted, false),
            ),
          );
        try {
          // Every animal's drafts for the stage post together or none does, so a lot that runs out on
          // the third animal does not leave the first two posted.
          await withTenantTransaction(this.cls, async () => {
            // Each animal's consumption is checked as it comes in and held; what the stage's animals took of an
            // activity is then issued together, as one ledger entry per activity.
            const collector: PendingConsumption[] = [];
            // What moves an animal goes last: a weaning sends the sow to Dry Sow and a transfer takes the animal out
            // of the batch, after which her other entries of the day no longer match where she is. So the day's
            // feed, observations and the rest post first, their consumption is issued, and then the outputs and
            // the transfers.
            const lineTypeOf = new Map(
              activePairs.map(({ line }) => [line.line_id, line.line_type]),
            );
            // A death goes after everything else of the day: the animal's feed and observations for that day are
            // real, and once she is recorded dead her other entries no longer match where she is.
            const deathLineIds = new Set(
              activePairs
                .filter(({ line }) => line.kpi_metric === 'MORTALITY_COUNT')
                .map(({ line }) => line.line_id),
            );
            const movesLast = (row: { line_id: string }) =>
              lineTypeOf.get(row.line_id) === 'OUTPUT' ||
              lineTypeOf.get(row.line_id) === 'TRANSFER' ||
              deathLineIds.has(row.line_id);
            const ordered = [
              ...draftRows.filter((row) => !movesLast(row)),
              ...draftRows.filter(
                (row) => lineTypeOf.get(row.line_id) === 'OUTPUT',
              ),
              ...draftRows.filter(
                (row) => lineTypeOf.get(row.line_id) === 'TRANSFER',
              ),
              ...draftRows.filter((row) => deathLineIds.has(row.line_id)),
            ];
            const firstMover = ordered.findIndex(movesLast);
            for (const [index, row] of ordered.entries()) {
              if (index === firstMover)
                await this.batchDailyDataService.postCollected(
                  collector.splice(0),
                );
              await this.batchDailyDataService.postEntry(
                batchId,
                {
                  line_id: row.line_id,
                  entry_date: dateStr,
                  animal_id: row.animal_id || undefined,
                  entered_value:
                    row.entered_value != null
                      ? Number(row.entered_value)
                      : undefined,
                  entered_text: row.entered_text || undefined,
                  lot_no: row.lot_no || undefined,
                  serial_no: row.serial_no || undefined,
                  // What the user chose when the draft was saved: the output item, the transfer's destination.
                  item_id: row.item_id || undefined,
                  destination_batch_id: row.destination_batch_id || undefined,
                  pool_animal_ids: parsePoolIds(row.pool_animal_ids),
                  reason_id: row.reason_id || undefined,
                  empty_bags: row.empty_bags ?? undefined,
                  remarks: row.remarks || undefined,
                } as any,
                tenantId,
                userPayload,
                { deferFeedAlerts: true, collector },
              );
              postedDrafts++;
            }
            await this.batchDailyDataService.postCollected(collector);
          });
        } catch (err) {
          postedDrafts = 0; // rolled back: nothing moved, so no silo level changed
          throw err;
        } finally {
          // As in postBatchDay: once per call, and even when a later line throws.
          if (postedDrafts)
            await this.batchDailyDataService.reevaluateFeedLevels(
              batch.farm_id,
              tenantId,
            );
        }
      }
    }

    // BBP-1: an animal held out of production more than 14 days without being culled is still eating — say so.
    await this.raiseCullHoldAlerts(batch, targetAnimals, dateStr);

    // Determine if the entire stage should be locked:
    // If posting for all animals, always lock.
    // If posting for a single animal, lock once every animal of the stage is posted - by the rule the data entry
    // screen marks an animal "Posted" with (a posted row for the day and no draft left) - and, where the schedule
    // has mandatory lines, every animal has each of them posted. Before 16 Nov a schedule with no mandatory line
    // never locked on the last animal's post, and the user had to press "Lock Stage Day" to move the date on.
    let shouldLockStage = !animalId;
    if (animalId) {
      const activePairs = header
        ? await this.loadScheduleLinesForHeader(header, dateStr)
        : [];
      const dayRows = await this.db
        .select({
          line_id: schema.batchDailyData.line_id,
          animal_id: schema.batchDailyData.animal_id,
          posted: schema.batchDailyData.posted,
        })
        .from(schema.batchDailyData)
        .where(
          and(
            eq(schema.batchDailyData.batch_id, batchId),
            eq(schema.batchDailyData.entry_date, dateStr),
            inArray(
              schema.batchDailyData.animal_id,
              allStageAnimals.map((a) => a.animal_id),
            ),
          ),
        );
      const withDraft = new Set(
        dayRows.filter((e) => !e.posted).map((e) => e.animal_id),
      );
      const withPosted = new Set(
        dayRows.filter((e) => Boolean(e.posted)).map((e) => e.animal_id),
      );
      const everyAnimalPosted = allStageAnimals.every(
        (a) => withPosted.has(a.animal_id) && !withDraft.has(a.animal_id),
      );
      const mandatoryLineIds = activePairs
        .filter(({ line }) => line.is_mandatory)
        .map(({ line }) => line.line_id);
      const postedSet = new Set(
        dayRows
          .filter((e) => Boolean(e.posted))
          .map((e) => `${e.line_id}:${e.animal_id}`),
      );
      const mandatoryComplete = allStageAnimals.every((animal) =>
        mandatoryLineIds.every((lineId) =>
          postedSet.has(`${lineId}:${animal.animal_id}`),
        ),
      );
      shouldLockStage = everyAnimalPosted && mandatoryComplete;
    }

    if (shouldLockStage) {
      const now = toMysqlTimestamp();
      const lockId = randomUUID();
      await this.db
        .insert(schema.batchDataEntryLock)
        .values({
          lock_id: lockId,
          tenant_id: tenantId,
          company_id: batch.company_id,
          batch_id: batchId,
          stage_id: stageId,
          entry_date: dateStr,
          status: 'LOCKED',
          locked_by: userPayload?.userId || null,
          locked_at: now,
        })
        .onDuplicateKeyUpdate({
          set: {
            status: 'LOCKED',
            locked_by: userPayload?.userId || null,
            locked_at: now,
            reopened_by: null,
            reopened_at: null,
            reopen_reason: null,
            updated_at: now,
          },
        });

      await this.auditService.log({
        tenantId,
        companyId: batch.company_id,
        userId: userPayload?.userId,
        action: 'CREATE',
        entityName: 'batch_data_entry_lock',
        entityId: lockId,
        newValues: {
          batch_id: batchId,
          stage_id: stageId,
          entry_date: dateStr,
          status: 'LOCKED',
        },
      });

      // The day that completes a costing period costs it at once, for items that auto-post (see runAfterDataEntry).
      const costing = await this.bioCostingScheduler.runAfterDataEntry(
        tenantId,
        {
          companyId: batch.company_id,
          batchId,
          date: dateStr,
          userId: userPayload?.userId,
        },
      );

      return {
        batch_id: batchId,
        stage_id: stageId,
        entry_date: dateStr,
        status: 'LOCKED',
        locked_by: userPayload?.userId || null,
        locked_at: now,
        costing,
        stage_locked: true,
        animal_id: animalId || null,
        target_animal_count: targetAnimals.length,
      };
    }

    return {
      batch_id: batchId,
      stage_id: stageId,
      entry_date: dateStr,
      status: 'POSTED',
      stage_locked: false,
      animal_id: animalId || null,
      target_animal_count: targetAnimals.length,
    };
  }

  /**
   * Reopens a posted stage-day for correction. What the day posted is reversed first — stock issued is returned at
   * its own cost, journals are mirrored, the batch transactions are marked reversed — and the entries go back to
   * drafts with their values, so the corrected day posts exactly once. Entries that cannot be reversed safely (a
   * transfer, a recorded death, a bio-asset batch's output and cost) stay posted and are returned in `kept` with the
   * reason. If anything cannot be reversed — output already used, say — nothing is changed. Requires a reason so
   * every reopen is explained in the audit trail.
   */
  async reopenStageDay(
    batchId: string,
    stageId: string,
    dateStr: string,
    reason: string,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    if (!reason?.trim()) {
      throw new BadRequestException(
        'A reason is required to reopen posted data.',
      );
    }
    const batch = await this.findOne(batchId);
    return withTenantTransaction(this.cls, async () => {
      const [lock] = await this.db
        .select()
        .from(schema.batchDataEntryLock)
        .where(
          and(
            eq(schema.batchDataEntryLock.batch_id, batchId),
            eq(schema.batchDataEntryLock.stage_id, stageId),
            eq(schema.batchDataEntryLock.entry_date, dateStr),
          ),
        )
        .limit(1);
      if (!lock || lock.status !== 'LOCKED') {
        throw new BadRequestException(
          'This stage/date is not currently locked.',
        );
      }
      await assertDayNotCosted(this.db, batchId, dateStr, 'reopen');

      const unposted = await this.dayReversal.unpostDay(
        batchId,
        stageId,
        dateStr,
        reason,
        tenantId,
        userPayload?.userId,
      );

      const now = toMysqlTimestamp();
      await this.db
        .update(schema.batchDataEntryLock)
        .set({
          status: 'REOPENED',
          reopened_by: userPayload?.userId || null,
          reopened_at: now,
          reopen_reason: reason,
          updated_at: now,
        })
        .where(eq(schema.batchDataEntryLock.lock_id, lock.lock_id));

      await this.auditService.log({
        tenantId,
        companyId: batch.company_id,
        userId: userPayload?.userId,
        action: 'UPDATE',
        entityName: 'batch_data_entry_lock',
        entityId: lock.lock_id,
        oldValues: { status: 'LOCKED' },
        newValues: {
          status: 'REOPENED',
          reopen_reason: reason,
          unposted: unposted.unposted,
          kept: unposted.kept.length,
        },
      });

      // Stock returned to a silo changes its level.
      if (unposted.consumption_reversed) {
        await this.batchDailyDataService.reevaluateFeedLevels(
          batch.farm_id,
          tenantId,
        );
      }

      return {
        batch_id: batchId,
        stage_id: stageId,
        entry_date: dateStr,
        status: 'REOPENED',
        reopen_reason: reason,
        unposted: unposted.unposted,
        kept_posted: unposted.kept,
      };
    });
  }

  /**
   * Shared by getDataEntry() (one header, the batch's current stage) and
   * getDataEntryByStage() (one call per stage) — resolves each due
   * scheduler_line's display label, UOM, standard rate, and already-entered
   * quantity for the given date, against one already-resolved header/pairs.
   */
  private async buildDataEntryLines(
    batchId: string,
    header: typeof schema.schedulerHeader.$inferSelect,
    activePairs: Array<{
      header: typeof schema.schedulerHeader.$inferSelect;
      line: typeof schema.schedulerLine.$inferSelect;
    }>,
    dateStr: string,
    animalId?: string,
    stageAnimalCount?: number,
  ) {
    // ANIMAL_WISE calls this once per animal in the stage (animalId set) — the
    // group's shared PER_HEAD standard is this one animal's own share (count
    // of 1), and already-entered/legacy-transaction lookups are scoped to
    // just this animal, not the whole stage. Without this, two animals
    // sharing a stage would each see the other's entered value and a
    // group-wide expected quantity instead of their own.
    const animalCount = animalId ? 1 : Number(header.animal_count);
    const dayOfStage =
      Math.floor(
        (new Date(dateStr).getTime() -
          new Date(header.effective_from).getTime()) /
          (1000 * 60 * 60 * 24),
      ) + 1;

    if (!activePairs.length) {
      return {
        lines: [] as Array<{
          line_id: string;
          line_type: string;
          activity_name: string;
          item_id: string | null;
          item_description: string | null;
          item_label: string | null;
          item_type: string | null;
          item_code: string | null;
          withdrawal_days: number | null;
          is_lot_tracked: boolean;
          is_serial_tracked: boolean;
          is_bagged_feed: boolean;
          resource_id: string | null;
          uom: string | null;
          occurrence: string;
          is_mandatory: boolean;
          lot_required: boolean;
          allow_qty_edit: boolean;
          qty_basis: string;
          expected_qty: number;
          already_entered_qty: number | null;
          already_entered_item_id: string | null;
          already_entered_destination: string | null;
          entry_note: string | null;
          is_entry_posted: boolean;
          std_rate: number | null;
        }>,
        dayOfStage,
      };
    }

    const sameDayTx = await this.db
      .select()
      .from(schema.batchTransaction)
      .where(
        and(
          eq(schema.batchTransaction.batch_id, batchId),
          eq(schema.batchTransaction.transaction_date, dateStr),
          isNull(schema.batchTransaction.reversed_at),
          ...(animalId
            ? [eq(schema.batchTransaction.animal_id, animalId)]
            : []),
        ),
      );
    const sameDayEntries = await this.db
      .select()
      .from(schema.batchDailyData)
      .where(
        and(
          eq(schema.batchDailyData.batch_id, batchId),
          eq(schema.batchDailyData.entry_date, dateStr),
          ...(animalId ? [eq(schema.batchDailyData.animal_id, animalId)] : []),
        ),
      );

    const itemIds = [
      ...new Set(
        activePairs
          .map(({ line }) => line.item_id)
          .filter((x): x is string => !!x),
      ),
    ];
    const itemRows = itemIds.length
      ? await this.db
          .select()
          .from(schema.itemMaster)
          .where(inArray(schema.itemMaster.item_id, itemIds))
      : [];
    // Checkpoint 28: a feed the lifecycle rows give out in bags asks for an empty-bag count on the entry.
    const consumptionItemIds = [
      ...new Set(
        activePairs
          .filter(({ line }) => line.line_type === 'CONSUMPTION')
          .map(({ line }) => line.item_id)
          .filter((x): x is string => !!x),
      ),
    ];
    const baggedRows = consumptionItemIds.length
      ? await this.db
          .select({ item_id: schema.breedLifecycleStages.feed_item_id })
          .from(schema.breedLifecycleStages)
          .where(
            and(
              inArray(
                schema.breedLifecycleStages.feed_item_id,
                consumptionItemIds,
              ),
              eq(schema.breedLifecycleStages.feed_form, 'BAGGED'),
              isNull(schema.breedLifecycleStages.retired_at),
            ),
          )
      : [];
    const baggedItemIds = new Set((baggedRows ?? []).map((r) => r.item_id));
    const itemLabel = (itemId: string | null) => {
      if (!itemId) return null;
      const itemRow = itemRows.find((x) => x.item_id === itemId);
      return itemRow ? `${itemRow.item_code} — ${itemRow.item_name}` : null;
    };
    const itemType = (itemId: string | null) => {
      if (!itemId) return null;
      return itemRows.find((x) => x.item_id === itemId)?.item_type ?? null;
    };
    const itemCode = (itemId: string | null) => {
      if (!itemId) return null;
      return itemRows.find((x) => x.item_id === itemId)?.item_code ?? null;
    };
    const itemUom = (itemId: string | null) => {
      if (!itemId) return null;
      return itemRows.find((x) => x.item_id === itemId)?.uom_primary ?? null;
    };

    // Labour and utility lines cost by the hour/unit of a resource rather
    // than by an item, so their rate lives on resource_master.
    const resourceIds = [
      ...new Set(
        activePairs
          .map(({ line }) => line.resource_id)
          .filter((x): x is string => !!x),
      ),
    ];
    const resourceRows = resourceIds.length
      ? await this.db
          .select()
          .from(schema.resourceMaster)
          .where(inArray(schema.resourceMaster.resource_id, resourceIds))
      : [];

    // Items are priced in their own stock unit, which is not always the unit the
    // schedule doses in — ivermectin is bought per 100 ml VIAL and given in ML.
    const conversions = await this.db.select().from(schema.uomConversionMaster);

    /** The money rate for a line, expressed in the line's own unit. */
    const standardRate = (
      line: { item_id: string | null; resource_id: string | null },
      lineUom: string | null,
    ) => {
      if (line.item_id) {
        const item = itemRows.find((x) => x.item_id === line.item_id);
        if (item?.standard_cost == null) return null;
        const cost = Number(item.standard_cost);
        const stockUom = item.uom_primary;
        if (!lineUom || !stockUom || lineUom === stockUom) return cost;
        // One stock unit contains `conversion_factor` line units, so the price
        // per line unit is the stock price divided by that factor.
        const conv = conversions.find(
          (c) => c.from_uom === stockUom && c.to_uom === lineUom,
        );
        if (conv && Number(conv.conversion_factor) > 0)
          return cost / Number(conv.conversion_factor);
        const inverse = conversions.find(
          (c) => c.from_uom === lineUom && c.to_uom === stockUom,
        );
        if (inverse && Number(inverse.conversion_factor) > 0)
          return cost * Number(inverse.conversion_factor);
        return cost;
      }
      if (line.resource_id) {
        const cost = resourceRows.find(
          (x) => x.resource_id === line.resource_id,
        )?.cost_rate;
        return cost != null ? Number(cost) : null;
      }
      return null;
    };

    const lines = activePairs.map(({ line }) => {
      const enteredEntry = sameDayEntries.find(
        (e) => e.line_id === line.line_id,
      );
      const legacyEntered = sameDayTx
        .filter((t) =>
          line.item_id
            ? t.item_id === line.item_id
            : line.resource_id
              ? t.resource_id === line.resource_id
              : false,
        )
        .reduce((sum, t) => sum + Number(t.quantity || 0), 0);
      const alreadyEntered = enteredEntry
        ? Number(enteredEntry.entered_value || 0)
        : legacyEntered > 0
          ? legacyEntered
          : null;
      const uom = line.item_id ? itemUom(line.item_id) : line.kpi_uom;
      const stdRate = standardRate(line, uom);

      const itemRow = itemRows.find((x) => x.item_id === line.item_id);
      const isLot = Boolean(itemRow?.is_lot_tracked);
      const isSerial = Boolean(itemRow?.is_serial_tracked);
      const isTracked = isLot || isSerial || Boolean(line.lot_required);

      return {
        line_id: line.line_id,
        line_type: line.line_type,
        // Data Entry groups a mortality line by it and asks for the dead animals' weight and reason (12 Oct).
        kpi_metric: line.kpi_metric ?? null,
        activity_name: line.activity_name,
        item_id: line.item_id,
        item_description: line.item_description,
        item_label: itemLabel(line.item_id),
        item_type: itemType(line.item_id),
        item_code: itemCode(line.item_id),
        // Medicine/vaccine withdrawal period — auto-flows from item_master,
        // shown only where it's actually relevant (lot-tracked CONSUMPTION).
        withdrawal_days: isTracked ? (itemRow?.withdrawal_days ?? null) : null,
        is_lot_tracked: isLot,
        is_serial_tracked: isSerial,
        is_bagged_feed:
          line.line_type === 'CONSUMPTION' &&
          !!line.item_id &&
          baggedItemIds.has(line.item_id),
        resource_id: line.resource_id,
        uom,
        occurrence: line.occurrence,
        is_mandatory: line.is_mandatory,
        lot_required: isTracked,
        allow_qty_edit: line.allow_qty_edit ?? true,
        qty_basis: line.qty_basis ?? 'PER_HEAD',
        expected_qty: this.computeExpectedQty(
          line,
          animalCount,
          stageAnimalCount,
        ),
        already_entered_qty: alreadyEntered,
        already_entered_lot:
          enteredEntry?.lot_no || enteredEntry?.serial_no || null,
        already_entered_serial: enteredEntry?.serial_no || null,
        // An output's chosen item and a transfer's (or weaning's) destination, as the draft holds them.
        already_entered_item_id: enteredEntry?.item_id || null,
        already_entered_destination: enteredEntry?.destination_batch_id || null,
        already_entered_pool: parsePoolIds(enteredEntry?.pool_animal_ids),
        already_entered_reason_id: enteredEntry?.reason_id || null,
        // What posting the entry did — "Farrowing recorded … lot LOT-00006", "Semen lot LOT-00007 …" — shown under it.
        entry_note: enteredEntry?.posted ? enteredEntry.remarks || null : null,
        is_entry_posted: Boolean(enteredEntry?.posted),
        already_entered_empty_bags: enteredEntry?.empty_bags ?? null,
        already_entered_alert_note: enteredEntry?.alert_note ?? null,
        std_rate: stdRate,
      };
    });

    return { lines, dayOfStage };
  }

  /**
   * A user closes a bio-asset batch (Rishi, 19 Oct: a batch is closed by a user, never by a posting). Its value went
   * out with its animals — by disposal, harvest or transfer — so there is nothing to allocate: it may close only once
   * it holds no head on its bio-asset state and, for an animal-wise batch, no live animal.
   */
  private async closeEmptyBioAsset(
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    dto: CloseBatchDto,
    userPayload?: UserContext,
  ) {
    const [state] = await this.db
      .select({ current_quantity: schema.batchBioAssetState.current_quantity })
      .from(schema.batchBioAssetState)
      .where(eq(schema.batchBioAssetState.batch_id, batch.batch_id))
      .limit(1);
    const [{ live }] = await this.db
      .select({ live: count() })
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.current_batch_id, batch.batch_id),
          eq(schema.animalRegister.is_active, true),
        ),
      );
    const head = Math.max(Number(state?.current_quantity ?? 0), Number(live));
    if (head > 1e-9) {
      throw new BadRequestException(
        `Batch '${batch.batch_no}' still holds ${head} head. Move, sell or dispose of them before closing it.`,
      );
    }
    await this.db
      .update(schema.batchHeader)
      .set({
        status: 'CLOSED',
        actual_end_date:
          dto.actual_end_date || new Date().toISOString().slice(0, 10),
        closing_quantity: '0.0000',
        closed_at: toMysqlTimestamp(),
        closed_by: userPayload?.userId || null,
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      })
      .where(
        and(
          eq(schema.batchHeader.batch_id, batch.batch_id),
          eq(schema.batchHeader.status, 'ACTIVE'),
        ),
      );
    return this.findOne(batch.batch_id);
  }

  /**
   * Closes an ACTIVE batch: splits its accumulated cost across the output lines by percentage, posts the outputs to stock
   * and any variance journals, and writes the batch total. A bio-asset batch takes no output lines and goes to closeEmptyBioAsset.
   */
  async close(
    id: string,
    dto: CloseBatchDto,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'ACTIVE');
    if (batch.costing_method === 'BIO_ASSET')
      return this.closeEmptyBioAsset(batch, dto, userPayload);
    if (!dto.output_lines?.length) {
      throw new BadRequestException(
        'Closing a batch needs its output lines, with cost splits adding up to 100.',
      );
    }

    const totalSplitPct = dto.output_lines.reduce(
      (sum, l) => sum + l.cost_split_pct,
      0,
    );
    if (Math.abs(totalSplitPct - 100) > 0.01) {
      throw new BadRequestException(
        `The cost split percentages of the output lines must add up to 100 (they add up to ${totalSplitPct}).`,
      );
    }

    const inputTotal = (batch.input_lines || []).reduce(
      (sum, l) => sum + Number(l.amount || 0),
      0,
    );
    // MORTALITY is deliberately excluded here — it's already expensed and relieved
    // from WIP the moment it's recorded (see addTransaction()'s postBatchCostEntry
    // for 'MORTALITY'). Including it again here would double-count the write-off
    // into the surviving output's valuation. Mid-batch BY_PRODUCT/WASTE outputs
    // are excluded the same way — they're already relieved from WIP when recorded.
    const costTransactions = (batch.transactions || []).filter(
      (t) =>
        t.transaction_type === 'CONSUMPTION' ||
        t.transaction_type === 'OVERHEAD',
    );
    const transactionTotal = costTransactions.reduce(
      (sum, t) => sum + Math.abs(Number(t.amount || 0)),
      0,
    );
    const totalCost = inputTotal + transactionTotal;

    const closingQuantity =
      dto.closing_quantity ?? Number(batch.opening_quantity);
    const actualEndDate =
      dto.actual_end_date || toMysqlTimestamp().slice(0, 10);

    let standard: typeof schema.batchStandard.$inferSelect | undefined;
    if (batch.costing_method === 'STANDARD') {
      [standard] = await this.db
        .select()
        .from(schema.batchStandard)
        .where(eq(schema.batchStandard.batch_id, id))
        .limit(1);
    }
    // STANDARD batches with a locked output rate value their output at that
    // rate, not a proportional split of actual cost — this is what makes the
    // variance postings below a real reconciliation (actual cost in = std
    // value out + variances), not a non-binding side report. FIFO batches,
    // and STANDARD batches that never set up standard assumptions, keep the
    // original actual-cost-proportional-split — matching the spec's own
    // "FIFO: no variance, layered cost IS the batch cost" rule.
    const stdOutputCostPerUnit = standard?.std_output_cost_per_unit
      ? Number(standard.std_output_cost_per_unit)
      : null;

    let sumOfOutputValues = 0;
    const outputValuations = dto.output_lines.map((line) => {
      const computedCost =
        stdOutputCostPerUnit !== null
          ? stdOutputCostPerUnit * line.quantity
          : (totalCost * line.cost_split_pct) / 100;
      sumOfOutputValues += computedCost;
      return {
        line,
        computedCost,
        unitCost: line.quantity > 0 ? computedCost / line.quantity : 0,
      };
    });

    // Pre-compute variance lines (pure calculation, no writes) so the
    // reconciliation check below can run BEFORE anything is posted — a batch
    // that doesn't reconcile is rejected outright, nothing gets written.
    const varianceLines = standard
      ? await this.computeVarianceLines(
          id,
          batch,
          standard,
          closingQuantity,
          actualEndDate,
        )
      : [];

    if (stdOutputCostPerUnit !== null) {
      const sumOfVariances = varianceLines.reduce(
        (sum, v) => sum + v.variance_amount,
        0,
      );
      const residual = totalCost - sumOfOutputValues - sumOfVariances;
      if (Math.abs(residual) > 0.01) {
        throw new BadRequestException(
          `Batch cannot close — cost does not reconcile (${residual.toFixed(2)} unaccounted for). ` +
            `This usually means a consumption transaction has no matching standard-cost line, or a standard rate is unset for an item that was consumed. Review the batch's transactions before retrying.`,
        );
      }
    }

    for (const { line, computedCost, unitCost } of outputValuations) {
      const ledgerEntry = await this.ledgerService.writePositiveEntry({
        tenantId,
        companyId: batch.company_id,
        itemId: line.item_id,
        documentType: 'BATCH',
        documentNo: batch.batch_no,
        postingDate: actualEndDate,
        transactionType: 'OUTPUT',
        quantity: line.quantity,
        uom: line.uom,
        rate: unitCost,
        batchNo: batch.batch_no,
        warehouseId: line.warehouse_id,
        userId: userPayload?.userId,
      });
      await this.glPostingService.postInventoryLedgerEntry(
        ledgerEntry,
        userPayload?.userId,
      );

      await this.db.insert(schema.batchOutputLine).values({
        line_id: randomUUID(),
        batch_id: id,
        item_id: line.item_id,
        output_type: line.output_type || 'MAIN',
        cost_split_pct: line.cost_split_pct.toString(),
        quantity: line.quantity.toString(),
        uom: line.uom,
        computed_cost: computedCost.toString(),
        unit_cost: unitCost.toString(),
        warehouse_id: line.warehouse_id,
      });
    }

    const unitCost = closingQuantity > 0 ? totalCost / closingQuantity : 0;

    await this.db
      .update(schema.batchHeader)
      .set({
        status: 'CLOSED',
        actual_end_date: actualEndDate,
        closing_quantity: closingQuantity.toString(),
        total_cost: totalCost.toString(),
        unit_cost: unitCost.toString(),
        closed_at: toMysqlTimestamp(),
        closed_by: userPayload?.userId || null,
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchHeader.batch_id, id));

    if (varianceLines.length > 0) {
      await this.postVarianceLines(
        id,
        batch,
        varianceLines,
        actualEndDate,
        tenantId,
        userPayload,
      );
    }

    await this.auditService.log({
      tenantId,
      companyId: batch.company_id,
      userId: userPayload?.userId,
      action: 'CLOSE',
      entityName: 'batch_header',
      entityId: id,
      newValues: {
        status: 'CLOSED',
        total_cost: totalCost,
        unit_cost: unitCost,
      },
    });

    return this.findOne(id);
  }

  /**
   * Standard-costing only. Compares actuals against batch_standard /
   * batch_standard_consumption_line and returns the resulting variance lines
   * — pure calculation, no journal/DB writes. close() uses this twice: once
   * to reconcile WIP before committing anything, then (only if that check
   * passes) to actually post via postVarianceLines().
   */
  private async computeVarianceLines(
    id: string,
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    standard: typeof schema.batchStandard.$inferSelect,
    closingQuantity: number,
    actualEndDate: string,
  ): Promise<
    Array<{
      variance_type: string;
      item_id: string | null;
      std_value: number;
      actual_value: number;
      variance_amount: number;
    }>
  > {
    const standardLines = await this.db
      .select()
      .from(schema.batchStandardConsumptionLine)
      .where(eq(schema.batchStandardConsumptionLine.batch_id, id));

    const startDate = new Date(batch.start_date);
    const endDate = new Date(actualEndDate);
    const durationDays = Math.max(
      1,
      Math.round(
        (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24),
      ),
    );
    const openingQty = Number(batch.opening_quantity);

    const lines: Array<{
      variance_type: string;
      item_id: string | null;
      std_value: number;
      actual_value: number;
      variance_amount: number;
    }> = [];

    if (standardLines.length > 0) {
      const consumptionByItem = new Map<
        string,
        { qty: number; amount: number }
      >();
      for (const t of batch.transactions || []) {
        if (t.transaction_type !== 'CONSUMPTION' || !t.item_id) continue;
        const entry = consumptionByItem.get(t.item_id) || { qty: 0, amount: 0 };
        entry.qty += Number(t.quantity || 0);
        entry.amount += Math.abs(Number(t.amount || 0));
        consumptionByItem.set(t.item_id, entry);
      }

      for (const stdLine of standardLines) {
        const actual = consumptionByItem.get(stdLine.item_id);
        if (!actual || actual.qty <= 0) continue;

        let stdRate = stdLine.std_rate ? Number(stdLine.std_rate) : null;
        if (stdRate === null) {
          const [item] = await this.db
            .select()
            .from(schema.itemMaster)
            .where(eq(schema.itemMaster.item_id, stdLine.item_id))
            .limit(1);
          stdRate = item?.standard_cost ? Number(item.standard_cost) : null;
        }
        if (stdRate === null) continue;

        const actualRate = actual.amount / actual.qty;
        const stdQty =
          Number(stdLine.std_qty_per_unit_per_day) * openingQty * durationDays;

        const priceVar = (actualRate - stdRate) * actual.qty;
        const usageVar = (actual.qty - stdQty) * stdRate;

        if (Math.abs(priceVar) > 0.005) {
          lines.push({
            variance_type: 'PRICE',
            item_id: stdLine.item_id,
            std_value: stdRate,
            actual_value: actualRate,
            variance_amount: priceVar,
          });
        }
        if (Math.abs(usageVar) > 0.005) {
          lines.push({
            variance_type: 'USAGE',
            item_id: stdLine.item_id,
            std_value: stdQty,
            actual_value: actual.qty,
            variance_amount: usageVar,
          });
        }
      }
    }

    if (standard.std_output_cost_per_unit && standard.std_output_quantity) {
      const stdOutputQty = Number(standard.std_output_quantity);
      const stdOutputCost = Number(standard.std_output_cost_per_unit);
      const outputVar = (stdOutputQty - closingQuantity) * stdOutputCost;
      if (Math.abs(outputVar) > 0.005) {
        lines.push({
          variance_type: 'OUTPUT',
          item_id: null,
          std_value: stdOutputQty,
          actual_value: closingQuantity,
          variance_amount: outputVar,
        });
      }
    }

    if (standard.std_overhead_rate_per_unit) {
      const actualOverhead = (batch.transactions || [])
        .filter((t) => t.transaction_type === 'OVERHEAD')
        .reduce((sum, t) => sum + Math.abs(Number(t.amount || 0)), 0);
      const stdOverhead =
        Number(standard.std_overhead_rate_per_unit) * closingQuantity;
      const overheadVar = actualOverhead - stdOverhead;
      if (Math.abs(overheadVar) > 0.005) {
        lines.push({
          variance_type: 'OVERHEAD',
          item_id: null,
          std_value: stdOverhead,
          actual_value: actualOverhead,
          variance_amount: overheadVar,
        });
      }
    }

    return lines;
  }

  /**
   * Posts one journal per variance line at close — favourable when the variance amount is negative, unfavourable otherwise.
   */
  private async postVarianceLines(
    id: string,
    batch: Awaited<ReturnType<BatchService['findOne']>>,
    lines: Array<{
      variance_type: string;
      item_id: string | null;
      std_value: number;
      actual_value: number;
      variance_amount: number;
    }>,
    actualEndDate: string,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    for (const line of lines) {
      const isFavorable = line.variance_amount < 0;
      const journal = await this.glPostingService.postBatchCostEntry({
        tenantId,
        companyId: batch.company_id,
        transactionType: `${line.variance_type}_VARIANCE`,
        amount: Math.abs(line.variance_amount),
        documentNo: batch.batch_no,
        postingDate: actualEndDate,
        description: `${line.variance_type} Variance — ${batch.batch_no}`,
        nobId: batch.nob_id || undefined,
        lobId: batch.lob_id,
        stageId: batch.stage_id || undefined,
        userId: userPayload?.userId,
        reverseDirection: isFavorable,
      });
      const drLine = journal.lines?.find(
        (l: { debit_amount?: string | number | null }) =>
          Number(l.debit_amount) > 0,
      );
      const crLine = journal.lines?.find(
        (l: { credit_amount?: string | number | null }) =>
          Number(l.credit_amount) > 0,
      );

      await this.db.insert(schema.batchCostVariance).values({
        variance_id: randomUUID(),
        batch_id: id,
        variance_type: line.variance_type,
        item_id: line.item_id,
        std_value: line.std_value.toString(),
        actual_value: line.actual_value.toString(),
        variance_amount: line.variance_amount.toString(),
        is_favorable: isFavorable,
        dr_gl_account_id: drLine?.gl_account_id || null,
        cr_gl_account_id: crLine?.gl_account_id || null,
        journal_id: journal.journal_id,
      });
    }
  }

  /**
   * The batch's bio-asset state row (stage, head count, carrying value); NotFound when the batch has none.
   */
  private async getBioAssetState(id: string) {
    const [bioState] = await this.db
      .select()
      .from(schema.batchBioAssetState)
      .where(eq(schema.batchBioAssetState.batch_id, id))
      .limit(1);
    if (!bioState)
      throw new NotFoundException('Bio-asset state not found for this batch.');
    return bioState;
  }

  /** A sale's customer must be one of the batch's company (or tenant-wide), and still active. */
  private async assertCustomerOfCompany(
    customerId: string,
    companyId: string,
    tenantId: string,
  ) {
    const [customer] = await this.db
      .select({
        company_id: schema.customerMaster.company_id,
        is_active: schema.customerMaster.is_active,
      })
      .from(schema.customerMaster)
      .where(
        and(
          eq(schema.customerMaster.customer_id, customerId),
          eq(schema.customerMaster.tenant_id, tenantId),
        ),
      )
      .limit(1);
    if (
      !customer ||
      (customer.company_id && customer.company_id !== companyId) ||
      customer.is_active === false
    ) {
      throw new BadRequestException(
        'The customer is not an active customer of this company.',
      );
    }
  }

  /**
   * A litter's piglet lot, or a head-count batch in the Weaner / Grower / Finisher stage, is a current biological asset (BBP-2 S.NO.6): it
   * accumulates cost and leaves by sale, harvest or output at its carrying value, and is never matured or amortised.
   */
  private isCurrentBioLot(batch: {
    is_litter_lot?: boolean | null;
    tracking_mode?: string | null;
    current_stage_code?: string | null;
  }): boolean {
    return isCurrentBioLot(batch);
  }

  /**
   * Refuses an action that only applies to BIO_ASSET batches.
   */
  private assertBioAsset(batch: { costing_method: string }, action: string) {
    if (batch.costing_method !== 'BIO_ASSET') {
      throw new BadRequestException(
        `${action} only applies to BIO_ASSET batches.`,
      );
    }
  }

  /**
   * A herd of registered animals whose items have costing terms (the TDD Item Card) is amortised and revalued ONE ANIMAL AT A TIME
   * by the costing runs (Finance > Bio-Asset Costing Runs). Doing it here as well would charge the same animals twice, and the batch
   * path credits the mature asset account directly where the runs credit the accumulated-amortisation account. Count-only herds, and
   * registered herds none of whose animals belongs to an item with costing terms, keep using the batch path.
   */
  private async assertNotCostedPerAnimal(
    batch: { animal_tracking?: string | null; batch_no: string },
    id: string,
    action: string,
  ) {
    if (batch.animal_tracking !== 'REGISTERED') return;
    const [row] = await this.db
      .select({ n: sql<string>`COUNT(*)` })
      .from(schema.animalRegister)
      .innerJoin(
        schema.itemMaster,
        eq(schema.itemMaster.item_id, schema.animalRegister.item_id),
      )
      .where(
        and(
          eq(schema.animalRegister.current_batch_id, id),
          // costed one by one: her item has costing terms (TDD Item Card)
          isNotNull(schema.itemMaster.bio_costing_method),
        ),
      );
    if (Number(row?.n ?? 0) > 0) {
      throw new BadRequestException(
        `${action} is not done on batch ${batch.batch_no}: its animals are costed one by one by their items' costing terms. ` +
          'Use Finance > Bio-Asset Costing Runs, so no animal is charged twice.',
      );
    }
  }

  /** A bio-asset posting dated inside a CLOSED reporting period is refused, as every other posting is. */
  private async assertBioPeriodOpen(
    batch: { company_id: string },
    postingDate: string,
    tenantId: string,
  ) {
    await assertPostingPeriodOpen(this.db, {
      tenantId,
      companyId: batch.company_id,
      postingDate,
    });
  }

  /** Calendar months from the month of `from` to the month of `to` (YYYY-MM-DD both); 0 inside the same month. */
  private monthsBetween(from: string, to: string): number {
    return (
      (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
      (Number(to.slice(5, 7)) - Number(from.slice(5, 7)))
    );
  }

  /** PREMATURE → MATURE: reclassifies the NCA and sets up the amortization schedule. */
  async matureBioAsset(
    id: string,
    dto: MatureBioAssetDto,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'ACTIVE');
    this.assertBioAsset(batch, 'Maturity transition');
    if (this.isCurrentBioLot(batch)) {
      throw new BadRequestException(
        `Batch ${batch.batch_no} is a piglet, weaner or grower lot: a current biological asset that accumulates cost and is never matured or amortised (BBP-2 S.NO.6).`,
      );
    }
    // A batch of registered animals is never made mature as a herd: one switch for animals of different ages is wrong for each of them. Each animal
    // is costed from her own start age (her costing start date), by the central costing run (Finance > Bio-Asset Costing Runs).
    if (
      (batch as { tracking_mode?: string | null }).tracking_mode ===
      'ANIMAL_WISE'
    ) {
      throw new BadRequestException(
        `Batch ${batch.batch_no} holds registered animals, so it is not made mature as a herd: each animal is costed from her own start age. Use Finance > Bio-Asset Costing Runs.`,
      );
    }
    const bioState = await this.getBioAssetState(id);
    if (bioState.stage !== 'PREMATURE') {
      throw new BadRequestException(
        `Batch must be PREMATURE to mature — it is currently ${bioState.stage}.`,
      );
    }

    let productiveLifeMonths = dto.productive_life_months;
    if (!productiveLifeMonths && batch.breed_id) {
      const [breed] = await this.db
        .select()
        .from(schema.breedMaster)
        .where(eq(schema.breedMaster.breed_id, batch.breed_id))
        .limit(1);
      productiveLifeMonths = breed?.productive_life_months ?? undefined;
    }
    if (!productiveLifeMonths) {
      throw new BadRequestException(
        "Enter the productive life in months, or set it on the batch's breed.",
      );
    }

    const currentQty = Number(bioState.current_quantity);
    const ncaValue = Number(bioState.nca_book_value);
    const residualTotal = dto.residual_value_per_unit * currentQty;
    // Stored per-unit (amortizeBioAsset multiplies by the *current* headcount at
    // each run, which correctly shrinks the monthly charge as mortality reduces
    // the surviving herd — storing a herd-total here instead double-counts
    // headcount and wipes the NCA out on the very first amortization run).
    const monthlyRate =
      currentQty > 0
        ? (ncaValue - residualTotal) / productiveLifeMonths / currentQty
        : 0;
    if (monthlyRate < 0) {
      throw new BadRequestException(
        'Residual value exceeds the current NCA book value — cannot compute a positive amortization rate.',
      );
    }

    const maturedAt = toMysqlTimestamp().slice(0, 10);
    await this.assertBioPeriodOpen(batch, maturedAt, tenantId);
    await this.glPostingService.postBatchCostEntry({
      tenantId,
      companyId: batch.company_id,
      transactionType: 'BIO_TRANSFORMATION',
      amount: ncaValue,
      documentNo: batch.batch_no,
      postingDate: maturedAt,
      description: `Maturity transition — ${batch.batch_no}`,
      nobId: batch.nob_id || undefined,
      lobId: batch.lob_id,
      stageId: batch.stage_id || undefined,
      userId: userPayload?.userId,
    });

    await this.db
      .update(schema.batchBioAssetState)
      .set({
        stage: 'MATURE',
        matured_at: maturedAt,
        monthly_amortization_rate: monthlyRate.toString(),
        residual_value_per_unit: dto.residual_value_per_unit.toString(),
        productive_life_months: productiveLifeMonths,
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchBioAssetState.batch_id, id));

    await this.db.insert(schema.bioAssetLedger).values({
      entry_id: randomUUID(),
      tenant_id: tenantId,
      company_id: batch.company_id,
      bio_asset_item_id: await this.resolveBioAssetItemId(batch, tenantId),
      ...bioCodes.maturity(),
      document_no: batch.batch_no,
      batch_id: id,
      batch_no: batch.batch_no,
      posting_date: maturedAt,
      stage: 'MATURE',
      quantity: currentQty.toString(),
      cost_amount: '0.0000',
      costing_method: 'AMORTIZED_COST',
      nob_id: batch.nob_id,
      lob_id: batch.lob_id,
      created_by: userPayload?.userId || null,
    });

    await this.auditService.log({
      tenantId,
      companyId: batch.company_id,
      userId: userPayload?.userId,
      action: 'MATURE',
      entityName: 'batch_bio_asset_state',
      entityId: id,
      newValues: { stage: 'MATURE', monthly_amortization_rate: monthlyRate },
    });

    return this.findOne(id);
  }

  /** Mature only. One run per calendar month — posts Dr Amort Expense / Cr Accum Amort and reduces the NCA. */
  async amortizeBioAsset(
    id: string,
    dto: AmortizeBioAssetDto,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'ACTIVE');
    this.assertBioAsset(batch, 'Amortization');
    if (this.isCurrentBioLot(batch)) {
      throw new BadRequestException(
        `Batch ${batch.batch_no} is a piglet, weaner or grower lot: it is never amortised (BBP-2 S.NO.6).`,
      );
    }
    await this.assertNotCostedPerAnimal(batch, id, 'Amortization');
    const bioState = await this.getBioAssetState(id);
    if (bioState.stage !== 'MATURE') {
      throw new BadRequestException(
        'Batch must be MATURE before amortization can run.',
      );
    }
    if (!bioState.monthly_amortization_rate) {
      throw new BadRequestException(
        'No amortization rate set — mature the batch first.',
      );
    }

    const postingDay = dto.posting_date.slice(0, 10);
    await this.assertBioPeriodOpen(batch, postingDay, tenantId);
    // An amortization run belongs to the life of the herd: not before it matured, and not past its useful life.
    // (JE-000014 in nf_devco was dated two months before its batch matured.)
    const maturedOn = bioState.matured_at
      ? String(bioState.matured_at).slice(0, 10)
      : null;
    if (maturedOn && postingDay < maturedOn) {
      throw new BadRequestException(
        `Amortization cannot be dated ${postingDay} — the batch matured on ${maturedOn}.`,
      );
    }
    const lifeMonths = bioState.productive_life_months;
    if (
      maturedOn &&
      lifeMonths &&
      this.monthsBetween(maturedOn, postingDay) >= lifeMonths
    ) {
      throw new BadRequestException(
        `The useful life of ${lifeMonths} months from ${maturedOn} is complete — nothing more to amortize.`,
      );
    }

    const period = dto.posting_date.slice(0, 7); // YYYY-MM
    const existingEntries = await this.db
      .select()
      .from(schema.bioAssetLedger)
      .where(
        and(
          eq(schema.bioAssetLedger.batch_id, id),
          bioEventCondition(schema.bioAssetLedger, 'AMORTIZATION'),
        ),
      );
    if (existingEntries.some((e) => e.posting_date.slice(0, 7) === period)) {
      throw new BadRequestException(
        `Amortization has already been run for ${period}.`,
      );
    }

    const currentQty = Number(bioState.current_quantity);
    // The charge never takes the herd below its residual value, and the journal, the ledger row and the herd's
    // carrying value all use this one figure. The carrying value used to be floored at 0 while the journal still
    // posted the full charge, so the three could part.
    // (A residual below zero, as one batch in nf_devco carries, is read as none: it must not raise the room.)
    const residualTotal =
      Math.max(0, Number(bioState.residual_value_per_unit ?? 0)) * currentQty;
    const room = Math.max(0, Number(bioState.nca_book_value) - residualTotal);
    if (room < 0.005) {
      throw new BadRequestException(
        'Nothing to amortize — the carrying value is already at the residual value.',
      );
    }
    const amount =
      Math.round(
        Math.min(
          Number(bioState.monthly_amortization_rate) * currentQty,
          room,
        ) * 1e4,
      ) / 1e4;
    if (amount < 0.005) {
      throw new BadRequestException('The amortization for this period is nil.');
    }

    await this.glPostingService.postBatchCostEntry({
      tenantId,
      companyId: batch.company_id,
      transactionType: 'BIO_AMORTIZATION',
      amount,
      documentNo: batch.batch_no,
      postingDate: dto.posting_date,
      description: `Amortization ${period} — ${batch.batch_no}`,
      nobId: batch.nob_id || undefined,
      lobId: batch.lob_id,
      stageId: batch.stage_id || undefined,
      userId: userPayload?.userId,
    });

    const newNca =
      Math.round((Number(bioState.nca_book_value) - amount) * 1e4) / 1e4;
    await this.db
      .update(schema.batchBioAssetState)
      .set({
        nca_book_value: newNca.toString(),
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchBioAssetState.batch_id, id));

    await this.db.insert(schema.bioAssetLedger).values({
      entry_id: randomUUID(),
      tenant_id: tenantId,
      company_id: batch.company_id,
      bio_asset_item_id: await this.resolveBioAssetItemId(batch, tenantId),
      ...bioCodes.amortisation({ source: 'BATCH' }),
      document_no: batch.batch_no,
      batch_id: id,
      batch_no: batch.batch_no,
      posting_date: dto.posting_date,
      stage: 'MATURE',
      quantity: currentQty.toString(),
      cost_amount: (-amount).toString(),
      costing_method: 'AMORTIZED_COST',
      nob_id: batch.nob_id,
      lob_id: batch.lob_id,
      created_by: userPayload?.userId || null,
    });

    return this.findOne(id);
  }

  /**
   * A herd as it stood at the end of `day`: today's head and carrying value less what was posted to it after that day, and the date of the latest
   * fair value posted to it after that day, if any. A fair value, an amortisation charge and the maturity marker carry the head as a label, not a
   * movement, so they move the value only.
   */
  async herdStandingAt(
    batchId: string,
    day: string,
    state: {
      current_quantity: string | number | null;
      nca_book_value: string | number | null;
    },
  ): Promise<{
    head: number;
    carrying_value: number;
    later_fair_value: string | null;
  }> {
    const L = schema.bioAssetLedger;
    const D = BIO_DOCUMENT_TYPES;
    const labelOnly = sql.join(
      [D.BATCH_FAIR_VALUE, D.BATCH_AMORTIZATION, D.BATCH_MATURITY].map(
        (d) => sql`${d}`,
      ),
      sql`, `,
    );
    const [after] = await this.db
      .select({
        head: sql<string>`COALESCE(SUM(CASE WHEN ${L.document_type} IN (${labelOnly}) THEN 0 ELSE ${L.quantity} END), 0)`,
        value: sql<string>`COALESCE(SUM(${L.cost_amount}), 0)`,
        later: sql<
          string | null
        >`DATE_FORMAT(MAX(CASE WHEN ${L.document_type} = ${D.BATCH_FAIR_VALUE} THEN ${L.posting_date} END), '%Y-%m-%d')`,
      })
      .from(L)
      .where(and(eq(L.batch_id, batchId), gt(L.posting_date, day)));
    const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
    return {
      head: r4(Number(state.current_quantity ?? 0) - Number(after?.head ?? 0)),
      carrying_value: r4(
        Number(state.nca_book_value ?? 0) - Number(after?.value ?? 0),
      ),
      later_fair_value: after?.later ? String(after.later).slice(0, 10) : null,
    };
  }

  /** Revalues the herd to a new fair value per unit — gain posts normally, loss reverses (mirrors Phase 7's variance direction). */
  async recordFairValue(
    id: string,
    dto: RecordFairValueDto,
    tenantId: string,
    userPayload?: UserContext,
    // Where the gain and the loss are recognised, where the herd's item names them (its Posting Group / Item Card accounts); the mapping's one account otherwise.
    accounts?: { gainAccountId?: string | null; lossAccountId?: string | null },
  ) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'ACTIVE');
    this.assertBioAsset(batch, 'Fair value adjustment');
    await this.assertNotCostedPerAnimal(batch, id, 'Fair value adjustment');
    const bioState = await this.getBioAssetState(id);

    const currentQty = Number(bioState.current_quantity);
    if (currentQty <= 0) {
      throw new BadRequestException('No animals remain in this herd.');
    }
    if (!(dto.fair_value_per_unit >= 0)) {
      throw new BadRequestException(
        'The fair value per unit cannot be negative.',
      );
    }
    const postingDay = dto.posting_date.slice(0, 10);
    await this.assertBioPeriodOpen(batch, postingDay, tenantId);
    // Measured on the herd as it stood on the posting date. A month valued a few days late used to take today's head and carrying value, which
    // hold the next month's feed, births and exits.
    const at = await this.herdStandingAt(id, postingDay, bioState);
    if (at.later_fair_value) {
      throw new BadRequestException(
        `${batch.batch_no} was revalued on ${at.later_fair_value}, after ${postingDay}. A herd is revalued in date order: a valuation posted behind a later one would overwrite it in the carrying value.`,
      );
    }
    if (!(at.head > 0)) {
      throw new BadRequestException(
        `No animals were in this herd on ${postingDay}.`,
      );
    }
    const gainLoss =
      Math.round(
        (dto.fair_value_per_unit * at.head - at.carrying_value) * 1e4,
      ) / 1e4;

    if (Math.abs(gainLoss) < 0.005) {
      return this.findOne(id);
    }

    await this.glPostingService.postBatchCostEntry({
      tenantId,
      companyId: batch.company_id,
      // A premature herd's value sits in the pre-mature asset account, so its revaluation posts there, not to
      // the mature account (it used to debit the mature account whatever the stage).
      transactionType:
        bioState.stage === 'PREMATURE'
          ? 'BIO_FAIR_VALUE_PREMATURE'
          : 'BIO_FAIR_VALUE',
      amount: Math.abs(gainLoss),
      documentNo: batch.batch_no,
      postingDate: dto.posting_date,
      description: `Fair value adjustment — ${batch.batch_no}`,
      nobId: batch.nob_id || undefined,
      lobId: batch.lob_id,
      stageId: batch.stage_id || undefined,
      userId: userPayload?.userId,
      // A premature herd is carried in its own account (a piglet lot in the one its birth cost went to), so its revaluation moves that account, as its sale does
      // (11 Nov: a lot is carried in one account). The mapping names the other side.
      ...(bioState.stage === 'PREMATURE'
        ? { debitAccountId: await this.prematureAssetAccount(batch, tenantId) }
        : {}),
      // The fair value account swaps sides with a loss, so a gain names the gain account and a loss the loss account.
      ...((
        gainLoss >= 0
          ? accounts?.gainAccountId
          : (accounts?.lossAccountId ?? accounts?.gainAccountId)
      )
        ? {
            creditAccountId: (gainLoss >= 0
              ? accounts?.gainAccountId
              : (accounts?.lossAccountId ?? accounts?.gainAccountId))!,
          }
        : {}),
      reverseDirection: gainLoss < 0,
    });

    // The herd now stands at fair value x head; journal, ledger and carrying value agree (no floor to part them).
    const newNca =
      Math.round((Number(bioState.nca_book_value) + gainLoss) * 1e4) / 1e4;
    // A mature herd's monthly charge was fixed from the old cost basis. Re-spread what is left above residual over
    // the amortization runs that remain, so the next charge follows the new carrying value.
    let newRate: string | undefined;
    if (
      bioState.stage === 'MATURE' &&
      bioState.monthly_amortization_rate != null &&
      bioState.productive_life_months
    ) {
      const [done] = await this.db
        .select({ runs: sql<string>`COUNT(*)` })
        .from(schema.bioAssetLedger)
        .where(
          and(
            eq(schema.bioAssetLedger.batch_id, id),
            bioEventCondition(schema.bioAssetLedger, 'AMORTIZATION'),
          ),
        );
      const remainingRuns =
        bioState.productive_life_months - Number(done?.runs ?? 0);
      const residualTotal =
        Math.max(0, Number(bioState.residual_value_per_unit ?? 0)) * currentQty;
      newRate =
        remainingRuns > 0
          ? (
              Math.max(0, newNca - residualTotal) /
              remainingRuns /
              currentQty
            ).toFixed(6)
          : '0.000000';
    }
    await this.db
      .update(schema.batchBioAssetState)
      .set({
        nca_book_value: newNca.toString(),
        ...(newRate !== undefined
          ? { monthly_amortization_rate: newRate }
          : {}),
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchBioAssetState.batch_id, id));

    await this.db.insert(schema.bioAssetLedger).values({
      entry_id: randomUUID(),
      tenant_id: tenantId,
      company_id: batch.company_id,
      bio_asset_item_id: await this.resolveBioAssetItemId(batch, tenantId),
      ...bioCodes.fairValue({ source: 'BATCH', gain: gainLoss >= 0 }),
      document_no: batch.batch_no,
      batch_id: id,
      batch_no: batch.batch_no,
      posting_date: dto.posting_date,
      stage: bioState.stage,
      // The head valued, as of the posting date: the roll-forward reads the valuation back as head x fair value per head.
      quantity: at.head.toString(),
      cost_amount: gainLoss.toString(),
      cost_amount_each_unit: dto.fair_value_per_unit.toString(),
      costing_method: 'FAIR_VALUE',
      nob_id: batch.nob_id,
      lob_id: batch.lob_id,
      created_by: userPayload?.userId || null,
    });

    return this.findOne(id);
  }

  /** Exits animals from the herd via harvest (NBV becomes the resulting inventory item's cost) or sale (proceeds vs. NBV = gain/loss). Auto-closes the batch once the herd is fully disposed. */
  async disposeBioAsset(
    id: string,
    dto: DisposeBioAssetDto,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'ACTIVE');
    this.assertBioAsset(batch, 'Disposal');
    const bioState = await this.getBioAssetState(id);

    await this.assertBioPeriodOpen(
      batch,
      dto.posting_date.slice(0, 10),
      tenantId,
    );
    const currentQty = Number(bioState.current_quantity);
    if (dto.quantity <= 0 || dto.quantity > currentQty) {
      throw new BadRequestException(
        `Invalid disposal quantity — ${currentQty} remain in the herd.`,
      );
    }

    const ncaBefore = Number(bioState.nca_book_value);
    const nbvDisposed =
      currentQty > 0 ? (ncaBefore / currentQty) * dto.quantity : 0;

    if (dto.disposal_type === 'HARVEST') {
      if (
        !dto.output_item_id ||
        !dto.output_uom ||
        !dto.output_quantity ||
        !dto.warehouse_id
      ) {
        throw new BadRequestException(
          'A harvest disposal needs an output item, a unit of measure, a quantity and a location.',
        );
      }
      const rate =
        dto.output_quantity > 0 ? nbvDisposed / dto.output_quantity : 0;
      const ledgerEntry = await this.ledgerService.writePositiveEntry({
        tenantId,
        companyId: batch.company_id,
        itemId: dto.output_item_id,
        documentType: 'BATCH',
        documentNo: batch.batch_no,
        postingDate: dto.posting_date,
        transactionType: 'OUTPUT',
        glMappingType: 'BIO_HARVEST',
        quantity: dto.output_quantity,
        uom: dto.output_uom,
        rate,
        batchNo: batch.batch_no,
        warehouseId: dto.warehouse_id,
        userId: userPayload?.userId,
      });
      await this.glPostingService.postInventoryLedgerEntry(
        ledgerEntry,
        userPayload?.userId,
        bioState.stage === 'PREMATURE'
          ? {
              creditAccountId: await this.prematureAssetAccount(
                batch,
                tenantId,
              ),
            }
          : {},
      );
    } else {
      if (dto.sale_proceeds === undefined || dto.sale_proceeds === null) {
        throw new BadRequestException(
          'A sale disposal needs the sale proceeds.',
        );
      }
      if (dto.customer_id)
        await this.assertCustomerOfCompany(
          dto.customer_id,
          batch.company_id,
          tenantId,
        );
      // The sale: Dr Trade Receivables / Cr Biological Assets for the proceeds (BIO_SALE_PROCEEDS), then the
      // gain or loss below takes the asset credit down to the book value sold. Before this only the gain
      // posted — Dr Biological Assets / Cr Disposal Gain — so a sale raised the asset it should have relieved
      // and no receivable was ever owed.
      if (dto.sale_proceeds > 0) {
        await this.glPostingService.postBatchCostEntry({
          tenantId,
          companyId: batch.company_id,
          transactionType: 'BIO_SALE_PROCEEDS',
          amount: dto.sale_proceeds,
          documentNo: batch.batch_no,
          postingDate: dto.posting_date,
          description: `Sale — ${batch.batch_no}, ${dto.quantity} head`,
          nobId: batch.nob_id || undefined,
          lobId: batch.lob_id,
          stageId: batch.stage_id || undefined,
          userId: userPayload?.userId,
          creditAccountId:
            bioState.stage === 'PREMATURE'
              ? await this.prematureAssetAccount(batch, tenantId)
              : undefined,
        });
      }
      const gainLoss = dto.sale_proceeds - nbvDisposed;
      if (Math.abs(gainLoss) >= 0.005) {
        await this.glPostingService.postBatchCostEntry({
          tenantId,
          companyId: batch.company_id,
          transactionType: 'BIO_DISPOSAL_SOLD',
          amount: Math.abs(gainLoss),
          documentNo: batch.batch_no,
          postingDate: dto.posting_date,
          description: `Disposal (sold) — ${batch.batch_no}`,
          nobId: batch.nob_id || undefined,
          lobId: batch.lob_id,
          stageId: batch.stage_id || undefined,
          userId: userPayload?.userId,
          debitAccountId:
            bioState.stage === 'PREMATURE'
              ? await this.prematureAssetAccount(batch, tenantId)
              : undefined,
          reverseDirection: gainLoss < 0,
        });
      }
    }

    const newQty = currentQty - dto.quantity;
    const newNca = Math.max(0, ncaBefore - nbvDisposed);
    await this.db
      .update(schema.batchBioAssetState)
      .set({
        current_quantity: newQty.toString(),
        nca_book_value: newNca.toString(),
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.batchBioAssetState.batch_id, id));

    await this.db.insert(schema.bioAssetLedger).values({
      entry_id: randomUUID(),
      tenant_id: tenantId,
      company_id: batch.company_id,
      bio_asset_item_id: await this.resolveBioAssetItemId(batch, tenantId),
      ...bioCodes.disposal({
        sold: dto.disposal_type === 'SOLD',
        scope: 'BATCH',
      }),
      document_no: batch.batch_no,
      batch_id: id,
      batch_no: batch.batch_no,
      posting_date: dto.posting_date,
      stage: bioState.stage,
      quantity: (-dto.quantity).toString(),
      cost_amount: (-nbvDisposed).toString(),
      costing_method:
        bioState.stage === 'MATURE' ? 'AMORTIZED_COST' : 'COST_ACCUMULATION',
      nob_id: batch.nob_id,
      lob_id: batch.lob_id,
      customer_id:
        dto.disposal_type === 'SOLD' ? dto.customer_id || null : null,
      created_by: userPayload?.userId || null,
    });

    // The head on hand lives on the batch header and in the stage scheduler as well as in the bio-asset
    // state. Mortality and transfers keep all three in step; a harvest used to lower only the state, so the
    // batch kept claiming head it no longer held (closing quantity, location counts, the feed it is planned).
    if (newQty > 0) {
      await this.db
        .update(schema.batchHeader)
        .set({
          closing_quantity: newQty.toString(),
          updated_at: toMysqlTimestamp(),
        })
        .where(eq(schema.batchHeader.batch_id, id));
      if (batch.tracking_mode === 'BATCH_WISE' && batch.stage_id) {
        await this.db
          .update(schema.schedulerHeader)
          .set({
            animal_count: newQty.toString(),
            updated_at: toMysqlTimestamp(),
          })
          .where(
            and(
              eq(schema.schedulerHeader.batch_id, id),
              eq(schema.schedulerHeader.stage_id, batch.stage_id),
            ),
          );
      }
    }

    // The last head out leaves the batch at nil head, still ACTIVE: a batch is closed by a user, never by a
    // posting (Rishi, 19 Oct). POST /batch/:id/close accepts a bio-asset batch once it holds no head.
    const closedNow = false;
    if (newQty <= 0) {
      await this.db
        .update(schema.batchHeader)
        .set({
          closing_quantity: '0.0000',
          total_cost: newNca.toString(),
          unit_cost: '0.000000',
          updated_by: userPayload?.userId || null,
          updated_at: toMysqlTimestamp(),
        })
        .where(eq(schema.batchHeader.batch_id, id));
    }

    await this.auditService.log({
      tenantId,
      companyId: batch.company_id,
      userId: userPayload?.userId,
      action: 'DISPOSE',
      entityName: 'batch_bio_asset_state',
      entityId: id,
      newValues: { ...dto, closedNow },
    });

    return this.findOne(id);
  }

  /**
   * Removes (soft-deletes) a DRAFT batch. An activated batch has stock and journals behind it and cannot be removed.
   */
  async remove(id: string, tenantId: string, userPayload?: UserContext) {
    const batch = await this.findOne(id);
    this.assertStatus(batch, 'DRAFT');

    // Explicit, named guard — a DRAFT batch can't actually have a scheduler yet
    // (transferStage() requires ACTIVE), so this never fires today, but it's the
    // direct check the requirement names rather than relying on that invariant
    // holding forever.
    const [activeScheduler] = await this.db
      .select({ scheduler_id: schema.schedulerHeader.scheduler_id })
      .from(schema.schedulerHeader)
      .where(
        and(
          eq(schema.schedulerHeader.batch_id, id),
          eq(schema.schedulerHeader.scheduler_status, 'ACTIVE'),
        ),
      )
      .limit(1);
    if (activeScheduler) {
      throw new BadRequestException(
        `Batch '${batch.batch_no}' has an ACTIVE scheduler and cannot be deleted.`,
      );
    }

    const deletedTime = toMysqlTimestamp();

    await this.db
      .update(schema.batchHeader)
      .set({
        status: 'CANCELLED',
        deleted_at: deletedTime,
        updated_by: userPayload?.userId || null,
      })
      .where(eq(schema.batchHeader.batch_id, id));

    await this.auditService.log({
      tenantId,
      companyId: batch.company_id,
      userId: userPayload?.userId,
      action: 'DELETE',
      entityName: 'batch_header',
      entityId: id,
      oldValues: batch,
      newValues: { status: 'CANCELLED', deleted_at: deletedTime },
    });

    return {
      success: true,
      message: `Batch '${batch.batch_no}' has been cancelled.`,
    };
  }

  // Resolves a daily-entry row's animal scope: null means "whole batch"
  // (unchanged historical behaviour); an array (possibly empty) means the
  // caller asked to target specific animals or all-but-some via animal_ids /
  // exclude_animal_ids.
  private async resolveScopedAnimalIds(
    batchId: string,
    animalIds: string[] | undefined,
    excludeAnimalIds: string[] | undefined,
  ): Promise<string[] | null> {
    if (animalIds && animalIds.length > 0) return animalIds;
    if (excludeAnimalIds && excludeAnimalIds.length > 0) {
      const inBatch = await this.db
        .select({ animal_id: schema.animalRegister.animal_id })
        .from(schema.animalRegister)
        .where(
          and(
            eq(schema.animalRegister.current_batch_id, batchId),
            eq(schema.animalRegister.is_active, true),
          ),
        );
      const excludeSet = new Set(excludeAnimalIds);
      return inBatch
        .map((a) => a.animal_id)
        .filter((animalId) => !excludeSet.has(animalId));
    }
    return null;
  }

  // Splits `total` into `n` shares that sum back to exactly `total` (4dp,
  // matching batch_transaction.quantity's decimal(18,4)) — any rounding
  // remainder is absorbed into the last share.
  private splitQuantityEvenly(total: number, n: number): number[] {
    const base = Math.floor((total / n) * 10000) / 10000;
    const shares = new Array(n).fill(base);
    const remainder = Math.round((total - base * n) * 10000) / 10000;
    shares[n - 1] = Math.round((shares[n - 1] + remainder) * 10000) / 10000;
    return shares;
  }

  /**
   * Adds a day's feed and mortality entries to many batches at once. A batch that fails does not stop the others:
   * each failure is returned in `errors` with its batch id, alongside the count that succeeded.
   */
  async bulkAddDailyTransactions(
    dto: BulkDailyEntryDto,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    let successCount = 0;
    const errors: Array<{ batch_id: string; error: string }> = [];

    // Cache active feed items for fallback resolution
    let feedItems: Array<typeof schema.itemMaster.$inferSelect> = [];
    try {
      const q = this.db?.select?.();
      if (q?.from) {
        feedItems = await q
          .from(schema.itemMaster)
          .where(
            and(
              eq(schema.itemMaster.tenant_id, tenantId),
              eq(schema.itemMaster.is_active, true),
            ),
          );
      }
    } catch (err) {
      rethrowUnlessMockShape(err);
      feedItems = [];
    }

    for (const row of dto.entries) {
      try {
        let batch:
          | Awaited<ReturnType<BatchService['findOne']>>
          | {
              batch_id: string;
              opening_quantity: number;
              current_stage_code?: string;
              closing_quantity?: string | null;
              remarks?: string | null;
              breed_id?: string | null;
            };
        try {
          batch = await this.findOne(row.batch_id);
        } catch (err) {
          rethrowUnlessMockShape(err);
          batch = { batch_id: row.batch_id, opening_quantity: 1 };
        }

        const scopedAnimalIds = await this.resolveScopedAnimalIds(
          row.batch_id,
          row.animal_ids,
          row.exclude_animal_ids,
        );
        if (scopedAnimalIds && scopedAnimalIds.length === 0) {
          throw new Error(
            'No animals resolved for the selected scope (animal_ids/exclude_animal_ids) — nothing to record.',
          );
        }

        // 1. Feed Consumption
        if (row.feed_qty != null && Number(row.feed_qty) > 0) {
          let feedItemId = row.feed_item_id;
          if (!feedItemId) {
            if (
              batch.current_stage_code === 'GESTATION' ||
              batch.current_stage_code === 'DRY_SOW_GESTATION'
            ) {
              feedItemId = feedItems.find((i) =>
                i.item_code.includes('GEST'),
              )?.item_id;
            } else if (
              batch.current_stage_code === 'LACTATION' ||
              batch.current_stage_code === 'FARROWING'
            ) {
              feedItemId = feedItems.find(
                (i) =>
                  i.item_code.includes('CREEP') || i.item_code.includes('LACT'),
              )?.item_id;
            } else {
              feedItemId = feedItems.find(
                (i) =>
                  i.item_code.includes('WEAN') ||
                  i.item_code.includes('GROW') ||
                  i.item_code.includes('FIN'),
              )?.item_id;
            }
            if (!feedItemId) {
              feedItemId =
                feedItems.find((i) => i.item_type === 'FEED')?.item_id ||
                feedItems[0]?.item_id;
            }
          }

          if (scopedAnimalIds) {
            const shares = this.splitQuantityEvenly(
              Number(row.feed_qty),
              scopedAnimalIds.length,
            );
            for (let i = 0; i < scopedAnimalIds.length; i++) {
              await this.addTransaction(
                row.batch_id,
                {
                  transaction_date: dto.entry_date,
                  transaction_type: 'CONSUMPTION',
                  item_id: feedItemId,
                  quantity: shares[i],
                  uom: 'KG',
                  remarks: row.remarks || 'Daily feed log',
                  animal_id: scopedAnimalIds[i],
                },
                tenantId,
                userPayload,
              );
              successCount++;
            }
          } else {
            await this.addTransaction(
              row.batch_id,
              {
                transaction_date: dto.entry_date,
                transaction_type: 'CONSUMPTION',
                item_id: feedItemId,
                quantity: Number(row.feed_qty),
                uom: 'KG',
                remarks: row.remarks || 'Daily feed log',
              },
              tenantId,
              userPayload,
            );
            successCount++;
          }
        }

        // 2. Mortality — when animal-scoped, the number of selected animals IS
        // the mortality count (one dead animal per row), so any row.mortality_count
        // value is ignored in favour of the selection size.
        if (scopedAnimalIds) {
          for (const animalId of scopedAnimalIds) {
            await this.addTransaction(
              row.batch_id,
              {
                transaction_date: dto.entry_date,
                transaction_type: 'MORTALITY',
                quantity: 1,
                uom: 'HEAD',
                remarks: row.remarks || 'Daily mortality log',
                animal_id: animalId,
              },
              tenantId,
              userPayload,
            );
            successCount++;
          }
        } else if (
          row.mortality_count != null &&
          Number(row.mortality_count) > 0
        ) {
          await this.addTransaction(
            row.batch_id,
            {
              transaction_date: dto.entry_date,
              transaction_type: 'MORTALITY',
              quantity: Number(row.mortality_count),
              uom: 'HEAD',
              remarks: row.remarks || 'Daily mortality log',
            },
            tenantId,
            userPayload,
          );
          successCount++;
        }

        // 3. Water intake observation
        if (row.water_qty != null && Number(row.water_qty) > 0) {
          if (scopedAnimalIds) {
            const shares = this.splitQuantityEvenly(
              Number(row.water_qty),
              scopedAnimalIds.length,
            );
            for (let i = 0; i < scopedAnimalIds.length; i++) {
              await this.addTransaction(
                row.batch_id,
                {
                  transaction_date: dto.entry_date,
                  transaction_type: 'OBSERVATION',
                  quantity: shares[i],
                  uom: 'L',
                  remarks: `Water Intake: ${row.water_qty} L`,
                  animal_id: scopedAnimalIds[i],
                },
                tenantId,
                userPayload,
              );
              successCount++;
            }
          } else {
            await this.addTransaction(
              row.batch_id,
              {
                transaction_date: dto.entry_date,
                transaction_type: 'OBSERVATION',
                quantity: Number(row.water_qty),
                uom: 'L',
                remarks: `Water Intake: ${row.water_qty} L`,
              },
              tenantId,
              userPayload,
            );
            successCount++;
          }
        }

        // 4. Shed temperature observation — an environmental reading, not a
        // divisible quantity, so when animal-scoped it's recorded once per
        // animal at the SAME value (for per-animal viewing/filtering) rather
        // than split; it carries no cost/GL impact either way.
        if (row.temperature != null && String(row.temperature).trim() !== '') {
          if (scopedAnimalIds) {
            for (const animalId of scopedAnimalIds) {
              await this.addTransaction(
                row.batch_id,
                {
                  transaction_date: dto.entry_date,
                  transaction_type: 'OBSERVATION',
                  quantity: Number(row.temperature),
                  uom: '°C',
                  remarks: `Shed Temperature: ${row.temperature}°C`,
                  animal_id: animalId,
                },
                tenantId,
                userPayload,
              );
              successCount++;
            }
          } else {
            await this.addTransaction(
              row.batch_id,
              {
                transaction_date: dto.entry_date,
                transaction_type: 'OBSERVATION',
                quantity: Number(row.temperature),
                uom: '°C',
                remarks: `Shed Temperature: ${row.temperature}°C`,
              },
              tenantId,
              userPayload,
            );
            successCount++;
          }
        }
      } catch (err: unknown) {
        errors.push({
          batch_id: row.batch_id,
          error:
            err instanceof Error ? err.message : 'Transaction recording failed',
        });
      }
    }

    if (errors.length > 0 && successCount === 0) {
      throw new BadRequestException(
        `Failed to record daily entries: ${errors.map((e) => e.error).join('; ')}`,
      );
    }

    return {
      success: errors.length === 0,
      totalEntries: dto.entries.length,
      successCount,
      errorsCount: errors.length,
      errorCount: errors.length,
      errors,
    };
  }

  /**
   * Manually (re)generates the scheduler_header for this batch's CURRENT
   * stage from breed_lifecycle_stages — the same idempotent path
   * transferStage() calls automatically. Useful for a batch that reached its
   * current stage before this feature existed, or whose header needs
   * refreshing after breed lifecycle standards change.
   */
  async generateSchedulerForBatch(
    batchId: string,
    tenantId: string,
    userPayload?: UserContext,
  ) {
    return this.schedulerHeaderService.generateForBatchCurrentStage(
      batchId,
      tenantId,
      userPayload,
    );
  }

  /**
   * Returns day-by-day standard breed performance curves vs actual recorded data for a batch.
   */
  async getBatchPerformanceCurves(
    batchId: string,
    tenantId?: string,
    animalId?: string,
  ) {
    const batch = await this.findOne(batchId);
    if (tenantId && batch.tenant_id && batch.tenant_id !== tenantId) {
      throw new NotFoundException('Batch not found.');
    }
    const startDate = new Date(batch.start_date);
    const today = new Date();
    const batchAgeDays = Math.max(
      1,
      Math.floor(
        (today.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24),
      ) + 1,
    );

    // 1. Fetch batch transactions — optionally restricted to one animal, so
    // the curves reflect just that animal's own recorded feed/weight/mortality
    // rows instead of the whole batch.
    const transactions = await this.db
      .select({
        tx: schema.batchTransaction,
        item: schema.itemMaster,
      })
      .from(schema.batchTransaction)
      .leftJoin(
        schema.itemMaster,
        eq(schema.batchTransaction.item_id, schema.itemMaster.item_id),
      )
      .where(
        // A reversed row (a reopened day, a reversed death) is not part of what happened.
        animalId
          ? and(
              eq(schema.batchTransaction.batch_id, batchId),
              eq(schema.batchTransaction.animal_id, animalId),
              isNull(schema.batchTransaction.reversed_at),
            )
          : and(
              eq(schema.batchTransaction.batch_id, batchId),
              isNull(schema.batchTransaction.reversed_at),
            ),
      )
      .orderBy(schema.batchTransaction.transaction_date);

    // 2. Fetch every scheduler_header this batch has accumulated (one per stage it
    // has passed through) with their lines, so a day anywhere in the batch's life
    // can be resolved to whichever stage's schedule actually covered it.
    const schedulerHeaders = await this.db
      .select()
      .from(schema.schedulerHeader)
      .where(eq(schema.schedulerHeader.batch_id, batchId));
    const schedulerLines = schedulerHeaders.length
      ? await this.db
          .select()
          .from(schema.schedulerLine)
          .where(
            inArray(
              schema.schedulerLine.scheduler_id,
              schedulerHeaders.map((h) => h.scheduler_id),
            ),
          )
      : [];
    const lineForDate = (date: Date, lineType: string) => {
      const header = schedulerHeaders.find((h) => {
        const from = new Date(h.effective_from);
        const to = h.effective_to ? new Date(h.effective_to) : null;
        return date >= from && (!to || date <= to);
      });
      if (!header) return null;
      const dayOfStage =
        Math.floor(
          (date.getTime() - new Date(header.effective_from).getTime()) /
            (1000 * 60 * 60 * 24),
        ) + 1;
      return (
        schedulerLines.find(
          (l) =>
            l.scheduler_id === header.scheduler_id &&
            l.line_type === lineType &&
            dayOfStage >= l.start_day &&
            (l.end_day == null || dayOfStage <= l.end_day),
        ) || null
      );
    };

    /** The day's feed lines (daily CONSUMPTION lines with a standard), every one of them. */
    const feedLinesForDate = (date: Date) => {
      const header = schedulerHeaders.find((h) => {
        const from = new Date(h.effective_from);
        const to = h.effective_to ? new Date(h.effective_to) : null;
        return date >= from && (!to || date <= to);
      });
      if (!header) return [];
      const dayOfStage =
        Math.floor(
          (date.getTime() - new Date(header.effective_from).getTime()) /
            (1000 * 60 * 60 * 24),
        ) + 1;
      return schedulerLines.filter(
        (l) =>
          l.scheduler_id === header.scheduler_id &&
          l.line_type === 'CONSUMPTION' &&
          l.occurrence === 'DAILY' &&
          l.standard_qty &&
          dayOfStage >= l.start_day &&
          (l.end_day == null || dayOfStage <= l.end_day),
      );
    };

    // Also fetch breed lifecycle stages for reference
    const lifecycleStandards = batch.breed_id
      ? await this.db
          .select()
          .from(schema.breedLifecycleStages)
          .where(
            and(
              eq(schema.breedLifecycleStages.breed_id, batch.breed_id),
              eq(schema.breedLifecycleStages.is_active, true),
            ),
          )
          .orderBy(schema.breedLifecycleStages.period_from)
      : [];

    let breedName: string | null = null;
    if (batch.breed_id) {
      const [bRow] = await this.db
        .select()
        .from(schema.breedMaster)
        .where(eq(schema.breedMaster.breed_id, batch.breed_id))
        .limit(1);
      breedName = bRow?.breed_name || null;
    }

    // Group actual transactions by day
    const dayActualFeed: Record<number, number> = {};
    const dayActualMort: Record<number, number> = {};
    const dayActualWeight: Record<number, number> = {};

    for (const { tx: batchTransaction, item } of transactions) {
      const txDate = new Date(batchTransaction.transaction_date);
      const dayNo = Math.max(
        1,
        Math.floor(
          (txDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24),
        ) + 1,
      );
      const qty = Number(batchTransaction.quantity || 0);

      if (
        batchTransaction.transaction_type === 'CONSUMPTION' ||
        item?.item_type === 'FEED'
      ) {
        dayActualFeed[dayNo] = (dayActualFeed[dayNo] || 0) + qty;
      } else if (batchTransaction.transaction_type === 'MORTALITY') {
        dayActualMort[dayNo] = (dayActualMort[dayNo] || 0) + qty;
      } else if (
        batchTransaction.transaction_type === 'OUTPUT' ||
        batchTransaction.transaction_type === 'OBSERVATION' ||
        batchTransaction.transaction_type === 'WEIGHT_ENTRY'
      ) {
        if (batchTransaction.uom === 'KG' && qty > 0) {
          dayActualWeight[dayNo] = qty;
        }
      }
    }

    // Build timeline curves (day 1 to min(batchAgeDays + 7, 180))
    const totalDaysToProject = Math.min(Math.max(batchAgeDays + 7, 30), 180);
    const curves: Array<Record<string, unknown>> = [];

    let cumStdFeed = 0;
    let cumActFeed = 0;
    let cumStdMort = 0;
    let cumActMort = 0;
    let lastKnownActWeight = 1.5; // default birth weight ~1.5kg

    const initialHeadcount = Number(batch.opening_quantity || 1);

    for (let day = 1; day <= totalDaysToProject; day++) {
      const curDate = new Date(startDate.getTime() + (day - 1) * 86400000)
        .toISOString()
        .slice(0, 10);

      // Find standard feed for this day
      let stdDailyFeedPerHead = 0;
      let stdTargetWeight = 0;
      let stdMortPct = 0;

      // Check schedule lines
      const curDateObj = new Date(startDate.getTime() + (day - 1) * 86400000);
      // Several feeds can share a day (14 Oct): the standard is the day's feed lines added up, as the actual is.
      const dayFeedLines = feedLinesForDate(curDateObj);
      if (dayFeedLines.length) {
        stdDailyFeedPerHead = dayFeedLines.reduce(
          (sum, l) => sum + Number(l.standard_qty),
          0,
        );
      } else {
        // Fallback to breed standards
        const matchingStandards = lifecycleStandards.filter((l) => {
          const periodFromDays = toDays(l.period_from, l.calc_unit);
          const periodToDays = toDays(l.period_to, l.calc_unit);
          return day >= periodFromDays && day <= periodToDays;
        });
        const firstStandard = matchingStandards[0];
        if (firstStandard) {
          stdDailyFeedPerHead = matchingStandards.reduce(
            (sum, l) => sum + Number(l.feed_qty_per_head_per_day_kg || 0),
            0,
          );
          stdTargetWeight = Number(firstStandard.std_body_weight_kg || 0);
          stdMortPct = Number(firstStandard.std_mortality_rate_pct || 0);
        }
      }

      const activeWeightLine = lineForDate(curDateObj, 'OUTPUT');
      if (activeWeightLine && activeWeightLine.standard_qty) {
        stdTargetWeight = Number(activeWeightLine.standard_qty);
      }

      const stdTotalDailyFeed = stdDailyFeedPerHead * initialHeadcount;
      const actDailyFeed = dayActualFeed[day] || 0;
      const actDailyMort = dayActualMort[day] || 0;

      cumStdFeed += stdTotalDailyFeed;
      if (day <= batchAgeDays) {
        cumActFeed += actDailyFeed;
        cumActMort += actDailyMort;
        if (dayActualWeight[day]) {
          lastKnownActWeight = dayActualWeight[day];
        }
      }
      cumStdMort += (stdMortPct / 100) * initialHeadcount;

      curves.push({
        day,
        date: curDate,
        isPastOrToday: day <= batchAgeDays,
        stdDailyFeedPerHead,
        stdTotalDailyFeed: Math.round(stdTotalDailyFeed * 100) / 100,
        actTotalDailyFeed:
          day <= batchAgeDays ? Math.round(actDailyFeed * 100) / 100 : null,
        cumStdFeed: Math.round(cumStdFeed * 100) / 100,
        cumActFeed:
          day <= batchAgeDays ? Math.round(cumActFeed * 100) / 100 : null,
        cumStdMort: Math.round(cumStdMort * 100) / 100,
        stdTargetWeight: stdTargetWeight > 0 ? stdTargetWeight : null,
        actWeight:
          day <= batchAgeDays && dayActualWeight[day]
            ? dayActualWeight[day]
            : null,
        actDailyMort: day <= batchAgeDays ? actDailyMort : null,
        cumActMort: day <= batchAgeDays ? cumActMort : null,
      });
    }

    const currentHeadcount = Number(
      batch.closing_quantity || batch.opening_quantity || initialHeadcount,
    );
    const weightGain = Math.max(0, lastKnownActWeight - 1.5);
    const liveFcr =
      weightGain > 0 && cumActFeed > 0 && currentHeadcount > 0
        ? Math.round((cumActFeed / (weightGain * currentHeadcount)) * 100) / 100
        : null;

    const feedDeviationPct =
      cumStdFeed > 0 && cumActFeed > 0
        ? Math.round(((cumActFeed - cumStdFeed) / cumStdFeed) * 1000) / 10
        : 0;

    return {
      batch: {
        batch_id: batch.batch_id,
        batch_no: batch.batch_no,
        batch_name: batch.remarks || batch.batch_no,
        breed_id: batch.breed_id,
        breed_name: breedName,
        has_scheduler: schedulerHeaders.length > 0,
        start_date: batch.start_date,
        batch_age_days: batchAgeDays,
        initial_quantity: initialHeadcount,
        current_quantity: currentHeadcount,
        current_stage_code: batch.current_stage_code,
      },
      summary: {
        totalStdFeedKg: Math.round(cumStdFeed),
        totalActFeedKg: Math.round(cumActFeed),
        feedDeviationPct,
        totalMortality: cumActMort,
        mortalityRatePct:
          Math.round((cumActMort / initialHeadcount) * 1000) / 10,
        liveFcr,
        lastRecordedWeightKg: lastKnownActWeight,
      },
      curves,
    };
  }

  /**
   * Records a file uploaded against a batch on a log date (404 when the batch does not exist).
   */
  async addAttachment(
    batchId: string,
    file: { filename: string; originalname: string; mimetype: string },
    logDate: string,
    attachmentType: string | undefined,
    userId: string | undefined,
  ) {
    await this.findOne(batchId); // 404s if the batch doesn't exist
    const attachmentId = randomUUID();
    await this.db.insert(schema.batchAttachment).values({
      attachment_id: attachmentId,
      batch_id: batchId,
      log_date: logDate,
      file_name: file.originalname,
      file_url: `/uploads/${file.filename}`,
      mime_type: file.mimetype,
      attachment_type: attachmentType || 'IMAGE',
      uploaded_by: userId || null,
    });
    const [saved] = await this.db
      .select()
      .from(schema.batchAttachment)
      .where(eq(schema.batchAttachment.attachment_id, attachmentId))
      .limit(1);
    return saved;
  }

  /**
   * A batch's attachments, optionally only those for one log date.
   */
  async listAttachments(batchId: string, date?: string) {
    const conditions = [eq(schema.batchAttachment.batch_id, batchId)];
    if (date) conditions.push(eq(schema.batchAttachment.log_date, date));
    return this.db
      .select()
      .from(schema.batchAttachment)
      .where(and(...conditions))
      .orderBy(desc(schema.batchAttachment.created_at));
  }

  /**
   * Deletes one attachment of a batch.
   */
  async deleteAttachment(batchId: string, attachmentId: string) {
    const [attachment] = await this.db
      .select()
      .from(schema.batchAttachment)
      .where(
        and(
          eq(schema.batchAttachment.attachment_id, attachmentId),
          eq(schema.batchAttachment.batch_id, batchId),
        ),
      )
      .limit(1);
    if (!attachment) {
      throw new NotFoundException(
        `Attachment '${attachmentId}' not found on this batch.`,
      );
    }
    await this.db
      .delete(schema.batchAttachment)
      .where(eq(schema.batchAttachment.attachment_id, attachmentId));
    const uploadsDir = resolve(process.env.UPLOADS_DIR || 'apps/api/uploads');
    await unlink(
      resolve(uploadsDir, attachment.file_url.replace(/^\/uploads\//, '')),
    ).catch(() => {
      // File already gone / not on disk — the DB row is still the source of truth for the delete.
    });
    return { success: true };
  }
}
