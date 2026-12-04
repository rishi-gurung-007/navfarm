/**
 * Highveld Pork Producers: the demo company on tenant `example` (database nf_example). Made up for the showcase,
 * with generic DEMO production figures. None of this comes from Triple C's submitted sheets.
 *
 * Layout (Rishi, 3 Dec 2026): Green Valley is the central feed store and the logistics hub; Hillside is the
 * breeding unit (gilts, service, gestation, farrowing, weaners); Riverside grows and finishes pigs to sale.
 * Feed is bagged and drawn from each farm's store, the same feed the trucks deliver from Green Valley.
 * About 120 sows.
 */

/** Farms already in the tenant (created through the app on 2 Dec). */
export const HV_FARMS = {
  GREEN_VALLEY: 'LOC-001',
  HILLSIDE: 'LOC-002',
  RIVERSIDE: 'LOC-003',
} as const;

export interface HvShed {
  code: string;
  name: string;
  farm: keyof typeof HV_FARMS;
  /** Head the house holds, animals of every age together (a farrowing house holds sows and their litters). */
  capacity: number;
  /** Days the house stands empty for washing between batches. */
  downtimeDays?: number;
}

export const HV_SHEDS: HvShed[] = [
  {
    code: 'HS-GDU',
    name: 'Gilt Development Unit',
    farm: 'HILLSIDE',
    capacity: 40,
    downtimeDays: 3,
  },
  { code: 'HS-BOAR', name: 'Boar House', farm: 'HILLSIDE', capacity: 10 },
  {
    code: 'HS-SVC',
    name: 'Service House',
    farm: 'HILLSIDE',
    capacity: 40,
    downtimeDays: 2,
  },
  {
    code: 'HS-GST1',
    name: 'Gestation House 1',
    farm: 'HILLSIDE',
    capacity: 60,
  },
  {
    code: 'HS-GST2',
    name: 'Gestation House 2',
    farm: 'HILLSIDE',
    capacity: 60,
  },
  {
    code: 'HS-FAR1',
    name: 'Farrowing House 1',
    farm: 'HILLSIDE',
    capacity: 120,
    downtimeDays: 4,
  },
  {
    code: 'HS-FAR2',
    name: 'Farrowing House 2',
    farm: 'HILLSIDE',
    capacity: 120,
    downtimeDays: 4,
  },
  {
    code: 'HS-FAR3',
    name: 'Farrowing House 3',
    farm: 'HILLSIDE',
    capacity: 120,
    downtimeDays: 4,
  },
  {
    code: 'HS-FAR4',
    name: 'Farrowing House 4',
    farm: 'HILLSIDE',
    capacity: 120,
    downtimeDays: 4,
  },
  {
    code: 'HS-WEA1',
    name: 'Weaner House 1',
    farm: 'HILLSIDE',
    capacity: 150,
    downtimeDays: 3,
  },
  {
    code: 'HS-WEA2',
    name: 'Weaner House 2',
    farm: 'HILLSIDE',
    capacity: 150,
    downtimeDays: 3,
  },
  {
    code: 'HS-WEA3',
    name: 'Weaner House 3',
    farm: 'HILLSIDE',
    capacity: 150,
    downtimeDays: 3,
  },
  {
    code: 'HS-WEA4',
    name: 'Weaner House 4',
    farm: 'HILLSIDE',
    capacity: 150,
    downtimeDays: 3,
  },
  {
    code: 'RS-GRO1',
    name: 'Grower House 1',
    farm: 'RIVERSIDE',
    capacity: 250,
    downtimeDays: 3,
  },
  {
    code: 'RS-GRO2',
    name: 'Grower House 2',
    farm: 'RIVERSIDE',
    capacity: 250,
    downtimeDays: 3,
  },
  {
    code: 'RS-GRO3',
    name: 'Grower House 3',
    farm: 'RIVERSIDE',
    capacity: 250,
    downtimeDays: 3,
  },
  {
    code: 'RS-FIN1',
    name: 'Finisher House 1',
    farm: 'RIVERSIDE',
    capacity: 250,
    downtimeDays: 3,
  },
  {
    code: 'RS-FIN2',
    name: 'Finisher House 2',
    farm: 'RIVERSIDE',
    capacity: 250,
    downtimeDays: 3,
  },
  {
    code: 'RS-FIN3',
    name: 'Finisher House 3',
    farm: 'RIVERSIDE',
    capacity: 250,
    downtimeDays: 3,
  },
];

/** The piggery stages the platform set lacks. Each follows the one before it. */
export const HV_EXTRA_STAGES = [
  {
    stage_code: 'WEANER',
    stage_name: 'Weaner',
    next_stage_code: 'GROWER',
    stage_category: 'PRODUCTIVE',
    stage_sequence: 9,
    typical_duration_days: 49,
    stage_description:
      'Weaned pigs, 4 to 11 weeks of age, in the Hillside weaner houses.',
  },
  {
    stage_code: 'GROWER',
    stage_name: 'Grower',
    next_stage_code: 'FINISHER',
    stage_category: 'PRODUCTIVE',
    stage_sequence: 10,
    typical_duration_days: 49,
    stage_description: 'Growers, 11 to 18 weeks of age, at Riverside.',
  },
  {
    stage_code: 'FINISHER',
    stage_name: 'Finisher',
    stage_category: 'OUTPUT',
    stage_sequence: 11,
    typical_duration_days: 49,
    stage_description:
      'Finishers, 18 to 25 weeks of age, at Riverside, sold at about 110 kg.',
  },
];

