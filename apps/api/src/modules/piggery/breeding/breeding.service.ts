import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { MySql2Database } from 'drizzle-orm/mysql2';
import {
  eq,
  and,
  or,
  desc,
  inArray,
  isNull,
  isNotNull,
  lt,
  lte,
  sql,
  aliasedTable,
} from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { ClsService } from 'nestjs-cls';
import { withTenantTransaction } from '../../../common/tenant-transaction';
import { PigletLotService } from '../../production/batch/piglet-lot.service';
import { BatchService } from '../../production/batch/batch.service';
import { BatchTransferService } from '../../production/batch/batch-transfer.service';
import { SemenLotService } from './semen-lot.service';
import { AnimalService } from '../animal/animal.service';
import { GiltSelectionService } from '../gilt-selection/gilt-selection.service';
import { LitterCostService } from '../litter-cost/litter-cost.service';
import { BreedingLineSetupService } from '../../master-data/breeding-line/breeding-line-setup.service';
import { CollectionPlanService } from './collection-plan.service';
import { SemenDestinationService } from '../../master-data/breeding-line/semen-destination.service';
import { isoWeekOf, offDayIssue } from './collection-plan.rules';
import { renderLotLabel } from './semen-lot-label.rules';
import { collectionRuleResult } from '../../master-data/breeding-line/breeding-line.rules';
import { boarResultIssues, lotTotals } from './semen-boar-result.rules';
import { MIN_GILT_TEATS } from '../gilt-selection/gilt-selection.rules';
import {
  periodCostsOf,
  semenCostPeriodOf,
  type PeriodCosts,
  type PostedCost,
} from './semen-cost';
import * as schema from '../../../core/database/schema';
import {
  farmScope,
  animalScopeConditions,
  batchScopeConditions,
  farmOfLocation,
} from '../../../common/farm-scope';
import {
  CreateMatingDto,
  UpdatePregCheckDto,
  CreateFarrowingDto,
  UpdateWeaningDto,
  CreateLitterFosterDto,
  CreateSemenCollectionDto,
  ConceptionResult,
  MatingType,
  MatingDefaultsQueryDto,
} from './dto/breeding.dto';
import {
  assertCollectors as assertCollectorList,
  collectorCodeSql,
  listCollectors,
} from './semen-collectors';
import { bioEventCondition } from '../../inventory/bio-asset-ledger/bio-asset-ledger.types';

/** The stage a sow goes to when her litter is weaned (Stage Master seed code). */
const DRY_SOW_STAGE = 'DRY_SOW';

