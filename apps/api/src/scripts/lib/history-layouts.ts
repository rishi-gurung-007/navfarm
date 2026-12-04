/**
 * The farm a history run plays: where its houses, stores and admin are, and how its pigs move. seed-triplec-history.ts
 * reads one of these instead of hard-coding Triple C, so the same engine can play another tenant's farm forward.
 * TRIPLEC is the default and holds exactly the values the engine had before 3 Dec 2026.
 */
import { HV_OPENING_BATCHES } from './highveld-seed-data';

export interface HistoryLayout {
  name: string;
  /** The first day played. */
  start: string;
  /** The company admin the history is written as; given the tenant's email domain. */
  adminEmail: (emailDomain: string) => string;
  /** The store feed is bought into. */
  storeCode: string;
  /** Remarks on the feed receipts and transfers the run makes. */
  receiptRemark: string;
  transferRemark: string;
  /**
   * When set, a draw short in a farm STORE (not a silo) is met by buying into `storeCode` and moving a month's feed
   * on to that farm store: a central feed store supplying the farms.
   */
  farmStoresFedFromCentral: boolean;
  /** Farm code -> the shed its weekly service batches are housed in. */
  serviceShed: Record<string, string>;
  /** The farm whose service batches place each sow stage's scheduler in `stageHouse`. */
  stageHouseFarm: string | null;
  stageHouse: Record<string, string>;
  /** The stage a replacement gilt is reared in before her flush. */
  rearingStage: string;
  /** Days of weanings gathered into one weaner cohort a breed. */
  cohortWindow: number;
  /** Days from a cohort's weaning to each move. A move to a house on another farm is a batch transfer. */
  cohortMoves: Array<{ day: number; to: string }>;
  cohortSaleDay: number;
  /** The stages a cohort passes through (picked up again on a top-up). */
  cohortStages: string[];
  /** Days from an opening counted batch's cohort weaning to the history's first day, by its stage. */
  pipelineStart: Record<string, number>;
  /** The same, by the opening batch's remarks, where batches of one stage differ in age. Wins over pipelineStart. */
  pipelineStartByRemarks: Record<string, number>;
  /** The houses a cohort moves through, by stage, taken in turn. */
  houses: Record<string, string[]>;
  /** Take each stage's houses in their own turn (otherwise one turn is shared by every stage, as Triple C did). */
  houseTurnPerStage: boolean;
  /** Daily death risk a head, and the weight a dead pig is recorded at, by stage of a counted batch. */
  dailyDeathRisk: Record<string, number>;
  deadWeightKg: Record<string, number>;
  /**
   * Semen from the farm's own boars: each is collected in turn on these ISO weekdays (1 = Monday) into a lot of the
   * item, and an AI service names the newest lot still in date. Null: services name no lot (Triple C's history, written
   * before the app asked for one).
   */
  semen: { itemCode: string; weekdays: number[]; doses: number } | null;
  /**
   * A service before the history began (the seller's, of a sow bought in pregnant or nursing) is recorded on day one as
   * a natural mating with one of the farm's boars: the app takes a service only from a sow in Insemination, and an AI
   * service only with a lot collected before it. She is moved to Insemination for it and back to her stage.
   */
  sellerServicesNatural: boolean;
  /**
   * After a batch-wise batch changes stage, start that stage's scheduler on the day of the move, through the same
   * scheduler edit a user makes. The app dates every stage's scheduler from the batch's start and re-dates only
   * animal-wise batches (alignToStageEntry), while the lifecycle's weeks count from the day a stage is entered. Without
   * this, a litter lot's weaner lines and a Riverside batch's finisher lines fall before the move, and the stage is
   * played with no feed and no weights. False keeps Triple C's history as it was.
   */
  alignBatchWiseStageSchedulers: boolean;
  /**
   * A batch-wise cohort's live weight through a stage: from `fromKg` on the day it enters to `toKg` after `days`,
   * evenly. Its weighings take this (within 3%) instead of the stage's one weight target. Absent: the target, as before.
   */
  growthCurve?: Record<string, { fromKg: number; toKg: number; days: number }>;
}