/**
 * Sows are TN70; the terminal boars are Tempo. The tenant has both only as signup templates, which a company
 * workspace cannot use, so the company gets its own, with DEMO herd figures.
 */
export const HV_SOW_BREED = 'TN70';
export const HV_BOAR_BREED = 'Tempo';
export const HV_SPECIES = { species_code: 'PIG', species_name: 'Pig' };
export const HV_BREEDS = [
  {
    breed_code: HV_SOW_BREED,
    breed_name: 'TN70',
    breed_type: 'BREEDER',
    gestation_days: 115,
    lactation_days: 26,
    productive_life_cycles: 6,
    productive_life_months: 36,
    avg_litter_size: 14.5,
    avg_litter_size_born: 13.5,
    avg_litter_size_weaned: 12.2,
    avg_weaning_weight_kg: 7.0,
    avg_mortality_pct: 10,
    farrowing_rate_pct: 87,
    description: 'Sow line of the Hillside breeding herd (DEMO figures).',
  },
  {
    breed_code: HV_BOAR_BREED,
    breed_name: 'Tempo',
    breed_type: 'BREEDER',
    boar_doses_per_week: 6,
    boar_productive_life_months: 24,
    description: 'Terminal sire line; AI doses are bought in (DEMO figures).',
  },
];

export interface HvItem {
  code: string;
  name: string;
  type: 'FEED' | 'MEDICINE' | 'VACCINE' | 'LIVING_ASSET' | 'CONSUMABLE';
  category: string;
  uom: string;
  valuation: 'STANDARD' | 'AVG' | 'FIFO' | 'BIO_ASSET';
  standardCost?: number;
  feedForm?: 'BAGGED' | 'BULK';
  withdrawalDays?: number;
  shelfLifeDays?: number;
  reorderLevel?: number;
  bio?: boolean;
  /** Semen item: what a boar collection is posted to stock as (Switch on Semen item on the item card). */
  semen?: boolean;
}

/** The three bagged feeds the trucks already carry; the lifecycle uses them by these names. */
export const HV_FEED = {
  GROWER: 'Grower Meal 50kg Bag',
  FINISHER: 'Finisher Meal 50kg Bag',
  SOW_WEANER: 'Sow and Weaner Pellets 50kg Bag',
  CREEP: 'Creep Feed 25kg Bag',
  LACTATION: 'Lactation Meal 50kg Bag',
  GILT: 'Gilt Developer Meal 50kg Bag',
} as const;

/** Categories the items need beyond the five copied in on 2 Dec; a category declares its item type. */
export const HV_ITEM_CATEGORIES = [
  { name: 'Vaccines', itemType: 'VACCINE' },
  { name: 'Breeding Supplies', itemType: 'CONSUMABLE' },
];

