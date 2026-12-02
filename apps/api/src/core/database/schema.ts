// NAVFarm ERP Consolidated Drizzle Schema Definitions
// Target Database: PostgreSQL

import {
  mysqlTable,
  varchar,
  int,
  bigint,
  boolean,
  timestamp,
  datetime,
  date,
  time,
  decimal,
  char,
  json,
  text,
  primaryKey,
  foreignKey,
  uniqueIndex,
  index,
  AnyMySqlColumn,
} from 'drizzle-orm/mysql-core';
import { relations, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';

// ==========================================
// 2. COMPANY PROFILE & CONFIGURATION
// ==========================================

export const companyMaster = mysqlTable('company_master', {
  company_id: varchar('company_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_code: varchar('company_code', { length: 20 }).notNull(),
  company_name: varchar('company_name', { length: 200 }).notNull(),
  company_display_name: varchar('company_display_name', { length: 100 }),
  company_type: varchar('company_type', { length: 30 }).notNull(),
  industry_type: varchar('industry_type', { length: 30 }).notNull(),
  registration_no: varchar('registration_no', { length: 100 }),
  tax_id: varchar('tax_id', { length: 100 }),
  tax_regime: varchar('tax_regime', { length: 20 }).default('STANDARD'),
  incorporation_date: date('incorporation_date', { mode: 'string' }),
  financial_year_start: int('financial_year_start').default(4).notNull(),
  base_currency_id: varchar('base_currency_id', { length: 36 }).notNull(),
  default_language_id: varchar('default_language_id', { length: 36 }).notNull(),
  default_timezone_id: varchar('default_timezone_id', {
    length: 100,
  }).notNull(),
  country_id: varchar('country_id', { length: 36 }).notNull(),
  company_logo_url: varchar('company_logo_url', { length: 500 }),
  company_logo_dark_url: varchar('company_logo_dark_url', { length: 500 }),
  primary_color_hex: varchar('primary_color_hex', { length: 7 })
    .default('#1F4E79')
    .notNull(),
  website: varchar('website', { length: 300 }),
  email_domain: varchar('email_domain', { length: 100 }),
  support_email: varchar('support_email', { length: 200 }),
  phone_primary: varchar('phone_primary', { length: 30 }),
  is_multi_farm: boolean('is_multi_farm').default(false).notNull(),
  max_farm_locations: int('max_farm_locations').default(1).notNull(),
  onboarding_status: varchar('onboarding_status', { length: 20 })
    .default('PENDING')
    .notNull(),
  is_active: boolean('is_active').default(true).notNull(),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  created_by: varchar('created_by', { length: 36 }),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  updated_by: varchar('updated_by', { length: 36 }),
  deleted_at: timestamp('deleted_at', { mode: 'string' }),
  extension_config: json('extension_config'),
});

export const companyAddress = mysqlTable('company_address', {
  address_id: varchar('address_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
  address_type: varchar('address_type', { length: 30 })
    .default('REGISTERED')
    .notNull(),
  address_label: varchar('address_label', { length: 100 }),
  line1: varchar('line1', { length: 200 }).notNull(),
  line2: varchar('line2', { length: 200 }),
  city: varchar('city', { length: 100 }).notNull(),
  state_id: varchar('state_id', { length: 36 }).notNull(),
  country_id: varchar('country_id', { length: 36 }).notNull(),
  pincode: varchar('pincode', { length: 20 }).notNull(),
  gps_latitude: decimal('gps_latitude', { precision: 10, scale: 6 }),
  gps_longitude: decimal('gps_longitude', { precision: 10, scale: 6 }),
  is_primary: boolean('is_primary').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
});

export const companyContacts = mysqlTable('company_contacts', {
  contact_id: varchar('contact_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
  contact_type: varchar('contact_type', { length: 30 }).notNull(),
  full_name: varchar('full_name', { length: 200 }).notNull(),
  designation: varchar('designation', { length: 100 }),
  email: varchar('email', { length: 200 }).notNull(),
  phone_primary: varchar('phone_primary', { length: 30 }),
  phone_secondary: varchar('phone_secondary', { length: 30 }),
  receives_alerts: boolean('receives_alerts').default(false).notNull(),
  receives_reports: boolean('receives_reports').default(false).notNull(),
  is_primary: boolean('is_primary').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
});

export const companyFiscal = mysqlTable('company_fiscal', {
  fiscal_id: varchar('fiscal_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .unique()
    .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
  fiscal_year_format: varchar('fiscal_year_format', { length: 20 })
    .default('FY APR MAR')
    .notNull(),
  fiscal_start_month: int('fiscal_start_month').default(4).notNull(),
  fiscal_start_day: int('fiscal_start_day').default(1).notNull(),
  fiscal_end_day: int('fiscal_end_day').default(31).notNull(),
  current_fiscal_year: varchar('current_fiscal_year', { length: 20 }).notNull(),
  period_type: varchar('period_type', { length: 20 })
    .default('MONTHLY')
    .notNull(),
  accounting_standard: varchar('accounting_standard', { length: 20 })
    .default('IND AS')
    .notNull(),
  depreciation_method: varchar('depreciation_method', { length: 30 })
    .default('SLM')
    .notNull(),
  inventory_valuation: varchar('inventory_valuation', { length: 20 })
    .default('STANDARD')
    .notNull(),
  gst_filing_frequency: varchar('gst_filing_frequency', { length: 20 }),
  tax_audit_applicable: boolean('tax_audit_applicable')
    .default(false)
    .notNull(),
  decimal_places: int('decimal_places').default(2).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
});

export const companyModules = mysqlTable('company_modules', {
  module_id: varchar('module_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
  module_code: varchar('module_code', { length: 50 }).notNull(),
  is_active: boolean('is_active').default(false).notNull(),
  activated_on: date('activated_on', { mode: 'string' }),
  activated_by: varchar('activated_by', { length: 36 }),
  license_expiry: date('license_expiry', { mode: 'string' }),
  config_json: json('config_json'),
});

// ==========================================
// 3. LANGUAGE & LOCALIZATION ENGINE
// ==========================================

export const languageMaster = mysqlTable('language_master', {
  lang_id: varchar('lang_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  lang_code: varchar('lang_code', { length: 10 }).notNull().unique(),
  lang_name_english: varchar('lang_name_english', { length: 100 }).notNull(),
  lang_name_native: varchar('lang_name_native', { length: 100 }).notNull(),
  script: varchar('script', { length: 30 }).notNull(),
  is_rtl: boolean('is_rtl').default(false).notNull(),
  is_system_default: boolean('is_system_default').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
  translation_coverage_pct: decimal('translation_coverage_pct', {
    precision: 5,
    scale: 2,
  })
    .default('0.00')
    .notNull(),
  date_format: varchar('date_format', { length: 30 })
    .default('DD/MM/YYYY')
    .notNull(),
  number_format: varchar('number_format', { length: 20 })
    .default('IN')
    .notNull(),
  decimal_separator: char('decimal_separator', { length: 1 })
    .default('.')
    .notNull(),
  thousands_separator: char('thousands_separator', { length: 1 })
    .default(',')
    .notNull(),
  flag_emoji: varchar('flag_emoji', { length: 10 }),
});

export const languageTranslations = mysqlTable('language_translations', {
  trans_id: varchar('trans_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  lang_id: varchar('lang_id', { length: 36 })
    .notNull()
    .references(() => languageMaster.lang_id, { onDelete: 'cascade' }),
  module_code: varchar('module_code', { length: 50 }).notNull(),
  translation_key: varchar('translation_key', { length: 200 }).notNull(),
  translation_value: text('translation_value').notNull(),
  is_html: boolean('is_html').default(false).notNull(),
  is_auto_translated: boolean('is_auto_translated').default(false).notNull(),
  verified_by: varchar('verified_by', { length: 36 }),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const companyLanguageConfig = mysqlTable('company_language_config', {
  config_id: varchar('config_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
  lang_id: varchar('lang_id', { length: 36 })
    .notNull()
    .references(() => languageMaster.lang_id, { onDelete: 'cascade' }),
  is_default: boolean('is_default').default(false).notNull(),
  is_enabled: boolean('is_enabled').default(true).notNull(),
  set_by: varchar('set_by', { length: 36 }),
  set_at: timestamp('set_at', { mode: 'string' }).defaultNow().notNull(),
});

export const userLanguagePref = mysqlTable('user_language_pref', {
  pref_id: varchar('pref_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  user_id: varchar('user_id', { length: 36 }).notNull(), // reference will be added via relations or ALTER constraint
  lang_id: varchar('lang_id', { length: 36 })
    .notNull()
    .references(() => languageMaster.lang_id, { onDelete: 'restrict' }),
  date_format_override: varchar('date_format_override', { length: 30 }),
  number_format_override: varchar('number_format_override', { length: 20 }),
  is_active: boolean('is_active').default(true).notNull(),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

// ==========================================
// 4. CURRENCY & EXCHANGE RATES
// ==========================================

export const currencyMaster = mysqlTable('currency_master', {
  currency_id: varchar('currency_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  iso_code: char('iso_code', { length: 3 }).notNull().unique(),
  currency_name: varchar('currency_name', { length: 100 }).notNull(),
  symbol: varchar('symbol', { length: 5 }).notNull(),
  symbol_position: varchar('symbol_position', { length: 10 })
    .default('PREFIX')
    .notNull(),
  decimal_places: int('decimal_places').default(2).notNull(),
  /**
   * Countries where this currency is legal tender, as ISO alpha-2 codes.
   * An array because one country cannot hold either fact: the euro is a single
   * currency across Germany, France and the Netherlands, and the US dollar is
   * legal tender in Zimbabwe as well as the United States.
   *
   * Codes in a JSON array rather than ids in a join table, matching
   * location_type_master.allowed_parent_types and reason_master.applicable_stages,
   * which are the same shape. country_master.default_currency_id answers the
   * opposite direction — one country's default currency — and is not derived
   * from this, nor this from it.
   */
  country_codes: json('country_codes').$type<string[] | null>(),
  is_system_default: boolean('is_system_default').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
});

export const exchangeRate = mysqlTable('exchange_rate', {
  rate_id: varchar('rate_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  // Scoped per company, per Rishi: the screen sits in the company-scoped
  // Finance section, so a rate entered in one company must not silently move
  // another company's numbers. Existing rows have none and read as tenant-wide.
  company_id: varchar('company_id', { length: 36 }),
  from_currency_id: varchar('from_currency_id', { length: 36 })
    .notNull()
    .references(() => currencyMaster.currency_id, { onDelete: 'cascade' }),
  to_currency_id: varchar('to_currency_id', { length: 36 })
    .notNull()
    .references(() => currencyMaster.currency_id, { onDelete: 'cascade' }),
  rate: decimal('rate', { precision: 18, scale: 6 }).notNull(),
  rate_date: date('rate_date', { mode: 'string' }).notNull(),
  rate_source: varchar('rate_source', { length: 30 })
    .default('MANUAL')
    .notNull(),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const timezoneMaster = mysqlTable('timezone_master', {
  tz_id: varchar('tz_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tz_code: varchar('tz_code', { length: 60 }).notNull().unique(), // IANA timezone code
  tz_name: varchar('tz_name', { length: 100 }).notNull(),
  utc_offset: varchar('utc_offset', { length: 10 }).notNull(),
  offset_minutes: int('offset_minutes').notNull(),
  is_dst: boolean('is_dst').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
});

export const countryMaster = mysqlTable(
  'country_master',
  {
    country_id: varchar('country_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    iso2: char('iso2', { length: 2 }).notNull().unique(),
    iso3: char('iso3', { length: 3 }).notNull().unique(),
    country_name: varchar('country_name', { length: 100 }).notNull(),
    phone_code: varchar('phone_code', { length: 10 }),
    default_tz_id: varchar('default_tz_id', { length: 36 }),
    default_currency_id: varchar('default_currency_id', { length: 36 }),
    flag_emoji: varchar('flag_emoji', { length: 10 }),
    is_active: boolean('is_active').default(true).notNull(),
  },
  (table) => ({
    // Explicit short names — the drizzle-default auto-generated name for the
    // currency FK exceeds MySQL's 64-char identifier limit.
    defaultTzFk: foreignKey({
      columns: [table.default_tz_id],
      foreignColumns: [timezoneMaster.tz_id],
      name: 'country_master_default_tz_id_fk',
    }).onDelete('set null'),
    defaultCurrencyFk: foreignKey({
      columns: [table.default_currency_id],
      foreignColumns: [currencyMaster.currency_id],
      name: 'country_master_default_currency_id_fk',
    }).onDelete('set null'),
  }),
);

export const stateProvince = mysqlTable(
  'state_province',
  {
    state_id: varchar('state_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    country_id: varchar('country_id', { length: 36 })
      .notNull()
      .references(() => countryMaster.country_id, { onDelete: 'cascade' }),
    state_code: varchar('state_code', { length: 10 }).notNull(),
    state_name: varchar('state_name', { length: 100 }).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
  },
  (table) => ({
    uqStateCodePerCountry: uniqueIndex('uq_state_province_country_code').on(
      table.country_id,
      table.state_code,
    ),
  }),
);

export const companyCurrencyConfig = mysqlTable(
  'company_currency_config',
  {
    curr_config_id: varchar('curr_config_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    currency_id: varchar('currency_id', { length: 36 }).notNull(),
    is_base: boolean('is_base').default(false).notNull(),
    is_local: boolean('is_local').default(false).notNull(),
    is_reporting: boolean('is_reporting').default(false).notNull(),
    display_order: int('display_order').default(1).notNull(),
  },
  (table) => ({
    companyCurrencyUnique: uniqueIndex(
      'uq_company_currency_config_company_currency',
    ).on(table.company_id, table.currency_id),
    currencyFk: foreignKey({
      columns: [table.currency_id],
      foreignColumns: [currencyMaster.currency_id],
      name: 'comp_curr_config_curr_id_fk',
    }).onDelete('restrict'),
  }),
);

export const feedPlanningSetting = mysqlTable(
  'feed_planning_setting',
  {
    setting_id: varchar('setting_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    farm_id: varchar('farm_id', { length: 36 }).references(
      (): AnyMySqlColumn => locationMaster.location_id,
      { onDelete: 'restrict' },
    ),
    default_forecast_days: int('default_forecast_days').default(7).notNull(),
    max_forecast_days: int('max_forecast_days').default(45).notNull(),
    production_weekday: int('production_weekday'),
    production_shift: varchar('production_shift', { length: 30 }),
    submission_weekday: int('submission_weekday'),
    submission_time: varchar('submission_time', { length: 5 }),
    reminder_weekday: int('reminder_weekday'),
    reminder_time: varchar('reminder_time', { length: 5 }),
    // Feed Forecast Engine row 69 / Feed Forecast row 8: the scheduled tentative Feed Plan run is tenant
    // configuration (the Triple C default is Wednesday 09:00), never a constant. Null = not scheduled (0167).
    tentative_plan_weekday: int('tentative_plan_weekday'),
    tentative_plan_time: varchar('tentative_plan_time', { length: 5 }),
    physical_count_weekday: int('physical_count_weekday'),
    physical_count_time: varchar('physical_count_time', { length: 5 }),
    truck_target_kg: decimal('truck_target_kg', { precision: 14, scale: 2 }),
    bulk_multiple_kg: decimal('bulk_multiple_kg', { precision: 14, scale: 2 }),
    // Client rule (29 Nov): KG a farm may order per proposed delivery date. Null = no limit on a company row,
    // "inherit the company's" on a farm row.
    daily_order_limit_kg: decimal('daily_order_limit_kg', {
      precision: 14,
      scale: 2,
    }),
    // TDD Engine Step 8 / Dashboard row 60: configured safety stock. Null on a company row means 0 (the Worked
    // Example's buffer); null on a farm row means "inherit the company's".
    safety_stock_kg: decimal('safety_stock_kg', { precision: 14, scale: 2 }),
    bag_size_kg: decimal('bag_size_kg', { precision: 14, scale: 2 }),
    capacity_warning_pct: decimal('capacity_warning_pct', {
      precision: 5,
      scale: 2,
    })
      .default('90.00')
      .notNull(),
    bag_tolerance_pct: decimal('bag_tolerance_pct', { precision: 5, scale: 2 }),
    finance_variance_pct: decimal('finance_variance_pct', {
      precision: 5,
      scale: 2,
    })
      .default('5.00')
      .notNull(),
    finance_variance_amount: decimal('finance_variance_amount', {
      precision: 18,
      scale: 2,
    }),
    is_active: boolean('is_active').default(true).notNull(),
    // MySQL unique indexes allow repeated NULL values, so indexing nullable
    // farm_id cannot enforce the one-active-row-per-scope contract. Active rows
    // receive a non-null, type-prefixed scope identity; inactive rows remain NULL
    // and may retain history without colliding.
    active_scope_key: varchar('active_scope_key', {
      length: 38,
    }).generatedAlwaysAs(
      sql`IF(\`is_active\`, IF(\`farm_id\` IS NULL, 'C:', CONCAT('F:', \`farm_id\`)), NULL)`,
      { mode: 'stored' },
    ),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_by: varchar('updated_by', { length: 36 }),
  },
  (table) => ({
    companyFarmActiveUnique: uniqueIndex(
      'uq_feed_planning_setting_active_scope',
    ).on(table.company_id, table.active_scope_key),
    companyIndex: index('idx_feed_planning_setting_company').on(
      table.company_id,
    ),
  }),
);

/** Explicit, append-only saves of the Feed Forecast and its dated evidence. */
export const feedForecastRun = mysqlTable(
  'feed_forecast_run',
  {
    run_id: varchar('run_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    run_code: varchar('run_code', { length: 80 }).notNull(),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    farm_id: varchar('farm_id', { length: 36 })
      .notNull()
      .references((): AnyMySqlColumn => locationMaster.location_id, {
        onDelete: 'restrict',
      }),
    version: int('version').notNull(),
    planning_date: date('planning_date', { mode: 'string' }).notNull(),
    view: varchar('view', { length: 20 }).notNull(),
    from_date: date('from_date', { mode: 'string' }).notNull(),
    to_date: date('to_date', { mode: 'string' }).notNull(),
    period_id: varchar('period_id', { length: 36 }).references(
      (): AnyMySqlColumn => reportingPeriod.period_id,
      { onDelete: 'restrict' },
    ),
    source_cutoff_at: timestamp('source_cutoff_at', {
      mode: 'string',
    }).notNull(),
    source_snapshot: json('source_snapshot')
      .$type<{ version: string; hash: string; values: unknown }>()
      .notNull(),
    output_snapshot: json('output_snapshot')
      .$type<{
        version: string;
        hash: string;
        lineCount: number;
        display?: unknown;
      }>()
      .notNull(),
    config_snapshot: json('config_snapshot')
      .$type<{ version: string; hash: string; values: unknown }>()
      .notNull(),
    created_by: varchar('created_by', { length: 36 }).notNull(),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    archived_at: timestamp('archived_at', { mode: 'string' }),
    archived_by: varchar('archived_by', { length: 36 }),
  },
  (table) => ({
    farmVersionUnique: uniqueIndex('uq_feed_forecast_run_farm_version').on(
      table.farm_id,
      table.version,
    ),
    companyCodeUnique: uniqueIndex('uq_feed_forecast_run_company_code').on(
      table.company_id,
      table.run_code,
    ),
    tenantFarmIndex: index('idx_feed_forecast_run_tenant_farm').on(
      table.tenant_id,
      table.farm_id,
    ),
    tenantFarmArchiveIndex: index(
      'idx_feed_forecast_run_tenant_farm_archive',
    ).on(table.tenant_id, table.farm_id, table.archived_at),
  }),
);

export const feedForecastRunLine = mysqlTable(
  'feed_forecast_run_line',
  {
    run_line_id: varchar('run_line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    run_id: varchar('run_id', { length: 36 })
      .notNull()
      .references(() => feedForecastRun.run_id, { onDelete: 'restrict' }),
    forecast_date: date('forecast_date', { mode: 'string' }).notNull(),
    batch_id: varchar('batch_id', { length: 36 })
      .notNull()
      .references((): AnyMySqlColumn => batchHeader.batch_id, {
        onDelete: 'restrict',
      }),
    shed_id: varchar('shed_id', { length: 36 }).references(
      (): AnyMySqlColumn => locationMaster.location_id,
      { onDelete: 'restrict' },
    ),
    destination_location_id: varchar('destination_location_id', {
      length: 36,
    }).references((): AnyMySqlColumn => locationMaster.location_id, {
      onDelete: 'restrict',
    }),
    required_item_id: varchar('required_item_id', { length: 36 })
      .notNull()
      .references((): AnyMySqlColumn => itemMaster.item_id, {
        onDelete: 'restrict',
      }),
    current_item_id: varchar('current_item_id', { length: 36 }).references(
      (): AnyMySqlColumn => itemMaster.item_id,
      { onDelete: 'restrict' },
    ),
    head_count: int('head_count').notNull(),
    feed_rate_kg: decimal('feed_rate_kg', {
      precision: 18,
      scale: 6,
    }).notNull(),
    opening_stock_kg: decimal('opening_stock_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    confirmed_receipt_kg: decimal('confirmed_receipt_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    daily_demand_kg: decimal('daily_demand_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    projected_closing_kg: decimal('projected_closing_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    shortage_date: date('shortage_date', { mode: 'string' }),
    recommended_qty_kg: decimal('recommended_qty_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    required_on_date: date('required_on_date', { mode: 'string' }),
    provenance_snapshot: json('provenance_snapshot')
      .$type<Record<string, unknown>>()
      .notNull(),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    runIndex: index('idx_feed_forecast_run_line_run').on(table.run_id),
    destinationItemIndex: index(
      'idx_feed_forecast_run_line_destination_item',
    ).on(table.destination_location_id, table.required_item_id),
  }),
);

/** Retained weekly Tentative/Actual Feed Plan document versions. */
export const feedPlan = mysqlTable(
  'feed_plan',
  {
    plan_id: varchar('plan_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    plan_code: varchar('plan_code', { length: 80 }).notNull(),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    farm_id: varchar('farm_id', { length: 36 })
      .notNull()
      .references((): AnyMySqlColumn => locationMaster.location_id, {
        onDelete: 'restrict',
      }),
    source_run_id: varchar('source_run_id', { length: 36 }).references(
      () => feedForecastRun.run_id,
      { onDelete: 'restrict' },
    ),
    production_date: date('production_date', { mode: 'string' }).notNull(),
    plan_week: varchar('plan_week', { length: 6 }).notNull(),
    plan_type: varchar('plan_type', { length: 20 }).notNull(), // TENTATIVE, ACTUAL
    version: int('version').notNull(),
    source_from: date('source_from', { mode: 'string' }).notNull(),
    source_to: date('source_to', { mode: 'string' }).notNull(),
    created_by: varchar('created_by', { length: 36 }).notNull(),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    companyCodeUnique: uniqueIndex('uq_feed_plan_company_code').on(
      table.company_id,
      table.plan_code,
    ),
    farmWeekVersionUnique: uniqueIndex('uq_feed_plan_farm_week_version').on(
      table.farm_id,
      table.plan_week,
      table.version,
    ),
    tenantFarmWeekIndex: index('idx_feed_plan_tenant_farm_week').on(
      table.tenant_id,
      table.farm_id,
      table.plan_week,
    ),
  }),
);

export const feedPlanLine = mysqlTable(
  'feed_plan_line',
  {
    plan_line_id: varchar('plan_line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    plan_id: varchar('plan_id', { length: 36 })
      .notNull()
      .references(() => feedPlan.plan_id, { onDelete: 'restrict' }),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references((): AnyMySqlColumn => itemMaster.item_id, {
        onDelete: 'restrict',
      }),
    projected_target_kg: decimal('projected_target_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    adjustment_factor: decimal('adjustment_factor', {
      precision: 18,
      scale: 6,
    }).notNull(),
    tentative_qty_kg: decimal('tentative_qty_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    requested_qty_kg: decimal('requested_qty_kg', { precision: 18, scale: 4 }),
    mill_approved_qty_kg: decimal('mill_approved_qty_kg', {
      precision: 18,
      scale: 4,
    }),
    variance_qty_kg: decimal('variance_qty_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    history_snapshot: json('history_snapshot')
      .$type<
        Array<{
          from: string;
          to: string;
          actualKg: number;
          expectedKg: number;
        }>
      >()
      .notNull(),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    planItemUnique: uniqueIndex('uq_feed_plan_line_plan_item').on(
      table.plan_id,
      table.item_id,
    ),
    planIndex: index('idx_feed_plan_line_plan').on(table.plan_id),
  }),
);

/** Dated physical silo-count evidence. Approval and posting are completed by Task 6. */
export const feedStockCount = mysqlTable(
  'feed_stock_count',
  {
    count_id: varchar('count_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    count_no: varchar('count_no', { length: 80 }).notNull(),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    farm_id: varchar('farm_id', { length: 36 })
      .notNull()
      .references((): AnyMySqlColumn => locationMaster.location_id, {
        onDelete: 'restrict',
      }),
    counted_at: timestamp('counted_at', { mode: 'string' }).notNull(),
    schedule_source: varchar('schedule_source', { length: 20 }).notNull(), // SCHEDULED, ON_DEMAND
    status: varchar('status', { length: 30 }).default('DRAFT').notNull(), // DRAFT, PENDING_APPROVAL, APPROVED, POSTED, REJECTED
    approval_request_id: varchar('approval_request_id', { length: 36 }),
    stock_adjustment_id: varchar('stock_adjustment_id', { length: 36 }),
    created_by: varchar('created_by', { length: 36 }).notNull(),
    submitted_by: varchar('submitted_by', { length: 36 }),
    submitted_at: timestamp('submitted_at', { mode: 'string' }),
    approved_by: varchar('approved_by', { length: 36 }),
    approved_at: timestamp('approved_at', { mode: 'string' }),
    posted_by: varchar('posted_by', { length: 36 }),
    posted_at: timestamp('posted_at', { mode: 'string' }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_by: varchar('updated_by', { length: 36 }),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    // 0167: WEEKLY physical count or MONTHLY stock take (FARM / FEED_MILL) for a Reporting Period.
    count_type: varchar('count_type', { length: 10 })
      .default('WEEKLY')
      .notNull(),
    stock_take_type: varchar('stock_take_type', { length: 20 }),
    reporting_period_id: varchar('reporting_period_id', { length: 36 }),
  },
  (table) => ({
    periodLocationUnique: uniqueIndex('uq_feed_stock_count_period_location').on(
      table.farm_id,
      table.reporting_period_id,
    ),
    occurrenceUnique: uniqueIndex('uq_feed_stock_count_occurrence').on(
      table.farm_id,
      table.counted_at,
    ),
    companyNoUnique: uniqueIndex('uq_feed_stock_count_company_no').on(
      table.company_id,
      table.count_no,
    ),
    tenantFarmIndex: index('idx_feed_stock_count_tenant_farm').on(
      table.tenant_id,
      table.farm_id,
    ),
    approvalFk: foreignKey({
      columns: [table.approval_request_id],
      foreignColumns: [approvalRequest.request_id],
      name: 'feed_stock_count_approval_fk',
    }).onDelete('restrict'),
    adjustmentFk: foreignKey({
      columns: [table.stock_adjustment_id],
      foreignColumns: [stockAdjustment.adjustment_id],
      name: 'feed_stock_count_adjustment_fk',
    }).onDelete('restrict'),
  }),
);

export const feedStockCountLine = mysqlTable(
  'feed_stock_count_line',
  {
    count_line_id: varchar('count_line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    count_id: varchar('count_id', { length: 36 })
      .notNull()
      .references(() => feedStockCount.count_id, { onDelete: 'restrict' }),
    silo_id: varchar('silo_id', { length: 36 })
      .notNull()
      .references((): AnyMySqlColumn => locationMaster.location_id, {
        onDelete: 'restrict',
      }),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references((): AnyMySqlColumn => itemMaster.item_id, {
        onDelete: 'restrict',
      }),
    system_qty_kg: decimal('system_qty_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    counted_qty_kg: decimal('counted_qty_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    variance_qty_kg: decimal('variance_qty_kg', {
      precision: 18,
      scale: 4,
    }).notNull(),
    variance_pct_absolute: decimal('variance_pct_absolute', {
      precision: 12,
      scale: 6,
    }).notNull(),
    reason_id: varchar('reason_id', { length: 36 }).references(
      () => reasonMaster.reason_id,
      { onDelete: 'restrict' },
    ),
    unit_cost_base: decimal('unit_cost_base', { precision: 18, scale: 6 }),
    variance_value_base: decimal('variance_value_base', {
      precision: 18,
      scale: 4,
    }),
    base_currency_id: varchar('base_currency_id', { length: 36 })
      .notNull()
      .references(() => currencyMaster.currency_id, { onDelete: 'restrict' }),
    local_currency_id: varchar('local_currency_id', { length: 36 }).references(
      () => currencyMaster.currency_id,
      { onDelete: 'restrict' },
    ),
    rate_id: varchar('rate_id', { length: 36 }).references(
      () => exchangeRate.rate_id,
      { onDelete: 'restrict' },
    ),
    rate_snapshot: json('rate_snapshot').$type<Record<string, unknown>>(),
    variance_value_local: decimal('variance_value_local', {
      precision: 18,
      scale: 4,
    }),
    monetary_status: varchar('monetary_status', { length: 30 }).notNull(), // RESOLVED, MISSING_COST, MISSING_RATE
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    siloItemUnique: uniqueIndex('uq_feed_stock_count_line_silo_item').on(
      table.count_id,
      table.silo_id,
      table.item_id,
    ),
    countIndex: index('idx_feed_stock_count_line_count').on(table.count_id),
  }),
);

// ==========================================
// 5. USERS & Granular RBAC Permissions
// ==========================================

export const userMaster = mysqlTable('user_master', {
  user_id: varchar('user_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
  // A STANDARD_USER's one farm (a top-level location). Null for every other
  // user type, whose farm reach comes from their company or LOB scope instead.
  farm_id: varchar('farm_id', { length: 36 }).references(
    (): AnyMySqlColumn => locationMaster.location_id,
    { onDelete: 'restrict' },
  ),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  full_name: varchar('full_name', { length: 200 }).notNull(),
  email: varchar('email', { length: 200 }).notNull().unique(),
  phone: varchar('phone', { length: 30 }),
  password_hash: varchar('password_hash', { length: 200 }).notNull(),
  auth_provider: varchar('auth_provider', { length: 20 })
    .default('EMAIL')
    .notNull(),
  auth_provider_id: varchar('auth_provider_id', { length: 200 }),
  mfa_enabled: boolean('mfa_enabled').default(false).notNull(),
  mfa_method: varchar('mfa_method', { length: 20 }),
  mfa_secret: varchar('mfa_secret', { length: 100 }),
  user_type: varchar('user_type', { length: 20 }).default('STAFF').notNull(),
  employee_id: varchar('employee_id', { length: 50 }),
  department: varchar('department', { length: 100 }),
  // Department as a Cost Centre Master identity of type DEPARTMENT (decisions,
  // 1 Oct: "both users and locations reference that identity"). The free-text
  // `department` above stays as the legacy label for existing callers.
  // Nullable and additive; validated in UserService, migration is Task 12.
  department_id: varchar('department_id', { length: 36 }).references(
    () => costCenterMaster.cost_center_id,
    { onDelete: 'set null' },
  ),
  // WP1c (Rishi's 4 Oct list): the Direct Transfer right lives here — User
  // Setup — and is the ONE source the requisition's create/update reads; the
  // posting path gates on the same flag. Previously the checkbox was ungated.
  direct_transfer_allowed: boolean('direct_transfer_allowed')
    .default(false)
    .notNull(),
  designation: varchar('designation', { length: 100 }),
  profile_photo_url: varchar('profile_photo_url', { length: 500 }),
  lang_pref_id: varchar('lang_pref_id', { length: 36 }),
  // The UI language code (en/hi/mr/es/fr/bn/te/ta) the Settings page's
  // language selector writes to. Deliberately separate from lang_pref_id
  // (an FK into language_master, which only has en/hi seeded and is used
  // for locale/date-format config elsewhere) — the UI switcher needs to
  // work for all 8 codes regardless of what's seeded in that master table.
  ui_language: varchar('ui_language', { length: 10 }).default('en'),
  timezone_pref_id: varchar('timezone_pref_id', { length: 100 }),
  last_login_at: timestamp('last_login_at', { mode: 'string' }),
  last_login_ip: varchar('last_login_ip', { length: 50 }),
  failed_login_count: int('failed_login_count').default(0).notNull(),
  locked_until: timestamp('locked_until', { mode: 'string' }),
  is_active: boolean('is_active').default(true).notNull(),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  invited_by: varchar('invited_by', { length: 36 }),
  deleted_at: timestamp('deleted_at', { mode: 'string' }),
  deleted_by: varchar('deleted_by', { length: 36 }),
});

export const roleMaster = mysqlTable('role_master', {
  role_id: varchar('role_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
  role_code: varchar('role_code', { length: 50 }).notNull(),
  role_name: varchar('role_name', { length: 100 }).notNull(),
  role_description: text('role_description'),
  is_system_role: boolean('is_system_role').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
});

export const rolePermissions = mysqlTable('role_permissions', {
  perm_id: varchar('perm_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  role_id: varchar('role_id', { length: 36 })
    .notNull()
    .references(() => roleMaster.role_id, { onDelete: 'cascade' }),
  module_code: varchar('module_code', { length: 50 }).notNull(),
  resource: varchar('resource', { length: 100 }).notNull(),
  can_view: boolean('can_view').default(false).notNull(),
  can_create: boolean('can_create').default(false).notNull(),
  can_edit: boolean('can_edit').default(false).notNull(),
  can_delete: boolean('can_delete').default(false).notNull(),
  can_approve: boolean('can_approve').default(false).notNull(),
  can_export: boolean('can_export').default(false).notNull(),
  can_print: boolean('can_print').default(false).notNull(),
  field_restrictions: json('field_restrictions'),
});

export const userRoleAssignment = mysqlTable('user_role_assignment', {
  assign_id: varchar('assign_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  user_id: varchar('user_id', { length: 36 })
    .notNull()
    .references(() => userMaster.user_id, { onDelete: 'cascade' }),
  role_id: varchar('role_id', { length: 36 })
    .notNull()
    .references(() => roleMaster.role_id, { onDelete: 'restrict' }),
  assigned_by: varchar('assigned_by', { length: 36 }).notNull(),
  assigned_at: timestamp('assigned_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  expires_at: timestamp('expires_at', { mode: 'string' }),
  is_active: boolean('is_active').default(true).notNull(),
});

export const userCompanyAssignments = mysqlTable(
  'user_company_assignments',
  {
    assign_id: varchar('assign_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    user_id: varchar('user_id', { length: 36 })
      .notNull()
      .references(() => userMaster.user_id, { onDelete: 'cascade' }),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    is_primary: boolean('is_primary').default(false).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    assigned_by: varchar('assigned_by', { length: 36 }).notNull(),
    assigned_at: timestamp('assigned_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_user_company').on(table.user_id, table.company_id),
  ],
);

// Server-side refresh-token sessions, so logout and revocation actually
// invalidate something instead of relying on the client to discard its
// tokens. Access tokens stay stateless (short-lived, 15m) — only the
// longer-lived refresh token is tracked, and only its hash is stored.
export const userSession = mysqlTable(
  'user_session',
  {
    session_id: varchar('session_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    user_id: varchar('user_id', { length: 36 })
      .notNull()
      .references(() => userMaster.user_id, { onDelete: 'cascade' }),
    refresh_token_hash: varchar('refresh_token_hash', { length: 64 }).notNull(),
    issued_at: timestamp('issued_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    expires_at: timestamp('expires_at', { mode: 'string' }).notNull(),
    revoked_at: timestamp('revoked_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_session_token_hash').on(table.refresh_token_hash),
  ],
);

// Per-user, per-category notification channel preferences (Settings page).
// Distinct from notification_config, which holds a company's SMTP/SMS/push
// provider configuration, not any individual's opt-in/opt-out choices.
export const userNotificationPref = mysqlTable(
  'user_notification_pref',
  {
    pref_id: varchar('pref_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    user_id: varchar('user_id', { length: 36 })
      .notNull()
      .references(() => userMaster.user_id, { onDelete: 'cascade' }),
    category: varchar('category', { length: 50 }).notNull(),
    email_enabled: boolean('email_enabled').default(true).notNull(),
    in_app_enabled: boolean('in_app_enabled').default(true).notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_user_notif_category').on(table.user_id, table.category),
  ],
);

// ==========================================
// 6. SETUP WIZARD & NOTIFICATIONS
// ==========================================

export const setupStepMaster = mysqlTable('setup_step_master', {
  step_id: varchar('step_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  step_code: varchar('step_code', { length: 50 }).notNull().unique(),
  step_name: varchar('step_name', { length: 100 }).notNull(),
  step_description: text('step_description'),
  step_order: int('step_order').notNull(),
  is_mandatory: boolean('is_mandatory').default(true).notNull(),
  step_category: varchar('step_category', { length: 30 }).notNull(),
  estimated_minutes: int('estimated_minutes'),
  help_url: varchar('help_url', { length: 300 }),
  is_active: boolean('is_active').default(true).notNull(),
});

export const setupWizardLog = mysqlTable('setup_wizard_log', {
  log_id: varchar('log_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
  step_id: varchar('step_id', { length: 36 })
    .notNull()
    .references(() => setupStepMaster.step_id, { onDelete: 'cascade' }),
  status: varchar('status', { length: 20 }).default('PENDING').notNull(),
  completed_at: timestamp('completed_at', { mode: 'string' }),
  completed_by: varchar('completed_by', { length: 36 }),
  attempt_count: int('attempt_count').default(0).notNull(),
  data_snapshot: json('data_snapshot'),
  notes: text('notes'),
});

export const notificationConfig = mysqlTable('notification_config', {
  notif_id: varchar('notif_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
  channel: varchar('channel', { length: 20 }).notNull(),
  is_enabled: boolean('is_enabled').default(true).notNull(),
  smtp_host: varchar('smtp_host', { length: 200 }),
  smtp_port: int('smtp_port'),
  smtp_user: varchar('smtp_user', { length: 200 }),
  smtp_password_enc: text('smtp_password_enc'),
  from_email: varchar('from_email', { length: 200 }),
  from_name: varchar('from_name', { length: 100 }),
  sms_provider: varchar('sms_provider', { length: 30 }),
  sms_api_key_enc: text('sms_api_key_enc'),
  sms_sender_id: varchar('sms_sender_id', { length: 20 }),
  push_fcm_key_enc: text('push_fcm_key_enc'),
  webhook_url: varchar('webhook_url', { length: 500 }),
  webhook_secret_enc: text('webhook_secret_enc'),
  test_sent_at: timestamp('test_sent_at', { mode: 'string' }),
  test_status: varchar('test_status', { length: 20 }),
  is_active: boolean('is_active').default(true).notNull(),
});

// ==========================================
// 7. BUSINESS VERTICALS (NOB / LOB)
// ==========================================

export const nobMaster = mysqlTable('nob_master', {
  nob_id: varchar('nob_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  nob_code: varchar('nob_code', { length: 50 }).notNull().unique(),
  nob_name: varchar('nob_name', { length: 100 }).notNull(),
  default_costing_method: varchar('default_costing_method', { length: 20 })
    .default('STANDARD')
    .notNull(),
  description: text('description'),
  sort_order: int('sort_order'),
  is_system: boolean('is_system').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
  created_at: date('created_at', { mode: 'string' }),
  updated_at: date('updated_at', { mode: 'string' }),
  extension_config: json('extension_config'),
});

export const lobMaster = mysqlTable('lob_master', {
  lob_id: varchar('lob_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  nob_id: varchar('nob_id', { length: 36 })
    .notNull()
    .references(() => nobMaster.nob_id, { onDelete: 'restrict' }),
  lob_code: varchar('lob_code', { length: 50 }).notNull().unique(),
  lob_name: varchar('lob_name', { length: 100 }).notNull(),
  costing_method_allowed: varchar('costing_method_allowed', {
    length: 100,
  }).notNull(),
  qc_required: varchar('qc_required', { length: 10 }).default('NO').notNull(),
  qr_required: varchar('qr_required', { length: 10 }).default('NO').notNull(),
  batch_copy_allowed: varchar('batch_copy_allowed', { length: 10 })
    .default('NO')
    .notNull(),
  scheduler_copy_allowed: varchar('scheduler_copy_allowed', { length: 10 })
    .default('NO')
    .notNull(),
  traceability_required: varchar('traceability_required', { length: 10 })
    .default('YES')
    .notNull(),
  description: text('description'),
  sort_order: int('sort_order'),
  is_system: boolean('is_system').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
  created_at: date('created_at', { mode: 'string' }),
  updated_at: date('updated_at', { mode: 'string' }),
  extension_config: json('extension_config'),
});

// Extensible costing methods — "add new methods here, no code change" per spec. Additive
// reference data only: nob_master.default_costing_method / lob_master.costing_method_allowed
// and batch.service.ts's costing_method branches are untouched — they stay free-text/literal
// exactly as they are today. This table exists so those strings have something authoritative
// behind them, not to re-validate against yet.
export const costingMethodConfig = mysqlTable('costing_method_config', {
  method_code: varchar('method_code', { length: 30 }).primaryKey(),
  method_name: varchar('method_name', { length: 100 }).notNull(),
  variance_auto: varchar('variance_auto', { length: 50 }).notNull(), // YES = auto-post variance entries at batch close
  layer_tracking: boolean('layer_tracking').default(false).notNull(), // TRUE = FIFO layer per lot receipt
  bio_asset_support: boolean('bio_asset_support').default(false).notNull(), // TRUE = supports IAS 41 biological asset accounting
  fair_value_option: boolean('fair_value_option').default(false).notNull(),
  amort_option: boolean('amort_option').default(false).notNull(),
  description: text('description'),
  is_system: boolean('is_system').default(false).notNull(), // TRUE = cannot delete
  is_active: boolean('is_active').default(true).notNull(),
});

// ==========================================
// 8. MASTER TABLES (UOM, ITEM, BREED, LOCATION)
// ==========================================

export const uomMaster = mysqlTable(
  'uom_master',
  {
    uom_id: varchar('uom_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }), // Null for tenant-wide global UOMs
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    uom_code: varchar('uom_code', { length: 255 }).notNull(),
    uom_name: varchar('uom_name', { length: 100 }).notNull(),
    uom_type: varchar('uom_type', { length: 20 }).notNull(),
    decimal_places: int('decimal_places').default(0).notNull(),
    is_base_uom: boolean('is_base_uom').default(false).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    extension_config: json('extension_config'),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_uom_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.uom_code,
    ),
  ],
);

export const itemCategoryMaster = mysqlTable(
  'item_category_master',
  {
    category_id: varchar('category_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }), // null means global tenant-wide category
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    category_code: varchar('category_code', { length: 255 }).notNull(),
    category_name: varchar('category_name', { length: 100 }).notNull(),
    parent_category_id: varchar('parent_category_id', { length: 36 }),
    // Nullable — links a category to the item_type it belongs under (same string
    // values as item_master.item_type, e.g. 'CONSUMABLE'). Existing categories
    // predate this link and have none; a null item_type means "not yet assigned
    // to a type" rather than "belongs to every type".
    item_type: varchar('item_type', { length: 30 }),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_item_category_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.category_code,
    ),
    parentCategoryFk: foreignKey({
      columns: [table.parent_category_id],
      foreignColumns: [table.category_id],
      name: 'item_cat_master_parent_cat_id_fk',
    }).onDelete('restrict'),
    // Not partial (soft-deleted rows still count) — mirrors location_master's
    // uq_location_master_tenant_company_code, the guard the C2 composite-code
    // generator's duplicate-key retry (item-category.service.ts) reacts to.
    uqCategoryCode: uniqueIndex(
      'uq_item_category_master_tenant_company_code',
    ).on(table.tenant_id, table.company_id, table.category_code),
  }),
);

// Item Type classification (RAW_MATERIAL / CONSUMABLE / MEDICINE / ...) as a real, tenant-editable
// master — item_master.item_type stores its type_code (a plain string, same pattern as
// item_master.valuation_method against costing_method_config), not an FK, so existing rows and
// business logic that branches on the literal string are unaffected.
export const itemTypeMaster = mysqlTable(
  'item_type_master',
  {
    item_type_id: varchar('item_type_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }), // null means global tenant-wide type
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    type_code: varchar('type_code', { length: 255 }).notNull(),
    type_name: varchar('type_name', { length: 100 }).notNull(),
    // Mirrors location_type_master.code_prefix: the more specific configuration an
    // ITEM_<type_code> series' generated code defers to instead of its own `prefix`
    // (NumberSeriesService.resolveSeriesFor). Defaulted from type_code for existing
    // rows so this is purely additive — no behaviour changes until a caller opts in.
    code_prefix: varchar('code_prefix', { length: 20 }).notNull(),
    description: text('description'),
    is_system: boolean('is_system').default(false).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_item_type_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.type_code,
    ),
    uqTypeCode: uniqueIndex('uq_item_type_master_tenant_company_code').on(
      table.tenant_id,
      table.company_id,
      table.type_code,
    ),
  }),
);

// The single number-series table (widened from a thinner mirror to absorb
// no_series_master's full feature set — composite/segment codes, NOB/LOB
// scoping, tenant-draft/company-copy duplication — so item_template's
// existing FKs into this table's id never needed to move). no_series_master
// is retired once every reference to it is gone; see migration 0111/0112.
export const noSeries = mysqlTable(
  'no_series',
  {
    id: varchar('id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }),
    company_id: varchar('company_id', { length: 36 }), // null = tenant-wide template
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    // 30, matching the legacy series_code this table absorbed —
    // BREED_LIFECYCLE_STAGE (21) is the longest and overflowed 20.
    code: varchar('code', { length: 30 }).notNull(),
    description: varchar('description', { length: 150 }),
    document_type: varchar('document_type', { length: 50 }),
    // Which master this series numbers (ITEM, SUPPLIER, CUSTOMER, ...) — distinct
    // from document_type, which the same code also filters on for the same
    // purpose; both exist because the master-data/no-series module and the
    // inventory-setup module were built against master_type while the rest of
    // the app (customer/supplier services) queries document_type.
    master_type: varchar('master_type', { length: 50 }),
    no_series_code: varchar('no_series_code', { length: 50 }),
    prefix: varchar('prefix', { length: 20 }),
    separator: varchar('separator', { length: 1 }).default('-').notNull(),
    seq_length: int('seq_length').default(4).notNull(),
    // A typed starting point ("ITM-0100") for a series that must not restart at
    // 1 — e.g. adopting numbers already in use outside NAVFarm. Only read when
    // last_no_used is still empty; see NumberSeriesService.generateNextNumberById().
    starting_no: varchar('starting_no', { length: 50 }),
    increment_by: int('increment_by').default(1).notNull(),
    current_seq: bigint('current_seq', { mode: 'number' }).default(0).notNull(),
    reset_frequency: varchar('reset_frequency', { length: 20 })
      .default('NEVER')
      .notNull(), // YEARLY, MONTHLY, NEVER
    /**
     * The ordered parts of a generated code, before the sequence. Each entry is
     * either a field of the master being coded, or the token __PREFIX__ standing
     * for this series' own `prefix` — so prefix, one field, several fields, or any
     * mix of them, in whatever order the author wants. A field naming a related
     * record contributes that record's code; any other field contributes its own
     * value. Null or empty leaves the code exactly as it was before segments.
     */
    code_segments: json('code_segments'),
    prefix_position: varchar('prefix_position', { length: 10 })
      .default('END')
      .notNull(),
    seq_separator: varchar('seq_separator', { length: 1 }),
    is_default: boolean('is_default').default(true).notNull(),
    manual_nos: boolean('manual_nos').default(false).notNull(),
    last_no_used: varchar('last_no_used', { length: 50 }),
    // The reset period the counter last issued in (2026 for a YEARLY series, 2026-10 for a MONTHLY one). The reset
    // compares against this, not updated_at, which any edit of the series bumps. Null until the series first issues.
    last_reset_period: varchar('last_reset_period', { length: 10 }),
    blocked: boolean('blocked').default(false).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_no_series_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.code,
    ),
    idxCode: index('idx_no_series_code').on(table.code),
    idxDocumentType: index('idx_no_series_document_type').on(
      table.tenant_id,
      table.document_type,
    ),
    idxMasterType: index('idx_no_series_master_type').on(
      table.tenant_id,
      table.master_type,
    ),
  }),
);

export const inventorySetup = mysqlTable(
  'inventory_setup',
  {
    id: varchar('id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull(),
    numbering_config: json('numbering_config'),
    general_config: json('general_config'),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  (table) => ({
    uqCompany: uniqueIndex('uq_inventory_setup_company').on(
      table.tenant_id,
      table.company_id,
    ),
    idxCompany: index('idx_inventory_setup_company').on(table.company_id),
  }),
);

export const itemTemplate = mysqlTable(
  'item_template',
  {
    id: varchar('id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }),
    company_id: varchar('company_id', { length: 36 }),
    template_code: varchar('template_code', { length: 20 }).notNull(),
    template_description: varchar('template_description', { length: 100 }),
    no_series_id: varchar('no_series_id', { length: 36 })
      .notNull()
      .references(() => noSeries.id, { onDelete: 'restrict' }),
    item_type: varchar('item_type', { length: 30 }),
    category: varchar('category', { length: 50 }),
    sub_category: varchar('sub_category', { length: 50 }),
    valuation_method: varchar('valuation_method', { length: 20 }),
    item_tracking: varchar('item_tracking', { length: 10 }),
    item_tracking_no_series_id: varchar('item_tracking_no_series_id', {
      length: 36,
    }).references(() => noSeries.id, { onDelete: 'restrict' }),
    inventory_type: varchar('inventory_type', { length: 20 }),
    qr_code_enabled: boolean('qr_code_enabled').default(false).notNull(),
    inventory_gl_account: varchar('inventory_gl_account', { length: 20 }),
    cogs_gl_account: varchar('cogs_gl_account', { length: 20 }),
    is_active: boolean('is_active').default(true).notNull(),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    uqTemplateCode: uniqueIndex('uq_item_template_code').on(
      table.template_code,
    ),
    idxTemplateCode: index('idx_item_template_code').on(table.template_code),
    idxNoSeriesId: index('idx_item_template_no_series_id').on(
      table.no_series_id,
    ),
    idxIsActive: index('idx_item_template_is_active').on(table.is_active),
    idxItemType: index('idx_item_template_item_type').on(table.item_type),
  }),
);

export const itemMaster = mysqlTable(
  'item_master',
  {
    item_id: varchar('item_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    category_id: varchar('category_id', { length: 36 }).references(
      () => itemCategoryMaster.category_id,
      { onDelete: 'restrict' },
    ),
    item_code: varchar('item_code', { length: 255 }).notNull(),
    item_name: varchar('item_name', { length: 200 }).notNull(),
    item_type: varchar('item_type', { length: 30 }).notNull(),
    diet_no: int('diet_no'), // TDD Master Setup §2 / Loading Sheet row 65: Diet number 1 to 14
    feed_form: varchar('feed_form', { length: 10 }), // BULK | BAGGED; feed items only (12 Oct)
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    sub_category: varchar('sub_category', { length: 100 }), // Legacy text sub_category field
    uom_primary: varchar('uom_primary', { length: 20 }).notNull(),
    uom_secondary: varchar('uom_secondary', { length: 20 }),
    uom_conversion_factor: decimal('uom_conversion_factor', {
      precision: 18,
      scale: 6,
    }),
    valuation_method: varchar('valuation_method', { length: 20 }),
    // Drives gl_posting_setup's posting_group lookup dimension (Phase 14). Not assumed
    // identical to item_type even though the spec's value list overlaps heavily with it —
    // defaulted from item_type at create time, but independently overridable.
    posting_group: varchar('posting_group', { length: 30 }),
    standard_cost: decimal('standard_cost', { precision: 18, scale: 6 }),
    is_lot_tracked: boolean('is_lot_tracked').default(false).notNull(),
    is_serial_tracked: boolean('is_serial_tracked').default(false).notNull(),
    // Lot/serial number series for this item's tracking numbers — separate from item_code's
    // own 'ITEM' series (item.service.ts). References noSeries.id.
    tracking_series_id: varchar('tracking_series_id', {
      length: 36,
    }).references(() => noSeries.id, { onDelete: 'set null' }),
    is_biological_asset: boolean('is_biological_asset')
      .default(false)
      .notNull(),
    is_biological_costing_method: varchar('is_biological_costing_method', {
      length: 30,
    }),
    // TDD Item Card "Bio Asset Costing" tab (0228). How this item's animals are costed; read only when is_biological_asset.
    bio_costing_method: varchar('bio_costing_method', { length: 20 }), // AMORTIZATION, FAIR_VALUE
    bio_gender: char('bio_gender', { length: 1 }), // F, M: drives where the residual applies
    bio_start_age_weeks: int('bio_start_age_weeks'),
    bio_start_age_days: int('bio_start_age_days'),
    bio_useful_life_months: int('bio_useful_life_months'),
    bio_residual_rule: varchar('bio_residual_rule', { length: 20 }), // NONE, FIXED, WEIGHT_X_PRICE
    bio_residual_fixed_amount: decimal('bio_residual_fixed_amount', {
      precision: 18,
      scale: 4,
    }),
    bio_residual_weight_kg: decimal('bio_residual_weight_kg', {
      precision: 10,
      scale: 3,
    }),
    bio_residual_price_per_kg: decimal('bio_residual_price_per_kg', {
      precision: 18,
      scale: 6,
    }),
    bio_run_frequency: varchar('bio_run_frequency', { length: 10 }), // WEEKLY, MONTHLY, QUARTERLY, YEARLY
    bio_day_basis: varchar('bio_day_basis', { length: 20 }), // FREQUENCY_DAYS, ACTUAL
    bio_auto_post: boolean('bio_auto_post').default(false).notNull(),
    bio_acquisition_gl_id: varchar('bio_acquisition_gl_id', { length: 36 }),
    bio_accum_amort_gl_id: varchar('bio_accum_amort_gl_id', { length: 36 }),
    bio_amort_expense_gl_id: varchar('bio_amort_expense_gl_id', { length: 36 }),
    bio_fv_gain_loss_gl_id: varchar('bio_fv_gain_loss_gl_id', { length: 36 }),
    // A fair value LOSS goes here when set (the COA splits "FV Gain - Weaners" from "FV Loss - Weaners"); unset, the loss goes to bio_fv_gain_loss_gl_id too.
    bio_fv_loss_gl_id: varchar('bio_fv_loss_gl_id', { length: 36 }),
    // 0270: a per-animal fair value adjustment posts here when set, so cost (bio_acquisition_gl_id) and fair value stay apart (BBP-2 S.NO.1, S.NO.5).
    bio_fv_adjustment_gl_id: varchar('bio_fv_adjustment_gl_id', { length: 36 }),
    bio_writeoff_gl_id: varchar('bio_writeoff_gl_id', { length: 36 }),
    // 0250: the Posting Group this item takes its accounts from (kind BIOLOGICAL for an animal item, INVENTORY for stock). The accounts above are kept in step with it.
    posting_group_id: varchar('posting_group_id', { length: 36 }),
    // The date costing should start for this item (0229): the scheduler never catches up before it, as a profile's effective_from did.
    bio_effective_from: date('bio_effective_from', { mode: 'string' }),
    is_inventoriable: boolean('is_inventoriable').default(true).notNull(),
    // Incoming QC (0239): a received quantity is not written to the Inventory Ledger until its QC inspection is completed and accepted.
    is_qc_required: boolean('is_qc_required').default(false).notNull(),
    // How many dated rounds an inspection of this item has (0263): 1 = one check, as before; the semen item's 5 = collection day + 4 days.
    qc_rounds: int('qc_rounds').default(1).notNull(),
    // A semen item (0266): only these are offered for a semen collection, a semen request and a breeding line's semen item.
    is_semen: boolean('is_semen').default(false).notNull(),
    min_stock_level: decimal('min_stock_level', { precision: 18, scale: 4 }),
    max_stock_level: decimal('max_stock_level', { precision: 18, scale: 4 }),
    reorder_level: decimal('reorder_level', { precision: 18, scale: 4 }),
    lead_time_days: int('lead_time_days'),
    shelf_life_days: int('shelf_life_days'),
    storage_temp_min: decimal('storage_temp_min', { precision: 6, scale: 2 }),
    storage_temp_max: decimal('storage_temp_max', { precision: 6, scale: 2 }),
    // Mandatory for MEDICINE/VACCINE per spec — AnimalService.dispose() (Phase 12) blocks a
    // SLAUGHTERED disposal until today minus the animal's last logged administration date
    // (animal_medication_log) is >= withdrawal_days for every such item.
    withdrawal_days: int('withdrawal_days'),
    is_qr_enabled: boolean('is_qr_enabled').default(false).notNull(),
    qr_trigger_event: varchar('qr_trigger_event', { length: 30 }),
    item_image_url: varchar('item_image_url', { length: 500 }),
    // Master Template parity (P2) — GL posting accounts and a hold flag distinct from
    // is_active/status: a blocked item stays visible/historical but cannot be transacted.
    inventory_gl_account: varchar('inventory_gl_account', { length: 36 }),
    cogs_gl_account: varchar('cogs_gl_account', { length: 36 }),
    is_blocked: boolean('is_blocked').default(false).notNull(),
    item_template_id: varchar('item_template_id', { length: 36 }).references(
      () => itemTemplate.id,
      { onDelete: 'set null' },
    ),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => [
    uniqueIndex('uq_item_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.item_code,
    ),
    index('idx_item_master_item_template_id').on(table.item_template_id),
  ],
);

// The dated fair-value inputs of a biological item (0228): expected weight (CDM) and price per kg, optionally from an age and for one farm.
// The item-level home of what bio_costing_profile_rate holds for a profile.
export const itemFairValueRate = mysqlTable(
  'item_fair_value_rate',
  {
    rate_id: varchar('rate_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'cascade' }),
    farm_id: varchar('farm_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'restrict' },
    ), // null = every farm
    age_week_from: int('age_week_from').default(0).notNull(),
    effective_from: date('effective_from', { mode: 'string' }).notNull(),
    expected_weight_kg: decimal('expected_weight_kg', {
      precision: 10,
      scale: 3,
    }).notNull(),
    price_per_kg: decimal('price_per_kg', {
      precision: 18,
      scale: 6,
    }).notNull(),
    cdm_based: boolean('cdm_based').default(false).notNull(),
    costs_to_sell_pct: decimal('costs_to_sell_pct', { precision: 5, scale: 2 }),
    // 0269: CDM = live weight x dressing %. On a CDM-based rate with a dressing %, expected_weight_kg is the live weight and is converted; null = taken as typed.
    dressing_pct: decimal('dressing_pct', { precision: 5, scale: 2 }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    idxItem: index('idx_item_fair_value_rate_item').on(
      table.item_id,
      table.effective_from,
    ),
  }),
);

export const uomConversionMaster = mysqlTable(
  'uom_conversion_master',
  {
    conversion_id: varchar('conversion_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    // Nullable by design: no numbering convention has been supplied for this master
    // yet, so no no_series_master row exists for it. A code may be typed manually
    // today; the moment a series is configured, NumberSeriesService.resolveOptionalCode()
    // starts generating one with no further code change. Existing rows keep NULL.
    conversion_code: varchar('conversion_code', { length: 255 }),
    item_id: varchar('item_id', { length: 36 }).references(
      () => itemMaster.item_id,
      { onDelete: 'cascade' },
    ),
    from_uom: varchar('from_uom', { length: 20 }).notNull(),
    to_uom: varchar('to_uom', { length: 20 }).notNull(),
    conversion_factor: decimal('conversion_factor', {
      precision: 18,
      scale: 8,
    }).notNull(),
    effective_from: date('effective_from', { mode: 'string' }).notNull(),
    effective_to: date('effective_to', { mode: 'string' }),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_uom_conversion_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.conversion_code,
    ),
  ],
);

export const itemAttributeMaster = mysqlTable(
  'item_attribute_master',
  {
    attribute_id: varchar('attribute_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'cascade' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'cascade' },
    ),
    attribute_code: varchar('attribute_code', { length: 255 }).notNull(),
    attribute_name: varchar('attribute_name', { length: 100 }).notNull(),
    // Not on the form since 2026-09-21 (client review) — defaults to NUMBER so
    // existing NOT NULL rows and any direct insert still get a valid value.
    // BOOLEAN/LIST were already dead per the comment above; STRING is the old
    // name for TEXT.
    data_type: varchar('data_type', { length: 20 }).default('NUMBER').notNull(), // STRING, NUMBER, BOOLEAN, LIST
    list_values: json('list_values'),
    // Free text, superseded on the form by uom_id below (2026-09-21) but kept —
    // some existing rows carry a unit symbol this doesn't have a UOM master row
    // for yet (e.g. a bespoke "PCT").
    unit: varchar('unit', { length: 20 }),
    // Client review, 2026-09-21: replaces the Data Type/Unit pair on the form
    // with a UOM picker + an optional default/example value. Both are purely
    // informational — nothing computes against them, same as unit/data_type
    // never did; the per-item value is still typed on the Item form.
    uom_id: varchar('uom_id', { length: 36 }).references(
      () => uomMaster.uom_id,
      { onDelete: 'restrict' },
    ),
    default_value: decimal('default_value', { precision: 18, scale: 4 }),
    is_mandatory: boolean('is_mandatory').default(false).notNull(),
    affects_costing: boolean('affects_costing').default(false).notNull(),
    is_variant: boolean('is_variant').default(false).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_item_attribute_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.attribute_code,
    ),
  ],
);

export const itemAttributeValues = mysqlTable(
  'item_attribute_values',
  {
    value_id: varchar('value_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'cascade' }),
    attribute_id: varchar('attribute_id', { length: 36 }).notNull(),
    attribute_value: text('attribute_value').notNull(),
  },
  (table) => ({
    attributeFk: foreignKey({
      columns: [table.attribute_id],
      foreignColumns: [itemAttributeMaster.attribute_id],
      name: 'item_attr_vals_attr_id_fk',
    }).onDelete('restrict'),
  }),
);

export const speciesMaster = mysqlTable(
  'species_master',
  {
    species_id: varchar('species_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    species_code: varchar('species_code', { length: 255 }).notNull(),
    species_name: varchar('species_name', { length: 100 }).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_species_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.species_code,
    ),
  ],
);

export const breedMaster = mysqlTable('breed_master', {
  breed_id: varchar('breed_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 }),
  nob_id: varchar('nob_id', { length: 36 })
    .notNull()
    .references(() => nobMaster.nob_id, { onDelete: 'restrict' }),
  lob_id: varchar('lob_id', { length: 36 }).references(() => lobMaster.lob_id, {
    onDelete: 'restrict',
  }),
  breed_code: varchar('breed_code', { length: 255 }).notNull(),
  breed_name: varchar('breed_name', { length: 100 }).notNull(),
  species_id: varchar('species_id', { length: 36 }).references(
    () => speciesMaster.species_id,
    { onDelete: 'restrict' },
  ),
  species: varchar('species', { length: 100 }), // Legacy text field (nullable now)
  breed_type: varchar('breed_type', { length: 50 }).notNull(), // BROILER/LAYER/BREEDER/DUAL_PURPOSE/DAIRY/BEEF/TREE/FISH
  avg_growth_rate_g_day: decimal('avg_growth_rate_g_day', {
    precision: 10,
    scale: 4,
  }),
  avg_fcr: decimal('avg_fcr', { precision: 8, scale: 4 }),
  avg_mortality_pct: decimal('avg_mortality_pct', { precision: 6, scale: 2 }),
  avg_lay_rate_pct: decimal('avg_lay_rate_pct', { precision: 6, scale: 2 }),
  incubation_days: int('incubation_days'),
  gestation_days: int('gestation_days'),
  avg_litter_size: decimal('avg_litter_size', { precision: 6, scale: 2 }),
  mature_age_months: int('mature_age_months'),
  productive_life_months: int('productive_life_months'),
  premature_years: decimal('premature_years', { precision: 5, scale: 2 }),
  avg_yield_per_unit: decimal('avg_yield_per_unit', {
    precision: 10,
    scale: 4,
  }),
  // Piggery-specific fields below — nullable/additive, unused by non-piggery breeds.
  lactation_days: int('lactation_days'),
  residual_value_pct: decimal('residual_value_pct', { precision: 5, scale: 2 }),
  productive_life_cycles: int('productive_life_cycles'),
  avg_litter_size_born: decimal('avg_litter_size_born', {
    precision: 6,
    scale: 2,
  }),
  avg_litter_size_weaned: decimal('avg_litter_size_weaned', {
    precision: 6,
    scale: 2,
  }),
  avg_weaning_weight_kg: decimal('avg_weaning_weight_kg', {
    precision: 6,
    scale: 3,
  }),
  farrowing_rate_pct: decimal('farrowing_rate_pct', { precision: 5, scale: 2 }),
  boar_doses_per_week: decimal('boar_doses_per_week', {
    precision: 5,
    scale: 2,
  }),
  boar_productive_life_months: int('boar_productive_life_months'),
  age_labels: json('age_labels'),
  description: text('description'),
  // Master Template parity (P2) — a hold flag distinct from is_active/status.
  is_blocked: boolean('is_blocked').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
  status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
  created_by: varchar('created_by', { length: 36 }),
  updated_by: varchar('updated_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  deleted_at: timestamp('deleted_at', { mode: 'string' }),
  extension_config: json('extension_config'),
});

export const operationalAreaMaster = mysqlTable('operational_area_master', {
  area_id: varchar('area_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
  farm_id: varchar('farm_id', { length: 36 }).references(
    () => locationMaster.location_id,
    { onDelete: 'restrict' },
  ),
  nob_id: varchar('nob_id', { length: 36 })
    .notNull()
    .references(() => nobMaster.nob_id, { onDelete: 'restrict' }),
  lob_id: varchar('lob_id', { length: 36 })
    .notNull()
    .references(() => lobMaster.lob_id, { onDelete: 'restrict' }),
  area_code: varchar('area_code', { length: 50 }).notNull(),
  area_name: varchar('area_name', { length: 150 }).notNull(),
  description: text('description'),
  preseed_source: varchar('preseed_source', { length: 50 })
    .default('TENANT')
    .notNull(), // TENANT, COMPANY, NONE
  is_active: boolean('is_active').default(true).notNull(),
  status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
  created_by: varchar('created_by', { length: 36 }),
  updated_by: varchar('updated_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  deleted_at: timestamp('deleted_at', { mode: 'string' }),
  extension_config: json('extension_config'),
});

export const userOperationalAreaAssignment = mysqlTable(
  'user_operational_area_assignment',
  {
    assignment_id: varchar('assignment_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    user_id: varchar('user_id', { length: 36 })
      .notNull()
      .references(() => userMaster.user_id, { onDelete: 'cascade' }),
    area_id: varchar('area_id', { length: 36 })
      .notNull()
      .references(() => operationalAreaMaster.area_id, { onDelete: 'cascade' }),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    is_primary: boolean('is_primary').default(true).notNull(),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
);

// User-maintainable location classifications. The code is semantic (FARM,
// SHED, PEN, ...); code_prefix controls the immutable sequential identity of
// locations created with that classification (FARM-001, SHED-001, ...).
export const locationTypeMaster = mysqlTable(
  'location_type_master',
  {
    location_type_id: varchar('location_type_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }), // null = tenant-wide
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    type_code: varchar('type_code', { length: 255 }).notNull(),
    type_name: varchar('type_name', { length: 100 }).notNull(),
    code_prefix: varchar('code_prefix', { length: 20 }).notNull(),
    allowed_parent_types: json('allowed_parent_types')
      .$type<string[]>()
      .notNull(),
    is_system: boolean('is_system').default(false).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_location_type_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.type_code,
    ),
    uqLocationTypeCode: uniqueIndex('uq_location_type_tenant_company_code').on(
      table.tenant_id,
      table.company_id,
      table.type_code,
    ),
  }),
);

export const locationMaster = mysqlTable(
  'location_master',
  {
    location_id: varchar('location_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    // Compatibility ancestry for operational modules that still use the legacy
    // Farm/Shed/Warehouse tables. parent_location_id is the canonical hierarchy.
    farm_id: varchar('farm_id', { length: 36 }),
    shed_id: varchar('shed_id', { length: 36 }),
    warehouse_id: varchar('warehouse_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'restrict' },
    ),
    location_code: varchar('location_code', { length: 255 }).notNull(),
    location_name: varchar('location_name', { length: 200 }).notNull(),
    location_address: varchar('location_address', { length: 500 }),
    location_level: int('location_level').notNull(),
    location_type: varchar('location_type', { length: 50 }).notNull(), // FARM, SHED, AREA, SECTION, PEN, SILO etc.
    parent_location_id: varchar('parent_location_id', { length: 36 }),
    area_size: decimal('area_size', { precision: 18, scale: 4 }),
    area_unit: varchar('area_unit', { length: 10 }),
    max_capacity: decimal('max_capacity', { precision: 18, scale: 4 }),
    capacity_uom: varchar('capacity_uom', { length: 20 }),
    current_count: decimal('current_count', { precision: 18, scale: 4 })
      .default('0.00')
      .notNull(),
    gps_latitude: decimal('gps_latitude', { precision: 10, scale: 8 }),
    gps_longitude: decimal('gps_longitude', { precision: 11, scale: 8 }),
    storage_type: varchar('storage_type', { length: 30 }),
    // The silo or store's own name-number, as the Location Master templates carry
    // it: MULTIPLIER writes MGH1 against each grower house, Porta writes PSL FS -
    // 01 and STORE. storage_type says which kind it is; this says which one.
    storage_name: varchar('storage_name', { length: 100 }),
    // Whether feed is delivered to this location in bags rather than blown into a
    // silo. Both templates carry it per location, and the breed lifecycle sheets
    // read it: a stage's feed is "bagged" at MFH and "Bulk" at MSL.
    feed_in_bags: boolean('feed_in_bags'),
    is_quarantine_zone: boolean('is_quarantine_zone').default(false).notNull(),
    // Maximum feed capacity of this Silo, always stored in KG. Required when
    // location_type = SILO. The client enters it in either KG or TON
    // (silo_capacity_uom); the service converts TON to KG on write so every
    // stock comparison stays in one unit.
    silo_capacity_kg: decimal('silo_capacity_kg', { precision: 12, scale: 2 }),
    // The unit silo_capacity_kg was entered in: 'KG' or 'TON'. Display only —
    // the stored number is canonical KG either way. Required when
    // location_type = SILO.
    silo_capacity_uom: varchar('silo_capacity_uom', { length: 10 }),
    // Which silos a SHED draws its feed from lives in silo_shed_link, not here.
    // A feed_silo_id column stood here until 0115: it made "a shed has exactly
    // one silo" structurally true, which stopped being the rule once a shed could
    // draw one feed item per silo (spec D7, D9).
    // Spec D3: Date to Refill = run-down - buffer days; Required On = refill -
    // lead time. Per farm because delivery distance is per farm. Read only on
    // FARM rows.
    feed_refill_buffer_days: int('feed_refill_buffer_days').default(2),
    feed_lead_time_days: int('feed_lead_time_days').default(2),
    // Alert when silo stock covers less than this many days of consumption. Required when location_type = SILO.
    silo_reorder_days: int('silo_reorder_days'),
    // Master Setup §1 rows 10 and 12 (spec D10): the single low feed level and
    // the high (over-stock) level of a SILO, in KG. Null = not checked.
    low_level_kg: decimal('low_level_kg', { precision: 12, scale: 2 }),
    high_level_kg: decimal('high_level_kg', { precision: 12, scale: 2 }),
    // MILL capacities are entered/displayed in TON but stored canonically in KG.
    // Nullable because these facts apply only when location_type = MILL.
    mill_daily_capacity_kg: decimal('mill_daily_capacity_kg', {
      precision: 14,
      scale: 2,
    }),
    mill_hourly_capacity_kg: decimal('mill_hourly_capacity_kg', {
      precision: 14,
      scale: 2,
    }),
    mill_bulk_daily_allocation_kg: decimal('mill_bulk_daily_allocation_kg', {
      precision: 14,
      scale: 2,
    }),
    mill_bagged_daily_allocation_kg: decimal(
      'mill_bagged_daily_allocation_kg',
      { precision: 14, scale: 2 },
    ),
    // BIN is the inventory-bearing child of a MILL. Capacity is canonical KG;
    // bin_feed_type is BULK or BAGGED and controls assignment compatibility.
    bin_capacity_kg: decimal('bin_capacity_kg', { precision: 14, scale: 2 }),
    bin_feed_type: varchar('bin_feed_type', { length: 10 }),
    // FARM rows only — feed requisition rounding and cycle (Requisition §1 rows
    // 27–28, checkpoints 22 and 27); defaults are the workbook's.
    feed_bulk_multiple_kg: int('feed_bulk_multiple_kg').default(3000),
    feed_bag_size_kg: int('feed_bag_size_kg').default(50),
    feed_truck_target_kg: int('feed_truck_target_kg').default(30000),
    feed_production_weekday: int('feed_production_weekday').default(0),
    // Mandatory empty days between batches at this location for biosecurity.
    downtime_days_required: int('downtime_days_required'),
    last_cleaned_date: date('last_cleaned_date', { mode: 'string' }),
    last_disinfected_date: date('last_disinfected_date', { mode: 'string' }),
    // The location's department — a Cost Centre Master row of type DEPARTMENT
    // (decisions, 1 Oct: "both users and locations reference that identity").
    // A Store requisition's sender department is read from here, never compared
    // as free text. Nullable and additive; migration is Task 12.
    department_id: varchar('department_id', { length: 36 }).references(
      () => costCenterMaster.cost_center_id,
      { onDelete: 'set null' },
    ),
    // The farm's (or mill's) own Cost Centre — decisions, 11 Oct: every inventory
    // journal line posted against a location under this FARM/MILL carries it.
    // Distinct from department_id (a DEPARTMENT-type identity). Nullable.
    cost_center_id: varchar('cost_center_id', { length: 36 }).references(
      () => costCenterMaster.cost_center_id,
      { onDelete: 'set null' },
    ),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_location_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.location_code,
    ),
    parentLocationFk: foreignKey({
      columns: [table.parent_location_id],
      foreignColumns: [table.location_id],
      name: 'loc_master_parent_loc_id_fk',
    }).onDelete('restrict'),
    farmFk: foreignKey({
      columns: [table.farm_id],
      foreignColumns: [locationMaster.location_id],
      name: 'loc_master_farm_id_fk',
    }).onDelete('restrict'),
    shedFk: foreignKey({
      columns: [table.shed_id],
      foreignColumns: [locationMaster.location_id],
      name: 'loc_master_shed_id_fk',
    }).onDelete('restrict'),
    uqLocationCode: uniqueIndex('uq_location_master_tenant_company_code').on(
      table.tenant_id,
      table.company_id,
      table.location_code,
    ),
  }),
);

// Silo <-> shed, many-to-many (spec D7). A row says "this shed may draw feed
// from this silo"; which silo a given posting uses is decided by the item the
// silo holds (D9), not by this table.
export const siloShedLink = mysqlTable(
  'silo_shed_link',
  {
    link_id: varchar('link_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    silo_id: varchar('silo_id', { length: 36 })
      .notNull()
      .references(() => locationMaster.location_id, { onDelete: 'cascade' }),
    shed_id: varchar('shed_id', { length: 36 })
      .notNull()
      .references(() => locationMaster.location_id, { onDelete: 'cascade' }),
    // Master r8: the dates this silo serves the shed. NULL on both = always.
    effective_from: date('effective_from', { mode: 'string' }),
    effective_to: date('effective_to', { mode: 'string' }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    uqSiloShed: uniqueIndex('uq_silo_shed_link').on(
      table.silo_id,
      table.shed_id,
    ),
    shedIdx: index('idx_silo_shed_link_shed').on(table.shed_id),
  }),
);

export const productionSlotMaster = mysqlTable(
  'production_slot_master',
  {
    slot_id: varchar('slot_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    slot_code: varchar('slot_code', { length: 50 }).notNull(),
    slot_name: varchar('slot_name', { length: 100 }).notNull(),
    start_time: time('start_time').notNull(),
    end_time: time('end_time').notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_prod_slot_scope_code').on(
      table.tenant_id,
      table.company_id,
      table.slot_code,
    ),
    companyIndex: index('idx_prod_slot_company').on(table.company_id),
  }),
);

export const binDietAssignment = mysqlTable(
  'bin_diet_assignment',
  {
    assignment_id: varchar('assignment_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    bin_location_id: varchar('bin_location_id', { length: 36 })
      .notNull()
      .references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    feed_item_id: varchar('feed_item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    production_date: date('production_date', { mode: 'string' }).notNull(),
    production_slot_id: varchar('production_slot_id', {
      length: 36,
    }).references(() => productionSlotMaster.slot_id, { onDelete: 'restrict' }),
    diet_priority: int('diet_priority').notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    uqBinDateSlot: uniqueIndex('uq_bin_diet_date_slot').on(
      table.bin_location_id,
      table.production_date,
      table.production_slot_id,
    ),
    companyDateIndex: index('idx_bin_diet_company_date').on(
      table.company_id,
      table.production_date,
    ),
    itemDateIndex: index('idx_bin_diet_item_date').on(
      table.feed_item_id,
      table.production_date,
    ),
  }),
);

/**
 * Mill Production Output (Rishi, 20 Oct; spec 2026-10-03 §4.2 step 1, R5): feed the mill produced into a loading BIN —
 * production date, BIN, the feed item assigned to that BIN for the date, KG. Posting puts the KG into the BIN's stock
 * at the item's standard cost (inventory ledger MILL_OUTPUT) and journals it through the MILL_OUTPUT GL mapping. No
 * raw-material consumption. Posted when saved; one row per output.
 */
export const millProductionOutput = mysqlTable(
  'mill_production_output',
  {
    output_id: varchar('output_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    output_no: varchar('output_no', { length: 30 }).notNull(),
    production_date: date('production_date', { mode: 'string' }).notNull(),
    mill_location_id: varchar('mill_location_id', { length: 36 })
      .notNull()
      .references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    bin_location_id: varchar('bin_location_id', { length: 36 })
      .notNull()
      .references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    assignment_id: varchar('assignment_id', { length: 36 }).references(
      () => binDietAssignment.assignment_id,
      { onDelete: 'restrict' },
    ),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    quantity_kg: decimal('quantity_kg', { precision: 18, scale: 4 }).notNull(),
    rate: decimal('rate', { precision: 18, scale: 6 }).notNull(),
    amount: decimal('amount', { precision: 18, scale: 4 }).notNull(),
    lot_no: varchar('lot_no', { length: 80 }),
    remarks: varchar('remarks', { length: 500 }),
    ledger_id: varchar('ledger_id', { length: 36 }),
    journal_id: varchar('journal_id', { length: 36 }),
    status: varchar('status', { length: 20 }).default('POSTED').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    uqCompanyNo: uniqueIndex('uq_mill_output_company_no').on(
      table.company_id,
      table.output_no,
    ),
    binDateIndex: index('idx_mill_output_bin_date').on(
      table.bin_location_id,
      table.production_date,
    ),
  }),
);

// ==========================================
// DRIZZLE SCHEMA RELATIONSHIPS
// ==========================================

export const companyMasterRelations = relations(
  companyMaster,
  ({ one, many }) => ({
    addresses: many(companyAddress),
    contacts: many(companyContacts),
    fiscal: one(companyFiscal, {
      fields: [companyMaster.company_id],
      references: [companyFiscal.company_id],
    }),
    modules: many(companyModules),
    users: many(userMaster),
    roles: many(roleMaster),
    languages: many(companyLanguageConfig),
    currencies: many(companyCurrencyConfig),
  }),
);

export const companyAddressRelations = relations(companyAddress, ({ one }) => ({
  company: one(companyMaster, {
    fields: [companyAddress.company_id],
    references: [companyMaster.company_id],
  }),
}));

export const companyContactsRelations = relations(
  companyContacts,
  ({ one }) => ({
    company: one(companyMaster, {
      fields: [companyContacts.company_id],
      references: [companyMaster.company_id],
    }),
  }),
);

export const companyFiscalRelations = relations(companyFiscal, ({ one }) => ({
  company: one(companyMaster, {
    fields: [companyFiscal.company_id],
    references: [companyMaster.company_id],
  }),
}));

export const companyModulesRelations = relations(companyModules, ({ one }) => ({
  company: one(companyMaster, {
    fields: [companyModules.company_id],
    references: [companyMaster.company_id],
  }),
}));

export const userMasterRelations = relations(userMaster, ({ one, many }) => ({
  company: one(companyMaster, {
    fields: [userMaster.company_id],
    references: [companyMaster.company_id],
  }),
  roleAssignments: many(userRoleAssignment),
}));

export const roleMasterRelations = relations(roleMaster, ({ one, many }) => ({
  company: one(companyMaster, {
    fields: [roleMaster.company_id],
    references: [companyMaster.company_id],
  }),
  permissions: many(rolePermissions),
  assignments: many(userRoleAssignment),
}));

export const rolePermissionsRelations = relations(
  rolePermissions,
  ({ one }) => ({
    role: one(roleMaster, {
      fields: [rolePermissions.role_id],
      references: [roleMaster.role_id],
    }),
  }),
);

export const userRoleAssignmentRelations = relations(
  userRoleAssignment,
  ({ one }) => ({
    user: one(userMaster, {
      fields: [userRoleAssignment.user_id],
      references: [userMaster.user_id],
    }),
    role: one(roleMaster, {
      fields: [userRoleAssignment.role_id],
      references: [roleMaster.role_id],
    }),
  }),
);

export const userCompanyAssignmentsRelations = relations(
  userCompanyAssignments,
  ({ one }) => ({
    user: one(userMaster, {
      fields: [userCompanyAssignments.user_id],
      references: [userMaster.user_id],
    }),
    company: one(companyMaster, {
      fields: [userCompanyAssignments.company_id],
      references: [companyMaster.company_id],
    }),
  }),
);

export const itemCategoryMasterRelations = relations(
  itemCategoryMaster,
  ({ one, many }) => ({
    parent: one(itemCategoryMaster, {
      fields: [itemCategoryMaster.parent_category_id],
      references: [itemCategoryMaster.category_id],
      relationName: 'parentCategory',
    }),
    items: many(itemMaster),
  }),
);

export const itemMasterRelations = relations(itemMaster, ({ one, many }) => ({
  nob: one(nobMaster, {
    fields: [itemMaster.nob_id],
    references: [nobMaster.nob_id],
  }),
  lob: one(lobMaster, {
    fields: [itemMaster.lob_id],
    references: [lobMaster.lob_id],
  }),
  category: one(itemCategoryMaster, {
    fields: [itemMaster.category_id],
    references: [itemCategoryMaster.category_id],
  }),
  template: one(itemTemplate, {
    fields: [itemMaster.item_template_id],
    references: [itemTemplate.id],
  }),
  trackingSeries: one(noSeries, {
    fields: [itemMaster.tracking_series_id],
    references: [noSeries.id],
  }),
  attributes: many(itemAttributeValues),
}));

export const noSeriesRelations = relations(noSeries, ({ many }) => ({
  templates: many(itemTemplate),
  trackedItems: many(itemMaster),
}));

export const itemTemplateRelations = relations(
  itemTemplate,
  ({ one, many }) => ({
    noSeries: one(noSeries, {
      fields: [itemTemplate.no_series_id],
      references: [noSeries.id],
    }),
    itemTrackingNoSeries: one(noSeries, {
      fields: [itemTemplate.item_tracking_no_series_id],
      references: [noSeries.id],
    }),
    items: many(itemMaster),
  }),
);

export const itemAttributeMasterRelations = relations(
  itemAttributeMaster,
  ({ many }) => ({
    values: many(itemAttributeValues),
  }),
);

export const itemAttributeValuesRelations = relations(
  itemAttributeValues,
  ({ one }) => ({
    item: one(itemMaster, {
      fields: [itemAttributeValues.item_id],
      references: [itemMaster.item_id],
    }),
    attribute: one(itemAttributeMaster, {
      fields: [itemAttributeValues.attribute_id],
      references: [itemAttributeMaster.attribute_id],
    }),
  }),
);

export const speciesMasterRelations = relations(speciesMaster, ({ many }) => ({
  breeds: many(breedMaster),
}));

export const breedMasterRelations = relations(breedMaster, ({ one }) => ({
  nob: one(nobMaster, {
    fields: [breedMaster.nob_id],
    references: [nobMaster.nob_id],
  }),
  lob: one(lobMaster, {
    fields: [breedMaster.lob_id],
    references: [lobMaster.lob_id],
  }),
  species: one(speciesMaster, {
    fields: [breedMaster.species_id],
    references: [speciesMaster.species_id],
  }),
}));

export const locationMasterRelations = relations(locationMaster, ({ one }) => ({
  nob: one(nobMaster, {
    fields: [locationMaster.nob_id],
    references: [nobMaster.nob_id],
  }),
  lob: one(lobMaster, {
    fields: [locationMaster.lob_id],
    references: [lobMaster.lob_id],
  }),
  warehouse: one(locationMaster, {
    fields: [locationMaster.warehouse_id],
    references: [locationMaster.location_id],
    relationName: 'location_warehouse',
  }),
  parent: one(locationMaster, {
    fields: [locationMaster.parent_location_id],
    references: [locationMaster.location_id],
    relationName: 'parentLocation',
  }),
}));

export const operationalAreaMasterRelations = relations(
  operationalAreaMaster,
  ({ one, many }) => ({
    company: one(companyMaster, {
      fields: [operationalAreaMaster.company_id],
      references: [companyMaster.company_id],
    }),
    farm: one(locationMaster, {
      fields: [operationalAreaMaster.farm_id],
      references: [locationMaster.location_id],
    }),
    nob: one(nobMaster, {
      fields: [operationalAreaMaster.nob_id],
      references: [nobMaster.nob_id],
    }),
    lob: one(lobMaster, {
      fields: [operationalAreaMaster.lob_id],
      references: [lobMaster.lob_id],
    }),
    userAssignments: many(userOperationalAreaAssignment),
    batches: many(batchHeader),
  }),
);

export const userOperationalAreaAssignmentRelations = relations(
  userOperationalAreaAssignment,
  ({ one }) => ({
    user: one(userMaster, {
      fields: [userOperationalAreaAssignment.user_id],
      references: [userMaster.user_id],
    }),
    operationalArea: one(operationalAreaMaster, {
      fields: [userOperationalAreaAssignment.area_id],
      references: [operationalAreaMaster.area_id],
    }),
    company: one(companyMaster, {
      fields: [userOperationalAreaAssignment.company_id],
      references: [companyMaster.company_id],
    }),
  }),
);

export const supplierMaster = mysqlTable(
  'supplier_master',
  {
    supplier_id: varchar('supplier_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    supplier_code: varchar('supplier_code', { length: 255 }).notNull(),
    supplier_name: varchar('supplier_name', { length: 150 }).notNull(),
    email: varchar('email', { length: 200 }),
    phone: varchar('phone', { length: 30 }),
    tax_number: varchar('tax_number', { length: 50 }),
    payment_terms: varchar('payment_terms', { length: 50 }), // e.g. COD, NET30
    address_line1: varchar('address_line1', { length: 255 }),
    city: varchar('city', { length: 100 }),
    state: varchar('state', { length: 100 }),
    country: varchar('country', { length: 100 }),
    pincode: varchar('pincode', { length: 20 }),
    // Piggery-specific fields below — nullable/additive, unused by generic suppliers.
    vendor_type: varchar('vendor_type', { length: 30 })
      .default('GENERAL')
      .notNull(), // ANIMAL_SUPPLIER, BREEDING_FARM, SEMEN_SUPPLIER, FEED_SUPPLIER, MEDICINE_SUPPLIER, EQUIPMENT_SUPPLIER, SERVICES, GENERAL
    is_approved: boolean('is_approved').default(false).notNull(),
    approved_by: varchar('approved_by', { length: 36 }).references(
      () => userMaster.user_id,
      { onDelete: 'restrict' },
    ),
    approved_at: timestamp('approved_at', { mode: 'string' }),
    health_cert_url: varchar('health_cert_url', { length: 500 }), // required for ANIMAL_SUPPLIER — checked at GRN post
    breeding_farm_code: varchar('breeding_farm_code', { length: 50 }), // required for ANIMAL_SUPPLIER / BREEDING_FARM
    // Ciphertext only — see encryption.service.ts. Never read back in plaintext over the API.
    bank_account_no_enc: text('bank_account_no_enc'),
    bank_ifsc: varchar('bank_ifsc', { length: 20 }),
    credit_limit: decimal('credit_limit', { precision: 18, scale: 4 }),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => [
    uniqueIndex('uq_supplier_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.supplier_code,
    ),
  ],
);

export const supplierMasterRelations = relations(supplierMaster, ({ one }) => ({
  company: one(companyMaster, {
    fields: [supplierMaster.company_id],
    references: [companyMaster.company_id],
  }),
}));

export const customerMaster = mysqlTable(
  'customer_master',
  {
    customer_id: varchar('customer_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    customer_code: varchar('customer_code', { length: 255 }).notNull(),
    customer_name: varchar('customer_name', { length: 150 }).notNull(),
    email: varchar('email', { length: 200 }),
    mobile: varchar('mobile', { length: 30 }).notNull(),
    tax_number: varchar('tax_number', { length: 50 }),
    credit_limit: decimal('credit_limit', { precision: 18, scale: 4 }),
    address_line1: varchar('address_line1', { length: 255 }),
    city: varchar('city', { length: 100 }),
    state: varchar('state', { length: 100 }),
    country: varchar('country', { length: 100 }),
    pincode: varchar('pincode', { length: 20 }),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => [
    uniqueIndex('uq_customer_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.customer_code,
    ),
  ],
);

export const customerMasterRelations = relations(customerMaster, ({ one }) => ({
  company: one(companyMaster, {
    fields: [customerMaster.company_id],
    references: [companyMaster.company_id],
  }),
}));

export const resourceMaster = mysqlTable(
  'resource_master',
  {
    resource_id: varchar('resource_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    resource_code: varchar('resource_code', { length: 255 }).notNull(),
    resource_name: varchar('resource_name', { length: 150 }).notNull(),
    resource_type: varchar('resource_type', { length: 30 }).notNull(), // LABOR, EQUIPMENT, VEHICLE
    nob_id: varchar('nob_id', { length: 36 }), // NOB scope (null = available across all NOBs)
    lob_id: varchar('lob_id', { length: 36 }), // LOB scope (null = not LOB-restricted)
    resource_sub_type: varchar('resource_sub_type', { length: 50 }), // PERMANENT/CONTRACT/DAILY (labor); OWNED/LEASED/RENTED (equipment)
    employee_id: varchar('employee_id', { length: 50 }), // HR employee ID (manpower resources only)
    designation: varchar('designation', { length: 100 }), // Job title (manpower resources only)
    capacity: decimal('capacity', { precision: 18, scale: 4 }),
    capacity_uom: varchar('capacity_uom', { length: 20 }),
    unit: varchar('unit', { length: 20 }),
    cost_rate: decimal('cost_rate', { precision: 18, scale: 4 }),
    asset_code: varchar('asset_code', { length: 50 }),
    asset_make: varchar('asset_make', { length: 100 }),
    asset_model: varchar('asset_model', { length: 100 }),
    asset_serial_no: varchar('asset_serial_no', { length: 100 }),
    purchase_date: date('purchase_date', { mode: 'string' }),
    warranty_expiry_date: date('warranty_expiry_date', { mode: 'string' }),
    maintenance_frequency_days: int('maintenance_frequency_days'),
    last_maintenance_date: date('last_maintenance_date', { mode: 'string' }),
    next_maintenance_date: date('next_maintenance_date', { mode: 'string' }),
    maintenance_cost_per_service: decimal('maintenance_cost_per_service', {
      precision: 18,
      scale: 4,
    }),
    maintenance_vendor: varchar('maintenance_vendor', { length: 200 }),
    // Master Template parity (P2).
    gl_cost_account: varchar('gl_cost_account', { length: 36 }),
    department: varchar('department', { length: 100 }),
    cost_element: varchar('cost_element', { length: 50 }),
    license_expiry: date('license_expiry', { mode: 'string' }),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_resource_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.resource_code,
    ),
    companyFk: foreignKey({
      columns: [table.company_id],
      foreignColumns: [companyMaster.company_id],
      name: 'res_master_company_id_fk',
    }).onDelete('restrict'),
    nobFk: foreignKey({
      columns: [table.nob_id],
      foreignColumns: [nobMaster.nob_id],
      name: 'res_master_nob_id_fk',
    }).onDelete('restrict'),
    lobFk: foreignKey({
      columns: [table.lob_id],
      foreignColumns: [lobMaster.lob_id],
      name: 'res_master_lob_id_fk',
    }).onDelete('restrict'),
  }),
);

export const resourceMaintenanceLog = mysqlTable(
  'resource_maintenance_log',
  {
    log_id: varchar('log_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull(),
    resource_id: varchar('resource_id', { length: 36 }).notNull(),
    maintenance_date: date('maintenance_date', { mode: 'string' }).notNull(),
    maintenance_type: varchar('maintenance_type', { length: 50 }).notNull(), // PREVENTIVE, BREAKDOWN
    description: text('description'),
    cost: decimal('cost', { precision: 18, scale: 4 }),
    performed_by: varchar('performed_by', { length: 100 }),
    status: varchar('status', { length: 20 }).default('COMPLETED').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    companyFk: foreignKey({
      columns: [table.company_id],
      foreignColumns: [companyMaster.company_id],
      name: 'res_maint_log_company_id_fk',
    }).onDelete('restrict'),
    resourceFk: foreignKey({
      columns: [table.resource_id],
      foreignColumns: [resourceMaster.resource_id],
      name: 'res_maint_log_res_id_fk',
    }).onDelete('cascade'),
  }),
);

export const resourceMasterRelations = relations(
  resourceMaster,
  ({ one, many }) => ({
    company: one(companyMaster, {
      fields: [resourceMaster.company_id],
      references: [companyMaster.company_id],
    }),
    maintenanceLogs: many(resourceMaintenanceLog),
  }),
);

export const resourceMaintenanceLogRelations = relations(
  resourceMaintenanceLog,
  ({ one }) => ({
    resource: one(resourceMaster, {
      fields: [resourceMaintenanceLog.resource_id],
      references: [resourceMaster.resource_id],
    }),
  }),
);

/**
 * The KPI vocabulary breed_lifecycle_stages.kpi_thresholds names its metrics
 * from, and the same words a scheduler_line's DESCRIPTIVE kpi_metric records
 * against — so a threshold and the daily entry it's meant to bound actually
 * match. Used to be a hardcoded array (KPI_METRICS in scheduler-header.dto.ts,
 * duplicated in three more places across the frontend) with no way for a
 * tenant to add one of their own; this is that array made into a real,
 * per-tenant-extensible master. is_system marks the rows every tenant starts
 * with (seeded from the old array) so they can't be renamed out from under
 * kpi_thresholds rows that already reference them, the same protection
 * REASON's own code carries.
 */
export const kpiMetricMaster = mysqlTable(
  'kpi_metric_master',
  {
    kpi_metric_id: varchar('kpi_metric_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    metric_code: varchar('metric_code', { length: 50 }).notNull(),
    metric_name: varchar('metric_name', { length: 150 }).notNull(),
    default_uom: varchar('default_uom', { length: 20 }),
    is_system: boolean('is_system').default(false).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_kpi_metric_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.metric_code,
    ),
  ],
);

export const reasonMaster = mysqlTable(
  'reason_master',
  {
    reason_id: varchar('reason_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    reason_code: varchar('reason_code', { length: 255 }).notNull(),
    reason_name: varchar('reason_name', { length: 150 }).notNull(),
    category: varchar('category', { length: 20 }).notNull(),
    // Reason Master Template (added to Master Templates/ 2026-09-21): column C,
    // "Sub-Category" — e.g. category MORTALITY breaks into Disease/Trauma/
    // Stillbirth/Starvation/Heart-Organ/DOA/Ration Pig/Euthanasia/Unknown/Other.
    // Free text, not a master of its own — the template gives no separate
    // sub-category catalog, just a value per row.
    sub_category: varchar('sub_category', { length: 50 }),
    applicable_stages: json('applicable_stages').$type<string[] | null>(),
    // Template column E, "Stage Filter" — the client's literal wording (e.g.
    // "LACTATION (piglet)", "SOW / GILT_REARING", "GROWER / SOW"). Several values
    // don't reduce cleanly to our stage_master codes: "SOW" names an animal type,
    // not a production stage, and has no equivalent here. applicable_stages holds
    // the best-effort subset of tokens that ARE real stage codes (used for actual
    // filtering); this column keeps the template's own text in full so nothing
    // is silently dropped or guessed.
    stage_filter_note: varchar('stage_filter_note', { length: 100 }),
    // Template column F, "Mandatory Comment" — distinct from mandatory_weight
    // below (ours, unrelated to the template): whether a free-text comment must
    // be captured when this reason is selected, e.g. MRT-021 "Other Mortality
    // (specify in comment)".
    mandatory_comment: boolean('mandatory_comment').default(false).notNull(),
    mandatory_weight: boolean('mandatory_weight').default(false).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_reason_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.reason_code,
    ),
  ],
);

/**
 * Named catalog of scheduler activities ("Morning Feed", "Booster Vaccine",
 * "Weekly Weigh") — so scheduler_line.activity_name is picked from a
 * consistent list instead of free text (which drifted: "Morning Feed" vs
 * "morning feed" vs "AM Feed" all meaning the same thing). company_id/nob_id/
 * lob_id are auto-resolved from the caller's workspace scope on create (see
 * masterScopeConditions/enforceMasterRequest) — null company_id means a
 * tenant-wide shared template, same convention as every other master here.
 */
export const activityMaster = mysqlTable(
  'activity_master',
  {
    activity_id: varchar('activity_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    activity_code: varchar('activity_code', { length: 50 }).notNull(),
    activity_name: varchar('activity_name', { length: 200 }).notNull(),
    line_type: varchar('line_type', { length: 20 }).notNull(), // CONSUMPTION, OUTPUT, DESCRIPTIVE, OVERHEAD, RESOURCE, TRANSFER
    description: text('description'),
    // Tier-2 smart defaults — pre-fill a new scheduler_line when this activity is
    // picked; the line itself stays fully editable afterward, same relationship
    // item_master already has to a consumption line's qty/rate.
    default_item_id: varchar('default_item_id', { length: 36 }).references(
      () => itemMaster.item_id,
      { onDelete: 'restrict' },
    ),
    default_resource_id: varchar('default_resource_id', {
      length: 36,
    }).references(() => resourceMaster.resource_id, { onDelete: 'restrict' }),
    default_occurrence: varchar('default_occurrence', { length: 10 }), // DAILY, WEEKLY, MONTHLY, ONCE, CUSTOM
    default_qty_basis: varchar('default_qty_basis', { length: 20 }), // PER_HEAD, TOTAL_BATCH
    default_output_basis: varchar('default_output_basis', { length: 20 }), // PER_SOW, PER_PEN, PER_BATCH
    default_kpi_metric: varchar('default_kpi_metric', { length: 50 }),
    default_capture_per: varchar('default_capture_per', { length: 20 }), // AVERAGE, TOTAL, PER_HEAD
    default_overhead_category: varchar('default_overhead_category', {
      length: 30,
    }),
    default_gl_account: varchar('default_gl_account', { length: 20 }),
    default_is_mandatory: boolean('default_is_mandatory')
      .default(false)
      .notNull(),
    default_lot_required: boolean('default_lot_required')
      .default(false)
      .notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_activity_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      sql`(coalesce(${table.lob_id}, ''))`,
      table.activity_code,
    ),
  ],
);

export const diseaseMaster = mysqlTable(
  'disease_master',
  {
    disease_id: varchar('disease_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    disease_code: varchar('disease_code', { length: 255 }).notNull(),
    disease_name: varchar('disease_name', { length: 150 }).notNull(),
    scientific_name: varchar('scientific_name', { length: 150 }),
    symptoms: text('symptoms'),
    treatment_guideline: text('treatment_guideline'),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => [
    uniqueIndex('uq_disease_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.disease_code,
    ),
  ],
);

export const diseaseMasterRelations = relations(diseaseMaster, ({ one }) => ({
  company: one(companyMaster, {
    fields: [diseaseMaster.company_id],
    references: [companyMaster.company_id],
  }),
}));

export const feedFormulaMaster = mysqlTable(
  'feed_formula_master',
  {
    formula_id: varchar('formula_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    formula_code: varchar('formula_code', { length: 255 }).notNull(),
    formula_name: varchar('formula_name', { length: 150 }).notNull(),
    target_item_id: varchar('target_item_id', { length: 36 }).notNull(),
    batch_size: decimal('batch_size', { precision: 18, scale: 4 }).notNull(),
    batch_unit: varchar('batch_unit', { length: 20 }).notNull(), // e.g. KG
    description: text('description'),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_feed_formula_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.formula_code,
    ),
    companyFk: foreignKey({
      columns: [table.company_id],
      foreignColumns: [companyMaster.company_id],
      name: 'feed_form_company_id_fk',
    }).onDelete('restrict'),
    targetItemFk: foreignKey({
      columns: [table.target_item_id],
      foreignColumns: [itemMaster.item_id],
      name: 'feed_form_target_item_id_fk',
    }).onDelete('restrict'),
  }),
);

export const feedFormulaIngredients = mysqlTable(
  'feed_formula_ingredients',
  {
    ingredient_id: varchar('ingredient_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    formula_id: varchar('formula_id', { length: 36 }).notNull(),
    item_id: varchar('item_id', { length: 36 }).notNull(), // raw ingredient item
    quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
    unit: varchar('unit', { length: 20 }).notNull(), // e.g. KG
    inclusion_pct: decimal('inclusion_pct', { precision: 6, scale: 2 }),
    loss_pct: decimal('loss_pct', { precision: 6, scale: 2 }),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    companyFk: foreignKey({
      columns: [table.company_id],
      foreignColumns: [companyMaster.company_id],
      name: 'feed_ingr_company_id_fk',
    }).onDelete('restrict'),
    formulaFk: foreignKey({
      columns: [table.formula_id],
      foreignColumns: [feedFormulaMaster.formula_id],
      name: 'feed_ingr_formula_id_fk',
    }).onDelete('cascade'),
    itemFk: foreignKey({
      columns: [table.item_id],
      foreignColumns: [itemMaster.item_id],
      name: 'feed_ingr_item_id_fk',
    }).onDelete('restrict'),
  }),
);

export const feedFormulaMasterRelations = relations(
  feedFormulaMaster,
  ({ one, many }) => ({
    company: one(companyMaster, {
      fields: [feedFormulaMaster.company_id],
      references: [companyMaster.company_id],
    }),
    targetItem: one(itemMaster, {
      fields: [feedFormulaMaster.target_item_id],
      references: [itemMaster.item_id],
    }),
    ingredients: many(feedFormulaIngredients),
  }),
);

export const feedFormulaIngredientsRelations = relations(
  feedFormulaIngredients,
  ({ one }) => ({
    company: one(companyMaster, {
      fields: [feedFormulaIngredients.company_id],
      references: [companyMaster.company_id],
    }),
    formula: one(feedFormulaMaster, {
      fields: [feedFormulaIngredients.formula_id],
      references: [feedFormulaMaster.formula_id],
    }),
    item: one(itemMaster, {
      fields: [feedFormulaIngredients.item_id],
      references: [itemMaster.item_id],
    }),
  }),
);

export const glAccountMaster = mysqlTable(
  'gl_account_master',
  {
    gl_account_id: varchar('gl_account_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    account_code: varchar('account_code', { length: 255 }).notNull(),
    account_name: varchar('account_name', { length: 150 }).notNull(),
    account_type: varchar('account_type', { length: 50 }).notNull(), // ASSET, LIABILITY, EQUITY, INCOME, EXPENSE
    parent_account_id: varchar('parent_account_id', { length: 36 }),
    is_sub_account: boolean('is_sub_account').default(false).notNull(),
    is_reconciliation: boolean('is_reconciliation').default(false).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_gl_account_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.account_code,
    ),
    companyFk: foreignKey({
      columns: [table.company_id],
      foreignColumns: [companyMaster.company_id],
      name: 'gl_account_company_id_fk',
    }).onDelete('restrict'),
    parentAccountFk: foreignKey({
      columns: [table.parent_account_id],
      foreignColumns: [table.gl_account_id],
      name: 'gl_account_parent_id_fk',
    }).onDelete('restrict'),
    uqAccountCode: uniqueIndex('uq_gl_account_master_tenant_company_code').on(
      table.tenant_id,
      table.company_id,
      table.account_code,
    ),
  }),
);

export const glAccountMasterRelations = relations(
  glAccountMaster,
  ({ one, many }) => ({
    company: one(companyMaster, {
      fields: [glAccountMaster.company_id],
      references: [companyMaster.company_id],
    }),
    parentAccount: one(glAccountMaster, {
      fields: [glAccountMaster.parent_account_id],
      references: [glAccountMaster.gl_account_id],
      relationName: 'gl_account_hierarchy',
    }),
    subAccounts: many(glAccountMaster, {
      relationName: 'gl_account_hierarchy',
    }),
  }),
);

export const glMappingMaster = mysqlTable(
  'gl_mapping_master',
  {
    mapping_id: varchar('mapping_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    // Nullable by design: no numbering convention has been supplied for this master
    // yet, so no no_series_master row exists for it. A code may be typed manually
    // today; the moment a series is configured, NumberSeriesService.resolveOptionalCode()
    // starts generating one with no further code change. Existing rows keep NULL.
    mapping_code: varchar('mapping_code', { length: 255 }),
    item_category_id: varchar('item_category_id', { length: 36 }),
    // Additive lookup-key dimensions — the spec's full 6-dimensional gl_posting_setup model
    // (nob_id, lob_id, stage_id, transaction_type, posting_group/item_category, valuation_method).
    // NULL on any of these means "wildcard" — existing mappings created before this phase have
    // all five NULL and keep matching exactly what they matched before.
    nob_id: varchar('nob_id', { length: 36 }),
    lob_id: varchar('lob_id', { length: 36 }),
    stage_id: varchar('stage_id', { length: 36 }), // 6th dimension: production stage (NULL = any stage)
    valuation_method: varchar('valuation_method', { length: 30 }),
    // 0232: the Inventory Ledger entry type this mapping applies to (POSITIVE, NEGATIVE, TRANSFER, OVERHEAD, DESCRIPTIVE). NULL = any entry type, a
    // wildcard like the dimensions above, so a mapping created before this column existed matches exactly what it matched before.
    entry_type: varchar('entry_type', { length: 20 }),
    transaction_type: varchar('transaction_type', { length: 50 }).notNull(), // a new mapping uses an Inventory Ledger transaction type (INVENTORY_TRANSACTION_TYPES); older rows hold PURCHASE ... and the MORTALITY, variance and BIO_* types the batch and animal postings look up by name
    debit_gl_account_id: varchar('debit_gl_account_id', { length: 36 }),
    credit_gl_account_id: varchar('credit_gl_account_id', { length: 36 }),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    companyFk: foreignKey({
      columns: [table.company_id],
      foreignColumns: [companyMaster.company_id],
      name: 'gl_map_company_id_fk',
    }).onDelete('restrict'),
    categoryFk: foreignKey({
      columns: [table.item_category_id],
      foreignColumns: [itemCategoryMaster.category_id],
      name: 'gl_map_category_id_fk',
    }).onDelete('restrict'),
    nobFk: foreignKey({
      columns: [table.nob_id],
      foreignColumns: [nobMaster.nob_id],
      name: 'gl_map_nob_id_fk',
    }).onDelete('restrict'),
    lobFk: foreignKey({
      columns: [table.lob_id],
      foreignColumns: [lobMaster.lob_id],
      name: 'gl_map_lob_id_fk',
    }).onDelete('restrict'),
    stageFk: foreignKey({
      columns: [table.stage_id],
      foreignColumns: [stageMaster.stage_id],
      name: 'gl_map_stage_id_fk',
    }).onDelete('restrict'),
    valuationMethodFk: foreignKey({
      columns: [table.valuation_method],
      foreignColumns: [costingMethodConfig.method_code],
      name: 'gl_map_valuation_method_fk',
    }).onDelete('restrict'),
    debitGlFk: foreignKey({
      columns: [table.debit_gl_account_id],
      foreignColumns: [glAccountMaster.gl_account_id],
      name: 'gl_map_debit_gl_id_fk',
    }).onDelete('restrict'),
    creditGlFk: foreignKey({
      columns: [table.credit_gl_account_id],
      foreignColumns: [glAccountMaster.gl_account_id],
      name: 'gl_map_credit_gl_id_fk',
    }).onDelete('restrict'),
    scopeCode: uniqueIndex('uq_gl_mapping_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.mapping_code,
    ),
  }),
);

export const glMappingMasterRelations = relations(
  glMappingMaster,
  ({ one }) => ({
    company: one(companyMaster, {
      fields: [glMappingMaster.company_id],
      references: [companyMaster.company_id],
    }),
    itemCategory: one(itemCategoryMaster, {
      fields: [glMappingMaster.item_category_id],
      references: [itemCategoryMaster.category_id],
    }),
    debitGlAccount: one(glAccountMaster, {
      fields: [glMappingMaster.debit_gl_account_id],
      references: [glAccountMaster.gl_account_id],
      relationName: 'debit_gl_relation',
    }),
    creditGlAccount: one(glAccountMaster, {
      fields: [glMappingMaster.credit_gl_account_id],
      references: [glAccountMaster.gl_account_id],
      relationName: 'credit_gl_relation',
    }),
  }),
);

export const costCenterMaster = mysqlTable(
  'cost_center_master',
  {
    cost_center_id: varchar('cost_center_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    cost_center_code: varchar('cost_center_code', { length: 255 }).notNull(),
    cost_center_name: varchar('cost_center_name', { length: 150 }).notNull(),
    cost_center_type: varchar('cost_center_type', { length: 50 }).notNull(), // DEPARTMENT, FARM, WAREHOUSE, PROJECT, OTHER
    parent_cost_center_id: varchar('parent_cost_center_id', { length: 36 }),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_cost_center_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.cost_center_code,
    ),
    companyFk: foreignKey({
      columns: [table.company_id],
      foreignColumns: [companyMaster.company_id],
      name: 'cost_center_company_id_fk',
    }).onDelete('restrict'),
    parentCostCenterFk: foreignKey({
      columns: [table.parent_cost_center_id],
      foreignColumns: [table.cost_center_id],
      name: 'cost_center_parent_id_fk',
    }).onDelete('restrict'),
    uqCostCenterCode: uniqueIndex(
      'uq_cost_center_master_tenant_company_code',
    ).on(table.tenant_id, table.company_id, table.cost_center_code),
  }),
);

export const costCenterMasterRelations = relations(
  costCenterMaster,
  ({ one, many }) => ({
    company: one(companyMaster, {
      fields: [costCenterMaster.company_id],
      references: [companyMaster.company_id],
    }),
    parentCostCenter: one(costCenterMaster, {
      fields: [costCenterMaster.parent_cost_center_id],
      references: [costCenterMaster.cost_center_id],
      relationName: 'cost_center_hierarchy',
    }),
    subCostCenters: many(costCenterMaster, {
      relationName: 'cost_center_hierarchy',
    }),
  }),
);

// ==========================================
// 10. FINANCE ENGINE (Phase 4)
// ==========================================

export const journalHeader = mysqlTable(
  'journal_header',
  {
    journal_id: varchar('journal_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    journal_no: varchar('journal_no', { length: 50 }).notNull(),
    posting_date: date('posting_date', { mode: 'string' }).notNull(),
    source: varchar('source', { length: 10 }).notNull(), // MANUAL, SYSTEM
    source_document_type: varchar('source_document_type', { length: 30 }),
    source_document_no: varchar('source_document_no', { length: 50 }),
    source_ledger_id: varchar('source_ledger_id', { length: 36 }).references(
      () => inventoryLedger.ledger_id,
      { onDelete: 'restrict' },
    ),
    description: text('description'),
    status: varchar('status', { length: 20 }).default('DRAFT').notNull(), // DRAFT, POSTED, CANCELLED
    total_debit: decimal('total_debit', { precision: 18, scale: 4 })
      .default('0.0000')
      .notNull(),
    total_credit: decimal('total_credit', { precision: 18, scale: 4 })
      .default('0.0000')
      .notNull(),
    posted_at: timestamp('posted_at', { mode: 'string' }),
    posted_by: varchar('posted_by', { length: 36 }),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    // Defense in depth alongside the row-locked generator in journal.service.ts —
    // a duplicate journal_no under concurrent inserts fails loudly instead of
    // silently corrupting the document sequence.
    uniqueIndex('uq_journal_header_tenant_company_no').on(
      table.tenant_id,
      table.company_id,
      table.journal_no,
    ),
  ],
);

export const journalLine = mysqlTable('journal_line', {
  line_id: varchar('line_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  journal_id: varchar('journal_id', { length: 36 })
    .notNull()
    .references(() => journalHeader.journal_id, { onDelete: 'cascade' }),
  line_no: int('line_no').notNull(),
  gl_account_id: varchar('gl_account_id', { length: 36 })
    .notNull()
    .references(() => glAccountMaster.gl_account_id, { onDelete: 'restrict' }),
  cost_center_id: varchar('cost_center_id', { length: 36 }).references(
    () => costCenterMaster.cost_center_id,
    { onDelete: 'restrict' },
  ),
  debit_amount: decimal('debit_amount', { precision: 18, scale: 4 })
    .default('0.0000')
    .notNull(),
  credit_amount: decimal('credit_amount', { precision: 18, scale: 4 })
    .default('0.0000')
    .notNull(),
  description: varchar('description', { length: 500 }),
  nob_id: varchar('nob_id', { length: 36 }).references(() => nobMaster.nob_id, {
    onDelete: 'restrict',
  }),
  lob_id: varchar('lob_id', { length: 36 }).references(() => lobMaster.lob_id, {
    onDelete: 'restrict',
  }),
});

export const journalHeaderRelations = relations(
  journalHeader,
  ({ one, many }) => ({
    company: one(companyMaster, {
      fields: [journalHeader.company_id],
      references: [companyMaster.company_id],
    }),
    sourceLedger: one(inventoryLedger, {
      fields: [journalHeader.source_ledger_id],
      references: [inventoryLedger.ledger_id],
    }),
    lines: many(journalLine),
  }),
);

export const journalLineRelations = relations(journalLine, ({ one }) => ({
  journal: one(journalHeader, {
    fields: [journalLine.journal_id],
    references: [journalHeader.journal_id],
  }),
  glAccount: one(glAccountMaster, {
    fields: [journalLine.gl_account_id],
    references: [glAccountMaster.gl_account_id],
  }),
  costCenter: one(costCenterMaster, {
    fields: [journalLine.cost_center_id],
    references: [costCenterMaster.cost_center_id],
  }),
}));

// Expense Voucher and Expense share one table, told apart by doc_type. An EXPENSE_VOUCHER is only recorded
// and listed — it never touches the ledger (Arun, 15 Oct). An EXPENSE posts a
// balanced journal (Dr expense account, Cr payment/petty-cash account) when it is created, and keeps its journal_id.
export const expenseDocument = mysqlTable(
  'expense_document',
  {
    expense_id: varchar('expense_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    doc_type: varchar('doc_type', { length: 20 }).notNull(), // EXPENSE_VOUCHER, EXPENSE
    document_no: varchar('document_no', { length: 30 }).notNull(),
    posting_date: date('posting_date', { mode: 'string' }).notNull(),
    payee: varchar('payee', { length: 200 }),
    description: text('description'),
    amount: decimal('amount', { precision: 18, scale: 4 }).notNull(),
    expense_gl_account_id: varchar('expense_gl_account_id', {
      length: 36,
    }).references(() => glAccountMaster.gl_account_id, {
      onDelete: 'restrict',
    }),
    payment_gl_account_id: varchar('payment_gl_account_id', {
      length: 36,
    }).references(() => glAccountMaster.gl_account_id, {
      onDelete: 'restrict',
    }),
    cost_center_id: varchar('cost_center_id', { length: 36 }).references(
      () => costCenterMaster.cost_center_id,
      { onDelete: 'restrict' },
    ),
    // The manager's voucher entry format (15 Oct): Voucher Type and Balance Account Type default to GL. expense_gl_account_id
    // is the Balance Account No.; payment_gl_account_id is the account the money moves through. Location is the farm,
    // Sub-Location the shed. amount is signed: negative = payment, positive = receipt.
    voucher_type: varchar('voucher_type', { length: 10 })
      .default('GL')
      .notNull(),
    balance_account_type: varchar('balance_account_type', { length: 10 })
      .default('GL')
      .notNull(),
    location_id: varchar('location_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'restrict' },
    ),
    sub_location_id: varchar('sub_location_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'restrict' },
    ),
    remarks: text('remarks'),
    journal_id: varchar('journal_id', { length: 36 }).references(
      () => journalHeader.journal_id,
      { onDelete: 'restrict' },
    ),
    status: varchar('status', { length: 20 }).default('RECORDED').notNull(), // RECORDED (voucher), POSTED (expense, petty cash)
    trip_id: varchar('trip_id', { length: 36 }), // 0271: the logistics trip a trip voucher belongs to
    work_order_id: varchar('work_order_id', { length: 36 }), // 0272: the work order a maintenance voucher belongs to
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_expense_document_company_no').on(
      table.company_id,
      table.document_no,
    ),
    index('idx_expense_document_trip').on(table.tenant_id, table.trip_id),
    index('idx_expense_document_work_order').on(
      table.tenant_id,
      table.work_order_id,
    ),
  ],
);

// ==========================================
// 11. PRODUCTION ENGINE (Phase 5) — STANDARD/FIFO batches only.
// Bio-asset (IAS41) batch accounting is a separate, deferred model.
// ==========================================

// Production lifecycle stages per NOB/LOB (e.g. piggery: QUARANTINE -> GILT_GROWER ->
// FLUSH_SERVICE -> ... -> DISPOSED). Self-referential next_stage_id/alt_next_stage_id
// define the default and conditional-fallback transition. batch_header.stage_id links
// to this opportunistically — see batch.service.ts transferStage().
export const stageMaster = mysqlTable(
  'stage_master',
  {
    stage_id: varchar('stage_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }), // null = tenant-wide
    nob_id: varchar('nob_id', { length: 36 })
      .notNull()
      .references(() => nobMaster.nob_id, { onDelete: 'restrict' }),
    lob_id: varchar('lob_id', { length: 36 })
      .notNull()
      .references(() => lobMaster.lob_id, { onDelete: 'restrict' }),
    stage_code: varchar('stage_code', { length: 255 }).notNull(),
    stage_name: varchar('stage_name', { length: 100 }).notNull(),
    stage_category: varchar('stage_category', { length: 30 }).notNull(), // PRE_PRODUCTIVE, PRODUCTIVE, OUTPUT, DISPOSAL
    stage_sequence: int('stage_sequence').notNull(),
    typical_duration_days: int('typical_duration_days'),
    min_days_before_move: int('min_days_before_move').default(0).notNull(),
    transition_trigger: varchar('transition_trigger', { length: 20 }).notNull(), // AUTO_BY_DAY, MANUAL, EVENT_BASED, KPI_BASED
    auto_move_on_day: int('auto_move_on_day'),
    next_stage_id: varchar('next_stage_id', { length: 36 }),
    alt_next_stage_id: varchar('alt_next_stage_id', { length: 36 }),
    alt_trigger_condition: varchar('alt_trigger_condition', { length: 50 }),
    required_kpi_to_pass: json('required_kpi_to_pass'),
    data_entry_form: varchar('data_entry_form', { length: 20 })
      .default('STANDARD')
      .notNull(), // STANDARD, FARROWING, WEANING, SLAUGHTER
    // F or M when only that sex belongs in the stage; null for either. Set by the client per stage.
    applicable_gender: char('applicable_gender', { length: 1 }),
    scheduler_auto_create: boolean('scheduler_auto_create')
      .default(true)
      .notNull(),
    show_on_animal_card: boolean('show_on_animal_card').default(true).notNull(),
    icon_code: varchar('icon_code', { length: 30 }),
    stage_description: text('stage_description'),
    sort_order: int('sort_order'),
    is_system: boolean('is_system').default(false).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    extension_config: json('extension_config'),
  },
  (table) => ({
    uqScopedCode: uniqueIndex('uq_stage_master_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.lob_id,
      table.stage_code,
    ),
    nextStageFk: foreignKey({
      columns: [table.next_stage_id],
      foreignColumns: [table.stage_id],
      name: 'stage_master_next_stage_id_fk',
    }).onDelete('set null'),
    altNextStageFk: foreignKey({
      columns: [table.alt_next_stage_id],
      foreignColumns: [table.stage_id],
      name: 'stage_master_alt_next_stage_id_fk',
    }).onDelete('set null'),
    uqStageCode: uniqueIndex('uq_stage_master_tenant_company_lob_code').on(
      table.tenant_id,
      table.company_id,
      table.lob_id,
      table.stage_code,
    ),
  }),
);

// Per-breed, per-stage production standards — feed rate, ADG, FCR, mortality,
// expected output — for a period range within that stage. Drives scheduler
// auto-population and feed forecasting once those are built. stage_id is a real
// FK from the start (no legacy stage_name column to migrate away from, unlike
// batch_header.current_stage_code).
export const breedLifecycleStages = mysqlTable(
  'breed_lifecycle_stages',
  {
    lifecycle_id: varchar('lifecycle_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    // The only master that had no company_id — it was scoped indirectly through
    // its breed. Given directly so it scopes like every other master, and so its
    // unique key can carry company the way the other 22 already do.
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'cascade' },
    ),
    // NOB/LOB on every master: selectable at company scope, hidden and auto-filled
    // from the active operational area at operational scope (enforceMasterRequest).
    // Nullable — NULL means the record is shared across every business vertical.
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    // Nullable by design: no numbering convention has been supplied for this master
    // yet, so no no_series_master row exists for it. A code may be typed manually
    // today; the moment a series is configured, NumberSeriesService.resolveOptionalCode()
    // starts generating one with no further code change. Existing rows keep NULL.
    lifecycle_code: varchar('lifecycle_code', { length: 255 }),
    breed_id: varchar('breed_id', { length: 36 })
      .notNull()
      .references(() => breedMaster.breed_id, { onDelete: 'cascade' }),
    stage_id: varchar('stage_id', { length: 36 })
      .notNull()
      .references(() => stageMaster.stage_id, { onDelete: 'restrict' }),
    // TDD row 77: "Category, should be fetched as per the animal register data".
    // Mirrors animal_register.animal_type (SOW / GILT / BOAR / PIGLET /
    // COMMERCIAL_PIG), which is what standards actually vary by — a gilt and a sow
    // are both female and eat nothing alike. It carries sex implicitly, which is
    // why no separate sex column follows it.
    category: varchar('category', { length: 20 }),
    calc_unit: varchar('calc_unit', { length: 10 }).notNull(), // DAY, WEEK, MONTH
    period_from: int('period_from').notNull(),
    period_to: int('period_to').notNull(),
    // Breed Master Template, Lifecycle sheet: "Teats", mandatory. The per-animal
    // count lives on animal_register.no_of_teats; this is the standard for the
    // stage, which BBP §6 checks against — teat count below 15 hard-blocks gilt
    // selection, so the threshold has to be configurable per line and stage.
    std_teats: int('std_teats'),
    season_type: varchar('season_type', { length: 20 }),
    feed_item_id: varchar('feed_item_id', { length: 36 }).references(
      () => itemMaster.item_id,
      { onDelete: 'restrict' },
    ),
    feed_form: varchar('feed_form', { length: 10 }), // TDD Master Setup row 37: BULK | BAGGED
    feed_qty_per_head_per_day_kg: decimal('feed_qty_per_head_per_day_kg', {
      precision: 8,
      scale: 4,
    }),
    // 0195 (14 Oct): the line's amount and weight UOM as entered; the _kg column above is the same in kg.
    feed_qty_per_head_per_day: decimal('feed_qty_per_head_per_day', {
      precision: 12,
      scale: 4,
    }),
    feed_qty_uom: varchar('feed_qty_uom', { length: 20 }),
    // 0197 (14 Oct): a removed Feed Consumption line kept as hidden history; set = not a line of its stage any more.
    retired_at: timestamp('retired_at', { mode: 'string' }),
    feed_wastage_pct: decimal('feed_wastage_pct', { precision: 5, scale: 2 }),
    // 0170, Master Setup r30/r38: effective-dated feed rows for advance diet-change planning. NULL = always effective.
    effective_from: date('effective_from', { mode: 'string' }),
    effective_to: date('effective_to', { mode: 'string' }),
    // 0171, Master Setup r30/r39: farm-level override. NULL = the company or breed default row.
    farm_id: varchar('farm_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'restrict' },
    ),
    std_body_weight_kg: decimal('std_body_weight_kg', {
      precision: 8,
      scale: 3,
    }),
    std_adg_gpd: decimal('std_adg_gpd', { precision: 8, scale: 2 }), // standard Average Daily Gain, grams/day
    std_fcr: decimal('std_fcr', { precision: 5, scale: 3 }),
    std_mortality_rate_pct: decimal('std_mortality_rate_pct', {
      precision: 5,
      scale: 3,
    }),
    output_item_id: varchar('output_item_id', { length: 36 }).references(
      () => itemMaster.item_id,
      { onDelete: 'restrict' },
    ),
    output_uom: varchar('output_uom', { length: 20 }),
    std_output_qty: decimal('std_output_qty', { precision: 10, scale: 3 }),
    medication_protocol: json('medication_protocol'),
    vaccination_protocol: json('vaccination_protocol'),
    resource_requirements: json('resource_requirements'),
    // TDD rows 97-99 asked for a lower limit, an upper limit and a severity, but
    // never said which metric they bound — scheduler.service refuses to guess for
    // exactly that reason. One unnamed pair per stage row cannot express "ADG below
    // 450 is a warning AND FCR above 3.1 is critical" either. So the three scalars
    // below are superseded by a list where every entry names its own metric and
    // carries its own alert: [{ metric, lower_limit, upper_limit, severity }].
    // The scalars stay for now — they are NULL on every row, and dropping columns
    // is a separate, destructive step.
    kpi_thresholds: json('kpi_thresholds'),
    kpi_lower_limit: decimal('kpi_lower_limit', { precision: 18, scale: 4 }),
    kpi_upper_limit: decimal('kpi_upper_limit', { precision: 18, scale: 4 }),
    alert_severity: varchar('alert_severity', { length: 10 }), // INFO, WARNING, CRITICAL
    kpi_alert_period: varchar('kpi_alert_period', { length: 10 }), // DAILY, WEEKLY, MONTHLY (stored only; alert evaluation unchanged)
    notes: text('notes'),
    is_active: boolean('is_active').default(true).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    // company_id is direct now rather than inherited through the breed, so the
    // scope key carries it the same way the other 22 masters do.
  },
  (table) => [
    uniqueIndex('uq_breed_lifecycle_stages_scope_code').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.lifecycle_code,
    ),
  ],
);

// no_series_master was dropped 2026-09-23 (migration 0112) once the
// no_series_master -> no_series consolidation (docs/decisions.md) moved every
// reference onto the widened no_series table above. This table's shape lives
// on there — see noSeries's own comment for the history.

export const batchHeader = mysqlTable(
  'batch_header',
  {
    /**
     * Whether this batch tracks animals individually or only as a headcount.
     *
     * REGISTERED — animal_register rows point at the batch and each animal moves
     * stage on its own, so data entry asks which stage before it asks anything
     * else. COUNT_ONLY — no animal records, the batch moves stage as one, and
     * entry goes straight to its current stage.
     *
     * Explicit rather than inferred from whether animals exist yet: a registered
     * batch would otherwise read as count-only until its first animal is added,
     * and the entry screen would change shape under the person using it.
     */
    animal_tracking: varchar('animal_tracking', { length: 20 })
      .default('COUNT_ONLY')
      .notNull(),
    // BATCH_WISE: the whole batch moves through one stage at a time (today's
    // only behavior, unchanged). ANIMAL_WISE: animals in this batch each carry
    // their own current_stage_id/current_location_id and can diverge — the
    // batch itself has no single "current stage" in that mode. Drives the
    // batch creation/list/data-entry flow picked up from arun_new; kept
    // alongside animal_tracking above rather than reconciled into it.
    tracking_mode: varchar('tracking_mode', { length: 20 })
      .default('BATCH_WISE')
      .notNull(),
    /** A piglet lot made at farrowing: holds the litter's head and cost until the weaning. Not a production batch, so lists and pickers leave it out. */
    is_litter_lot: boolean('is_litter_lot').default(false).notNull(),
    batch_id: varchar('batch_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    batch_no: varchar('batch_no', { length: 50 }).notNull(),
    lob_id: varchar('lob_id', { length: 36 })
      .notNull()
      .references(() => lobMaster.lob_id, { onDelete: 'restrict' }),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    costing_method: varchar('costing_method', { length: 20 }).notNull(), // STANDARD, FIFO
    breed_id: varchar('breed_id', { length: 36 }).references(
      () => breedMaster.breed_id,
      { onDelete: 'restrict' },
    ),
    operational_area_id: varchar('operational_area_id', { length: 36 }),
    shed_id: varchar('shed_id', { length: 36 }),
    location_id: varchar('location_id', { length: 36 }),
    // The farm the batch runs on — the access boundary for everything recorded
    // against it. Derived from its location on create; see farm-scope.ts.
    farm_id: varchar('farm_id', { length: 36 }),
    // Config lineage for the renew()/copy-forward flow (perpetual/seasonal LOBs
    // like orchards, apiaries) — distinct from batch_input_line.source_batch_id,
    // which tracks cost traceability. No FK constraint, same lightweight
    // pointer pattern as source_batch_id below.
    renewed_from_batch_id: varchar('renewed_from_batch_id', { length: 36 }),
    // The cohort this batch was split out of.
    //
    // When part of a batch is not ready to move on with the rest — sows that
    // failed a pregnancy scan, tail-enders short of weight — the ready animals
    // advance with the parent and the remainder are split into a child batch that
    // holds its own stage, schedule and pen. The child is a real batch, so data
    // entry, records, costing and KPI all work against it unchanged; this link is
    // what lets a report roll the two back together, and what "merge back" walks.
    // Deliberately no FK, matching renewed_from_batch_id above: a parent may be
    // closed and archived while the child is still running.
    parent_batch_id: varchar('parent_batch_id', { length: 36 }),
    // Current physical stage (e.g. SETTER_ROOM -> HATCHER_ROOM) — free text,
    // LOB-defined rather than a fixed enum, since stages vary per LOB. Distinct
    // from shed_id/location_id above (the batch's starting assignment); this is
    // the CURRENT sub-location, updated by transferStage(). History lives in
    // batch_stage_log.
    current_stage_code: varchar('current_stage_code', { length: 255 }),
    // Opportunistic link to stage_master when current_stage_code resolves to a real
    // seeded stage for this batch's LOB (see transferStage()). Nullable and additive —
    // current_stage_code stays authoritative for LOBs without Stage Master data.
    stage_id: varchar('stage_id', { length: 36 }),
    sub_location_id: varchar('sub_location_id', { length: 36 }),
    start_date: date('start_date', { mode: 'string' }).notNull(),
    expected_end_date: date('expected_end_date', { mode: 'string' }),
    actual_end_date: date('actual_end_date', { mode: 'string' }),
    status: varchar('status', { length: 20 }).default('DRAFT').notNull(), // DRAFT, ACTIVE, CLOSED, CANCELLED
    opening_quantity: decimal('opening_quantity', {
      precision: 18,
      scale: 4,
    }).notNull(),
    uom: varchar('uom', { length: 20 }).notNull(),
    closing_quantity: decimal('closing_quantity', { precision: 18, scale: 4 }),
    total_cost: decimal('total_cost', { precision: 18, scale: 4 }),
    unit_cost: decimal('unit_cost', { precision: 18, scale: 6 }),
    remarks: text('remarks'),
    closed_at: timestamp('closed_at', { mode: 'string' }),
    closed_by: varchar('closed_by', { length: 36 }),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    shedFk: foreignKey({
      columns: [table.shed_id],
      foreignColumns: [locationMaster.location_id],
      name: 'batch_header_shed_id_fk',
    }).onDelete('restrict'),
    locationFk: foreignKey({
      columns: [table.location_id],
      foreignColumns: [locationMaster.location_id],
      name: 'batch_header_location_id_fk',
    }).onDelete('restrict'),
    stageFk: foreignKey({
      columns: [table.stage_id],
      foreignColumns: [stageMaster.stage_id],
      name: 'batch_header_stage_id_fk',
    }).onDelete('set null'),
    farmFk: foreignKey({
      columns: [table.farm_id],
      foreignColumns: [locationMaster.location_id],
      name: 'batch_header_farm_id_fk',
    }).onDelete('restrict'),
    // Defense in depth alongside the row-locked generator in batch.service.ts —
    // a duplicate batch_no under concurrent inserts fails loudly instead of
    // silently corrupting the document sequence.
    uqBatchNo: uniqueIndex('uq_batch_header_tenant_company_no').on(
      table.tenant_id,
      table.company_id,
      table.batch_no,
    ),
  }),
);

export const batchInputLine = mysqlTable(
  'batch_input_line',
  {
    line_id: varchar('line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    batch_id: varchar('batch_id', { length: 36 }).notNull(),
    line_no: int('line_no').notNull(),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    // Traceability: set when this input is another batch's output (e.g. Hatching
    // sourced from Laying + Breeding batches), rather than a plain inventory item.
    source_batch_id: varchar('source_batch_id', { length: 36 }),
    quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
    uom: varchar('uom', { length: 20 }).notNull(),
    rate: decimal('rate', { precision: 18, scale: 6 }),
    amount: decimal('amount', { precision: 18, scale: 4 }),
    lot_no: varchar('lot_no', { length: 50 }),
    serial_no: text('serial_no'),
  },
  (table) => ({
    batchFk: foreignKey({
      columns: [table.batch_id],
      foreignColumns: [batchHeader.batch_id],
      name: 'batch_input_line_batch_id_fk',
    }).onDelete('cascade'),
    sourceBatchFk: foreignKey({
      columns: [table.source_batch_id],
      foreignColumns: [batchHeader.batch_id],
      name: 'batch_input_line_source_fk',
    }).onDelete('restrict'),
  }),
);

export const batchTransaction = mysqlTable('batch_transaction', {
  transaction_id: varchar('transaction_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  batch_id: varchar('batch_id', { length: 36 })
    .notNull()
    .references(() => batchHeader.batch_id, { onDelete: 'cascade' }),
  transaction_date: date('transaction_date', { mode: 'string' }).notNull(),
  transaction_type: varchar('transaction_type', { length: 20 }).notNull(), // CONSUMPTION, MORTALITY, OUTPUT, OVERHEAD, OBSERVATION
  item_id: varchar('item_id', { length: 36 }).references(
    () => itemMaster.item_id,
    { onDelete: 'restrict' },
  ),
  resource_id: varchar('resource_id', { length: 36 }).references(
    () => resourceMaster.resource_id,
    { onDelete: 'restrict' },
  ),
  quantity: decimal('quantity', { precision: 18, scale: 4 }),
  uom: varchar('uom', { length: 20 }),
  rate: decimal('rate', { precision: 18, scale: 6 }),
  amount: decimal('amount', { precision: 18, scale: 4 }),
  remarks: varchar('remarks', { length: 500 }),
  ledger_id: varchar('ledger_id', { length: 36 }).references(
    () => inventoryLedger.ledger_id,
    { onDelete: 'restrict' },
  ),
  // Structured fields for OVERHEAD (labour) and OBSERVATION (weight/BCS) rows —
  // previously only encoded as free text in `remarks`, unqueryable.
  persons: int('persons'),
  hours: decimal('hours', { precision: 8, scale: 2 }),
  adg: decimal('adg', { precision: 10, scale: 4 }),
  bcs_score: decimal('bcs_score', { precision: 4, scale: 2 }),
  // Optional per-animal attribution — null means the row applies to the whole
  // batch (unchanged historical behaviour); set when a caller scoped the
  // entry to one or more specific animals in the batch.
  animal_id: varchar('animal_id', { length: 36 }).references(
    () => animalRegister.animal_id,
    { onDelete: 'set null' },
  ),
  // Set when the posted day this belongs to was reopened and its postings reversed. The row stays as the record of what
  // was posted; readers of batch cost and activity skip it.
  reversed_at: timestamp('reversed_at', { mode: 'string' }),
  reversed_by: varchar('reversed_by', { length: 36 }),
  // The farm_record this transaction was generated from. Nullable and SET NULL
  // on delete: costing reads this table directly and must survive a record
  // being voided — the column carries provenance, not a dependency.
  record_id: varchar('record_id', { length: 36 }).references(
    () => farmRecord.record_id,
    { onDelete: 'set null' },
  ),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

// Batch daily-log attachments (inspection photos, documents) — stored on
// local/system disk under UPLOADS_DIR, served from /uploads (see main.ts).
export const batchAttachment = mysqlTable('batch_attachment', {
  attachment_id: varchar('attachment_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  batch_id: varchar('batch_id', { length: 36 })
    .notNull()
    .references(() => batchHeader.batch_id, { onDelete: 'cascade' }),
  log_date: date('log_date', { mode: 'string' }).notNull(),
  file_name: varchar('file_name', { length: 255 }).notNull(),
  file_url: varchar('file_url', { length: 500 }).notNull(),
  mime_type: varchar('mime_type', { length: 100 }),
  attachment_type: varchar('attachment_type', { length: 20 })
    .default('IMAGE')
    .notNull(),
  uploaded_by: varchar('uploaded_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

// Imported slaughter reports. Source workbooks are private files on the server
// disk: `*_storage_key` is never exposed as a static URL.
export const killSheetImport = mysqlTable('kill_sheet_import', {
  import_id: varchar('import_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 }).notNull().references(() => companyMaster.company_id, { onDelete: 'cascade' }),
  farm_id: varchar('farm_id', { length: 36 }).notNull().references(() => locationMaster.location_id, { onDelete: 'restrict' }),
  batch_id: varchar('batch_id', { length: 36 }).notNull().references(() => batchHeader.batch_id, { onDelete: 'restrict' }),
  status: varchar('status', { length: 20 }).default('PREVIEW_READY').notNull(),
  reconciliation_status: varchar('reconciliation_status', { length: 20 }).default('INVALID').notNull(),
  report_reference: varchar('report_reference', { length: 120 }), report_batch_reference: varchar('report_batch_reference', { length: 120 }),
  slaughter_from: datetime('slaughter_from', { mode: 'string' }), slaughter_to: datetime('slaughter_to', { mode: 'string' }),
  individual_file_name: varchar('individual_file_name', { length: 255 }).notNull(), individual_storage_key: varchar('individual_storage_key', { length: 500 }).notNull(),
  individual_sha512: char('individual_sha512', { length: 128 }).notNull(), summary_file_name: varchar('summary_file_name', { length: 255 }), summary_storage_key: varchar('summary_storage_key', { length: 500 }), summary_sha512: char('summary_sha512', { length: 128 }),
  expected_animal_count: int('expected_animal_count'), expected_warm_mass_kg: decimal('expected_warm_mass_kg', { precision: 18, scale: 4 }), expected_cold_mass_kg: decimal('expected_cold_mass_kg', { precision: 18, scale: 4 }),
  actual_animal_count: int('actual_animal_count'), actual_warm_mass_kg: decimal('actual_warm_mass_kg', { precision: 18, scale: 4 }), actual_cold_mass_kg: decimal('actual_cold_mass_kg', { precision: 18, scale: 4 }), reported_product_value: decimal('reported_product_value', { precision: 18, scale: 4 }),
  validation_json: json('validation_json'), metadata_json: json('metadata_json'), override_reason: varchar('override_reason', { length: 500 }), confirmed_at: timestamp('confirmed_at', { mode: 'string' }), confirmed_by: varchar('confirmed_by', { length: 36 }),
  created_by: varchar('created_by', { length: 36 }), created_at: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(), updated_at: timestamp('updated_at', { mode: 'string' }).defaultNow().notNull(),
}, (t) => ({ scope: index('idx_kill_sheet_import_scope').on(t.tenant_id, t.company_id, t.farm_id, t.created_at), hash: uniqueIndex('uq_kill_sheet_import_hash').on(t.tenant_id, t.batch_id, t.individual_sha512) }));

export const killSheetCarcass = mysqlTable('kill_sheet_carcass', {
  carcass_id: varchar('carcass_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()), import_id: varchar('import_id', { length: 36 }).notNull().references(() => killSheetImport.import_id, { onDelete: 'cascade' }),
  serial_number: varchar('serial_number', { length: 100 }).notNull(), ear_tag: varchar('ear_tag', { length: 100 }), grade: varchar('grade', { length: 100 }), warm_mass_kg: decimal('warm_mass_kg', { precision: 18, scale: 4 }).notNull(), cold_mass_kg: decimal('cold_mass_kg', { precision: 18, scale: 4 }).notNull(), sex: varchar('sex', { length: 100 }), fat_mm: decimal('fat_mm', { precision: 18, scale: 4 }), meat_mm: decimal('meat_mm', { precision: 18, scale: 4 }), meat_percentage: decimal('meat_percentage', { precision: 18, scale: 4 }), sick_code: varchar('sick_code', { length: 100 }), slaughtered_at: datetime('slaughtered_at', { mode: 'string' }),
}, (t) => ({ serial: uniqueIndex('uq_kill_sheet_carcass_serial').on(t.import_id, t.serial_number), tag: index('idx_kill_sheet_carcass_tag').on(t.import_id, t.ear_tag) }));

export const killSheetProduct = mysqlTable('kill_sheet_product', {
  product_id: varchar('product_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()), import_id: varchar('import_id', { length: 36 }).notNull().references(() => killSheetImport.import_id, { onDelete: 'cascade' }),
  category: varchar('category', { length: 150 }), product_code: varchar('product_code', { length: 100 }).notNull(), description: varchar('description', { length: 255 }), quantity: decimal('quantity', { precision: 18, scale: 4 }), warm_mass_kg: decimal('warm_mass_kg', { precision: 18, scale: 4 }), cold_mass_kg: decimal('cold_mass_kg', { precision: 18, scale: 4 }), average_mass_kg: decimal('average_mass_kg', { precision: 18, scale: 4 }), reported_price: decimal('reported_price', { precision: 18, scale: 4 }), reported_value: decimal('reported_value', { precision: 18, scale: 4 }),
}, (t) => ({ import: index('idx_kill_sheet_product_import').on(t.import_id) }));

export const killSheetSickCode = mysqlTable('kill_sheet_sick_code', {
  sick_code_id: varchar('sick_code_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  import_id: varchar('import_id', { length: 36 }).notNull().references(() => killSheetImport.import_id, { onDelete: 'cascade' }),
  code: varchar('code', { length: 100 }).notNull(), description: varchar('description', { length: 500 }).notNull(),
}, (t) => ({ code: uniqueIndex('uq_kill_sheet_sick_code').on(t.import_id, t.code) }));

export const batchOutputLine = mysqlTable('batch_output_line', {
  line_id: varchar('line_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  batch_id: varchar('batch_id', { length: 36 })
    .notNull()
    .references(() => batchHeader.batch_id, { onDelete: 'cascade' }),
  item_id: varchar('item_id', { length: 36 })
    .notNull()
    .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
  output_type: varchar('output_type', { length: 20 }).default('MAIN').notNull(), // MAIN, BY_PRODUCT
  cost_split_pct: decimal('cost_split_pct', {
    precision: 6,
    scale: 2,
  }).notNull(),
  quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
  uom: varchar('uom', { length: 20 }).notNull(),
  computed_cost: decimal('computed_cost', { precision: 18, scale: 4 }),
  unit_cost: decimal('unit_cost', { precision: 18, scale: 6 }),
  warehouse_id: varchar('warehouse_id', { length: 36 }).references(
    () => locationMaster.location_id,
    { onDelete: 'restrict' },
  ),
});

// Append-only audit trail of batch_header.current_stage_code/sub_location_id
// transitions (transferStage()) — mirrors bio_asset_ledger's append-only
// pattern. No cost/GL impact; this is a physical/tracking event, not a cost
// event (matches spec: "sub-location transfer... No journal, location update").
export const batchStageLog = mysqlTable('batch_stage_log', {
  log_id: varchar('log_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  batch_id: varchar('batch_id', { length: 36 })
    .notNull()
    .references(() => batchHeader.batch_id, { onDelete: 'cascade' }),
  from_stage_code: varchar('from_stage_code', { length: 255 }),
  to_stage_code: varchar('to_stage_code', { length: 255 }).notNull(),
  from_location_id: varchar('from_location_id', { length: 36 }),
  to_location_id: varchar('to_location_id', { length: 36 }),
  transferred_at: timestamp('transferred_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  transferred_by: varchar('transferred_by', { length: 36 }),
  remarks: text('remarks'),
});

/**
 * Movement of livestock between batches — distinct from `batch_stage_log`,
 * which walks a batch through its own lifecycle (QUARANTINE → GILT_GROWER).
 * This is the A → B movement that happens when a cycle closes, or when a
 * subset of animals is moved out early. Transferred animals stay fully
 * operable: their `animal_register.current_batch_id` is repointed, so every
 * downstream entry screen picks them up under the destination batch.
 *
 * A transfer is a balance-sheet reclassification, never income — value moves
 * from the source batch's WIP to the destination's, and the posting logic
 * mirrors that rather than touching P&L.
 */
export const batchTransfer = mysqlTable('batch_transfer', {
  transfer_id: varchar('transfer_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
  transfer_no: varchar('transfer_no', { length: 50 }).notNull(),
  from_batch_id: varchar('from_batch_id', { length: 36 })
    .notNull()
    .references(() => batchHeader.batch_id, { onDelete: 'restrict' }),
  to_batch_id: varchar('to_batch_id', { length: 36 })
    .notNull()
    .references(() => batchHeader.batch_id, { onDelete: 'restrict' }),
  transfer_date: date('transfer_date', { mode: 'string' }).notNull(),
  // FULL_BATCH moves every remaining animal and closes the source; PARTIAL
  // moves only the selected animals and leaves the source running.
  transfer_type: varchar('transfer_type', { length: 20 })
    .default('PARTIAL')
    .notNull(),
  // ANIMALS: one line per registered animal. HEADCOUNT: a number of head between batch-wise batches (no animals, no lines).
  transfer_basis: varchar('transfer_basis', { length: 10 })
    .default('ANIMALS')
    .notNull(),
  head_count: decimal('head_count', { precision: 18, scale: 4 })
    .default('0.0000')
    .notNull(),
  transfer_value: decimal('transfer_value', { precision: 18, scale: 4 })
    .default('0.0000')
    .notNull(),
  reason: varchar('reason', { length: 100 }),
  remarks: text('remarks'),
  // 0257: the Logistics trip a cross-farm transfer travels on (null on a same-farm move or one with no trip).
  trip_id: varchar('trip_id', { length: 36 }),
  status: varchar('status', { length: 20 }).default('DRAFT').notNull(),
  posted_at: timestamp('posted_at', { mode: 'string' }),
  posted_by: varchar('posted_by', { length: 36 }),
  created_by: varchar('created_by', { length: 36 }),
  updated_by: varchar('updated_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .onUpdateNow()
    .notNull(),
  deleted_at: timestamp('deleted_at', { mode: 'string' }),
});

/** One row per animal moved, carrying the book value it moved at. */
export const batchTransferLine = mysqlTable('batch_transfer_line', {
  line_id: varchar('line_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  transfer_id: varchar('transfer_id', { length: 36 })
    .notNull()
    .references(() => batchTransfer.transfer_id, { onDelete: 'cascade' }),
  line_no: int('line_no').notNull(),
  animal_id: varchar('animal_id', { length: 36 })
    .notNull()
    .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
  from_location_id: varchar('from_location_id', { length: 36 }),
  to_location_id: varchar('to_location_id', { length: 36 }),
  book_value: decimal('book_value', { precision: 18, scale: 4 })
    .default('0.0000')
    .notNull(),
  remarks: varchar('remarks', { length: 500 }),
});

export const batchTransferRelations = relations(
  batchTransfer,
  ({ one, many }) => ({
    fromBatch: one(batchHeader, {
      fields: [batchTransfer.from_batch_id],
      references: [batchHeader.batch_id],
      relationName: 'transferFromBatch',
    }),
    toBatch: one(batchHeader, {
      fields: [batchTransfer.to_batch_id],
      references: [batchHeader.batch_id],
      relationName: 'transferToBatch',
    }),
    lines: many(batchTransferLine),
  }),
);

export const batchTransferLineRelations = relations(
  batchTransferLine,
  ({ one }) => ({
    transfer: one(batchTransfer, {
      fields: [batchTransferLine.transfer_id],
      references: [batchTransfer.transfer_id],
    }),
    animal: one(animalRegister, {
      fields: [batchTransferLine.animal_id],
      references: [animalRegister.animal_id],
    }),
  }),
);

export const batchHeaderRelations = relations(batchHeader, ({ one, many }) => ({
  company: one(companyMaster, {
    fields: [batchHeader.company_id],
    references: [companyMaster.company_id],
  }),
  lob: one(lobMaster, {
    fields: [batchHeader.lob_id],
    references: [lobMaster.lob_id],
  }),
  breed: one(breedMaster, {
    fields: [batchHeader.breed_id],
    references: [breedMaster.breed_id],
  }),
  inputLines: many(batchInputLine),
  transactions: many(batchTransaction),
  outputLines: many(batchOutputLine),
}));

export const batchInputLineRelations = relations(batchInputLine, ({ one }) => ({
  batch: one(batchHeader, {
    fields: [batchInputLine.batch_id],
    references: [batchHeader.batch_id],
    relationName: 'batch_inputs',
  }),
  item: one(itemMaster, {
    fields: [batchInputLine.item_id],
    references: [itemMaster.item_id],
  }),
  sourceBatch: one(batchHeader, {
    fields: [batchInputLine.source_batch_id],
    references: [batchHeader.batch_id],
    relationName: 'batch_as_source',
  }),
}));

export const batchTransactionRelations = relations(
  batchTransaction,
  ({ one }) => ({
    batch: one(batchHeader, {
      fields: [batchTransaction.batch_id],
      references: [batchHeader.batch_id],
    }),
    item: one(itemMaster, {
      fields: [batchTransaction.item_id],
      references: [itemMaster.item_id],
    }),
    resource: one(resourceMaster, {
      fields: [batchTransaction.resource_id],
      references: [resourceMaster.resource_id],
    }),
    ledgerEntry: one(inventoryLedger, {
      fields: [batchTransaction.ledger_id],
      references: [inventoryLedger.ledger_id],
    }),
    mortalityDetail: one(batchMortalityDetail, {
      fields: [batchTransaction.transaction_id],
      references: [batchMortalityDetail.transaction_id],
    }),
    treatmentDetail: one(batchTreatmentDetail, {
      fields: [batchTransaction.transaction_id],
      references: [batchTreatmentDetail.transaction_id],
    }),
  }),
);

// ── Clinical detail ────────────────────────────────────────────────────────
// A death or a treatment is one batch_transaction (the quantity and the cost)
// plus the clinical narrative that goes with it. That narrative used to be
// packed into `remarks` as formatted free text and parsed back out by the UI,
// which meant it could not be queried, reported on, or validated. These are
// 1:1 extensions of the transaction, so an event is still a single row of
// cost — nothing is duplicated, and a transaction with no clinical detail
// (every historical row) simply has none.

export const batchMortalityDetail = mysqlTable(
  'batch_mortality_detail',
  {
    detail_id: varchar('detail_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    transaction_id: varchar('transaction_id', { length: 36 })
      .notNull()
      .unique(),
    // Where it happened — the pen, not the batch's current pen, which may since
    // have changed.
    location_id: varchar('location_id', { length: 36 }),
    cause_of_death: varchar('cause_of_death', { length: 200 }),
    post_mortem_notes: text('post_mortem_notes'),
    disposal_method: varchar('disposal_method', { length: 100 }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // Explicit names — the derived ones exceed MySQL's 64-character limit.
    txnFk: foreignKey({
      columns: [table.transaction_id],
      foreignColumns: [batchTransaction.transaction_id],
      name: 'bmd_transaction_id_fk',
    }).onDelete('cascade'),
    locationFk: foreignKey({
      columns: [table.location_id],
      foreignColumns: [locationMaster.location_id],
      name: 'bmd_location_id_fk',
    }).onDelete('restrict'),
  }),
);

export const batchTreatmentDetail = mysqlTable(
  'batch_treatment_detail',
  {
    detail_id: varchar('detail_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    transaction_id: varchar('transaction_id', { length: 36 })
      .notNull()
      .unique(),
    diagnosis: varchar('diagnosis', { length: 255 }),
    route: varchar('route', { length: 50 }), // IM, SUBCUTANEOUS, ORAL_IN_FEED, TOPICAL …
    // Days after this dose during which the animal may not enter the food chain.
    // Drives the slaughter withdrawal check and "active case" counts.
    withdrawal_days: int('withdrawal_days'),
    veterinarian: varchar('veterinarian', { length: 150 }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    txnFk: foreignKey({
      columns: [table.transaction_id],
      foreignColumns: [batchTransaction.transaction_id],
      name: 'btd_transaction_id_fk',
    }).onDelete('cascade'),
  }),
);

export const batchMortalityDetailRelations = relations(
  batchMortalityDetail,
  ({ one }) => ({
    transaction: one(batchTransaction, {
      fields: [batchMortalityDetail.transaction_id],
      references: [batchTransaction.transaction_id],
    }),
    location: one(locationMaster, {
      fields: [batchMortalityDetail.location_id],
      references: [locationMaster.location_id],
    }),
  }),
);

export const batchTreatmentDetailRelations = relations(
  batchTreatmentDetail,
  ({ one }) => ({
    transaction: one(batchTransaction, {
      fields: [batchTreatmentDetail.transaction_id],
      references: [batchTransaction.transaction_id],
    }),
  }),
);

// ── Farm records ───────────────────────────────────────────────────────────
// The object a person creates, reads and corrects. A batch_transaction is its
// accounting consequence — still the costing substrate close(), WIP, variance
// and the GL read, which never learn that records exist.
//
// An entry scoped to selected animals used to be N unrelated transaction rows
// with no handle to edit as one thing. It is now one record with N members.
//
// Editing never mutates: a change writes the next version and marks the
// previous one SUPERSEDED, so posted history is never rewritten.

export const farmRecord = mysqlTable(
  'farm_record',
  {
    record_id: varchar('record_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull(),
    batch_id: varchar('batch_id', { length: 36 }).notNull(),
    /** The day the entry applies to — not the day it was typed. */
    record_date: date('record_date', { mode: 'string' }).notNull(),
    // CONSUMPTION | MORTALITY | OVERHEAD | OBSERVATION | WEIGHT_ENTRY | OUTPUT
    record_type: varchar('record_type', { length: 20 }).notNull(),
    // BATCH = the whole cohort; ANIMALS = the members in farm_record_animal.
    scope: varchar('scope', { length: 10 }).notNull(),
    /** Stage the batch was in on record_date, captured so later moves don't rewrite history. */
    stage_code: varchar('stage_code', { length: 255 }),
    item_id: varchar('item_id', { length: 36 }),
    resource_id: varchar('resource_id', { length: 36 }),
    quantity: decimal('quantity', { precision: 18, scale: 4 }),
    uom: varchar('uom', { length: 20 }),
    rate: decimal('rate', { precision: 18, scale: 6 }),
    // Stored, not derived: a reversed record must keep the amount it actually
    // posted even if the item's rate has since changed.
    amount: decimal('amount', { precision: 18, scale: 4 }),
    remarks: text('remarks'),
    version: int('version').default(1).notNull(),
    status: varchar('status', { length: 12 }).default('ACTIVE').notNull(), // ACTIVE | SUPERSEDED | VOID
    supersedes_id: varchar('supersedes_id', { length: 36 }),
    superseded_by_id: varchar('superseded_by_id', { length: 36 }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_by: varchar('updated_by', { length: 36 }),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // Explicit and short: MySQL caps identifiers at 64 characters and Drizzle's
    // derived names for this table exceed it.
    companyFk: foreignKey({
      columns: [table.company_id],
      foreignColumns: [companyMaster.company_id],
      name: 'fr_company_fk',
    }).onDelete('restrict'),
    batchFk: foreignKey({
      columns: [table.batch_id],
      foreignColumns: [batchHeader.batch_id],
      name: 'fr_batch_fk',
    }).onDelete('cascade'),
    itemFk: foreignKey({
      columns: [table.item_id],
      foreignColumns: [itemMaster.item_id],
      name: 'fr_item_fk',
    }).onDelete('restrict'),
    resourceFk: foreignKey({
      columns: [table.resource_id],
      foreignColumns: [resourceMaster.resource_id],
      name: 'fr_resource_fk',
    }).onDelete('restrict'),
  }),
);

export const farmRecordAnimal = mysqlTable(
  'farm_record_animal',
  {
    line_id: varchar('line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    record_id: varchar('record_id', { length: 36 }).notNull(),
    animal_id: varchar('animal_id', { length: 36 }).notNull(),
  },
  (table) => ({
    recordFk: foreignKey({
      columns: [table.record_id],
      foreignColumns: [farmRecord.record_id],
      name: 'fra_record_fk',
    }).onDelete('cascade'),
    animalFk: foreignKey({
      columns: [table.animal_id],
      foreignColumns: [animalRegister.animal_id],
      name: 'fra_animal_fk',
    }).onDelete('restrict'),
    // One animal appears at most once in a record.
    uniqueMember: uniqueIndex('fra_record_animal_uq').on(
      table.record_id,
      table.animal_id,
    ),
  }),
);

export const farmRecordRelations = relations(farmRecord, ({ one, many }) => ({
  batch: one(batchHeader, {
    fields: [farmRecord.batch_id],
    references: [batchHeader.batch_id],
  }),
  item: one(itemMaster, {
    fields: [farmRecord.item_id],
    references: [itemMaster.item_id],
  }),
  animals: many(farmRecordAnimal),
}));

export const farmRecordAnimalRelations = relations(
  farmRecordAnimal,
  ({ one }) => ({
    record: one(farmRecord, {
      fields: [farmRecordAnimal.record_id],
      references: [farmRecord.record_id],
    }),
    animal: one(animalRegister, {
      fields: [farmRecordAnimal.animal_id],
      references: [animalRegister.animal_id],
    }),
  }),
);

export const batchOutputLineRelations = relations(
  batchOutputLine,
  ({ one }) => ({
    batch: one(batchHeader, {
      fields: [batchOutputLine.batch_id],
      references: [batchHeader.batch_id],
    }),
    item: one(itemMaster, {
      fields: [batchOutputLine.item_id],
      references: [itemMaster.item_id],
    }),
    warehouse: one(locationMaster, {
      fields: [batchOutputLine.warehouse_id],
      references: [locationMaster.location_id],
    }),
  }),
);

// 11a. COSTING / VARIANCE ENGINE (Phase 7) — STANDARD batches only.
// Lightweight per-batch standards (no separate Parameter/Scheduler system).

export const batchStandard = mysqlTable('batch_standard', {
  standard_id: varchar('standard_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  batch_id: varchar('batch_id', { length: 36 })
    .notNull()
    .unique()
    .references(() => batchHeader.batch_id, { onDelete: 'cascade' }),
  std_output_quantity: decimal('std_output_quantity', {
    precision: 18,
    scale: 4,
  }),
  std_output_cost_per_unit: decimal('std_output_cost_per_unit', {
    precision: 18,
    scale: 6,
  }),
  std_overhead_rate_per_unit: decimal('std_overhead_rate_per_unit', {
    precision: 18,
    scale: 6,
  }),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const batchStandardConsumptionLine = mysqlTable(
  'batch_standard_consumption_line',
  {
    line_id: varchar('line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    batch_id: varchar('batch_id', { length: 36 }).notNull(),
    item_id: varchar('item_id', { length: 36 }).notNull(),
    std_qty_per_unit_per_day: decimal('std_qty_per_unit_per_day', {
      precision: 18,
      scale: 8,
    }).notNull(),
    std_rate: decimal('std_rate', { precision: 18, scale: 6 }),
  },
  (table) => ({
    batchFk: foreignKey({
      columns: [table.batch_id],
      foreignColumns: [batchHeader.batch_id],
      name: 'bscl_batch_id_fk',
    }).onDelete('cascade'),
    itemFk: foreignKey({
      columns: [table.item_id],
      foreignColumns: [itemMaster.item_id],
      name: 'bscl_item_id_fk',
    }).onDelete('restrict'),
  }),
);

export const batchCostVariance = mysqlTable(
  'batch_cost_variance',
  {
    variance_id: varchar('variance_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    batch_id: varchar('batch_id', { length: 36 })
      .notNull()
      .references(() => batchHeader.batch_id, { onDelete: 'cascade' }),
    variance_type: varchar('variance_type', { length: 20 }).notNull(), // PRICE, USAGE, OUTPUT, OVERHEAD
    item_id: varchar('item_id', { length: 36 }).references(
      () => itemMaster.item_id,
      { onDelete: 'restrict' },
    ),
    std_value: decimal('std_value', { precision: 18, scale: 6 }).notNull(),
    actual_value: decimal('actual_value', {
      precision: 18,
      scale: 6,
    }).notNull(),
    variance_amount: decimal('variance_amount', {
      precision: 18,
      scale: 4,
    }).notNull(), // positive = unfavorable
    is_favorable: boolean('is_favorable').notNull(),
    dr_gl_account_id: varchar('dr_gl_account_id', { length: 36 }),
    cr_gl_account_id: varchar('cr_gl_account_id', { length: 36 }),
    journal_id: varchar('journal_id', { length: 36 }).references(
      () => journalHeader.journal_id,
      { onDelete: 'restrict' },
    ),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    drGlFk: foreignKey({
      columns: [table.dr_gl_account_id],
      foreignColumns: [glAccountMaster.gl_account_id],
      name: 'bcv_dr_gl_fk',
    }).onDelete('restrict'),
    crGlFk: foreignKey({
      columns: [table.cr_gl_account_id],
      foreignColumns: [glAccountMaster.gl_account_id],
      name: 'bcv_cr_gl_fk',
    }).onDelete('restrict'),
  }),
);

export const batchStandardRelations = relations(
  batchStandard,
  ({ one, many }) => ({
    batch: one(batchHeader, {
      fields: [batchStandard.batch_id],
      references: [batchHeader.batch_id],
    }),
    consumptionLines: many(batchStandardConsumptionLine),
  }),
);

export const batchStandardConsumptionLineRelations = relations(
  batchStandardConsumptionLine,
  ({ one }) => ({
    batch: one(batchHeader, {
      fields: [batchStandardConsumptionLine.batch_id],
      references: [batchHeader.batch_id],
    }),
    item: one(itemMaster, {
      fields: [batchStandardConsumptionLine.item_id],
      references: [itemMaster.item_id],
    }),
  }),
);

export const batchCostVarianceRelations = relations(
  batchCostVariance,
  ({ one }) => ({
    batch: one(batchHeader, {
      fields: [batchCostVariance.batch_id],
      references: [batchHeader.batch_id],
    }),
    item: one(itemMaster, {
      fields: [batchCostVariance.item_id],
      references: [itemMaster.item_id],
    }),
    journal: one(journalHeader, {
      fields: [batchCostVariance.journal_id],
      references: [journalHeader.journal_id],
    }),
  }),
);

// ==========================================
// 11b. PARAMETER / SCHEDULER / KPI ENGINE (Phase 6)
// Additive KPI-monitoring layer — hooks into batch_transaction inserts.
// Does not touch Phase 7's variance engine (batch_standard stays separate).
// ==========================================

export const parameterMaster = mysqlTable('parameter_master', {
  parameter_id: varchar('parameter_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 }), // null = tenant-wide template
  nob_id: varchar('nob_id', { length: 36 }).references(() => nobMaster.nob_id, {
    onDelete: 'restrict',
  }),
  lob_id: varchar('lob_id', { length: 36 }).references(() => lobMaster.lob_id, {
    onDelete: 'restrict',
  }),
  parameter_code: varchar('parameter_code', { length: 50 }).notNull(),
  parameter_name: varchar('parameter_name', { length: 200 }).notNull(),
  parameter_type: varchar('parameter_type', { length: 20 }).notNull(), // CONSUMPTION, MORTALITY, OUTPUT, OVERHEAD, OBSERVATION
  item_id: varchar('item_id', { length: 36 }).references(
    () => itemMaster.item_id,
    { onDelete: 'restrict' },
  ),
  resource_id: varchar('resource_id', { length: 36 }).references(
    () => resourceMaster.resource_id,
    { onDelete: 'restrict' },
  ),
  default_uom: varchar('default_uom', { length: 20 }),
  qty_method: varchar('qty_method', { length: 20 }).notNull(), // PER_UNIT, PER_BATCH, MANUAL_AT_ENTRY
  default_qty_per_unit: decimal('default_qty_per_unit', {
    precision: 18,
    scale: 8,
  }),
  default_qty_per_batch: decimal('default_qty_per_batch', {
    precision: 18,
    scale: 4,
  }),
  description: text('description'),
  is_mandatory: boolean('is_mandatory').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

/**
 * One scheduler_header per (batch_id, stage_id) — auto-created by
 * BatchService.transferStage() the moment a batch resolves into a real
 * Stage Master row (see SchedulerHeaderService.createForStage()), carrying
 * that stage's scheduler_line rows for the daily data-entry screen. Replaces
 * the old scheduler_master template-per-batch model: there is no longer a
 * "pick a scheduler" step at batch creation — every stage a batch passes
 * through gets its own instance, sourced from breed_lifecycle_stages.
 */
export const schedulerHeader = mysqlTable(
  'scheduler_header',
  {
    scheduler_id: varchar('scheduler_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    // The readable number people see and quote (SCH-000001), from the company's SCHEDULER
    // series; the UUID stays the key (0194, 13 Oct 2026).
    scheduler_no: varchar('scheduler_no', { length: 30 }),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    batch_id: varchar('batch_id', { length: 36 })
      .notNull()
      .references(() => batchHeader.batch_id, { onDelete: 'restrict' }),
    stage_id: varchar('stage_id', { length: 36 })
      .notNull()
      .references(() => stageMaster.stage_id, { onDelete: 'restrict' }),
    breed_id: varchar('breed_id', { length: 36 }).references(
      () => breedMaster.breed_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 })
      .notNull()
      .references(() => lobMaster.lob_id, { onDelete: 'restrict' }),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    // Batch's sub_location_id (or location_id/shed_id fallback) at the moment this
    // stage started — a snapshot, not a live pointer, since the batch can move
    // again while this header stays the historical record of that stage's plan.
    // Shares location_master's own id space with farm/shed/warehouse_master
    // (location.service.ts's legacy-mirror insert), so this FK holds for a
    // shed_id fallback too, not only a "real" location_id.
    location_id: varchar('location_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'restrict' },
    ),
    data_entry_level: varchar('data_entry_level', { length: 10 })
      .default('SHED')
      .notNull(), // FARM, SHED, PEN
    scheduler_status: varchar('scheduler_status', { length: 20 })
      .default('DRAFT')
      .notNull(), // DRAFT, ACTIVE, COMPLETED, SUSPENDED
    effective_from: date('effective_from', { mode: 'string' }).notNull(),
    effective_to: date('effective_to', { mode: 'string' }),
    actual_end_date: date('actual_end_date', { mode: 'string' }),
    animal_count: decimal('animal_count', {
      precision: 14,
      scale: 4,
    }).notNull(),
    auto_generated: boolean('auto_generated').default(true).notNull(),
    // The system_scheduler this header's lines were copied from, when the user
    // accepted one — a record of origin only; the lines are a snapshot.
    system_scheduler_id: varchar('system_scheduler_id', { length: 36 }),
    approved_by: varchar('approved_by', { length: 36 }),
    approved_at: timestamp('approved_at', { mode: 'string' }),
    notes: text('notes'),
    extension_config: json('extension_config'),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // "One scheduler_header per batch per stage" — the spec's own words.
    uqBatchStage: uniqueIndex('uq_scheduler_header_batch_stage').on(
      table.batch_id,
      table.stage_id,
    ),
    uqCompanyNo: uniqueIndex('uq_scheduler_header_company_no').on(
      table.company_id,
      table.scheduler_no,
    ),
  }),
);

/**
 * One row per parameter (feed, medicine, vaccine, KPI check, overhead cost,
 * resource booking, inter-batch transfer) captured on a scheduler_header's
 * daily data-entry screen. Which columns apply is governed entirely by
 * line_type — see the "LINE TYPE REFERENCE" sheet in
 * Master Templates/Schedule_master_template.xlsx, enforced in
 * scheduler-header.service.ts's per-type validation, not in the schema.
 *
 * Deliberately does NOT store uom/resource_name — the template marks those
 * CALC (auto-flow, read-only), so they're resolved via join to item_master/
 * resource_master at read time instead of duplicated here, where an edit to
 * the source master would otherwise silently drift. item_description is the
 * one exception: TDD explicitly calls it out as free-editable, not CALC.
 */
export const schedulerLine = mysqlTable(
  'scheduler_line',
  {
    line_id: varchar('line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    scheduler_id: varchar('scheduler_id', { length: 36 }).notNull(),
    // Unique per scheduler_id (uqSchedulerLineSeq below) — the data-entry screen
    // groups rows by line_type first, then orders by this within that group.
    line_seq: int('line_seq').notNull(),
    line_type: varchar('line_type', { length: 20 }).notNull(), // CONSUMPTION, OUTPUT, DESCRIPTIVE, OVERHEAD, RESOURCE, TRANSFER
    activity_name: varchar('activity_name', { length: 200 }).notNull(),
    // Auto-flows from scheduler_header.stage_id — every line under one header
    // belongs to that header's single stage; stored redundantly (not just
    // derived via join) because the TDD names it as its own line-level field.
    stage_id: varchar('stage_id', { length: 36 }).references(
      () => stageMaster.stage_id,
      { onDelete: 'restrict' },
    ),
    occurrence: varchar('occurrence', { length: 10 })
      .default('DAILY')
      .notNull(), // DAILY, WEEKLY, MONTHLY, ONCE, CUSTOM
    start_day: int('start_day').default(1).notNull(),
    end_day: int('end_day'),
    day_of_week: int('day_of_week'), // 1=Monday..7=Sunday — required when occurrence = WEEKLY
    is_mandatory: boolean('is_mandatory').default(false).notNull(),
    source: varchar('source', { length: 10 }).default('AUTO').notNull(), // AUTO, MANUAL
    lifecycle_ref_id: varchar('lifecycle_ref_id', { length: 36 }),
    nob_id: varchar('nob_id', { length: 36 }),
    lob_id: varchar('lob_id', { length: 36 }),
    item_id: varchar('item_id', { length: 36 }).references(
      () => itemMaster.item_id,
      { onDelete: 'restrict' },
    ), // CONSUMPTION / OUTPUT
    // Free-editable, unlike uom/resource_name — pre-filled from item_master.item_name
    // when auto-generated, but the TDD explicitly wants this writable afterward.
    item_description: varchar('item_description', { length: 200 }),
    standard_qty: decimal('standard_qty', { precision: 18, scale: 6 }),
    qty_basis: varchar('qty_basis', { length: 20 }), // PER_HEAD (standard x animals), TOTAL_BATCH (the standard is the whole stage's)
    allow_qty_edit: boolean('allow_qty_edit').default(true).notNull(),
    lot_required: boolean('lot_required').default(false).notNull(),
    creates_inventory: boolean('creates_inventory').default(false).notNull(), // OUTPUT only
    output_lot_auto: boolean('output_lot_auto').default(true).notNull(), // OUTPUT only
    output_basis: varchar('output_basis', { length: 20 }), // PER_SOW, PER_PEN, PER_BATCH
    // TRANSFER only — posting this line auto-creates (or reuses) the destination
    // batch's scheduler_header for its current stage, instead of waiting on a
    // separate stage transition.
    auto_triggers_stage: boolean('auto_triggers_stage')
      .default(false)
      .notNull(),
    kpi_metric: varchar('kpi_metric', { length: 50 }), // DESCRIPTIVE only — BODY_WEIGHT, FCR, MORTALITY_COUNT, ...
    kpi_uom: varchar('kpi_uom', { length: 20 }),
    std_value: decimal('std_value', { precision: 18, scale: 4 }),
    lower_alert_limit: decimal('lower_alert_limit', {
      precision: 18,
      scale: 4,
    }),
    upper_alert_limit: decimal('upper_alert_limit', {
      precision: 18,
      scale: 4,
    }),
    alert_severity: varchar('alert_severity', { length: 10 }).default(
      'WARNING',
    ), // INFO, WARNING, CRITICAL
    capture_per: varchar('capture_per', { length: 20 }), // AVERAGE, TOTAL, PER_HEAD — DESCRIPTIVE only
    overhead_category: varchar('overhead_category', { length: 30 }), // OVERHEAD only
    gl_account: varchar('gl_account', { length: 20 }), // OVERHEAD / RESOURCE — gl_account_master.account_code
    estimated_cost: decimal('estimated_cost', { precision: 18, scale: 4 }),
    resource_id: varchar('resource_id', { length: 36 }).references(
      () => resourceMaster.resource_id,
      { onDelete: 'restrict' },
    ), // RESOURCE only
    is_active: boolean('is_active').default(true).notNull(),
    extension_config: json('extension_config'),
  },
  (table) => ({
    schedulerFk: foreignKey({
      columns: [table.scheduler_id],
      foreignColumns: [schedulerHeader.scheduler_id],
      name: 'scheduler_line_scheduler_id_fk',
    }).onDelete('cascade'),
    lifecycleFk: foreignKey({
      columns: [table.lifecycle_ref_id],
      foreignColumns: [breedLifecycleStages.lifecycle_id],
      name: 'scheduler_line_lifecycle_ref_fk',
    }).onDelete('set null'),
    uqSchedulerLineSeq: uniqueIndex('uq_scheduler_line_scheduler_seq').on(
      table.scheduler_id,
      table.line_seq,
    ),
  }),
);

/** Specific day numbers (from batch/stage start) a CUSTOM-occurrence line appears on
 * — e.g. a vaccination on day 7, 21 and 35. Replaces the xlsx's redundant
 * scheduler_line.custom_days JSONB column (the sheet defines both; this normalized,
 * queryable child table is the one kept). */
export const schedulerLineCustomDays = mysqlTable(
  'scheduler_line_custom_days',
  {
    custom_day_id: varchar('custom_day_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    line_id: varchar('line_id', { length: 36 })
      .notNull()
      .references(() => schedulerLine.line_id, { onDelete: 'cascade' }),
    day_number: int('day_number').notNull(),
    day_label: varchar('day_label', { length: 50 }),
    is_active: boolean('is_active').default(true).notNull(),
  },
  (table) => ({
    uqLineDay: uniqueIndex('uq_scheduler_line_custom_days_line_day').on(
      table.line_id,
      table.day_number,
    ),
  }),
);

/**
 * A stage's standard activities with no batch — the template a batch's
 * scheduler_header copies its lines from when the user accepts it at batch
 * creation or stage transfer. Kept in its own tables, not as a batch-less
 * scheduler_header, because every reader of scheduler_header/scheduler_line
 * (feed forecast, data entry, costing) takes a row there as a real batch's
 * plan. The copy is a snapshot: editing a system scheduler never touches a
 * batch scheduler already made from it.
 *
 * One per company + LOB + stage code + breed. Matched on stage_code, not
 * stage_id: a stage exists both as the tenant template row and as the
 * company's own copy, and batches point at either, so the same stage has two
 * ids. breed_id NULL means "every breed", and a breed-specific row wins over
 * it; breed_key ('*' for NULL) carries the uniqueness because MySQL lets
 * NULLs repeat in a unique index.
 */
export const systemScheduler = mysqlTable(
  'system_scheduler',
  {
    system_scheduler_id: varchar('system_scheduler_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    lob_id: varchar('lob_id', { length: 36 })
      .notNull()
      .references(() => lobMaster.lob_id, { onDelete: 'restrict' }),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    stage_id: varchar('stage_id', { length: 36 })
      .notNull()
      .references(() => stageMaster.stage_id, { onDelete: 'restrict' }),
    stage_code: varchar('stage_code', { length: 50 }).notNull(),
    breed_id: varchar('breed_id', { length: 36 }).references(
      () => breedMaster.breed_id,
      { onDelete: 'restrict' },
    ),
    breed_key: varchar('breed_key', { length: 36 }).default('*').notNull(),
    scheduler_name: varchar('scheduler_name', { length: 150 }).notNull(),
    data_entry_level: varchar('data_entry_level', { length: 10 })
      .default('SHED')
      .notNull(), // FARM, SHED, PEN
    is_active: boolean('is_active').default(true).notNull(),
    notes: text('notes'),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    uqCompanyStageBreed: uniqueIndex(
      'uq_system_scheduler_company_stage_breed',
    ).on(table.company_id, table.lob_id, table.stage_code, table.breed_key),
  }),
);

/** A system scheduler's activity — scheduler_line's columns less the batch-only
 * ones (stage/nob/lob flow from the header; source and lifecycle_ref_id belong
 * to the batch copy). Validated by the same LINE TYPE REFERENCE rules. */
export const systemSchedulerLine = mysqlTable(
  'system_scheduler_line',
  {
    line_id: varchar('line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    system_scheduler_id: varchar('system_scheduler_id', {
      length: 36,
    }).notNull(),
    line_seq: int('line_seq').notNull(),
    line_type: varchar('line_type', { length: 20 }).notNull(),
    activity_name: varchar('activity_name', { length: 200 }).notNull(),
    occurrence: varchar('occurrence', { length: 10 })
      .default('DAILY')
      .notNull(),
    start_day: int('start_day').default(1).notNull(),
    end_day: int('end_day'),
    day_of_week: int('day_of_week'),
    is_mandatory: boolean('is_mandatory').default(false).notNull(),
    item_id: varchar('item_id', { length: 36 }).references(
      () => itemMaster.item_id,
      { onDelete: 'restrict' },
    ),
    item_description: varchar('item_description', { length: 200 }),
    standard_qty: decimal('standard_qty', { precision: 18, scale: 6 }),
    qty_basis: varchar('qty_basis', { length: 20 }),
    allow_qty_edit: boolean('allow_qty_edit').default(true).notNull(),
    lot_required: boolean('lot_required').default(false).notNull(),
    creates_inventory: boolean('creates_inventory').default(false).notNull(),
    output_lot_auto: boolean('output_lot_auto').default(true).notNull(),
    output_basis: varchar('output_basis', { length: 20 }),
    auto_triggers_stage: boolean('auto_triggers_stage')
      .default(false)
      .notNull(),
    kpi_metric: varchar('kpi_metric', { length: 50 }),
    kpi_uom: varchar('kpi_uom', { length: 20 }),
    std_value: decimal('std_value', { precision: 18, scale: 4 }),
    lower_alert_limit: decimal('lower_alert_limit', {
      precision: 18,
      scale: 4,
    }),
    upper_alert_limit: decimal('upper_alert_limit', {
      precision: 18,
      scale: 4,
    }),
    alert_severity: varchar('alert_severity', { length: 10 }).default(
      'WARNING',
    ),
    capture_per: varchar('capture_per', { length: 20 }),
    overhead_category: varchar('overhead_category', { length: 30 }),
    gl_account: varchar('gl_account', { length: 20 }),
    estimated_cost: decimal('estimated_cost', { precision: 18, scale: 4 }),
    resource_id: varchar('resource_id', { length: 36 }).references(
      () => resourceMaster.resource_id,
      { onDelete: 'restrict' },
    ),
    is_active: boolean('is_active').default(true).notNull(),
  },
  (table) => ({
    systemSchedulerFk: foreignKey({
      columns: [table.system_scheduler_id],
      foreignColumns: [systemScheduler.system_scheduler_id],
      name: 'system_scheduler_line_header_fk',
    }).onDelete('cascade'),
    uqSystemSchedulerLineSeq: uniqueIndex('uq_system_scheduler_line_seq').on(
      table.system_scheduler_id,
      table.line_seq,
    ),
  }),
);

/** Day numbers of a CUSTOM-occurrence system line — same shape as scheduler_line_custom_days. */
export const systemSchedulerLineCustomDays = mysqlTable(
  'system_scheduler_line_custom_days',
  {
    custom_day_id: varchar('custom_day_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    line_id: varchar('line_id', { length: 36 })
      .notNull()
      .references(() => systemSchedulerLine.line_id, { onDelete: 'cascade' }),
    day_number: int('day_number').notNull(),
  },
  (table) => ({
    uqLineDay: uniqueIndex('uq_system_scheduler_line_custom_days_line_day').on(
      table.line_id,
      table.day_number,
    ),
  }),
);

/**
 * One row per (scheduler_line, entry_date) — what a farmer actually entered on the
 * daily data-entry screen, and what posting resulted from it. `posted`/`posting_reference`
 * record the outcome of BatchDailyDataService's per-line_type dispatch (see the "LINE TYPE
 * REFERENCE" sheet's "Posting Engine Action" column): CONSUMPTION/OUTPUT reference an
 * inventory_ledger row, OVERHEAD/RESOURCE a GL journal, TRANSFER the destination batch_id;
 * DESCRIPTIVE never posts (batch_daily_data is itself the record) but can still set
 * alert_triggered when the value breaches the line's lower/upper_alert_limit.
 */
export const batchDailyData = mysqlTable(
  'batch_daily_data',
  {
    entry_id: varchar('entry_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull(),
    line_id: varchar('line_id', { length: 36 })
      .notNull()
      .references(() => schedulerLine.line_id, { onDelete: 'restrict' }),
    batch_id: varchar('batch_id', { length: 36 })
      .notNull()
      .references(() => batchHeader.batch_id, { onDelete: 'restrict' }),
    // Null for BATCH_WISE batches (the row applies to the whole batch). Set
    // for ANIMAL_WISE batches — the same nullable per-row-attribution pattern
    // batch_transaction.animal_id already uses.
    animal_id: varchar('animal_id', { length: 36 }).references(
      () => animalRegister.animal_id,
      { onDelete: 'set null' },
    ),
    entry_date: date('entry_date', { mode: 'string' }).notNull(),
    entered_value: decimal('entered_value', { precision: 18, scale: 6 }),
    entered_text: varchar('entered_text', { length: 500 }),
    lot_id: varchar('lot_id', { length: 36 }),
    lot_no: varchar('lot_no', { length: 80 }),
    serial_no: varchar('serial_no', { length: 100 }),
    resource_id: varchar('resource_id', { length: 36 }),
    // Chosen at entry (0148): the item an OUTPUT takes out of the batch, when not the line's own; the batch a TRANSFER
    // or a weaning sends head to. Kept on the draft so posting the day uses them.
    item_id: varchar('item_id', { length: 36 }),
    destination_batch_id: varchar('destination_batch_id', { length: 36 }),
    // The other boars a semen collection is pooled with (0152): a JSON array of animal ids; null on every other row.
    pool_animal_ids: text('pool_animal_ids'),
    // MORTALITY lines: the Reason Master reason (category MORTALITY) picked for the death, kept on the draft so
    // posting the day records it on the animal.
    reason_id: varchar('reason_id', { length: 36 }),
    posted: boolean('posted').default(false).notNull(),
    posting_reference: varchar('posting_reference', { length: 36 }), // inventory_ledger.ledger_id, journal_header.journal_id, or destination batch_id
    alert_triggered: boolean('alert_triggered').default(false).notNull(),
    alert_note: varchar('alert_note', { length: 500 }),
    remarks: varchar('remarks', { length: 500 }),
    // Checkpoint 28: empty bags counted for a bagged-feed consumption entry (0169).
    empty_bags: int('empty_bags'),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // MySQL treats every NULL as distinct in a UNIQUE index, so a plain
    // UNIQUE(line_id, entry_date, animal_id) would silently stop enforcing
    // "one row per line/date for the whole batch" the moment animal_id is
    // nullable — multiple NULL-animal rows for the same (line_id, entry_date)
    // would no longer collide. The coalesce(...) expression substitutes a fixed
    // sentinel for NULL so the constraint still holds for BATCH_WISE rows,
    // while still letting distinct animals collide on their own real id for
    // ANIMAL_WISE rows.
    uqLineDate: uniqueIndex('uq_batch_daily_data_line_date').on(
      table.line_id,
      table.entry_date,
      sql`(coalesce(${table.animal_id}, ''))`,
    ),
  }),
);

/**
 * Data Entry mortality line, registered batches only (Rishi, 12 Oct): the count entered must be matched by the
 * animals that died, each with its dead body weight and a reason (a Reason Master row, or free text when the
 * master has none). batch_mortality_detail cannot hold this - it is 1:1 with a batch_transaction, and a daily
 * entry creates none. `posted` is false while the choice is saved with a draft, true once the day is posted.
 */
export const batchMortalityAnimal = mysqlTable(
  'batch_mortality_animal',
  {
    detail_id: varchar('detail_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull(),
    batch_id: varchar('batch_id', { length: 36 }).notNull(),
    line_id: varchar('line_id', { length: 36 }).notNull(),
    entry_date: date('entry_date', { mode: 'string' }).notNull(),
    animal_id: varchar('animal_id', { length: 36 }),
    dead_weight_kg: decimal('dead_weight_kg', {
      precision: 10,
      scale: 3,
    }).notNull(),
    reason_id: varchar('reason_id', { length: 36 }),
    reason_text: varchar('reason_text', { length: 200 }),
    // Where the body went (TDD row 10 "Disposal Destination"), kept with the draft until the death is posted.
    disposal_destination: varchar('disposal_destination', { length: 100 }),
    posted: boolean('posted').default(false).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    uqLineDateAnimal: uniqueIndex('uq_bma_line_date_animal').on(
      table.line_id,
      table.entry_date,
      table.animal_id,
    ),
  }),
);

/**
 * Append-only log of every batch/stage/location movement an animal makes —
 * the single source both the animal-detail HISTORY tab and the LOCATION
 * TRACEABILITY tab read (Rishi's decision, 2026-09-08: "Both read one
 * append-only animal_movement_log rather than two tables, so the two tabs
 * cannot disagree about the same move").
 *
 * animal_register.current_batch_id/current_stage_id/current_location_id are
 * CURRENT state only and get overwritten on every move — this table is where
 * "where has this animal been" actually lives. Never updated or deleted, only
 * inserted to; a later move never rewrites an earlier row.
 */
export const animalMovementLog = mysqlTable(
  'animal_movement_log',
  {
    movement_id: varchar('movement_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    animal_id: varchar('animal_id', { length: 36 })
      .notNull()
      .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
    // PURCHASE, ASSIGN, TRANSFER, STAGE_CHANGE, RELOCATE, UNASSIGN, MORTALITY, OUTPUT, CULL
    movement_type: varchar('movement_type', { length: 20 }).notNull(),
    event_date: date('event_date', { mode: 'string' }).notNull(),
    from_batch_id: varchar('from_batch_id', { length: 36 }),
    to_batch_id: varchar('to_batch_id', { length: 36 }),
    from_stage_id: varchar('from_stage_id', { length: 36 }),
    to_stage_id: varchar('to_stage_id', { length: 36 }),
    from_location_id: varchar('from_location_id', { length: 36 }),
    to_location_id: varchar('to_location_id', { length: 36 }),
    // Source document's own number, e.g. batch_transfer.transfer_no — the
    // HISTORY tab's "ENTRY NO." column.
    entry_no: varchar('entry_no', { length: 50 }),
    reason: varchar('reason', { length: 200 }),
    remarks: text('remarks'),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_animal_movement_log_animal').on(
      table.animal_id,
      table.event_date,
    ),
    foreignKey({
      columns: [table.from_batch_id],
      foreignColumns: [batchHeader.batch_id],
      name: 'aml_from_batch_fk',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.to_batch_id],
      foreignColumns: [batchHeader.batch_id],
      name: 'aml_to_batch_fk',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.from_stage_id],
      foreignColumns: [stageMaster.stage_id],
      name: 'aml_from_stage_fk',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.to_stage_id],
      foreignColumns: [stageMaster.stage_id],
      name: 'aml_to_stage_fk',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.from_location_id],
      foreignColumns: [locationMaster.location_id],
      name: 'aml_from_location_fk',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.to_location_id],
      foreignColumns: [locationMaster.location_id],
      name: 'aml_to_location_fk',
    }).onDelete('set null'),
  ],
);

/**
 * ANIMAL_WISE only. One row per (batch, stage, date): LOCKED once "POST STAGE
 * DATA" succeeds — every mandatory line for every animal currently in that
 * stage on that date is filled — after which postEntry() refuses further
 * writes against it. REOPENED is a direct, audit-logged, permissioned action.
 */
export const batchDataEntryLock = mysqlTable(
  'batch_data_entry_lock',
  {
    lock_id: varchar('lock_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull(),
    batch_id: varchar('batch_id', { length: 36 })
      .notNull()
      .references(() => batchHeader.batch_id, { onDelete: 'restrict' }),
    stage_id: varchar('stage_id', { length: 36 })
      .notNull()
      .references(() => stageMaster.stage_id, { onDelete: 'restrict' }),
    entry_date: date('entry_date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 10 }).notNull(), // LOCKED, REOPENED
    locked_by: varchar('locked_by', { length: 36 }),
    locked_at: timestamp('locked_at', { mode: 'string' }),
    reopened_by: varchar('reopened_by', { length: 36 }),
    reopened_at: timestamp('reopened_at', { mode: 'string' }),
    reopen_reason: varchar('reopen_reason', { length: 500 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    uqBatchStageDate: uniqueIndex(
      'uq_batch_data_entry_lock_batch_stage_date',
    ).on(table.batch_id, table.stage_id, table.entry_date),
  }),
);

export const notificationAlertLog = mysqlTable(
  'notification_alert_log',
  {
    alert_id: varchar('alert_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    batch_id: varchar('batch_id', { length: 36 }).references(
      () => batchHeader.batch_id,
      { onDelete: 'cascade' },
    ),
    // References scheduler_line.line_id (loose pointer, no FK — same pattern as
    // transaction_id below). Named line_id rather than the old table's "spl_id"
    // now that scheduler_parameter_line no longer exists.
    line_id: varchar('line_id', { length: 36 }),
    transaction_id: varchar('transaction_id', { length: 36 }),
    alert_type: varchar('alert_type', { length: 40 })
      .default('KPI_DEVIATION')
      .notNull(),
    severity: varchar('severity', { length: 10 }).notNull(), // INFO, WARNING, CRITICAL
    title: varchar('title', { length: 200 }).notNull(),
    message: text('message').notNull(),
    activity_name: varchar('activity_name', { length: 200 }),
    kpi_mode: varchar('kpi_mode', { length: 10 }),
    expected_value: decimal('expected_value', { precision: 18, scale: 4 }),
    actual_value: decimal('actual_value', { precision: 18, scale: 4 }),
    deviation_amount: decimal('deviation_amount', { precision: 18, scale: 4 }),
    deviation_pct: decimal('deviation_pct', { precision: 8, scale: 2 }),
    kpi_min: decimal('kpi_min', { precision: 18, scale: 4 }),
    kpi_max: decimal('kpi_max', { precision: 18, scale: 4 }),
    is_read: boolean('is_read').default(false).notNull(),
    read_by: varchar('read_by', { length: 36 }),
    read_at: timestamp('read_at', { mode: 'string' }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    lineFk: foreignKey({
      columns: [table.line_id],
      foreignColumns: [schedulerLine.line_id],
      name: 'nal_line_id_fk',
    }).onDelete('restrict'),
    transactionFk: foreignKey({
      columns: [table.transaction_id],
      foreignColumns: [batchTransaction.transaction_id],
      name: 'nal_transaction_id_fk',
    }).onDelete('restrict'),
  }),
);

export const parameterMasterRelations = relations(
  parameterMaster,
  ({ one }) => ({
    item: one(itemMaster, {
      fields: [parameterMaster.item_id],
      references: [itemMaster.item_id],
    }),
    resource: one(resourceMaster, {
      fields: [parameterMaster.resource_id],
      references: [resourceMaster.resource_id],
    }),
  }),
);

export const schedulerHeaderRelations = relations(
  schedulerHeader,
  ({ one, many }) => ({
    batch: one(batchHeader, {
      fields: [schedulerHeader.batch_id],
      references: [batchHeader.batch_id],
    }),
    stage: one(stageMaster, {
      fields: [schedulerHeader.stage_id],
      references: [stageMaster.stage_id],
    }),
    breed: one(breedMaster, {
      fields: [schedulerHeader.breed_id],
      references: [breedMaster.breed_id],
    }),
    lines: many(schedulerLine),
  }),
);

export const schedulerLineRelations = relations(
  schedulerLine,
  ({ one, many }) => ({
    scheduler: one(schedulerHeader, {
      fields: [schedulerLine.scheduler_id],
      references: [schedulerHeader.scheduler_id],
    }),
    item: one(itemMaster, {
      fields: [schedulerLine.item_id],
      references: [itemMaster.item_id],
    }),
    resource: one(resourceMaster, {
      fields: [schedulerLine.resource_id],
      references: [resourceMaster.resource_id],
    }),
    lifecycleRef: one(breedLifecycleStages, {
      fields: [schedulerLine.lifecycle_ref_id],
      references: [breedLifecycleStages.lifecycle_id],
    }),
    customDays: many(schedulerLineCustomDays),
  }),
);

export const schedulerLineCustomDaysRelations = relations(
  schedulerLineCustomDays,
  ({ one }) => ({
    line: one(schedulerLine, {
      fields: [schedulerLineCustomDays.line_id],
      references: [schedulerLine.line_id],
    }),
  }),
);

export const batchDailyDataRelations = relations(batchDailyData, ({ one }) => ({
  line: one(schedulerLine, {
    fields: [batchDailyData.line_id],
    references: [schedulerLine.line_id],
  }),
  batch: one(batchHeader, {
    fields: [batchDailyData.batch_id],
    references: [batchHeader.batch_id],
  }),
}));

export const notificationAlertLogRelations = relations(
  notificationAlertLog,
  ({ one }) => ({
    batch: one(batchHeader, {
      fields: [notificationAlertLog.batch_id],
      references: [batchHeader.batch_id],
    }),
    schedulerLine: one(schedulerLine, {
      fields: [notificationAlertLog.line_id],
      references: [schedulerLine.line_id],
    }),
    transaction: one(batchTransaction, {
      fields: [notificationAlertLog.transaction_id],
      references: [batchTransaction.transaction_id],
    }),
  }),
);

// ==========================================
// 11c. QC / QR TRACEABILITY ENGINE
// Additive — reads batch_header/batch_input_line/batch_output_line for
// traceability, never writes to them. QC and QR generation are independent
// (a QR can exist with or without a linked QC record).
// ==========================================

// The client's QC Parameter Master (0247): QC Code (param_code), Description (param_name), QC Type (param_type), Unit of Measurement (uom),
// Min / Max / Target Value, Mandatory, Active. lob_id, pass_criteria, fail_criteria and grade_scale are not on that list: kept for rows
// that carry them, no longer entered on the form.
export const qcParameterMaster = mysqlTable(
  'qc_parameter_master',
  {
    param_id: varchar('param_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }), // null = tenant-wide template
    // null = applies to every line of business
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    param_code: varchar('param_code', { length: 50 }).notNull(),
    param_name: varchar('param_name', { length: 100 }).notNull(),
    param_type: varchar('param_type', { length: 20 }).notNull(), // NUMERIC, BOOLEAN (GRADE on older rows)
    uom: varchar('uom', { length: 20 }),
    min_value: decimal('min_value', { precision: 18, scale: 4 }),
    max_value: decimal('max_value', { precision: 18, scale: 4 }),
    target_value: decimal('target_value', { precision: 18, scale: 4 }),
    pass_criteria: text('pass_criteria'),
    fail_criteria: text('fail_criteria'),
    grade_scale: json('grade_scale'), // GRADE type: { "A": "2.0-2.5kg", "B": "1.8-2.0kg" }
    is_mandatory: boolean('is_mandatory').default(true).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_qc_parameter_company_code').on(
      table.tenant_id,
      table.company_id,
      table.param_code,
    ),
  ],
);

export const qcBatchDetail = mysqlTable('qc_batch_detail', {
  qc_id: varchar('qc_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 }).notNull(),
  source_batch_id: varchar('source_batch_id', { length: 36 })
    .notNull()
    .references(() => batchHeader.batch_id, { onDelete: 'restrict' }),
  output_line_id: varchar('output_line_id', { length: 36 }).references(
    () => batchOutputLine.line_id,
    { onDelete: 'restrict' },
  ),
  qc_date: date('qc_date', { mode: 'string' }).notNull(),
  inspector_id: varchar('inspector_id', { length: 36 }).references(
    () => userMaster.user_id,
    { onDelete: 'restrict' },
  ),
  total_qty_received: decimal('total_qty_received', {
    precision: 18,
    scale: 4,
  }).notNull(),
  pass_qty: decimal('pass_qty', { precision: 18, scale: 4 })
    .default('0.0000')
    .notNull(),
  fail_qty: decimal('fail_qty', { precision: 18, scale: 4 })
    .default('0.0000')
    .notNull(),
  hold_qty: decimal('hold_qty', { precision: 18, scale: 4 })
    .default('0.0000')
    .notNull(),
  grade_a_qty: decimal('grade_a_qty', { precision: 18, scale: 4 }),
  grade_b_qty: decimal('grade_b_qty', { precision: 18, scale: 4 }),
  grade_c_qty: decimal('grade_c_qty', { precision: 18, scale: 4 }),
  overall_result: varchar('overall_result', { length: 20 }).notNull(), // PASS, FAIL, CONDITIONAL
  disposition: varchar('disposition', { length: 30 }).notNull(), // ACCEPT, REJECT, REWORK, QUARANTINE, CONDITIONAL_ACCEPT
  qc_notes: text('qc_notes'),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const qcParamResult = mysqlTable('qc_param_result', {
  result_id: varchar('result_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  qc_id: varchar('qc_id', { length: 36 })
    .notNull()
    .references(() => qcBatchDetail.qc_id, { onDelete: 'cascade' }),
  param_id: varchar('param_id', { length: 36 })
    .notNull()
    .references(() => qcParameterMaster.param_id, { onDelete: 'restrict' }),
  actual_value: varchar('actual_value', { length: 200 }).notNull(),
  result_status: varchar('result_status', { length: 10 }).notNull(), // PASS, FAIL
  grade_assigned: varchar('grade_assigned', { length: 10 }),
  notes: text('notes'),
});

export const qrCodeMaster = mysqlTable('qr_code_master', {
  qr_id: varchar('qr_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 }).notNull(),
  batch_id: varchar('batch_id', { length: 36 })
    .notNull()
    .references(() => batchHeader.batch_id, { onDelete: 'restrict' }),
  output_line_id: varchar('output_line_id', { length: 36 }).references(
    () => batchOutputLine.line_id,
    { onDelete: 'restrict' },
  ),
  qc_id: varchar('qc_id', { length: 36 }).references(
    () => qcBatchDetail.qc_id,
    { onDelete: 'restrict' },
  ),
  item_id: varchar('item_id', { length: 36 })
    .notNull()
    .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
  lot_no: varchar('lot_no', { length: 100 }),
  pack_no: varchar('pack_no', { length: 50 }).notNull(),
  production_date: date('production_date', { mode: 'string' }).notNull(),
  expiry_date: date('expiry_date', { mode: 'string' }),
  net_weight: decimal('net_weight', { precision: 10, scale: 4 }).notNull(),
  gross_weight: decimal('gross_weight', { precision: 10, scale: 4 }),
  pack_uom: varchar('pack_uom', { length: 20 }).notNull(),
  warehouse_id: varchar('warehouse_id', { length: 36 }).references(
    () => locationMaster.location_id,
    { onDelete: 'restrict' },
  ),
  grade: varchar('grade', { length: 10 }),
  origin_batch_chain: json('origin_batch_chain'),
  breed: varchar('breed', { length: 100 }),
  qr_data: json('qr_data').notNull(),
  generated_at: timestamp('generated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  generated_by: varchar('generated_by', { length: 36 }),
  is_voided: boolean('is_voided').default(false).notNull(),
});

export const qcParameterMasterRelations = relations(
  qcParameterMaster,
  ({ one }) => ({
    lob: one(lobMaster, {
      fields: [qcParameterMaster.lob_id],
      references: [lobMaster.lob_id],
    }),
  }),
);

export const qcBatchDetailRelations = relations(
  qcBatchDetail,
  ({ one, many }) => ({
    sourceBatch: one(batchHeader, {
      fields: [qcBatchDetail.source_batch_id],
      references: [batchHeader.batch_id],
    }),
    outputLine: one(batchOutputLine, {
      fields: [qcBatchDetail.output_line_id],
      references: [batchOutputLine.line_id],
    }),
    inspector: one(userMaster, {
      fields: [qcBatchDetail.inspector_id],
      references: [userMaster.user_id],
    }),
    paramResults: many(qcParamResult),
  }),
);

export const qcParamResultRelations = relations(qcParamResult, ({ one }) => ({
  qcBatch: one(qcBatchDetail, {
    fields: [qcParamResult.qc_id],
    references: [qcBatchDetail.qc_id],
  }),
  parameter: one(qcParameterMaster, {
    fields: [qcParamResult.param_id],
    references: [qcParameterMaster.param_id],
  }),
}));

export const qrCodeMasterRelations = relations(qrCodeMaster, ({ one }) => ({
  batch: one(batchHeader, {
    fields: [qrCodeMaster.batch_id],
    references: [batchHeader.batch_id],
  }),
  outputLine: one(batchOutputLine, {
    fields: [qrCodeMaster.output_line_id],
    references: [batchOutputLine.line_id],
  }),
  qcBatch: one(qcBatchDetail, {
    fields: [qrCodeMaster.qc_id],
    references: [qcBatchDetail.qc_id],
  }),
  item: one(itemMaster, {
    fields: [qrCodeMaster.item_id],
    references: [itemMaster.item_id],
  }),
  warehouse: one(locationMaster, {
    fields: [qrCodeMaster.warehouse_id],
    references: [locationMaster.location_id],
  }),
}));

export const auditLog = mysqlTable('audit_log', {
  audit_id: varchar('audit_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 }).references(
    () => companyMaster.company_id,
    { onDelete: 'cascade' },
  ),
  user_id: varchar('user_id', { length: 36 }).references(
    () => userMaster.user_id,
    { onDelete: 'set null' },
  ),
  action: varchar('action', { length: 50 }).notNull(), // INSERT, UPDATE, DELETE, LOGIN, MFA_VERIFY, etc.
  entity_name: varchar('entity_name', { length: 100 }).notNull(), // e.g. company_master
  entity_id: varchar('entity_id', { length: 36 }).notNull(),
  old_values: json('old_values'),
  new_values: json('new_values'),
  ip_address: varchar('ip_address', { length: 50 }),
  user_agent: text('user_agent'),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const auditLogRelations = relations(auditLog, ({ one }) => ({
  company: one(companyMaster, {
    fields: [auditLog.company_id],
    references: [companyMaster.company_id],
  }),
  user: one(userMaster, {
    fields: [auditLog.user_id],
    references: [userMaster.user_id],
  }),
}));

export const notificationLog = mysqlTable('notification_log', {
  log_id: varchar('log_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
  recipient: varchar('recipient', { length: 255 }).notNull(),
  channel: varchar('channel', { length: 20 }).notNull(),
  message: text('message').notNull(),
  status: varchar('status', { length: 20 }).default('PENDING').notNull(),
  error_message: text('error_message'),
  sent_at: timestamp('sent_at', { mode: 'string' }).defaultNow().notNull(),
});

export const notificationLogRelations = relations(
  notificationLog,
  ({ one }) => ({
    company: one(companyMaster, {
      fields: [notificationLog.company_id],
      references: [companyMaster.company_id],
    }),
  }),
);

/**
 * Alerts and Notifications Master — feed workbook, Master Setup §4, one row
 * per notification rule. farm_id null = "ALL" farms. recipient_roles holds
 * role_master.role_code values as the client writes them (Q1). Plan B
 * evaluates FEED_BELOW_L1, FEED_ABOVE, DIET_CHANGE and REQ_DEADLINE, and
 * delivers IN_APP only.
 */
export const alertRule = mysqlTable(
  'alert_rule',
  {
    rule_id: varchar('rule_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'cascade' },
    ),
    notification_code: varchar('notification_code', { length: 20 }).notNull(),
    notification_name: varchar('notification_name', { length: 100 }).notNull(),
    event_type: varchar('event_type', { length: 40 }).notNull(),
    trigger_entity: varchar('trigger_entity', { length: 20 }).notNull(),
    threshold_reference: varchar('threshold_reference', { length: 20 })
      .default('FIXED_VALUE')
      .notNull(),
    threshold_value: decimal('threshold_value', { precision: 18, scale: 4 }),
    priority_level: varchar('priority_level', { length: 30 }).notNull(),
    recipient_roles: json('recipient_roles').$type<string[]>().notNull(),
    delivery_channel: varchar('delivery_channel', { length: 30 })
      .default('IN_APP')
      .notNull(),
    frequency: varchar('frequency', { length: 20 }).default('ONCE').notNull(),
    escalation_after_hours: int('escalation_after_hours'),
    escalation_role: varchar('escalation_role', { length: 50 }),
    farm_id: varchar('farm_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'set null' },
    ),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    uqCode: uniqueIndex('uq_alert_rule_code').on(
      table.tenant_id,
      table.company_id,
      table.notification_code,
    ),
  }),
);

/** Reporting Period Master (spec D20, migration 0121). One row per company and period; business_year and production_start_date are derived on save. */
/**
 * Accounting Period Master (Business Central's Accounting Periods): each row starts a period on its
 * Starting Date and runs to the day before the next row's; a row marked New Fiscal Year starts a fiscal
 * year. Kept alongside reporting_period (which the feed screens read); the Monthly Ops report (R12) reads this.
 */
export const accountingPeriod = mysqlTable(
  'accounting_period',
  {
    accounting_period_id: varchar('accounting_period_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'cascade' },
    ),
    starting_date: date('starting_date', { mode: 'string' }).notNull(),
    name: varchar('name', { length: 30 }).notNull(),
    new_fiscal_year: boolean('new_fiscal_year').default(false).notNull(),
    closed: boolean('closed').default(false).notNull(),
    date_locked: boolean('date_locked').default(false).notNull(),
    inventory_period_closed: boolean('inventory_period_closed')
      .default(false)
      .notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    uqStart: uniqueIndex('uq_accounting_period_start').on(
      table.tenant_id,
      table.company_id,
      table.starting_date,
    ),
  }),
);

export const reportingPeriod = mysqlTable(
  'reporting_period',
  {
    period_id: varchar('period_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'cascade' },
    ),
    period_code: varchar('period_code', { length: 20 }).notNull(),
    business_year: varchar('business_year', { length: 7 }).notNull(),
    start_date: date('start_date', { mode: 'string' }).notNull(),
    end_date: date('end_date', { mode: 'string' }).notNull(),
    stock_take_date: date('stock_take_date', { mode: 'string' }).notNull(),
    production_start_date: date('production_start_date', {
      mode: 'string',
    }).notNull(),
    is_active: boolean('is_active').default(false).notNull(),
    status: varchar('status', { length: 20 }).default('DRAFT').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
    // 0167: period close (r31/r32), separate from the master-data lifecycle `status`.
    period_status: varchar('period_status', { length: 10 })
      .default('OPEN')
      .notNull(), // OPEN, CLOSED
    closed_by: varchar('closed_by', { length: 36 }),
    closed_at: timestamp('closed_at', { mode: 'string' }),
    reopened_by: varchar('reopened_by', { length: 36 }),
    reopened_at: timestamp('reopened_at', { mode: 'string' }),
    reopen_reason: varchar('reopen_reason', { length: 500 }),
  },
  (table) => ({
    uqCode: uniqueIndex('uq_reporting_period_code').on(
      table.tenant_id,
      table.company_id,
      table.period_code,
    ),
    idxDates: index('idx_reporting_period_dates').on(
      table.tenant_id,
      table.company_id,
      table.start_date,
    ),
  }),
);

export const gmBudget = mysqlTable(
  'gm_budget',
  {
    budget_id: varchar('budget_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'cascade' },
    ),
    period_id: varchar('period_id', { length: 36 }).notNull(),
    farm_id: varchar('farm_id', { length: 36 }).notNull(),
    metric_code: varchar('metric_code', { length: 40 }).notNull(),
    amount_type: varchar('amount_type', { length: 10 }).notNull(),
    amount: decimal('amount', { precision: 18, scale: 4 }).notNull(),
    tolerance_pct: decimal('tolerance_pct', { precision: 6, scale: 2 }),
    notes: varchar('notes', { length: 500 }),
    is_active: boolean('is_active').default(true).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    idxLookup: index('idx_gm_budget_lookup').on(
      table.tenant_id,
      table.company_id,
      table.period_id,
      table.farm_id,
    ),
  }),
);

/**
 * In-app feed alerts raised from alert_rule (Plan B). active_key = dedup_key
 * while ACTIVE, NULL once RESOLVED: the unique index is what makes "one open
 * alert per rule and subject" (checkpoint 11) hold under concurrent postings.
 */
export const feedAlert = mysqlTable(
  'feed_alert',
  {
    alert_id: varchar('alert_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    farm_id: varchar('farm_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'cascade' },
    ),
    rule_id: varchar('rule_id', { length: 36 })
      .notNull()
      .references(() => alertRule.rule_id, { onDelete: 'cascade' }),
    notification_code: varchar('notification_code', { length: 20 }).notNull(),
    event_type: varchar('event_type', { length: 40 }).notNull(),
    priority_level: varchar('priority_level', { length: 30 }).notNull(),
    subject_type: varchar('subject_type', { length: 20 }).notNull(), // SILO, BATCH, REQUISITION
    subject_id: varchar('subject_id', { length: 36 }).notNull(),
    item_id: varchar('item_id', { length: 36 }),
    dedup_key: varchar('dedup_key', { length: 191 }).notNull(),
    active_key: varchar('active_key', { length: 191 }),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(), // ACTIVE, RESOLVED
    title: varchar('title', { length: 200 }).notNull(),
    message: text('message').notNull(),
    observed_value: decimal('observed_value', { precision: 18, scale: 4 }),
    threshold_value: decimal('threshold_value', { precision: 18, scale: 4 }),
    recipient_roles: json('recipient_roles').$type<string[]>().notNull(),
    escalation_role: varchar('escalation_role', { length: 50 }),
    escalated_at: timestamp('escalated_at', { mode: 'string' }),
    acknowledged_by: varchar('acknowledged_by', { length: 36 }),
    acknowledged_at: timestamp('acknowledged_at', { mode: 'string' }),
    raised_at: timestamp('raised_at', { mode: 'string' }).notNull(),
    last_notified_at: timestamp('last_notified_at', {
      mode: 'string',
    }).notNull(),
    notify_count: int('notify_count').default(1).notNull(),
    resolved_at: timestamp('resolved_at', { mode: 'string' }),
    resolved_reason: varchar('resolved_reason', { length: 20 }),
  },
  (table) => ({
    uqActive: uniqueIndex('uq_feed_alert_active_key').on(table.active_key),
    farmStatus: index('idx_feed_alert_farm_status').on(
      table.farm_id,
      table.status,
    ),
    companyStatus: index('idx_feed_alert_company_status').on(
      table.tenant_id,
      table.company_id,
      table.status,
    ),
  }),
);

/**
 * What the feed scheduler ran (0167). One row per job run; run_key (job|farm|period) is unique for a
 * SCHEDULED run, so a job runs once per farm and period however many ticks or API instances see it.
 * A MANUAL ("Run now") run has a NULL run_key and may repeat; the notices it raises are still
 * deduplicated by feed_alert's own unique active_key.
 */
export const feedScheduleLog = mysqlTable(
  'feed_schedule_log',
  {
    run_id: varchar('run_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull(),
    farm_id: varchar('farm_id', { length: 36 }),
    job_code: varchar('job_code', { length: 30 }).notNull(),
    trigger_type: varchar('trigger_type', { length: 20 }).notNull(), // SCHEDULED, MANUAL
    period_key: varchar('period_key', { length: 20 }).notNull(),
    run_key: varchar('run_key', { length: 191 }),
    status: varchar('status', { length: 20 }).default('RUNNING').notNull(), // RUNNING, DONE, FAILED
    summary: json('summary').$type<Record<string, unknown>>(),
    error_message: text('error_message'),
    started_at: timestamp('started_at', { mode: 'string' }).notNull(),
    finished_at: timestamp('finished_at', { mode: 'string' }),
    triggered_by: varchar('triggered_by', { length: 36 }),
  },
  (table) => ({
    uqRunKey: uniqueIndex('uq_feed_schedule_log_run_key').on(table.run_key),
    idxJob: index('idx_feed_schedule_log_job').on(
      table.tenant_id,
      table.job_code,
      table.started_at,
    ),
  }),
);

// ==========================================
// 9. INVENTORY ENGINE (Phase 3)
// ==========================================

// Append-only movement log. Rows are never updated or soft-deleted — corrections
// are made via new offsetting entries, matching standard ERP ledger practice.
export const inventoryLedger = mysqlTable(
  'inventory_ledger',
  {
    ledger_id: varchar('ledger_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    // Readable Entry No. (1, 2, 3 ...) per tenant, assigned by the trg_inventory_ledger_entry_no
    // trigger on insert (migration 0139); leave it out of inserts. ledger_id stays the internal key.
    entry_no: bigint('entry_no', { mode: 'number', unsigned: true })
      .notNull()
      .default(0),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    item_id: varchar('item_id', { length: 36 }).references(
      () => itemMaster.item_id,
      { onDelete: 'restrict' },
    ),
    item_code: varchar('item_code', { length: 255 }).notNull(), // denormalized snapshot at posting time
    item_description: varchar('item_description', { length: 200 }).notNull(),
    document_type: varchar('document_type', { length: 30 }).notNull(), // GOODS_RECEIPT, TRANSFER, ADJUSTMENT, BATCH (older rows may hold GOODS_ISSUE)
    document_no: varchar('document_no', { length: 50 }).notNull(),
    document_line_id: varchar('document_line_id', { length: 36 }),
    posting_date: date('posting_date', { mode: 'string' }).notNull(),
    external_reference_no: varchar('external_reference_no', { length: 50 }),
    // 0216: set on the offsetting row a reversal writes — the ledger_id it reverses. A reversal keeps the transaction type of
    // the entry it offsets (there is no REVERSAL transaction type); this column is what marks it.
    reversal_of_ledger_id: varchar('reversal_of_ledger_id', { length: 36 }),
    // 0217: the G/L Mapping transaction type this row posts under when it is not transaction_type — a bio-asset batch's feed is a
    // CONSUMPTION here and posts as BIO_CONSUMPTION_PREMATURE (capitalised) or BIO_CONSUMPTION_MATURE (expensed); its output posts as
    // BIO_OUTPUT and a harvest as BIO_HARVEST. Null for every other row.
    gl_mapping_type: varchar('gl_mapping_type', { length: 30 }),
    entry_type: varchar('entry_type', { length: 20 }).notNull(), // POSITIVE, NEGATIVE, TRANSFER, OVERHEAD, DESCRIPTIVE
    transaction_type: varchar('transaction_type', { length: 30 }).notNull(), // PURCHASE, CONSUMPTION, OUTPUT, TRANSFER_SHIPMENT, TRANSFER_RECEIPT, SALES, VARIANCE_POSITIVE, VARIANCE_NEGATIVE
    quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(), // signed
    remaining_quantity: decimal('remaining_quantity', {
      precision: 18,
      scale: 4,
    }), // meaningful on POSITIVE entries only
    uom: varchar('uom', { length: 20 }).notNull(),
    uom_conversion_factor: decimal('uom_conversion_factor', {
      precision: 18,
      scale: 6,
    }),
    alternate_quantity: decimal('alternate_quantity', {
      precision: 18,
      scale: 4,
    }),
    rate: decimal('rate', { precision: 18, scale: 6 }),
    amount: decimal('amount', { precision: 18, scale: 4 }),
    lot_no: varchar('lot_no', { length: 50 }),
    serial_no: text('serial_no'),
    expiry_date: date('expiry_date', { mode: 'string' }),
    batch_no: varchar('batch_no', { length: 50 }), // denormalized from batch_header.batch_no (Phase 5) for query convenience
    location_id: varchar('location_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'restrict' },
    ),
    warehouse_id: varchar('warehouse_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'restrict' },
    ),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    category_id: varchar('category_id', { length: 36 }).references(
      () => itemCategoryMaster.category_id,
      { onDelete: 'restrict' },
    ),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    reversalOfIndex: index('idx_inventory_ledger_reversal_of').on(
      table.reversal_of_ledger_id,
    ),
    countCutoffIndex: index('idx_inventory_ledger_count_cutoff').on(
      table.tenant_id,
      table.company_id,
      table.warehouse_id,
      table.posting_date,
      table.created_at,
    ),
  }),
);

// FIFO matching: which inbound (receipt) ledger rows an outbound (consumption)
// ledger row drew its quantity/cost from.
export const inventoryApplication = mysqlTable(
  'inventory_application',
  {
    application_id: varchar('application_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    // The readable code (APP-00001), from the company's ITEM_APPLICATION series; unique per company (0193).
    application_no: varchar('application_no', { length: 50 }),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    inbound_ledger_id: varchar('inbound_ledger_id', { length: 36 }).notNull(),
    outbound_ledger_id: varchar('outbound_ledger_id', { length: 36 }).notNull(),
    // Entry Nos. of the two ledger rows, filled by trg_inventory_application_entry_no on insert.
    inbound_entry_no: bigint('inbound_entry_no', {
      mode: 'number',
      unsigned: true,
    })
      .notNull()
      .default(0),
    outbound_entry_no: bigint('outbound_entry_no', {
      mode: 'number',
      unsigned: true,
    })
      .notNull()
      .default(0),
    applied_qty: decimal('applied_qty', { precision: 18, scale: 4 }).notNull(),
    applied_cost_amount: decimal('applied_cost_amount', {
      precision: 18,
      scale: 4,
    }).notNull(),
    application_date: date('application_date', { mode: 'string' }).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    inboundLedgerFk: foreignKey({
      columns: [table.inbound_ledger_id],
      foreignColumns: [inventoryLedger.ledger_id],
      name: 'inv_app_inbound_ledger_fk',
    }).onDelete('restrict'),
    outboundLedgerFk: foreignKey({
      columns: [table.outbound_ledger_id],
      foreignColumns: [inventoryLedger.ledger_id],
      name: 'inv_app_outbound_ledger_fk',
    }).onDelete('restrict'),
  }),
);

// The lots (and serials) one ledger entry physically issued from — an entry that took 36 kg over two lots has
// one row in inventory_ledger and two lines here. Written with the entry, never edited (a reversal writes
// opposite lines). Quantity carries the entry's sign. See migration 0141.
export const inventoryLedgerLine = mysqlTable('inventory_ledger_line', {
  line_id: varchar('line_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 }).notNull(),
  ledger_id: varchar('ledger_id', { length: 36 })
    .notNull()
    .references(() => inventoryLedger.ledger_id, { onDelete: 'restrict' }),
  line_no: int('line_no').notNull(),
  item_id: varchar('item_id', { length: 36 }).notNull(),
  warehouse_id: varchar('warehouse_id', { length: 36 }),
  lot_no: varchar('lot_no', { length: 50 }),
  serial_no: text('serial_no'),
  quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
  expiry_date: date('expiry_date', { mode: 'string' }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

// Living/biological asset value-change log (mortality, growth, fair-value
// adjustments, transformation). Auto-written by BIO_ASSET batch lifecycle
// events (activate/consume/mature/amortize/fair-value/dispose — Bio-Asset
// IAS41 batch accounting); batch_id links each row back to its batch_header.
export const bioAssetLedger = mysqlTable('bio_asset_ledger', {
  entry_id: varchar('entry_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  // 0199 (Rishi, 14 Oct): the Bio Asset Ledger reads like the Inventory Ledger — an entry number, the document behind
  // the entry (ANIMAL_REGISTRATION, MORTALITY), where the animal was, and its UOM.
  entry_no: int('entry_no').autoincrement().notNull().unique(),
  document_type: varchar('document_type', { length: 30 }),
  warehouse_id: varchar('warehouse_id', { length: 36 }),
  uom: varchar('uom', { length: 20 }),
  // 0200 (Rishi, 14 Oct): a GRN's entry is a receipt of animals — its remaining is what has not been registered yet,
  // its GRN line is document_line_id — and an animal's registration names the GRN entry it was taken from.
  remaining_quantity: decimal('remaining_quantity', {
    precision: 18,
    scale: 4,
  }),
  document_line_id: varchar('document_line_id', { length: 36 }),
  source_entry_id: varchar('source_entry_id', { length: 36 }),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
  bio_asset_item_id: varchar('bio_asset_item_id', { length: 36 })
    .notNull()
    .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
  // 0218: the same two lists as the Inventory Ledger. entry_type is POSITIVE, NEGATIVE, TRANSFER, OVERHEAD or DESCRIPTIVE; transaction_type is
  // PURCHASE, CONSUMPTION, OUTPUT, TRANSFER_SHIPMENT, TRANSFER_RECEIPT, SALES, VARIANCE_POSITIVE, VARIANCE_NEGATIVE (or OVERHEAD / DESCRIPTIVE).
  // Which event a row is — an amortisation, a death, a sale — is read from document_type (see bio-asset-ledger.types.ts); it is never empty.
  entry_type: varchar('entry_type', { length: 30 }).notNull(),
  transaction_type: varchar('transaction_type', { length: 30 }).notNull(),
  document_no: varchar('document_no', { length: 50 }),
  posting_date: date('posting_date', { mode: 'string' }).notNull(),
  asset_tracking_type: varchar('asset_tracking_type', { length: 10 }), // SERIAL, LOT
  lot_no: varchar('lot_no', { length: 50 }),
  asset_rfid_no: varchar('asset_rfid_no', { length: 100 }),
  batch_no: varchar('batch_no', { length: 50 }),
  batch_id: varchar('batch_id', { length: 36 }).references(
    () => batchHeader.batch_id,
    { onDelete: 'restrict' },
  ),
  animal_id: varchar('animal_id', { length: 36 }).references(
    () => animalRegister.animal_id,
    { onDelete: 'restrict' },
  ),
  stage: varchar('stage', { length: 50 }),
  status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
  quantity: decimal('quantity', { precision: 18, scale: 4 }),
  cost_amount: decimal('cost_amount', { precision: 18, scale: 4 }),
  cost_amount_each_unit: decimal('cost_amount_each_unit', {
    precision: 18,
    scale: 4,
  }),
  costing_method: varchar('costing_method', { length: 30 }), // COST_ACCUMULATION, AMORTIZED_COST, FAIR_VALUE
  nob_id: varchar('nob_id', { length: 36 }).references(() => nobMaster.nob_id, {
    onDelete: 'restrict',
  }),
  lob_id: varchar('lob_id', { length: 36 }).references(() => lobMaster.lob_id, {
    onDelete: 'restrict',
  }),
  // 0205: who bought the animals on a SOLD exit — the sale's receivable belongs to this customer.
  customer_id: varchar('customer_id', { length: 36 }).references(
    () => customerMaster.customer_id,
    { onDelete: 'restrict' },
  ),
  // 0210: the bio-asset costing run that wrote this row (an amortisation or fair-value charge), null for every other entry.
  run_id: varchar('run_id', { length: 36 }),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const batchBioAssetState = mysqlTable('batch_bio_asset_state', {
  state_id: varchar('state_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  batch_id: varchar('batch_id', { length: 36 })
    .notNull()
    .unique()
    .references(() => batchHeader.batch_id, { onDelete: 'cascade' }),
  stage: varchar('stage', { length: 20 }).default('PREMATURE').notNull(), // PREMATURE, MATURE
  current_quantity: decimal('current_quantity', {
    precision: 18,
    scale: 4,
  }).notNull(),
  nca_book_value: decimal('nca_book_value', { precision: 18, scale: 4 })
    .default('0.0000')
    .notNull(),
  residual_value_per_unit: decimal('residual_value_per_unit', {
    precision: 18,
    scale: 6,
  }),
  productive_life_months: int('productive_life_months'),
  monthly_amortization_rate: decimal('monthly_amortization_rate', {
    precision: 18,
    scale: 6,
  }),
  matured_at: date('matured_at', { mode: 'string' }),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const batchBioAssetStateRelations = relations(
  batchBioAssetState,
  ({ one }) => ({
    batch: one(batchHeader, {
      fields: [batchBioAssetState.batch_id],
      references: [batchHeader.batch_id],
    }),
  }),
);

// TDD row 11 (Sale of Fixed Asset / Cull): a culled breeding animal becomes inventory only through a request that Finance approves (0231). One row per request;
// active_key (the animal) is set while REQUESTED or APPROVED, so there is at most one open request per animal. BC entry numbers stay empty until a BC link exists.
export const faInventoryConversion = mysqlTable(
  'fa_inventory_conversion',
  {
    conversion_id: varchar('conversion_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull().references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    conversion_no: varchar('conversion_no', { length: 40 }).notNull(),
    animal_id: varchar('animal_id', { length: 36 }).notNull().references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
    item_id: varchar('item_id', { length: 36 }),
    status: varchar('status', { length: 20 }).default('REQUESTED').notNull(), // REQUESTED, APPROVED, REJECTED, POSTED, CANCELLED
    active_key: varchar('active_key', { length: 36 }),
    out_of_production_date: date('out_of_production_date', { mode: 'string' }).notNull(),
    exit_weight_kg: decimal('exit_weight_kg', { precision: 10, scale: 3 }),
    remarks: varchar('remarks', { length: 300 }),
    requested_by: varchar('requested_by', { length: 36 }),
    requested_at: timestamp('requested_at', { mode: 'string' }).defaultNow().notNull(),
    market_value: decimal('market_value', { precision: 18, scale: 4 }),
    approved_by: varchar('approved_by', { length: 36 }),
    approved_at: timestamp('approved_at', { mode: 'string' }),
    rejected_by: varchar('rejected_by', { length: 36 }),
    rejected_at: timestamp('rejected_at', { mode: 'string' }),
    reject_reason: varchar('reject_reason', { length: 300 }),
    conversion_date: date('conversion_date', { mode: 'string' }),
    nbv_at_conversion: decimal('nbv_at_conversion', { precision: 18, scale: 4 }),
    gain_loss: decimal('gain_loss', { precision: 18, scale: 4 }),
    inventory_ledger_id: varchar('inventory_ledger_id', { length: 36 }),
    lot_no: varchar('lot_no', { length: 60 }),
    posted_by: varchar('posted_by', { length: 36 }),
    posted_at: timestamp('posted_at', { mode: 'string' }),
    bc_fa_ledger_entry_no: varchar('bc_fa_ledger_entry_no', { length: 40 }),
    bc_item_ledger_entry_no: varchar('bc_item_ledger_entry_no', { length: 40 }),
    created_at: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' }).defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    uqNo: uniqueIndex('uq_fa_conversion_no').on(table.tenant_id, table.company_id, table.conversion_no),
    uqActive: uniqueIndex('uq_fa_conversion_active').on(table.active_key),
    idxAnimal: index('idx_fa_conversion_animal').on(table.animal_id, table.status),
  }),
);

// A bio-asset costing run (0210, bio-asset costing Phase 4): one item, one period. CALCULATED lines are a preview that posts
// nothing and may be recalculated; POSTED writes one ledger row per charged animal and a journal; REVERSED mirrors them.
// active_key (item|period) is set while CALCULATED or POSTED, so the database refuses a second run for the same period.
// A run made before items costed animals (a costing profile did, until 0230) has no item_id; it is read through its lines.
export const bioCostingRun = mysqlTable(
  'bio_costing_run',
  {
    run_id: varchar('run_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    run_no: varchar('run_no', { length: 40 }).notNull(),
    // The item the run is for (0229, the TDD Item Card way). Empty only on a run made when a costing profile costed animals.
    item_id: varchar('item_id', { length: 36 }).references(
      () => itemMaster.item_id,
      { onDelete: 'restrict' },
    ),
    method: varchar('method', { length: 20 }).notNull(), // AMORTIZATION, FAIR_VALUE
    frequency: varchar('frequency', { length: 10 }).notNull(),
    period_key: varchar('period_key', { length: 12 }).notNull(), // 2026-10, 2026-W42, 2026-Q4, 2026
    period_start: date('period_start', { mode: 'string' }).notNull(),
    period_end: date('period_end', { mode: 'string' }).notNull(),
    days_enforced: int('days_enforced'), // the run's own day count ("No. of Days Enforced"), else the profile's day basis rules
    description: varchar('description', { length: 300 }),
    trigger: varchar('trigger', { length: 10 }).default('MANUAL').notNull(), // MANUAL, SCHEDULED
    status: varchar('status', { length: 12 }).default('CALCULATED').notNull(), // CALCULATED, POSTED, REVERSED, FAILED
    animal_count: int('animal_count').default(0).notNull(),
    charged_count: int('charged_count').default(0).notNull(),
    skipped_count: int('skipped_count').default(0).notNull(),
    total_charge: decimal('total_charge', { precision: 18, scale: 4 })
      .default('0.0000')
      .notNull(), // amortisation: sum of charges; fair value: net adjustment
    journal_id: varchar('journal_id', { length: 36 }),
    // 0270: the account a fair value run debited a gain to (and credited a loss from): the item's adjustment account, else its acquisition account.
    fv_asset_gl_id: varchar('fv_asset_gl_id', { length: 36 }),
    active_key: varchar('active_key', { length: 120 }), // 0213: profile|period|batch can be 86 characters
    requested_by: varchar('requested_by', { length: 36 }),
    posted_by: varchar('posted_by', { length: 36 }),
    posted_at: timestamp('posted_at', { mode: 'string' }),
    reversed_by: varchar('reversed_by', { length: 36 }),
    reversed_at: timestamp('reversed_at', { mode: 'string' }),
    reverse_reason: varchar('reverse_reason', { length: 300 }),
    // 0211: why a scheduled run could not be made (status FAILED).
    error_message: varchar('error_message', { length: 500 }),
    // 0212: the batch this run was made for; NULL = every animal of the profile.
    batch_id: varchar('batch_id', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    uqRunNo: uniqueIndex('uq_bio_costing_run_no').on(
      table.tenant_id,
      table.company_id,
      table.run_no,
    ),
    uqActive: uniqueIndex('uq_bio_costing_run_active').on(table.active_key),
    idxItemPeriod: index('idx_bio_costing_run_item').on(
      table.item_id,
      table.period_end,
    ),
    idxBatchPeriod: index('idx_bio_costing_run_batch').on(
      table.batch_id,
      table.period_end,
    ),
  }),
);

export const bioCostingRunLine = mysqlTable(
  'bio_costing_run_line',
  {
    line_id: varchar('line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    run_id: varchar('run_id', { length: 36 })
      .notNull()
      .references(() => bioCostingRun.run_id, { onDelete: 'cascade' }),
    animal_id: varchar('animal_id', { length: 36 })
      .notNull()
      .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
    batch_id: varchar('batch_id', { length: 36 }),
    status: varchar('status', { length: 10 }).notNull(), // CHARGED, SKIPPED
    skip_reason: varchar('skip_reason', { length: 40 }),
    days: decimal('days', { precision: 10, scale: 4 }),
    remaining_days: int('remaining_days'),
    book_value_before: decimal('book_value_before', {
      precision: 18,
      scale: 4,
    }).notNull(),
    residual: decimal('residual', { precision: 18, scale: 4 })
      .default('0.0000')
      .notNull(),
    charge: decimal('charge', { precision: 18, scale: 4 })
      .default('0.0000')
      .notNull(), // negative for a fair-value loss
    book_value_after: decimal('book_value_after', {
      precision: 18,
      scale: 4,
    }).notNull(),
    costing_start_date: date('costing_start_date', { mode: 'string' }),
    life_end_date: date('life_end_date', { mode: 'string' }),
    ledger_entry_id: varchar('ledger_entry_id', { length: 36 }),
    journal_id: varchar('journal_id', { length: 36 }),
    integration_status: varchar('integration_status', { length: 16 })
      .default('NOT_APPLICABLE')
      .notNull(), // BC_PENDING once Business Central is connected
    // animal|method|period while POSTED, so no animal is charged twice for a period even by two different runs.
    active_key: varchar('active_key', { length: 120 }),
  },
  (table) => ({
    uqActive: uniqueIndex('uq_bio_costing_run_line_active').on(
      table.active_key,
    ),
    idxRun: index('idx_bio_costing_run_line_run').on(table.run_id),
    idxAnimal: index('idx_bio_costing_run_line_animal').on(table.animal_id),
  }),
);

/** Gilt selection (0215, TDD row 6 event 2): the header, a line per litter the gilts come from, and a row per gilt created when it is posted. */
export const giltSelection = mysqlTable(
  'gilt_selection',
  {
    selection_id: varchar('selection_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    selection_no: varchar('selection_no', { length: 30 }).notNull(),
    batch_id: varchar('batch_id', { length: 36 }).notNull(),
    batch_no: varchar('batch_no', { length: 50 }).notNull(),
    farm_id: varchar('farm_id', { length: 36 }),
    location_id: varchar('location_id', { length: 36 }),
    sub_location_id: varchar('sub_location_id', { length: 36 }),
    selection_date: date('selection_date', { mode: 'string' }).notNull(),
    production_week: int('production_week'),
    gilt_item_id: varchar('gilt_item_id', { length: 36 }),
    animal_batch_id: varchar('animal_batch_id', { length: 36 }),
    status: varchar('status', { length: 12 }).default('DRAFT').notNull(), // DRAFT, POSTED, CANCELLED
    head_released: decimal('head_released', { precision: 10, scale: 4 }),
    value_released: decimal('value_released', { precision: 18, scale: 4 }),
    remarks: varchar('remarks', { length: 300 }),
    posted_at: timestamp('posted_at', { mode: 'string' }),
    posted_by: varchar('posted_by', { length: 36 }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  (table) => ({
    uqNo: uniqueIndex('uq_gilt_selection_no').on(
      table.company_id,
      table.selection_no,
    ),
    idxTenant: index('idx_gilt_selection_tenant').on(
      table.tenant_id,
      table.company_id,
      table.status,
    ),
    idxBatch: index('idx_gilt_selection_batch').on(table.batch_id),
  }),
);

export const giltSelectionLine = mysqlTable(
  'gilt_selection_line',
  {
    line_id: varchar('line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    selection_id: varchar('selection_id', { length: 36 })
      .notNull()
      .references(() => giltSelection.selection_id, { onDelete: 'cascade' }),
    line_no: int('line_no').notNull(),
    farrow_id: varchar('farrow_id', { length: 36 }).notNull(),
    piglet_item_id: varchar('piglet_item_id', { length: 36 }),
    source_batch_id: varchar('source_batch_id', { length: 36 }),
    lot_no: varchar('lot_no', { length: 50 }),
    sow_animal_id: varchar('sow_animal_id', { length: 36 }).notNull(),
    parity_number: int('parity_number'),
    boar_animal_id: varchar('boar_animal_id', { length: 36 }),
    colour_code: varchar('colour_code', { length: 30 }),
    piglets_produced: int('piglets_produced'),
    sow_tsi: decimal('sow_tsi', { precision: 10, scale: 2 }),
    gilts_selected: int('gilts_selected').notNull(),
  },
  (table) => ({
    uqLine: uniqueIndex('uq_gilt_selection_line').on(
      table.selection_id,
      table.line_no,
    ),
    idxFarrow: index('idx_gilt_selection_line_farrow').on(table.farrow_id),
  }),
);

export const giltSelectionGilt = mysqlTable(
  'gilt_selection_gilt',
  {
    gilt_id: varchar('gilt_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    selection_id: varchar('selection_id', { length: 36 })
      .notNull()
      .references(() => giltSelection.selection_id, { onDelete: 'cascade' }),
    line_id: varchar('line_id', { length: 36 }).notNull(),
    rfid_tag: varchar('rfid_tag', { length: 50 }).notNull(),
    dob: date('dob', { mode: 'string' }),
    batch_week: int('batch_week'),
    no_of_teats: int('no_of_teats').notNull(),
    animal_id: varchar('animal_id', { length: 36 }),
    animal_code: varchar('animal_code', { length: 50 }),
    acquisition_cost: decimal('acquisition_cost', { precision: 18, scale: 4 }),
  },
  (table) => ({
    idxSelection: index('idx_gilt_selection_gilt_selection').on(
      table.selection_id,
    ),
    idxAnimal: index('idx_gilt_selection_gilt_animal').on(table.animal_id),
  }),
);

export const goodsReceipt = mysqlTable('goods_receipt', {
  receipt_id: varchar('receipt_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
  receipt_no: varchar('receipt_no', { length: 50 }).notNull(),
  posting_date: date('posting_date', { mode: 'string' }).notNull(),
  warehouse_id: varchar('warehouse_id', { length: 36 })
    .notNull()
    .references(() => locationMaster.location_id, { onDelete: 'restrict' }),
  supplier_id: varchar('supplier_id', { length: 36 }).references(
    () => supplierMaster.supplier_id,
    { onDelete: 'restrict' },
  ),
  external_reference_no: varchar('external_reference_no', { length: 50 }),
  remarks: text('remarks'),
  status: varchar('status', { length: 20 }).default('DRAFT').notNull(), // DRAFT, POSTED, CANCELLED
  posted_at: timestamp('posted_at', { mode: 'string' }),
  posted_by: varchar('posted_by', { length: 36 }),
  created_by: varchar('created_by', { length: 36 }),
  updated_by: varchar('updated_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  deleted_at: timestamp('deleted_at', { mode: 'string' }),
});

export const goodsReceiptLine = mysqlTable('goods_receipt_line', {
  line_id: varchar('line_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  receipt_id: varchar('receipt_id', { length: 36 })
    .notNull()
    .references(() => goodsReceipt.receipt_id, { onDelete: 'cascade' }),
  line_no: int('line_no').notNull(),
  item_id: varchar('item_id', { length: 36 })
    .notNull()
    .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
  quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
  uom: varchar('uom', { length: 20 }).notNull(),
  rate: decimal('rate', { precision: 18, scale: 6 }),
  amount: decimal('amount', { precision: 18, scale: 4 }),
  lot_no: varchar('lot_no', { length: 50 }),
  serial_no: text('serial_no'),
  expiry_date: date('expiry_date', { mode: 'string' }),
  remarks: varchar('remarks', { length: 500 }),
});

// ==========================================
// Incoming QC (0239). The checks an item must pass when it arrives, and the inspection that
// holds a received quantity back from the Inventory Ledger until it has passed.
// ==========================================

/** What to check on a QC-required item: a VALUE has a min/max range, a DESCRIPTIVE has a rule in words (Business Central's QC Specification Master List). */
export const itemQcSpecLine = mysqlTable(
  'item_qc_spec_line',
  {
    spec_line_id: varchar('spec_line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    line_no: int('line_no').notNull(),
    stage: varchar('stage', { length: 50 }).default('INCOMING').notNull(),
    // The QC parameter the check was taken from (0248); its code, description, type, range and Mandatory/Active are copied here and kept in step.
    param_id: varchar('param_id', { length: 36 }).references(() => qcParameterMaster.param_id, { onDelete: 'restrict' }),
    measurement_code: varchar('measurement_code', { length: 50 }).notNull(),
    measurement_description: varchar('measurement_description', { length: 200 }),
    sampling_type: varchar('sampling_type', { length: 15 }).notNull(), // VALUE, DESCRIPTIVE
    uom: varchar('uom', { length: 20 }),
    min_value: decimal('min_value', { precision: 18, scale: 4 }),
    max_value: decimal('max_value', { precision: 18, scale: 4 }),
    target_value: decimal('target_value', { precision: 18, scale: 4 }),
    acceptance_text: varchar('acceptance_text', { length: 500 }),
    is_mandatory: boolean('is_mandatory').default(true).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [index('idx_item_qc_spec_item').on(table.item_id)],
);

/**
 * One received line of a QC-required item awaiting inspection. It carries everything the ledger entry needs, so the entry
 * can be written at completion exactly as the receipt would have written it. `ledger_entry_id` is null until then
 * (the "ILE No. 0" of the Business Central form).
 */
export const qcInspection = mysqlTable(
  'qc_inspection',
  {
    inspection_id: varchar('inspection_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull(),
    inspection_no: varchar('inspection_no', { length: 50 }).notNull(),
    inspection_date: date('inspection_date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 20 }).default('OPEN').notNull(), // OPEN, PENDING_APPROVAL, CLOSED
    result: varchar('result', { length: 15 }), // PASS, FAIL, DEVIATION
    source_doc_type: varchar('source_doc_type', { length: 30 }).notNull(), // GOODS_RECEIPT
    source_doc_no: varchar('source_doc_no', { length: 50 }).notNull(),
    source_line_id: varchar('source_line_id', { length: 36 }).notNull(),
    source_posting_date: date('source_posting_date', { mode: 'string' }).notNull(),
    supplier_id: varchar('supplier_id', { length: 36 }),
    po_no: varchar('po_no', { length: 50 }),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    lot_no: varchar('lot_no', { length: 50 }),
    serial_no: text('serial_no'),
    expiry_date: date('expiry_date', { mode: 'string' }),
    quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
    uom: varchar('uom', { length: 20 }).notNull(),
    rate: decimal('rate', { precision: 18, scale: 6 }),
    price_variance: decimal('price_variance', { precision: 18, scale: 4 }),
    warehouse_id: varchar('warehouse_id', { length: 36 }).notNull(),
    // What the ledger entry needs besides the above (0240): the G/L mapping and batch number the source would have posted under.
    gl_mapping_type: varchar('gl_mapping_type', { length: 40 }),
    batch_no: varchar('batch_no', { length: 50 }),
    // A stock transfer receipt (0241): what it takes out of In Transit, how the entry is typed, the transfer it belongs to, and where a rejected quantity returns to.
    amount: decimal('amount', { precision: 18, scale: 4 }),
    entry_type: varchar('entry_type', { length: 20 }),
    parent_doc_no: varchar('parent_doc_no', { length: 50 }),
    return_warehouse_id: varchar('return_warehouse_id', { length: 36 }),
    sample_qty: decimal('sample_qty', { precision: 18, scale: 4 }),
    accepted_qty: decimal('accepted_qty', { precision: 18, scale: 4 }),
    rejected_qty: decimal('rejected_qty', { precision: 18, scale: 4 }),
    reason_id: varchar('reason_id', { length: 36 }),
    // What becomes of the rejected quantity (0249), and the document that carries it out. Recorded only: nothing is posted for it.
    rejection_disposition: varchar('rejection_disposition', { length: 25 }), // RETURN_TO_SUPPLIER, SCRAP, HOLD, RETURN_TO_SOURCE
    rejection_ref: varchar('rejection_ref', { length: 100 }),
    deviation: boolean('deviation').default(false).notNull(),
    posting_date: date('posting_date', { mode: 'string' }),
    remarks: varchar('remarks', { length: 500 }),
    // How many dated rounds this inspection has (0263); 1 = a single check with no round rows.
    rounds: int('rounds').default(1).notNull(),
    inspected_by: varchar('inspected_by', { length: 36 }),
    inspected_at: timestamp('inspected_at', { mode: 'string' }),
    approved_by: varchar('approved_by', { length: 36 }),
    approved_at: timestamp('approved_at', { mode: 'string' }),
    ledger_entry_id: varchar('ledger_entry_id', { length: 36 }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_qc_inspection_no').on(table.tenant_id, table.company_id, table.inspection_no),
    index('idx_qc_inspection_source').on(table.source_doc_type, table.source_doc_no, table.source_line_id),
    index('idx_qc_inspection_status').on(table.tenant_id, table.company_id, table.status),
  ],
);

/** The specification as it stood when the inspection was raised, with what the inspector found against each check. */
export const qcInspectionLine = mysqlTable(
  'qc_inspection_line',
  {
    line_id: varchar('line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    inspection_id: varchar('inspection_id', { length: 36 })
      .notNull()
      .references(() => qcInspection.inspection_id, { onDelete: 'cascade' }),
    line_no: int('line_no').notNull(),
    // The round this check belongs to (0263): 0 = the first (collection day), 1..N-1 the following days.
    round_no: int('round_no').default(0).notNull(),
    spec_line_id: varchar('spec_line_id', { length: 36 }),
    stage: varchar('stage', { length: 50 }).notNull(),
    measurement_code: varchar('measurement_code', { length: 50 }).notNull(),
    measurement_description: varchar('measurement_description', { length: 200 }),
    sampling_type: varchar('sampling_type', { length: 15 }).notNull(),
    uom: varchar('uom', { length: 20 }),
    min_value: decimal('min_value', { precision: 18, scale: 4 }),
    max_value: decimal('max_value', { precision: 18, scale: 4 }),
    target_value: decimal('target_value', { precision: 18, scale: 4 }),
    acceptance_text: varchar('acceptance_text', { length: 500 }),
    is_mandatory: boolean('is_mandatory').default(true).notNull(),
    actual_value: decimal('actual_value', { precision: 18, scale: 4 }),
    actual_text: varchar('actual_text', { length: 500 }),
    result: varchar('result', { length: 10 }), // PASS, FAIL
    remarks: varchar('remarks', { length: 500 }),
  },
  (table) => [index('idx_qc_inspection_line_insp').on(table.inspection_id)],
);

/**
 * A farm's semen request line served by a collection plan (0265), and the lot allocated to it once collected and clear of QC.
 * One link per requisition line. A stand-alone lot allocated to a request has a link with no plan.
 */
export const semenPlanRequisition = mysqlTable(
  'semen_plan_requisition',
  {
    link_id: varchar('link_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    plan_id: varchar('plan_id', { length: 36 }).references(() => semenCollectionPlan.plan_id, { onDelete: 'cascade' }),
    requisition_id: varchar('requisition_id', { length: 36 }).notNull(),
    requisition_line_id: varchar('requisition_line_id', { length: 36 }).notNull(),
    doses: decimal('doses', { precision: 10, scale: 2 }).notNull(),
    semen_batch_id: varchar('semen_batch_id', { length: 36 }),
    allocated_at: timestamp('allocated_at', { mode: 'string' }),
    created_at: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_semen_plan_requisition_line').on(table.requisition_line_id),
    index('idx_semen_plan_requisition_plan').on(table.plan_id),
  ],
);

/**
 * Destroyed semen doses (0264): written off from a store's stock (MANUAL, with a VARIANCE_NEGATIVE ledger entry) or rejected and scrapped by a
 * QC inspection (QC_REJECTION, never stock, no entry). The AI Station report's "Destroyed".
 */
export const semenDoseDisposal = mysqlTable(
  'semen_dose_disposal',
  {
    disposal_id: varchar('disposal_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull(),
    disposal_no: varchar('disposal_no', { length: 30 }).notNull(),
    semen_batch_id: varchar('semen_batch_id', { length: 36 })
      .notNull()
      .references(() => semenBatch.semen_batch_id, { onDelete: 'restrict' }),
    lot_no: varchar('lot_no', { length: 50 }),
    item_id: varchar('item_id', { length: 36 }),
    warehouse_id: varchar('warehouse_id', { length: 36 }),
    farm_id: varchar('farm_id', { length: 36 }),
    doses: decimal('doses', { precision: 10, scale: 2 }).notNull(),
    disposal_date: date('disposal_date', { mode: 'string' }).notNull(),
    reason_type: varchar('reason_type', { length: 20 }).notNull(), // QC_FAILED, EXPIRED, DAMAGED, OTHER
    reason_id: varchar('reason_id', { length: 36 }),
    source: varchar('source', { length: 20 }).default('MANUAL').notNull(), // MANUAL, QC_REJECTION
    qc_inspection_id: varchar('qc_inspection_id', { length: 36 }),
    ledger_entry_id: varchar('ledger_entry_id', { length: 36 }),
    amount: decimal('amount', { precision: 18, scale: 4 }),
    remarks: varchar('remarks', { length: 500 }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_semen_dose_disposal_no').on(table.tenant_id, table.company_id, table.disposal_no),
    index('idx_semen_dose_disposal_lot').on(table.semen_batch_id),
    index('idx_semen_dose_disposal_farm_date').on(table.tenant_id, table.farm_id, table.disposal_date),
  ],
);

/** One dated round of a multi-round QC inspection (0263): due on the source's posting date + round_no days, recorded once. */
export const qcInspectionRound = mysqlTable(
  'qc_inspection_round',
  {
    round_id: varchar('round_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    inspection_id: varchar('inspection_id', { length: 36 })
      .notNull()
      .references(() => qcInspection.inspection_id, { onDelete: 'cascade' }),
    round_no: int('round_no').notNull(),
    due_date: date('due_date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 12 }).default('PENDING').notNull(), // PENDING, DONE, CANCELLED
    result: varchar('result', { length: 10 }), // PASS, FAIL
    inspected_by: varchar('inspected_by', { length: 36 }),
    inspected_at: timestamp('inspected_at', { mode: 'string' }),
    remarks: varchar('remarks', { length: 500 }),
    created_at: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uq_qc_inspection_round_no').on(table.inspection_id, table.round_no)],
);

// Individual animal lifetime identity — permanent record from entry to disposal, never
// physically deleted (is_active=false + disposal_* fields mark disposal instead). Distinct
// from bio_asset_ledger/batch_bio_asset_state, which are batch/cohort-scoped, not per-animal —
// current_bio_asset_value/total_amortised/book_value here are plain columns (not derived from
// the ledger) until that ledger gets a per-animal dimension, a larger change than this table
// alone. current_stage_id is a real FK from the start (no legacy free-text column to preserve,
// unlike batch_header.current_stage_code).
export const animalRegister = mysqlTable(
  'animal_register',
  {
    animal_id: varchar('animal_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    nob_id: varchar('nob_id', { length: 36 })
      .notNull()
      .references(() => nobMaster.nob_id, { onDelete: 'restrict' }),
    lob_id: varchar('lob_id', { length: 36 })
      .notNull()
      .references(() => lobMaster.lob_id, { onDelete: 'restrict' }),
    operational_area_id: varchar('operational_area_id', { length: 36 }),
    animal_code: varchar('animal_code', { length: 255 }).notNull(), // AUTO via no_series_master (ANIMAL_PIGGERY)
    animal_type: varchar('animal_type', { length: 20 }).notNull(), // SOW, BOAR, GILT, PIGLET, COMMERCIAL_PIG
    breed_id: varchar('breed_id', { length: 36 })
      .notNull()
      .references(() => breedMaster.breed_id, { onDelete: 'restrict' }),
    gender: char('gender', { length: 1 }).notNull(), // F, M
    dob: date('dob', { mode: 'string' }),
    // Animal Register Master Template column G, TDD row 12: computed from dob and
    // entry_date whenever dob is known, typed by hand only when it is not — an
    // imported animal with no birth record still has an age, and this column is
    // the only place it is written down. Nullable because the template marks it
    // Mandatory: NO, and because an import with neither a dob nor a stated age
    // has no honest value to store.
    age_at_entry_weeks: int('age_at_entry_weeks'),
    entry_type: varchar('entry_type', { length: 30 }).notNull(), // PURCHASED_IMPORTED, PURCHASED_LOCAL, BORN_ON_FARM, TRANSFERRED_IN
    entry_date: date('entry_date', { mode: 'string' }).notNull(),
    // Spec's "source_grn_id" — named to match this codebase's actual table (goods_receipt, not GRN).
    source_receipt_id: varchar('source_receipt_id', { length: 36 }).references(
      () => goodsReceipt.receipt_id,
      { onDelete: 'restrict' },
    ),
    source_batch_id: varchar('source_batch_id', { length: 36 }).references(
      () => batchHeader.batch_id,
      { onDelete: 'restrict' },
    ),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    rfid_tag: varchar('rfid_tag', { length: 50 }),
    ear_tag_image_url: varchar('ear_tag_image_url', { length: 500 }), // URL only for now; direct upload moves to Cloudflare R2 later
    sire_animal_id: varchar('sire_animal_id', { length: 36 }),
    dam_animal_id: varchar('dam_animal_id', { length: 36 }),
    // D42 (0134): what the papers say a parent is, for the common case where the
    // parent is not a registered animal here — a purchased or imported animal
    // arrives named on paper only. Independent of entry type and of the pickers
    // above: either, both or neither may be set on any animal.
    sire_serial_no: varchar('sire_serial_no', { length: 100 }),
    dam_serial_no: varchar('dam_serial_no', { length: 100 }),
    acquisition_cost: decimal('acquisition_cost', {
      precision: 18,
      scale: 4,
    }).notNull(),
    total_opening_asset_value: decimal('total_opening_asset_value', {
      precision: 18,
      scale: 4,
    }).notNull(), // CALC at create
    current_stage_id: varchar('current_stage_id', { length: 36 }),
    current_batch_id: varchar('current_batch_id', { length: 36 }).references(
      () => batchHeader.batch_id,
      { onDelete: 'restrict' },
    ),
    current_location_id: varchar('current_location_id', {
      length: 36,
    }).references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    parity_count: int('parity_count').default(0).notNull(),
    total_piglets_born_live: int('total_piglets_born_live')
      .default(0)
      .notNull(),
    total_piglets_weaned: int('total_piglets_weaned').default(0).notNull(),
    // Not ledger-derived in this phase — see file-level comment above.
    current_bio_asset_value: decimal('current_bio_asset_value', {
      precision: 18,
      scale: 4,
    }),
    total_amortised: decimal('total_amortised', { precision: 18, scale: 4 }),
    book_value: decimal('book_value', { precision: 18, scale: 4 }),
    residual_value: decimal('residual_value', { precision: 18, scale: 4 }),
    amortisation_monthly: decimal('amortisation_monthly', {
      precision: 18,
      scale: 4,
    }),
    productive_life_start: date('productive_life_start', { mode: 'string' }),
    expected_cull_date: date('expected_cull_date', { mode: 'string' }),
    // The date her costing begins: the later of her entry date and her birth date plus her item's start period (0209; the profile column was dropped in 0230).
    costing_start_date: date('costing_start_date', { mode: 'string' }),
    // Master Template parity (P2) — BBP §6: no_of_teats < 15 is a hard block on gilt
    // selection regardless of TSI score, enforced in animal.service.ts.
    no_of_teats: int('no_of_teats'),
    tsi: decimal('tsi', { precision: 10, scale: 2 }),
    grading: varchar('grading', { length: 20 }),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(), // ACTIVE, QUARANTINE, SICK, PREGNANT, LACTATING, DRY, CULLED, DEAD, SOLD, SLAUGHTERED
    disposal_date: date('disposal_date', { mode: 'string' }),
    disposal_type: varchar('disposal_type', { length: 20 }), // SOLD, SLAUGHTERED, DIED, TRANSFERRED, CULLED
    // Reason Master Template (added 2026-09-21): MORTALITY (21 codes) and CULL
    // (10 codes) exist to be picked here, at the point an animal leaves the
    // register — the reason master had no consumer anywhere before this. Nullable:
    // SOLD/TRANSFERRED disposals commonly have no catalog reason behind them, and
    // existing disposed animals predate this column.
    disposal_reason_id: varchar('disposal_reason_id', {
      length: 36,
    }).references(() => reasonMaster.reason_id, { onDelete: 'restrict' }),
    // Culling (BBP-1, migration 0149): taken out of production, then culled on or after that date; the weight at
    // exit and where the animal went are recorded for every exit.
    out_of_production_date: date('out_of_production_date', { mode: 'string' }),
    cull_date: date('cull_date', { mode: 'string' }),
    exit_weight_kg: decimal('exit_weight_kg', { precision: 10, scale: 3 }),
    disposal_destination: varchar('disposal_destination', { length: 100 }),
    // What her book value stood at when she died (TDD row 10: "Remaining Book Value at death recorded"); the write-off took exactly this out of her ledger.
    book_value_at_death: decimal('book_value_at_death', { precision: 18, scale: 4 }),
    disposal_value: decimal('disposal_value', { precision: 18, scale: 4 }),
    gain_loss_on_disposal: decimal('gain_loss_on_disposal', {
      precision: 18,
      scale: 4,
    }), // CALC at disposal
    notes: text('notes'),
    // Never physically deleted — is_active=false marks disposal, not a generic soft-delete.
    is_active: boolean('is_active').default(true).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    sireFk: foreignKey({
      columns: [table.sire_animal_id],
      foreignColumns: [table.animal_id],
      name: 'animal_register_sire_animal_id_fk',
    }).onDelete('set null'),
    damFk: foreignKey({
      columns: [table.dam_animal_id],
      foreignColumns: [table.animal_id],
      name: 'animal_register_dam_animal_id_fk',
    }).onDelete('set null'),
    currentStageFk: foreignKey({
      columns: [table.current_stage_id],
      foreignColumns: [stageMaster.stage_id],
      name: 'animal_register_current_stage_id_fk',
    }).onDelete('set null'),
    uqAnimalCode: uniqueIndex('uq_animal_register_tenant_code').on(
      table.tenant_id,
      table.animal_code,
    ),
    uqRfidTag: uniqueIndex('uq_animal_register_tenant_rfid').on(
      table.tenant_id,
      table.rfid_tag,
    ),
  }),
);

// Purpose-built per-animal medication event log — not derived from the batch-scoped
// consumption ledger (inventory_ledger/batch_input_line have no animal_id dimension; see
// animal.service.ts's dispose() for the withdrawal-period check this exists to support).
export const animalMedicationLog = mysqlTable('animal_medication_log', {
  log_id: varchar('log_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
  animal_id: varchar('animal_id', { length: 36 })
    .notNull()
    .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
  item_id: varchar('item_id', { length: 36 })
    .notNull()
    .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
  administered_date: date('administered_date', { mode: 'string' }).notNull(),
  dose_qty: decimal('dose_qty', { precision: 18, scale: 4 }),
  uom: varchar('uom', { length: 20 }),
  administered_by: varchar('administered_by', { length: 200 }), // free text — a vet/handler, not necessarily a system user
  notes: text('notes'),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

/**
 * Resource Ledger — what `inventory_ledger` is for stocked items, this is for
 * resources (labour, equipment): booked, costed and never held in stock.
 * Decided 2026-09-15 by Rishi: "Resource Ledger remains a new ledger posted by
 * Resource activity entries."
 *
 * Append-only for the same reason inventory_ledger is: a correction writes an
 * offsetting REVERSAL row naming the original in `external_reference_no`,
 * rather than editing the row it disagrees with. The column names are
 * inventory_ledger's wherever the same thing is being recorded; `stage_id` and
 * `line_id` are the only additions, and they are what a resource booking has
 * that an item movement does not — the scheduler line it answered.
 */
export const resourceLedger = mysqlTable('resource_ledger', {
  ledger_id: varchar('ledger_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
  // The farm the usage happened on, taken from the batch. Held directly (not
  // derived through a location) because a resource booking has no warehouse.
  farm_id: varchar('farm_id', { length: 36 }).references(
    () => locationMaster.location_id,
    { onDelete: 'restrict' },
  ),
  resource_id: varchar('resource_id', { length: 36 })
    .notNull()
    .references(() => resourceMaster.resource_id, { onDelete: 'restrict' }),
  resource_code: varchar('resource_code', { length: 255 }).notNull(), // denormalized snapshot at posting time
  resource_name: varchar('resource_name', { length: 150 }).notNull(),
  resource_type: varchar('resource_type', { length: 30 }),
  document_type: varchar('document_type', { length: 30 }).notNull(), // DAILY_ENTRY
  document_no: varchar('document_no', { length: 50 }).notNull(), // batch_header.batch_no
  document_line_id: varchar('document_line_id', { length: 36 }), // batch_transaction.transaction_id
  posting_date: date('posting_date', { mode: 'string' }).notNull(),
  external_reference_no: varchar('external_reference_no', { length: 50 }), // on a REVERSAL, the ledger_id it reverses
  entry_type: varchar('entry_type', { length: 20 }).notNull(), // USAGE, REVERSAL
  transaction_type: varchar('transaction_type', { length: 30 }).notNull(), // RESOURCE_USAGE, OVERHEAD, REVERSAL
  batch_id: varchar('batch_id', { length: 36 }).references(
    () => batchHeader.batch_id,
    { onDelete: 'restrict' },
  ),
  batch_no: varchar('batch_no', { length: 50 }),
  stage_id: varchar('stage_id', { length: 36 }),
  line_id: varchar('line_id', { length: 36 }), // scheduler_line.line_id
  quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(), // signed
  uom: varchar('uom', { length: 20 }),
  rate: decimal('rate', { precision: 18, scale: 6 }),
  amount: decimal('amount', { precision: 18, scale: 4 }),
  remarks: text('remarks'),
  nob_id: varchar('nob_id', { length: 36 }).references(() => nobMaster.nob_id, {
    onDelete: 'restrict',
  }),
  lob_id: varchar('lob_id', { length: 36 }).references(() => lobMaster.lob_id, {
    onDelete: 'restrict',
  }),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const resourceLedgerRelations = relations(resourceLedger, ({ one }) => ({
  resource: one(resourceMaster, {
    fields: [resourceLedger.resource_id],
    references: [resourceMaster.resource_id],
  }),
  batch: one(batchHeader, {
    fields: [resourceLedger.batch_id],
    references: [batchHeader.batch_id],
  }),
  farm: one(locationMaster, {
    fields: [resourceLedger.farm_id],
    references: [locationMaster.location_id],
  }),
}));

export const inventoryLedgerRelations = relations(
  inventoryLedger,
  ({ one, many }) => ({
    item: one(itemMaster, {
      fields: [inventoryLedger.item_id],
      references: [itemMaster.item_id],
    }),
    location: one(locationMaster, {
      fields: [inventoryLedger.location_id],
      references: [locationMaster.location_id],
    }),
    warehouse: one(locationMaster, {
      fields: [inventoryLedger.warehouse_id],
      references: [locationMaster.location_id],
    }),
    inboundApplications: many(inventoryApplication, {
      relationName: 'inbound_ledger',
    }),
    outboundApplications: many(inventoryApplication, {
      relationName: 'outbound_ledger',
    }),
  }),
);

export const inventoryApplicationRelations = relations(
  inventoryApplication,
  ({ one }) => ({
    item: one(itemMaster, {
      fields: [inventoryApplication.item_id],
      references: [itemMaster.item_id],
    }),
    inboundLedger: one(inventoryLedger, {
      fields: [inventoryApplication.inbound_ledger_id],
      references: [inventoryLedger.ledger_id],
      relationName: 'inbound_ledger',
    }),
    outboundLedger: one(inventoryLedger, {
      fields: [inventoryApplication.outbound_ledger_id],
      references: [inventoryLedger.ledger_id],
      relationName: 'outbound_ledger',
    }),
  }),
);

export const bioAssetLedgerRelations = relations(bioAssetLedger, ({ one }) => ({
  item: one(itemMaster, {
    fields: [bioAssetLedger.bio_asset_item_id],
    references: [itemMaster.item_id],
  }),
  batch: one(batchHeader, {
    fields: [bioAssetLedger.batch_id],
    references: [batchHeader.batch_id],
  }),
  animal: one(animalRegister, {
    fields: [bioAssetLedger.animal_id],
    references: [animalRegister.animal_id],
  }),
}));

export const goodsReceiptRelations = relations(
  goodsReceipt,
  ({ one, many }) => ({
    company: one(companyMaster, {
      fields: [goodsReceipt.company_id],
      references: [companyMaster.company_id],
    }),
    warehouse: one(locationMaster, {
      fields: [goodsReceipt.warehouse_id],
      references: [locationMaster.location_id],
    }),
    supplier: one(supplierMaster, {
      fields: [goodsReceipt.supplier_id],
      references: [supplierMaster.supplier_id],
    }),
    lines: many(goodsReceiptLine),
  }),
);

export const goodsReceiptLineRelations = relations(
  goodsReceiptLine,
  ({ one }) => ({
    receipt: one(goodsReceipt, {
      fields: [goodsReceiptLine.receipt_id],
      references: [goodsReceipt.receipt_id],
    }),
    item: one(itemMaster, {
      fields: [goodsReceiptLine.item_id],
      references: [itemMaster.item_id],
    }),
  }),
);

export const stockTransfer = mysqlTable(
  'stock_transfer',
  {
    transfer_id: varchar('transfer_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    transfer_no: varchar('transfer_no', { length: 50 }).notNull(),
    // Vehicle/truck identity supplied when the transfer is shipped; loading instructions group by this value.
    vehicle_no: varchar('vehicle_no', { length: 80 }),
    posting_date: date('posting_date', { mode: 'string' }).notNull(),
    from_warehouse_id: varchar('from_warehouse_id', { length: 36 }).notNull(),
    to_warehouse_id: varchar('to_warehouse_id', { length: 36 }).notNull(),
    remarks: text('remarks'),
    status: varchar('status', { length: 20 }).default('DRAFT').notNull(),
    posted_at: timestamp('posted_at', { mode: 'string' }),
    posted_by: varchar('posted_by', { length: 36 }),
    // The logistics trip carrying this transfer (Logistics Phase 2); null until it is put on a trip.
    trip_id: varchar('trip_id', { length: 36 }),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    idxTrip: index('idx_stock_transfer_trip').on(table.tenant_id, table.trip_id),
    fromWarehouseFk: foreignKey({
      columns: [table.from_warehouse_id],
      foreignColumns: [locationMaster.location_id],
      name: 'stock_transfer_from_warehouse_fk',
    }).onDelete('restrict'),
    toWarehouseFk: foreignKey({
      columns: [table.to_warehouse_id],
      foreignColumns: [locationMaster.location_id],
      name: 'stock_transfer_to_warehouse_fk',
    }).onDelete('restrict'),
    // Defense in depth alongside the row-locked generator in stock-transfer.service.ts —
    // a duplicate transfer_no under concurrent inserts fails loudly instead of
    // silently corrupting the document sequence.
    uqTransferNo: uniqueIndex('uq_stock_transfer_tenant_company_no').on(
      table.tenant_id,
      table.company_id,
      table.transfer_no,
    ),
  }),
);

export const stockTransferLine = mysqlTable(
  'stock_transfer_line',
  {
    line_id: varchar('line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    transfer_id: varchar('transfer_id', { length: 36 })
      .notNull()
      .references(() => stockTransfer.transfer_id, { onDelete: 'cascade' }),
    line_no: int('line_no').notNull(),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
    uom: varchar('uom', { length: 20 }).notNull(),
    // Same tracking contract as stock transfer line — carried from the shipment leg
    // onto the receipt leg (the receipt copies what the shipment consumed) so a lot/serial doesn't lose
    // its identity crossing warehouses.
    lot_no: varchar('lot_no', { length: 50 }),
    serial_no: varchar('serial_no', { length: 100 }),
    remarks: varchar('remarks', { length: 500 }),
    // Part E (0147): the requisition line this transfer line fulfils — set when a Store
    // requisition is released; NULL on every hand-made transfer.
    requisition_line_id: varchar('requisition_line_id', { length: 36 }),
  },
  (table) => ({
    requisitionLineIdx: index('idx_stock_transfer_line_requisition_line').on(
      table.requisition_line_id,
    ),
  }),
);

// ---------------------------------------------------------------------------
// Staged transfer execution (plan Task 10). Append-only partial events against
// the stock_transfer order above; the atomic DRAFT→POSTED path stays and is
// re-implemented as a direct transfer (one shipment + one matching receipt in
// one transaction). Cumulative quantities are derived by summing the events —
// never stored on the order line.
// ---------------------------------------------------------------------------

// Pre-shipment lot/serial allocations per transfer line (spec
// "stock_transfer_tracking_assignment"). The shipment event copies the line's
// assignments; the receipt copies them from the shipment.
export const stockTransferTrackingAssignment = mysqlTable(
  'stock_transfer_tracking_assignment',
  {
    assignment_id: varchar('assignment_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    transfer_id: varchar('transfer_id', { length: 36 })
      .notNull()
      .references(() => stockTransfer.transfer_id, { onDelete: 'cascade' }),
    line_id: varchar('line_id', { length: 36 })
      .notNull()
      .references(() => stockTransferLine.line_id, { onDelete: 'cascade' }),
    lot_no: varchar('lot_no', { length: 50 }),
    serial_no: varchar('serial_no', { length: 100 }),
    quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    lineIdx: index('idx_tracking_assignment_line').on(table.line_id),
  }),
);

// One append-only shipment event. `quantity` is the event's own quantity;
// the line's cumulative shipped quantity is the sum of its events.
export const transferShipment = mysqlTable(
  'transfer_shipment',
  {
    shipment_id: varchar('shipment_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    transfer_id: varchar('transfer_id', { length: 36 })
      .notNull()
      .references(() => stockTransfer.transfer_id, { onDelete: 'restrict' }),
    shipment_no: varchar('shipment_no', { length: 50 }).notNull(),
    shipment_date: date('shipment_date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 20 }).default('POSTED').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    transferIdx: index('idx_transfer_shipment_transfer').on(table.transfer_id),
  }),
);

export const transferShipmentLine = mysqlTable('transfer_shipment_line', {
  shipment_line_id: varchar('shipment_line_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  shipment_id: varchar('shipment_id', { length: 36 })
    .notNull()
    .references(() => transferShipment.shipment_id, { onDelete: 'cascade' }),
  line_id: varchar('line_id', { length: 36 })
    .notNull()
    .references(() => stockTransferLine.line_id, { onDelete: 'restrict' }),
  quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
  uom: varchar('uom', { length: 20 }).notNull(),
  // Copied from the line's tracking assignments at shipment time.
  lot_no: varchar('lot_no', { length: 50 }),
  serial_no: varchar('serial_no', { length: 100 }),
});

// One append-only receipt event, tied to the shipment it receives against —
// which is what makes "a receipt cannot precede its shipment" structural.
export const transferReceipt = mysqlTable(
  'transfer_receipt',
  {
    receipt_id: varchar('receipt_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    transfer_id: varchar('transfer_id', { length: 36 })
      .notNull()
      .references(() => stockTransfer.transfer_id, { onDelete: 'restrict' }),
    shipment_id: varchar('shipment_id', { length: 36 }).references(
      () => transferShipment.shipment_id,
      { onDelete: 'set null' },
    ),
    receipt_no: varchar('receipt_no', { length: 50 }).notNull(),
    receipt_date: date('receipt_date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 20 }).default('POSTED').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    transferIdx: index('idx_transfer_receipt_transfer').on(table.transfer_id),
    shipmentIdx: index('idx_transfer_receipt_shipment').on(table.shipment_id),
  }),
);

export const transferReceiptLine = mysqlTable('transfer_receipt_line', {
  receipt_line_id: varchar('receipt_line_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  receipt_id: varchar('receipt_id', { length: 36 })
    .notNull()
    .references(() => transferReceipt.receipt_id, { onDelete: 'cascade' }),
  shipment_line_id: varchar('shipment_line_id', { length: 36 }).references(
    () => transferShipmentLine.shipment_line_id,
    { onDelete: 'set null' },
  ),
  line_id: varchar('line_id', { length: 36 })
    .notNull()
    .references(() => stockTransferLine.line_id, { onDelete: 'restrict' }),
  quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
  uom: varchar('uom', { length: 20 }).notNull(),
  // Copied from the shipment line (spec: receipt copies from shipment), and
  // declared exactly as 0146 creates it: the merge that brought this table in
  // had added a `remarks` column no migration creates and widened serial_no to
  // text, which made every receipt insert fail with "Unknown column 'remarks'"
  // — Drizzle names every schema column in the statement, set or not. The
  // sibling transferShipmentLine and the DTO's @MaxLength(100) agree on 100.
  lot_no: varchar('lot_no', { length: 50 }),
  serial_no: varchar('serial_no', { length: 100 }),
  // 0165 (W2T): feed TO receipt controls. variance_qty = shipped − (previously
  // received + this receipt) on the line; a shortfall needs variance_reason
  // (Checkpoints row 26). bag_count for BAGGED feed (row 27), delivery note and
  // loading sheet (Silo TO Receipt rows 17-18). NULL on common receipts' optional fields.
  variance_qty: decimal('variance_qty', { precision: 18, scale: 4 }),
  variance_reason: varchar('variance_reason', { length: 500 }),
  bag_count: int('bag_count'),
  delivery_note_no: varchar('delivery_note_no', { length: 80 }),
  loading_sheet_id: varchar('loading_sheet_id', { length: 36 }),
  loading_sheet_no: varchar('loading_sheet_no', { length: 80 }),
});

export const stockAdjustment = mysqlTable(
  'stock_adjustment',
  {
    adjustment_id: varchar('adjustment_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    adjustment_no: varchar('adjustment_no', { length: 50 }).notNull(),
    posting_date: date('posting_date', { mode: 'string' }).notNull(),
    warehouse_id: varchar('warehouse_id', { length: 36 })
      .notNull()
      .references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    reason: varchar('reason', { length: 200 }),
    remarks: text('remarks'),
    status: varchar('status', { length: 20 }).default('DRAFT').notNull(),
    posted_at: timestamp('posted_at', { mode: 'string' }),
    posted_by: varchar('posted_by', { length: 36 }),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    // Defense in depth alongside the row-locked generator in stock-adjustment.service.ts —
    // a duplicate adjustment_no under concurrent inserts fails loudly instead of
    // silently corrupting the document sequence.
    uniqueIndex('uq_stock_adjustment_tenant_company_no').on(
      table.tenant_id,
      table.company_id,
      table.adjustment_no,
    ),
  ],
);

export const stockAdjustmentLine = mysqlTable(
  'stock_adjustment_line',
  {
    line_id: varchar('line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    adjustment_id: varchar('adjustment_id', { length: 36 }).notNull(),
    line_no: int('line_no').notNull(),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(), // signed: positive = found stock, negative = missing/damaged
    uom: varchar('uom', { length: 20 }).notNull(),
    rate: decimal('rate', { precision: 18, scale: 6 }), // required only when quantity is positive (validated at DTO level)
    lot_no: varchar('lot_no', { length: 50 }),
    serial_no: text('serial_no'),
    remarks: varchar('remarks', { length: 500 }),
  },
  (table) => ({
    adjustmentFk: foreignKey({
      columns: [table.adjustment_id],
      foreignColumns: [stockAdjustment.adjustment_id],
      name: 'stock_adj_line_adjustment_id_fk',
    }).onDelete('cascade'),
  }),
);

export const stockTransferRelations = relations(
  stockTransfer,
  ({ one, many }) => ({
    company: one(companyMaster, {
      fields: [stockTransfer.company_id],
      references: [companyMaster.company_id],
    }),
    fromWarehouse: one(locationMaster, {
      fields: [stockTransfer.from_warehouse_id],
      references: [locationMaster.location_id],
      relationName: 'transfer_from_warehouse',
    }),
    toWarehouse: one(locationMaster, {
      fields: [stockTransfer.to_warehouse_id],
      references: [locationMaster.location_id],
      relationName: 'transfer_to_warehouse',
    }),
    lines: many(stockTransferLine),
  }),
);

export const stockTransferLineRelations = relations(
  stockTransferLine,
  ({ one }) => ({
    transfer: one(stockTransfer, {
      fields: [stockTransferLine.transfer_id],
      references: [stockTransfer.transfer_id],
    }),
    item: one(itemMaster, {
      fields: [stockTransferLine.item_id],
      references: [itemMaster.item_id],
    }),
  }),
);

export const stockAdjustmentRelations = relations(
  stockAdjustment,
  ({ one, many }) => ({
    company: one(companyMaster, {
      fields: [stockAdjustment.company_id],
      references: [companyMaster.company_id],
    }),
    warehouse: one(locationMaster, {
      fields: [stockAdjustment.warehouse_id],
      references: [locationMaster.location_id],
    }),
    lines: many(stockAdjustmentLine),
  }),
);

export const stockAdjustmentLineRelations = relations(
  stockAdjustmentLine,
  ({ one }) => ({
    adjustment: one(stockAdjustment, {
      fields: [stockAdjustmentLine.adjustment_id],
      references: [stockAdjustment.adjustment_id],
    }),
    item: one(itemMaster, {
      fields: [stockAdjustmentLine.item_id],
      references: [itemMaster.item_id],
    }),
  }),
);

// Piggery Breeding & Reproduction Tables per OneDrive_2_18-08-2026 Sheet 15_PIGGERY
export const breedingRecord = mysqlTable('breeding_record', {
  breeding_id: varchar('breeding_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 }).references(
    () => companyMaster.company_id,
    { onDelete: 'restrict' },
  ),
  sow_animal_id: varchar('sow_animal_id', { length: 36 })
    .notNull()
    .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
  batch_id: varchar('batch_id', { length: 36 }).references(
    () => batchHeader.batch_id,
    { onDelete: 'set null' },
  ),
  mating_type: varchar('mating_type', { length: 20 }).notNull(), // AI, NATURAL_MATING
  boar_animal_id: varchar('boar_animal_id', { length: 36 }).references(
    () => animalRegister.animal_id,
    { onDelete: 'restrict' },
  ),
  semen_lot_id: varchar('semen_lot_id', { length: 36 }),
  semen_dose_qty: decimal('semen_dose_qty', { precision: 6, scale: 2 }).default(
    '1.00',
  ),
  mating_date: date('mating_date', { mode: 'string' }).notNull(),
  second_mating_date: date('second_mating_date', { mode: 'string' }),
  expected_farrowing_date: date('expected_farrowing_date', {
    mode: 'string',
  }).notNull(), // mating_date + 114 days
  preg_check_date: date('preg_check_date', { mode: 'string' }), // mating_date + 28 days
  preg_check_method: varchar('preg_check_method', { length: 20 }).default(
    'ULTRASOUND',
  ), // ULTRASOUND, RECTAL, VISUAL, NOT_CHECKED
  pregnancy_confirmed: boolean('pregnancy_confirmed'), // null = pending, true = confirmed, false = failed
  conception_result: varchar('conception_result', { length: 20 })
    .default('PENDING')
    .notNull(), // CONFIRMED, REPEAT, FAILED, PENDING
  parity_number: int('parity_number').notNull(),
  // 15 Sep correction 6: the boar's own service count at this mating. Nullable
  // because an AI service with no known boar has no honest value to store.
  boar_parity_number: int('boar_parity_number'),
  notes: text('notes'),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const farrowingRecord = mysqlTable('farrowing_record', {
  farrow_id: varchar('farrow_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 }).references(
    () => companyMaster.company_id,
    { onDelete: 'restrict' },
  ),
  sow_animal_id: varchar('sow_animal_id', { length: 36 })
    .notNull()
    .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
  breeding_id: varchar('breeding_id', { length: 36 }).references(
    () => breedingRecord.breeding_id,
    { onDelete: 'set null' },
  ),
  batch_id: varchar('batch_id', { length: 36 }).references(
    () => batchHeader.batch_id,
    { onDelete: 'set null' },
  ),
  // The piglets this litter produced, held as a lot of the piglet bio-asset item in a batch-wise batch (batch_id above is the sow's own).
  piglet_batch_id: varchar('piglet_batch_id', { length: 36 }),
  piglet_lot_no: varchar('piglet_lot_no', { length: 50 }),
  farrowing_date: date('farrowing_date', { mode: 'string' }).notNull(),
  piglets_born_total: int('piglets_born_total').default(0).notNull(),
  piglets_born_live: int('piglets_born_live').default(0).notNull(),
  piglets_stillborn: int('piglets_stillborn').default(0).notNull(),
  piglets_mummified: int('piglets_mummified').default(0).notNull(),
  avg_birth_weight_kg: decimal('avg_birth_weight_kg', {
    precision: 6,
    scale: 3,
  }),
  total_litter_weight_kg: decimal('total_litter_weight_kg', {
    precision: 8,
    scale: 3,
  }),
  farrowing_status: varchar('farrowing_status', { length: 20 })
    .default('NORMAL')
    .notNull(), // NORMAL, ASSISTED, C_SECTION, COMPLICATIONS
  foster_received: int('foster_received').default(0).notNull(),
  fostered_out: int('fostered_out').default(0).notNull(),
  weaning_date: date('weaning_date', { mode: 'string' }),
  piglets_weaned: int('piglets_weaned').default(0).notNull(),
  avg_weaning_weight_kg: decimal('avg_weaning_weight_kg', {
    precision: 6,
    scale: 3,
  }),
  cost_per_piglet: decimal('cost_per_piglet', { precision: 18, scale: 4 }),
  parity_number: int('parity_number').notNull(),
  notes: text('notes'),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const semenBatch = mysqlTable('semen_batch', {
  semen_batch_id: varchar('semen_batch_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 }).references(
    () => companyMaster.company_id,
    { onDelete: 'restrict' },
  ),
  boar_animal_id: varchar('boar_animal_id', { length: 36 })
    .notNull()
    .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
  boar_batch_id: varchar('boar_batch_id', { length: 36 }).references(
    () => batchHeader.batch_id,
    { onDelete: 'set null' },
  ),
  collection_date: date('collection_date', { mode: 'string' }).notNull(),
  period_from: date('period_from', { mode: 'string' }),
  period_to: date('period_to', { mode: 'string' }),
  amortisation_period: decimal('amortisation_period', {
    precision: 18,
    scale: 4,
  }).default('0.0000'),
  feed_cost_period: decimal('feed_cost_period', {
    precision: 18,
    scale: 4,
  }).default('0.0000'),
  drug_cost_period: decimal('drug_cost_period', {
    precision: 18,
    scale: 4,
  }).default('0.0000'),
  overhead_cost_period: decimal('overhead_cost_period', {
    precision: 18,
    scale: 4,
  }).default('0.0000'),
  running_cost_period: decimal('running_cost_period', {
    precision: 18,
    scale: 4,
  }).default('0.0000'),
  doses_collected: decimal('doses_collected', {
    precision: 10,
    scale: 2,
  }).notNull(),
  unit_cost_per_dose: decimal('unit_cost_per_dose', {
    precision: 18,
    scale: 6,
  }).default('0.000000'),
  doses_used_internal: decimal('doses_used_internal', {
    precision: 10,
    scale: 2,
  }).default('0.00'),
  doses_sold: decimal('doses_sold', { precision: 10, scale: 2 }).default(
    '0.00',
  ),
  // Doses written off from stock (0264, semen_dose_disposal): doses left = collected - used - sold - destroyed.
  doses_destroyed: decimal('doses_destroyed', { precision: 10, scale: 2 }).default('0').notNull(),
  output_item_id: varchar('output_item_id', { length: 36 }).references(
    () => itemMaster.item_id,
    { onDelete: 'set null' },
  ),
  inventory_posted: boolean('inventory_posted').default(false).notNull(),
  // Set when the collection is posted to inventory: the lot, its expiry, the store holding it and its lot-level QR.
  lot_no: varchar('lot_no', { length: 50 }),
  expiry_date: date('expiry_date', { mode: 'string' }),
  warehouse_id: varchar('warehouse_id', { length: 36 }),
  qr_id: varchar('qr_id', { length: 36 }),
  // The plan this collection carries out (migration 0236), null for one made without a plan.
  plan_id: varchar('plan_id', { length: 36 }),
  // What the line's setup put on the lot when it was posted (migration 0237, Phase 5): its line, the physical label (from the
  // template) and the ISO week it carries, the colorant added (by name) and where it is for.
  breed_id: varchar('breed_id', { length: 36 }),
  label: varchar('label', { length: 100 }),
  week_no: int('week_no'),
  week_year: int('week_year'),
  colorant_name: varchar('colorant_name', { length: 50 }),
  destination_farm_id: varchar('destination_farm_id', { length: 36 }),
  // Quality on the collection (migration 0150, audit G8): carried on the lot's QR.
  volume_ml: decimal('volume_ml', { precision: 10, scale: 2 }),
  motility_pct: decimal('motility_pct', { precision: 5, scale: 2 }),
  concentration_m_per_ml: decimal('concentration_m_per_ml', {
    precision: 10,
    scale: 2,
  }),
  notes: text('notes'),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
  updated_at: timestamp('updated_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

/**
 * The boars that went into a pooled semen lot (migration 0152). `semen_batch.boar_animal_id` is the primary boar; a
 * lot pooled from several has one row here per boar, with the share of the lot's running cost he carried. A lot from a
 * single boar has no rows.
 */
export const semenBatchBoar = mysqlTable(
  'semen_batch_boar',
  {
    semen_batch_id: varchar('semen_batch_id', { length: 36 })
      .notNull()
      .references(() => semenBatch.semen_batch_id, { onDelete: 'cascade' }),
    boar_animal_id: varchar('boar_animal_id', { length: 36 })
      .notNull()
      .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    boar_batch_id: varchar('boar_batch_id', { length: 36 }),
    sort_order: int('sort_order').default(0).notNull(),
    cost_share: decimal('cost_share', { precision: 18, scale: 4 })
      .default('0.0000')
      .notNull(),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.semen_batch_id, t.boar_animal_id] })],
);

/**
 * AI Station breeding-line rules (migration 0233; plan 2026-11-02-ai-station-semen-collection, Phase 1). One row per
 * breeding line (the breed: Tempo, L-Line, Z-Line), holding every rule the collection workflow reads, so none of them
 * is a constant in code. A row with no breed is the company default, read for a boar whose line has no row of its own.
 * Every value is the client's to set; nothing is seeded.
 */
export const breedingLineSetup = mysqlTable(
  'breeding_line_setup',
  {
    setup_id: varchar('setup_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    // The line. Null is the company default row.
    breed_id: varchar('breed_id', { length: 36 }).references(
      () => breedMaster.breed_id,
      { onDelete: 'restrict' },
    ),
    collection_mode: varchar('collection_mode', { length: 20 })
      .default('SCHEDULED')
      .notNull(), // SCHEDULED | ON_REQUEST
    // Weekday codes (MON..SUN) a SCHEDULED line is tapped on.
    collection_weekdays: json('collection_weekdays').$type<string[] | null>(),
    boars_per_collection_day: int('boars_per_collection_day'),
    pooling_allowed: boolean('pooling_allowed').default(true).notNull(),
    min_boars_per_lot: int('min_boars_per_lot'),
    max_boars_per_lot: int('max_boars_per_lot'),
    // The semen item this line's collections and requests use (0266): an item marked as semen.
    semen_item_id: varchar('semen_item_id', { length: 36 }),
    // A colorant is recorded on the lot by name (migration 0256 removed the stock item and quantity).
    colorant_name: varchar('colorant_name', { length: 50 }),
    // Tokens such as {PREFIX} {LINE} {BOAR_TAG} {WEEK} {YEAR} {DATE}; read when the lot is labelled (Phase 5).
    label_template: varchar('label_template', { length: 100 }),
    week_basis: varchar('week_basis', { length: 10 }).default('ISO').notNull(),
    include_year: boolean('include_year').default(false).notNull(),
    destination_rule: varchar('destination_rule', { length: 10 })
      .default('ANY')
      .notNull(), // ANY | LIST | ONE
    destination_farm_ids: json('destination_farm_ids').$type<string[] | null>(),
    reference_required: boolean('reference_required').default(false).notNull(),
    reference_label: varchar('reference_label', { length: 50 }),
    restrict_to_destination: varchar('restrict_to_destination', { length: 10 })
      .default('NONE')
      .notNull(), // NONE | WARN | BLOCK
    // The boar selection table (migration 0235, Phase 3): the relative weights of the genetic and morphology ranks in a
    // boar's overall grading (null or 0 = not used; both null = no grading; the dose rank is shown, not graded, since 0256),
    // how tied boars are ranked, and which columns the table shows, in order, as [{ key, label, visible }] (null = every
    // column in its default order).
    grading_genetic_weight: decimal('grading_genetic_weight', { precision: 6, scale: 2 }),
    grading_morphology_weight: decimal('grading_morphology_weight', { precision: 6, scale: 2 }),
    rank_tie_break: varchar('rank_tie_break', { length: 15 })
      .default('GENETIC_RANK')
      .notNull(), // GENETIC_RANK | SHARED
    selection_columns: json('selection_columns').$type<
      { key: string; label: string; visible: boolean }[] | null
    >(),
    // Boar body condition (migration 0238, Phase 6): how often a boar is scored (due on the day, overdue after it), and whether the feed level the scale gives can be overridden (and then needs a reason).
    // Blank frequency = no schedule.
    bcs_frequency_days: int('bcs_frequency_days'),
    bcs_allow_feed_override: boolean('bcs_allow_feed_override').default(false).notNull(),
    bcs_override_reason_required: boolean('bcs_override_reason_required').default(true).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_breeding_line_setup_scope_line').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      sql`(coalesce(${table.breed_id}, ''))`,
    ),
  ],
);

/**
 * What each boar gave at a collection (migration 0234; plan 2026-11-02-ai-station-semen-collection, Phase 2). One row per
 * boar per lot, single-boar lots included, because the boar sheets read each boar's last volume, doses and morphology and a
 * pooled lot only carries totals. A rejected ejaculate is recorded here and is in none of the lot's doses, boars or costs.
 * Lots recorded before this have no rows.
 */
export const semenBoarResult = mysqlTable(
  'semen_boar_result',
  {
    semen_batch_id: varchar('semen_batch_id', { length: 36 })
      .notNull()
      .references(() => semenBatch.semen_batch_id, { onDelete: 'cascade' }),
    boar_animal_id: varchar('boar_animal_id', { length: 36 })
      .notNull()
      .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    collector_id: varchar('collector_id', { length: 36 }).references(
      () => userMaster.user_id,
      { onDelete: 'set null' },
    ),
    volume_ml: decimal('volume_ml', { precision: 10, scale: 2 }),
    doses: int('doses'),
    morphology_pct: decimal('morphology_pct', { precision: 5, scale: 2 }),
    motility_pct: decimal('motility_pct', { precision: 5, scale: 2 }),
    concentration_m_per_ml: decimal('concentration_m_per_ml', {
      precision: 10,
      scale: 2,
    }),
    accepted: boolean('accepted').default(true).notNull(),
    reject_reason: varchar('reject_reason', { length: 200 }),
    sort_order: int('sort_order').default(0).notNull(),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.semen_batch_id, t.boar_animal_id] })],
);

/**
 * The genetic levels of a breeding line, as bands of TSI (migration 0235; Average, Below average, Low, Very low on the client's
 * sheets). A band is inclusive at both ends and an open end is null. A band with no breed is the company default for any line
 * with none of its own. The thresholds are the client's to set: nothing is seeded.
 */
export const geneticLevelBand = mysqlTable(
  'genetic_level_band',
  {
    band_id: varchar('band_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    breed_id: varchar('breed_id', { length: 36 }).references(
      () => breedMaster.breed_id,
      { onDelete: 'restrict' },
    ),
    level_name: varchar('level_name', { length: 50 }).notNull(),
    tsi_from: decimal('tsi_from', { precision: 10, scale: 2 }),
    tsi_to: decimal('tsi_to', { precision: 10, scale: 2 }),
    sort_order: int('sort_order').default(0).notNull(),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_genetic_level_band_scope_line_name').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      sql`(coalesce(${table.breed_id}, ''))`,
      table.level_name,
    ),
  ],
);

/**
 * The class a selected gilt takes, by her parentage (migration 0254; BBP-2 "Selection of Gilts for Breeding": Z + Z Local GGP, Z + L Local GP, Z + Tempo Local
 * Parent). A line is a breed: a rule names the dam's breed, the sire's breed and the item the gilt is registered as. No rule for a pair = the user names the item.
 */
export const giltClassRule = mysqlTable(
  'gilt_class_rule',
  {
    rule_id: varchar('rule_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    dam_breed_id: varchar('dam_breed_id', { length: 36 })
      .notNull()
      .references(() => breedMaster.breed_id, { onDelete: 'restrict' }),
    sire_breed_id: varchar('sire_breed_id', { length: 36 })
      .notNull()
      .references(() => breedMaster.breed_id, { onDelete: 'restrict' }),
    gilt_item_id: varchar('gilt_item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_gilt_class_rule_pair').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      table.dam_breed_id,
      table.sire_breed_id,
    ),
  ],
);

/**
 * A Transfer Order of pigs to the abattoir (migration 0255; BBP-1 S.10.1): one per supplying farm and trip, HO approval reference mandatory. DRAFT -> CONFIRMED
 * (dispatched: the head leave their batches into Inventory in Transit) -> RECEIVED (POD: received head and DOA per line) -> RECONCILED (kill sheet and invoice) ->
 * CLOSED; a DRAFT may be CANCELLED.
 */
export const slaughterTransferOrder = mysqlTable(
  'slaughter_transfer_order',
  {
    to_id: varchar('to_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull().references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    to_no: varchar('to_no', { length: 30 }).notNull(),
    to_date: date('to_date', { mode: 'string' }).notNull(),
    farm_id: varchar('farm_id', { length: 36 }).notNull().references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    destination: varchar('destination', { length: 150 }),
    customer_id: varchar('customer_id', { length: 36 }).references(() => customerMaster.customer_id, { onDelete: 'restrict' }),
    ho_approval_ref: varchar('ho_approval_ref', { length: 60 }).notNull(),
    vehicle_no: varchar('vehicle_no', { length: 30 }),
    driver_name: varchar('driver_name', { length: 100 }),
    status: varchar('status', { length: 20 }).default('DRAFT').notNull(),
    confirmed_at: timestamp('confirmed_at', { mode: 'string' }),
    confirmed_by: varchar('confirmed_by', { length: 36 }),
    pod_date: date('pod_date', { mode: 'string' }),
    pod_received_by: varchar('pod_received_by', { length: 100 }),
    kill_sheet_ref: varchar('kill_sheet_ref', { length: 60 }),
    kill_sheet_date: date('kill_sheet_date', { mode: 'string' }),
    invoice_no: varchar('invoice_no', { length: 30 }),
    invoice_amount: decimal('invoice_amount', { precision: 18, scale: 4 }),
    remarks: text('remarks'),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' }).defaultNow().notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [uniqueIndex('uq_slaughter_to_company_no').on(table.tenant_id, table.company_id, table.to_no)],
);

/** One batch from one source house on a slaughter Transfer Order (migration 0255). */
export const slaughterTransferOrderLine = mysqlTable(
  'slaughter_transfer_order_line',
  {
    line_id: varchar('line_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    to_id: varchar('to_id', { length: 36 }).notNull().references(() => slaughterTransferOrder.to_id, { onDelete: 'cascade' }),
    line_no: int('line_no').notNull(),
    batch_id: varchar('batch_id', { length: 36 }).notNull().references(() => batchHeader.batch_id, { onDelete: 'restrict' }),
    source_location_id: varchar('source_location_id', { length: 36 }).references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    category: varchar('category', { length: 30 }).default('COMMERCIAL').notNull(),
    head_count: int('head_count').notNull(),
    avg_live_weight_kg: decimal('avg_live_weight_kg', { precision: 10, scale: 3 }),
    lot_no: varchar('lot_no', { length: 50 }),
    slap_mark: varchar('slap_mark', { length: 80 }),
    carrying_value: decimal('carrying_value', { precision: 18, scale: 4 }),
    received_head: int('received_head'),
    doa_head: int('doa_head'),
    carcass_weight_kg: decimal('carcass_weight_kg', { precision: 12, scale: 3 }),
    price_per_kg: decimal('price_per_kg', { precision: 18, scale: 6 }),
    line_amount: decimal('line_amount', { precision: 18, scale: 4 }),
    created_at: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uq_slaughter_to_line_no').on(table.to_id, table.line_no)],
);

/**
 * A boar's TSI over time (migration 0235), with the herd-wide genetic rank published beside it when one was given. The latest
 * entry on or before a date is his TSI then; `animal_register.tsi` keeps the newest as before.
 */
export const boarTsiHistory = mysqlTable(
  'boar_tsi_history',
  {
    history_id: varchar('history_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    boar_animal_id: varchar('boar_animal_id', { length: 36 })
      .notNull()
      .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
    tsi: decimal('tsi', { precision: 10, scale: 2 }).notNull(),
    published_rank: int('published_rank'),
    effective_date: date('effective_date', { mode: 'string' }).notNull(),
    source: varchar('source', { length: 10 }).default('MANUAL').notNull(), // MANUAL | IMPORT
    notes: varchar('notes', { length: 200 }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('idx_boar_tsi_history_boar_date').on(t.boar_animal_id, t.effective_date)],
);

/**
 * A planned semen collection (migration 0236; plan 2026-11-02-ai-station-semen-collection, Phase 4): the boars of one breeding line
 * chosen for one collection day, with the request that asked for it (Z-Line: the Multiplier Unit and the Breeding Web reference)
 * and where the semen is for. It is checked against the line's setup (its weekdays, boars per day, reference, destination) when it
 * is made, and becomes a collection when the boars are tapped (semen_batch.plan_id).
 */
export const semenCollectionPlan = mysqlTable(
  'semen_collection_plan',
  {
    plan_id: varchar('plan_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    plan_no: varchar('plan_no', { length: 30 }).notNull(),
    // The breeding line: a breed.
    breed_id: varchar('breed_id', { length: 36 })
      .notNull()
      .references(() => breedMaster.breed_id, { onDelete: 'restrict' }),
    collection_date: date('collection_date', { mode: 'string' }).notNull(),
    // MON..SUN and the ISO week of the date, kept so the lot label (Phase 5) and the lists need not work them out again.
    weekday: varchar('weekday', { length: 3 }).notNull(),
    week_no: int('week_no').notNull(),
    week_year: int('week_year').notNull(),
    status: varchar('status', { length: 12 }).default('PLANNED').notNull(), // PLANNED | COLLECTED | CANCELLED
    requested_by: varchar('requested_by', { length: 100 }),
    // The outside reference the line asks for (Breeding Web, for Z-Line).
    reference: varchar('reference', { length: 100 }),
    destination_farm_id: varchar('destination_farm_id', { length: 36 }),
    // The doses the farms' requests linked to this plan add up to (0265, semen_plan_requisition).
    target_doses: decimal('target_doses', { precision: 10, scale: 2 }),
    notes: varchar('notes', { length: 500 }),
    cancel_reason: varchar('cancel_reason', { length: 200 }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('uq_semen_collection_plan_no').on(t.tenant_id, t.plan_no),
    index('idx_semen_collection_plan_line_date').on(t.breed_id, t.collection_date),
  ],
);

/** One boar of a plan, with the ranks he had when he was chosen. */
export const semenCollectionPlanLine = mysqlTable(
  'semen_collection_plan_line',
  {
    plan_id: varchar('plan_id', { length: 36 })
      .notNull()
      .references(() => semenCollectionPlan.plan_id, { onDelete: 'cascade' }),
    boar_animal_id: varchar('boar_animal_id', { length: 36 })
      .notNull()
      .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    collector_id: varchar('collector_id', { length: 36 }).references(
      () => userMaster.user_id,
      { onDelete: 'set null' },
    ),
    status: varchar('status', { length: 12 }).default('PLANNED').notNull(), // PLANNED | COLLECTED | SKIPPED
    skip_reason: varchar('skip_reason', { length: 200 }),
    // The collection this boar was tapped in.
    semen_batch_id: varchar('semen_batch_id', { length: 36 }),
    // His TSI, level and ranks when chosen (the table's own figures), so the plan reads as it was decided.
    selection_snapshot: json('selection_snapshot').$type<Record<string, unknown> | null>(),
    sort_order: int('sort_order').default(0).notNull(),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.plan_id, t.boar_animal_id] }),
    index('idx_semen_collection_plan_line_boar').on(t.boar_animal_id),
  ],
);

/**
 * The body condition scale of a breeding line (migration 0238; SOP 21 Boar Body Condition Scoring): one row per score, with what it
 * looks like, the action it needs and the feed it sets. A row with no breed is the company default scale. Edited in place: each
 * assessment records what the scale said at the time, so history does not move. The client's figures are for them to enter.
 */
export const bcsScale = mysqlTable(
  'bcs_scale',
  {
    scale_id: varchar('scale_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    nob_id: varchar('nob_id', { length: 36 }).references(
      () => nobMaster.nob_id,
      { onDelete: 'restrict' },
    ),
    lob_id: varchar('lob_id', { length: 36 }).references(
      () => lobMaster.lob_id,
      { onDelete: 'restrict' },
    ),
    breed_id: varchar('breed_id', { length: 36 }).references(
      () => breedMaster.breed_id,
      { onDelete: 'restrict' },
    ),
    score: int('score').notNull(),
    score_name: varchar('score_name', { length: 50 }),
    // What the boar looks like at this score (the SOP's "Condition indicators").
    indicators: varchar('indicators', { length: 300 }),
    // What is to be done (the SOP's "Required action"), as text.
    required_action: varchar('required_action', { length: 300 }),
    // The feed level this score sets, in kg per day. Blank = this score does not change the feed.
    feed_kg_per_day: decimal('feed_kg_per_day', { precision: 6, scale: 2 }),
    // Whether a boar scored here is flagged for a health assessment, and for a medication review.
    health_assessment_required: boolean('health_assessment_required').default(false).notNull(),
    medication_review: boolean('medication_review').default(false).notNull(),
    sop_reference: varchar('sop_reference', { length: 100 }),
    is_active: boolean('is_active').default(true).notNull(),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_bcs_scale_scope_line_score').on(
      table.tenant_id,
      sql`(coalesce(${table.company_id}, ''))`,
      sql`(coalesce(${table.breed_id}, ''))`,
      table.score,
    ),
  ],
);

/**
 * One body condition assessment of a boar (migration 0238). It keeps what the scale said when it was made (the score's name, its
 * action and its feed level), the feed level actually set (the scale's, or an override with its reason), the one before it, and
 * when the next one is due. The newest record is the boar's current condition and feed level.
 */
export const boarConditionRecord = mysqlTable(
  'boar_condition_record',
  {
    record_id: varchar('record_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(
      () => companyMaster.company_id,
      { onDelete: 'restrict' },
    ),
    boar_animal_id: varchar('boar_animal_id', { length: 36 })
      .notNull()
      .references(() => animalRegister.animal_id, { onDelete: 'restrict' }),
    assessed_on: date('assessed_on', { mode: 'string' }).notNull(),
    score: int('score').notNull(),
    score_name: varchar('score_name', { length: 50 }),
    required_action: varchar('required_action', { length: 300 }),
    health_flag: boolean('health_flag').default(false).notNull(),
    medication_review: boolean('medication_review').default(false).notNull(),
    // What the scale said, what was set, and what it was before.
    scale_feed_kg_per_day: decimal('scale_feed_kg_per_day', { precision: 6, scale: 2 }),
    feed_kg_per_day: decimal('feed_kg_per_day', { precision: 6, scale: 2 }),
    previous_feed_kg_per_day: decimal('previous_feed_kg_per_day', { precision: 6, scale: 2 }),
    override_reason: varchar('override_reason', { length: 200 }),
    next_due: date('next_due', { mode: 'string' }),
    notes: varchar('notes', { length: 500 }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('uq_boar_condition_boar_day').on(t.boar_animal_id, t.assessed_on),
  ],
);

export const breedingRecordRelations = relations(
  breedingRecord,
  ({ one, many }) => ({
    company: one(companyMaster, {
      fields: [breedingRecord.company_id],
      references: [companyMaster.company_id],
    }),
    sow: one(animalRegister, {
      fields: [breedingRecord.sow_animal_id],
      references: [animalRegister.animal_id],
      relationName: 'sow_breedings',
    }),
    boar: one(animalRegister, {
      fields: [breedingRecord.boar_animal_id],
      references: [animalRegister.animal_id],
      relationName: 'boar_breedings',
    }),
    batch: one(batchHeader, {
      fields: [breedingRecord.batch_id],
      references: [batchHeader.batch_id],
    }),
    farrowings: many(farrowingRecord),
  }),
);

/** Piglets fostered from one litter to another (migration 0214): the link between the donor's and the receiver's farrowing. */
export const litterFoster = mysqlTable('litter_foster', {
  foster_id: varchar('foster_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
  company_id: varchar('company_id', { length: 36 })
    .notNull()
    .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
  from_farrow_id: varchar('from_farrow_id', { length: 36 })
    .notNull()
    .references(() => farrowingRecord.farrow_id, { onDelete: 'restrict' }),
  to_farrow_id: varchar('to_farrow_id', { length: 36 })
    .notNull()
    .references(() => farrowingRecord.farrow_id, { onDelete: 'restrict' }),
  quantity: int('quantity').notNull(),
  foster_date: date('foster_date', { mode: 'string' }).notNull(),
  transfer_no: varchar('transfer_no', { length: 50 }),
  notes: text('notes'),
  created_by: varchar('created_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

export const farrowingRecordRelations = relations(
  farrowingRecord,
  ({ one }) => ({
    company: one(companyMaster, {
      fields: [farrowingRecord.company_id],
      references: [companyMaster.company_id],
    }),
    sow: one(animalRegister, {
      fields: [farrowingRecord.sow_animal_id],
      references: [animalRegister.animal_id],
    }),
    breeding: one(breedingRecord, {
      fields: [farrowingRecord.breeding_id],
      references: [breedingRecord.breeding_id],
    }),
    batch: one(batchHeader, {
      fields: [farrowingRecord.batch_id],
      references: [batchHeader.batch_id],
    }),
  }),
);

export const semenBatchRelations = relations(semenBatch, ({ one }) => ({
  company: one(companyMaster, {
    fields: [semenBatch.company_id],
    references: [companyMaster.company_id],
  }),
  boar: one(animalRegister, {
    fields: [semenBatch.boar_animal_id],
    references: [animalRegister.animal_id],
  }),
  batch: one(batchHeader, {
    fields: [semenBatch.boar_batch_id],
    references: [batchHeader.batch_id],
  }),
  outputItem: one(itemMaster, {
    fields: [semenBatch.output_item_id],
    references: [itemMaster.item_id],
  }),
}));

/**
 * Per-operational-area operating configuration.
 *
 * The area's identity (name, code, parent farm, NOB/LOB) is NOT duplicated
 * here — that lives in `operational_area_master` and is read from there. This
 * table only holds the knobs an operator actually sets.
 *
 * The split between typed columns and `lob_config` is deliberate and is what
 * makes the screen work for LOBs that do not exist yet: costing method, feed
 * UOM, mortality and temperature thresholds mean the same thing for Piggery,
 * Dairy and Poultry, so they are real columns. Capacity is where LOBs diverge
 * (sow places and farrowing crates vs. milking points vs. brooder rings), so
 * it goes in `lob_config` and a new LOB ships without a migration.
 */
export const operationalAreaSettings = mysqlTable(
  'operational_area_settings',
  {
    setting_id: varchar('setting_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    // FKs declared below rather than inline: the auto-derived constraint names
    // ("operational_area_settings_area_id_operational_area_master_area_id_fk")
    // blow past MySQL's 64-character identifier limit.
    company_id: varchar('company_id', { length: 36 }).notNull(),
    area_id: varchar('area_id', { length: 36 }).notNull().unique(),
    costing_method: varchar('costing_method', { length: 20 })
      .default('STANDARD')
      .notNull(),
    default_feed_uom: varchar('default_feed_uom', { length: 20 })
      .default('KG')
      .notNull(),
    mortality_threshold_pct: decimal('mortality_threshold_pct', {
      precision: 6,
      scale: 3,
    }),
    temp_threshold_min: decimal('temp_threshold_min', {
      precision: 6,
      scale: 2,
    }),
    temp_threshold_max: decimal('temp_threshold_max', {
      precision: 6,
      scale: 2,
    }),
    // Requests at or below this quantity skip the approval queue entirely.
    auto_approve_ration_under_qty: decimal('auto_approve_ration_under_qty', {
      precision: 18,
      scale: 4,
    }),
    lob_config: json('lob_config'),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  (table) => ({
    companyFk: foreignKey({
      columns: [table.company_id],
      foreignColumns: [companyMaster.company_id],
      name: 'oa_settings_company_fk',
    }).onDelete('cascade'),
    areaFk: foreignKey({
      columns: [table.area_id],
      foreignColumns: [operationalAreaMaster.area_id],
      name: 'oa_settings_area_fk',
    }).onDelete('cascade'),
  }),
);

/**
 * Operational approval queue — the requests an area lead has to sign off
 * (feed ration changes, goods receipts, stock transfers, stage closures,
 * veterinary disposals).
 *
 * `doc_type` stays a plain varchar rather than an enum so a future LOB can add
 * its own request kind without a migration; the UI decides which icon and
 * label a type gets.
 */
export const approvalRequest = mysqlTable(
  'approval_request',
  {
    request_id: varchar('request_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    // Named explicitly — the derived name exceeds MySQL's 64-char limit.
    operational_area_id: varchar('operational_area_id', { length: 36 }),
    doc_type: varchar('doc_type', { length: 40 }).notNull(),
    doc_no: varchar('doc_no', { length: 50 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    requested_by: varchar('requested_by', { length: 36 }).references(
      () => userMaster.user_id,
      { onDelete: 'set null' },
    ),
    // Snapshot of who asked, kept alongside the FK: a request must still read
    // correctly years later even if that user is deleted or changes role.
    requestor_label: varchar('requestor_label', { length: 150 }),
    requestor_role: varchar('requestor_role', { length: 60 }),
    location_label: varchar('location_label', { length: 200 }),
    batch_id: varchar('batch_id', { length: 36 }).references(
      () => batchHeader.batch_id,
      { onDelete: 'set null' },
    ),
    // D25 (Rishi, 27 Sep): a farm-level document (a feed requisition) has a farm
    // but no batch; the inbox scopes it by this farm (0122). document_id names
    // the document the request decides, so the decision can update it.
    farm_id: varchar('farm_id', { length: 36 }),
    document_id: varchar('document_id', { length: 36 }),
    urgency: varchar('urgency', { length: 10 }).default('MEDIUM').notNull(), // HIGH, MEDIUM, LOW
    item_or_stage: varchar('item_or_stage', { length: 200 }),
    requested_qty: varchar('requested_qty', { length: 100 }),
    uom: varchar('uom', { length: 20 }),
    cost_impact: decimal('cost_impact', { precision: 18, scale: 4 }),
    justification: text('justification'),
    status: varchar('status', { length: 20 }).default('PENDING').notNull(), // PENDING, APPROVED, REJECTED
    submitted_at: timestamp('submitted_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    decided_at: timestamp('decided_at', { mode: 'string' }),
    decided_by: varchar('decided_by', { length: 36 }).references(
      () => userMaster.user_id,
      { onDelete: 'set null' },
    ),
    decider_label: varchar('decider_label', { length: 150 }),
    rejection_reason: text('rejection_reason'),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    areaFk: foreignKey({
      columns: [table.operational_area_id],
      foreignColumns: [operationalAreaMaster.area_id],
      name: 'approval_request_area_fk',
    }).onDelete('set null'),
    farmIdx: index('idx_approval_request_farm').on(table.farm_id),
    documentIdx: index('idx_approval_request_document').on(
      table.doc_type,
      table.document_id,
    ),
  }),
);

export const operationalAreaSettingsRelations = relations(
  operationalAreaSettings,
  ({ one }) => ({
    area: one(operationalAreaMaster, {
      fields: [operationalAreaSettings.area_id],
      references: [operationalAreaMaster.area_id],
    }),
    company: one(companyMaster, {
      fields: [operationalAreaSettings.company_id],
      references: [companyMaster.company_id],
    }),
  }),
);

export const approvalRequestRelations = relations(
  approvalRequest,
  ({ one }) => ({
    company: one(companyMaster, {
      fields: [approvalRequest.company_id],
      references: [companyMaster.company_id],
    }),
    area: one(operationalAreaMaster, {
      fields: [approvalRequest.operational_area_id],
      references: [operationalAreaMaster.area_id],
    }),
    batch: one(batchHeader, {
      fields: [approvalRequest.batch_id],
      references: [batchHeader.batch_id],
    }),
    requester: one(userMaster, {
      fields: [approvalRequest.requested_by],
      references: [userMaster.user_id],
      relationName: 'approval_requester',
    }),
    decider: one(userMaster, {
      fields: [approvalRequest.decided_by],
      references: [userMaster.user_id],
      relationName: 'approval_decider',
    }),
  }),
);

/** Feed-only mill consolidation document. Common requisitions never enter this flow. */
export const feedConsolidation = mysqlTable(
  'feed_consolidation',
  {
    consolidation_id: varchar('consolidation_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    consolidation_no: varchar('consolidation_no', { length: 50 })
      .notNull()
      .unique(),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    production_week: varchar('production_week', { length: 8 }).notNull(),
    consolidation_date: date('consolidation_date', {
      mode: 'string',
    }).notNull(),
    created_by: varchar('created_by', { length: 36 }),
    status: varchar('status', { length: 30 }).notNull().default('DRAFT'),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  (table) => ({
    tenantWeekIdx: index('idx_feed_consolidation_tenant_week').on(
      table.tenant_id,
      table.production_week,
    ),
  }),
);

export const feedConsolidationLine = mysqlTable(
  'feed_consolidation_line',
  {
    consolidation_line_id: varchar('consolidation_line_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    consolidation_id: varchar('consolidation_id', { length: 36 })
      .notNull()
      .references(() => feedConsolidation.consolidation_id, {
        onDelete: 'cascade',
      }),
    requisition_id: varchar('requisition_id', { length: 36 })
      .notNull()
      .references(() => requisition.requisition_id, { onDelete: 'restrict' }),
    requisition_line_id: varchar('requisition_line_id', { length: 36 })
      .notNull()
      .references(() => requisitionLine.line_id, { onDelete: 'restrict' }),
    farm_id: varchar('farm_id', { length: 36 })
      .notNull()
      .references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    // Immutable source snapshots keep a consolidation report stable if an
    // editable draft line is later changed or its master label is renamed.
    destination_silo_id: varchar('destination_silo_id', {
      length: 36,
    }).references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    requested_delivery_date: date('requested_delivery_date', {
      mode: 'string',
    }),
    production_date: date('production_date', { mode: 'string' }),
    requested_qty_kg: decimal('requested_qty_kg', {
      precision: 14,
      scale: 4,
    }).notNull(),
    mill_approved_qty_kg: decimal('mill_approved_qty_kg', {
      precision: 14,
      scale: 4,
    }).notNull(),
    adjustment_reason: varchar('adjustment_reason', { length: 500 }),
    bc_to_no: varchar('bc_to_no', { length: 100 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    requisitionLineUnique: uniqueIndex(
      'uq_feed_consolidation_requisition_line',
    ).on(table.requisition_line_id),
    consolidationIdx: index('idx_feed_consolidation_line_consolidation').on(
      table.consolidation_id,
    ),
  }),
);

/** Feed-only mill loading instruction, created when a consolidation is created. */
export const feedLoadingSheet = mysqlTable(
  'feed_loading_sheet',
  {
    loading_sheet_id: varchar('loading_sheet_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    loading_sheet_no: varchar('loading_sheet_no', { length: 80 })
      .notNull()
      .unique(),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    consolidation_id: varchar('consolidation_id', { length: 36 })
      .notNull()
      .references(() => feedConsolidation.consolidation_id, {
        onDelete: 'cascade',
      }),
    consolidation_line_id: varchar('consolidation_line_id', { length: 36 })
      .notNull()
      .references(() => feedConsolidationLine.consolidation_line_id, {
        onDelete: 'cascade',
      }),
    requisition_id: varchar('requisition_id', { length: 36 })
      .notNull()
      .references(() => requisition.requisition_id, { onDelete: 'restrict' }),
    requisition_line_id: varchar('requisition_line_id', { length: 36 })
      .notNull()
      .references(() => requisitionLine.line_id, { onDelete: 'restrict' }),
    farm_id: varchar('farm_id', { length: 36 })
      .notNull()
      .references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    destination_silo_id: varchar('destination_silo_id', {
      length: 36,
    }).references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    item_id: varchar('item_id', { length: 36 })
      .notNull()
      .references(() => itemMaster.item_id, { onDelete: 'restrict' }),
    mill_loading_bin_id: varchar('mill_loading_bin_id', {
      length: 36,
    }).references(() => locationMaster.location_id, { onDelete: 'restrict' }),
    requested_qty_kg: decimal('requested_qty_kg', {
      precision: 14,
      scale: 4,
    }).notNull(),
    mill_approved_qty_kg: decimal('mill_approved_qty_kg', {
      precision: 14,
      scale: 4,
    }).notNull(),
    scheduled_qty_kg: decimal('scheduled_qty_kg', {
      precision: 14,
      scale: 4,
    }).notNull(),
    requested_delivery_date: date('requested_delivery_date', {
      mode: 'string',
    }),
    production_date: date('production_date', { mode: 'string' }),
    compartment_no: varchar('compartment_no', { length: 50 }),
    kg_loaded: decimal('kg_loaded', { precision: 14, scale: 4 }),
    loaded_by: varchar('loaded_by', { length: 36 }),
    loaded_at: timestamp('loaded_at', { mode: 'string' }),
    shipment_id: varchar('shipment_id', { length: 36 }),
    shipment_no: varchar('shipment_no', { length: 80 }),
    estimated_arrival_at: datetime('estimated_arrival_at', { mode: 'string' }),
    status: varchar('status', { length: 30 }).notNull().default('DRAFT'),
    // 0267: 1 is the line's first loading; each later send of what is still owed is the next part.
    part_no: int('part_no').notNull().default(1),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
  },
  (table) => ({
    linePartUnique: uniqueIndex('uq_feed_loading_sheet_line_part').on(
      table.consolidation_line_id,
      table.part_no,
    ),
    tenantStatusIdx: index('idx_feed_loading_sheet_tenant_status').on(
      table.tenant_id,
      table.status,
    ),
  }),
);

/** Detailed loading facts; the parent sheet retains compatibility totals. */
export const feedLoadingSheetCompartment = mysqlTable(
  'feed_loading_sheet_compartment',
  {
    compartment_id: varchar('compartment_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    loading_sheet_id: varchar('loading_sheet_id', { length: 36 })
      .notNull()
      .references(() => feedLoadingSheet.loading_sheet_id, {
        onDelete: 'cascade',
      }),
    line_no: int('line_no').notNull(),
    compartment_no: varchar('compartment_no', { length: 50 }).notNull(),
    kg_loaded: decimal('kg_loaded', { precision: 14, scale: 4 }).notNull(),
    loaded_by: varchar('loaded_by', { length: 36 }),
    loaded_at: timestamp('loaded_at', { mode: 'string' }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    lineUnique: uniqueIndex('uq_feed_loading_sheet_compartment').on(
      table.loading_sheet_id,
      table.line_no,
    ),
    sheetIdx: index('idx_feed_loading_sheet_compartment_sheet').on(
      table.loading_sheet_id,
    ),
  }),
);

/**
 * Phase 9 Requisition MVP — a first-class requisition document (header +
 * lines) that rides the approval engine instead of the old free-text request.
 *
 * Documented basis (BBP1 §16, §7.2, §17.2): "Requisition for Items/FA/Services
 * with approval"; the feed flow auto-drafts a requisition from a forecast
 * shortfall, the Farm Manager approves it from a REQUISITION REVIEW alert, and
 * an approved requisition is sent to D365BC whose returned PO number lands in
 * `linked_po_no`. Statuses follow that flow: DRAFT → PENDING_APPROVAL →
 * APPROVED (PO received) / REJECTED. The number series, line shape and
 * `est_rate` are ours (no field spec exists) — listed for Rishi in
 * docs/decisions.md.
 *
 * The approval itself is the existing approval_request row: the link is real
 * (approval_request_id FK), not a label — a requisition and its decision are
 * always readable together.
 */
export const requisition = mysqlTable(
  'requisition',
  {
    requisition_id: varchar('requisition_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    farm_id: varchar('farm_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'set null' },
    ),
    req_no: varchar('req_no', { length: 50 }).notNull().unique(),
    doc_type: varchar('doc_type', { length: 40 }).notNull().default('ITEM'), // ITEM, FA, SERVICE, FEED
    status: varchar('status', { length: 30 }).notNull().default('DRAFT'), // DRAFT, AUTO_DRAFT, PENDING_APPROVAL, APPROVED, REJECTED
    required_date: date('required_date', { mode: 'string' }),
    justification: text('justification'),
    approval_request_id: varchar('approval_request_id', {
      length: 36,
    }).references(() => approvalRequest.request_id, { onDelete: 'set null' }),
    linked_po_no: varchar('linked_po_no', { length: 50 }),
    // Common requisition header (Rishi's 1 Oct specification, plan Task 8). All
    // nullable and additive — no migration SQL in this task; `status` above stays
    // the compatibility projection during this plan and requisition.rules.ts
    // projects it onto the three state dimensions when these columns are null.
    requisition_date: date('requisition_date', { mode: 'string' }),
    main_location_id: varchar('main_location_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'set null' },
    ),
    // Snapshots: the name/department recorded on the document stay as they were
    // at submission even if the user later renames or changes department; the
    // source IDs stay for audit linkage.
    requester_user_id: varchar('requester_user_id', { length: 36 }).references(
      () => userMaster.user_id,
      { onDelete: 'set null' },
    ),
    requester_name: varchar('requester_name', { length: 200 }),
    requester_department_id: varchar('requester_department_id', {
      length: 36,
    }).references(() => costCenterMaster.cost_center_id, {
      onDelete: 'set null',
    }),
    sender_department_id: varchar('sender_department_id', {
      length: 36,
    }).references(() => costCenterMaster.cost_center_id, {
      onDelete: 'set null',
    }),
    // Three separate state dimensions (spec "Common requisition"), each nullable:
    // approval OPEN/PENDING_APPROVAL/APPROVED/REJECTED,
    // document OPEN/APPROVED/RELEASED/CANCELLED,
    // fulfilment NOT_APPLICABLE/TRANSFER_OPEN/PARTIALLY_SHIPPED/SHIPPED/PARTIALLY_RECEIVED/RECEIVED.
    approval_status: varchar('approval_status', { length: 30 }),
    document_status: varchar('document_status', { length: 30 }),
    fulfilment_status: varchar('fulfilment_status', { length: 40 }),
    // Business status stays independent of external integration status. Purchase
    // release records BC_PENDING here; no BC call exists (global constraint).
    integration_status: varchar('integration_status', { length: 40 }),
    from_location_id: varchar('from_location_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'set null' },
    ),
    to_location_id: varchar('to_location_id', { length: 36 }).references(
      () => locationMaster.location_id,
      { onDelete: 'set null' },
    ),
    direct_transfer: boolean('direct_transfer'), // null on legacy rows; explicit on new documents
    released_by: varchar('released_by', { length: 36 }),
    released_at: timestamp('released_at', { mode: 'string' }),
    // Feed requisition header (Requisition and Loading Sheet §1). Null on ITEM/FA/SERVICE documents.
    requisition_type: varchar('requisition_type', { length: 20 }), // FEED_FORECAST, MANUAL (row 7)
    // A semen request (0265): the breeding line whose semen the farm asks for. NULL on every other requisition.
    breed_id: varchar('breed_id', { length: 36 }),
    source: varchar('source', { length: 30 }), // AUTO_FORECAST, MANUAL_ENTRY, STOCK_TAKE_TRIGGERED, DIET_CHANGE_UPCOMING (row 8)
    purpose: varchar('purpose', { length: 30 }), // FEED: INTERNAL_TRANSFER (row 31). Common requisitions: STORE | PURCHASE (Task 8).
    supply_source: varchar('supply_source', { length: 20 }), // MILL (row 30)
    linked_transfer_id: varchar('linked_transfer_id', { length: 36 }), // Req. §1 row 39: the Transfer Order created for this requisition
    // Priority (row 34) lives on requisition_line since 0212/0213: the mill prepares each feed line in turn.
    forecast_run_key: varchar('forecast_run_key', { length: 64 }), // Engine Step 9 "Preserve run ID"
    feed_forecast_run_id: varchar('feed_forecast_run_id', {
      length: 36,
    }).references(() => feedForecastRun.run_id, { onDelete: 'restrict' }),
    feed_consolidation_id: varchar('feed_consolidation_id', {
      length: 36,
    }).references(() => feedConsolidation.consolidation_id, {
      onDelete: 'set null',
    }),
    // 0267: a partly received feed requisition the requestor closed short, by whom and why.
    short_closed_at: timestamp('short_closed_at', { mode: 'string' }),
    short_closed_by: varchar('short_closed_by', { length: 36 }),
    short_close_reason: varchar('short_close_reason', { length: 500 }),
    production_date: date('production_date', { mode: 'string' }),
    submission_deadline: date('submission_deadline', { mode: 'string' }), // row 35
    remarks: text('remarks'), // row 36
    approved_by: varchar('approved_by', { length: 36 }), // row 37
    approved_at: timestamp('approved_at', { mode: 'string' }), // row 38
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    feedForecastRunUnique: uniqueIndex('uq_requisition_feed_forecast_run').on(
      table.feed_forecast_run_id,
    ),
    feedConsolidationIdx: index('idx_requisition_feed_consolidation').on(
      table.feed_consolidation_id,
    ),
    linkedTransferFk: foreignKey({
      columns: [table.linked_transfer_id],
      foreignColumns: [stockTransfer.transfer_id],
      name: 'requisition_linked_transfer_fk',
    }).onDelete('set null'),
  }),
);

/**
 * A feed requisition may release into several transfers when its lines use
 * different mill BIN assignments or destination SILOs. Common requisitions
 * retain requisition.linked_transfer_id; this table is feed-only evidence of
 * the one-to-many release decision.
 */
export const feedRequisitionTransfer = mysqlTable(
  'feed_requisition_transfer',
  {
    link_id: varchar('link_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    requisition_id: varchar('requisition_id', { length: 36 })
      .notNull()
      .references(() => requisition.requisition_id, { onDelete: 'cascade' }),
    transfer_id: varchar('transfer_id', { length: 36 })
      .notNull()
      .references(() => stockTransfer.transfer_id, { onDelete: 'restrict' }),
    bin_assignment_id: varchar('bin_assignment_id', { length: 36 })
      .notNull()
      .references(() => binDietAssignment.assignment_id, {
        onDelete: 'restrict',
      }),
    created_by: varchar('created_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    transferUnique: uniqueIndex('uq_feed_req_transfer_transfer').on(
      table.transfer_id,
    ),
    pairUnique: uniqueIndex('uq_feed_req_transfer_pair').on(
      table.requisition_id,
      table.transfer_id,
    ),
    tenantRequisitionIndex: index(
      'idx_feed_req_transfer_tenant_requisition',
    ).on(table.tenant_id, table.requisition_id),
    assignmentIndex: index('idx_feed_req_transfer_assignment').on(
      table.bin_assignment_id,
    ),
  }),
);

export const requisitionLine = mysqlTable('requisition_line', {
  line_id: varchar('line_id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => randomUUID()),
  requisition_id: varchar('requisition_id', { length: 36 })
    .notNull()
    .references(() => requisition.requisition_id, { onDelete: 'cascade' }),
  line_seq: int('line_seq').notNull().default(1),
  item_id: varchar('item_id', { length: 36 }).references(
    () => itemMaster.item_id,
    { onDelete: 'set null' },
  ),
  resource_id: varchar('resource_id', { length: 36 }).references(
    () => resourceMaster.resource_id,
    { onDelete: 'set null' },
  ),
  description: varchar('description', { length: 200 }),
  quantity: decimal('quantity', { precision: 18, scale: 4 }).notNull(),
  // Nullable from 0149: an FA/Service line is Description + Qty only (Rishi, 5 Oct).
  uom: varchar('uom', { length: 20 }),
  est_rate: decimal('est_rate', { precision: 18, scale: 6 }),
  // Feed line (Requisition and Loading Sheet §2). `quantity` is Requested Qty KG.
  destination_location_id: varchar('destination_location_id', {
    length: 36,
  }).references(() => locationMaster.location_id, { onDelete: 'set null' }),
  source_type: varchar('source_type', { length: 10 }), // SILO, STORE
  feed_type: varchar('feed_type', { length: 10 }), // BULK, BAGGED
  is_next_diet: boolean('is_next_diet').default(false).notNull(),
  days_before_diet_change: int('days_before_diet_change'),
  lifecycle_ref_id: varchar('lifecycle_ref_id', { length: 36 }),
  system_balance_kg: decimal('system_balance_kg', { precision: 18, scale: 4 }),
  daily_requirement_kg: decimal('daily_requirement_kg', {
    precision: 18,
    scale: 4,
  }),
  days_remaining: decimal('days_remaining', { precision: 10, scale: 1 }), // Silo Balance row 9: "Displayed to 1 decimal" (0143 widened INT; 0144 widened 6,1 -> 10,1, range regression)
  first_shortage_date: date('first_shortage_date', { mode: 'string' }),
  // Requisition §1 row 34, per line (0212): the urgency of this feed for this silo; escalate only.
  priority: varchar('priority', { length: 30 }),
  // Rishi, 30 Oct (0251): the farm's own order for this line, 1 first, typed when drafting from a calculation; the mill ranks by it after shortage date and days left.
  priority_no: int('priority_no'),
  unrounded_need_kg: decimal('unrounded_need_kg', { precision: 18, scale: 4 }),
  recommended_qty_kg: decimal('recommended_qty_kg', {
    precision: 18,
    scale: 4,
  }),
  mill_approved_qty_kg: decimal('mill_approved_qty_kg', {
    precision: 18,
    scale: 4,
  }), // Consolidation row 126
  recommended_delivery_date: date('recommended_delivery_date', {
    mode: 'string',
  }), // drafted date; edits need remarks (Req. row 29)
  exceeds_silo_capacity: boolean('exceeds_silo_capacity')
    .default(false)
    .notNull(), // Engine Step 8 free-capacity warning
  bag_count: int('bag_count'),
  proposed_delivery_date: date('proposed_delivery_date', { mode: 'string' }),
  needs_silo_changeover: boolean('needs_silo_changeover')
    .default(false)
    .notNull(),
  // Ruling M9: set when the farm hand-edits a drafted quantity, so an
  // auto-draft rerun (Task 8) keeps this line instead of overwriting it.
  quantity_edited: boolean('quantity_edited').default(false).notNull(),
  // The requisition header is the sole relational run link. One aggregate
  // requisition line can be supported by many dated run lines; keeping those
  // IDs together avoids an independently mutable FK that can contradict the
  // header's run.
  feed_forecast_run_line_ids: json('feed_forecast_run_line_ids').$type<
    string[]
  >(),
  // Common requisition line transfer quantities (plan Task 8): requested lives
  // in `quantity`; to-ship/to-receive are the authorized targets, shipped/
  // received accumulate from Task 10's events. All nullable and additive.
  // Balance to Ship and Remaining to Receive are derived in
  // requisition.rules.ts and deliberately not persisted.
  from_location_id: varchar('from_location_id', { length: 36 }).references(
    () => locationMaster.location_id,
    { onDelete: 'set null' },
  ),
  to_location_id: varchar('to_location_id', { length: 36 }).references(
    () => locationMaster.location_id,
    { onDelete: 'set null' },
  ),
  qty_to_ship: decimal('qty_to_ship', { precision: 18, scale: 4 }),
  qty_shipped: decimal('qty_shipped', { precision: 18, scale: 4 }),
  qty_to_receive: decimal('qty_to_receive', { precision: 18, scale: 4 }),
  qty_received: decimal('qty_received', { precision: 18, scale: 4 }),
  // WP1c Item Tracking (Rishi's 4 Oct list): the line's lot/serial assignment,
  // written through the document's Item Tracking, flowed onto the linked
  // transfer's lines at release; a tracked line refuses shipment without it.
  lot_no: varchar('lot_no', { length: 50 }),
  serial_no: varchar('serial_no', { length: 100 }),
  // Feed requisitions alone may carry a controlled exception/override reason.
  reason_id: varchar('reason_id', { length: 36 }).references(
    () => reasonMaster.reason_id,
    { onDelete: 'restrict' },
  ),
  created_at: timestamp('created_at', { mode: 'string' })
    .defaultNow()
    .notNull(),
});

/**
 * Task 9 (B1, Rishi 3 Oct): which batches in which houses a feed requisition
 * order line is for. The order line stays one destination silo and item
 * (Engine Step 8 rounds per compartment); this is its breakdown — Engine Step 9
 * "draft lines per farm, batch, house, destination silo, item and required
 * date", MOM Feed and Logistic 21 Aug 2026 "Per Batch, Per House, and Per
 * Silo". Written by the auto-draft from the forecast's daily rows (demand
 * summed over the window) and replaced on each rerun; manual lines have none.
 */
export const requisitionLineBatch = mysqlTable(
  'requisition_line_batch',
  {
    line_batch_id: varchar('line_batch_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    line_id: varchar('line_id', { length: 36 }).notNull(),
    batch_id: varchar('batch_id', { length: 36 }).notNull(),
    // 0145 (3 Oct, D1 fix): an ANIMAL_WISE/REGISTERED batch's stage travels in
    // its own column now — batch_id holds only the genuine batch_header PK
    // (previously a `<batch_id>:<stage_id>` composite that was 73 chars wide
    // and never a real FK target, so every write for such a batch failed with
    // ER_DATA_TOO_LONG). Every row written since 0145 carries its stage group's
    // identity stage (the batch's starting stage in the window — for a
    // BATCH_WISE batch, its own stage); NULL only on rows written before 0145.
    // (The 0145 SQL comment says "NULL for a BATCH_WISE row" — wrong, but that
    // file is applied and is not edited.)
    stage_id: varchar('stage_id', { length: 36 }),
    shed_id: varchar('shed_id', { length: 36 }),
    heads: int('heads'),
    feed_rate_kg: decimal('feed_rate_kg', { precision: 18, scale: 6 }),
    lifecycle_ref_id: varchar('lifecycle_ref_id', { length: 36 }),
    demand_kg: decimal('demand_kg', { precision: 18, scale: 4 }).notNull(),
    first_demand_date: date('first_demand_date', { mode: 'string' }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // 0145: widened from (line_id, batch_id, shed_id) — once batch_id is the
    // real PK, two stage groups of the same batch feeding the same shed would
    // otherwise collide on this index (or silently dedupe), which is why the
    // index rebuild is required, not optional (3 Oct ruling).
    uqLineBatchShed: uniqueIndex('uq_requisition_line_batch').on(
      table.line_id,
      table.batch_id,
      table.stage_id,
      table.shed_id,
    ),
    lineFk: foreignKey({
      columns: [table.line_id],
      foreignColumns: [requisitionLine.line_id],
      name: 'requisition_line_batch_line_id_fk',
    }).onDelete('cascade'),
    batchFk: foreignKey({
      columns: [table.batch_id],
      foreignColumns: [batchHeader.batch_id],
      name: 'requisition_line_batch_batch_id_fk',
    }),
    stageFk: foreignKey({
      columns: [table.stage_id],
      foreignColumns: [stageMaster.stage_id],
      name: 'requisition_line_batch_stage_id_fk',
    }).onDelete('set null'),
    shedFk: foreignKey({
      columns: [table.shed_id],
      foreignColumns: [locationMaster.location_id],
      name: 'requisition_line_batch_shed_id_fk',
    }).onDelete('set null'),
  }),
);

export const requisitionRelations = relations(requisition, ({ one, many }) => ({
  company: one(companyMaster, {
    fields: [requisition.company_id],
    references: [companyMaster.company_id],
  }),
  farm: one(locationMaster, {
    fields: [requisition.farm_id],
    references: [locationMaster.location_id],
  }),
  approval: one(approvalRequest, {
    fields: [requisition.approval_request_id],
    references: [approvalRequest.request_id],
  }),
  lines: many(requisitionLine),
}));

export const requisitionLineRelations = relations(
  requisitionLine,
  ({ one }) => ({
    requisition: one(requisition, {
      fields: [requisitionLine.requisition_id],
      references: [requisition.requisition_id],
    }),
    item: one(itemMaster, {
      fields: [requisitionLine.item_id],
      references: [itemMaster.item_id],
    }),
    resource: one(resourceMaster, {
      fields: [requisitionLine.resource_id],
      references: [resourceMaster.resource_id],
    }),
  }),
);

/**
 * Daily milk production.
 *
 * The Dairy screens were rendering invented numbers — eight named cows, four
 * feed lines and a bulk-tank reading, all hardcoded in the component — because
 * nothing in the database could hold a milk record. This is that table.
 *
 * One row per session (a herd's morning and evening milking are two rows), so
 * a day's total is a sum rather than a column that can disagree with its parts.
 * `animal_id` is null for a bulk/parlour record and set when a farm records
 * per-cow yields, which lets the same table serve both without a second one.
 */
export const milkProductionLog = mysqlTable(
  'milk_production_log',
  {
    log_id: varchar('log_id', { length: 36 })
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 })
      .notNull()
      .references(() => companyMaster.company_id, { onDelete: 'restrict' }),
    operational_area_id: varchar('operational_area_id', { length: 36 }),
    batch_id: varchar('batch_id', { length: 36 })
      .notNull()
      .references(() => batchHeader.batch_id, { onDelete: 'cascade' }),
    animal_id: varchar('animal_id', { length: 36 }).references(
      () => animalRegister.animal_id,
      { onDelete: 'set null' },
    ),
    log_date: date('log_date', { mode: 'string' }).notNull(),
    session: varchar('session', { length: 20 }).default('MORNING').notNull(), // MORNING, EVENING, BULK
    quantity_litres: decimal('quantity_litres', {
      precision: 18,
      scale: 3,
    }).notNull(),
    // Quality composition. Nullable because a farm may weigh milk daily but only
    // test composition when the bulk tank is collected.
    fat_pct: decimal('fat_pct', { precision: 6, scale: 3 }),
    snf_pct: decimal('snf_pct', { precision: 6, scale: 3 }),
    scc_count: int('scc_count'), // somatic cell count per mL
    bmc_temperature_c: decimal('bmc_temperature_c', { precision: 6, scale: 2 }),
    remarks: text('remarks'),
    recorded_by: varchar('recorded_by', { length: 36 }),
    created_at: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { mode: 'string' })
      .defaultNow()
      .onUpdateNow()
      .notNull(),
    deleted_at: timestamp('deleted_at', { mode: 'string' }),
  },
  (table) => ({
    // One record per batch/animal/date/session — a double-submit of the morning
    // milking must fail loudly rather than double-count the day's yield.
    uqSession: uniqueIndex('uq_milk_log_batch_date_session_animal').on(
      table.batch_id,
      table.log_date,
      table.session,
      table.animal_id,
    ),
  }),
);

export const milkProductionLogRelations = relations(
  milkProductionLog,
  ({ one }) => ({
    batch: one(batchHeader, {
      fields: [milkProductionLog.batch_id],
      references: [batchHeader.batch_id],
    }),
    animal: one(animalRegister, {
      fields: [milkProductionLog.animal_id],
      references: [animalRegister.animal_id],
    }),
    company: one(companyMaster, {
      fields: [milkProductionLog.company_id],
      references: [companyMaster.company_id],
    }),
  }),
);

// ── Logistics (NAVFarm TDD: Logistics Module, Phase 1 masters — 0228) ───────────────────────────────────
// Company masters like every other; references to suppliers, locations, zones and GL accounts are checked in the
// services rather than by foreign keys, so a master row never blocks a supplier or location being retired.

const logisticsAudit = () => ({
  is_active: boolean('is_active').default(true).notNull(),
  created_by: varchar('created_by', { length: 36 }),
  updated_by: varchar('updated_by', { length: 36 }),
  created_at: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { mode: 'string' }).defaultNow().notNull(),
  deleted_at: timestamp('deleted_at', { mode: 'string' }),
});

/** A truck. Its status is set by the system (trips and maintenance move it from Phase 2), never by hand. */
export const logisticsVehicle = mysqlTable(
  'logistics_vehicle',
  {
    vehicle_id: varchar('vehicle_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    registration_no: varchar('registration_no', { length: 30 }).notNull(),
    vehicle_type: varchar('vehicle_type', { length: 20 }).notNull(), // LIVESTOCK, BULK_FEED, BAGGED_FEED
    ownership: varchar('ownership', { length: 20 }).notNull(), // OWN, HIRED, COLCOM_POOL
    carrier_supplier_id: varchar('carrier_supplier_id', { length: 36 }),
    home_farm_id: varchar('home_farm_id', { length: 36 }),
    capacity_kg: decimal('capacity_kg', { precision: 12, scale: 2 }),
    capacity_head: int('capacity_head'),
    capacity_bags: int('capacity_bags'),
    capacity_tonnes: decimal('capacity_tonnes', { precision: 10, scale: 3 }),
    compartments: int('compartments'),
    odometer_km: decimal('odometer_km', { precision: 12, scale: 1 }),
    status: varchar('status', { length: 20 }).default('AVAILABLE').notNull(), // AVAILABLE, RESERVED, IN_USE, IN_MAINTENANCE, BLOCKED
    remarks: varchar('remarks', { length: 500 }),
    ...logisticsAudit(),
  },
  (t) => ({ uqReg: uniqueIndex('uq_logistics_vehicle_reg').on(t.tenant_id, t.company_id, t.registration_no) }),
);

/** A vehicle's paper with its expiry: insurance, licence, fitness. Expired insurance blocks dispatch (Phase 2). */
export const logisticsVehicleDocument = mysqlTable(
  'logistics_vehicle_document',
  {
    document_id: varchar('document_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    vehicle_id: varchar('vehicle_id', { length: 36 }).notNull(),
    document_type: varchar('document_type', { length: 20 }).notNull(), // INSURANCE, LICENCE, FITNESS, OTHER
    document_no: varchar('document_no', { length: 60 }),
    issue_date: date('issue_date', { mode: 'string' }),
    expiry_date: date('expiry_date', { mode: 'string' }).notNull(),
    remarks: varchar('remarks', { length: 500 }),
    ...logisticsAudit(),
  },
  (t) => ({ idxVehicle: index('idx_logistics_vehicle_document_vehicle').on(t.tenant_id, t.vehicle_id) }),
);

export const logisticsDriver = mysqlTable(
  'logistics_driver',
  {
    driver_id: varchar('driver_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    driver_name: varchar('driver_name', { length: 120 }).notNull(),
    licence_no: varchar('licence_no', { length: 40 }).notNull(),
    licence_class: varchar('licence_class', { length: 20 }).notNull(),
    licence_expiry: date('licence_expiry', { mode: 'string' }).notNull(),
    mobile: varchar('mobile', { length: 30 }),
    remarks: varchar('remarks', { length: 500 }),
    ...logisticsAudit(),
  },
  (t) => ({ uqLicence: uniqueIndex('uq_logistics_driver_licence').on(t.tenant_id, t.company_id, t.licence_no) }),
);

/** A place a truck goes: a farm, the mill, quarantine, Colcom. Map point and radius are kept for GPS later. */
export const logisticsDeliveryZone = mysqlTable(
  'logistics_delivery_zone',
  {
    zone_id: varchar('zone_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    zone_code: varchar('zone_code', { length: 30 }).notNull(),
    zone_name: varchar('zone_name', { length: 120 }).notNull(),
    zone_type: varchar('zone_type', { length: 20 }).notNull(), // FARM, MILL, QUARANTINE, COLCOM, OTHER
    location_id: varchar('location_id', { length: 36 }),
    address: varchar('address', { length: 300 }),
    latitude: decimal('latitude', { precision: 10, scale: 7 }),
    longitude: decimal('longitude', { precision: 10, scale: 7 }),
    arrival_radius_m: int('arrival_radius_m'),
    ...logisticsAudit(),
  },
  (t) => ({ uqCode: uniqueIndex('uq_logistics_zone_code').on(t.tenant_id, t.company_id, t.zone_code) }),
);

/** From one zone to another: what the ETA and the freight estimate are worked out from. */
export const logisticsRoute = mysqlTable(
  'logistics_route',
  {
    route_id: varchar('route_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    route_code: varchar('route_code', { length: 30 }).notNull(),
    from_zone_id: varchar('from_zone_id', { length: 36 }).notNull(),
    to_zone_id: varchar('to_zone_id', { length: 36 }).notNull(),
    distance_km: decimal('distance_km', { precision: 10, scale: 1 }).notNull(),
    speed_kmh: decimal('speed_kmh', { precision: 6, scale: 1 }).notNull(),
    loading_minutes: int('loading_minutes').default(0).notNull(),
    offloading_minutes: int('offloading_minutes').default(0).notNull(),
    break_minutes: int('break_minutes').default(0).notNull(),
    tolls: decimal('tolls', { precision: 12, scale: 2 }).default('0').notNull(),
    return_leg_charged: boolean('return_leg_charged').default(false).notNull(),
    ...logisticsAudit(),
  },
  (t) => ({ uqCode: uniqueIndex('uq_logistics_route_code').on(t.tenant_id, t.company_id, t.route_code) }),
);

/**
 * An extra drop on a multi-stop route, in order. A stop carries its own name and map point: the route code already
 * says which zone the route runs in, so `zone_id` is no longer asked for (Rishi, 5 Nov) and is kept nullable only
 * so stops recorded against a zone before 0239 still read back.
 */
export const logisticsRouteStop = mysqlTable(
  'logistics_route_stop',
  {
    stop_id: varchar('stop_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    route_id: varchar('route_id', { length: 36 }).notNull(),
    stop_seq: int('stop_seq').notNull(),
    stop_name: varchar('stop_name', { length: 120 }),
    zone_id: varchar('zone_id', { length: 36 }),
    latitude: decimal('latitude', { precision: 10, scale: 7 }),
    longitude: decimal('longitude', { precision: 10, scale: 7 }),
    distance_from_previous_km: decimal('distance_from_previous_km', { precision: 10, scale: 1 }),
    stop_minutes: int('stop_minutes').default(0).notNull(),
    ...logisticsAudit(),
  },
  (t) => ({ uqSeq: uniqueIndex('uq_logistics_route_stop_seq').on(t.tenant_id, t.route_id, t.stop_seq) }),
);

/** A carrier's rate. Finance approves it (Phase 4); rates of one carrier, route and basis may not overlap in dates. */
export const logisticsFreightRate = mysqlTable(
  'logistics_freight_rate',
  {
    rate_id: varchar('rate_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    carrier_supplier_id: varchar('carrier_supplier_id', { length: 36 }).notNull(),
    route_id: varchar('route_id', { length: 36 }),
    rate_basis: varchar('rate_basis', { length: 20 }).notNull(), // KM, TONNE, TONNE_KM, TRIP, HEAD
    rate: decimal('rate', { precision: 14, scale: 4 }).notNull(),
    minimum_charge: decimal('minimum_charge', { precision: 14, scale: 2 }),
    fuel_surcharge_pct: decimal('fuel_surcharge_pct', { precision: 6, scale: 2 }),
    waiting_rate_per_hour: decimal('waiting_rate_per_hour', { precision: 14, scale: 2 }),
    valid_from: date('valid_from', { mode: 'string' }).notNull(),
    valid_to: date('valid_to', { mode: 'string' }),
    approval_status: varchar('approval_status', { length: 20 }).default('DRAFT').notNull(), // DRAFT, PENDING, APPROVED, REJECTED
    ...logisticsAudit(),
  },
  (t) => ({ idxCarrier: index('idx_logistics_rate_carrier').on(t.tenant_id, t.company_id, t.carrier_supplier_id) }),
);

/**
 * When a truck is due a service: every X km and/or Y days, for one vehicle or every vehicle of a type. Where
 * both are set, `vehicle_id` is the scope and `vehicle_type` is only that truck's own type, filled in for
 * information (Rishi, 5 Nov) — see servicePlanProblems.
 */
export const logisticsServicePlan = mysqlTable(
  'logistics_service_plan',
  {
    plan_id: varchar('plan_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    plan_name: varchar('plan_name', { length: 120 }).notNull(),
    vehicle_id: varchar('vehicle_id', { length: 36 }),
    vehicle_type: varchar('vehicle_type', { length: 20 }),
    interval_km: decimal('interval_km', { precision: 12, scale: 1 }),
    interval_days: int('interval_days'),
    grace_km: decimal('grace_km', { precision: 12, scale: 1 }),
    grace_days: int('grace_days'),
    workshop_supplier_id: varchar('workshop_supplier_id', { length: 36 }),
    ...logisticsAudit(),
  },
);

/** One per company: the thresholds, the accounts trip and maintenance costs post to, and whether shipping needs a trip. */
export const logisticsSetting = mysqlTable(
  'logistics_setting',
  {
    setting_id: varchar('setting_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    capacity_warning_pct: decimal('capacity_warning_pct', { precision: 5, scale: 2 }).default('95').notNull(),
    cost_variance_pct: decimal('cost_variance_pct', { precision: 5, scale: 2 }).default('10').notNull(),
    service_grace_days: int('service_grace_days').default(0).notNull(),
    pod_reminder_hours: int('pod_reminder_hours').default(24).notNull(),
    freight_expense_account_id: varchar('freight_expense_account_id', { length: 36 }),
    maintenance_expense_account_id: varchar('maintenance_expense_account_id', { length: 36 }),
    paid_from_account_id: varchar('paid_from_account_id', { length: 36 }),
    trip_required_to_ship: boolean('trip_required_to_ship').default(false).notNull(),
    ...logisticsAudit(),
  },
  (t) => ({ uqCompany: uniqueIndex('uq_logistics_setting_company').on(t.tenant_id, t.company_id) }),
);

/** A trip: one vehicle and driver on one route carrying one or more Transfer Orders. */
export const logisticsTrip = mysqlTable(
  'logistics_trip',
  {
    trip_id: varchar('trip_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    trip_no: varchar('trip_no', { length: 50 }).notNull(),
    vehicle_id: varchar('vehicle_id', { length: 36 }),
    driver_id: varchar('driver_id', { length: 36 }),
    route_id: varchar('route_id', { length: 36 }),
    carrier_supplier_id: varchar('carrier_supplier_id', { length: 36 }),
    status: varchar('status', { length: 20 }).default('DRAFT').notNull(),
    planned_departure: datetime('planned_departure', { mode: 'string' }),
    estimated_arrival: datetime('estimated_arrival', { mode: 'string' }),
    actual_departure: datetime('actual_departure', { mode: 'string' }),
    actual_arrival: datetime('actual_arrival', { mode: 'string' }),
    pod_received_at: datetime('pod_received_at', { mode: 'string' }),
    returned_at: datetime('returned_at', { mode: 'string' }),
    load_value: decimal('load_value', { precision: 14, scale: 2 }),
    load_unit: varchar('load_unit', { length: 20 }),
    capacity_pct: decimal('capacity_pct', { precision: 6, scale: 2 }),
    estimated_cost: decimal('estimated_cost', { precision: 14, scale: 2 }),
    estimate_note: varchar('estimate_note', { length: 500 }),
    hq_approval_ref: varchar('hq_approval_ref', { length: 100 }),
    cancel_reason: varchar('cancel_reason', { length: 500 }),
    closed_at: datetime('closed_at', { mode: 'string' }),
    // 0271: set when the trip's actual costs are submitted for close, which locks them.
    costs_submitted_at: datetime('costs_submitted_at', { mode: 'string' }),
    cost_variance_reason: varchar('cost_variance_reason', { length: 500 }),
    // 0272: the Fleet Manager's override of an overdue service, for this trip and that vehicle only.
    service_override_vehicle_id: varchar('service_override_vehicle_id', { length: 36 }),
    service_override_reason: varchar('service_override_reason', { length: 500 }),
    service_override_by: varchar('service_override_by', { length: 36 }),
    service_override_at: datetime('service_override_at', { mode: 'string' }),
    remarks: varchar('remarks', { length: 500 }),
    ...logisticsAudit(),
  },
  (t) => ({
    uqNo: uniqueIndex('uq_logistics_trip_no').on(t.tenant_id, t.company_id, t.trip_no),
    idxStatus: index('idx_logistics_trip_status').on(t.tenant_id, t.company_id, t.status),
    // 0272: a truck's trips, so the work-order locking read (FOR SHARE) locks that truck's rows only.
    idxVehicle: index('idx_logistics_trip_vehicle').on(t.tenant_id, t.vehicle_id, t.status),
  }),
);

/** A Transfer Order (or one of its lines) on a trip, with its share of the load and of the estimated cost. */
export const logisticsTripLine = mysqlTable(
  'logistics_trip_line',
  {
    trip_line_id: varchar('trip_line_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    trip_id: varchar('trip_id', { length: 36 }).notNull(),
    // Exactly one of transfer_id (a stock Transfer Order) and batch_transfer_id (0257, a livestock batch transfer) is set.
    transfer_id: varchar('transfer_id', { length: 36 }),
    transfer_line_id: varchar('transfer_line_id', { length: 36 }),
    batch_transfer_id: varchar('batch_transfer_id', { length: 36 }),
    weight_kg: decimal('weight_kg', { precision: 14, scale: 2 }),
    head_count: int('head_count'),
    bag_count: int('bag_count'),
    share_pct: decimal('share_pct', { precision: 6, scale: 2 }),
    estimated_cost_share: decimal('estimated_cost_share', { precision: 14, scale: 2 }),
    ...logisticsAudit(),
  },
  (t) => ({
    idxTrip: index('idx_logistics_trip_line_trip').on(t.tenant_id, t.trip_id),
    idxTransfer: index('idx_logistics_trip_line_transfer').on(t.tenant_id, t.transfer_id),
    idxBatchTransfer: index('idx_logistics_trip_line_batch_transfer').on(t.tenant_id, t.batch_transfer_id),
  }),
);

/** A cost against a trip: an estimate made at planning or an actual recorded as the trip runs. */
export const logisticsTripCost = mysqlTable(
  'logistics_trip_cost',
  {
    cost_id: varchar('cost_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    trip_id: varchar('trip_id', { length: 36 }).notNull(),
    cost_type: varchar('cost_type', { length: 30 }).notNull(),
    amount: decimal('amount', { precision: 14, scale: 2 }).notNull(),
    is_estimate: boolean('is_estimate').default(false).notNull(),
    remarks: varchar('remarks', { length: 500 }),
    ...logisticsAudit(),
  },
  (t) => ({ idxTrip: index('idx_logistics_trip_cost_trip').on(t.tenant_id, t.trip_id) }),
);

/** 0272: a repair or service of one truck. A service record (the starting point of a plan) is a completed one with no cost. */
export const logisticsWorkOrder = mysqlTable(
  'logistics_work_order',
  {
    work_order_id: varchar('work_order_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).references(() => companyMaster.company_id, { onDelete: 'cascade' }),
    work_order_no: varchar('work_order_no', { length: 20 }).notNull(),
    vehicle_id: varchar('vehicle_id', { length: 36 }).notNull(),
    plan_id: varchar('plan_id', { length: 36 }), // none for a fault repair
    title: varchar('title', { length: 150 }).notNull(),
    workshop_supplier_id: varchar('workshop_supplier_id', { length: 36 }),
    planned_start: date('planned_start', { mode: 'string' }),
    planned_end: date('planned_end', { mode: 'string' }),
    status: varchar('status', { length: 20 }).default('SCHEDULED').notNull(), // SCHEDULED, IN_PROGRESS, COMPLETED, CANCELLED
    started_at: datetime('started_at', { mode: 'string' }),
    completed_at: datetime('completed_at', { mode: 'string' }),
    completion_date: date('completion_date', { mode: 'string' }),
    odometer_km: decimal('odometer_km', { precision: 12, scale: 1 }),
    cost: decimal('cost', { precision: 14, scale: 2 }),
    remarks: varchar('remarks', { length: 500 }),
    completion_remarks: varchar('completion_remarks', { length: 500 }),
    cancel_reason: varchar('cancel_reason', { length: 500 }),
    is_service_record: boolean('is_service_record').default(false).notNull(),
    ...logisticsAudit(),
  },
  (t) => ({
    uqNo: uniqueIndex('uq_logistics_work_order_no').on(t.tenant_id, t.company_id, t.work_order_no),
    idxVehicle: index('idx_logistics_work_order_vehicle').on(t.tenant_id, t.vehicle_id, t.status),
  }),
);

/** 0250: the accounts of a class of items, set once and picked on the item. BIOLOGICAL holds the animal accounts; INVENTORY the stock and cost-of-sales accounts. */
export const glPostingGroup = mysqlTable(
  'gl_posting_group',
  {
    posting_group_id: varchar('posting_group_id', { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    tenant_id: varchar('tenant_id', { length: 36 }).notNull(),
    company_id: varchar('company_id', { length: 36 }).notNull(),
    group_code: varchar('group_code', { length: 50 }).notNull(),
    group_name: varchar('group_name', { length: 150 }).notNull(),
    kind: varchar('kind', { length: 20 }).notNull(),
    asset_gl_id: varchar('asset_gl_id', { length: 36 }),
    accum_amort_gl_id: varchar('accum_amort_gl_id', { length: 36 }),
    amort_expense_gl_id: varchar('amort_expense_gl_id', { length: 36 }),
    fv_gain_gl_id: varchar('fv_gain_gl_id', { length: 36 }),
    fv_loss_gl_id: varchar('fv_loss_gl_id', { length: 36 }),
    fv_adjustment_gl_id: varchar('fv_adjustment_gl_id', { length: 36 }), // 0270
    writeoff_gl_id: varchar('writeoff_gl_id', { length: 36 }),
    inventory_gl_id: varchar('inventory_gl_id', { length: 36 }),
    cogs_gl_id: varchar('cogs_gl_id', { length: 36 }),
    is_active: boolean('is_active').notNull().default(true),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    created_by: varchar('created_by', { length: 36 }),
    updated_by: varchar('updated_by', { length: 36 }),
    created_at: timestamp('created_at').notNull().defaultNow(),
    updated_at: timestamp('updated_at').notNull().defaultNow(),
    deleted_at: timestamp('deleted_at'),
  },
  (table) => ({
    codeUnique: uniqueIndex('uq_gl_posting_group_code').on(table.tenant_id, table.company_id, table.group_code),
    companyFk: foreignKey({ columns: [table.company_id], foreignColumns: [companyMaster.company_id], name: 'gl_pg_company_id_fk' }).onDelete('restrict'),
    assetFk: foreignKey({ columns: [table.asset_gl_id], foreignColumns: [glAccountMaster.gl_account_id], name: 'gl_pg_asset_gl_fk' }).onDelete('restrict'),
    accumFk: foreignKey({ columns: [table.accum_amort_gl_id], foreignColumns: [glAccountMaster.gl_account_id], name: 'gl_pg_accum_gl_fk' }).onDelete('restrict'),
    amortFk: foreignKey({ columns: [table.amort_expense_gl_id], foreignColumns: [glAccountMaster.gl_account_id], name: 'gl_pg_amort_gl_fk' }).onDelete('restrict'),
    fvGainFk: foreignKey({ columns: [table.fv_gain_gl_id], foreignColumns: [glAccountMaster.gl_account_id], name: 'gl_pg_fv_gain_gl_fk' }).onDelete('restrict'),
    fvLossFk: foreignKey({ columns: [table.fv_loss_gl_id], foreignColumns: [glAccountMaster.gl_account_id], name: 'gl_pg_fv_loss_gl_fk' }).onDelete('restrict'),
    fvAdjFk: foreignKey({ columns: [table.fv_adjustment_gl_id], foreignColumns: [glAccountMaster.gl_account_id], name: 'gl_pg_fv_adjustment_gl_fk' }).onDelete('restrict'),
    writeoffFk: foreignKey({ columns: [table.writeoff_gl_id], foreignColumns: [glAccountMaster.gl_account_id], name: 'gl_pg_writeoff_gl_fk' }).onDelete('restrict'),
    inventoryFk: foreignKey({ columns: [table.inventory_gl_id], foreignColumns: [glAccountMaster.gl_account_id], name: 'gl_pg_inventory_gl_fk' }).onDelete('restrict'),
    cogsFk: foreignKey({ columns: [table.cogs_gl_id], foreignColumns: [glAccountMaster.gl_account_id], name: 'gl_pg_cogs_gl_fk' }).onDelete('restrict'),
  }),
);
