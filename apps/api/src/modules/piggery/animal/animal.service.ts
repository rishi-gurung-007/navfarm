import { withTenantTransaction } from '../../../common/tenant-transaction';
import { masterScopeConditions } from '../../../common/master-data-scope';
import {
  assertDeathNotes,
  assertDeathWeight,
} from '../../production/batch/mortality.rules';
import {
  farmScope,
  animalScopeConditions,
  batchScopeConditions,
  assertCompanyInScope,
  assertLobInScope,
  locationReferenceScopeConditions,
  assertLocationOnActiveFarm,
} from '../../../common/farm-scope';
import { checkLocationMove } from './animal-placement.rules';
import { loadPlaces } from './animal-placement.places';
import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { MySql2Database } from 'drizzle-orm/mysql2';
import {
  eq,
  and,
  or,
  like,
  desc,
  sql,
  isNull,
  inArray,
  gte,
} from 'drizzle-orm';
import { aliasedTable } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../../core/database/schema';
import {
  BulkTransitionAnimalStageDto,
  CreateAnimalDto,
  MoveAnimalLocationDto,
  UpdateAnimalDto,
  DisposeAnimalDto,
  MarkOutOfProductionDto,
  QueryAnimalDto,
  TransitionAnimalStageDto,
} from './dto/animal.dto';

import { AuditLogService } from '../../system/audit-log/audit-log.service';
import { AnimalMovementLogService } from '../animal-movement-log/animal-movement-log.service';

import { NumberSeriesService } from '../../system/number-series/number-series.service';
import { BatchService } from '../../production/batch/batch.service';
import { linkLedgerJournals, postingAccounts } from './animal-ledger-journal';
import { loadPostingContext } from './animal-posting-context';
import { AnimalBookValueService } from '../../inventory/bio-asset-ledger/animal-book-value.service';
import { BioCostingStartService } from '../../finance/bio-costing/bio-costing-start.service';
import { BioCostingResidualService } from '../../finance/bio-costing/bio-costing-residual.service';
import { BioCostingExitService } from '../../finance/bio-costing/bio-costing-exit.service';

/** The journals of an animal's own exit (death write-off, sale proceeds, gain or loss, conversion), against her animal code. */
export const ANIMAL_EXIT_JOURNAL_TYPE = 'ANIMAL_EXIT';
import { GlPostingService } from '../../finance/journal/gl-posting.service';
import { assertStageFitsAnimal } from '../../production/stage/stage-gender';
import { NobLobResolutionService } from '../../core/operational-area/nob-lob-resolution.service';
import {
  listFilterConditions,
  runMasterList,
  listOrderBy,
} from '../../../common/master-list-query';
import {
  bioCodes,
  bioEventCondition,
  bioEventOf,
} from '../../inventory/bio-asset-ledger/bio-asset-ledger.types';

const toMysqlTimestamp = (date: Date = new Date()) =>
  date.toISOString().slice(0, 19).replace('T', ' ');

// Maps a disposal_type to the terminal `status` it leaves the animal in. TRANSFERRED has no
// direct status match in the spec's STATUSES enum (it means the animal left this tenant's
// register, not that it died/sold/slaughtered here) — SOLD is the closest "left the register"
// status other than the disposal-specific ones, but rather than guessing, TRANSFERRED keeps
// whatever status it already had and only is_active flips false.
const DISPOSAL_STATUS_MAP: Record<string, string | undefined> = {
  SOLD: 'SOLD',
  SLAUGHTERED: 'SLAUGHTERED',
  DIED: 'DEAD',
  TRANSFERRED: undefined,
  CULLED: 'CULLED',
  // TDD row 11: a culled breeding animal converted to inventory, only ever by an approved conversion (FaConversionService).
  CONVERTED: 'CONVERTED_INV',
};

/**
 * Statuses that mean the animal has left the herd. Only dispose() may set
 * these, because only dispose() does the work they imply: for SLAUGHTERED it
 * blocks until every administered medicine's withdrawal period has elapsed
 * (assertWithdrawalPeriodsElapsed — a food-safety rule, not bookkeeping), it
 * computes gain_loss_on_disposal against book value, and it records
 * disposal_date, disposal_type and disposal_value while flipping is_active.
 *
 * Without this guard a plain PUT /animal/:id with { status: 'SLAUGHTERED' }
 * returned 200 and left the row SLAUGHTERED with is_active still 1, no
 * disposal record and no withdrawal check — verified against the running API
 * on 2026-09-07 before the guard existed.
 */
const DISPOSAL_ONLY_STATUSES = new Set(
  Object.values(DISPOSAL_STATUS_MAP).filter(Boolean) as string[],
);

/**
 * CULLED is set by Dispose too (it is in DISPOSAL_STATUS_MAP), built to BBP-1: "On mortality or cull: record CLOSED
 * (not deleted). Closure date, reason, disposal destination, weight at death/cull recorded", and "Out-of-Production
 * Date and Cull Date are TWO SEPARATE fields (MOM 24 Aug). System does not allow Cull Date < Out-of-Production Date".
 * See dispose() and markOutOfProduction().
 */

/**
 * Upper bound on a hand-typed age at entry. Not a client figure and not a
 * domain rule — ten years is well past any pig's productive life, so a value
 * above it is a typing slip (a birth year in the weeks box), not a claim about
 * the animal. Computed ages are never checked against it: if the dates say the
 * animal is older, the dates are the record.
 */
const MAX_TYPED_AGE_AT_ENTRY_WEEKS = 520;

const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000;

/**
 * TDD tracker Excel row 12 (S.No. 11) and Animal Register Master Template
 * column G: "Computed from dob and entry_date. Manual entry if imported and
 * DOB unknown."
 *
 * The two documents disagree on the trigger — the tracker keys the automatic
 * computation off entry_type (BORN_ON_FARM), the template keys it off whether
 * a dob exists at all. Rishi settled it on 2026-09-08 in favour of the
 * template: an imported animal that arrives with a birth certificate should
 * not have its age typed in when the dates already say it.
 *
 * A supplied value is discarded rather than merged when dob is known, because
 * a row holding both a dob and a contradicting age has no reading that is
 * true. Parsed as UTC midnight so the result does not shift by a day for
 * anyone east or west of the server.
 */
export function resolveAgeAtEntryWeeks(
  dob: string | null | undefined,
  entryDate: string | null | undefined,
  typed: number | null | undefined,
): number | null {
  if (dob && entryDate) {
    const born = Date.parse(`${String(dob).slice(0, 10)}T00:00:00Z`);
    const entered = Date.parse(`${String(entryDate).slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(born) || Number.isNaN(entered)) {
      throw new BadRequestException(
        'Date of birth and entry date must both be valid dates.',
      );
    }
    if (born > entered) {
      throw new BadRequestException(
        `Date of birth '${String(dob).slice(0, 10)}' falls after the entry date '${String(entryDate).slice(0, 10)}' — an animal cannot enter the farm before it is born.`,
      );
    }
    // Floored: six days into a week is not a week lived.
    return Math.floor((entered - born) / MS_PER_WEEK);
  }

  if (typed === undefined || typed === null) return null;

  if (
    !Number.isInteger(typed) ||
    typed < 0 ||
    typed > MAX_TYPED_AGE_AT_ENTRY_WEEKS
  ) {
    throw new BadRequestException(
      `Age at entry must be a whole number of weeks between 0 and ${MAX_TYPED_AGE_AT_ENTRY_WEEKS}.`,
    );
  }
  return typed;
}

/** A boar is male; a sow or gilt is female. Other types are not tied to a sex here. */
export function assertTypeFitsGender(
  animalType: string | undefined,
  gender: string | undefined | null,
): void {
  if (!animalType || !gender) return;
  const required =
    animalType === 'BOAR'
      ? 'M'
      : animalType === 'SOW' || animalType === 'GILT'
        ? 'F'
        : null;
  if (required && gender !== required) {
    throw new BadRequestException(
      `A ${animalType.toLowerCase()} must be ${required === 'M' ? 'male' : 'female'}; this animal's gender is ${gender === 'M' ? 'male' : 'female'}.`,
    );
  }
}

function assertGiltTeatCount(
  animalType: string | undefined,
  noOfTeats: number | undefined | null,
): void {
  if (noOfTeats === undefined || noOfTeats === null) return;
  if (noOfTeats < 1 || noOfTeats > 99) {
    throw new BadRequestException(
      'Teat count must be a 2-digit number between 1 and 99.',
    );
  }
}

/**
 * Client review, 2026-09-21: "Expected Cull Date should be more than Productive
 * Life Start, DOB" / "Productive Life Start should be less than Expected Cull
 * Date, more than DOB". Neither field had any cross-field check before this —
 * same gap the dob/entry_date check above closed on 2026-09-08, left open here.
 * Only compares pairs where both sides are actually supplied — none of the
 * three fields is mandatory, so a partial record is not an error.
 */