export const HV_ITEMS: HvItem[] = [
  {
    code: 'HV-FEED-CREEP',
    name: HV_FEED.CREEP,
    type: 'FEED',
    category: 'Feed',
    uom: 'KG',
    valuation: 'FIFO',
    standardCost: 0.95,
    feedForm: 'BAGGED',
    shelfLifeDays: 90,
    reorderLevel: 500,
  },
  {
    code: 'HV-FEED-LACT',
    name: HV_FEED.LACTATION,
    type: 'FEED',
    category: 'Feed',
    uom: 'KG',
    valuation: 'FIFO',
    standardCost: 0.46,
    feedForm: 'BAGGED',
    shelfLifeDays: 90,
    reorderLevel: 2000,
  },
  {
    code: 'HV-FEED-GILT',
    name: HV_FEED.GILT,
    type: 'FEED',
    category: 'Feed',
    uom: 'KG',
    valuation: 'FIFO',
    standardCost: 0.44,
    feedForm: 'BAGGED',
    shelfLifeDays: 90,
    reorderLevel: 1000,
  },
  {
    code: 'HV-MED-IRON',
    name: 'Iron Dextran 200mg/ml 100ml',
    type: 'MEDICINE',
    category: 'Medicine',
    uom: 'ML',
    valuation: 'FIFO',
    standardCost: 0.12,
    withdrawalDays: 0,
    shelfLifeDays: 730,
    reorderLevel: 500,
  },
  {
    code: 'HV-MED-AMOX',
    name: 'Amoxicillin LA 150mg/ml 100ml',
    type: 'MEDICINE',
    category: 'Medicine',
    uom: 'ML',
    valuation: 'FIFO',
    standardCost: 0.18,
    withdrawalDays: 28,
    shelfLifeDays: 730,
    reorderLevel: 300,
  },
  {
    code: 'HV-MED-IVER',
    name: 'Ivermectin 1% Injectable 50ml',
    type: 'MEDICINE',
    category: 'Medicine',
    uom: 'ML',
    valuation: 'FIFO',
    standardCost: 0.35,
    withdrawalDays: 28,
    shelfLifeDays: 730,
    reorderLevel: 200,
  },
  {
    code: 'HV-MED-OXY',
    name: 'Oxytocin 10 IU/ml 50ml',
    type: 'MEDICINE',
    category: 'Medicine',
    uom: 'ML',
    valuation: 'FIFO',
    standardCost: 0.22,
    withdrawalDays: 0,
    shelfLifeDays: 540,
    reorderLevel: 100,
  },
  {
    code: 'HV-VAC-MYCO',
    name: 'Mycoplasma Vaccine 100ml',
    type: 'VACCINE',
    category: 'Vaccines',
    uom: 'ML',
    valuation: 'FIFO',
    standardCost: 0.45,
    withdrawalDays: 21,
    shelfLifeDays: 365,
    reorderLevel: 400,
  },
  {
    code: 'HV-VAC-PARVO',
    name: 'Parvovirus and Erysipelas Vaccine 100ml',
    type: 'VACCINE',
    category: 'Vaccines',
    uom: 'ML',
    valuation: 'FIFO',
    standardCost: 0.6,
    withdrawalDays: 21,
    shelfLifeDays: 365,
    reorderLevel: 200,
  },
  {
    code: 'HV-AI-TEMPO',
    name: 'Tempo Boar Semen AI Dose',
    type: 'CONSUMABLE',
    category: 'Breeding Supplies',
    uom: 'DOSE',
    valuation: 'FIFO',
    standardCost: 6.5,
    shelfLifeDays: 5,
    semen: true,
    reorderLevel: 20,
  },
  // The living assets an animal or a batch is registered against. Generic codes, as every piggery tenant uses.
  {
    code: 'BIO-SWINE-SOW',
    name: 'Mature Parity Breeding Sow',
    type: 'LIVING_ASSET',
    category: 'Breeding Stock',
    uom: 'HEAD',
    valuation: 'BIO_ASSET',
    bio: true,
  },
  {
    code: 'BIO-SWINE-GILT',
    name: 'Replacement Breeding Gilt',
    type: 'LIVING_ASSET',
    category: 'Breeding Stock',
    uom: 'HEAD',
    valuation: 'BIO_ASSET',
    bio: true,
  },
  {
    code: 'BIO-SWINE-BOAR',
    name: 'Mature Herd Sire Boar',
    type: 'LIVING_ASSET',
    category: 'Breeding Stock',
    uom: 'HEAD',
    valuation: 'BIO_ASSET',
    bio: true,
  },
  {
    code: 'BIO-SWINE-PIGLET',
    name: 'Suckling Live Piglet (0-4 Wks)',
    type: 'LIVING_ASSET',
    category: 'Grower Finisher',
    uom: 'HEAD',
    valuation: 'BIO_ASSET',
    bio: true,
  },
  {
    code: 'BIO-SWINE-GROWER',
    name: 'Grower / Finisher Pig',
    type: 'LIVING_ASSET',
    category: 'Grower Finisher',
    uom: 'HEAD',
    valuation: 'BIO_ASSET',
    bio: true,
  },
];

export interface HvLifecycleRow {
  stage: string;
  farm: keyof typeof HV_FARMS;
  /** Weeks into the stage (the app reads a row's period that way, not as age). */
  from: number;
  to: number;
  feed?: string;
  feedKg?: number;
  bodyWeightKg?: number;
  adgKg?: number;
  fcr?: number;
  mortalityPct?: number;
}