export const TRIPLEC_LAYOUT: HistoryLayout = {
  name: 'Triple C',
  start: '2025-01-01',
  adminEmail: (domain) => `company.admin@${domain}`,
  // MULTIPLIER's store: with Porta's store (PST1) in the tenant, "the first store" could be Porta's.
  storeCode: 'MST1',
  receiptRemark: 'Triple C showcase — feed bought in',
  transferRemark: 'Triple C showcase — silo filled',
  farmStoresFedFromCentral: false,
  serviceShed: { MUL100: 'MU1', POR100: 'PSL' },
  stageHouseFarm: 'MUL100',
  stageHouse: {
    REARING: 'MUGR1',
    FLUSH: 'MUGR2',
    GESTATION: 'MUDSW 1-1',
    FARROWING: 'MUFHE1',
    LACTATION: 'MUFHE2',
  },
  rearingStage: 'REARING',
  cohortWindow: 28,
  cohortMoves: [
    { day: 42, to: 'DOUBLE_STOCK' },
    { day: 70, to: 'GROWER' },
  ],
  cohortSaleDay: 126,
  cohortStages: ['WEANER', 'DOUBLE_STOCK', 'GROWER'],
  pipelineStart: { WEANER: 0, DOUBLE_STOCK: -42, GROWER: -70 },
  pipelineStartByRemarks: {},
  houses: {
    WEANER: ['MUWN1', 'MUWN2', 'MUWN3', 'MUWN4', 'MUWN5', 'MUWN6'],
    DOUBLE_STOCK: ['MUDST1P1', 'MUDST2P1', 'MUDST3P1', 'MUDST4P1'],
    GROWER: ['MUGR4', 'MUGR5', 'MUGR6', 'MUGR7', 'MUGR8', 'MUGR9', 'MUGR10'],
  },
  houseTurnPerStage: false,
  dailyDeathRisk: {
    LACTATION: 0.003,
    WEANER: 0.0004,
    DOUBLE_STOCK: 0.0004,
    GROWER: 0.0002,
  },
  deadWeightKg: { LACTATION: 2, WEANER: 14, DOUBLE_STOCK: 38, GROWER: 75 },
  semen: null,
  sellerServicesNatural: false,
  alignBatchWiseStageSchedulers: false,
};

/** Days a Highveld litter nurses before weaning (the engine's NURSING). */
const HV_NURSING = 26;

/**
 * Highveld Pork Producers (tenant `example`): Hillside breeds and weans, Riverside grows and finishes, Green Valley is
 * the central feed store. A cohort is gathered every fortnight (about 130 pigs from 120 sows), is weaned at Hillside
 * for 7 weeks, then moves to Riverside to grow for 7 weeks and finish for 7, and is sold at 21 weeks from weaning.
 */
export const HIGHVELD_LAYOUT: HistoryLayout = {
  name: 'Highveld',
  start: '2026-06-01',
  adminEmail: (domain) => `chipo.ndlovu@${domain}`,
  storeCode: 'LOC-001/STORE-001',
  receiptRemark: 'Monthly feed delivery, Midlands Stockfeeds',
  transferRemark: 'Feed sent on from Green Valley store',
  farmStoresFedFromCentral: true,
  serviceShed: { 'LOC-002': 'HS-SVC' },
  stageHouseFarm: 'LOC-002',
  stageHouse: {
    GILT_REARING: 'HS-GDU',
    FLUSH: 'HS-SVC',
    GESTATION: 'HS-GST1',
    FARROWING: 'HS-FAR1',
    LACTATION: 'HS-FAR2',
  },
  rearingStage: 'GILT_REARING',
  cohortWindow: 14,
  cohortMoves: [
    { day: 49, to: 'GROWER' },
    { day: 98, to: 'FINISHER' },
  ],
  cohortSaleDay: 147,
  cohortStages: ['WEANER', 'GROWER', 'FINISHER'],
  pipelineStart: { WEANER: 0, GROWER: -49, FINISHER: -98 },
  pipelineStartByRemarks: Object.fromEntries(
    HV_OPENING_BATCHES.filter((b) => !b.animalWise).map((b) => [
      b.key,
      -(b.ageDays - HV_NURSING),
    ]),
  ),
  houses: {
    WEANER: ['HS-WEA1', 'HS-WEA2', 'HS-WEA3', 'HS-WEA4'],
    GROWER: ['RS-GRO1', 'RS-GRO2', 'RS-GRO3'],
    FINISHER: ['RS-FIN1', 'RS-FIN2', 'RS-FIN3'],
  },
  houseTurnPerStage: true,
  dailyDeathRisk: {
    LACTATION: 0.003,
    WEANER: 0.0004,
    GROWER: 0.0002,
    FINISHER: 0.0002,
  },
  deadWeightKg: { LACTATION: 2, WEANER: 14, GROWER: 45, FINISHER: 90 },
  semen: { itemCode: 'HV-AI-TEMPO', weekdays: [1, 4], doses: 30 },
  sellerServicesNatural: true,
  alignBatchWiseStageSchedulers: true,
  // Weaned at 7 kg; about 28 kg at 70 days (the weaner target), 32 kg at 11 weeks; 70 kg off grower; sold at 110 kg.
  growthCurve: {
    WEANER: { fromKg: 7, toKg: 32, days: 49 },
    GROWER: { fromKg: 32, toKg: 70, days: 49 },
    FINISHER: { fromKg: 70, toKg: 112, days: 49 },
  },
};

export const HISTORY_LAYOUTS: Record<string, HistoryLayout> = {
  triplec: TRIPLEC_LAYOUT,
  highveld: HIGHVELD_LAYOUT,
};