function assertProductionDatesOrdered(
  dob: string | null | undefined,
  productiveLifeStart: string | null | undefined,
  expectedCullDate: string | null | undefined,
): void {
  const parse = (label: string, value: string) => {
    const ms = Date.parse(`${String(value).slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(ms))
      throw new BadRequestException(`${label} must be a valid date.`);
    return ms;
  };
  const dobMs = dob ? parse('Date of birth', dob) : null;
  const startMs = productiveLifeStart
    ? parse('Productive life start', productiveLifeStart)
    : null;
  const cullMs = expectedCullDate
    ? parse('Expected cull date', expectedCullDate)
    : null;

  if (dobMs !== null && startMs !== null && startMs <= dobMs) {
    throw new BadRequestException(
      `Productive life start '${productiveLifeStart!.slice(0, 10)}' must be after the date of birth '${dob!.slice(0, 10)}'.`,
    );
  }
  if (dobMs !== null && cullMs !== null && cullMs <= dobMs) {
    throw new BadRequestException(
      `Expected cull date '${expectedCullDate!.slice(0, 10)}' must be after the date of birth '${dob!.slice(0, 10)}'.`,
    );
  }
  if (startMs !== null && cullMs !== null && cullMs <= startMs) {
    throw new BadRequestException(
      `Expected cull date '${expectedCullDate!.slice(0, 10)}' must be after productive life start '${productiveLifeStart!.slice(0, 10)}'.`,
    );
  }
}

@Injectable()
export class AnimalService {
  constructor(
    private readonly cls: ClsService,
    private readonly auditService: AuditLogService,
    private readonly numberSeriesService: NumberSeriesService,
    private readonly nobLobResolution: NobLobResolutionService,
    private readonly movementLog: AnimalMovementLogService,
    private readonly batchService: BatchService,
    private readonly animalBookValue: AnimalBookValueService,
    private readonly bioCosting: BioCostingStartService,
    private readonly bioCostingResidual: BioCostingResidualService,
    private readonly bioCostingExit: BioCostingExitService,
    private readonly glPosting: GlPostingService,
  ) {}

  private readonly logger = new Logger(AnimalService.name);

  private get db(): MySql2Database<typeof schema> {
    const tenantDb = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!tenantDb) {
      throw new Error('Tenant database connection context not established.');
    }
    return tenantDb;
  }

  /** RFID tags are compared and stored trimmed and upper-case so "ab12 " and "AB12" cannot both be registered. */
  private normalizeRfid(value: string | null | undefined): string | null {
    const tag = value?.trim().toUpperCase();
    return tag ? tag : null;
  }

  /** Refuses an RFID already on another animal and names that animal, so the user knows which one to look at. */
  private async assertRfidFree(
    rfid: string,
    tenantId: string,
    exceptAnimalId?: string,
  ) {
    const [owner] = await this.db
      .select({
        animal_id: schema.animalRegister.animal_id,
        animal_code: schema.animalRegister.animal_code,
      })
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.tenant_id, tenantId),
          eq(schema.animalRegister.rfid_tag, rfid),
        ),
      )
      .limit(1);
    if (owner && owner.animal_id !== exceptAnimalId) {
      throw new ConflictException(
        `RFID tag '${rfid}' is already assigned to animal ${owner.animal_code}. Each animal needs its own RFID tag.`,
      );
    }
  }

  /** What a parent is called on its offspring's record: its RFID tag, or its animal code when it has none. */
  private parentReference(
    parent:
      { rfid_tag?: string | null; animal_code?: string | null } | undefined,
  ): string | null {
    return parent?.rfid_tag || parent?.animal_code || null;
  }

  private async assertExists<
    T extends { limit: (n: number) => Promise<any[]> },
  >(query: T, label: string, id: string) {
    const rows = await query.limit(1);
    if (rows.length === 0) {
      throw new NotFoundException(`${label} with ID '${id}' not found.`);
    }
    return rows[0];
  }

  /*
   * The lookups below answer "not found" for a row that exists but lies outside
   * the caller's scope or the animal's company, exactly as for one that does not
   * exist. They used to be tenant-wide existence checks, which let a caller
   * probe other farms' and companies' ids and read another company's receipt
   * rate into an acquisition cost (recovery review C2).
   */

  /** Breeds may be the company's own or a tenant template (company_id NULL). */
  private breedQuery(breedId: string, tenantId: string, companyId: string) {
    return this.db
      .select()
      .from(schema.breedMaster)
      .where(
        and(
          eq(schema.breedMaster.breed_id, breedId),
          eq(schema.breedMaster.tenant_id, tenantId),
          eq(schema.breedMaster.company_id, companyId), // A company reads only its own rows (Rishi, 20 Oct): no tenant template, no other company's.
        ),
      );
  }

  private scopedAnimalQuery(
    animalId: string,
    tenantId: string,
    companyId: string,
  ) {
    return this.db
      .select()
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.animal_id, animalId),
          eq(schema.animalRegister.tenant_id, tenantId),
          eq(schema.animalRegister.company_id, companyId),
          ...animalScopeConditions(farmScope(this.cls)),
        ),
      );
  }

  private scopedBatchQuery(
    batchId: string,
    tenantId: string,
    companyId: string,
  ) {
    return this.db
      .select()
      .from(schema.batchHeader)
      .where(
        and(
          eq(schema.batchHeader.batch_id, batchId),
          eq(schema.batchHeader.tenant_id, tenantId),
          eq(schema.batchHeader.company_id, companyId),
          isNull(schema.batchHeader.deleted_at),
          ...batchScopeConditions(farmScope(this.cls)),
        ),
      );
  }

  /**
   * An individual animal may only be carried by a Registered Animals batch.
   * Placement is validated as one effective state rather than as independent
   * foreign keys: otherwise a valid batch on one farm and a valid pen on a
   * second farm can be combined into a row that belongs to neither.
   */
  private async assertOperationalPlacement(
    animal: {
      company_id: string;
      nob_id: string;
      lob_id: string;
      breed_id: string;
      current_batch_id?: string | null;
      current_location_id?: string | null;
    },
    tenantId: string,
    breedId = animal.breed_id,
  ): Promise<{ farmId: string }> {
    let batch: typeof schema.batchHeader.$inferSelect | undefined;
    if (animal.current_batch_id) {
      [batch] = await this.db
        .select()
        .from(schema.batchHeader)
        .where(
          and(
            eq(schema.batchHeader.batch_id, animal.current_batch_id),
            eq(schema.batchHeader.tenant_id, tenantId),
            eq(schema.batchHeader.company_id, animal.company_id),
            eq(schema.batchHeader.nob_id, animal.nob_id),
            eq(schema.batchHeader.lob_id, animal.lob_id),
            isNull(schema.batchHeader.deleted_at),
          ),
        )
        .limit(1);
      if (!batch) {
        throw new NotFoundException(
          `Current Batch with ID '${animal.current_batch_id}' not found.`,
        );
      }
      if (batch.animal_tracking !== 'REGISTERED') {
        throw new BadRequestException(
          'An individual Animal row cannot be placed in a Count Only Batch.',
        );
      }
      if (!batch.farm_id) {
        throw new BadRequestException(
          'The animal Batch has no farm, so its placement is incomplete.',
        );
      }
    }

    let location: typeof schema.locationMaster.$inferSelect | undefined;
    let locationFarmId: string | null = null;
    if (animal.current_location_id) {
      [location] = await this.db
        .select()
        .from(schema.locationMaster)
        .where(
          and(
            eq(schema.locationMaster.location_id, animal.current_location_id),
            eq(schema.locationMaster.tenant_id, tenantId),
            eq(schema.locationMaster.company_id, animal.company_id),
            or(
              eq(schema.locationMaster.nob_id, animal.nob_id),
              isNull(schema.locationMaster.nob_id),
            ),
            or(
              eq(schema.locationMaster.lob_id, animal.lob_id),
              isNull(schema.locationMaster.lob_id),
            ),
            eq(schema.locationMaster.is_active, true),
            isNull(schema.locationMaster.deleted_at),
          ),
        )
        .limit(1);
      if (!location) {
        throw new NotFoundException(
          `Current Location with ID '${animal.current_location_id}' not found.`,
        );
      }
      if (
        location.location_type !== 'PEN' &&
        location.location_type !== 'SHED'
      ) {
        throw new BadRequestException(
          'Animals can only be placed in a Shed or a Pen.',
        );
      }
      locationFarmId =
        location.parent_location_id === null
          ? location.location_id
          : location.farm_id;
      if (!locationFarmId) {
        throw new BadRequestException(
          'The animal Location has no farm, so its placement is incomplete.',
        );
      }
    }

    if (batch?.farm_id && locationFarmId && batch.farm_id !== locationFarmId) {
      throw new BadRequestException(
        'The animal Batch and Location must belong to the same farm.',
      );
    }
    const farmId = batch?.farm_id ?? locationFarmId;
    if (!farmId) {
      throw new BadRequestException(
        'The animal placement does not resolve to a farm.',
      );
    }

    const scope = farmScope(this.cls);
    assertCompanyInScope(scope, animal.company_id);
    assertLobInScope(scope, animal.lob_id);
    if (scope.farmId && scope.farmId !== farmId) {
      throw new ForbiddenException(
        'Animal placement is not on your active farm.',
      );
    }

    const [farm] = await this.db
      .select()
      .from(schema.locationMaster)
      .where(
        and(
          eq(schema.locationMaster.location_id, farmId),
          eq(schema.locationMaster.tenant_id, tenantId),
          eq(schema.locationMaster.company_id, animal.company_id),
          eq(schema.locationMaster.location_type, 'FARM'),
          isNull(schema.locationMaster.parent_location_id),
          eq(schema.locationMaster.is_active, true),
          isNull(schema.locationMaster.deleted_at),
        ),
      )
      .limit(1);
    if (!farm) {
      throw new NotFoundException(
        `Farm with ID '${farmId}' is not active in this animal's operational scope.`,
      );
    }
    if (batch?.breed_id && batch.breed_id !== breedId) {
      throw new BadRequestException(
        'The animal Breed must match its Batch Breed profile.',
      );
    }

    const [breed] = await this.db
      .select()
      .from(schema.breedMaster)
      .where(
        and(
          eq(schema.breedMaster.breed_id, breedId),
          eq(schema.breedMaster.tenant_id, tenantId),
          eq(schema.breedMaster.company_id, animal.company_id),
          eq(schema.breedMaster.nob_id, animal.nob_id),
          eq(schema.breedMaster.lob_id, animal.lob_id),
          eq(schema.breedMaster.is_active, true),
          isNull(schema.breedMaster.deleted_at),
        ),
      )
      .limit(1);
    if (!breed) {
      throw new NotFoundException(
        `Breed with ID '${breedId}' is not available in this animal's operational scope.`,
      );
    }
    return { farmId };
  }

  private scopedStageQuery(
    stageId: string,
    tenantId: string,
    animal: { company_id: string; nob_id: string; lob_id: string },
  ) {
    return this.db
      .select()
      .from(schema.stageMaster)
      .where(
        and(
          eq(schema.stageMaster.stage_id, stageId),
          eq(schema.stageMaster.tenant_id, tenantId),
          eq(schema.stageMaster.company_id, animal.company_id),
          eq(schema.stageMaster.nob_id, animal.nob_id),
          eq(schema.stageMaster.lob_id, animal.lob_id),
          eq(schema.stageMaster.is_active, true),
          isNull(schema.stageMaster.deleted_at),
        ),
      );
  }

  private assertPlacementFieldUnchanged(
    requested: string | null | undefined,
    current: string | null | undefined,
    label: string,
    route: string,
  ): void {
    if (requested !== undefined && requested !== current) {
      throw new BadRequestException(`${label} changes must use the ${route}.`);
    }
  }

  /**
   * Spec: "At the time of a slaughter entry the system must check that today minus the
   * last administration date for each medicine given to that animal is greater than or
   * equal to withdrawal_days. Block the slaughter if not." Reduced in JS rather than a SQL
   * GROUP BY. Both medication logs and batch treatments record administrations;
   * treatment-specific withdrawal days take precedence over master defaults.
   */
  private async activeWithdrawalPeriods(animalId: string, asOfDate: string) {
    const medicationRows = await this.db
      .select({
        item_id: schema.itemMaster.item_id,
        item_name: schema.itemMaster.item_name,
        item_type: schema.itemMaster.item_type,
        withdrawal_days: schema.itemMaster.withdrawal_days,
        administered_date: schema.animalMedicationLog.administered_date,
      })
      .from(schema.animalMedicationLog)
      .innerJoin(
        schema.itemMaster,
        eq(schema.animalMedicationLog.item_id, schema.itemMaster.item_id),
      )
      .where(eq(schema.animalMedicationLog.animal_id, animalId));
    const treatmentRows = await this.db
      .select({
        item_id: schema.itemMaster.item_id,
        item_name: schema.itemMaster.item_name,
        item_type: schema.itemMaster.item_type,
        withdrawal_days: schema.batchTreatmentDetail.withdrawal_days,
        master_withdrawal_days: schema.itemMaster.withdrawal_days,
        administered_date: schema.batchTransaction.transaction_date,
      })
      .from(schema.batchTransaction)
      .innerJoin(
        schema.batchTreatmentDetail,
        eq(
          schema.batchTreatmentDetail.transaction_id,
          schema.batchTransaction.transaction_id,
        ),
      )
      .innerJoin(
        schema.itemMaster,
        eq(schema.itemMaster.item_id, schema.batchTransaction.item_id),
      )
      .where(
        and(
          eq(schema.batchTransaction.animal_id, animalId),
          isNull(schema.batchTransaction.reversed_at),
          eq(schema.batchTransaction.transaction_type, 'CONSUMPTION'),
          sql`${schema.batchTransaction.quantity} > 0`,
        ),
      );
    const rows = [
      ...medicationRows,
      ...treatmentRows.map((row) => ({
        ...row,
        withdrawal_days: row.withdrawal_days ?? row.master_withdrawal_days,
      })),
    ];
    const dayMs = 86400000;
    const asOfMs = new Date(asOfDate).getTime();
    // Recorded treatment durations can differ between doses. The most recent
    // dose must not erase an earlier dose whose withdrawal expires later.
    const latestExpiryByItem = new Map<
      string,
      { item_name: string; expiry: number; lastDose: string }
    >();
    for (const row of rows) {
      if (
        row.withdrawal_days == null ||
        !['MEDICINE', 'VACCINE'].includes(row.item_type)
      )
        continue;
      const expiry =
        new Date(row.administered_date).getTime() +
        Number(row.withdrawal_days) * dayMs;
      const existing = latestExpiryByItem.get(row.item_id);
      if (!existing || expiry > existing.expiry) {
        latestExpiryByItem.set(row.item_id, {
          item_name: row.item_name,
          expiry,
          lastDose: row.administered_date,
        });
      }
    }
    return [...latestExpiryByItem.values()]
      .filter((row) => row.expiry > asOfMs)
      .map((row) => ({
        item_name: row.item_name,
        daysRemaining: Math.ceil((row.expiry - asOfMs) / dayMs),
        lastDose: row.lastDose,
      }));
  }

  private async assertWithdrawalPeriodsElapsed(
    animalId: string,
    disposalDate: string,
  ) {
    const withdrawals = await this.activeWithdrawalPeriods(
      animalId,
      disposalDate,
    );
    if (withdrawals.length) {
      const violations = withdrawals.map(
        (row) =>
          `${row.item_name} (${row.daysRemaining} day(s) remaining, last dose ${row.lastDose})`,
      );
      throw new BadRequestException(
        `Cannot slaughter — withdrawal period not elapsed for: ${violations.join('; ')}`,
      );
    }
  }

  /**
   * Animal codes were always drawn from the ANIMAL_PIGGERY series, so a dairy
   * cow or a layer bird would be issued a code like PIG-2026-0001. The series
   * is now resolved from the animal's line of business, falling back to a
   * tenant-wide ANIMAL series and finally to ANIMAL_PIGGERY so existing
   * piggery tenants keep their numbering unchanged.
   */
  private async generateAnimalCode(
    lobId: string,
    tenantId: string,
    companyId: string,
    manualCode?: string,
    record: Record<string, unknown> = {},
  ): Promise<string> {
    const [lob] = await this.db
      .select({ lob_code: schema.lobMaster.lob_code })
      .from(schema.lobMaster)
      .where(eq(schema.lobMaster.lob_id, lobId))
      .limit(1);

    if (manualCode)
      return this.numberSeriesService.manualCode(
        'ANIMAL',
        manualCode,
        tenantId,
        companyId,
        lob?.lob_code?.toUpperCase(),
      );

    const candidates = [
      lob?.lob_code ? `ANIMAL_${lob.lob_code.toUpperCase()}` : null,
      'ANIMAL',
      'ANIMAL_PIGGERY',
    ].filter((x): x is string => !!x);

    let lastError: unknown;
    for (const seriesCode of candidates) {
      try {
        return await this.numberSeriesService.generateNext(
          seriesCode,
          tenantId,
          companyId,
          undefined,
          record,
        );
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  async create(dto: CreateAnimalDto, tenantId: string, userPayload?: any) {
    // Number issuance, the Animal row, its IAS 41 opening ledger entry, and
    // audit are one creation. Any failure must roll the whole operation back.
    return withTenantTransaction(this.cls, async () => {
      assertTypeFitsGender(dto.animal_type, dto.gender);
      assertGiltTeatCount(dto.animal_type, dto.no_of_teats);
      // Resolved here, beside the other cheap guards, rather than down at the
      // insert: generateAnimalCode() consumes a number series, and a create that
      // fails after it has run leaves a permanent hole in the animal codes. One
      // did — a create refused for an out-of-range age still burned PIG-2026-0022,
      // and the register jumped straight from 0021 to 0023.
      const ageAtEntryWeeks = resolveAgeAtEntryWeeks(
        dto.dob,
        dto.entry_date,
        dto.age_at_entry_weeks,
      );
      assertProductionDatesOrdered(
        dto.dob,
        dto.productive_life_start,
        dto.expected_cull_date,
      );

      const scope = farmScope(this.cls);
      // Every refusal below lands before the insert: the create used to write the
      // row under the caller's company and LOB and only then 404 on read-back.
      assertCompanyInScope(scope, dto.company_id);
      // A restricted user's animal must stand on a farm, or no farm scope would
      // ever show it again — including to the user who created it.
      const requestScope = this.cls.get('farmScope');
      if (requestScope && !dto.current_location_id && !dto.current_batch_id) {
        throw new BadRequestException(
          'Choose where this animal is: a batch or a location on your farm.',
        );
      }

      await this.assertExists(
        this.db
          .select()
          .from(schema.companyMaster)
          .where(
            and(
              eq(schema.companyMaster.company_id, dto.company_id),
              eq(schema.companyMaster.tenant_id, tenantId),
            ),
          ),
        'Company',
        dto.company_id,
      );

      // NOB/LOB are no longer asked on the form — derive them from the company's
      // operational areas (an explicit dto value, if a caller still sends one,
      // wins). animal_register.nob_id/lob_id are NOT NULL, so an ambiguous
      // company (operational areas split across LOBs) surfaces a clear error
      // here rather than a raw DB constraint failure.
      const resolved = await this.nobLobResolution.resolve(
        tenantId,
        dto.company_id,
        {
          nob_id: dto.nob_id,
          lob_id: dto.lob_id,
        },
      );
      if (!resolved.nob_id || !resolved.lob_id) {
        throw new BadRequestException(
          "Cannot determine this animal's Nature of Business / Line of Business — this company's operational areas span multiple business verticals. Choose the Nature of Business and Line of Business explicitly.",
        );
      }
      const nobId = resolved.nob_id;
      const lobId = resolved.lob_id;
      // After resolution, because an explicit dto.lob_id wins it and must not
      // carry a restricted user into another line of business.
      assertLobInScope(scope, lobId);

      await this.assertExists(
        this.db
          .select()
          .from(schema.nobMaster)
          .where(eq(schema.nobMaster.nob_id, nobId)),
        'NOB',
        nobId,
      );
      await this.assertExists(
        this.db
          .select()
          .from(schema.lobMaster)
          .where(eq(schema.lobMaster.lob_id, lobId)),
        'LOB',
        lobId,
      );
      await this.assertExists(
        this.breedQuery(dto.breed_id, tenantId, dto.company_id),
        'Breed',
        dto.breed_id,
      );
      await this.assertExists(
        this.db
          .select()
          .from(schema.itemMaster)
          .where(
            and(
              eq(schema.itemMaster.item_id, dto.item_id),
              eq(schema.itemMaster.tenant_id, tenantId),
              eq(schema.itemMaster.company_id, dto.company_id),
            ),
          ),
        'Item',
        dto.item_id,
      );

      // COND rules from the spec: source_receipt_id required for imported purchased entries,
      // source_batch_id required for on-farm births. For local purchases, source_receipt_id is optional;
      // if omitted, acquisition_cost must be provided manually.
      if (dto.entry_type === 'PURCHASED_IMPORTED' && !dto.source_receipt_id) {
        throw new BadRequestException(
          `Select the source GRN when the entry type is Purchased (Imported).`,
        );
      }
      if (dto.entry_type === 'BORN_ON_FARM' && !dto.source_batch_id) {
        throw new BadRequestException(
          `Select the source batch when the entry type is Born on Farm.`,
        );
      }

      // A purchased animal's cost is a fact on the receipt it arrived on when a receipt is provided.
      // Derived here and the caller's value discarded, so the register and the receipt cannot drift apart.
      // If no receipt is provided (allowed for local purchases, on-farm births, transfers), acquisition_cost
      // must be provided by the caller.
      let acquisitionCost = dto.acquisition_cost;
      // An animal registered from a GRN (Rishi, 14 Oct): a biological asset is not stock. The GRN is a positive entry
      // in the Bio Asset Ledger, and each animal registered from it is taken from that entry (its remaining counts
      // down), so a GRN of 5 registers 5. The GRN and its entries are locked first, so two registrations at once cannot
      // both take its last animal.
      let receiptUom: string | null = null;
      let sourceEntryId: string | null = null;
      if (dto.source_receipt_id) {
        // A receipt reaches a farm through the warehouse it was received into.
        const [receipt] = await this.db
          .select({
            receipt_no: schema.goodsReceipt.receipt_no,
            status: schema.goodsReceipt.status,
          })
          .from(schema.goodsReceipt)
          .where(
            and(
              eq(schema.goodsReceipt.receipt_id, dto.source_receipt_id),
              eq(schema.goodsReceipt.tenant_id, tenantId),
              eq(schema.goodsReceipt.company_id, dto.company_id),
              ...locationReferenceScopeConditions(
                scope,
                schema.goodsReceipt.warehouse_id,
              ),
            ),
          )
          .limit(1)
          .for('update');
        if (!receipt)
          throw new NotFoundException(
            `Goods receipt with ID '${dto.source_receipt_id}' not found.`,
          );

        if (receipt.status !== 'POSTED') {
          throw new BadRequestException(
            `GRN ${receipt.receipt_no} is not posted yet. Post the GRN first, then register its animals.`,
          );
        }
        // The GRN's Bio Asset Ledger entries for this item (one per GRN line), in line order: the animal is taken from
        // the first that still has one remaining.
        const B = schema.bioAssetLedger;
        const grnEntries = await this.db
          .select({
            entry_id: B.entry_id,
            remaining: B.remaining_quantity,
            rate: B.cost_amount_each_unit,
            uom: B.uom,
          })
          .from(B)
          .innerJoin(
            schema.goodsReceiptLine,
            eq(schema.goodsReceiptLine.line_id, B.document_line_id),
          )
          .where(
            and(
              bioEventCondition(B, 'PURCHASE'),
              eq(schema.goodsReceiptLine.receipt_id, dto.source_receipt_id),
              eq(schema.goodsReceiptLine.item_id, dto.item_id),
            ),
          )
          .orderBy(schema.goodsReceiptLine.line_no)
          .for('update');
        if (!grnEntries.length) {
          throw new BadRequestException(
            `The source GRN has no line for this animal's item, so there is no purchase price to read. Either the wrong receipt was chosen or the wrong item.`,
          );
        }
        const grnEntry = grnEntries.find((e) => Number(e.remaining ?? 0) >= 1);
        if (!grnEntry) {
          throw new BadRequestException(
            `GRN ${receipt.receipt_no} has no animals of this item left to register: every one it received is already registered.`,
          );
        }
        if (grnEntry.rate === null || grnEntry.rate === undefined) {
          throw new BadRequestException(
            `The source GRN line for this animal's item carries no rate, so the acquisition cost cannot be derived from it.`,
          );
        }
        // Taken from the GRN's entry: one fewer remaining there, and the animal's +1 names it.
        await this.db
          .update(B)
          .set({ remaining_quantity: sql`${B.remaining_quantity} - 1` })
          .where(eq(B.entry_id, grnEntry.entry_id));
        sourceEntryId = grnEntry.entry_id;
        receiptUom = grnEntry.uom;
        acquisitionCost = Number(grnEntry.rate);
      }

      if (
        acquisitionCost === undefined ||
        acquisitionCost === null ||
        Number.isNaN(Number(acquisitionCost))
      ) {
        throw new BadRequestException(
          `Acquisition cost is required for a '${dto.entry_type}' entry when no source GRN is provided.`,
        );
      }
      if (dto.source_batch_id) {
        await this.assertExists(
          this.scopedBatchQuery(dto.source_batch_id, tenantId, dto.company_id),
          'Batch',
          dto.source_batch_id,
        );
      }
      let sireRow: any;
      let damRow: any;
      if (dto.sire_animal_id) {
        sireRow = await this.assertExists(
          this.scopedAnimalQuery(dto.sire_animal_id, tenantId, dto.company_id),
          'Sire animal',
          dto.sire_animal_id,
        );
      }
      if (dto.dam_animal_id) {
        damRow = await this.assertExists(
          this.scopedAnimalQuery(dto.dam_animal_id, tenantId, dto.company_id),
          'Dam animal',
          dto.dam_animal_id,
        );
      }
      let placementFarmId: string | null = null;
      if (dto.current_batch_id || dto.current_location_id) {
        const placement = await this.assertOperationalPlacement(
          {
            company_id: dto.company_id,
            nob_id: nobId,
            lob_id: lobId,
            breed_id: dto.breed_id,
            current_batch_id: dto.current_batch_id,
            current_location_id: dto.current_location_id,
          },
          tenantId,
        );
        placementFarmId = placement.farmId;
        if (dto.current_batch_id && !dto.current_stage_id) {
          throw new BadRequestException(
            "Choose the animal's current Stage when placing it in a Batch.",
          );
        }
      }
      if (dto.current_stage_id) {
        const stageRow = await this.assertExists(
          this.scopedStageQuery(dto.current_stage_id, tenantId, {
            company_id: dto.company_id,
            nob_id: nobId,
            lob_id: lobId,
          }),
          'Stage',
          dto.current_stage_id,
        );
        assertStageFitsAnimal(stageRow, {
          gender: dto.gender,
          animal_code: dto.animal_code,
        });
      }
      // The animal's farm is its location's, or its batch's when it has no
      // location (animalOnFarm) — a farmless batch leaves it on no farm at all.
      if (requestScope && !placementFarmId) {
        throw new BadRequestException(
          'Choose where this animal is: a batch or a location on your farm.',
        );
      }

      const rfidTag = this.normalizeRfid(dto.rfid_tag);
      if (rfidTag) await this.assertRfidFree(rfidTag, tenantId);

      const animalId = randomUUID();
      const animalCode = await this.generateAnimalCode(
        lobId,
        tenantId,
        dto.company_id,
        dto.animal_code,
        dto as unknown as Record<string, unknown>,
      );
      const totalOpeningAssetValue = acquisitionCost;

      const newAnimal = {
        animal_id: animalId,
        tenant_id: tenantId,
        company_id: dto.company_id,
        nob_id: nobId,
        lob_id: lobId,
        animal_code: animalCode,
        animal_type: dto.animal_type,
        breed_id: dto.breed_id,
        gender: dto.gender,
        dob: dto.dob || null,
        age_at_entry_weeks: ageAtEntryWeeks,
        entry_type: dto.entry_type,
        entry_date: dto.entry_date,
        source_receipt_id: dto.source_receipt_id || null,
        source_batch_id: dto.source_batch_id || null,
        item_id: dto.item_id,
        rfid_tag: rfidTag,
        ear_tag_image_url: dto.ear_tag_image_url || null,
        sire_animal_id: dto.sire_animal_id || null,
        dam_animal_id: dto.dam_animal_id || null,
        // D42: what the papers say, for a parent not registered here. Kept for
        // every animal whatever its entry type, and independent of the two ids above.
        // A registered parent fills its own serial automatically; the typed value
        // is only for a parent that is not registered here.
        sire_serial_no:
          this.parentReference(sireRow) ?? (dto.sire_serial_no?.trim() || null),
        dam_serial_no:
          this.parentReference(damRow) ?? (dto.dam_serial_no?.trim() || null),
        acquisition_cost: acquisitionCost.toString(),
        total_opening_asset_value: totalOpeningAssetValue.toString(),
        current_bio_asset_value: totalOpeningAssetValue.toString(),
        total_amortised: '0.0000',
        book_value: totalOpeningAssetValue.toString(),
        current_stage_id: dto.current_stage_id || null,
        current_batch_id: dto.current_batch_id || null,
        current_location_id: dto.current_location_id || null,
        productive_life_start: dto.productive_life_start || null,
        status: dto.status || 'ACTIVE',
        // A teat count is recorded for a female only; one sent for a male is dropped.
        no_of_teats: dto.gender === 'F' ? (dto.no_of_teats ?? null) : null,
        expected_cull_date: dto.expected_cull_date || null,
        tsi: dto.tsi?.toString() ?? null,
        // grading is a number 0–99 in the DTO; the column is varchar(20), so it
        // is stored as text. ?? not ||: grading 0 is a valid grade, not an
        // absence of one.
        grading: dto.grading?.toString() ?? null,
        notes: dto.notes || null,
        is_active: true,
        created_by: userPayload?.userId || null,
        updated_by: userPayload?.userId || null,
      };

      await this.db.insert(schema.animalRegister).values(newAnimal);
      // Placed straight into an ACTIVE batch, she joins its head count, value and stage counts.
      const joinedBatch = await this.batchService.recordAnimalEntry(
        newAnimal,
        dto.entry_date,
        tenantId,
        userPayload,
      );

      // Record IAS 41 Opening Acquisition in bio_asset_ledger for this tagged animal
      await this.db.insert(schema.bioAssetLedger).values({
        entry_id: randomUUID(),
        tenant_id: tenantId,
        company_id: dto.company_id,
        bio_asset_item_id: dto.item_id,
        animal_id: animalId,
        // The Bio Asset Ledger's +1 for this animal (Rishi, 14 Oct), where it stands, in its GRN's UOM.
        ...bioCodes.registration(),
        source_entry_id: sourceEntryId,
        warehouse_id: dto.current_location_id || null,
        uom: receiptUom ?? 'HEAD',
        document_no: animalCode,
        posting_date: dto.entry_date,
        batch_id: joinedBatch?.batch_id ?? null,
        batch_no: joinedBatch?.batch_no ?? null,
        stage: dto.current_stage_id || null,
        status: 'ACTIVE',
        quantity: '1.0000',
        cost_amount: totalOpeningAssetValue.toString(),
        cost_amount_each_unit: totalOpeningAssetValue.toString(),
        costing_method: 'COST_ACCUMULATION',
        // The resolved values: the dto's are absent whenever the company's
        // operational areas supplied them, which left the ledger row without a LOB.
        nob_id: nobId,
        lob_id: lobId,
        created_by: userPayload?.userId || null,
      });

      await this.postAcquisitionJournal(
        {
          animalCode,
          companyId: dto.company_id,
          entryType: dto.entry_type,
          fromReceipt: !!dto.source_receipt_id,
          amount: totalOpeningAssetValue,
          date: dto.entry_date,
          nobId,
          lobId,
          itemId: dto.item_id,
        },
        tenantId,
        userPayload,
      );

      await this.auditService.log({
        tenantId,
        companyId: dto.company_id,
        userId: userPayload?.userId,
        action: 'CREATE',
        entityName: 'animal_register',
        entityId: animalId,
        newValues: newAnimal,
      });

      // The date her costing begins, from her item's start period. An item with no costing terms leaves her uncosted (not an error);
      // a problem with the costing setup must not stop a registration, so it is logged.
      try {
        await this.bioCosting.assignAnimal(animalId, tenantId);
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        this.logger.warn(
          `Animal ${animalCode} was registered without a costing start date: ${error.message}`,
        );
      }

      // An animal-wise batch's stage schedulers count its live animals; this one has just joined its batch.
      if (dto.current_batch_id)
        await this.batchService.syncSchedulerCounts(dto.current_batch_id);

      return this.findOne(animalId);
    });
  }

  async lookupByTag(tag: string, tenantId: string) {
    const trimmed = tag.trim();
    if (!trimmed) {
      throw new BadRequestException(
        'Tag / Code query parameter cannot be empty.',
      );
    }

    // The pen she stands in and the farm it belongs to, so a scanned label says where to find her.
    const pen = aliasedTable(schema.locationMaster, 'pen');
    const farm = aliasedTable(schema.locationMaster, 'farm');
    const rows = await this.db
      .select({
        animal: schema.animalRegister,
        breed: schema.breedMaster,
        stage: schema.stageMaster,
        batch: schema.batchHeader,
        pen: { code: pen.location_code, name: pen.location_name },
        farm: { code: farm.location_code, name: farm.location_name },
      })
      .from(schema.animalRegister)
      .leftJoin(
        schema.breedMaster,
        eq(schema.animalRegister.breed_id, schema.breedMaster.breed_id),
      )
      .leftJoin(
        schema.stageMaster,
        eq(schema.animalRegister.current_stage_id, schema.stageMaster.stage_id),
      )
      .leftJoin(
        schema.batchHeader,
        eq(schema.animalRegister.current_batch_id, schema.batchHeader.batch_id),
      )
      .leftJoin(
        pen,
        eq(schema.animalRegister.current_location_id, pen.location_id),
      )
      .leftJoin(farm, eq(pen.farm_id, farm.location_id))
      .where(
        and(
          eq(schema.animalRegister.tenant_id, tenantId),
          // The same company/area boundary the register list applies, so a code scanned here never opens an animal the list would not show.
          ...masterScopeConditions(this.cls, schema.animalRegister),
          ...animalScopeConditions(farmScope(this.cls)),
          or(
            eq(schema.animalRegister.rfid_tag, trimmed),
            eq(schema.animalRegister.animal_code, trimmed),
            eq(schema.animalRegister.animal_id, trimmed),
          ),
        ),
      )
      .limit(1);

    if (rows.length === 0) {
      throw new NotFoundException(
        `No animal found matching RFID tag or animal code '${trimmed}'.`,
      );
    }

    const { animal, breed, stage, batch, pen: penRow, farm: farmRow } = rows[0];

    const activeWithdrawals = await this.activeWithdrawalPeriods(
      animal.animal_id,
      new Date().toISOString().slice(0, 10),
    );

    return {
      ...animal,
      breed_name: breed?.breed_name,
      stage_name: stage?.stage_name,
      // batch_header's column is batch_no — `batch_code` does not exist on it,
      // so this field was always undefined and the animal never showed its batch.
      batch_no: batch?.batch_no,
      location_code: penRow?.code ?? null,
      location_name: penRow?.name ?? null,
      farm_name: farmRow?.name ?? null,
      hasActiveWithdrawal: activeWithdrawals.length > 0,
      activeWithdrawals,
    };
  }

  async findOne(id: string) {
    const [row] = await this.db
      .select({
        animal: schema.animalRegister,
        source_grn_id: schema.goodsReceipt.receipt_id,
        source_grn_no: schema.goodsReceipt.receipt_no,
        source_grn_date: schema.goodsReceipt.posting_date,
      })
      .from(schema.animalRegister)
      .leftJoin(
        schema.goodsReceipt,
        eq(
          schema.goodsReceipt.receipt_id,
          schema.animalRegister.source_receipt_id,
        ),
      )
      .where(
        and(
          eq(schema.animalRegister.animal_id, id),
          ...animalScopeConditions(farmScope(this.cls)),
        ),
      )
      .limit(1);

    if (!row) {
      throw new NotFoundException(`Animal with ID '${id}' not found.`);
    }
    const animal = row.animal;
    // book_value / total_amortised / current_bio_asset_value on the row are a cache that has gone stale before;
    // the card shows what her bio-asset ledger says (an animal the ledger has never seen keeps the column).
    const value = await this.animalBookValue.valueOf(id);
    const card = !value.hasRows
      ? animal
      : {
          ...animal,
          book_value: value.bookValue.toFixed(4),
          total_amortised: value.amortised.toFixed(4),
          current_bio_asset_value: value.bookValue.toFixed(4),
          // Where the book value came from, for the costing screens: what she cost to buy, what was capitalised into her before her start,
          // and what fair value has added or taken off since.
          bio_acquisition: value.acquisition.toFixed(4),
          bio_capitalised: value.capitalised.toFixed(4),
          bio_fair_value_adjusted: value.fairValue.toFixed(4),
          // What has left her ledger (cost handed to a litter, a write-off), negative; without it the figures above do not add up to her book value.
          bio_exits: value.exits.toFixed(4),
        };
    // What the costing says about her: the residual in force and whether it is hers or the company's, and her latest month's charge. The
    // register's own residual_value and amortisation_monthly columns are an old place for these and are no longer typed on the card.
    // Where she came from, by name: the goods receipt she arrived on, or the batch or litter she was born in, never the id.
    // The goods receipt she arrived on is joined in the query above; sourceLabels adds the names behind the batch or litter.
    const sources = {
      ...(await this.sourceLabels(animal)),
      source_grn_id: row.source_grn_id,
      source_grn_no: row.source_grn_no,
      source_grn_date: row.source_grn_date,
    };
    try {
      const costing = await this.bioCostingResidual.forAnimal(
        id,
        animal.tenant_id,
      );
      return {
        ...card,
        ...sources,
        residual_effective: costing.residual,
        residual_source: costing.source,
        costing_method: costing.costing_method,
        last_run_date: costing.last_run_date,
        next_due_date: costing.next_due_date,
        costing_item_code: costing.costing_item_code,
        amortisation_monthly:
          costing.latest_amortisation != null
            ? costing.latest_amortisation.toFixed(4)
            : card.amortisation_monthly,
        latest_amortisation_date: costing.latest_amortisation_date,
      };
    } catch (error) {
      this.logger.warn(
        `Residual for animal ${id} could not be read: ${(error as Error).message}`,
      );
      return { ...card, ...sources };
    }
  }

  /**
   * The names behind an animal's source ids: the goods receipt number, the source batch's number, and, where that batch is a litter (a piglet lot made at a
   * farrowing), the litter by its sow and date ("Litter of PIG-2025-0013, farrowed 2026-05-29 (LOT-00004)"). Null where she has no such source.
   */
  async sourceLabels(animal: {
    source_receipt_id?: string | null;
    source_batch_id?: string | null;
  }) {
    let receiptNo: string | null = null;
    let batchNo: string | null = null;
    let batchLabel: string | null = null;
    if (animal.source_receipt_id) {
      const [receipt] = await this.db
        .select({ receipt_no: schema.goodsReceipt.receipt_no })
        .from(schema.goodsReceipt)
        .where(eq(schema.goodsReceipt.receipt_id, animal.source_receipt_id))
        .limit(1);
      receiptNo = receipt?.receipt_no ?? null;
    }
    if (animal.source_batch_id) {
      const [batch] = await this.db
        .select({
          batch_no: schema.batchHeader.batch_no,
          is_litter_lot: schema.batchHeader.is_litter_lot,
        })
        .from(schema.batchHeader)
        .where(eq(schema.batchHeader.batch_id, animal.source_batch_id))
        .limit(1);
      batchNo = batch?.batch_no ?? null;
      batchLabel = batchNo;
      if (batch?.is_litter_lot) {
        const [litter] = await this.db
          .select({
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
            eq(schema.farrowingRecord.piglet_batch_id, animal.source_batch_id),
          )
          .limit(1);
        if (litter)
          batchLabel = `Litter of ${litter.sow}, farrowed ${String(litter.farrowed).slice(0, 10)}${litter.lot_no ? ` (${litter.lot_no})` : ''}`;
      }
    }
    return {
      source_receipt_no: receiptNo,
      source_batch_no: batchNo,
      source_batch_label: batchLabel,
    };
  }

  async findAll(query: QueryAnimalDto, tenantId: string) {
    const conditions: any[] = [eq(schema.animalRegister.tenant_id, tenantId)];

    if (!query.includeDisposed)
      conditions.push(eq(schema.animalRegister.is_active, true));
    conditions.push(
      ...masterScopeConditions(
        this.cls,
        schema.animalRegister,
        query.companyId,
      ),
    );
    conditions.push(...animalScopeConditions(farmScope(this.cls)));
    if (query.breedId)
      conditions.push(eq(schema.animalRegister.breed_id, query.breedId));
    if (query.animalType)
      conditions.push(eq(schema.animalRegister.animal_type, query.animalType));
    // D42: the Sire picker lists males, the Dam picker females.
    if (query.gender)
      conditions.push(eq(schema.animalRegister.gender, query.gender));
    if (query.status)
      conditions.push(eq(schema.animalRegister.status, query.status));
    if (query.currentBatchId)
      conditions.push(
        eq(schema.animalRegister.current_batch_id, query.currentBatchId),
      );
    if (query.unassignedOnly)
      conditions.push(isNull(schema.animalRegister.current_batch_id));
    if (query.currentLocationId)
      conditions.push(
        eq(schema.animalRegister.current_location_id, query.currentLocationId),
      );
    if (query.search) {
      conditions.push(
        or(
          like(schema.animalRegister.animal_code, `%${query.search}%`),
          like(schema.animalRegister.animal_type, `%${query.search}%`),
          like(schema.animalRegister.rfid_tag, `%${query.search}%`),
        ),
      );
    }

    conditions.push(
      ...listFilterConditions(schema.animalRegister, query.filter),
    );

    // The register reports its total the way every other master list does, so
    // the list screen can page the whole table. Without it MasterDataTable has
    // only its "rows + 1" fallback, which showed a 65-animal register as 26.
    return runMasterList(
      this.db,
      schema.animalRegister,
      conditions,
      query,
      schema.animalRegister.animal_code,
    );
  }

  async update(
    id: string,
    dto: UpdateAnimalDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const animal = await this.findOne(id);

    this.assertPlacementFieldUnchanged(
      dto.current_batch_id,
      animal.current_batch_id,
      'Batch',
      'transfer workflow',
    );
    this.assertPlacementFieldUnchanged(
      dto.current_location_id,
      animal.current_location_id,
      'Location',
      'transfer workflow',
    );
    this.assertPlacementFieldUnchanged(
      dto.current_stage_id,
      animal.current_stage_id,
      'Stage',
      'stage transition workflow',
    );

    // Changing to the same value is not a disposal, so re-saving a form that
    // shows an already-disposed animal is still allowed.
    if (dto.status && dto.status !== animal.status) {
      if (DISPOSAL_ONLY_STATUSES.has(dto.status)) {
        throw new BadRequestException(
          `'${dto.status}' records that the animal has left the herd and must be set through Dispose, which checks medicine withdrawal periods and posts the gain or loss on disposal.`,
        );
      }
    }

    assertGiltTeatCount(animal.animal_type, dto.no_of_teats);

    // Bound to the animal's own company and the caller's scope — see the note above breedQuery().
    if (dto.breed_id && dto.breed_id !== animal.breed_id) {
      await this.assertOperationalPlacement(animal, tenantId, dto.breed_id);
    }
    let sireRow: any;
    let damRow: any;
    if (dto.sire_animal_id) {
      if (dto.sire_animal_id === id) {
        throw new BadRequestException('An animal cannot be its own sire.');
      }
      sireRow = await this.assertExists(
        this.scopedAnimalQuery(dto.sire_animal_id, tenantId, animal.company_id),
        'Sire animal',
        dto.sire_animal_id,
      );
    }
    if (dto.dam_animal_id) {
      if (dto.dam_animal_id === id) {
        throw new BadRequestException('An animal cannot be its own dam.');
      }
      damRow = await this.assertExists(
        this.scopedAnimalQuery(dto.dam_animal_id, tenantId, animal.company_id),
        'Dam animal',
        dto.dam_animal_id,
      );
    }
    const nextRfid =
      dto.rfid_tag !== undefined ? this.normalizeRfid(dto.rfid_tag) : undefined;
    if (nextRfid && nextRfid !== animal.rfid_tag)
      await this.assertRfidFree(nextRfid, tenantId, id);

    const updates: any = {
      updated_by: userPayload?.userId || null,
      updated_at: toMysqlTimestamp(),
    };

    if (dto.breed_id !== undefined) updates.breed_id = dto.breed_id;
    if (dto.dob !== undefined) updates.dob = dto.dob;
    // Her birth date moves her costing start (or, once anything is booked on it, is refused). She is costed by her item's terms or by a profile; with
    // neither there is nothing to move and the call returns null.
    if (
      dto.dob !== undefined &&
      String(dto.dob).slice(0, 10) !== String(animal.dob ?? '').slice(0, 10)
    ) {
      const start = await this.bioCosting.startForNewBirthDate(
        id,
        String(dto.dob).slice(0, 10),
        tenantId,
      );
      if (start) updates.costing_start_date = start;
    }
    // entry_date is not editable, so the animal's own is always the second
    // term. Recomputed rather than copied through: an edited dob that left a
    // stale age behind would contradict itself on the very screen that shows
    // both, and a typed age sent for an animal that has a dob loses to the dob.
    if (dto.dob !== undefined || dto.age_at_entry_weeks !== undefined) {
      updates.age_at_entry_weeks = resolveAgeAtEntryWeeks(
        dto.dob !== undefined ? dto.dob : animal.dob,
        animal.entry_date,
        dto.age_at_entry_weeks,
      );
    }
    assertProductionDatesOrdered(
      dto.dob !== undefined ? dto.dob : animal.dob,
      dto.productive_life_start !== undefined
        ? dto.productive_life_start
        : animal.productive_life_start,
      dto.expected_cull_date !== undefined
        ? dto.expected_cull_date
        : animal.expected_cull_date,
    );
    if (nextRfid !== undefined) updates.rfid_tag = nextRfid;
    if (dto.ear_tag_image_url !== undefined)
      updates.ear_tag_image_url = dto.ear_tag_image_url;
    if (dto.sire_animal_id !== undefined)
      updates.sire_animal_id = dto.sire_animal_id;
    // D42: emptying the box clears the stored number.
    if (sireRow) updates.sire_serial_no = this.parentReference(sireRow);
    else if (dto.sire_serial_no !== undefined)
      updates.sire_serial_no = dto.sire_serial_no?.trim() || null;
    if (damRow) updates.dam_serial_no = this.parentReference(damRow);
    else if (dto.dam_serial_no !== undefined)
      updates.dam_serial_no = dto.dam_serial_no?.trim() || null;
    if (dto.dam_animal_id !== undefined)
      updates.dam_animal_id = dto.dam_animal_id;
    if (dto.parity_count !== undefined) updates.parity_count = dto.parity_count;
    if (dto.total_piglets_born_live !== undefined)
      updates.total_piglets_born_live = dto.total_piglets_born_live;
    if (dto.total_piglets_weaned !== undefined)
      updates.total_piglets_weaned = dto.total_piglets_weaned;
    if (dto.productive_life_start !== undefined)
      updates.productive_life_start = dto.productive_life_start;
    if (dto.expected_cull_date !== undefined)
      updates.expected_cull_date = dto.expected_cull_date;
    if (dto.status !== undefined) updates.status = dto.status;
    if (dto.no_of_teats !== undefined)
      updates.no_of_teats = animal.gender === 'F' ? dto.no_of_teats : null;
    if (dto.tsi !== undefined) updates.tsi = dto.tsi?.toString() ?? null;
    if (dto.grading !== undefined)
      updates.grading = dto.grading?.toString() ?? null;
    if (dto.notes !== undefined) updates.notes = dto.notes;

    await this.db
      .update(schema.animalRegister)
      .set(updates)
      .where(eq(schema.animalRegister.animal_id, id));

    await this.auditService.log({
      tenantId,
      companyId: animal.company_id,
      userId: userPayload?.userId,
      action: 'UPDATE',
      entityName: 'animal_register',
      entityId: id,
      oldValues: animal,
      newValues: updates,
    });

    return this.findOne(id);
  }

  /**
   * Animals are never physically deleted (spec: "must never be physically deleted").
   * Disposal is its own action rather than a generic remove()/restore() toggle —
   * it records how/when/for-how-much the animal left, and computes the gain/loss
   * only when book_value is already known (it's a plain column in this phase, not
   * ledger-derived — see schema.ts's animal_register comment).
   */
  async dispose(
    id: string,
    dto: DisposeAnimalDto,
    tenantId: string,
    userPayload?: any,
    opts?: { conversion?: boolean },
  ) {
    return withTenantTransaction(this.cls, async () => {
      // Treatment posting locks this same animal after its batch. A death posts
      // to the batch too (below), so it takes the batch lock first as well —
      // otherwise the two would lock the same pair in opposite order.
      if (dto.disposal_type === 'DIED') {
        const [peek] = await this.db
          .select({ current_batch_id: schema.animalRegister.current_batch_id })
          .from(schema.animalRegister)
          .where(
            and(
              eq(schema.animalRegister.animal_id, id),
              eq(schema.animalRegister.tenant_id, tenantId),
            ),
          )
          .limit(1);
        if (peek?.current_batch_id) {
          await this.db
            .select({ batch_id: schema.batchHeader.batch_id })
            .from(schema.batchHeader)
            .where(eq(schema.batchHeader.batch_id, peek.current_batch_id))
            .for('update');
        }
      }
      const [animal] = await this.db
        .select()
        .from(schema.animalRegister)
        .where(
          and(
            eq(schema.animalRegister.animal_id, id),
            eq(schema.animalRegister.tenant_id, tenantId),
            ...animalScopeConditions(farmScope(this.cls)),
          ),
        )
        .for('update');
      if (!animal) throw new NotFoundException(`Animal '${id}' not found.`);

      if (!animal.is_active) {
        throw new BadRequestException(
          `Animal '${animal.animal_code}' has already been disposed.`,
        );
      }

      // TDD row 11: "Culled breeding animal: FA to Inventory conversion in NAVFarm first. Finance approval required." A conversion is the only way a
      // costed breeding animal is culled, and the only caller of CONVERTED (FaConversionService, after Finance has approved).
      if (dto.disposal_type === 'CONVERTED' && !opts?.conversion) {
        throw new BadRequestException(
          'An animal becomes inventory only through an approved FA to Inventory Conversion.',
        );
      }
      if (dto.disposal_type === 'CULLED' && animal.costing_start_date) {
        throw new BadRequestException(
          `${animal.animal_code} is a costed breeding asset: a cull converts her to inventory. Raise an FA to Inventory Conversion request; Finance approves it and posts it.`,
        );
      }

      if (dto.disposal_type === 'SLAUGHTERED') {
        await this.assertWithdrawalPeriodsElapsed(id, dto.disposal_date);
      }

      // Reason Master Template, MORTALITY category: a DIED disposal with a reason
      // attached must use one of the 21 mortality codes, not a cull/return/scan
      // reason meant for a different action — the category is the only signal
      // this catalog carries for "which picker should offer this row".
      if (dto.disposal_reason_id) {
        const [reason] = await this.db
          .select()
          .from(schema.reasonMaster)
          .where(
            and(
              eq(schema.reasonMaster.reason_id, dto.disposal_reason_id),
              eq(schema.reasonMaster.tenant_id, tenantId),
              eq(schema.reasonMaster.is_active, true),
              ...masterScopeConditions(
                this.cls,
                schema.reasonMaster,
                animal.company_id,
              ),
            ),
          )
          .limit(1);
        if (!reason)
          throw new BadRequestException(
            `Reason '${dto.disposal_reason_id}' is not available in this workspace.`,
          );
        if (dto.disposal_type === 'DIED' && reason.category !== 'MORTALITY') {
          throw new BadRequestException(
            `Reason '${reason.reason_name}' is category ${reason.category}, not MORTALITY — a DIED disposal needs a mortality reason.`,
          );
        }
        if (dto.disposal_type === 'DIED') {
          assertDeathNotes(reason.reason_name, [dto.notes]);
        }
        if (dto.disposal_type === 'CULLED' && reason.category !== 'CULL') {
          throw new BadRequestException(
            `Reason '${reason.reason_name}' is category ${reason.category}, not CULL — a cull needs a cull reason.`,
          );
        }
      }

      // Culling, to BBP-1: a cull reason, the out-of-production date (set before, or given now) with the cull date not
      // before it, the weight at cull and where the animal went.
      let outOfProductionDate: string | null = null;
      if (dto.disposal_type === 'CULLED') {
        if (!dto.disposal_reason_id)
          throw new BadRequestException(
            'A cull needs its reason (a CULL reason).',
          );
        outOfProductionDate =
          dto.out_of_production_date || animal.out_of_production_date || null;
        if (!outOfProductionDate) {
          throw new BadRequestException(
            `A cull needs the date ${animal.animal_code} was taken out of production.`,
          );
        }
        if (dto.disposal_date < outOfProductionDate) {
          throw new BadRequestException(
            `The cull date ${dto.disposal_date} is before the out-of-production date ${outOfProductionDate}; a cull cannot come before it.`,
          );
        }
        if (!(Number(dto.exit_weight_kg) > 0))
          throw new BadRequestException(
            'A cull needs the weight at cull (kg).',
          );
        if (!dto.disposal_destination?.trim())
          throw new BadRequestException(
            'A cull needs where the animal went (buyer, abattoir, rendering).',
          );
      }

      // TDD row 10: the weight at death is mandatory for a costed breeding asset, whichever way the death is posted.
      if (dto.disposal_type === 'DIED')
        assertDeathWeight(animal, dto.exit_weight_kg);

      // A death inside an ACTIVE batch is the batch's mortality posting — the same
      // one data entry and the Mortality panel use — so the batch count, cost
      // write-off, stage headcount, movement log and register flip all happen
      // once, together. A batchless animal, or one in a batch that is no longer
      // ACTIVE, keeps the plain register disposal below.
      if (dto.disposal_type === 'DIED' && animal.current_batch_id) {
        const [batch] = await this.db
          .select({ status: schema.batchHeader.status })
          .from(schema.batchHeader)
          .where(eq(schema.batchHeader.batch_id, animal.current_batch_id))
          .limit(1);
        if (batch?.status === 'ACTIVE') {
          await this.batchService.addTransaction(
            animal.current_batch_id,
            {
              transaction_date: dto.disposal_date,
              transaction_type: 'MORTALITY',
              quantity: 1,
              uom: 'HEAD',
              animal_id: id,
              remarks: dto.notes,
              mortality_detail: {
                reason_id: dto.disposal_reason_id,
                weight_kg: dto.exit_weight_kg,
              },
            } as any,
            tenantId,
            userPayload,
          );
          if (dto.notes !== undefined) {
            await this.db
              .update(schema.animalRegister)
              .set({ notes: dto.notes })
              .where(eq(schema.animalRegister.animal_id, id));
          }
          await this.auditService.log({
            tenantId,
            companyId: animal.company_id,
            userId: userPayload?.userId,
            action: 'DISPOSE',
            entityName: 'animal_register',
            entityId: id,
            oldValues: animal,
            newValues: {
              disposal_type: 'DIED',
              disposal_date: dto.disposal_date,
              disposal_reason_id: dto.disposal_reason_id ?? null,
            },
          });
          return this.findOne(id);
        }
      }

      const mappedStatus = DISPOSAL_STATUS_MAP[dto.disposal_type];
      if (dto.disposal_type === 'SOLD' && dto.customer_id) {
        const [customer] = await this.db
          .select({
            company_id: schema.customerMaster.company_id,
            is_active: schema.customerMaster.is_active,
          })
          .from(schema.customerMaster)
          .where(
            and(
              eq(schema.customerMaster.customer_id, dto.customer_id),
              eq(schema.customerMaster.tenant_id, tenantId),
            ),
          )
          .limit(1);
        if (
          !customer ||
          (customer.company_id && customer.company_id !== animal.company_id) ||
          customer.is_active === false
        ) {
          throw new BadRequestException(
            'The customer is not an active customer of this company.',
          );
        }
      }

      // Her book value is what her bio-asset ledger says, not the column (which went stale at the first feed).
      const derived = await this.animalBookValue.valueOf(id);

      // Her batch follows: its head and stage counts, the carrying value she takes with her, and the movement log
      // saying how she left (E1/E5). Before the register flips, so the batch still sees her as its member.
      const exit = await this.batchService.recordAnimalExit(
        animal,
        dto.disposal_type,
        dto.disposal_date,
        tenantId,
        userPayload,
      );
      // The book value that left the herd: her ledger's, else what her batch gave up for her, else her own column.
      const ownBookValue =
        animal.book_value != null ? Number(animal.book_value) : null;
      const bookValue = derived.hasRows
        ? derived.bookValue
        : (exit?.valueRelieved ?? ownBookValue);
      const gainLoss =
        dto.disposal_value != null && bookValue != null
          ? dto.disposal_value - bookValue
          : null;

      const updates: any = {
        is_active: false,
        disposal_date: dto.disposal_date,
        disposal_type: dto.disposal_type,
        disposal_reason_id: dto.disposal_reason_id ?? null,
        disposal_value: dto.disposal_value?.toString() ?? null,
        gain_loss_on_disposal: gainLoss != null ? gainLoss.toString() : null,
        exit_weight_kg:
          dto.exit_weight_kg != null ? String(dto.exit_weight_kg) : null,
        disposal_destination: dto.disposal_destination?.trim() || null,
        ...(dto.disposal_type === 'DIED' && bookValue != null
          ? { book_value_at_death: String(bookValue) }
          : {}),
        ...(dto.disposal_type === 'CULLED'
          ? {
              out_of_production_date: outOfProductionDate,
              cull_date: dto.disposal_date,
            }
          : {}),
        notes: dto.notes !== undefined ? dto.notes : animal.notes,
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      };
      if (mappedStatus) updates.status = mappedStatus;
      // She leaves at the stage named for how she left (SOLD, CULLED, SLAUGHTERED, DEAD), so the register and the
      // stage reports agree; a sold sow kept showing at Flush. A tenant without that stage keeps her last one.
      const exitStageId = mappedStatus
        ? await this.exitStageId(mappedStatus, animal.company_id, animal.lob_id)
        : null;
      if (exitStageId) updates.current_stage_id = exitStageId;

      await this.db
        .update(schema.animalRegister)
        .set(updates)
        .where(eq(schema.animalRegister.animal_id, id));

      // Record IAS 41 Exit / Disposal in bio_asset_ledger for this tagged animal.
      // DIED gets the schema's own MORTALITY entry_type — every other exit
      // (SOLD/SLAUGHTERED/TRANSFERRED) stays TRANSFORMATION, the closest fit
      // among the types the schema defines. Previously every disposal type
      // posted as TRANSFORMATION, so a death was indistinguishable from a sale
      // in the ledger.
      if (bookValue != null) {
        await this.db.insert(schema.bioAssetLedger).values({
          entry_id: randomUUID(),
          tenant_id: tenantId,
          company_id: animal.company_id,
          bio_asset_item_id: animal.item_id,
          animal_id: id,
          // A death is the Bio Asset Ledger's -1 for this animal (Rishi, 14 Oct), where it stood; a sale and any other exit are told apart by the transaction type.
          ...(dto.disposal_type === 'DIED'
            ? bioCodes.mortality()
            : bioCodes.disposal({
                sold: dto.disposal_type === 'SOLD',
                scope: 'ANIMAL',
              })),
          warehouse_id: animal.current_location_id || null,
          uom: 'HEAD',
          document_no: animal.animal_code,
          posting_date: dto.disposal_date,
          // The batch she left, so its roll-forward shows her going out.
          batch_id: exit?.batch?.batch_id ?? null,
          batch_no: exit?.batch?.batch_no ?? null,
          stage: animal.current_stage_id || null,
          status: mappedStatus || 'CLOSED',
          quantity: '-1.0000',
          cost_amount: (-bookValue).toString(),
          cost_amount_each_unit: bookValue.toString(),
          costing_method: 'AMORTIZED_COST',
          nob_id: animal.nob_id,
          lob_id: animal.lob_id,
          customer_id:
            dto.disposal_type === 'SOLD' ? dto.customer_id || null : null,
          created_by: userPayload?.userId || null,
        });
        await this.animalBookValue.refreshCache([id]);
      }

      // The sale, cull, slaughter or death journals (proceeds, gain or loss, amortisation cleared), in one place.
      await this.postExitJournals(
        animal,
        dto,
        bookValue,
        tenantId,
        userPayload,
      );

      await this.auditService.log({
        tenantId,
        companyId: animal.company_id,
        userId: userPayload?.userId,
        action: 'DISPOSE',
        entityName: 'animal_register',
        entityId: id,
        oldValues: animal,
        newValues: updates,
      });

      return this.findOne(id);
    });
  }

  /**
   * The journal for an animal's coming onto the books, where no receipt has already posted it:
   *   - bought with no goods receipt (a local purchase): Dr Biological Assets / Cr Trade Payables (BIO_ACQUISITION), as a receipt of animals posts;
   *   - born on the farm: Dr Biological Assets / Cr Piglets Inventory (BIO_GILT_ACQUISITION), the litter's value arriving as her cost, so the piglet
   *     account the birth filled is emptied as gilts are taken from it. Opt-in with the birth-cost journal (account 1055).
   * An animal that arrived on a goods receipt posts nothing: the receipt took the cost into the asset when it was posted.
   */
  private async postAcquisitionJournal(
    p: {
      animalCode: string;
      companyId: string;
      entryType: string;
      fromReceipt: boolean;
      amount: number;
      date: string;
      nobId?: string | null;
      lobId?: string | null;
      itemId?: string | null;
    },
    tenantId: string,
    userPayload?: { userId?: string },
  ) {
    if (p.fromReceipt || !(p.amount >= 0.005)) return;
    const type =
      p.entryType === 'BORN_ON_FARM'
        ? 'BIO_GILT_ACQUISITION'
        : p.entryType === 'TRANSFERRED_IN'
          ? null
          : 'BIO_ACQUISITION';
    if (!type) return;
    const ctx = { nobId: p.nobId, lobId: p.lobId };
    if (!(await this.glPosting.hasMapping(tenantId, p.companyId, type, ctx)))
      return;
    await this.glPosting.postBatchCostEntry({
      tenantId,
      companyId: p.companyId,
      transactionType: type,
      amount: p.amount,
      documentNo: p.animalCode,
      postingDate: p.date,
      description: `${type === 'BIO_GILT_ACQUISITION' ? 'Born on farm' : 'Purchased'} — ${p.animalCode}`,
      nobId: p.nobId || undefined,
      lobId: p.lobId || undefined,
      sourceDocumentType: 'ANIMAL_REGISTRATION',
      userId: userPayload?.userId,
      debitAccountId: p.itemId
        ? await this.glPosting.assetAccountForItem(
            tenantId,
            p.companyId,
            p.itemId,
          )
        : undefined,
    });
  }

  /**
   * What an animal's exit does to the general ledger, the same as a batch's sale does for its head:
   *   - what she has been amortised is cleared against her asset (Dr accumulated amortisation / Cr acquisition cost);
   *   - a sale, a cull or a slaughter books the proceeds (Dr Trade Receivables / Cr Biological Assets), and the gain or loss against the
   *     book value she left at (Dr/Cr Biological Assets / Disposal Gain or Loss), so the asset falls by exactly her book value;
   *   - a death with no active batch to post it (a batch's mortality posts its own) is written off to Mortality Loss for her book value.
   * A transfer takes her to another place, not off the books: nothing posts. It posts only where the mappings exist (BIO_SALE_PROCEEDS,
   * BIO_DISPOSAL_SOLD, BIO_MORTALITY_*), so a company without them is as it was.
   */
  private async postExitJournals(
    animal: typeof schema.animalRegister.$inferSelect,
    dto: {
      disposal_type: string;
      disposal_date: string;
      disposal_value?: number | null;
    },
    bookValue: number | null,
    tenantId: string,
    userPayload?: { userId?: string },
  ) {
    const how = dto.disposal_type;
    const sells =
      how === 'SOLD' ||
      how === 'CULLED' ||
      how === 'SLAUGHTERED' ||
      how === 'CONVERTED';
    // What comes in against the asset: for a sale, a receivable; for a conversion, the animal as inventory at her market value.
    const proceedsType =
      how === 'CONVERTED' ? 'BIO_FA_CONVERSION' : 'BIO_SALE_PROCEEDS';
    if (!sells && how !== 'DIED') return;
    const book = Math.max(0, bookValue ?? 0);
    const proceeds = sells ? Math.max(0, Number(dto.disposal_value ?? 0)) : 0;
    if (book < 0.005 && proceeds < 0.005) return;
    const ctx = { nobId: animal.nob_id, lobId: animal.lob_id };
    const mortalityType =
      animal.costing_start_date &&
      String(animal.costing_start_date).slice(0, 10) <= dto.disposal_date
        ? 'BIO_MORTALITY_MATURE'
        : 'BIO_MORTALITY_PREMATURE';
    const needed = sells
      ? ['BIO_DISPOSAL_SOLD', ...(proceeds >= 0.005 ? [proceedsType] : [])]
      : [mortalityType];
    for (const type of needed) {
      if (
        !(await this.glPosting.hasMapping(
          tenantId,
          animal.company_id,
          type,
          ctx,
        ))
      ) {
        this.logger.warn(
          `${animal.animal_code} left (${how}) with no GL mapping for ${type}; her exit posted no journal.`,
        );
        return;
      }
    }

    await this.bioCostingExit.clearOnExit(
      animal.animal_id,
      dto.disposal_date,
      tenantId,
      userPayload?.userId,
      how.toLowerCase(),
    );
    // Out of the account she is carried in: the asset side of each entry is her class account, not the mapping's.
    const assetAccount = await this.glPosting.animalAssetAccountId(
      animal.animal_id,
    );
    const post = (
      transactionType: string,
      amount: number,
      description: string,
      reverseDirection = false,
      side: 'DEBIT' | 'CREDIT' = 'DEBIT',
    ) =>
      this.glPosting.postBatchCostEntry({
        tenantId,
        companyId: animal.company_id,
        transactionType,
        amount,
        documentNo: animal.animal_code,
        postingDate: dto.disposal_date,
        description: `${description} — ${animal.animal_code}`,
        nobId: animal.nob_id || undefined,
        lobId: animal.lob_id || undefined,
        // The document is the animal, not a batch: tagged BATCH with an animal code, the journal named a batch that does not exist and its source could not be opened.
        sourceDocumentType: ANIMAL_EXIT_JOURNAL_TYPE,
        userId: userPayload?.userId,
        reverseDirection,
        ...(assetAccount
          ? side === 'DEBIT'
            ? { debitAccountId: assetAccount }
            : { creditAccountId: assetAccount }
          : {}),
      });
    if (!sells) {
      if (book >= 0.005)
        await post(mortalityType, book, 'Death write-off', false, 'CREDIT');
      return;
    }
    if (proceeds >= 0.005)
      await post(
        proceedsType,
        proceeds,
        how === 'CONVERTED'
          ? 'Converted to inventory at market value'
          : `Sale proceeds (${how.toLowerCase()})`,
        false,
        'CREDIT',
      );
    const gainLoss = proceeds - book;
    if (Math.abs(gainLoss) >= 0.005)
      await post(
        'BIO_DISPOSAL_SOLD',
        Math.abs(gainLoss),
        `Disposal (${how.toLowerCase()})`,
        gainLoss < 0,
      );
  }

  /** The active exit stage with this code for the animal's line of business — the company's own copy first. */
  private async exitStageId(
    stageCode: string,
    companyId: string | null,
    lobId: string | null,
  ): Promise<string | null> {
    if (!lobId) return null;
    const rows = await this.db
      .select({
        stage_id: schema.stageMaster.stage_id,
        company_id: schema.stageMaster.company_id,
      })
      .from(schema.stageMaster)
      .where(
        and(
          eq(schema.stageMaster.stage_code, stageCode),
          eq(schema.stageMaster.lob_id, lobId),
          eq(schema.stageMaster.is_active, true),
          companyId
            ? or(
                eq(schema.stageMaster.company_id, companyId),
                isNull(schema.stageMaster.company_id),
              )
            : isNull(schema.stageMaster.company_id),
        ),
      );
    return (
      (rows.find((r) => r.company_id === companyId) ?? rows[0])?.stage_id ??
      null
    );
  }

  /**
   * BBP-1: an animal is taken out of production first and culled later, on or after that date. She stays live and in
   * her batch — still eating — until the cull; posting her days after 14 days of this raises an INFO alert.
   */
  async markOutOfProduction(
    id: string,
    dto: MarkOutOfProductionDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const animal = await this.findOne(id);
    if (!animal.is_active)
      throw new BadRequestException(
        `Animal '${animal.animal_code}' has already left the herd.`,
      );
    const today = new Date().toISOString().slice(0, 10);
    if (dto.out_of_production_date > today)
      throw new BadRequestException(
        'The out-of-production date cannot be in the future.',
      );
    if (
      animal.entry_date &&
      dto.out_of_production_date < String(animal.entry_date).slice(0, 10)
    ) {
      throw new BadRequestException(
        `The out-of-production date is before ${animal.animal_code} entered the farm.`,
      );
    }
    await this.db
      .update(schema.animalRegister)
      .set({
        out_of_production_date: dto.out_of_production_date,
        notes: dto.notes !== undefined ? dto.notes : animal.notes,
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.animalRegister.animal_id, id));
    await this.auditService.log({
      tenantId,
      companyId: animal.company_id,
      userId: userPayload?.userId,
      action: 'UPDATE',
      entityName: 'animal_register',
      entityId: id,
      oldValues: {
        out_of_production_date: animal.out_of_production_date ?? null,
      },
      newValues: { out_of_production_date: dto.out_of_production_date },
    });
    return this.findOne(id);
  }

  /**
   * Every breeding record this animal appears in, from either side.
   *
   * A boar is not a sow with a different flag: he appears on the mating as
   * boar_animal_id and never as sow_animal_id, so filtering on one column would
   * have shown an empty breeding history for both boars in the herd. The join
   * to the partner animal is what lets the screen name the other parent
   * without a second round trip per row.
   */
  async getBreedingHistory(animalId: string) {
    const animal = await this.findOne(animalId);
    const sow = aliasedTable(schema.animalRegister, 'sow');
    const boar = aliasedTable(schema.animalRegister, 'boar');
    // A boar is also in the services made with a pooled lot he went into — not as the recorded sire (a pooled lot has no
    // single sire), so those rows are flagged and kept out of his sired litters and totals.
    const pooledLotIds =
      animal.gender === 'M'
        ? (
            await this.db
              .select({ id: schema.semenBatchBoar.semen_batch_id })
              .from(schema.semenBatchBoar)
              .where(eq(schema.semenBatchBoar.boar_animal_id, animalId))
          ).map((r) => r.id)
        : [];

    const matingRows = await this.db
      .select({
        breeding_id: schema.breedingRecord.breeding_id,
        boar_animal_id: schema.breedingRecord.boar_animal_id,
        role: sql<string>`CASE WHEN ${schema.breedingRecord.sow_animal_id} = ${animalId} THEN 'DAM' ELSE 'SIRE' END`,
        mating_type: schema.breedingRecord.mating_type,
        mating_date: schema.breedingRecord.mating_date,
        second_mating_date: schema.breedingRecord.second_mating_date,
        expected_farrowing_date: schema.breedingRecord.expected_farrowing_date,
        preg_check_date: schema.breedingRecord.preg_check_date,
        preg_check_method: schema.breedingRecord.preg_check_method,
        pregnancy_confirmed: schema.breedingRecord.pregnancy_confirmed,
        conception_result: schema.breedingRecord.conception_result,
        parity_number: schema.breedingRecord.parity_number,
        boar_parity_number: schema.breedingRecord.boar_parity_number,
        semen_dose_qty: schema.breedingRecord.semen_dose_qty,
        semen_lot_id: schema.breedingRecord.semen_lot_id,
        semen_lot_no: schema.semenBatch.lot_no,
        semen_cost_per_dose: schema.semenBatch.unit_cost_per_dose,
        notes: schema.breedingRecord.notes,
        batch_id: schema.breedingRecord.batch_id,
        batch_no: schema.batchHeader.batch_no,
        sow_code: sow.animal_code,
        boar_code: boar.animal_code,
      })
      .from(schema.breedingRecord)
      .leftJoin(sow, eq(sow.animal_id, schema.breedingRecord.sow_animal_id))
      .leftJoin(boar, eq(boar.animal_id, schema.breedingRecord.boar_animal_id))
      .leftJoin(
        schema.batchHeader,
        eq(schema.batchHeader.batch_id, schema.breedingRecord.batch_id),
      )
      .leftJoin(
        schema.semenBatch,
        eq(
          schema.semenBatch.semen_batch_id,
          schema.breedingRecord.semen_lot_id,
        ),
      )
      .where(
        or(
          eq(schema.breedingRecord.sow_animal_id, animalId),
          eq(schema.breedingRecord.boar_animal_id, animalId),
          pooledLotIds.length
            ? inArray(schema.breedingRecord.semen_lot_id, pooledLotIds)
            : undefined,
        ),
      )
      .orderBy(desc(schema.breedingRecord.mating_date));
    // What the semen of each service cost the sow: the Bio Asset Ledger row the mating wrote on her (semen used, capitalised), found by the mating it belongs to.
    const semenCharged = matingRows.length
      ? await this.db
          .select({
            breeding_id: schema.bioAssetLedger.document_line_id,
            cost: sql<string>`COALESCE(SUM(${schema.bioAssetLedger.cost_amount}), 0)`,
          })
          .from(schema.bioAssetLedger)
          .where(
            and(
              eq(schema.bioAssetLedger.document_type, 'BREEDING_SEMEN'),
              inArray(
                schema.bioAssetLedger.document_line_id,
                matingRows.map((m) => m.breeding_id),
              ),
            ),
          )
          .groupBy(schema.bioAssetLedger.document_line_id)
      : [];
    const semenCostOf = new Map(
      semenCharged.map((r) => [r.breeding_id as string, Number(r.cost)]),
    );
    const matings = matingRows.map((m) => ({
      ...m,
      semen_cost: semenCostOf.get(m.breeding_id) ?? null,
      pooled:
        animal.gender === 'M' &&
        m.boar_animal_id !== animalId &&
        m.role === 'SIRE',
    }));

    // His sired litters come only from the services that recorded him as the sire.
    const breedingIds = matings
      .filter((m) => !m.pooled)
      .map((m) => m.breeding_id);
    // A female owns her farrowing rows directly. A male reaches the resulting
    // litter through the breeding_id of the service in which he was the sire.
    // This keeps the panel sex-specific without hiding the outcome of a boar's
    // mating after the sow farrows.
    const farrowings = await this.db
      .select()
      .from(schema.farrowingRecord)
      .where(
        animal.gender === 'M'
          ? breedingIds.length
            ? inArray(schema.farrowingRecord.breeding_id, breedingIds)
            : sql`false`
          : eq(schema.farrowingRecord.sow_animal_id, animalId),
      )
      .orderBy(desc(schema.farrowingRecord.farrowing_date));

    // Each litter's piglets are a lot in a batch of their own; name the batch beside it.
    const pigletBatchIds = [
      ...new Set(
        farrowings
          .map((f) => f.piglet_batch_id)
          .filter((id): id is string => !!id),
      ),
    ];
    const pigletBatches = pigletBatchIds.length
      ? await this.db
          .select({
            id: schema.batchHeader.batch_id,
            no: schema.batchHeader.batch_no,
            head: schema.batchHeader.closing_quantity,
            opening: schema.batchHeader.opening_quantity,
          })
          .from(schema.batchHeader)
          .where(inArray(schema.batchHeader.batch_id, pigletBatchIds))
      : [];
    const pigletBatchNo = new Map(pigletBatches.map((b) => [b.id, b.no]));
    const pigletHeadNow = new Map(
      pigletBatches.map((b) => [b.id, Number(b.head ?? b.opening ?? 0)]),
    );
    // A boar's litters are other sows' farrowings: name the dam beside each.
    const damIds = [
      ...new Set(
        farrowings
          .map((f) => f.sow_animal_id)
          .filter((id): id is string => !!id && id !== animalId),
      ),
    ];
    const damCode = new Map(
      damIds.length
        ? (
            await this.db
              .select({
                id: schema.animalRegister.animal_id,
                code: schema.animalRegister.animal_code,
              })
              .from(schema.animalRegister)
              .where(inArray(schema.animalRegister.animal_id, damIds))
          ).map((a) => [a.id, a.code])
        : [],
    );

    const auditMovements = await this.db
      .select({
        action: schema.auditLog.action,
        old_values: schema.auditLog.old_values,
        new_values: schema.auditLog.new_values,
        occurred_at: schema.auditLog.created_at,
      })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.tenant_id, animal.tenant_id),
          eq(schema.auditLog.entity_name, 'animal_register'),
          eq(schema.auditLog.entity_id, animalId),
        ),
      )
      .orderBy(desc(schema.auditLog.created_at));

    const jsonObject = (value: unknown): Record<string, unknown> => {
      if (!value) return {};
      if (typeof value === 'string') {
        try {
          return JSON.parse(value) as Record<string, unknown>;
        } catch {
          return {};
        }
      }
      return typeof value === 'object'
        ? (value as Record<string, unknown>)
        : {};
    };
    const referencedIds = (key: string) => [
      ...new Set(
        auditMovements.flatMap((movement) => {
          const oldId = jsonObject(movement.old_values)[key];
          const newId = jsonObject(movement.new_values)[key];
          return [oldId, newId].filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
          );
        }),
      ),
    ];
    const stageIds = referencedIds('current_stage_id');
    const batchIds = referencedIds('current_batch_id');
    const locationIds = referencedIds('current_location_id');
    const [stageLabels, batchLabels, locationLabels] = await Promise.all([
      stageIds.length
        ? this.db
            .select({
              id: schema.stageMaster.stage_id,
              label: schema.stageMaster.stage_name,
            })
            .from(schema.stageMaster)
            .where(inArray(schema.stageMaster.stage_id, stageIds))
        : [],
      batchIds.length
        ? this.db
            .select({
              id: schema.batchHeader.batch_id,
              label: schema.batchHeader.batch_no,
            })
            .from(schema.batchHeader)
            .where(inArray(schema.batchHeader.batch_id, batchIds))
        : [],
      locationIds.length
        ? this.db
            .select({
              id: schema.locationMaster.location_id,
              label: schema.locationMaster.location_code,
            })
            .from(schema.locationMaster)
            .where(inArray(schema.locationMaster.location_id, locationIds))
        : [],
    ]);

    // Lineage for the Traceability timeline and the Details tab: the parents
    // this animal was registered with, and the animals registered with it as a
    // parent. Codes only — the ids are meaningless to a reader.
    const parentIds = [animal.sire_animal_id, animal.dam_animal_id].filter(
      (id): id is string => Boolean(id),
    );
    const [parents, offspring] = await Promise.all([
      parentIds.length
        ? this.db
            .select({
              animal_id: schema.animalRegister.animal_id,
              animal_code: schema.animalRegister.animal_code,
            })
            .from(schema.animalRegister)
            .where(inArray(schema.animalRegister.animal_id, parentIds))
        : [],
      this.db
        .select({
          animal_id: schema.animalRegister.animal_id,
          animal_code: schema.animalRegister.animal_code,
          dob: schema.animalRegister.dob,
          entry_date: schema.animalRegister.entry_date,
          gender: schema.animalRegister.gender,
          status: schema.animalRegister.status,
        })
        .from(schema.animalRegister)
        .where(
          and(
            eq(schema.animalRegister.tenant_id, animal.tenant_id),
            animal.gender === 'M'
              ? eq(schema.animalRegister.sire_animal_id, animalId)
              : eq(schema.animalRegister.dam_animal_id, animalId),
            // Offspring sent to another farm stay behind that farm's boundary.
            ...animalScopeConditions(farmScope(this.cls)),
          ),
        )
        .orderBy(desc(schema.animalRegister.entry_date)),
    ]);
    const parentCode = (id: string | null) =>
      id
        ? (parents.find((p) => p.animal_id === id)?.animal_code ?? null)
        : null;

    // The current placement, named, for the Details tab — the register row
    // carries only ids.
    const [breedRow, stageRow, batchRow, locationRow] = await Promise.all([
      this.db
        .select({ name: schema.breedMaster.breed_name })
        .from(schema.breedMaster)
        .where(eq(schema.breedMaster.breed_id, animal.breed_id))
        .limit(1),
      animal.current_stage_id
        ? this.db
            .select({ name: schema.stageMaster.stage_name })
            .from(schema.stageMaster)
            .where(eq(schema.stageMaster.stage_id, animal.current_stage_id))
            .limit(1)
        : [],
      animal.current_batch_id
        ? this.db
            .select({ name: schema.batchHeader.batch_no })
            .from(schema.batchHeader)
            .where(eq(schema.batchHeader.batch_id, animal.current_batch_id))
            .limit(1)
        : [],
      animal.current_location_id
        ? this.db
            .select({
              code: schema.locationMaster.location_code,
              name: schema.locationMaster.location_name,
            })
            .from(schema.locationMaster)
            .where(
              eq(schema.locationMaster.location_id, animal.current_location_id),
            )
            .limit(1)
        : [],
    ]);

    const fromBatch = aliasedTable(schema.batchHeader, 'from_batch');
    const toBatch = aliasedTable(schema.batchHeader, 'to_batch');
    const fromPen = aliasedTable(schema.locationMaster, 'from_pen');
    const toPen = aliasedTable(schema.locationMaster, 'to_pen');
    const transfers = await this.db
      .select({
        transfer_id: schema.batchTransfer.transfer_id,
        transfer_no: schema.batchTransfer.transfer_no,
        transfer_date: schema.batchTransfer.transfer_date,
        reason: schema.batchTransfer.reason,
        remarks: schema.batchTransferLine.remarks,
        from_batch_no: fromBatch.batch_no,
        to_batch_no: toBatch.batch_no,
        from_pen_code: fromPen.location_code,
        to_pen_code: toPen.location_code,
      })
      .from(schema.batchTransferLine)
      .innerJoin(
        schema.batchTransfer,
        eq(
          schema.batchTransfer.transfer_id,
          schema.batchTransferLine.transfer_id,
        ),
      )
      .leftJoin(
        fromBatch,
        eq(fromBatch.batch_id, schema.batchTransfer.from_batch_id),
      )
      .leftJoin(toBatch, eq(toBatch.batch_id, schema.batchTransfer.to_batch_id))
      .leftJoin(
        fromPen,
        eq(fromPen.location_id, schema.batchTransferLine.from_location_id),
      )
      .leftJoin(
        toPen,
        eq(toPen.location_id, schema.batchTransferLine.to_location_id),
      )
      .where(
        and(
          eq(schema.batchTransferLine.animal_id, animalId),
          eq(schema.batchTransfer.status, 'POSTED'),
        ),
      )
      .orderBy(desc(schema.batchTransfer.transfer_date));

    const totalBornLive =
      farrowings.reduce((sum, f) => sum + (f.piglets_born_live || 0), 0) ||
      animal.total_piglets_born_live ||
      0;
    const totalWeaned =
      farrowings.reduce((sum, f) => sum + (f.piglets_weaned || 0), 0) ||
      animal.total_piglets_weaned ||
      0;
    const totalBornDead = farrowings.reduce(
      (sum, f) => sum + (f.piglets_stillborn || 0),
      0,
    );
    const totalMummified = farrowings.reduce(
      (sum, f) => sum + (f.piglets_mummified || 0),
      0,
    );
    const totalBorn = totalBornLive + totalBornDead + totalMummified;
    const preWeanDeaths = Math.max(0, totalBornLive - totalWeaned);
    const mortalityPct =
      totalBornLive > 0
        ? Number(((preWeanDeaths / totalBornLive) * 100).toFixed(1))
        : totalBorn > 0
          ? 100.0
          : 0.0;
    const totalLitterMassWeanedKg = farrowings.reduce((sum, f) => {
      const weaned = Number(f.piglets_weaned) || 0;
      const avgWt = Number(f.avg_weaning_weight_kg) || 0;
      return sum + weaned * avgWt;
    }, 0);

    const sowSummary =
      animal.gender === 'F'
        ? {
            born_dead_count: totalBornDead,
            mummified_count: totalMummified,
            mortality_pct: mortalityPct,
            total_litter_mass_weaned_kg:
              totalLitterMassWeanedKg > 0
                ? Number(totalLitterMassWeanedKg.toFixed(2))
                : null,
            total_born_live: totalBornLive,
            total_weaned: totalWeaned,
            total_born: totalBorn,
          }
        : null;

    return {
      animal_code: animal.animal_code,
      animal_type: animal.animal_type,
      gender: animal.gender,
      matings,
      farrowings: farrowings.map((f) => ({
        ...f,
        piglet_batch_no: f.piglet_batch_id
          ? (pigletBatchNo.get(f.piglet_batch_id) ?? null)
          : null,
      })),
      sow_summary: sowSummary,
      movements: auditMovements,
      transfers,
      lineage: {
        sire_code: parentCode(animal.sire_animal_id),
        dam_code: parentCode(animal.dam_animal_id),
        offspring,
        // Her litters — or, for a boar, the litters of his matings — each a piglet lot (decision of 9 Oct: piglets are
        // held as a lot, not registered one by one, so they are offspring as litters, not as animals) (audit J6).
        litters: farrowings.map((f) => ({
          farrow_id: f.farrow_id,
          litter_number: f.parity_number,
          farrowing_date: f.farrowing_date,
          dam_code:
            f.sow_animal_id === animalId
              ? animal.animal_code
              : (damCode.get(f.sow_animal_id) ?? null),
          piglets_born_live: f.piglets_born_live,
          piglets_weaned: f.piglets_weaned,
          weaning_date: (f.piglets_weaned || 0) > 0 ? f.weaning_date : null,
          piglet_lot_no: f.piglet_lot_no ?? null,
          piglet_batch_no: f.piglet_batch_id
            ? (pigletBatchNo.get(f.piglet_batch_id) ?? null)
            : null,
          head_now: f.piglet_batch_id
            ? (pigletHeadNow.get(f.piglet_batch_id) ?? null)
            : null,
        })),
      },
      source_labels: await this.sourceLabels(animal),
      current_labels: {
        breed: breedRow[0]?.name ?? null,
        stage: stageRow[0]?.name ?? null,
        batch: batchRow[0]?.name ?? null,
        location: locationRow[0]
          ? `${locationRow[0].code} — ${locationRow[0].name}`
          : null,
      },
      traceability_labels: {
        stages: Object.fromEntries(
          stageLabels.map((value) => [value.id, value.label]),
        ),
        batches: Object.fromEntries(
          batchLabels.map((value) => [value.id, value.label]),
        ),
        locations: Object.fromEntries(
          locationLabels.map((value) => [value.id, value.label]),
        ),
      },
    };
  }

  /**
   * bio_asset_ledger carries no reason column of its own — an animal has at
   * most one disposal, so the reason picked in dispose() lives only on
   * animal_register.disposal_reason_id. Joined in here rather than added as a
   * ledger column: entry_type MORTALITY/TRANSFORMATION is the disposal row
   * (the only two things dispose() ever writes, per animal.service.ts), so
   * that's the row the reason belongs to.
   *
   * Each row also carries `event` — what the row is (ACQUISITION, AMORTIZATION, MORTALITY ...), read from its codes — so a screen can show
   * the name people know and not the entry type / transaction type pair. A manual entry is no event and carries null.
   */
  async getBioAssetLedger(animalId: string) {
    const animal = await this.findOne(animalId);
    const entries = (
      await this.db
        .select()
        .from(schema.bioAssetLedger)
        .where(eq(schema.bioAssetLedger.animal_id, animalId))
        .orderBy(schema.bioAssetLedger.posting_date)
    ).map((entry) => ({ ...entry, event: bioEventOf(entry) }));

    const withJournals = await this.withPostingContext(
      animal,
      await this.withConsumedItems(
        animal,
        await this.withJournals([
          ...entries,
          ...(await this.expensedPostings(animal)),
        ]),
      ),
    );
    if (!animal.disposal_reason_id) return withJournals;

    const [reason] = await this.db
      .select({
        reason_code: schema.reasonMaster.reason_code,
        reason_name: schema.reasonMaster.reason_name,
      })
      .from(schema.reasonMaster)
      .where(eq(schema.reasonMaster.reason_id, animal.disposal_reason_id))
      .limit(1);
    if (!reason) return withJournals;

    return withJournals.map((entry) =>
      // `event` is on every row: read from a ledger row's codes, or EXPENSED_* on the feed charged to expense.
      ['MORTALITY', 'TRANSFORMATION'].includes(String(entry.event ?? ''))
        ? {
            ...entry,
            disposal_reason_code: reason.reason_code,
            disposal_reason_name: reason.reason_name,
          }
        : entry,
    );
  }

  /**
   * Each posting with her parity and the stage she was in on its date (`parity_number`, `stage_code`, `stage_name`), so the ledger and its file say
   * which litter and which stage a cost belongs to. The rule is in animal-parity-expense.ts; a male has no parity.
   */
  private async withPostingContext<T extends { posting_date: unknown }>(
    animal: { animal_id: string },
    entries: T[],
  ) {
    const context = await loadPostingContext(
      this.db,
      [animal.animal_id],
      new Date().toISOString().slice(0, 10),
    );
    return entries.map((entry) => ({
      ...entry,
      ...context.tag(animal.animal_id, entry.posting_date),
    }));
  }

  /**
   * The item a capitalised feed row consumed, as the expensed rows carry it from their batch transaction. Such a row stores the consumed item in
   * `bio_asset_item_id` and no unit, so the file left Item and UOM blank on every capitalised feed row; they are read from the item here.
   */
  private async withConsumedItems<
    T extends {
      bio_asset_item_id: string;
      item_code?: string | null;
      uom?: string | null;
      transaction_type?: string | null;
      expensed?: boolean;
    },
  >(animal: { item_id: string }, entries: T[]) {
    const consumed = (e: T) =>
      !e.expensed &&
      e.transaction_type === 'CONSUMPTION' &&
      !e.item_code &&
      e.bio_asset_item_id &&
      e.bio_asset_item_id !== animal.item_id;
    const itemIds = [
      ...new Set(entries.filter(consumed).map((e) => e.bio_asset_item_id)),
    ];
    if (itemIds.length === 0) return entries;
    const items = new Map(
      (
        await this.db
          .select({
            item_id: schema.itemMaster.item_id,
            item_code: schema.itemMaster.item_code,
            item_name: schema.itemMaster.item_name,
            uom: schema.itemMaster.uom_primary,
          })
          .from(schema.itemMaster)
          .where(inArray(schema.itemMaster.item_id, itemIds))
      ).map((i) => [i.item_id, i]),
    );
    return entries.map((e) => {
      const item = consumed(e) ? items.get(e.bio_asset_item_id) : undefined;
      return item
        ? {
            ...e,
            item_code: item.item_code,
            item_name: item.item_name,
            uom: e.uom || item.uom,
          }
        : e;
    });
  }

  /**
   * The feed and overhead charged to an animal from her costing start: expensed, so the ledger holds no row for them (they add nothing to her book value), but they are
   * postings on her all the same, each with its journal. Shown beside the ledger rows, marked `expensed`, and left out of her net. Read from the batch's transactions,
   * reversed ones left out.
   */
  private async expensedPostings(animal: {
    animal_id: string;
    item_id: string;
    costing_start_date?: unknown;
  }) {
    if (!animal.costing_start_date) return [];
    const T = schema.batchTransaction;
    const rows = await this.db
      .select({
        transaction_id: T.transaction_id,
        date: T.transaction_date,
        type: T.transaction_type,
        quantity: T.quantity,
        uom: T.uom,
        rate: T.rate,
        amount: T.amount,
        item_code: schema.itemMaster.item_code,
        item_name: schema.itemMaster.item_name,
        batch_no: schema.batchHeader.batch_no,
      })
      .from(T)
      .innerJoin(
        schema.batchHeader,
        eq(schema.batchHeader.batch_id, T.batch_id),
      )
      .leftJoin(schema.itemMaster, eq(schema.itemMaster.item_id, T.item_id))
      .where(
        and(
          eq(T.animal_id, animal.animal_id),
          isNull(T.reversed_at),
          inArray(T.transaction_type, ['CONSUMPTION', 'OVERHEAD']),
          gte(
            T.transaction_date,
            String(animal.costing_start_date).slice(0, 10),
          ),
        ),
      )
      .orderBy(T.transaction_date);
    return rows.map((r) => ({
      entry_id: `tx:${r.transaction_id}`,
      posting_date: r.date,
      transaction_type: r.type,
      document_type: 'BATCH',
      document_no: r.batch_no,
      run_id: null as string | null,
      bio_asset_item_id: animal.item_id,
      event:
        r.type === 'OVERHEAD' ? 'EXPENSED_OVERHEAD' : 'EXPENSED_CONSUMPTION',
      expensed: true,
      quantity: r.quantity,
      uom: r.uom,
      cost_amount_each_unit: r.rate,
      cost_amount: String(Math.abs(Number(r.amount ?? 0))),
      item_code: r.item_code,
      item_name: r.item_name,
    }));
  }

  /** Each ledger row with the journal it was posted with (`journal_id`, `journal_no`), or nulls where no journal was written. */
  private async withJournals<
    T extends {
      entry_id: string;
      document_no: string | null;
      run_id: string | null;
      posting_date: unknown;
      cost_amount: unknown;
      bio_asset_item_id: string;
      event?: string | null;
      batch_no?: string | null;
    },
  >(entries: T[]) {
    const runIds = [
      ...new Set(entries.map((e) => e.run_id).filter((v): v is string => !!v)),
    ];
    const runNos = new Map<string, string>(
      runIds.length
        ? (
            await this.db
              .select({
                run_id: schema.bioCostingRun.run_id,
                run_no: schema.bioCostingRun.run_no,
              })
              .from(schema.bioCostingRun)
              .where(inArray(schema.bioCostingRun.run_id, runIds))
          ).map((r) => [r.run_id, r.run_no] as [string, string])
        : [],
    );
    // A death row names the animal; its journal names the batch, so the batch is looked up too.
    const documents = [
      ...new Set(
        [
          ...entries.filter((e) => !e.run_id).map((e) => e.document_no),
          ...entries
            .filter((e) => e.event === 'MORTALITY')
            .map((e) => e.batch_no),
          ...runNos.values(),
        ].filter((v): v is string => !!v),
      ),
    ];
    if (documents.length === 0)
      return entries.map((e) => ({
        ...e,
        journal_id: null as string | null,
        journal_no: null as string | null,
        ...postingAccounts(e, [], null),
      }));

    const journals = await this.db
      .select({
        journal_id: schema.journalHeader.journal_id,
        journal_no: schema.journalHeader.journal_no,
        posting_date: schema.journalHeader.posting_date,
        source_document_no: schema.journalHeader.source_document_no,
        description: schema.journalHeader.description,
      })
      .from(schema.journalHeader)
      .where(
        and(
          inArray(schema.journalHeader.source_document_no, documents),
          isNull(schema.journalHeader.deleted_at),
        ),
      );
    const lines = journals.length
      ? await this.db
          .select({
            journal_id: schema.journalLine.journal_id,
            gl_account_id: schema.journalLine.gl_account_id,
            debit: schema.journalLine.debit_amount,
            credit: schema.journalLine.credit_amount,
            account_code: schema.glAccountMaster.account_code,
            account_name: schema.glAccountMaster.account_name,
          })
          .from(schema.journalLine)
          .leftJoin(
            schema.glAccountMaster,
            eq(
              schema.glAccountMaster.gl_account_id,
              schema.journalLine.gl_account_id,
            ),
          )
          .where(
            inArray(
              schema.journalLine.journal_id,
              journals.map((j) => j.journal_id),
            ),
          )
      : [];
    const itemIds = [...new Set(entries.map((e) => e.bio_asset_item_id))];
    const accounts = itemIds.length
      ? await this.db
          .select({
            item_id: schema.itemMaster.item_id,
            gl_id: schema.itemMaster.bio_acquisition_gl_id,
          })
          .from(schema.itemMaster)
          .where(inArray(schema.itemMaster.item_id, itemIds))
      : [];
    const links = linkLedgerJournals(
      entries,
      journals.map((j) => ({
        ...j,
        debits: lines
          .filter((l) => l.journal_id === j.journal_id && Number(l.debit) > 0)
          .map((l) => ({
            gl_account_id: l.gl_account_id,
            amount: Number(l.debit),
          })),
      })),
      runNos,
      new Map(accounts.map((a) => [a.item_id, a.gl_id])),
    );
    const ownAccount = new Map(accounts.map((a) => [a.item_id, a.gl_id]));
    // The accounts each posting went to, for the reconciliation file (Dr / Cr account, and the journal's whole amount).
    return entries.map((e) => {
      const link = links.get(e.entry_id);
      const journalLines = link
        ? lines
            .filter((l) => l.journal_id === link.journal_id)
            .map((l) => ({
              gl_account_id: l.gl_account_id,
              account_code: l.account_code,
              account_name: l.account_name,
              debit: Number(l.debit) || 0,
              credit: Number(l.credit) || 0,
            }))
        : [];
      return {
        ...e,
        journal_id: link?.journal_id ?? null,
        journal_no: link?.journal_no ?? null,
        ...postingAccounts(
          e,
          journalLines,
          ownAccount.get(e.bio_asset_item_id),
        ),
      };
    });
  }

  /**
   * Move a group of animals to a stage in one action.
   *
   * A batch-level stage move deliberately carries only the animals in step with
   * the batch, which leaves the tail-enders behind by design. Advancing those
   * afterwards meant one modal per animal — and roughly a tenth of any cohort
   * are tail-enders, so that is the normal case, not an edge case.
   *
   * One animal failing its own validation (short of min_days_before_move, or
   * already disposed) must not block the rest, so each is attempted
   * independently and the refusals are reported back rather than thrown.
   */
  async bulkTransitionStage(
    dto: BulkTransitionAnimalStageDto,
    tenantId: string,
    userPayload?: any,
  ): Promise<{
    moved: number;
    failed: Array<{ animal_id: string; reason: string }>;
  }> {
    const animalIds = dto.animal_ids ?? [];
    if (animalIds.length === 0) {
      throw new BadRequestException('Select at least one animal to move.');
    }

    const failed: Array<{ animal_id: string; reason: string }> = [];
    let moved = 0;

    for (const animalId of animalIds) {
      try {
        await this.transitionStage(animalId, dto, tenantId, userPayload);
        moved += 1;
      } catch (err) {
        failed.push({
          animal_id: animalId,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return { moved, failed };
  }

  /**
   * Moves animals from one location to another (pen, crate or shed) inside their batch's farm. Nothing of value moves,
   * so nothing posts: the animals' location changes, each move is logged (RELOCATE) and audited. All or nothing.
   * Before 10 Nov 2026 there was no way to do this: the stage route, an edit of the animal and a batch transfer to the
   * same batch all refused a location change.
   */
  async moveLocation(
    dto: MoveAnimalLocationDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const today = toMysqlTimestamp().slice(0, 10);
    const moveDate = dto.move_date?.slice(0, 10) ?? today;
    if (moveDate > today)
      throw new BadRequestException(
        `A move cannot be dated in the future (${moveDate}).`,
      );
    const ids = [...new Set(dto.animal_ids)];

    return withTenantTransaction(this.cls, async () => {
      const A = schema.animalRegister;
      const animals = await this.db
        .select()
        .from(A)
        .where(
          and(
            eq(A.tenant_id, tenantId),
            inArray(A.animal_id, ids),
            ...animalScopeConditions(farmScope(this.cls)),
          ),
        )
        .for('update');
      if (animals.length !== ids.length)
        throw new NotFoundException(
          `${ids.length - animals.length} of the animals were not found.`,
        );
      const gone = animals.filter(
        (a) =>
          !a.is_active ||
          ['DEAD', 'SOLD', 'CULLED', 'SLAUGHTERED', 'CONVERTED_INV'].includes(
            a.status,
          ),
      );
      if (gone.length)
        throw new BadRequestException(
          `${gone.map((a) => a.animal_code).join(', ')} ${gone.length === 1 ? 'has' : 'have'} left the herd and cannot be moved.`,
        );
      // A restricted user moves animals only to a location of the farm in scope.
      await assertLocationOnActiveFarm(
        this.db,
        farmScope(this.cls),
        dto.to_location_id,
        'Location',
      );

      const batchIds = [
        ...new Set(
          animals
            .map((a) => a.current_batch_id)
            .filter((id): id is string => !!id),
        ),
      ];
      const batches = batchIds.length
        ? await this.db
            .select({
              batch_id: schema.batchHeader.batch_id,
              farm_id: schema.batchHeader.farm_id,
            })
            .from(schema.batchHeader)
            .where(inArray(schema.batchHeader.batch_id, batchIds))
        : [];
      const farmOfBatch = new Map(
        batches.map((b) => [b.batch_id, b.farm_id] as const),
      );
      const places = await loadPlaces(this.db, [
        dto.to_location_id,
        ...animals.map((a) => a.current_location_id),
        ...batches.map((b) => b.farm_id),
      ]);
      const target = places.get(dto.to_location_id) ?? null;
      const problems = animals
        .map((a) => {
          const batchFarmId = a.current_batch_id
            ? (farmOfBatch.get(a.current_batch_id) ?? null)
            : null;
          return checkLocationMove({
            animal_code: a.animal_code,
            company_id: a.company_id,
            current: a.current_location_id
              ? (places.get(a.current_location_id) ?? null)
              : null,
            batchFarm: batchFarmId
              ? {
                  farm_id: batchFarmId,
                  farm_code: places.get(batchFarmId)?.location_code ?? null,
                }
              : null,
            target,
          });
        })
        .filter((p): p is string => !!p);
      if (problems.length)
        throw new BadRequestException([...new Set(problems)].join(' '));

      const stamp = toMysqlTimestamp();
      for (const a of animals) {
        await this.db
          .update(A)
          .set({
            current_location_id: dto.to_location_id,
            updated_by: userPayload?.userId ?? null,
            updated_at: stamp,
          })
          .where(eq(A.animal_id, a.animal_id));
        await this.movementLog.record({
          tenantId,
          companyId: a.company_id,
          animalId: a.animal_id,
          movementType: 'RELOCATE',
          eventDate: moveDate,
          fromBatchId: a.current_batch_id,
          toBatchId: a.current_batch_id,
          fromStageId: a.current_stage_id,
          toStageId: a.current_stage_id,
          fromLocationId: a.current_location_id,
          toLocationId: dto.to_location_id,
          reason: dto.reason ?? null,
          remarks: dto.remarks ?? null,
          userId: userPayload?.userId,
        });
        await this.auditService.log({
          tenantId,
          companyId: a.company_id,
          userId: userPayload?.userId,
          action: 'UPDATE',
          entityName: 'animal_register',
          entityId: a.animal_id,
          oldValues: { current_location_id: a.current_location_id },
          newValues: {
            current_location_id: dto.to_location_id,
            move_date: moveDate,
            reason: dto.reason ?? null,
          },
        });
      }
      return {
        moved: animals.length,
        to_location_id: dto.to_location_id,
        to_location_code: target?.location_code ?? null,
        move_date: moveDate,
      };
    });
  }

  async transitionStage(
    id: string,
    dto: TransitionAnimalStageDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const animal = await this.findOne(id);
    if (!animal.is_active) {
      throw new BadRequestException(
        `Cannot transition disposed or inactive animal '${animal.animal_code}'.`,
      );
    }

    // This route records an in-place stage change. Batch/location movement has
    // approvals, lineage and accounting of its own and must not be smuggled
    // through an optional field on the stage DTO. Re-sending the current value
    // is harmless and keeps existing clients idempotent.
    this.assertPlacementFieldUnchanged(
      dto.to_batch_id,
      animal.current_batch_id,
      'Batch',
      'transfer workflow',
    );
    this.assertPlacementFieldUnchanged(
      dto.to_location_id,
      animal.current_location_id,
      'Location',
      'transfer workflow',
    );
    if (!animal.current_batch_id) {
      throw new BadRequestException(
        'An animal must be placed in a Registered Animals Batch before its stage can change.',
      );
    }

    // 1. Verify destination stage
    const [destStage] = await this.scopedStageQuery(
      dto.to_stage_id,
      tenantId,
      animal,
    ).limit(1);

    if (!destStage) {
      throw new NotFoundException(
        `Destination Stage with ID '${dto.to_stage_id}' not found.`,
      );
    }
    assertStageFitsAnimal(destStage, animal);

    // 2. Minimum duration validation if moving from a stage that specifies min_days_before_move
    let currentStage: typeof schema.stageMaster.$inferSelect | undefined;
    if (animal.current_stage_id) {
      [currentStage] = await this.scopedStageQuery(
        animal.current_stage_id,
        tenantId,
        animal,
      ).limit(1);

      if (!currentStage) {
        throw new NotFoundException(
          `Current Stage with ID '${animal.current_stage_id}' not found.`,
        );
      }

      if (
        currentStage?.min_days_before_move &&
        currentStage.min_days_before_move > 0
      ) {
        // Days in THIS stage: from when the animal entered it, not from when it joined the farm —
        // a sow in her fourth month on the farm is not "119 days into" a 28-day lactation.
        const enteredOn = await this.movementLog.stageEnteredOn(id, tenantId);
        const entryDate = enteredOn
          ? new Date(enteredOn)
          : animal.entry_date
            ? new Date(animal.entry_date)
            : new Date(animal.created_at);
        const transDate = new Date(dto.transition_date);
        const daysPassed = Math.floor(
          (transDate.getTime() - entryDate.getTime()) / (1000 * 60 * 60 * 24),
        );

        if (daysPassed < currentStage.min_days_before_move && !dto.reason) {
          throw new BadRequestException(
            `Minimum duration of ${currentStage.min_days_before_move} days required for '${currentStage.stage_name}' before transition (current: ${daysPassed} days). Provide a reason to override.`,
          );
        }
      }
    }

    // 3. Validate the effective persisted placement as a unit. This catches
    // Count Only batches, cross-LOB references and Batch/location farm splits
    // even when the caller sends no destination placement fields.
    await this.assertOperationalPlacement(animal, tenantId);

    // Parity is not touched by a stage move. It completes when the litter is weaned
    // (BreedingService.recordWeaning); moving a sow out of farrowing used to add one
    // here as well, so a litter could be counted twice.
    const updates = {
      current_stage_id: dto.to_stage_id,
      current_location_id: animal.current_location_id,
      current_batch_id: animal.current_batch_id,
      updated_by: userPayload?.userId || null,
      updated_at: toMysqlTimestamp(),
    };

    await this.db
      .update(schema.animalRegister)
      .set(updates)
      .where(eq(schema.animalRegister.animal_id, id));

    // The two stages' schedulers count the live animals at them; this animal just left one and joined the other.
    await this.batchService.syncSchedulerCounts(animal.current_batch_id);

    // Checklist item 6: the animal's own row keeps only the CURRENT stage, so
    // without this the stage it came from is lost the moment it moves and
    // "which animals were in which stage, from–to" has no source. The
    // batch-level cascade already records these (batch.service.ts); this is the
    // per-animal path, which bulkTransitionStage also loops through.
    await this.movementLog.record({
      tenantId,
      companyId: animal.company_id,
      animalId: id,
      movementType: 'STAGE_CHANGE',
      eventDate: dto.transition_date,
      fromBatchId: animal.current_batch_id,
      toBatchId: animal.current_batch_id,
      fromStageId: animal.current_stage_id,
      toStageId: dto.to_stage_id,
      fromLocationId: animal.current_location_id,
      toLocationId: animal.current_location_id,
      reason: dto.reason ?? null,
      remarks: dto.remarks ?? null,
      userId: userPayload?.userId,
    });

    // The stage the animal moved to gets the batch's scheduler if it has none, or it has no data entry and is missing
    // from the Daily Data Entry strip. Then that scheduler — new, or set up before anyone arrived — starts on the day
    // they moved in. Both after the movement above, which is what records that day.
    await this.batchService.openSchedulerForAnimalStage(
      animal.current_batch_id,
      dto.to_stage_id,
      tenantId,
      userPayload,
    );
    await this.batchService.alignSchedulerToStageEntry(
      animal.current_batch_id,
      dto.to_stage_id,
    );

    await this.auditService.log({
      tenantId,
      companyId: animal.company_id,
      userId: userPayload?.userId,
      action: 'TRANSITION_STAGE',
      entityName: 'animal_register',
      entityId: id,
      oldValues: {
        current_stage_id: animal.current_stage_id,
        current_location_id: animal.current_location_id,
        current_batch_id: animal.current_batch_id,
      },
      newValues: {
        ...updates,
        transition_date: dto.transition_date,
        reason: dto.reason,
        remarks: dto.remarks,
      },
    });

    return this.findOne(id);
  }
}