/** DEMO production standards for TN70, written from generic commercial figures. */
export const HV_LIFECYCLE: HvLifecycleRow[] = [
  {
    stage: 'GILT_REARING',
    farm: 'HILLSIDE',
    from: 0,
    to: 4,
    feed: HV_FEED.GILT,
    feedKg: 2.3,
    bodyWeightKg: 115,
    adgKg: 0.75,
    mortalityPct: 0.5,
  },
  {
    stage: 'GILT_REARING',
    farm: 'HILLSIDE',
    from: 5,
    to: 10,
    feed: HV_FEED.GILT,
    feedKg: 2.6,
    bodyWeightKg: 140,
    adgKg: 0.7,
    mortalityPct: 0.5,
  },
  {
    stage: 'FLUSH',
    farm: 'HILLSIDE',
    from: 0,
    to: 2,
    feed: HV_FEED.GILT,
    feedKg: 3.2,
  },
  {
    stage: 'INSEMINATION',
    farm: 'HILLSIDE',
    from: 0,
    to: 1,
    feed: HV_FEED.SOW_WEANER,
    feedKg: 2.8,
  },
  {
    stage: 'GESTATION',
    farm: 'HILLSIDE',
    from: 0,
    to: 4,
    feed: HV_FEED.SOW_WEANER,
    feedKg: 2.4,
    mortalityPct: 0.3,
  },
  {
    stage: 'GESTATION',
    farm: 'HILLSIDE',
    from: 5,
    to: 12,
    feed: HV_FEED.SOW_WEANER,
    feedKg: 2.6,
    mortalityPct: 0.3,
  },
  {
    stage: 'GESTATION',
    farm: 'HILLSIDE',
    from: 13,
    to: 16,
    feed: HV_FEED.SOW_WEANER,
    feedKg: 3.0,
    mortalityPct: 0.3,
  },
  // The sow's lactation feed; her litter stands in LACTATION and eats creep there.
  {
    stage: 'FARROWING',
    farm: 'HILLSIDE',
    from: 0,
    to: 4,
    feed: HV_FEED.LACTATION,
    feedKg: 5.8,
    mortalityPct: 0.5,
  },
  {
    stage: 'LACTATION',
    farm: 'HILLSIDE',
    from: 0,
    to: 4,
    feed: HV_FEED.CREEP,
    feedKg: 0.15,
    bodyWeightKg: 7.0,
    adgKg: 0.23,
    mortalityPct: 10,
  },
  {
    stage: 'PRODUCTIVE_SOW',
    farm: 'HILLSIDE',
    from: 0,
    to: 1,
    feed: HV_FEED.SOW_WEANER,
    feedKg: 3.0,
  },
  {
    stage: 'WEANER',
    farm: 'HILLSIDE',
    from: 0,
    to: 2,
    feed: HV_FEED.CREEP,
    feedKg: 0.45,
    bodyWeightKg: 11,
    adgKg: 0.3,
    fcr: 1.3,
    mortalityPct: 1.0,
  },
  {
    stage: 'WEANER',
    farm: 'HILLSIDE',
    from: 3,
    to: 7,
    feed: HV_FEED.SOW_WEANER,
    feedKg: 1.0,
    bodyWeightKg: 28,
    adgKg: 0.55,
    fcr: 1.6,
    mortalityPct: 0.5,
  },
  {
    stage: 'GROWER',
    farm: 'RIVERSIDE',
    from: 0,
    to: 7,
    feed: HV_FEED.GROWER,
    feedKg: 1.9,
    bodyWeightKg: 62,
    adgKg: 0.8,
    fcr: 2.3,
    mortalityPct: 1.0,
  },
  {
    stage: 'FINISHER',
    farm: 'RIVERSIDE',
    from: 0,
    to: 7,
    feed: HV_FEED.FINISHER,
    feedKg: 2.5,
    bodyWeightKg: 110,
    adgKg: 0.95,
    fcr: 2.8,
    mortalityPct: 0.8,
  },
];

/** KPI metrics the targets name that signup's set lacks (the codes the Farrowing Report reads). */
export const HV_KPI_METRICS = [
  {
    metric_code: 'SERVICE_TARGET',
    metric_name: 'Service Target',
    default_uom: 'HEAD',
  },
  {
    metric_code: 'GILT_SERVICE_TARGET',
    metric_name: 'Gilt Service Target',
    default_uom: 'HEAD',
  },
  {
    metric_code: 'SECOND_PARITY_SERVICE_TARGET',
    metric_name: '2nd Parity Service Target',
    default_uom: 'HEAD',
  },
  {
    metric_code: 'FARROWING_RATE',
    metric_name: 'Farrowing Rate',
    default_uom: 'PCT',
  },
  { metric_code: 'TOTAL_BORN', metric_name: 'Total Born', default_uom: 'HEAD' },
  { metric_code: 'BORN_ALIVE', metric_name: 'Born Alive', default_uom: 'HEAD' },
  { metric_code: 'BORN_DEAD', metric_name: 'Born Dead', default_uom: 'HEAD' },
  { metric_code: 'MUMMIFIED', metric_name: 'Mummified', default_uom: 'HEAD' },
  {
    metric_code: 'PRE_WEAN_MORTALITY',
    metric_name: 'Pre-wean Mortality',
    default_uom: 'PCT',
  },
  {
    metric_code: 'TOTAL_LITTER_MASS',
    metric_name: 'Total Litter Mass',
    default_uom: 'KG',
  },
  {
    metric_code: 'WEAN_PER_SOW',
    metric_name: 'Weaned per Sow',
    default_uom: 'HEAD',
  },
  {
    metric_code: 'MORTALITY_PCT',
    metric_name: 'Mortality %',
    default_uom: 'PCT',
  },
  {
    metric_code: 'FARROWING_TARGET',
    metric_name: 'Farrowing Target',
    default_uom: 'HEAD',
  },
  {
    metric_code: 'ACTIVE_WEEK_MORTALITY',
    metric_name: 'Active Week Mortality',
    default_uom: 'HEAD',
  },
];

export type HvKpi = {
  metric: string;
  uom: string;
  average_value?: number;
  lower_limit?: number;
  upper_limit?: number;
};

/**
 * DEMO targets for a 120-sow unit: about 2.35 litters a sow a year, so about 5.4 farrowings and 6 services a week.
 */