function addDaysToDate(dateStr: string, days: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

@Injectable()
export class BreedingService {
  constructor(
    private readonly cls: ClsService,
    private readonly pigletLots: PigletLotService,
    private readonly batchService: BatchService,
    private readonly batchTransfers: BatchTransferService,
    private readonly semenLots: SemenLotService,
    private readonly animals: AnimalService,
    private readonly giltSelection: GiltSelectionService,
    private readonly litterCost: LitterCostService,
    private readonly lineSetups: BreedingLineSetupService,
    private readonly plans: CollectionPlanService,
    private readonly semenDestination: SemenDestinationService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const tenantDb = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!tenantDb) {
      throw new Error('Tenant database connection context not established.');
    }
    return tenantDb;
  }

  /**
   * A breeding document belongs to its animal's company. The body's company_id
   * was stamped as sent, so a caller could file a Grasmere sow's mating under
   * another company. It may still be sent, but only to agree with the animal.
   */
  private assertAnimalCompany(
    bodyCompanyId: string | undefined,
    animal: { company_id: string | null },
    label: string,
  ): string {
    if (bodyCompanyId && bodyCompanyId !== animal.company_id) {
      throw new BadRequestException(
        `The ${label} does not belong to the request company.`,
      );
    }
    return animal.company_id!;
  }

  /**
   * A batch named in the body must be one the caller can see and must sit in
   * the animal's company. Out of scope answers the same not-found as missing,
   * so the id cannot be used to probe other farms.
   */
  private async assertScopedBatch(
    batchId: string | undefined,
    companyId: string,
    tenantId: string,
  ): Promise<void> {
    if (!batchId) return;
    const [batch] = await this.db
      .select({ batch_id: schema.batchHeader.batch_id })
      .from(schema.batchHeader)
      .where(
        and(
          eq(schema.batchHeader.batch_id, batchId),
          eq(schema.batchHeader.tenant_id, tenantId),
          eq(schema.batchHeader.company_id, companyId),
          isNull(schema.batchHeader.deleted_at),
          ...batchScopeConditions(farmScope(this.cls)),
        ),
      )
      .limit(1);
    if (!batch)
      throw new NotFoundException(`Batch with ID '${batchId}' not found.`);
  }

  // ==========================================
  // MATING & INSEMINATION
  // ==========================================

  /**
   * The farm the sow stands on: her pen's farm, or her batch's when she has no
   * pen. Null when neither says — the request's own farm scope is then the only
   * boundary, which assertScopedBatch already applies.
   */
  private async farmOfAnimal(animal: {
    current_location_id: string | null;
    current_batch_id: string | null;
  }): Promise<string | null> {
    if (animal.current_location_id) {
      const farm = await farmOfLocation(this.db, animal.current_location_id);
      if (farm) return farm;
    }
    if (animal.current_batch_id) {
      const [batch] = await this.db
        .select({ farm_id: schema.batchHeader.farm_id })
        .from(schema.batchHeader)
        .where(eq(schema.batchHeader.batch_id, animal.current_batch_id))
        .limit(1);
      return batch?.farm_id ?? null;
    }
    return null;
  }

  /**
   * A service happens in a batch on the sow's farm (15 Sep correction 6). A
   * batch the caller can see on another of the company's farms would file the
   * service, and later its litter, under the wrong farm.
   */
  private async assertBatchOnSowFarm(
    batchId: string,
    sow: typeof schema.animalRegister.$inferSelect,
    tenantId: string,
  ): Promise<void> {
    await this.assertScopedBatch(batchId, sow.company_id, tenantId);
    const sowFarm = await this.farmOfAnimal(sow);
    if (!sowFarm) return;
    const [batch] = await this.db
      .select({
        farm_id: schema.batchHeader.farm_id,
        batch_no: schema.batchHeader.batch_no,
      })
      .from(schema.batchHeader)
      .where(eq(schema.batchHeader.batch_id, batchId))
      .limit(1);
    if (batch && batch.farm_id !== sowFarm) {
      throw new BadRequestException(
        `Batch '${batch.batch_no}' is not on the sow's farm.`,
      );
    }
  }

  /**
   * Where a breeding event happens: an active, animal-wise batch the animal is in now. The batch is the one named, else
   * the animal's own (Data Entry names none — it posts from inside the batch). A breeding event files its cost, its
   * stock and its litter under that batch, so an animal standing in another batch, or in none, is refused.
   */
  private async assertAnimalInBatch(
    animal: typeof schema.animalRegister.$inferSelect,
    batchId: string | undefined,
    role: 'sow' | 'boar',
    tenantId: string,
  ): Promise<string> {
    const id = batchId || animal.current_batch_id;
    if (!id) {
      throw new BadRequestException(
        `${animal.animal_code} is not in a batch. Put the ${role} in an animal-wise batch first — breeding is recorded batch by batch.`,
      );
    }
    await this.assertScopedBatch(id, animal.company_id, tenantId);
    const [batch] = await this.db
      .select({
        batch_no: schema.batchHeader.batch_no,
        tracking_mode: schema.batchHeader.tracking_mode,
        status: schema.batchHeader.status,
      })
      .from(schema.batchHeader)
      .where(eq(schema.batchHeader.batch_id, id))
      .limit(1);
    if (!batch) throw new NotFoundException(`Batch with ID '${id}' not found.`);
    if (batch.tracking_mode !== 'ANIMAL_WISE') {
      throw new BadRequestException(
        `Batch '${batch.batch_no}' is not animal-wise. Breeding is recorded for animals, so choose an animal-wise batch.`,
      );
    }
    if (batch.status !== 'ACTIVE') {
      throw new BadRequestException(
        `Batch '${batch.batch_no}' is ${String(batch.status).toLowerCase()}, not active.`,
      );
    }
    if (animal.current_batch_id !== id) {
      throw new BadRequestException(
        `${animal.animal_code} is not in batch '${batch.batch_no}'.`,
      );
    }
    return id;
  }

  /** A breeding event is dated on or before today. One day of slack, so a farm ahead of UTC can record its own today. */
  private assertNotFuture(date: string, label: string): void {
    const limit = new Date();
    limit.setUTCDate(limit.getUTCDate() + 1);
    if (date > limit.toISOString().slice(0, 10)) {
      throw new BadRequestException(`${label} cannot be in the future.`);
    }
  }

  private assertLiveAnimal(
    animal: typeof schema.animalRegister.$inferSelect,
    kinds: string[],
    label: string,
  ): void {
    if (animal.is_active === false) {
      throw new BadRequestException(
        `${animal.animal_code} is no longer active and cannot be used as the ${label}.`,
      );
    }
    if (animal.animal_type && !kinds.includes(animal.animal_type)) {
      throw new BadRequestException(
        `${animal.animal_code} is a ${animal.animal_type}, not a ${kinds.join(' or ')}, so it cannot be the ${label}.`,
      );
    }
  }

  private async findScopedAnimal(animalId: string, tenantId: string) {
    const [animal] = await this.db
      .select()
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.animal_id, animalId),
          eq(schema.animalRegister.tenant_id, tenantId),
          ...animalScopeConditions(farmScope(this.cls)),
        ),
      )
      .limit(1);
    return animal;
  }

  /**
   * The boar behind an AI dose is the boar its semen lot was collected from. A pooled lot has no single boar — its doses
   * are the mix of several — so the sire of a service from it is not known to be any one of them (null).
   */
  private async boarOfSemenLot(
    semenLotId: string,
    companyId: string,
    tenantId: string,
  ): Promise<{ boarId: string | null; poolBoarIds: string[] }> {
    // semen_batch has no farm of its own; it reaches one through its boar.
    const [lot] = await this.db
      .select({ boar_animal_id: schema.semenBatch.boar_animal_id })
      .from(schema.semenBatch)
      .innerJoin(
        schema.animalRegister,
        eq(schema.semenBatch.boar_animal_id, schema.animalRegister.animal_id),
      )
      .where(
        and(
          eq(schema.semenBatch.semen_batch_id, semenLotId),
          eq(schema.semenBatch.tenant_id, tenantId),
          eq(schema.semenBatch.company_id, companyId),
          ...animalScopeConditions(farmScope(this.cls)),
        ),
      )
      .limit(1);
    if (!lot)
      throw new NotFoundException(
        `Semen lot with ID '${semenLotId}' not found.`,
      );
    const pool = await this.db
      .select({ boar_animal_id: schema.semenBatchBoar.boar_animal_id })
      .from(schema.semenBatchBoar)
      .where(eq(schema.semenBatchBoar.semen_batch_id, semenLotId));
    const poolBoarIds = pool.map((p) => p.boar_animal_id);
    return {
      boarId: poolBoarIds.length ? null : lot.boar_animal_id,
      poolBoarIds,
    };
  }

  /**
   * What the service form prefills, computed once here so the form and the
   * write cannot disagree:
   * - expected farrowing: mating date + the sow's breed gestation_days (BBP
   *   §1.7, TDD row 52), 116 only when the breed row carries none;
   * - pregnancy check: mating date + 28;
   * - sow parity: her completed parities + 1, the litter this service is for;
   * - boar parity: his services recorded before this mating date + 1, counted
   *   the same way so the two numbers read alike. Null with no known boar.
   */
  private async matingDefaults(
    sow: typeof schema.animalRegister.$inferSelect,
    boarAnimalId: string | null,
    matingDate: string,
    tenantId: string,
  ) {
    let gestationDays = 116;
    if (sow.breed_id) {
      const [breed] = await this.db
        .select({ gestation_days: schema.breedMaster.gestation_days })
        .from(schema.breedMaster)
        .where(eq(schema.breedMaster.breed_id, sow.breed_id))
        .limit(1);
      if (breed?.gestation_days != null) gestationDays = breed.gestation_days;
    }

    let boarParityNumber: number | null = null;
    if (boarAnimalId) {
      const [prior] = await this.db
        .select({ services: sql<number>`COUNT(*)` })
        .from(schema.breedingRecord)
        .where(
          and(
            eq(schema.breedingRecord.tenant_id, tenantId),
            eq(schema.breedingRecord.boar_animal_id, boarAnimalId),
            lt(schema.breedingRecord.mating_date, matingDate),
          ),
        );
      boarParityNumber = Number(prior?.services ?? 0) + 1;
    }

    return {
      gestation_days: gestationDays,
      expected_farrowing_date: addDaysToDate(matingDate, gestationDays),
      preg_check_date: addDaysToDate(matingDate, 28),
      parity_number: (sow.parity_count || 0) + 1,
      boar_parity_number: boarParityNumber,
      batch_id: sow.current_batch_id || null,
    };
  }

  /**
   * conception_result is the field of record; pregnancy_confirmed is its
   * boolean shadow, kept because the KPI and older screens read it:
   * CONFIRMED → true, FAILED/REPEAT → false, PENDING → null.
   */
  private pregnancyConfirmedFor(result: ConceptionResult): boolean | null {
    if (result === ConceptionResult.CONFIRMED) return true;
    if (result === ConceptionResult.PENDING) return null;
    return false;
  }

  private async resolveSowAndBoar(
    dto: {
      sow_animal_id: string;
      boar_animal_id?: string;
      semen_lot_id?: string;
      mating_type?: MatingType;
      company_id?: string;
    },
    tenantId: string,
  ) {
    const sow = await this.findScopedAnimal(dto.sow_animal_id, tenantId);
    if (!sow) {
      throw new NotFoundException(
        `Sow animal with ID '${dto.sow_animal_id}' not found.`,
      );
    }
    if (sow.gender !== 'F') {
      throw new BadRequestException(
        `Animal '${sow.animal_code}' is not female and cannot be served as a sow.`,
      );
    }
    this.assertLiveAnimal(sow, ['SOW', 'GILT'], 'sow');
    const companyId = this.assertAnimalCompany(dto.company_id, sow, 'sow');

    if (dto.mating_type === MatingType.NATURAL_MATING && !dto.boar_animal_id) {
      throw new BadRequestException('Select a boar for a natural mating.');
    }

    if (dto.semen_lot_id && dto.mating_type === MatingType.NATURAL_MATING) {
      throw new BadRequestException(
        'A semen lot is used for an AI service, not a natural mating.',
      );
    }

    let boarAnimalId = dto.boar_animal_id || null;
    if (dto.semen_lot_id) {
      const lot = await this.boarOfSemenLot(
        dto.semen_lot_id,
        companyId,
        tenantId,
      );
      if (lot.poolBoarIds.length) {
        // A pooled lot: any boar named must be one of those mixed into it; none named leaves the sire unrecorded.
        if (boarAnimalId && !lot.poolBoarIds.includes(boarAnimalId)) {
          throw new BadRequestException(
            'The selected boar is not one of the boars this pooled semen lot was mixed from.',
          );
        }
      } else {
        if (boarAnimalId && boarAnimalId !== lot.boarId) {
          throw new BadRequestException(
            'The semen lot was not collected from the selected boar.',
          );
        }
        boarAnimalId = lot.boarId;
      }
    }

    // Verified whenever one is named, AI included — an unverified boar id used
    // to be stored as sent on an AI service.
    if (boarAnimalId) {
      const boar = await this.findScopedAnimal(boarAnimalId, tenantId);
      if (!boar || boar.company_id !== sow.company_id) {
        throw new NotFoundException(
          `Boar animal with ID '${boarAnimalId}' not found.`,
        );
      }
      if (boar.gender !== 'M') {
        throw new BadRequestException(
          `Animal '${boar.animal_code}' is not male and cannot be the boar on a service.`,
        );
      }
      this.assertLiveAnimal(boar, ['BOAR'], 'boar');
    }

    return { sow, companyId, boarAnimalId };
  }

  /**
   * A sow is served when she is not already carrying or nursing a litter: no open service of hers (pending or confirmed
   * and not yet farrowed), not PREGNANT, and not LACTATING — a nursing sow is weaned first. Read from the records, not
   * the status alone, which can be set by hand.
   */
  private async assertSowCanBeServed(
    sow: typeof schema.animalRegister.$inferSelect,
    tenantId: string,
  ): Promise<void> {
    const farrowed = aliasedTable(schema.farrowingRecord, 'farrowed');
    const [open] = await this.db
      .select({
        breeding_id: schema.breedingRecord.breeding_id,
        mating_date: schema.breedingRecord.mating_date,
      })
      .from(schema.breedingRecord)
      .leftJoin(
        farrowed,
        eq(farrowed.breeding_id, schema.breedingRecord.breeding_id),
      )
      .where(
        and(
          eq(schema.breedingRecord.tenant_id, tenantId),
          eq(schema.breedingRecord.sow_animal_id, sow.animal_id),
          isNull(farrowed.farrow_id),
          sql`COALESCE(${schema.breedingRecord.conception_result}, 'PENDING') IN ('PENDING', 'CONFIRMED')`,
        ),
      )
      .orderBy(desc(schema.breedingRecord.mating_date))
      .limit(1);
    if (open) {
      throw new BadRequestException(
        `${sow.animal_code} already has an open service (${String(open.mating_date).slice(0, 10)}) that has not farrowed. Record its pregnancy check as REPEAT or FAILED, or its farrowing, before a new service.`,
      );
    }
    if (sow.status === 'PREGNANT') {
      throw new BadRequestException(
        `${sow.animal_code} is PREGNANT. Correct her pregnancy check first if she is not.`,
      );
    }
    if (sow.status === 'LACTATING') {
      throw new BadRequestException(
        `${sow.animal_code} is nursing a litter. Record its weaning before a new service.`,
      );
    }
  }

  /**
   * Client, 18 Nov: only an animal standing in the Insemination stage is served, and never an immature one.
   * Stage: her current stage must be INSEMINATION (a gilt in rearing or quarantine, a pregnant or nursing sow,
   * a sow in Flush are all moved to Insemination first). Maturity: when her date of birth and her breed's
   * age at productive maturity are both known, she must have reached that age by the mating date.
   */
  private async assertSowReadyForInsemination(
    sow: typeof schema.animalRegister.$inferSelect,
    matingDate: string,
    tenantId: string,
  ): Promise<void> {
    const [stage] = sow.current_stage_id
      ? await this.db
          .select({
            stage_code: schema.stageMaster.stage_code,
            stage_name: schema.stageMaster.stage_name,
          })
          .from(schema.stageMaster)
          .where(eq(schema.stageMaster.stage_id, sow.current_stage_id))
          .limit(1)
      : [];
    if (!stage) {
      throw new BadRequestException(
        `${sow.animal_code} has no current stage. Move her to the Insemination stage before she is served.`,
      );
    }
    if (String(stage.stage_code).toUpperCase() !== 'INSEMINATION') {
      throw new BadRequestException(
        `${sow.animal_code} is in the ${stage.stage_name} stage. Only an animal in the Insemination stage can be served; transfer her to Insemination first.`,
      );
    }

    if (!sow.dob || !sow.breed_id) return;
    const [breed] = await this.db
      .select({ mature_age_months: schema.breedMaster.mature_age_months })
      .from(schema.breedMaster)
      .where(
        and(
          eq(schema.breedMaster.breed_id, sow.breed_id),
          eq(schema.breedMaster.tenant_id, tenantId),
        ),
      )
      .limit(1);
    const matureMonths = Number(breed?.mature_age_months);
    if (!matureMonths || matureMonths <= 0) return;
    const born = new Date(`${String(sow.dob).slice(0, 10)}T00:00:00Z`);
    const mature = new Date(born);
    mature.setUTCMonth(mature.getUTCMonth() + matureMonths);
    const served = new Date(`${String(matingDate).slice(0, 10)}T00:00:00Z`);
    if (served < mature) {
      throw new BadRequestException(
        `${sow.animal_code} is immature: her breed is mature at ${matureMonths} months and she reaches it on ${mature.toISOString().slice(0, 10)}. She cannot be served before then.`,
      );
    }
  }

  /** The semen lot a service draws from: collected on or before the service, not past its expiry. */
  private async assertLotUsable(
    lotId: string,
    matingDate: string,
    tenantId: string,
  ) {
    const [lot] = await this.db
      .select()
      .from(schema.semenBatch)
      .where(
        and(
          eq(schema.semenBatch.semen_batch_id, lotId),
          eq(schema.semenBatch.tenant_id, tenantId),
        ),
      )
      .limit(1);
    if (!lot) return null;
    const label = lot.lot_no ? ` ${lot.lot_no}` : '';
    if (
      lot.collection_date &&
      String(lot.collection_date).slice(0, 10) > matingDate
    ) {
      throw new BadRequestException(
        `The semen lot${label} was collected on ${String(lot.collection_date).slice(0, 10)}, after this mating.`,
      );
    }
    if (lot.expiry_date && String(lot.expiry_date).slice(0, 10) < matingDate) {
      throw new BadRequestException(
        `The semen lot${label} expired on ${String(lot.expiry_date).slice(0, 10)}; it cannot be used for a mating on ${matingDate}.`,
      );
    }
    return lot;
  }

  async getMatingDefaults(query: MatingDefaultsQueryDto, tenantId: string) {
    const { sow, boarAnimalId } = await this.resolveSowAndBoar(query, tenantId);
    return this.matingDefaults(sow, boarAnimalId, query.mating_date, tenantId);
  }

  async recordMating(
    dto: CreateMatingDto,
    tenantId: string,
    userPayload?: any,
  ) {
    // The service and the doses it used are one event: both recorded, or neither.
    return withTenantTransaction(this.cls, () =>
      this.recordMatingInner(dto, tenantId, userPayload),
    );
  }

  private async recordMatingInner(
    dto: CreateMatingDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const { sow, companyId, boarAnimalId } = await this.resolveSowAndBoar(
      dto,
      tenantId,
    );
    // The service is filed under the batch the sow stands in (the Breeding screen asks for it first; Data Entry is inside it).
    const batchId = await this.assertAnimalInBatch(
      sow,
      dto.batch_id,
      'sow',
      tenantId,
    );
    await this.assertBatchOnSowFarm(batchId, sow, tenantId);
    await this.assertSowCanBeServed(sow, tenantId);
    await this.assertSowReadyForInsemination(sow, dto.mating_date, tenantId);
    this.assertNotFuture(dto.mating_date, 'The mating date');
    if (dto.second_mating_date) {
      if (dto.second_mating_date < dto.mating_date)
        throw new BadRequestException(
          'The second insemination cannot be before the first.',
        );
      if (dto.second_mating_date > addDaysToDate(dto.mating_date, 7)) {
        throw new BadRequestException(
          'The second insemination is within a week of the first — for a later service, record a new mating.',
        );
      }
      this.assertNotFuture(
        dto.second_mating_date,
        'The second insemination date',
      );
    }
    const doseQty = dto.semen_dose_qty ?? 1;
    if (dto.mating_type === MatingType.AI && !Number.isInteger(doseQty)) {
      throw new BadRequestException('Doses used must be a whole number.');
    }
    if (dto.mating_type === MatingType.AI && !dto.semen_lot_id) {
      throw new BadRequestException(
        'An AI service needs the semen lot it uses, so the doses leave stock and the sire is traced.',
      );
    }
    const lot = dto.semen_lot_id
      ? await this.assertLotUsable(dto.semen_lot_id, dto.mating_date, tenantId)
      : null;
    // The lot is for the farms its line's setup (or its plan) names: using it on a sow standing on another is refused or warned
    // about, as the line says. A sow whose farm cannot be told is not judged.
    const useCheck = lot
      ? await this.semenDestination.check(
          lot,
          await this.farmOfAnimal(sow),
          tenantId,
        )
      : null;
    if (useCheck?.verdict === 'BLOCK')
      throw new BadRequestException(useCheck.message!);

    const defaults = await this.matingDefaults(
      sow,
      boarAnimalId,
      dto.mating_date,
      tenantId,
    );
    // Every default is editable on the form, so a sent value wins — but a
    // farrowing due before the service, or a check before it, is a typo.
    const expectedFarrowingDate =
      dto.expected_farrowing_date || defaults.expected_farrowing_date;
    const pregCheckDate = dto.preg_check_date || defaults.preg_check_date;
    if (expectedFarrowingDate <= dto.mating_date) {
      throw new BadRequestException(
        'Expected farrowing date must be after the mating date.',
      );
    }
    if (pregCheckDate < dto.mating_date) {
      throw new BadRequestException(
        'Pregnancy check date cannot be before the mating date.',
      );
    }
    const conceptionResult = dto.conception_result ?? ConceptionResult.PENDING;

    const breedingId = randomUUID();
    const newRecord = {
      breeding_id: breedingId,
      tenant_id: tenantId,
      company_id: companyId,
      sow_animal_id: dto.sow_animal_id,
      batch_id: batchId,
      mating_type: dto.mating_type,
      boar_animal_id: boarAnimalId,
      semen_lot_id: dto.semen_lot_id || null,
      semen_dose_qty: dto.semen_dose_qty ? String(dto.semen_dose_qty) : '1.00',
      mating_date: dto.mating_date,
      second_mating_date: dto.second_mating_date || null,
      expected_farrowing_date: expectedFarrowingDate,
      preg_check_date: pregCheckDate,
      preg_check_method: dto.preg_check_method || 'ULTRASOUND',
      pregnancy_confirmed: this.pregnancyConfirmedFor(conceptionResult),
      conception_result: conceptionResult,
      parity_number: dto.parity_number ?? defaults.parity_number,
      boar_parity_number: boarAnimalId
        ? (dto.boar_parity_number ?? defaults.boar_parity_number)
        : null,
      notes: dto.notes || null,
      created_by: userPayload?.userId || null,
    };

    await this.db.insert(schema.breedingRecord).values(newRecord);

    // An AI service that names a semen lot uses doses from it: refused if the lot has too few, and a lot held as stock
    // has them issued from that stock.
    if (lot)
      await this.semenLots.issueDoses(
        lot,
        Number(newRecord.semen_dose_qty),
        breedingId,
        dto.mating_date,
        tenantId,
        userPayload,
        { sow, batchId },
      );

    if (conceptionResult === ConceptionResult.CONFIRMED) {
      await this.db
        .update(schema.animalRegister)
        .set({ status: 'PREGNANT' })
        .where(eq(schema.animalRegister.animal_id, dto.sow_animal_id));
    }

    return {
      ...newRecord,
      warnings: useCheck?.verdict === 'WARN' ? [useCheck.message!] : [],
      message:
        'Mating event recorded successfully with auto-scheduled farrowing and pregnancy check dates.',
    };
  }

  async recordPregnancyCheck(
    breedingId: string,
    dto: UpdatePregCheckDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const [breeding] = await this.db
      .select()
      .from(schema.breedingRecord)
      .where(
        and(
          eq(schema.breedingRecord.breeding_id, breedingId),
          eq(schema.breedingRecord.tenant_id, tenantId),
        ),
      )
      .limit(1);

    if (!breeding) {
      throw new NotFoundException(
        `Breeding record with ID '${breedingId}' not found.`,
      );
    }

    // The breeding row is looked up by its own id, not the sow's, so the farm
    // check has to follow the sow_animal_id it carries — answering the same
    // not-found message keeps another farm's breeding id indistinguishable
    // from one that never existed.
    const [scopedSow] = await this.db
      .select({
        animal_id: schema.animalRegister.animal_id,
        status: schema.animalRegister.status,
      })
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.animal_id, breeding.sow_animal_id),
          ...animalScopeConditions(farmScope(this.cls)),
        ),
      )
      .limit(1);
    if (!scopedSow) {
      throw new NotFoundException(
        `Breeding record with ID '${breedingId}' not found.`,
      );
    }

    // The result may be sent alone (CONFIRMED / REPEAT / FAILED / PENDING) or,
    // from an older client, as the boolean alone. Both at once must agree.
    let conceptionResult: ConceptionResult;
    if (dto.conception_result) {
      conceptionResult = dto.conception_result;
      if (
        dto.pregnancy_confirmed !== undefined &&
        dto.pregnancy_confirmed !== this.pregnancyConfirmedFor(conceptionResult)
      ) {
        throw new BadRequestException(
          `The pregnancy confirmation contradicts the conception result (${conceptionResult}).`,
        );
      }
    } else if (dto.pregnancy_confirmed !== undefined) {
      conceptionResult = dto.pregnancy_confirmed
        ? ConceptionResult.CONFIRMED
        : ConceptionResult.FAILED;
    } else {
      throw new BadRequestException('Choose a conception result.');
    }
    const pregnancyConfirmed = this.pregnancyConfirmedFor(conceptionResult);
    if (dto.preg_check_date && dto.preg_check_date < breeding.mating_date) {
      throw new BadRequestException(
        'Pregnancy check date cannot be before the mating date.',
      );
    }

    await this.db
      .update(schema.breedingRecord)
      .set({
        pregnancy_confirmed: pregnancyConfirmed,
        conception_result: conceptionResult,
        preg_check_date: dto.preg_check_date || breeding.preg_check_date,
        preg_check_method: dto.preg_check_method || breeding.preg_check_method,
        notes: dto.notes || breeding.notes,
      })
      .where(eq(schema.breedingRecord.breeding_id, breedingId));

    // Sow status follows the result. A result that is not CONFIRMED returns her
    // to ACTIVE only from PREGNANT: correcting an old service must not pull a
    // lactating sow out of LACTATING.
    if (conceptionResult === ConceptionResult.CONFIRMED) {
      await this.db
        .update(schema.animalRegister)
        .set({ status: 'PREGNANT' })
        .where(eq(schema.animalRegister.animal_id, breeding.sow_animal_id));
    } else if (scopedSow.status === 'PREGNANT') {
      await this.db
        .update(schema.animalRegister)
        .set({ status: 'ACTIVE' })
        .where(eq(schema.animalRegister.animal_id, breeding.sow_animal_id));
    }

    return {
      breeding_id: breedingId,
      pregnancy_confirmed: pregnancyConfirmed,
      conception_result: conceptionResult,
      message: `Pregnancy check recorded (${conceptionResult}). Sow status updated.`,
    };
  }

  async getMatingRecords(tenantId: string, companyId?: string) {
    const scope = farmScope(this.cls);
    const conditions = [eq(schema.breedingRecord.tenant_id, tenantId)];
    if (companyId) {
      conditions.push(eq(schema.breedingRecord.company_id, companyId));
    }
    conditions.push(...animalScopeConditions(scope));

    // The boar and the batch are named on the list, so a service can be read
    // without opening it; left joins because AI services may carry neither.
    const boar = aliasedTable(schema.animalRegister, 'boar');
    const farrowed = aliasedTable(schema.farrowingRecord, 'farrowed');
    const records = await this.db
      .select({
        breeding_id: schema.breedingRecord.breeding_id,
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
        notes: schema.breedingRecord.notes,
        created_at: schema.breedingRecord.created_at,
        sow_id: schema.breedingRecord.sow_animal_id,
        sow_code: schema.animalRegister.animal_code,
        sow_tag: schema.animalRegister.rfid_tag,
        sow_status: schema.animalRegister.status,
        boar_id: schema.breedingRecord.boar_animal_id,
        boar_code: boar.animal_code,
        batch_id: schema.breedingRecord.batch_id,
        batch_no: schema.batchHeader.batch_no,
        // The litter this service produced, when it has farrowed: a service that has is no longer open.
        farrow_id: farrowed.farrow_id,
      })
      .from(schema.breedingRecord)
      .innerJoin(
        schema.animalRegister,
        eq(
          schema.breedingRecord.sow_animal_id,
          schema.animalRegister.animal_id,
        ),
      )
      .leftJoin(boar, eq(boar.animal_id, schema.breedingRecord.boar_animal_id))
      .leftJoin(
        schema.batchHeader,
        eq(schema.batchHeader.batch_id, schema.breedingRecord.batch_id),
      )
      .leftJoin(
        farrowed,
        eq(farrowed.breeding_id, schema.breedingRecord.breeding_id),
      )
      .where(and(...conditions))
      .orderBy(desc(schema.breedingRecord.mating_date));

    // Calculate days remaining to farrowing.
    // The row type is written out rather than inferred: with the boar alias and
    // the batch join this select is past the depth Drizzle's inference handles
    // here, and it collapses to `never`. The shape below is the select above.
    type MatingRow = Record<string, unknown> & {
      expected_farrowing_date: string;
    };
    const rows = records as unknown as MatingRow[];
    const today = new Date();
    return rows.map((r) => {
      const farrowDate = new Date(r.expected_farrowing_date);
      const daysUntilFarrowing = Math.ceil(
        (farrowDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
      );
      return {
        ...r,
        days_until_farrowing: daysUntilFarrowing,
      };
    });
  }

  // ==========================================
  // FARROWING & LITTERS
  // ==========================================

  async recordFarrowing(
    dto: CreateFarrowingDto,
    tenantId: string,
    userPayload?: any,
  ) {
    // The litter and its piglet lot are one event: both are recorded, or neither.
    return withTenantTransaction(this.cls, () =>
      this.recordFarrowingInner(dto, tenantId, userPayload),
    );
  }

  private async recordFarrowingInner(
    dto: CreateFarrowingDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const [sow] = await this.db
      .select()
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.animal_id, dto.sow_animal_id),
          eq(schema.animalRegister.tenant_id, tenantId),
          ...animalScopeConditions(farmScope(this.cls)),
        ),
      )
      .limit(1);

    if (!sow) {
      throw new NotFoundException(
        `Sow animal with ID '${dto.sow_animal_id}' not found.`,
      );
    }

    this.assertLiveAnimal(sow, ['SOW', 'GILT'], 'sow');
    const companyId = this.assertAnimalCompany(dto.company_id, sow, 'sow');
    // The litter is filed under the batch the sow stands in (named on the Breeding screen; Data Entry is inside it).
    const batchId = await this.assertAnimalInBatch(
      sow,
      dto.batch_id,
      'sow',
      tenantId,
    );
    this.assertNotFuture(dto.farrowing_date, 'The farrowing date');
    // A litter comes from a mating (audit G9): the one named, else the sow's open mating — her latest service on or
    // before the farrowing, not failed and not already farrowed. With none, the farrowing is refused: the sire, and the
    // boar's own litters, come through the mating. The breeding row carries no farm; it is in scope only as this
    // sow's own mating.
    const breedingId = await this.matingOfLitter(
      dto,
      sow.animal_code,
      tenantId,
    );
    const stillborn = dto.piglets_stillborn || 0;
    const mummified = dto.piglets_mummified || 0;
    const live = dto.piglets_born_live;
    const totalBorn = live + stillborn + mummified;
    if (
      !Number.isInteger(live) ||
      !Number.isInteger(stillborn) ||
      !Number.isInteger(mummified)
    ) {
      throw new BadRequestException('Piglet counts must be whole numbers.');
    }
    if (totalBorn === 0) {
      throw new BadRequestException(
        'A farrowing needs at least one piglet born — live, stillborn or mummified.',
      );
    }
    if (
      dto.piglets_total_born != null &&
      dto.piglets_total_born !== totalBorn
    ) {
      throw new BadRequestException(
        `Total born (${dto.piglets_total_born}) must equal born alive ${live} + born dead ${stillborn} + mummified ${mummified} = ${totalBorn}.`,
      );
    }
    const fosterIn = dto.foster_received || 0;
    const fosterOut = dto.fostered_out || 0;
    if (!Number.isInteger(fosterIn) || !Number.isInteger(fosterOut)) {
      throw new BadRequestException(
        'Fostered piglet counts must be whole numbers.',
      );
    }
    if (fosterOut > live + fosterIn) {
      throw new BadRequestException(
        `Fostered out (${fosterOut}) cannot be more than the piglets the sow has to give: ${live} born live plus ${fosterIn} received.`,
      );
    }

    let totalLitterWeight = dto.total_litter_weight_kg;
    if (
      totalLitterWeight === undefined &&
      dto.avg_birth_weight_kg &&
      live > 0
    ) {
      totalLitterWeight = Number((dto.avg_birth_weight_kg * live).toFixed(3));
    }

    // Parity counts farrowings (changed from "on weaning" on 19 Oct): this litter is parity_count + 1, and
    // parity_count moves to it in the same write as the farrowing. A litter still on the sow — nothing weaned yet —
    // blocks a second farrowing. Read from the records rather than the sow's status, which can be set by hand or
    // by a seed without any farrowing behind it.
    const [nursing] = await this.db
      .select({ farrow_id: schema.farrowingRecord.farrow_id })
      .from(schema.farrowingRecord)
      .where(
        and(
          eq(schema.farrowingRecord.sow_animal_id, dto.sow_animal_id),
          eq(schema.farrowingRecord.tenant_id, tenantId),
          eq(schema.farrowingRecord.piglets_weaned, 0),
        ),
      )
      .limit(1);
    if (nursing) {
      throw new BadRequestException(
        `Sow '${sow.animal_code}' has a litter that is not weaned yet. Record its weaning before a new farrowing.`,
      );
    }
    const plannedWeaningDate = addDaysToDate(dto.farrowing_date, 28);
    const parityNumber = sow.parity_count + 1;
    const farrowId = randomUUID();

    // The piglets, as a lot of the piglet bio-asset item in a batch-wise batch. Fostering moves piglets between
    // litters, so the lot is the litter as it stands: born live, plus received, less fostered out. A farrowing recorded
    // without a piglet item records the litter only.
    const netLitter = Math.max(
      0,
      live + (dto.foster_received || 0) - (dto.fostered_out || 0),
    );
    // A litter with live piglets must be held as a lot: without one it has no ledger entry and nothing to track to weaning.
    if (netLitter > 0 && !dto.piglet_item_id) {
      throw new BadRequestException(
        'Choose the piglet item — the live piglets are held as a lot of it, which is what puts them in the Bio Asset Ledger.',
      );
    }
    const pigletLot =
      dto.piglet_item_id && netLitter > 0
        ? await this.pigletLots.createLot(
            {
              sow,
              farrowing_date: dto.farrowing_date,
              quantity: netLitter,
              item_id: dto.piglet_item_id,
              stage_id: dto.piglet_stage_id,
            },
            tenantId,
            userPayload,
          )
        : null;

    const newRecord = {
      farrow_id: farrowId,
      tenant_id: tenantId,
      company_id: companyId,
      sow_animal_id: dto.sow_animal_id,
      breeding_id: breedingId,
      batch_id: batchId,
      farrowing_date: dto.farrowing_date,
      piglets_born_total: totalBorn,
      piglets_born_live: live,
      piglets_stillborn: stillborn,
      piglets_mummified: mummified,
      avg_birth_weight_kg: dto.avg_birth_weight_kg
        ? String(dto.avg_birth_weight_kg)
        : null,
      total_litter_weight_kg:
        totalLitterWeight !== undefined ? String(totalLitterWeight) : null,
      farrowing_status: dto.farrowing_status || 'NORMAL',
      foster_received: dto.foster_received || 0,
      fostered_out: dto.fostered_out || 0,
      piglet_batch_id: pigletLot?.batch_id ?? null,
      piglet_lot_no: pigletLot?.lot_no ?? null,
      weaning_date: plannedWeaningDate,
      piglets_weaned: 0,
      avg_weaning_weight_kg: null,
      cost_per_piglet: null,
      parity_number: parityNumber,
      notes: dto.notes || null,
      created_by: userPayload?.userId || null,
    };

    await this.db.insert(schema.farrowingRecord).values(newRecord);

    // Update sow lifetime statistics and status — a GILT (never farrowed)
    // becomes a SOW on her first farrowing, in the same write, so a second
    // farrowing recorded against her doesn't still read her as a GILT.
    // Parity moves up here, with the farrowing; weaning leaves it alone.
    await this.db
      .update(schema.animalRegister)
      .set({
        total_piglets_born_live: (sow.total_piglets_born_live || 0) + live,
        parity_count: parityNumber,
        status: 'LACTATING',
        ...(sow.animal_type === 'GILT' ? { animal_type: 'SOW' } : {}),
      })
      .where(eq(schema.animalRegister.animal_id, dto.sow_animal_id));

    // Arun, 3 Dec 2026: nothing of the sow's cost moves at the farrowing. The litter opens at nil and takes all of it at the weaning, over the piglets weaned
    // (LitterCostService.allocate), so a piglet lost before the weaning carries none of it.
    const birthNote = pigletLot
      ? ` The litter opens at 0.00: ${sow.animal_code}'s cost from her mating moves to the weaned piglets at the weaning.`
      : '';

    return {
      ...newRecord,
      piglet_batch_no: pigletLot?.batch_no ?? null,
      cost_warning: null,
      message:
        `Farrowing recorded: ${live} live piglets born (litter ${parityNumber}). Sow status set to LACTATING; parity is now ${parityNumber}.` +
        (pigletLot
          ? ` ${netLitter} piglets stay with ${sow.animal_code} as litter ${pigletLot.lot_no}; no batch is made until the weaning.${birthNote}`
          : ' No piglet lot was created — choose the piglet item to hold them as a lot.'),
    };
  }

  async recordWeaning(
    farrowId: string,
    dto: UpdateWeaningDto,
    tenantId: string,
    userPayload?: any,
  ) {
    // The litter's weaning, the losses before it and the piglets' move are one event: all recorded, or none.
    return withTenantTransaction(this.cls, () =>
      this.recordWeaningInner(farrowId, dto, tenantId, userPayload),
    );
  }

  private async recordWeaningInner(
    farrowId: string,
    dto: UpdateWeaningDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const [farrow] = await this.db
      .select()
      .from(schema.farrowingRecord)
      .where(
        and(
          eq(schema.farrowingRecord.farrow_id, farrowId),
          eq(schema.farrowingRecord.tenant_id, tenantId),
        ),
      )
      .limit(1);

    if (!farrow) {
      throw new NotFoundException(
        `Farrowing record with ID '${farrowId}' not found.`,
      );
    }

    // Looked up by the farrowing record's own id, not the sow's — see the same
    // note in recordPregnancyCheck.
    const [sow] = await this.db
      .select()
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.animal_id, farrow.sow_animal_id),
          ...animalScopeConditions(farmScope(this.cls)),
        ),
      )
      .limit(1);
    if (!sow) {
      throw new NotFoundException(
        `Farrowing record with ID '${farrowId}' not found.`,
      );
    }

    // A litter is weaned once. A second posting would overwrite the weaned head, move the sow again and run the
    // piglets' transfer a second time, so it is refused: the first weaning stands.
    if ((farrow.piglets_weaned || 0) > 0) {
      throw new BadRequestException(
        `This litter was already weaned (${farrow.piglets_weaned} piglets on ${String(farrow.weaning_date).slice(0, 10)}); it cannot be weaned again.`,
      );
    }

    // Gilts already selected from this litter before the weaning (BBP: the selection may come before it) left the lot then: the weaned head the form
    // asks for is what the lot holds now, and the litter's weaned total counts both.
    const [counted] = await this.db
      .select({ n: sql<string>`COUNT(*)` })
      .from(schema.giltSelectionGilt)
      .innerJoin(
        schema.giltSelectionLine,
        eq(schema.giltSelectionLine.line_id, schema.giltSelectionGilt.line_id),
      )
      .where(
        and(
          eq(schema.giltSelectionLine.farrow_id, farrowId),
          isNotNull(schema.giltSelectionGilt.animal_id),
        ),
      );
    const giltsBefore = Number(counted?.n) || 0;
    const weanedTotal = dto.piglets_weaned + giltsBefore;

    // The piglets. Anything the lot has lost since farrowing and not yet recorded is pre-weaning mortality; the head
    // that were weaned then go where they are sent — to another batch, or on to a stage — by the ordinary transfer.
    // Only the first weaning of a litter moves them, so posting it again cannot move the same piglets twice.
    let pigletNote = '';
    let costPerPiglet: string | null = null;
    if (
      [
        dto.move_to_batch_id,
        dto.move_to_stage_code,
        dto.new_batch_stage_code,
      ].filter(Boolean).length > 1
    ) {
      throw new BadRequestException(
        'Send the weaned piglets to an existing batch, on to a stage, or to a new batch — choose one.',
      );
    }
    if (dto.new_batch_pen_id && !dto.new_batch_stage_code) {
      throw new BadRequestException(
        'A pen for the new weaner batch needs its stage as well.',
      );
    }
    // The gilts are checked before anything is written (BBP: under 15 teats is a hard block, whatever the TSI).
    const fewTeats = dto.gilts?.find((g) => g.no_of_teats < MIN_GILT_TEATS);
    if (fewTeats)
      throw new BadRequestException(
        `Gilt ${fewTeats.rfid_tag} has ${fewTeats.no_of_teats} teats; a gilt needs at least ${MIN_GILT_TEATS} to be selected, whatever her TSI score.`,
      );
    if (dto.gilts?.length && dto.gilts.length > dto.piglets_weaned)
      throw new BadRequestException(
        `${dto.gilts.length} gilts cannot be selected from ${dto.piglets_weaned} weaned piglets.`,
      );
    if (dto.gilts?.length && !farrow.piglet_batch_id)
      throw new BadRequestException(
        'This litter has no piglet lot to select gilts from.',
      );
    if (farrow.piglet_batch_id && (farrow.piglets_weaned || 0) === 0) {
      const onHand = await this.pigletHead(farrow.piglet_batch_id);
      if (dto.piglets_weaned > onHand + 1e-9) {
        throw new BadRequestException(
          `The piglet lot ${farrow.piglet_lot_no ?? ''} holds ${onHand} piglets; ${dto.piglets_weaned} cannot have been weaned.`,
        );
      }
      const lost = onHand - dto.piglets_weaned;
      if (lost > 0) {
        await this.batchService.recordMortality(
          farrow.piglet_batch_id,
          {
            transaction_date: dto.weaning_date,
            quantity: lost,
            remarks: 'Pre-weaning loss, recorded at weaning',
            ...(dto.loss_reason_id
              ? { mortality_detail: { reason_id: dto.loss_reason_id } }
              : {}),
          } as any,
          tenantId,
          userPayload,
        );
        pigletNote += ` ${lost} lost before weaning.`;
      }
      // The litter is costed here, after the losses and before the move: ALL the sow cost it (mating to farrowing, and her lactation)
      // is spread over the piglets that were weaned, so it travels with them (Arun, 3 Dec 2026); the piglets lost were written off at nil.
      const costed = await this.litterCost.allocate(
        farrow,
        sow,
        { asOf: dto.weaning_date, divisor: weanedTotal },
        tenantId,
        userPayload,
      );
      pigletNote += costed.note;
      costPerPiglet = costed.perPiglet;
      // Gilts picked at this weaning (BBP: the gilt selection opens at week 4) leave the weaned piglets first, at the lot's value per head;
      // only the rest are moved on.
      const giltCount = dto.gilts?.length ?? 0;
      if (giltCount) {
        const picked: any = await this.giltSelection.selectAtWeaning(
          {
            farrow_id: farrow.farrow_id,
            piglet_batch_id: farrow.piglet_batch_id,
          },
          dto.gilts!,
          {
            date: dto.weaning_date,
            colour_code: dto.gilt_colour_code,
            gilt_item_id: dto.gilt_item_id,
            animal_batch_id: dto.gilt_animal_batch_id,
          },
          tenantId,
          userPayload,
        );
        pigletNote += ` ${giltCount} gilt${giltCount === 1 ? '' : 's'} selected (${picked.selection_no}): ${picked.created.map((c: any) => c.animal_code).join(', ')}.`;
      }
      const toMove = dto.piglets_weaned - giltCount;
      if (dto.move_to_batch_id && toMove > 0) {
        await this.batchTransfers.create(
          {
            company_id: farrow.company_id ?? sow.company_id,
            to_batch_id: dto.move_to_batch_id,
            transfer_date: dto.weaning_date,
            transfer_type: 'PARTIAL',
            quantity: toMove,
            reason: 'WEANING',
            remarks: `Weaned from ${sow.animal_code}, lot ${farrow.piglet_lot_no ?? ''}`,
          } as any,
          tenantId,
          farrow.piglet_batch_id,
          userPayload,
        );
        pigletNote += ` ${toMove} moved to the destination batch.`;
      } else if (dto.new_batch_stage_code && toMove > 0) {
        // A new weaner batch for the weaned head: opened empty, then the same head-count transfer an existing batch would get.
        const weaner = await this.pigletLots.createWeanerBatch(
          {
            lot_batch_id: farrow.piglet_batch_id,
            stage_code: dto.new_batch_stage_code,
            pen_id: dto.new_batch_pen_id,
            start_date: dto.weaning_date,
            remarks: `Weaners of ${sow.animal_code}, lot ${farrow.piglet_lot_no ?? ''}, weaned ${dto.weaning_date}`,
          },
          tenantId,
          userPayload,
        );
        await this.batchTransfers.create(
          {
            company_id: farrow.company_id ?? sow.company_id,
            to_batch_id: weaner.batch_id,
            transfer_date: dto.weaning_date,
            transfer_type: 'PARTIAL',
            quantity: toMove,
            reason: 'WEANING',
            remarks: `Weaned from ${sow.animal_code}, lot ${farrow.piglet_lot_no ?? ''}`,
          } as any,
          tenantId,
          farrow.piglet_batch_id,
          userPayload,
        );
        pigletNote += ` ${toMove} moved to the new weaner batch ${weaner.batch_no}.`;
      } else if (dto.new_batch_stage_code && toMove <= 0) {
        pigletNote +=
          ' No weaned piglets were left to move after the gilts, so no weaner batch was created.';
      } else if (dto.move_to_stage_code && toMove > 0) {
        await this.batchService.transferStage(
          farrow.piglet_batch_id,
          {
            to_stage_code: dto.move_to_stage_code,
            transfer_date: dto.weaning_date,
          } as any,
          tenantId,
          userPayload,
        );
        pigletNote += ` The piglet lot moved on to ${dto.move_to_stage_code}.`;
      }
    } else if (
      dto.move_to_batch_id ||
      dto.move_to_stage_code ||
      dto.new_batch_stage_code
    ) {
      throw new BadRequestException(
        farrow.piglet_batch_id
          ? 'This litter was already weaned, so its piglets have already been dealt with.'
          : 'This litter has no piglet lot to move — it was recorded without a piglet item.',
      );
    }

    // A litter's lot left with nothing in it — all weaned and moved on, or all lost — stays ACTIVE at nil head until a
    // user closes it (Rishi, 19 Oct: a batch is closed by a user, never by a posting). Data entry refuses it meanwhile.
    if (
      farrow.piglet_batch_id &&
      (farrow.piglets_weaned || 0) === 0 &&
      (await this.pigletHead(farrow.piglet_batch_id)) <= 1e-9
    ) {
      pigletNote +=
        ' The piglet lot is now empty; close it from the batch when you are done with it.';
    }

    await this.db
      .update(schema.farrowingRecord)
      .set({
        weaning_date: dto.weaning_date,
        piglets_weaned: weanedTotal,
        avg_weaning_weight_kg: dto.avg_weaning_weight_kg
          ? String(dto.avg_weaning_weight_kg)
          : null,
        cost_per_piglet: dto.cost_per_piglet
          ? String(dto.cost_per_piglet)
          : costPerPiglet,
        notes: dto.notes || farrow.notes,
      })
      .where(eq(schema.farrowingRecord.farrow_id, farrowId));

    // Parity was raised at farrowing; the max() here only repairs a sow farrowed before that rule changed. The
    // weaned total moves by the change from what was already recorded.
    await this.db
      .update(schema.animalRegister)
      .set({
        parity_count: Math.max(sow.parity_count || 0, farrow.parity_number),
        total_piglets_weaned: Math.max(
          0,
          (sow.total_piglets_weaned || 0) +
            weanedTotal -
            (farrow.piglets_weaned || 0),
        ),
        status: 'ACTIVE',
      })
      .where(eq(schema.animalRegister.animal_id, sow.animal_id));

    const sowNote = await this.moveWeanedSowToDrySow(
      sow,
      farrow.parity_number,
      dto.weaning_date,
      tenantId,
      userPayload,
    );

    return {
      farrow_id: farrowId,
      piglets_weaned: weanedTotal,
      parity_count: Math.max(sow.parity_count || 0, farrow.parity_number),
      message: `Weaning recorded: ${weanedTotal} piglets weaned${giltsBefore ? ` (${giltsBefore} already selected as gilts)` : ''}. Litter ${farrow.parity_number} weaned; ${sowNote}${pigletNote}`,
    };
  }

  /**
   * Fosters piglets from one litter to another sow's (19 Oct, Arun). Both litters must still be on their sows, each with
   * its piglet lot. The head moves between the two lots by an ordinary batch transfer — so the ledger names both sides
   * and the lots' book value follows — and both farrowing records are updated, so each sow's litter, survival rate and
   * weaning count describe the piglets she actually reared. The born-live total stays with the birth mother.
   */
  async fosterPiglets(
    fromFarrowId: string,
    dto: CreateLitterFosterDto,
    tenantId: string,
    userPayload?: any,
  ) {
    return withTenantTransaction(this.cls, async () => {
      if (fromFarrowId === dto.to_farrow_id)
        throw new BadRequestException(
          'Choose a different litter to foster the piglets to.',
        );
      if (!Number.isInteger(dto.quantity) || dto.quantity < 1)
        throw new BadRequestException(
          'Fostered piglets must be a whole number of at least 1.',
        );
      this.assertNotFuture(dto.foster_date, 'The fostering date');

      const load = async (id: string, role: string) => {
        const [farrow] = await this.db
          .select()
          .from(schema.farrowingRecord)
          .where(
            and(
              eq(schema.farrowingRecord.farrow_id, id),
              eq(schema.farrowingRecord.tenant_id, tenantId),
            ),
          )
          .limit(1);
        if (!farrow)
          throw new NotFoundException(
            `The ${role} litter '${id}' was not found.`,
          );
        const [sow] = await this.db
          .select()
          .from(schema.animalRegister)
          .where(
            and(
              eq(schema.animalRegister.animal_id, farrow.sow_animal_id),
              ...animalScopeConditions(farmScope(this.cls)),
            ),
          )
          .limit(1);
        if (!sow)
          throw new NotFoundException(
            `The ${role} litter '${id}' was not found.`,
          );
        if (!farrow.piglet_batch_id)
          throw new BadRequestException(
            `${sow.animal_code}'s litter has no piglet lot, so piglets cannot be fostered ${role === 'donor' ? 'from' : 'to'} it.`,
          );
        if ((farrow.piglets_weaned || 0) > 0)
          throw new BadRequestException(
            `${sow.animal_code}'s litter is already weaned.`,
          );
        return { farrow, sow };
      };
      const from = await load(fromFarrowId, 'donor');
      const to = await load(dto.to_farrow_id, 'receiving');
      if (from.farrow.company_id !== to.farrow.company_id)
        throw new BadRequestException(
          'The two litters belong to different companies.',
        );
      for (const f of [from, to]) {
        if (dto.foster_date < String(f.farrow.farrowing_date).slice(0, 10)) {
          throw new BadRequestException(
            `The fostering is dated before ${f.sow.animal_code} farrowed.`,
          );
        }
      }

      const head = await this.pigletHead(from.farrow.piglet_batch_id!);
      if (dto.quantity > head + 1e-9) {
        throw new BadRequestException(
          `${from.sow.animal_code}'s litter holds ${head} piglets; ${dto.quantity} cannot be fostered.`,
        );
      }

      const transfer: any = await this.batchTransfers.create(
        {
          company_id: from.farrow.company_id ?? from.sow.company_id,
          to_batch_id: to.farrow.piglet_batch_id!,
          transfer_date: dto.foster_date,
          transfer_type: 'PARTIAL',
          quantity: dto.quantity,
          reason: 'FOSTERING',
          remarks: `Fostered from ${from.sow.animal_code} (lot ${from.farrow.piglet_lot_no ?? ''}) to ${to.sow.animal_code} (lot ${to.farrow.piglet_lot_no ?? ''})`,
        } as any,
        tenantId,
        from.farrow.piglet_batch_id!,
        userPayload,
      );

      await this.db
        .update(schema.farrowingRecord)
        .set({ fostered_out: (from.farrow.fostered_out || 0) + dto.quantity })
        .where(eq(schema.farrowingRecord.farrow_id, fromFarrowId));
      await this.db
        .update(schema.farrowingRecord)
        .set({
          foster_received: (to.farrow.foster_received || 0) + dto.quantity,
        })
        .where(eq(schema.farrowingRecord.farrow_id, dto.to_farrow_id));

      const fosterId = randomUUID();
      await this.db.insert(schema.litterFoster).values({
        foster_id: fosterId,
        tenant_id: tenantId,
        company_id: from.farrow.company_id ?? from.sow.company_id,
        from_farrow_id: fromFarrowId,
        to_farrow_id: dto.to_farrow_id,
        quantity: dto.quantity,
        foster_date: dto.foster_date,
        transfer_no: transfer?.transfer_no ?? null,
        notes: dto.notes || null,
        created_by: userPayload?.userId || null,
      });

      return {
        foster_id: fosterId,
        from_farrow_id: fromFarrowId,
        to_farrow_id: dto.to_farrow_id,
        quantity: dto.quantity,
        message: `${dto.quantity} piglets fostered from ${from.sow.animal_code} to ${to.sow.animal_code}; the head moved between their piglet lots.`,
      };
    });
  }

  /** The mating a farrowing comes from: the one named, or the sow's open one. Refuses when there is none. */
  private async matingOfLitter(
    dto: CreateFarrowingDto,
    sowCode: string,
    tenantId: string,
  ): Promise<string> {
    const farrowed = aliasedTable(schema.farrowingRecord, 'farrowed');
    const conditions = [
      eq(schema.breedingRecord.tenant_id, tenantId),
      eq(schema.breedingRecord.sow_animal_id, dto.sow_animal_id),
    ];
    if (dto.breeding_id) {
      const [named] = await this.db
        .select({
          breeding_id: schema.breedingRecord.breeding_id,
          mating_date: schema.breedingRecord.mating_date,
          farrow_id: farrowed.farrow_id,
          conception_result: schema.breedingRecord.conception_result,
        })
        .from(schema.breedingRecord)
        .leftJoin(
          farrowed,
          eq(farrowed.breeding_id, schema.breedingRecord.breeding_id),
        )
        .where(
          and(
            eq(schema.breedingRecord.breeding_id, dto.breeding_id),
            ...conditions,
          ),
        )
        .limit(1);
      if (!named)
        throw new NotFoundException(
          `Breeding record with ID '${dto.breeding_id}' not found.`,
        );
      if (named.farrow_id)
        throw new BadRequestException(
          `That mating of ${sowCode} has already farrowed.`,
        );
      if (
        named.conception_result === ConceptionResult.FAILED ||
        named.conception_result === ConceptionResult.REPEAT
      ) {
        throw new BadRequestException(
          `That mating of ${sowCode} was recorded as ${named.conception_result}, so no litter can come from it.`,
        );
      }
      if (String(named.mating_date).slice(0, 10) >= dto.farrowing_date) {
        throw new BadRequestException(
          `The mating of ${sowCode} is dated on or after this farrowing.`,
        );
      }
      return named.breeding_id;
    }
    const [open] = await this.db
      .select({ breeding_id: schema.breedingRecord.breeding_id })
      .from(schema.breedingRecord)
      .leftJoin(
        farrowed,
        eq(farrowed.breeding_id, schema.breedingRecord.breeding_id),
      )
      .where(
        and(
          ...conditions,
          isNull(farrowed.farrow_id),
          sql`${schema.breedingRecord.mating_date} < ${dto.farrowing_date}`,
          sql`COALESCE(${schema.breedingRecord.conception_result}, 'PENDING') NOT IN ('FAILED', 'REPEAT')`,
        ),
      )
      .orderBy(desc(schema.breedingRecord.mating_date))
      .limit(1);
    if (!open) {
      throw new BadRequestException(
        `No open mating is recorded for ${sowCode} before ${dto.farrowing_date}. Record her mating (Breeding → Mating) before her farrowing — the litter's sire comes from it.`,
      );
    }
    return open.breeding_id;
  }

  /**
   * A weaned sow goes to the Dry Sow stage (agreed 9 Oct), by the ordinary stage move, so it is checked, logged and
   * counted like any other. Only for a sow in an animal-wise batch — the stage is hers there — and only when her company
   * has a Dry Sow stage; her status stays ACTIVE (the stage carries "dry"). Returns what the message should say.
   */
  private async moveWeanedSowToDrySow(
    sow: typeof schema.animalRegister.$inferSelect,
    litter: number,
    weaningDate: string,
    tenantId: string,
    userPayload?: any,
  ): Promise<string> {
    const [batch] = sow.current_batch_id
      ? await this.db
          .select({ tracking_mode: schema.batchHeader.tracking_mode })
          .from(schema.batchHeader)
          .where(eq(schema.batchHeader.batch_id, sow.current_batch_id))
          .limit(1)
      : [];
    if (batch?.tracking_mode !== 'ANIMAL_WISE')
      return 'sow returned to ACTIVE status.';

    const [drySow] = await this.db
      .select({ stage_id: schema.stageMaster.stage_id })
      .from(schema.stageMaster)
      .where(
        and(
          eq(schema.stageMaster.tenant_id, tenantId),
          eq(schema.stageMaster.company_id, sow.company_id),
          eq(schema.stageMaster.nob_id, sow.nob_id),
          eq(schema.stageMaster.lob_id, sow.lob_id),
          eq(schema.stageMaster.stage_code, DRY_SOW_STAGE),
          eq(schema.stageMaster.is_active, true),
          isNull(schema.stageMaster.deleted_at),
        ),
      )
      .limit(1);
    if (!drySow)
      return 'sow returned to ACTIVE status (no Dry Sow stage is set up, so her stage is unchanged).';
    if (drySow.stage_id === sow.current_stage_id)
      return 'sow returned to ACTIVE status in Dry Sow.';

    await this.animals.transitionStage(
      sow.animal_id,
      {
        to_stage_id: drySow.stage_id,
        transition_date: weaningDate,
        reason: `Weaned litter ${litter}`,
      } as any,
      tenantId,
      userPayload,
    );
    return 'sow returned to ACTIVE status and moved to Dry Sow.';
  }

  /** The head a piglet lot holds now: its bio-asset state, else the batch's own figure. */
  private async pigletHead(batchId: string): Promise<number> {
    const [state] = await this.db
      .select({ current_quantity: schema.batchBioAssetState.current_quantity })
      .from(schema.batchBioAssetState)
      .where(eq(schema.batchBioAssetState.batch_id, batchId))
      .limit(1);
    if (state) return Number(state.current_quantity) || 0;
    const [batch] = await this.db
      .select({
        closing_quantity: schema.batchHeader.closing_quantity,
        opening_quantity: schema.batchHeader.opening_quantity,
      })
      .from(schema.batchHeader)
      .where(eq(schema.batchHeader.batch_id, batchId))
      .limit(1);
    return Number(batch?.closing_quantity ?? batch?.opening_quantity) || 0;
  }

  async getFarrowingRecords(tenantId: string, companyId?: string) {
    const scope = farmScope(this.cls);
    const conditions = [eq(schema.farrowingRecord.tenant_id, tenantId)];
    if (companyId) {
      conditions.push(eq(schema.farrowingRecord.company_id, companyId));
    }
    conditions.push(...animalScopeConditions(scope));

    const records = await this.db
      .select({
        farrow_id: schema.farrowingRecord.farrow_id,
        farrowing_date: schema.farrowingRecord.farrowing_date,
        piglets_born_total: schema.farrowingRecord.piglets_born_total,
        piglets_born_live: schema.farrowingRecord.piglets_born_live,
        piglets_stillborn: schema.farrowingRecord.piglets_stillborn,
        piglets_mummified: schema.farrowingRecord.piglets_mummified,
        avg_birth_weight_kg: schema.farrowingRecord.avg_birth_weight_kg,
        total_litter_weight_kg: schema.farrowingRecord.total_litter_weight_kg,
        farrowing_status: schema.farrowingRecord.farrowing_status,
        foster_received: schema.farrowingRecord.foster_received,
        fostered_out: schema.farrowingRecord.fostered_out,
        weaning_date: schema.farrowingRecord.weaning_date,
        piglets_weaned: schema.farrowingRecord.piglets_weaned,
        avg_weaning_weight_kg: schema.farrowingRecord.avg_weaning_weight_kg,
        cost_per_piglet: schema.farrowingRecord.cost_per_piglet,
        parity_number: schema.farrowingRecord.parity_number,
        piglet_batch_id: schema.farrowingRecord.piglet_batch_id,
        piglet_lot_no: schema.farrowingRecord.piglet_lot_no,
        notes: schema.farrowingRecord.notes,
        created_at: schema.farrowingRecord.created_at,
        sow_id: schema.farrowingRecord.sow_animal_id,
        sow_code: schema.animalRegister.animal_code,
        sow_tag: schema.animalRegister.rfid_tag,
        breeding_id: schema.farrowingRecord.breeding_id,
        batch_id: schema.farrowingRecord.batch_id,
        batch_no: schema.batchHeader.batch_no,
      })
      .from(schema.farrowingRecord)
      .innerJoin(
        schema.animalRegister,
        eq(
          schema.farrowingRecord.sow_animal_id,
          schema.animalRegister.animal_id,
        ),
      )
      .leftJoin(
        schema.batchHeader,
        eq(schema.batchHeader.batch_id, schema.farrowingRecord.batch_id),
      )
      .where(and(...conditions))
      .orderBy(desc(schema.farrowingRecord.farrowing_date));

    // BBP: "Gilt Week 4 Selection Due" when a litter reaches week 4 still on its sow: the farm manager chooses gilts from it, or weans all the piglets.
    const today = new Date().toISOString().slice(0, 10);
    const ageDays = (date: unknown) =>
      Math.floor(
        (Date.parse(`${today}T00:00:00Z`) -
          Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`)) /
          86_400_000,
      );
    const unweaned = records.filter(
      (r) => r.piglet_batch_id && !(Number(r.piglets_weaned) > 0),
    );
    const lotIds = [
      ...new Set(unweaned.map((r) => r.piglet_batch_id as string)),
    ];
    const lots = lotIds.length
      ? await this.db
          .select({
            batch_id: schema.batchHeader.batch_id,
            batch_no: schema.batchHeader.batch_no,
            tenant_id: schema.batchHeader.tenant_id,
            company_id: schema.batchHeader.company_id,
            lob_id: schema.batchHeader.lob_id,
            head: schema.batchBioAssetState.current_quantity,
          })
          .from(schema.batchHeader)
          .leftJoin(
            schema.batchBioAssetState,
            eq(schema.batchBioAssetState.batch_id, schema.batchHeader.batch_id),
          )
          .where(inArray(schema.batchHeader.batch_id, lotIds))
      : [];
    const lotOf = new Map(lots.map((l) => [l.batch_id, l]));
    await this.raiseGiltWeek4Alerts(
      records.filter(
        (r) =>
          r.piglet_batch_id &&
          !(Number(r.piglets_weaned) > 0) &&
          ageDays(r.farrowing_date) >= 28,
      ),
      lotOf,
    );

    // Gilts already chosen from each litter (registered, selection not cancelled): they are counted in the weaned figure, so the list says how many of it they are.
    const giltRows = records.length
      ? await this.db
          .select({
            farrow_id: schema.giltSelectionLine.farrow_id,
            n: sql<string>`COUNT(*)`,
          })
          .from(schema.giltSelectionGilt)
          .innerJoin(
            schema.giltSelectionLine,
            eq(
              schema.giltSelectionLine.line_id,
              schema.giltSelectionGilt.line_id,
            ),
          )
          .innerJoin(
            schema.giltSelection,
            eq(
              schema.giltSelection.selection_id,
              schema.giltSelectionLine.selection_id,
            ),
          )
          .where(
            and(
              inArray(
                schema.giltSelectionLine.farrow_id,
                records.map((r) => r.farrow_id),
              ),
              isNotNull(schema.giltSelectionGilt.animal_id),
              sql`${schema.giltSelection.status} <> 'CANCELLED'`,
            ),
          )
          .groupBy(schema.giltSelectionLine.farrow_id)
      : [];
    const giltsOf = new Map(
      giltRows.map((g) => [g.farrow_id, Number(g.n) || 0]),
    );

    return records.map((r) => {
      const netLitter =
        r.piglets_born_live + r.foster_received - r.fostered_out;
      const survivalRatePct =
        r.piglets_weaned > 0 && netLitter > 0
          ? Number(((r.piglets_weaned / netLitter) * 100).toFixed(1))
          : null;
      const onSow = !!r.piglet_batch_id && !(Number(r.piglets_weaned) > 0);
      return {
        ...r,
        net_litter_size: netLitter,
        weaning_survival_rate_pct: survivalRatePct,
        age_days: ageDays(r.farrowing_date),
        gilts_selected: giltsOf.get(r.farrow_id) ?? 0,
        week4_due: onSow && ageDays(r.farrowing_date) >= 28,
        piglets_in_lot: onSow
          ? Number(lotOf.get(r.piglet_batch_id as string)?.head ?? 0)
          : null,
      };
    });
  }

  /** One alert per litter, raised the first time its list is read after week 4 (never repeated, and never allowed to break the list). */
  private async raiseGiltWeek4Alerts(
    due: Array<{
      farrow_id: string;
      sow_code: string;
      piglet_lot_no: string | null;
      piglet_batch_id: string | null;
      farrowing_date: unknown;
      company_id?: string | null;
    }>,
    lotOf: Map<
      string,
      {
        batch_id: string;
        batch_no: string;
        tenant_id: string;
        company_id: string;
        lob_id: string | null;
        head: unknown;
      }
    >,
  ): Promise<void> {
    for (const r of due) {
      try {
        const lot = r.piglet_batch_id
          ? lotOf.get(r.piglet_batch_id)
          : undefined;
        if (!lot) continue;
        const title = `Gilt Week 4 Selection Due — ${r.sow_code}, lot ${r.piglet_lot_no ?? lot.batch_no}`;
        const [already] = await this.db
          .select({ alert_id: schema.notificationAlertLog.alert_id })
          .from(schema.notificationAlertLog)
          .where(
            and(
              eq(schema.notificationAlertLog.batch_id, lot.batch_id),
              eq(schema.notificationAlertLog.alert_type, 'GILT_WEEK4'),
              eq(schema.notificationAlertLog.title, title),
            ),
          )
          .limit(1);
        if (already) continue;
        await this.db.insert(schema.notificationAlertLog).values({
          alert_id: randomUUID(),
          tenant_id: lot.tenant_id,
          company_id: lot.company_id,
          lob_id: lot.lob_id,
          batch_id: lot.batch_id,
          alert_type: 'GILT_WEEK4',
          severity: 'CRITICAL',
          title,
          message: `${r.sow_code}'s litter (lot ${r.piglet_lot_no ?? lot.batch_no}), born ${String(r.farrowing_date).slice(0, 10)}, has reached week 4. Select the gilts from it on Livestock > Breeding > Farrowing & Litters, or wean all the piglets.`,
          activity_name: 'Gilt selection',
          kpi_mode: 'VALUE',
          expected_value: '28',
        });
      } catch {
        /* the alert is a convenience; the list is what was asked for */
      }
    }
  }

  // ==========================================
  // BOAR SEMEN COLLECTION & AI STATION
  // ==========================================

  async recordSemenCollection(
    dto: CreateSemenCollectionDto,
    tenantId: string,
    userPayload?: any,
  ) {
    // The lot, its stock and its QR are one event: all recorded, or none.
    return withTenantTransaction(this.cls, () =>
      this.recordSemenCollectionInner(dto, tenantId, userPayload),
    );
  }

  private async recordSemenCollectionInner(
    dto: CreateSemenCollectionDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const [boar] = await this.db
      .select()
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.animal_id, dto.boar_animal_id),
          eq(schema.animalRegister.tenant_id, tenantId),
          ...animalScopeConditions(farmScope(this.cls)),
        ),
      )
      .limit(1);

    if (!boar) {
      throw new NotFoundException(
        `Boar animal with ID '${dto.boar_animal_id}' not found.`,
      );
    }

    if (boar.gender !== 'M') {
      throw new BadRequestException(
        `Animal '${boar.animal_code}' is not male and cannot be collected from.`,
      );
    }
    this.assertLiveAnimal(boar, ['BOAR'], 'boar');
    const companyId = this.assertAnimalCompany(dto.company_id, boar, 'boar');
    // The lot is filed under the boar's batch — its cost, its stock and its QR. The Breeding screen asks for the batch
    // first; Data Entry is inside it. Every boar of a pooled lot is from that same batch.
    const boarBatchId = await this.assertAnimalInBatch(
      boar,
      dto.boar_batch_id,
      'boar',
      tenantId,
    );
    this.assertNotFuture(dto.collection_date, 'The collection date');
    if (
      boar.entry_date &&
      dto.collection_date < String(boar.entry_date).slice(0, 10)
    ) {
      throw new BadRequestException(
        `${boar.animal_code} entered on ${String(boar.entry_date).slice(0, 10)}; he cannot have been collected before that.`,
      );
    }
    // Pooled semen: the lot is mixed from several boars. The first is the lot's primary boar; each of the others must be a
    // live boar of the same company, and counts once however often he is named.
    const poolBoars = await this.loadPoolBoars(
      boar,
      dto.pool_boar_animal_ids ?? [],
      companyId,
      boarBatchId,
      tenantId,
    );
    const allBoars = [boar, ...poolBoars];

    // What each boar gave (Phase 2). With results, the lot has the doses and volume its accepted boars gave, added up; a boar
    // tapped whose ejaculate was rejected is named in the results only, and is in none of the lot's doses, boars or costs.
    const resultInputs = dto.boar_results ?? [];
    let dosesCollected = dto.doses_collected as number;
    let lotVolume = dto.volume_ml ?? null;
    let rejectedBoars: (typeof schema.animalRegister.$inferSelect)[] = [];
    if (resultInputs.length) {
      rejectedBoars = await this.loadPoolBoars(
        boar,
        resultInputs
          .filter(
            (r) =>
              r.accepted === false &&
              !allBoars.some((b) => b.animal_id === r.boar_animal_id),
          )
          .map((r) => r.boar_animal_id),
        companyId,
        boarBatchId,
        tenantId,
      );
      const codeOfBoar = new Map(
        [...allBoars, ...rejectedBoars].map((b) => [
          b.animal_id,
          b.animal_code,
        ]),
      );
      const issues = boarResultIssues(
        resultInputs,
        allBoars.map((b) => b.animal_id),
        (id) => codeOfBoar.get(id) ?? id,
      );
      if (issues.length) throw new BadRequestException(issues.join(' '));
      const totals = lotTotals(resultInputs);
      if (dto.doses_collected != null && dto.doses_collected !== totals.doses) {
        throw new BadRequestException(
          `The boars' doses add up to ${totals.doses}, not ${dto.doses_collected}.`,
        );
      }
      dosesCollected = totals.doses;
      lotVolume = dto.volume_ml ?? totals.volume_ml;
      await this.assertCollectors(
        resultInputs.map((r) => r.collector_id),
        companyId,
        tenantId,
      );
    } else if (dto.doses_collected == null) {
      throw new BadRequestException('Doses collected is required.');
    }
    if (!Number.isInteger(dosesCollected)) {
      throw new BadRequestException('Doses collected must be a whole number.');
    }
    if (
      (dto.doses_used_internal || 0) + (dto.doses_sold || 0) >
      dosesCollected
    ) {
      throw new BadRequestException(
        'Doses used and sold cannot be more than the doses collected.',
      );
    }

    // The boar's breeding line decides how a lot may be made (plan 2026-11-02, Phase 1): the pooling and boar-count rules
    // stop the collection. No setup for the line and none for the company means nothing is checked.
    const lineRules = await this.lineSetups.findEffective(
      boar.breed_id,
      tenantId,
      companyId,
    );
    const ruleResult = collectionRuleResult({
      rules: lineRules as any,
      boarCount: allBoars.length,
    });
    if (ruleResult.errors.length) {
      throw new BadRequestException(ruleResult.errors.join(' '));
    }

    // A line that asks for an outside reference (Breeding Web, for Z-Line) is collected against a plan that carries it. Every boar
    // tapped, whether his ejaculate was used or rejected, must be one the plan still has to collect.
    if (lineRules?.reference_required && !dto.plan_id) {
      throw new BadRequestException(
        `A ${lineRules.reference_label?.trim() || 'reference'} is required for this line: record the collection against a plan that carries it.`,
      );
    }
    const planCheck = dto.plan_id
      ? await this.plans.assertCollectable(
          dto.plan_id,
          [...allBoars, ...rejectedBoars],
          dto.collection_date,
          tenantId,
        )
      : null;
    // A scheduled line is collected only on its weekdays; a collection from a plan for that day passes (16 Nov: refused, was a
    // warning on the form only).
    const offDay = offDayIssue(
      lineRules as any,
      dto.collection_date,
      planCheck?.plan.collection_date,
    );
    if (offDay) throw new BadRequestException(offDay);

    // The period costs: as typed (for the lot as a whole), else worked out from what was posted for each boar over his own
    // period and added up (G7) — a pooled lot carries what every boar in it cost.
    const typed = [
      dto.amortisation_period,
      dto.feed_cost_period,
      dto.drug_cost_period,
      dto.overhead_cost_period,
    ].some((v) => v != null);
    let period: { from: string | null; to: string | null };
    let amort: number, feed: number, drug: number, overhead: number;
    let costShares: number[];
    let derived: PeriodCosts | null = null;
    if (typed) {
      period = { from: dto.period_from || null, to: dto.period_to || null };
      amort = dto.amortisation_period || 0;
      feed = dto.feed_cost_period || 0;
      drug = dto.drug_cost_period || 0;
      overhead = dto.overhead_cost_period || 0;
      costShares = allBoars.map(
        () => (amort + feed + drug + overhead) / allBoars.length,
      );
    } else {
      const perBoar: {
        from: string | null;
        to: string | null;
        costs: PeriodCosts;
      }[] = [];
      for (const b of allBoars) {
        const p = await this.semenCostPeriod(b, dto, tenantId);
        perBoar.push(
          p
            ? {
                ...p,
                costs: await this.postedAnimalCosts(
                  b,
                  boarBatchId,
                  p.from,
                  p.to,
                  tenantId,
                ),
              }
            : // His costs to this date were charged to his lot of the same day (or a later one): nothing is charged again.
              {
                from: null,
                to: null,
                costs: { feed: 0, drug: 0, overhead: 0, amortisation: 0 },
              },
        );
      }
      const sum = (pick: (c: PeriodCosts) => number) =>
        perBoar.reduce((t, x) => t + pick(x.costs), 0);
      amort = sum((c) => c.amortisation);
      feed = sum((c) => c.feed);
      drug = sum((c) => c.drug);
      overhead = sum((c) => c.overhead);
      derived = { feed, drug, overhead, amortisation: amort };
      costShares = perBoar.map(
        (x) =>
          x.costs.feed + x.costs.drug + x.costs.overhead + x.costs.amortisation,
      );
      // The lot's period spans the boars that had one; a lot none of whose boars had one covers no period.
      const froms = perBoar
        .map((x) => x.from)
        .filter((d): d is string => !!d)
        .sort();
      const tos = perBoar
        .map((x) => x.to)
        .filter((d): d is string => !!d)
        .sort();
      period = { from: froms[0] ?? null, to: tos.slice(-1)[0] ?? null };
    }
    const runningCost = amort + feed + drug + overhead;
    const unitCostPerDose =
      dosesCollected > 0 ? runningCost / dosesCollected : 0;

    const semenBatchId = randomUUID();

    // What the line's setup puts on the lot (Phase 5): the label for the sachets, the week it carries, the colorant added, and the
    // farm it is for (the plan's, or the line's one destination). A line with no setup puts nothing on it.
    const week = isoWeekOf(dto.collection_date);
    const [lineBreed] = boar.breed_id
      ? await this.db
          .select({ code: schema.breedMaster.breed_code })
          .from(schema.breedMaster)
          .where(eq(schema.breedMaster.breed_id, boar.breed_id))
          .limit(1)
      : [];
    let label: string | null = null;
    if (lineRules?.label_template?.trim()) {
      // {SEQ}: the lots of this line already carrying this week, plus one.
      const seq = lineRules.label_template.includes('{SEQ}')
        ? Number(
            (
              await this.db
                .select({ n: sql<number>`count(*)`.mapWith(Number) })
                .from(schema.semenBatch)
                .where(
                  and(
                    eq(schema.semenBatch.tenant_id, tenantId),
                    boar.breed_id
                      ? eq(schema.semenBatch.breed_id, boar.breed_id)
                      : isNull(schema.semenBatch.breed_id),
                    eq(schema.semenBatch.week_year, week.year),
                    eq(schema.semenBatch.week_no, week.week),
                  ),
                )
            )[0]?.n ?? 0,
          ) + 1
        : 1;
      label = renderLotLabel(lineRules.label_template, {
        line: lineBreed?.code ?? '',
        boarTags: allBoars.map((b) => b.rfid_tag || b.animal_code),
        boarCodes: allBoars.map((b) => b.animal_code),
        week: week.week,
        year: week.year,
        date: dto.collection_date,
        seq,
      });
    }
    const lineFarms = (lineRules?.destination_farm_ids ?? []) as string[];
    const destinationFarmId =
      planCheck?.plan.destination_farm_id ??
      (lineRules?.destination_rule === 'ONE' ? (lineFarms[0] ?? null) : null);
    const colorantName = lineRules?.colorant_name?.trim() || null;

    // Naming an item posts the collection to inventory as a lot of it, with its QR (any item the farm uses for semen).
    const posted = dto.output_item_id
      ? await this.semenLots.postCollection(
          {
            boar,
            poolBoars,
            boarBatchId,
            semenBatchId,
            collectionDate: dto.collection_date,
            doses: dosesCollected,
            itemId: dto.output_item_id,
            unitCost: unitCostPerDose,
            quality: {
              volume_ml: lotVolume,
              motility_pct: dto.motility_pct ?? null,
              concentration_m_per_ml: dto.concentration_m_per_ml ?? null,
            },
            label,
            week: { no: week.week, year: week.year },
            colorantName,
            destinationFarmId,
          },
          tenantId,
          userPayload,
        )
      : null;
    const lotRunningCost = runningCost;
    const lotUnitCost =
      dosesCollected > 0 ? lotRunningCost / dosesCollected : 0;
    const newRecord = {
      semen_batch_id: semenBatchId,
      tenant_id: tenantId,
      company_id: companyId,
      boar_animal_id: dto.boar_animal_id,
      boar_batch_id: boarBatchId,
      plan_id: dto.plan_id ?? null,
      breed_id: boar.breed_id ?? null,
      label,
      week_no: week.week,
      week_year: week.year,
      colorant_name: colorantName,
      destination_farm_id: destinationFarmId,
      collection_date: dto.collection_date,
      period_from: period.from,
      period_to: period.to,
      amortisation_period: String(amort.toFixed(4)),
      feed_cost_period: String(feed.toFixed(4)),
      drug_cost_period: String(drug.toFixed(4)),
      overhead_cost_period: String(overhead.toFixed(4)),
      running_cost_period: String(lotRunningCost.toFixed(4)),
      doses_collected: String(dosesCollected),
      unit_cost_per_dose: String(lotUnitCost.toFixed(6)),
      doses_used_internal: String(dto.doses_used_internal || 0),
      doses_sold: String(dto.doses_sold || 0),
      output_item_id: dto.output_item_id || null,
      // Held back, not stock, while its QC inspection is open (see SemenLotService.postCollection).
      inventory_posted: !!posted && !posted.qc_inspection_no,
      lot_no: posted?.lot_no ?? null,
      expiry_date: posted?.expiry_date ?? null,
      warehouse_id: posted?.warehouse_id ?? null,
      qr_id: posted?.qr_id ?? null,
      volume_ml: lotVolume != null ? String(lotVolume) : null,
      motility_pct: dto.motility_pct != null ? String(dto.motility_pct) : null,
      concentration_m_per_ml:
        dto.concentration_m_per_ml != null
          ? String(dto.concentration_m_per_ml)
          : null,
      notes: dto.notes || null,
      created_by: userPayload?.userId || null,
    };

    await this.db.insert(schema.semenBatch).values(newRecord);
    if (poolBoars.length) {
      await this.db.insert(schema.semenBatchBoar).values(
        allBoars.map((b, i) => ({
          semen_batch_id: semenBatchId,
          boar_animal_id: b.animal_id,
          tenant_id: tenantId,
          boar_batch_id: boarBatchId,
          sort_order: i,
          cost_share: costShares[i].toFixed(4),
        })),
      );
    }

    // One result per boar. A collection recorded without per-boar results still gives a single-boar lot a result of its own
    // (his doses are the lot's), so his last collection can be read; a pooled lot with none has no per-boar figures to give.
    const resultRows = resultInputs.length
      ? resultInputs.map((r, i) => ({
          semen_batch_id: semenBatchId,
          boar_animal_id: r.boar_animal_id,
          tenant_id: tenantId,
          collector_id: r.collector_id ?? null,
          volume_ml: r.volume_ml != null ? String(r.volume_ml) : null,
          doses: r.accepted === false ? null : (r.doses ?? null),
          morphology_pct:
            r.morphology_pct != null ? String(r.morphology_pct) : null,
          motility_pct: r.motility_pct != null ? String(r.motility_pct) : null,
          concentration_m_per_ml:
            r.concentration_m_per_ml != null
              ? String(r.concentration_m_per_ml)
              : null,
          accepted: r.accepted !== false,
          reject_reason:
            r.accepted === false ? (r.reject_reason?.trim() ?? null) : null,
          sort_order: i,
        }))
      : !poolBoars.length
        ? [
            {
              semen_batch_id: semenBatchId,
              boar_animal_id: boar.animal_id,
              tenant_id: tenantId,
              collector_id: null,
              volume_ml: lotVolume != null ? String(lotVolume) : null,
              doses: dosesCollected,
              morphology_pct: null,
              motility_pct:
                dto.motility_pct != null ? String(dto.motility_pct) : null,
              concentration_m_per_ml:
                dto.concentration_m_per_ml != null
                  ? String(dto.concentration_m_per_ml)
                  : null,
              accepted: true,
              reject_reason: null,
              sort_order: 0,
            },
          ]
        : [];
    if (resultRows.length) {
      await this.db.insert(schema.semenBoarResult).values(resultRows);
    }
    if (dto.plan_id) {
      await this.plans.markCollected(
        dto.plan_id,
        [...allBoars, ...rejectedBoars].map((b) => b.animal_id),
        semenBatchId,
      );
    }

    return {
      ...newRecord,
      pooled_boars: poolBoars.length
        ? allBoars.map((b) => b.animal_code)
        : undefined,
      qr_pack_no: posted?.pack_no ?? null,
      qc_inspection_no: posted?.qc_inspection_no ?? null,
      warnings: [...ruleResult.warnings, ...(planCheck?.warnings ?? [])],
      message:
        `Semen collection logged${label ? ` as ${label}` : ''}: ${dosesCollected} doses collected${poolBoars.length ? ` as one pooled lot from ${allBoars.length} boars (${allBoars.map((b) => b.animal_code).join(', ')})` : ''} at computed unit cost of ${lotUnitCost.toFixed(4)}/dose` +
        (derived
          ? period.from && period.to
            ? ` (worked out from ${poolBoars.length ? 'their' : 'his'} posted costs ${period.from} to ${period.to})`
            : ` (no cost: ${poolBoars.length ? 'their' : 'his'} costs up to ${dto.collection_date} were charged to ${poolBoars.length ? 'their' : 'his'} earlier lot of that day, or a later one)`
          : '') +
        '.' +
        (posted?.qc_inspection_no
          ? ` The item is QC required: lot ${posted.lot_no} goes into stock when QC inspection ${posted.qc_inspection_no} is completed and accepted, and cannot be used in a mating before.`
          : posted
            ? ` Posted to inventory as lot ${posted.lot_no}${posted.expiry_date ? ` (expires ${posted.expiry_date})` : ''}${posted.pack_no ? `, QR ${posted.pack_no}` : ', no QR — the boar is in no batch'}.`
            : ' Not posted to inventory — choose the semen item to hold the doses as stock.'),
    };
  }

  /** The users who may be named as collectors: holders of the Semen Collector role. */
  async semenCollectors(tenantId: string, companyId: string | null) {
    return listCollectors(this.db, tenantId, companyId);
  }

  /** Every collector named on a collection must hold the Semen Collector role in the boar's company. */
  private async assertCollectors(
    ids: (string | null | undefined)[],
    companyId: string,
    tenantId: string,
  ) {
    await assertCollectorList(this.db, ids, tenantId, companyId);
  }

  /**
   * The other boars of a pooled lot, in the order named: each must exist in scope, be male, live, and belong to the same
   * company as the primary boar. The primary is not repeated, and a boar named twice counts once.
   */
  private async loadPoolBoars(
    primary: typeof schema.animalRegister.$inferSelect,
    ids: string[],
    companyId: string,
    boarBatchId: string,
    tenantId: string,
  ): Promise<(typeof schema.animalRegister.$inferSelect)[]> {
    const wanted = [
      ...new Set(ids.filter((id) => id && id !== primary.animal_id)),
    ];
    if (!wanted.length) return [];
    if (primary.gender !== 'M') {
      throw new BadRequestException(
        `${primary.animal_code} is not a boar, so semen cannot be pooled from him.`,
      );
    }
    const rows = await this.db
      .select()
      .from(schema.animalRegister)
      .where(
        and(
          inArray(schema.animalRegister.animal_id, wanted),
          eq(schema.animalRegister.tenant_id, tenantId),
          ...animalScopeConditions(farmScope(this.cls)),
        ),
      );
    const byId = new Map(rows.map((r) => [r.animal_id, r]));
    return wanted.map((id) => {
      const b = byId.get(id);
      if (!b)
        throw new NotFoundException(`Boar animal with ID '${id}' not found.`);
      if (b.gender !== 'M')
        throw new BadRequestException(
          `${b.animal_code} is not a boar, so his semen cannot be pooled.`,
        );
      if (b.is_active === false)
        throw new BadRequestException(
          `${b.animal_code} is no longer active, so he cannot go into a pooled lot.`,
        );
      this.assertAnimalCompany(companyId, b, 'boar');
      if (b.current_batch_id !== boarBatchId) {
        throw new BadRequestException(
          `${b.animal_code} is not in the same batch as ${primary.animal_code}, so his semen cannot be pooled into the lot.`,
        );
      }
      return b;
    });
  }

  /**
   * The period a collection's cost covers: as given, else from the day after his latest collection (or his entry) to this one.
   * `null` when his latest lot is on the same day or later: those costs were already charged to it (semenCostPeriodOf, D2).
   */
  private async semenCostPeriod(
    boar: typeof schema.animalRegister.$inferSelect,
    dto: CreateSemenCollectionDto,
    tenantId: string,
  ): Promise<{ from: string; to: string } | null> {
    const to = dto.period_to || dto.collection_date;
    if (dto.period_from) return { from: dto.period_from, to };
    // His latest collection is a lot he was the primary boar of, or one he was pooled into, of any date: a lot recorded the same
    // day, or after this one, has already taken his costs up to its date. Whether its QC passed does not matter.
    const [last] = await this.db
      .select({ collection_date: schema.semenBatch.collection_date })
      .from(schema.semenBatch)
      .where(
        and(
          eq(schema.semenBatch.tenant_id, tenantId),
          or(
            eq(schema.semenBatch.boar_animal_id, boar.animal_id),
            sql`${schema.semenBatch.semen_batch_id} IN (SELECT semen_batch_id FROM semen_batch_boar WHERE boar_animal_id = ${boar.animal_id})`,
          ),
        ),
      )
      .orderBy(desc(schema.semenBatch.collection_date))
      .limit(1);
    return semenCostPeriodOf({
      collectionDate: dto.collection_date,
      periodTo: dto.period_to,
      latestCollection: last ? String(last.collection_date) : null,
      entryDate: boar.entry_date ? String(boar.entry_date) : null,
    });
  }

  /** What was posted for an animal over a period: her or his consumption, overhead and amortisation, with the batch share (G7). */
  private async postedAnimalCosts(
    boar: typeof schema.animalRegister.$inferSelect,
    batchId: string | null,
    from: string,
    to: string,
    tenantId: string,
  ): Promise<PeriodCosts> {
    if (!batchId) return periodCostsOf([], 0);
    const inPeriod = and(
      eq(schema.batchTransaction.batch_id, batchId),
      isNull(schema.batchTransaction.reversed_at),
      sql`${schema.batchTransaction.transaction_date} BETWEEN ${from} AND ${to}`,
    );
    const txs = await this.db
      .select({
        type: schema.batchTransaction.transaction_type,
        animal_id: schema.batchTransaction.animal_id,
        amount: schema.batchTransaction.amount,
        item_type: schema.itemMaster.item_type,
      })
      .from(schema.batchTransaction)
      .leftJoin(
        schema.itemMaster,
        eq(schema.itemMaster.item_id, schema.batchTransaction.item_id),
      )
      .where(
        and(
          inPeriod,
          inArray(schema.batchTransaction.transaction_type, [
            'CONSUMPTION',
            'OVERHEAD',
          ]),
        ),
      );
    const amortisation = await this.db
      .select({
        animal_id: schema.bioAssetLedger.animal_id,
        batch_id: schema.bioAssetLedger.batch_id,
        amount: schema.bioAssetLedger.cost_amount,
      })
      .from(schema.bioAssetLedger)
      .where(
        and(
          eq(schema.bioAssetLedger.tenant_id, tenantId),
          bioEventCondition(schema.bioAssetLedger, 'AMORTIZATION'),
          sql`${schema.bioAssetLedger.posting_date} BETWEEN ${from} AND ${to}`,
          sql`(${schema.bioAssetLedger.animal_id} = ${boar.animal_id} OR (${schema.bioAssetLedger.batch_id} = ${batchId} AND ${schema.bioAssetLedger.animal_id} IS NULL))`,
        ),
      );
    const [{ head }] = await this.db
      .select({ head: sql<number>`COUNT(*)` })
      .from(schema.animalRegister)
      .where(
        and(
          eq(schema.animalRegister.current_batch_id, batchId),
          eq(schema.animalRegister.is_active, true),
        ),
      );
    const postings: PostedCost[] = [
      ...txs
        .filter(
          (t) =>
            t.animal_id === boar.animal_id ||
            (t.type === 'OVERHEAD' && !t.animal_id),
        )
        .map((t) => ({
          kind: t.type as 'CONSUMPTION' | 'OVERHEAD',
          own: t.animal_id === boar.animal_id,
          amount: Number(t.amount ?? 0),
          item_type: t.item_type,
        })),
      ...amortisation.map((a) => ({
        kind: 'AMORTIZATION' as const,
        own: a.animal_id === boar.animal_id,
        amount: Number(a.amount ?? 0),
      })),
    ];
    return periodCostsOf(postings, Number(head) || 0);
  }

  async getSemenBatches(tenantId: string, companyId?: string) {
    const scope = farmScope(this.cls);
    const conditions = [eq(schema.semenBatch.tenant_id, tenantId)];
    if (companyId) {
      conditions.push(eq(schema.semenBatch.company_id, companyId));
    }
    conditions.push(...animalScopeConditions(scope));

    const lots = await this.db
      .select({
        semen_batch_id: schema.semenBatch.semen_batch_id,
        collection_date: schema.semenBatch.collection_date,
        period_from: schema.semenBatch.period_from,
        period_to: schema.semenBatch.period_to,
        running_cost_period: schema.semenBatch.running_cost_period,
        doses_collected: schema.semenBatch.doses_collected,
        unit_cost_per_dose: schema.semenBatch.unit_cost_per_dose,
        doses_used_internal: schema.semenBatch.doses_used_internal,
        doses_sold: schema.semenBatch.doses_sold,
        doses_destroyed: schema.semenBatch.doses_destroyed,
        inventory_posted: schema.semenBatch.inventory_posted,
        lot_no: schema.semenBatch.lot_no,
        expiry_date: schema.semenBatch.expiry_date,
        warehouse_id: schema.semenBatch.warehouse_id,
        qr_id: schema.semenBatch.qr_id,
        plan_id: schema.semenBatch.plan_id,
        label: schema.semenBatch.label,
        week_no: schema.semenBatch.week_no,
        week_year: schema.semenBatch.week_year,
        colorant_name: schema.semenBatch.colorant_name,
        destination_farm_id: schema.semenBatch.destination_farm_id,
        notes: schema.semenBatch.notes,
        created_at: schema.semenBatch.created_at,
        boar_id: schema.semenBatch.boar_animal_id,
        boar_code: schema.animalRegister.animal_code,
        boar_tag: schema.animalRegister.rfid_tag,
        boar_batch_id: schema.semenBatch.boar_batch_id,
        boar_batch_no: schema.batchHeader.batch_no,
        output_item_id: schema.semenBatch.output_item_id,
      })
      .from(schema.semenBatch)
      .innerJoin(
        schema.animalRegister,
        eq(schema.semenBatch.boar_animal_id, schema.animalRegister.animal_id),
      )
      .leftJoin(
        schema.batchHeader,
        eq(schema.batchHeader.batch_id, schema.semenBatch.boar_batch_id),
      )
      .where(and(...conditions))
      .orderBy(desc(schema.semenBatch.collection_date));

    const lotIds = lots.map((l) => l.semen_batch_id);
    const pooled = await this.semenLotBoars(lotIds);
    const results = await this.semenLotResults(lotIds);
    // The QC inspection of each lot (only a lot of a QC-required item has one).
    const inspections = lotIds.length
      ? await this.db
          .select({
            source_line_id: schema.qcInspection.source_line_id,
            inspection_id: schema.qcInspection.inspection_id,
            inspection_no: schema.qcInspection.inspection_no,
            status: schema.qcInspection.status,
            result: schema.qcInspection.result,
            ledger_entry_id: schema.qcInspection.ledger_entry_id,
          })
          .from(schema.qcInspection)
          .where(
            and(
              eq(schema.qcInspection.source_doc_type, 'SEMEN_COLLECTION'),
              inArray(schema.qcInspection.source_line_id, lotIds),
            ),
          )
      : [];
    // The day each lot's doses first reached a store. It is not the collection date when QC accepted the lot later: stock is
    // posted on the day QC closes, and a mating dated before that draws on nothing (the inventory refuses it as a shortage).
    const lotNos = [
      ...new Set(lots.map((l) => l.lot_no).filter((n): n is string => !!n)),
    ];
    const L = schema.inventoryLedger;
    const stockedRows = lotNos.length
      ? await this.db
          .select({
            item_id: L.item_id,
            lot_no: L.lot_no,
            stocked_on: sql<string>`MIN(${L.posting_date})`,
          })
          .from(L)
          .where(
            and(
              eq(L.tenant_id, tenantId),
              inArray(L.lot_no, lotNos),
              inArray(L.entry_type, ['POSITIVE', 'TRANSFER']),
              sql`${L.quantity} > 0`,
            ),
          )
          .groupBy(L.item_id, L.lot_no)
      : [];
    const stockedOn = new Map(
      stockedRows.map((r) => [
        `${r.item_id}|${r.lot_no}`,
        String(r.stocked_on).slice(0, 10),
      ]),
    );
    return lots.map((l) => {
      const boars = pooled.filter((p) => p.semen_batch_id === l.semen_batch_id);
      const qc = inspections.find((i) => i.source_line_id === l.semen_batch_id);
      return {
        ...l,
        stocked_on:
          (l.output_item_id &&
            l.lot_no &&
            stockedOn.get(`${l.output_item_id}|${l.lot_no}`)) ||
          null,
        qc_inspection: qc
          ? {
              inspection_id: qc.inspection_id,
              inspection_no: qc.inspection_no,
              status: qc.status,
              result: qc.result,
              // Waiting, accepted into stock, or rejected: what the list shows.
              qc_state:
                qc.status !== 'CLOSED'
                  ? 'PENDING'
                  : qc.ledger_entry_id
                    ? 'ACCEPTED'
                    : 'REJECTED',
            }
          : null,
        results: results.filter((r) => r.semen_batch_id === l.semen_batch_id),
        pooled: boars.length > 0,
        boars: boars.map((b) => ({
          boar_id: b.boar_id,
          boar_code: b.boar_code,
        })),
      };
    });
  }

  /** A pooled lot names every boar that went into it, in the order they were chosen, with the share of cost each carried. */
  private async semenLotBoars(lotIds: string[]) {
    if (!lotIds.length) return [];
    return this.db
      .select({
        semen_batch_id: schema.semenBatchBoar.semen_batch_id,
        boar_id: schema.semenBatchBoar.boar_animal_id,
        boar_code: schema.animalRegister.animal_code,
        cost_share: schema.semenBatchBoar.cost_share,
      })
      .from(schema.semenBatchBoar)
      .innerJoin(
        schema.animalRegister,
        eq(
          schema.animalRegister.animal_id,
          schema.semenBatchBoar.boar_animal_id,
        ),
      )
      .where(inArray(schema.semenBatchBoar.semen_batch_id, lotIds))
      .orderBy(schema.semenBatchBoar.sort_order);
  }

  /** What each boar gave, rejected ejaculates included (lots recorded before Phase 2 have none). */
  private async semenLotResults(lotIds: string[]) {
    if (!lotIds.length) return [];
    return this.db
      .select({
        semen_batch_id: schema.semenBoarResult.semen_batch_id,
        boar_id: schema.semenBoarResult.boar_animal_id,
        boar_code: schema.animalRegister.animal_code,
        collector_id: schema.semenBoarResult.collector_id,
        collector_code: collectorCodeSql,
        collector_name: schema.userMaster.full_name,
        volume_ml: schema.semenBoarResult.volume_ml,
        doses: schema.semenBoarResult.doses,
        morphology_pct: schema.semenBoarResult.morphology_pct,
        motility_pct: schema.semenBoarResult.motility_pct,
        concentration_m_per_ml: schema.semenBoarResult.concentration_m_per_ml,
        accepted: schema.semenBoarResult.accepted,
        reject_reason: schema.semenBoarResult.reject_reason,
      })
      .from(schema.semenBoarResult)
      .innerJoin(
        schema.animalRegister,
        eq(
          schema.animalRegister.animal_id,
          schema.semenBoarResult.boar_animal_id,
        ),
      )
      .leftJoin(
        schema.userMaster,
        eq(schema.userMaster.user_id, schema.semenBoarResult.collector_id),
      )
      .where(inArray(schema.semenBoarResult.semen_batch_id, lotIds))
      .orderBy(schema.semenBoarResult.sort_order);
  }

  /**
   * Everything about one collected lot for its details page: the lot as listed, the names behind its ids (line, boar
   * batch, item, store, destination, plan), the cost it was worked out from, what each boar gave, its QR, and the AI
   * services that drew doses from it.
   */
  async getSemenLot(id: string, tenantId: string) {
    const [row] = await this.db
      .select({
        lot: schema.semenBatch,
        boar_code: schema.animalRegister.animal_code,
        boar_tag: schema.animalRegister.rfid_tag,
        boar_batch_no: schema.batchHeader.batch_no,
      })
      .from(schema.semenBatch)
      .innerJoin(
        schema.animalRegister,
        eq(schema.semenBatch.boar_animal_id, schema.animalRegister.animal_id),
      )
      .leftJoin(
        schema.batchHeader,
        eq(schema.batchHeader.batch_id, schema.semenBatch.boar_batch_id),
      )
      .where(
        and(
          eq(schema.semenBatch.semen_batch_id, id),
          eq(schema.semenBatch.tenant_id, tenantId),
          ...animalScopeConditions(farmScope(this.cls)),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Semen lot not found.');
    const { lot } = row;

    const place = async (locationId: string | null) => {
      if (!locationId) return null;
      const [l] = await this.db
        .select({
          code: schema.locationMaster.location_code,
          name: schema.locationMaster.location_name,
        })
        .from(schema.locationMaster)
        .where(eq(schema.locationMaster.location_id, locationId))
        .limit(1);
      return l ?? null;
    };
    const itemOf = async (itemId: string | null) => {
      if (!itemId) return null;
      const [i] = await this.db
        .select({
          code: schema.itemMaster.item_code,
          name: schema.itemMaster.item_name,
        })
        .from(schema.itemMaster)
        .where(eq(schema.itemMaster.item_id, itemId))
        .limit(1);
      return i ?? null;
    };

    const [breed] = lot.breed_id
      ? await this.db
          .select({
            code: schema.breedMaster.breed_code,
            name: schema.breedMaster.breed_name,
          })
          .from(schema.breedMaster)
          .where(eq(schema.breedMaster.breed_id, lot.breed_id))
          .limit(1)
      : [];
    const [plan] = lot.plan_id
      ? await this.db
          .select({
            plan_no: schema.semenCollectionPlan.plan_no,
            weekday: schema.semenCollectionPlan.weekday,
            reference: schema.semenCollectionPlan.reference,
            requested_by: schema.semenCollectionPlan.requested_by,
          })
          .from(schema.semenCollectionPlan)
          .where(eq(schema.semenCollectionPlan.plan_id, lot.plan_id))
          .limit(1)
      : [];
    const [qr] = lot.qr_id
      ? await this.db
          .select({
            pack_no: schema.qrCodeMaster.pack_no,
            qr_data: schema.qrCodeMaster.qr_data,
            is_voided: schema.qrCodeMaster.is_voided,
            generated_at: schema.qrCodeMaster.generated_at,
          })
          .from(schema.qrCodeMaster)
          .where(eq(schema.qrCodeMaster.qr_id, lot.qr_id))
          .limit(1)
      : [];

    const [boars, results] = await Promise.all([
      this.semenLotBoars([id]),
      this.semenLotResults([id]),
    ]);
    // AI services that drew doses from this lot (the lot is named on the mating).
    const services = await this.db
      .select({
        breeding_id: schema.breedingRecord.breeding_id,
        mating_date: schema.breedingRecord.mating_date,
        sow_code: schema.animalRegister.animal_code,
        doses: schema.breedingRecord.semen_dose_qty,
        conception_result: schema.breedingRecord.conception_result,
      })
      .from(schema.breedingRecord)
      .innerJoin(
        schema.animalRegister,
        eq(
          schema.animalRegister.animal_id,
          schema.breedingRecord.sow_animal_id,
        ),
      )
      .where(
        and(
          eq(schema.breedingRecord.tenant_id, tenantId),
          eq(schema.breedingRecord.semen_lot_id, id),
        ),
      )
      .orderBy(desc(schema.breedingRecord.mating_date));

    const collected = Number(lot.doses_collected) || 0;
    const used =
      (Number(lot.doses_used_internal) || 0) + (Number(lot.doses_sold) || 0);
    return {
      ...lot,
      boar_id: lot.boar_animal_id,
      boar_code: row.boar_code,
      boar_tag: row.boar_tag,
      boar_batch_no: row.boar_batch_no,
      breed: breed ?? null,
      item: await itemOf(lot.output_item_id),
      warehouse: await place(lot.warehouse_id),
      destination_farm: await place(lot.destination_farm_id),
      plan: plan ?? null,
      qr: qr ?? null,
      pooled: boars.length > 0,
      boars,
      results,
      services,
      // Destroyed doses (0264, semen_dose_disposal) are no longer there either.
      doses_remaining: Math.max(
        0,
        collected - used - Number(lot.doses_destroyed ?? 0),
      ),
    };
  }
}