export const HV_KPIS: Array<{
  stage: string;
  from: number;
  to: number;
  kpis: HvKpi[];
}> = [
  {
    stage: 'FARROWING',
    from: 0,
    to: 4,
    kpis: [
      { metric: 'SERVICE_TARGET', uom: 'HEAD', average_value: 6 },
      { metric: 'GILT_SERVICE_TARGET', uom: 'HEAD', average_value: 1 },
      { metric: 'SECOND_PARITY_SERVICE_TARGET', uom: 'HEAD', average_value: 1 },
      {
        metric: 'FARROWING_RATE',
        uom: 'PCT',
        average_value: 87,
        lower_limit: 82,
      },
      {
        metric: 'TOTAL_BORN',
        uom: 'HEAD',
        average_value: 14.5,
        lower_limit: 13,
      },
      {
        metric: 'BORN_ALIVE',
        uom: 'HEAD',
        average_value: 13.5,
        lower_limit: 12,
      },
      {
        metric: 'BORN_DEAD',
        uom: 'HEAD',
        average_value: 0.8,
        upper_limit: 1.2,
      },
      {
        metric: 'MUMMIFIED',
        uom: 'HEAD',
        average_value: 0.2,
        upper_limit: 0.5,
      },
      {
        metric: 'PRE_WEAN_MORTALITY',
        uom: 'PCT',
        average_value: 10,
        upper_limit: 12,
      },
      {
        metric: 'WEANING_WEIGHT',
        uom: 'KG',
        average_value: 7.0,
        lower_limit: 6.5,
      },
      { metric: 'TOTAL_LITTER_MASS', uom: 'KG', average_value: 85 },
      {
        metric: 'WEAN_PER_SOW',
        uom: 'HEAD',
        average_value: 12.2,
        lower_limit: 11,
      },
      { metric: 'FARROWING_TARGET', uom: 'HEAD', average_value: 5.2 },
      { metric: 'ACTIVE_WEEK_MORTALITY', uom: 'HEAD', average_value: 0.34 },
    ],
  },
  {
    stage: 'WEANER',
    from: 3,
    to: 7,
    kpis: [
      { metric: 'BODY_WEIGHT', uom: 'KG', average_value: 28, lower_limit: 25 },
      { metric: 'ADG', uom: 'KG', average_value: 0.55, lower_limit: 0.48 },
      { metric: 'FCR', uom: 'RATIO', average_value: 1.6, upper_limit: 1.8 },
      {
        metric: 'MORTALITY_PCT',
        uom: 'PCT',
        average_value: 1.5,
        upper_limit: 2.5,
      },
    ],
  },
  {
    stage: 'GROWER',
    from: 0,
    to: 7,
    kpis: [
      { metric: 'BODY_WEIGHT', uom: 'KG', average_value: 62, lower_limit: 58 },
      { metric: 'ADG', uom: 'KG', average_value: 0.8, lower_limit: 0.72 },
      { metric: 'FCR', uom: 'RATIO', average_value: 2.3, upper_limit: 2.5 },
      {
        metric: 'MORTALITY_PCT',
        uom: 'PCT',
        average_value: 1,
        upper_limit: 1.8,
      },
    ],
  },
  {
    stage: 'FINISHER',
    from: 0,
    to: 7,
    kpis: [
      {
        metric: 'BODY_WEIGHT',
        uom: 'KG',
        average_value: 110,
        lower_limit: 104,
      },
      { metric: 'ADG', uom: 'KG', average_value: 0.95, lower_limit: 0.85 },
      { metric: 'FCR', uom: 'RATIO', average_value: 2.8, upper_limit: 3.0 },
      {
        metric: 'MORTALITY_PCT',
        uom: 'PCT',
        average_value: 0.8,
        upper_limit: 1.5,
      },
    ],
  },
];

export const HV_RESOURCES = [
  {
    resource_code: 'HV-STOCKMEN-HS',
    resource_name: 'Stockmen, Hillside',
    resource_type: 'MANPOWER',
    capacity: 6,
    department: 'Breeding Unit',
  },
  {
    resource_code: 'HV-STOCKMEN-RS',
    resource_name: 'Stockmen, Riverside',
    resource_type: 'MANPOWER',
    capacity: 4,
    department: 'Grow-Finish Unit',
  },
  {
    resource_code: 'HV-AI-TECH',
    resource_name: 'AI Technician',
    resource_type: 'MANPOWER',
    capacity: 1,
    department: 'Breeding Unit',
  },
  {
    resource_code: 'HV-WASHER',
    resource_name: 'Pressure Washer',
    resource_type: 'EQUIPMENT',
    capacity: 2,
    department: 'Breeding Unit',
  },
  {
    resource_code: 'HV-HEATLAMPS',
    resource_name: 'Creep Heat Lamps',
    resource_type: 'EQUIPMENT',
    capacity: 32,
    department: 'Breeding Unit',
  },
  {
    resource_code: 'HV-SCALE',
    resource_name: 'Pig Weighing Scale',
    resource_type: 'EQUIPMENT',
    capacity: 2,
    department: 'Grow-Finish Unit',
  },
  {
    resource_code: 'HV-GENSET',
    resource_name: 'Standby Generator',
    resource_type: 'EQUIPMENT',
    capacity: 2,
    department: 'Farm Operations',
  },
];

/** Reporting periods: one a month, April 2026 to March 2027 (the fiscal year), each ending on its last Saturday. */
export const HV_REPORTING_MONTHS = { first: '2026-04', months: 12 };

/** Stage 2: the herd on the day the history begins. */
export const HV_HERD_START = '2026-06-01';
/**
 * Bought-in stock arrives in quarantine: every animal is registered into this one batch, then moved by batch transfer
 * into its stage batch, which is how a batch takes on its animals' value (a mature herd's feed is refused without it).
 */
export const HV_INTAKE = {
  key: 'HV-OPEN-INTAKE',
  stage: 'QUARANTINE',
  shed: 'HS-SVC',
};

export interface HvOpeningBatch {
  /** Kept in batch_header.remarks so a second run finds the batch. */
  key: string;
  stage: string;
  shed: string;
  head: number;
  /** ANIMAL_WISE: each animal registered and bought in. BATCH_WISE: home-bred, counted by head. */
  animalWise: boolean;
  itemCode: string;
  animalType?: 'SOW' | 'GILT' | 'BOAR';
  /** F unless given: the boars are M. */
  gender?: 'F' | 'M';
  tagPrefix?: string;
  /** Purchase price a head (DEMO), for the bought-in breeding stock. */
  rate?: number;
  /** Age in days on the start date: the animals' date of birth, and for a counted batch the cohort's age. */
  ageDays: number;
}

/**
 * About 120 TN70 sows, spread over a 146-day cycle (115 in pig, 26 nursing, 5 to the next service) as a working
 * herd would stand on any one day, with 16 replacement gilts. The young pigs already on the farm are counted
 * batches: three weaner cohorts at Hillside, three grower and three finisher cohorts at Riverside, a fortnight
 * apart in age. Service is by bought-in Tempo AI doses, so no boars are kept.
 */
export const HV_OPENING_BATCHES: HvOpeningBatch[] = [
  // Three Tempo boars kept for semen: Hillside collects them twice a week and serves by AI. Housed with their own
  // batch in the boar pen, at the Insemination stage as Triple C keeps its boars (the app has no boar stage).
  {
    key: 'HV-OPEN-BOARS',
    stage: 'INSEMINATION',
    shed: 'HS-BOAR',
    head: 3,
    animalWise: true,
    itemCode: 'BIO-SWINE-BOAR',
    animalType: 'BOAR',
    gender: 'M',
    tagPrefix: 'HVB1',
    rate: 650,
    ageDays: 540,
  },
  {
    key: 'HV-OPEN-GILT-REARING',
    stage: 'GILT_REARING',
    shed: 'HS-GDU',
    head: 12,
    animalWise: true,
    itemCode: 'BIO-SWINE-GILT',
    animalType: 'GILT',
    tagPrefix: 'HVG1',
    rate: 320,
    ageDays: 150,
  },
  {
    key: 'HV-OPEN-GILT-FLUSH',
    stage: 'FLUSH',
    shed: 'HS-SVC',
    head: 4,
    animalWise: true,
    itemCode: 'BIO-SWINE-GILT',
    animalType: 'GILT',
    tagPrefix: 'HVG2',
    rate: 320,
    ageDays: 190,
  },
  {
    key: 'HV-OPEN-SERVICE',
    stage: 'INSEMINATION',
    shed: 'HS-SVC',
    head: 8,
    animalWise: true,
    itemCode: 'BIO-SWINE-SOW',
    animalType: 'SOW',
    tagPrefix: 'HVS1',
    rate: 380,
    ageDays: 640,
  },
  {
    key: 'HV-OPEN-WEANED',
    stage: 'PRODUCTIVE_SOW',
    shed: 'HS-SVC',
    head: 2,
    animalWise: true,
    itemCode: 'BIO-SWINE-SOW',
    animalType: 'SOW',
    tagPrefix: 'HVS2',
    rate: 380,
    ageDays: 720,
  },
  {
    key: 'HV-OPEN-GESTATION-1',
    stage: 'GESTATION',
    shed: 'HS-GST1',
    head: 42,
    animalWise: true,
    itemCode: 'BIO-SWINE-SOW',
    animalType: 'SOW',
    tagPrefix: 'HVS3',
    rate: 380,
    ageDays: 760,
  },
  {
    key: 'HV-OPEN-GESTATION-2',
    stage: 'GESTATION',
    shed: 'HS-GST2',
    head: 42,
    animalWise: true,
    itemCode: 'BIO-SWINE-SOW',
    animalType: 'SOW',
    tagPrefix: 'HVS4',
    rate: 380,
    ageDays: 900,
  },
  {
    key: 'HV-OPEN-FARROWING',
    stage: 'FARROWING',
    shed: 'HS-FAR1',
    head: 6,
    animalWise: true,
    itemCode: 'BIO-SWINE-SOW',
    animalType: 'SOW',
    tagPrefix: 'HVS5',
    rate: 380,
    ageDays: 820,
  },
  {
    key: 'HV-OPEN-LACTATION',
    stage: 'LACTATION',
    shed: 'HS-FAR2',
    head: 20,
    animalWise: true,
    itemCode: 'BIO-SWINE-SOW',
    animalType: 'SOW',
    tagPrefix: 'HVS6',
    rate: 380,
    ageDays: 860,
  },
  {
    key: 'HV-OPEN-WEANER-1',
    stage: 'WEANER',
    shed: 'HS-WEA1',
    head: 140,
    animalWise: false,
    itemCode: 'BIO-SWINE-GROWER',
    ageDays: 63,
  },
  {
    key: 'HV-OPEN-WEANER-2',
    stage: 'WEANER',
    shed: 'HS-WEA2',
    head: 138,
    animalWise: false,
    itemCode: 'BIO-SWINE-GROWER',
    ageDays: 49,
  },
  {
    key: 'HV-OPEN-WEANER-3',
    stage: 'WEANER',
    shed: 'HS-WEA3',
    head: 142,
    animalWise: false,
    itemCode: 'BIO-SWINE-GROWER',
    ageDays: 35,
  },
  {
    key: 'HV-OPEN-GROWER-1',
    stage: 'GROWER',
    shed: 'RS-GRO1',
    head: 132,
    animalWise: false,
    itemCode: 'BIO-SWINE-GROWER',
    ageDays: 105,
  },
  {
    key: 'HV-OPEN-GROWER-2',
    stage: 'GROWER',
    shed: 'RS-GRO2',
    head: 134,
    animalWise: false,
    itemCode: 'BIO-SWINE-GROWER',
    ageDays: 91,
  },
  {
    key: 'HV-OPEN-GROWER-3',
    stage: 'GROWER',
    shed: 'RS-GRO3',
    head: 136,
    animalWise: false,
    itemCode: 'BIO-SWINE-GROWER',
    ageDays: 77,
  },
  {
    key: 'HV-OPEN-FINISHER-1',
    stage: 'FINISHER',
    shed: 'RS-FIN1',
    head: 126,
    animalWise: false,
    itemCode: 'BIO-SWINE-GROWER',
    ageDays: 147,
  },
  {
    key: 'HV-OPEN-FINISHER-2',
    stage: 'FINISHER',
    shed: 'RS-FIN2',
    head: 128,
    animalWise: false,
    itemCode: 'BIO-SWINE-GROWER',
    ageDays: 133,
  },
  {
    key: 'HV-OPEN-FINISHER-3',
    stage: 'FINISHER',
    shed: 'RS-FIN3',
    head: 130,
    animalWise: false,
    itemCode: 'BIO-SWINE-GROWER',
    ageDays: 119,
  },
];

/*
 * Stage 4: what the planning and health screens read. Names and figures are invented for the showcase.
 */

/**
 * The 2026-27 GM budget, one line per farm, reporting period and metric (the dashboard shows "All farms" only when
 * every farm has a line). Riverside sells; Hillside and Green Valley carry only their overheads. Totals are set for a
 * four-week period and scaled to each period's length. The averaged metrics carry the same company target on every
 * farm, because the dashboard averages them across farms.
 */
export const HV_BUDGET = {
  firstPeriod: '2026-06',
  lastPeriod: '2027-03',
  tolerancePct: 10,
  notes: 'Budget 2026-27',
  sellingFarm: 'LOC-003',
  pigsPer4Weeks: 270,
  liveKg: 118,
  pricePerKg: 2.1,
  cdmKg: 90,
  costOfSalesPct: 65,
  kgSoldPerSowYear: 2600,
  overheadsPer4Weeks: {
    'LOC-001': { staff: 1600, other: 1800 },
    'LOC-002': { staff: 6800, other: 3600 },
    'LOC-003': { staff: 4200, other: 2400 },
  } as Record<string, { staff: number; other: number }>,
};

/**
 * The company's registration number: a made-up value in the Zimbabwe Companies Registry's number/year form, in place
 * of the keyboard filler typed at signup.
 */
export const HV_REGISTRATION_NO = '4127/2011';

/**
 * Overheads are posted by journal, one per farm and reporting period from the herd's first period to the last one
 * that has closed by stage 4: staff to 4610 and other overheads to 4600 under the farm's cost centre (CC-<farm code>),
 * paid from 1100 Cash at Bank, on the period's last day. Amounts are HV_BUDGET.overheadsPer4Weeks scaled to the
 * period's length.
 */
export const HV_OVERHEADS = {
  firstPeriod: '2026-06',
  staffAccount: '4610',
  otherAccount: '4600',
  bankAccount: '1100',
};

/** Who buys Highveld's finished pigs. */
export const HV_CUSTOMERS = [
  {
    customer_code: 'CUS-SABLE',
    customer_name: 'Sable Ridge Abattoir (Pvt) Ltd',
    mobile: '0772 418 305',
    credit_limit: 150000,
    city: 'Kadoma',
  },
  {
    customer_code: 'CUS-MSASA',
    customer_name: 'Msasa Butchery and Deli',
    mobile: '0712 660 914',
    credit_limit: 25000,
    city: 'Harare',
  },
];

/** The diseases a Zimbabwean piggery watches for. */
export const HV_DISEASES = [
  {
    disease_code: 'PRRS',
    disease_name: 'Porcine Reproductive and Respiratory Syndrome',
    scientific_name: 'Betaarterivirus suid',
    symptoms: 'Abortions, weak piglets, respiratory distress',
    treatment_guideline:
      'Isolate affected pigs and call the vet; no on-farm cure',
  },
  {
    disease_code: 'ASF',
    disease_name: 'African Swine Fever',
    scientific_name: 'Asfarviridae',
    symptoms: 'High fever, red skin, sudden deaths',
    treatment_guideline:
      'Notifiable: stop all movements and report to the state vet at once',
  },
  {
    disease_code: 'MYCO',
    disease_name: 'Enzootic Pneumonia',
    scientific_name: 'Mycoplasma hyopneumoniae',
    symptoms: 'Dry cough, slow growth',
    treatment_guideline:
      'Vaccinate piglets; tiamulin or tetracycline on vet advice',
  },
  {
    disease_code: 'ERY',
    disease_name: 'Erysipelas',
    scientific_name: 'Erysipelothrix rhusiopathiae',
    symptoms: 'Diamond skin lesions, fever, lameness',
    treatment_guideline: 'Penicillin or amoxicillin; vaccinate breeding stock',
  },
  {
    disease_code: 'MMA',
    disease_name: 'Mastitis-Metritis-Agalactia',
    symptoms: 'Sow fever and no milk after farrowing',
    treatment_guideline: 'Oxytocin and amoxicillin on vet advice',
  },
];

/** The feed-planning alerts that apply without silos (Highveld feeds from bagged stores). */
export const HV_ALERT_RULES = [
  {
    notification_code: 'REQ-DEADLINE',
    notification_name: 'Requisition deadline approaching',
    event_type: 'REQ_DEADLINE',
    trigger_entity: 'REQUISITION',
    threshold_reference: 'FIXED_VALUE',
    threshold_value: 2,
    priority_level: 'WARNING',
    recipient_roles: ['MANAGER'],
    delivery_channel: 'IN_APP',
    frequency: 'DAILY',
  },
  {
    notification_code: 'DIET-CHANGE',
    notification_name: 'Diet change coming up',
    event_type: 'DIET_CHANGE',
    trigger_entity: 'FEED_PLAN',
    threshold_reference: 'FIXED_VALUE',
    threshold_value: 3,
    priority_level: 'INFO',
    recipient_roles: ['MANAGER'],
    delivery_channel: 'IN_APP',
    frequency: 'ONCE',
  },
  {
    notification_code: 'NO-NEXT-FEED',
    notification_name: 'Batch has no next feed row',
    event_type: 'NO_NEXT_FEED_ROW',
    trigger_entity: 'BATCH',
    threshold_reference: 'FIXED_VALUE',
    threshold_value: 0,
    priority_level: 'CRITICAL',
    recipient_roles: ['MANAGER'],
    delivery_channel: 'IN_APP',
    frequency: 'ON_EACH_OCCURRENCE',
  },
];

/** The day stage 4 is entered, and the farms a feed forecast run is saved for. */
export const HV_STAGE4_DAY = '2026-12-03';
export const HV_FORECAST_FARMS = ['LOC-002', 'LOC-003'];

/**
 * The Head of Farm's permissions (Kudzai Mhlanga, Hillside): the farm's day-to-day piggery work, plus the logistics
 * second approval the role was made for. His user's farm (Hillside) keeps him to Hillside's data. Company setup
 * (customers, alert rules, budget lines, master data) stays with the company admin.
 */
type HvGrant = [string, string, string];
export const HV_HEAD_OF_FARM_GRANTS: HvGrant[] = [
  ['LOGISTICS', 'HOF_APPROVAL', 'view,approve'],
  ['PIGGERY', 'ANIMAL', 'view,create,edit'],
  ['PIGGERY', 'BUDGET', 'view'],
  ['PRODUCTION', 'BATCH', 'view,create,edit'],
  ['PRODUCTION', 'BATCH_ENTRY', 'view,create'],
  ['PRODUCTION', 'BATCH_SCHEDULE', 'view'],
  ['PRODUCTION', 'STAGE', 'view'],
  ['PRODUCTION', 'PARAMETER', 'view'],
  ['INVENTORY', 'LEDGER', 'view'],
  ['INVENTORY', 'BIO_ASSET_LEDGER', 'view'],
  ['INVENTORY', 'GOODS_RECEIPT', 'view'],
  ['INVENTORY', 'STOCK_TRANSFER', 'view'],
  ['INVENTORY', 'STOCK_COUNT', 'view,create'],
  ['PROCUREMENT', 'REQUISITION', 'view,create'],
  ['REPORTS', 'FARROWING', 'view'],
  ['REPORTS', 'MONTHLY_OPS', 'view'],
  ['MASTER_DATA', 'DISEASE', 'view'],
];
