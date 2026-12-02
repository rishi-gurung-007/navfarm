import { withTenantTransaction } from '../../../common/tenant-transaction';
import { masterScopeConditions } from '../../../common/master-data-scope';
import { itemKindCondition } from './item-kind-filter';
import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import {
  ACCOUNT_LABELS, accountsContradictingGroup, fieldsOfKind, groupFitsItem, itemColumnsFromGroup,
} from '../../finance/gl-posting-group/gl-posting-group.rules';
import { MySql2Database } from 'drizzle-orm/mysql2';
import {
  eq,
  ne,
  and,
  like,
  or,
  isNull,
  getTableColumns,
  count,
  sql,
  inArray,
} from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { specProblems, specRowsToStore } from '../../inventory/qc-inspection/qc-inspection.rules';
import { linesFromQcParameters } from '../item-qc-spec/qc-parameter-lines';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../../core/database/schema';
import {
  CreateItemDto,
  UpdateItemDto,
  QueryItemDto,
  CreateItemFromTemplateDto,
} from './dto/item.dto';
import { AuditLogService } from '../../system/audit-log/audit-log.service';
import { NumberSeriesService } from '../../system/number-series/number-series.service';
import { NobLobResolutionService } from '../../core/operational-area/nob-lob-resolution.service';
import {
  listFilterConditions,
  listOrderBy,
} from '../../../common/master-list-query';
import { assertCodeUnchanged } from '../../../common/master-code';
import { isFeedTypeCode } from '../../../common/feed-form';
import { readBusinessCentralConfig } from '../../integration/business-central/business-central.config';
import { lotBalances } from '../../inventory/inventory-ledger/lot-balance';
import { recomputeStartsForItem } from '../../finance/bio-costing/bio-costing-start';
import {
  BIO_COSTING_COLUMNS,
  BIO_GL_COLUMNS,
  changedLockedBioColumns,
  storedBioCosting,
  validateItemBioCosting,
  type BioCostingTerms,
} from './item-bio-costing.rules';

/** The tab's decimal columns: drizzle writes a decimal as a string. */
const BIO_DECIMAL_COLUMNS = new Set<string>(['bio_residual_fixed_amount', 'bio_residual_weight_kg', 'bio_residual_price_per_kg']);

const toMysqlTimestamp = (date: Date = new Date()) => {
  return date.toISOString().slice(0, 19).replace('T', ' ');
};

/**
 * Business Central items (docs/BC-DEVELOPER-GUIDE.md M3; BBP-1 §1.5 "Items … are CREATED IN D365BC only"). An item the
 * BC item sync brought in carries extension_config.bc.source = 'BC': the fields the sync writes are refused on edit,
 * and it is stopped from BC, not deleted here. NAVFarm's own fields (diet no., feed form, withdrawal days, QC spec,
 * bio-costing profile, stock levels…) stay editable. With BC_ITEM_MASTER_SOURCE=BC, new items are refused as well.
 */
const BC_LOCKED_ITEM_FIELDS = [
  'item_code',
  'item_name',
  'item_type',
  'uom_primary',
  'valuation_method',
  'standard_cost',
  'is_lot_tracked',
  'is_serial_tracked',
  'is_qc_required',
  'is_biological_asset',
] as const;
const BC_ITEM_MESSAGE = 'This item is maintained in Business Central. Change it on the BC Item Card; the item sync brings the change here.';

const isBcItem = (item: { extension_config?: unknown }): boolean => {
  let ext = item.extension_config as any;
  if (typeof ext === 'string') {
    try {
      ext = JSON.parse(ext);
    } catch {
      ext = null;
    }
  }
  return ext?.bc?.source === 'BC';
};

/**
 * The BC link (extension_config.bc, written by the item sync from NavfarmItems + ItemCardApi) as flat display values
 * for the item's Business Central panel. Empty for a NAVFarm item, and for a BC item synced before the card was read
 * the card values are simply absent (the panel shows "—").
 */
const bcItemDisplay = (item: { extension_config?: unknown }): Record<string, string | null> => {
  let ext = item.extension_config as any;
  if (typeof ext === 'string') {
    try {
      ext = JSON.parse(ext);
    } catch {
      ext = null;
    }
  }
  const bc = ext?.bc;
  if (bc?.source !== 'BC') return {};
  const card = bc.card ?? {};
  const yn = (v: unknown) => (v === undefined || v === null ? null : v ? 'Yes' : 'No');
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: 4 }) : null);
  const t = (v: unknown) => (v === undefined || v === null || v === '' ? null : String(v));
  const units = Array.isArray(bc.units) && bc.units.length ? bc.units.map((u: any) => `${u.code} (×${n(u.qtyPerBase) ?? '?'})`).join(', ') : null;
  return {
    bc_item_no: t(bc.no),
    bc_description_2: t(card.description2),
    bc_category: t(bc.category),
    bc_type: t(bc.type),
    bc_blocked: yn(card.blocked),
    bc_units: units,
    bc_purch_uom: t(card.purchUom),
    bc_sales_uom: t(card.salesUom),
    bc_costing_method: t(bc.costingMethod),
    bc_unit_cost: n(card.unitCost ?? bc.unitCost),
    bc_standard_cost: n(card.standardCost),
    bc_last_direct_cost: n(card.lastDirectCost),
    bc_unit_price: n(card.unitPrice),
    bc_inventory: n(card.inventory),
    bc_inventory_posting_group: t(card.inventoryPostingGroup),
    bc_gen_prod_posting_group: t(card.genProdPostingGroup),
    bc_vat_prod_posting_group: t(card.vatProdPostingGroup),
    bc_item_tracking_code: t(card.itemTrackingCode),
    bc_lot_nos: t(card.lotNos),
    bc_serial_nos: t(card.serialNos),
    bc_expiration_calculation: t(card.expirationCalculation),
    bc_replenishment: t(card.replenishment),
    bc_vendor_no: t(card.vendorNo),
    bc_vendor_item_no: t(card.vendorItemNo),
    bc_lead_time: t(card.leadTime),
    bc_safety_stock: n(card.safetyStock),
    bc_reorder_point: n(card.reorderPoint),
    bc_qc_item: yn(bc.qcItem),
    bc_register: yn(bc.register),
    // BC fills Gender on every item; it only means something on a Register (animal) item.
    bc_gender: bc.register ? t(bc.gender) : null,
    bc_residual: yn(bc.residualApplicable),
    bc_navfarm_sync: yn(bc.navfarmSync),
    bc_last_modified: t(card.lastDateModified),
    bc_synced_at: bc.syncedAt ? `${bc.syncedAt} UTC` : null,
    bc_sync_error: t(bc.syncError),
  };
};

const sameItemValue = (a: unknown, b: unknown) => {
  const norm = (v: unknown) => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
    if (typeof v === 'string') return v.trim().toUpperCase();
    return v;
  };
  return norm(a) === norm(b);
};

const assertItemsCreatedInNavfarm = () => {
  if (readBusinessCentralConfig().item.masterSource === 'BC') {
    throw new BadRequestException(
      'Items are created in Business Central. Create the item there and tick "NavFarm Sync"; the item sync adds it here.',
    );
  }
};

/** The item types a withdrawal period applies to. Every other type stores none. */
const carriesWithdrawal = (itemType?: string | null) =>
  itemType === 'MEDICINE' || itemType === 'VACCINE';

@Injectable()
export class ItemService {
  constructor(
    private readonly cls: ClsService,
    private readonly auditService: AuditLogService,
    private readonly numberSeriesService: NumberSeriesService,
    private readonly nobLobResolution: NobLobResolutionService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const tenantDb = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!tenantDb) {
      throw new Error('Tenant database connection context not established.');
    }
    return tenantDb;
  }

  /**
   * Each company owns exactly one ITEM counter, shared by every Item Type.
   * Older tenants only have the tenant-wide template row, so create the
   * company counter lazily and continue after the highest existing matching
   * code instead of restarting at one.
   */
  private async ensureCompanyItemSeries(
    tenantId: string,
    companyId: string | null,
  ) {
    if (!companyId) return;
    const [existing] = await this.db
      .select()
      .from(schema.noSeries)
      .where(
        and(
          eq(schema.noSeries.tenant_id, tenantId),
          eq(schema.noSeries.company_id, companyId),
          eq(schema.noSeries.code, 'ITEM'),
          isNull(schema.noSeries.deleted_at),
        ),
      )
      .limit(1);
    if (existing) return;

    const [template] = await this.db
      .select()
      .from(schema.noSeries)
      .where(
        and(
          eq(schema.noSeries.tenant_id, tenantId),
          isNull(schema.noSeries.company_id),
          eq(schema.noSeries.code, 'ITEM'),
          isNull(schema.noSeries.deleted_at),
        ),
      )
      .limit(1);
    if (!template)
      throw new NotFoundException(
        "Number series 'ITEM' is not configured for this tenant.",
      );

    const codes = await this.db
      .select({ code: schema.itemMaster.item_code })
      .from(schema.itemMaster)
      .where(
        and(
          eq(schema.itemMaster.tenant_id, tenantId),
          eq(schema.itemMaster.company_id, companyId),
        ),
      );
    const prefix = template.prefix || 'ITM';
    const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(
      `^${escapedPrefix}${template.separator || '-'}(\\d+)$`,
      'i',
    );
    const currentSeq = codes.reduce((max, row) => {
      const match = row.code.match(pattern);
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);

    await this.db
      .insert(schema.noSeries)
      .values({
        id: randomUUID(),
        tenant_id: tenantId,
        company_id: companyId,
        code: 'ITEM',
        description: template.description,
        document_type: template.document_type,
        prefix: template.prefix,
        separator: template.separator,
        seq_length: template.seq_length,
        current_seq: currentSeq,
        reset_frequency: template.reset_frequency,
        manual_nos: true,
      })
      .onDuplicateKeyUpdate({ set: { description: template.description } });
  }

  /**
   * item_master.item_type stores a type_code string with no foreign key, so the
   * scope guard (master-data-scope.ts walks declared FKs) cannot check it and
   * any string would otherwise be accepted. Resolved the same way
   * LocationService.resolveLocationType resolves location_type: an active,
   * undeleted type owned by this exact scope. Tenant rows are draft templates,
   * not shared live records for companies.
   * Matched exactly, never upper-cased — the stored value is what
   * assertWithdrawalDays() compares against 'MEDICINE'/'VACCINE'.
   */
  private async assertItemTypeExists(
    itemType: string,
    tenantId: string,
    companyId: string | null,
  ) {
    const [type] = await this.db
      .select({ id: schema.itemTypeMaster.item_type_id })
      .from(schema.itemTypeMaster)
      .where(
        and(
          eq(schema.itemTypeMaster.tenant_id, tenantId),
          eq(schema.itemTypeMaster.type_code, itemType),
          eq(schema.itemTypeMaster.is_active, true),
          isNull(schema.itemTypeMaster.deleted_at),
          companyId
            ? eq(schema.itemTypeMaster.company_id, companyId)
            : isNull(schema.itemTypeMaster.company_id),
        ),
      )
      .limit(1);

    if (!type) {
      throw new NotFoundException(`Item Type '${itemType}' not found.`);
    }
  }

  /** Feed Form (Bulk/Bagged) belongs to feed items only; a value on any other type is a 400. */
  private assertFeedForm(itemType: string, feedForm?: string | null) {
    if (feedForm != null && !isFeedTypeCode(itemType)) {
      throw new BadRequestException(
        'Feed Form applies to feed items only; choose a feed Item Type first.',
      );
    }
  }

  /** withdrawal_days is mandatory for MEDICINE/VACCINE item types per spec. */
  private assertWithdrawalDays(
    itemType: string,
    withdrawalDays?: number | null,
  ) {
    if (carriesWithdrawal(itemType) && withdrawalDays == null) {
      throw new BadRequestException(
        'Withdrawal Days is mandatory for Medicine and Vaccine items.',
      );
    }
  }

  /** GL accounts must exist in synced Chart of Accounts (gl_account_master) */
  private async assertGlAccountExists(
    accountRef: string | null | undefined,
    tenantId: string,
    companyId: string | null,
    errorMsg: string,
  ) {
    if (!accountRef) return;
    const conditions: any[] = [
      eq(schema.glAccountMaster.tenant_id, tenantId),
      isNull(schema.glAccountMaster.deleted_at),
      or(
        eq(schema.glAccountMaster.gl_account_id, accountRef),
        eq(schema.glAccountMaster.account_code, accountRef),
      ),
    ];
    if (companyId) {
      conditions.push(eq(schema.glAccountMaster.company_id, companyId)); // A company reads only its own rows (Rishi, 20 Oct): no tenant template, no other company's.
    }
    const [acc] = await this.db
      .select({ id: schema.glAccountMaster.gl_account_id })
      .from(schema.glAccountMaster)
      .where(and(...conditions))
      .limit(1);
    if (!acc) {
      throw new BadRequestException(errorMsg);
    }
  }

  /**
   * The series has to be one that issues the kind of number the item is
   * tracked by. The form filters the picker by ?documentType=LOT / SERIAL; this
   * is the same rule for a caller that does not use the form, so a lot-tracked
   * item cannot point at the BREED series.
   */
  private async assertTrackingSeriesKind(
    isLotTracked?: boolean | null,
    isSerialTracked?: boolean | null,
    trackingSeriesId?: string | null,
  ) {
    if (!trackingSeriesId || (!isLotTracked && !isSerialTracked)) return;
    const expected = isLotTracked ? 'LOT' : 'SERIAL';
    const [series] = await this.db
      .select({ document_type: schema.noSeries.document_type })
      .from(schema.noSeries)
      .where(
        and(
          eq(schema.noSeries.id, trackingSeriesId),
          isNull(schema.noSeries.deleted_at),
        ),
      )
      .limit(1);
    if (!series) {
      throw new NotFoundException(
        `Number Series '${trackingSeriesId}' not found.`,
      );
    }
    if (series.document_type !== expected) {
      throw new BadRequestException(
        `A ${expected === 'LOT' ? 'lot' : 'serial'}-tracked item needs a ${expected} number series.`,
      );
    }
  }

  /** standard_cost is mandatory when valuation_method is STANDARD, per spec. */
  private assertStandardCost(
    valuationMethod?: string | null,
    standardCost?: number | null,
  ) {
    if (valuationMethod === 'STANDARD' && standardCost == null) {
      throw new BadRequestException(
        'Enter a Standard Cost — it is required when the Valuation Method is Standard.',
      );
    }
  }

  /**
   * The Item Master Template has the item's factor "Auto-filled from
   * uom_conversion_master", so the conversion belongs in that table rather than
   * only on the item's own column. If the pair is already recorded the form
   * shows it read-only and nothing is written here; if it was captured on the
   * item form for the first time, it is recorded now, so the next item inherits
   * it and the two can never disagree.
   *
   * Called from update as well as create. It used to run on create only, which
   * meant an item edited to add a secondary unit and a factor wrote the number
   * to its own row and nowhere else — the next item over the same pair was
   * asked for it again, with nothing to stop a different answer.
   */
  private async recordUomConversion(
    tx: any,
    args: {
      tenantId: string;
      companyId: string | null;
      fromUom?: string | null;
      toUom?: string | null;
      factor?: number | string | null;
      userId?: string | null;
    },
  ) {
    const { tenantId, companyId, fromUom, toUom, factor } = args;
    if (!fromUom || !toUom || factor == null || factor === '') return;
    const pair = [
      eq(schema.uomConversionMaster.tenant_id, tenantId),
      eq(schema.uomConversionMaster.from_uom, fromUom.toUpperCase()),
      eq(schema.uomConversionMaster.to_uom, toUom.toUpperCase()),
      companyId
        ? eq(schema.uomConversionMaster.company_id, companyId)
        : isNull(schema.uomConversionMaster.company_id),
    ];
    const [existing] = await tx
      .select({ id: schema.uomConversionMaster.conversion_id })
      .from(schema.uomConversionMaster)
      .where(and(...pair))
      .limit(1);
    if (existing) return;
    await tx.insert(schema.uomConversionMaster).values({
      conversion_id: randomUUID(),
      tenant_id: tenantId,
      company_id: companyId,
      item_id: null, // applies to every item using this unit pair
      from_uom: fromUom.toUpperCase(),
      to_uom: toUom.toUpperCase(),
      conversion_factor: factor.toString(),
      // effective_from is NOT NULL and the form does not ask for it here; the
      // factor is true from the moment it is recorded, and left open-ended
      // until someone supersedes it in UOM Conversion.
      effective_from: toMysqlTimestamp().slice(0, 10),
      is_active: true,
      created_by: args.userId || null,
    });
  }

  /** tracking_series_id is mandatory when the item is lot- or serial-tracked, per spec. */
  private assertTrackingSeries(
    isLotTracked?: boolean | null,
    isSerialTracked?: boolean | null,
    trackingSeriesId?: string | null,
  ) {
    if ((isLotTracked || isSerialTracked) && !trackingSeriesId) {
      throw new BadRequestException(
        'Item Tracking No. Series is required when Item Tracking is LOT or SERIAL.',
      );
    }
  }

  async create(dto: CreateItemDto, tenantId: string, userPayload?: any) {
    assertItemsCreatedInNavfarm();
    // The number is drawn from the series inside this transaction, so a save that fails after it (a duplicate,
    // a bad reference) rolls the counter back instead of burning the number.
    return withTenantTransaction(this.cls, () => this.createRecord(dto, tenantId, userPayload));
  }

  private async createRecord(dto: CreateItemDto, tenantId: string, userPayload?: any) {
    const companyId = dto.company_id || null;

    // 1. Verify company exists (if provided)
    if (companyId) {
      const [company] = await this.db
        .select()
        .from(schema.companyMaster)
        .where(
          and(
            eq(schema.companyMaster.company_id, companyId),
            isNull(schema.companyMaster.deleted_at),
          ),
        )
        .limit(1);

      if (!company) {
        throw new NotFoundException(
          `Company with ID '${companyId}' not found.`,
        );
      }
    }

    // 2. Verify category exists (if provided)
    if (dto.category_id) {
      const [category] = await this.db
        .select()
        .from(schema.itemCategoryMaster)
        .where(
          and(
            eq(schema.itemCategoryMaster.category_id, dto.category_id),
            isNull(schema.itemCategoryMaster.deleted_at),
          ),
        )
        .limit(1);

      if (!category) {
        throw new NotFoundException(
          `Item Category with ID '${dto.category_id}' not found.`,
        );
      }
    }

    // 3. Verify the item type exists in this scope
    await this.assertItemTypeExists(dto.item_type, tenantId, companyId);

    this.assertWithdrawalDays(dto.item_type, dto.withdrawal_days);
    this.assertFeedForm(dto.item_type, dto.feed_form);
    this.assertStandardCost(dto.valuation_method, dto.standard_cost);
    this.assertTrackingSeries(
      dto.is_lot_tracked,
      dto.is_serial_tracked,
      dto.tracking_series_id,
    );
    await this.assertTrackingSeriesKind(
      dto.is_lot_tracked,
      dto.is_serial_tracked,
      dto.tracking_series_id,
    );

    // NOB/LOB are no longer asked on the form — derive them from the company's
    // operational areas (an explicit dto value, if a caller still sends one,
    // wins). item_master.nob_id/lob_id are nullable, so an ambiguous company
    // (operational areas split across LOBs) simply stores null rather than
    // blocking the create — a farm must never be blocked from adding an item
    // because the taxonomy is ambiguous.
    const resolvedNobLob = await this.nobLobResolution.resolve(
      tenantId,
      companyId,
      {
        nob_id: dto.nob_id,
        lob_id: dto.lob_id,
      },
    );

    // 4. One company-wide ITEM sequence is shared by all Item Types.
    await this.ensureCompanyItemSeries(tenantId, companyId);
    const seriesCode =
      (await this.numberSeriesService.resolveSeriesFor(
        'ITEM',
        undefined,
        tenantId,
        companyId,
      )) || 'ITEM';
    const itemCode = dto.item_code?.trim()
      ? await this.numberSeriesService.manualCode(
          'ITEM',
          dto.item_code,
          tenantId,
          companyId,
          undefined,
        )
      : await this.numberSeriesService.generateNext(
          seriesCode,
          tenantId,
          companyId,
          undefined,
          dto as unknown as Record<string, unknown>,
        );

    const postingGroupId = await this.applyPostingGroup(dto as Record<string, any>, null, tenantId, companyId);
    const bioTerms: BioCostingTerms = { ...this.bioTermsOf(dto), is_biological_asset: dto.is_biological_asset || false };
    this.assertBioCosting(bioTerms);
    await this.assertBioGlAccounts(bioTerms, tenantId, companyId);
    if (dto.is_qc_required && dto.is_biological_asset) {
      throw new BadRequestException('A biological asset cannot be QC required: animals are registered, not received into stock.');
    }
    // The checks of a QC-required item travel with it; they are dropped for an item that is not QC required.
    const qcSpecs = await linesFromQcParameters(this.db, dto.is_qc_required ? (dto.qc_specs ?? []) : [], { tenantId, companyId });
    const qcProblems = specProblems(qcSpecs);
    if (qcProblems.length) throw new BadRequestException(qcProblems.join(' '));

    const itemId = randomUUID();
    const newItem = {
      item_id: itemId,
      posting_group_id: postingGroupId ?? null,
      tenant_id: tenantId,
      company_id: companyId,
      category_id: dto.category_id || null,
      item_code: itemCode,
      item_name: dto.item_name,
      item_type: dto.item_type,
      nob_id: resolvedNobLob.nob_id,
      lob_id: resolvedNobLob.lob_id,
      sub_category: dto.sub_category || null,
      uom_primary: dto.uom_primary,
      uom_secondary: dto.uom_secondary || null,
      uom_conversion_factor: dto.uom_conversion_factor?.toString() || null,
      valuation_method: dto.valuation_method || null,
      posting_group: dto.posting_group || dto.item_type,
      standard_cost: dto.standard_cost?.toString() || null,
      is_lot_tracked: dto.is_lot_tracked || false,
      is_serial_tracked: dto.is_serial_tracked || false,
      tracking_series_id: dto.tracking_series_id || null,
      is_biological_asset: dto.is_biological_asset || false,
      is_biological_costing_method: dto.is_biological_costing_method || null,
      ...this.bioColumnsToWrite(bioTerms),
      is_inventoriable: dto.is_inventoriable ?? true,
      is_qc_required: dto.is_qc_required ?? false,
      min_stock_level: dto.min_stock_level?.toString() || null,
      max_stock_level: dto.max_stock_level?.toString() || null,
      reorder_level: dto.reorder_level?.toString() || null,
      diet_no: dto.diet_no ?? null,
      feed_form: dto.feed_form ?? null,
      lead_time_days: dto.lead_time_days ?? null,
      shelf_life_days: dto.shelf_life_days ?? null,
      storage_temp_min: dto.storage_temp_min?.toString() || null,
      storage_temp_max: dto.storage_temp_max?.toString() || null,
      // Medicines and vaccines only (2026-09-15); anything sent for another type is dropped.
      withdrawal_days: carriesWithdrawal(dto.item_type)
        ? (dto.withdrawal_days ?? null)
        : null,
      is_qr_enabled: dto.is_qr_enabled || false,
      qr_trigger_event: dto.qr_trigger_event || null,
      item_image_url: dto.item_image_url || null,
      is_active: true,
      status: 'ACTIVE',
      extension_config: dto.extension_config
        ? JSON.stringify(dto.extension_config)
        : null,
      created_by: userPayload?.userId || null,
      updated_by: userPayload?.userId || null,
    };

    // Transactional save for item + attribute values mapping
    await this.db.transaction(async (tx) => {
      await tx.insert(schema.itemMaster).values(newItem);
      if (qcSpecs.length) {
        await tx.insert(schema.itemQcSpecLine).values(
          specRowsToStore(qcSpecs, { tenantId, companyId, itemId, userId: userPayload?.userId, newId: randomUUID }),
        );
      }

      await this.recordUomConversion(tx, {
        tenantId,
        companyId,
        fromUom: dto.uom_primary,
        toUom: dto.uom_secondary,
        factor: dto.uom_conversion_factor,
        userId: userPayload?.userId,
      });

      if (dto.attributes && dto.attributes.length > 0) {
        for (const attr of dto.attributes) {
          // Verify attribute definition exists
          const [attrDef] = await tx
            .select()
            .from(schema.itemAttributeMaster)
            .where(
              and(
                eq(schema.itemAttributeMaster.attribute_id, attr.attribute_id),
                isNull(schema.itemAttributeMaster.deleted_at),
              ),
            )
            .limit(1);

          if (!attrDef) {
            throw new NotFoundException(
              `Attribute definition with ID '${attr.attribute_id}' not found.`,
            );
          }

          await tx.insert(schema.itemAttributeValues).values({
            value_id: randomUUID(),
            item_id: itemId,
            attribute_id: attr.attribute_id,
            attribute_value: attr.attribute_value,
          });
        }
      }
    });

    await this.auditService.log({
      tenantId,
      companyId: companyId || undefined,
      userId: userPayload?.userId,
      action: 'CREATE',
      entityName: 'item_master',
      entityId: itemId,
      newValues: newItem,
    });

    return this.findOne(itemId);
  }

  /**
   * Generates next item number atomically from linked No. Series and creates draft item.
   */
  async createFromTemplate(
    dto: CreateItemFromTemplateDto,
    tenantId: string,
    companyId: string | null,
    userPayload?: any,
  ) {
    assertItemsCreatedInNavfarm();
    const effectiveCompanyId = dto.company_id || companyId || null;

    // 1. Verify template exists and is active
    const [template] = await this.db
      .select()
      .from(schema.itemTemplate)
      .where(eq(schema.itemTemplate.id, dto.template_id))
      .limit(1);

    if (!template) {
      throw new NotFoundException(
        `Item Template with ID '${dto.template_id}' not found.`,
      );
    }

    if (!template.is_active) {
      throw new BadRequestException('Item Template is inactive.');
    }

    if (!template.no_series_id) {
      throw new BadRequestException(
        'No. Series is mandatory on Item Template.',
      );
    }

    // 2. Preview next item number without advancing last_no_used (increments only upon item save)
    let currentNumberInfo =
      await this.numberSeriesService.previewNextNumberById(
        template.no_series_id,
      );

    let next_number = currentNumberInfo.next_number;
    let series = currentNumberInfo.series;

    // 3. Ensure next_number is free of stale drafts or advances past existing active items
    let attempts = 0;
    while (attempts < 50) {
      attempts++;
      const [existingCode] = await this.db
        .select()
        .from(schema.itemMaster)
        .where(
          and(
            eq(schema.itemMaster.tenant_id, tenantId),
            eq(schema.itemMaster.item_code, next_number),
            effectiveCompanyId
              ? eq(schema.itemMaster.company_id, effectiveCompanyId)
              : isNull(schema.itemMaster.company_id),
          ),
        )
        .limit(1);

      if (!existingCode) {
        break;
      }

      // If it's an uncompleted draft or soft-deleted draft, delete the stale draft to reuse this number
      if (
        !existingCode.item_name ||
        !existingCode.item_name.trim() ||
        existingCode.status === 'DRAFT' ||
        existingCode.deleted_at
      ) {
        await this.db
          .delete(schema.itemMaster)
          .where(eq(schema.itemMaster.item_id, existingCode.item_id));
        break;
      }

      // If an active item already exists with this code (e.g. series out of sync), advance the series
      await this.numberSeriesService.recordNumberUsedById(
        template.no_series_id,
        next_number,
      );
      currentNumberInfo = await this.numberSeriesService.previewNextNumberById(
        template.no_series_id,
      );
      next_number = currentNumberInfo.next_number;
      series = currentNumberInfo.series;
    }

    const itemId = randomUUID();
    const draftItem = {
      item_id: itemId,
      tenant_id: tenantId,
      company_id: effectiveCompanyId,
      item_template_id: template.id,
      item_code: next_number,
      item_name: '',
      uom_primary: '',
      item_type: template.item_type || 'SUPPLY',
      category_id: template.category || null,
      sub_category: template.sub_category || null,
      valuation_method: template.valuation_method || null,
      posting_group: template.item_type || 'SUPPLY',
      is_lot_tracked: template.item_tracking === 'LOT',
      is_serial_tracked: template.item_tracking === 'SERIAL',
      tracking_series_id: template.item_tracking_no_series_id || null,
      is_inventoriable: template.inventory_type !== 'NON_INVENTORY',
      is_qr_enabled: template.qr_code_enabled ?? false,
      inventory_gl_account: template.inventory_gl_account || null,
      cogs_gl_account: template.cogs_gl_account || null,
      is_active: false,
      status: 'DRAFT',
      created_by: userPayload?.userId || null,
      updated_by: userPayload?.userId || null,
    };

    await this.db.insert(schema.itemMaster).values(draftItem);

    await this.auditService.log({
      tenantId,
      companyId: effectiveCompanyId || undefined,
      userId: userPayload?.userId,
      action: 'CREATE',
      entityName: 'item_master',
      entityId: itemId,
      newValues: draftItem,
    });

    return {
      item_id: itemId,
      item_no: next_number,
      item_code: next_number,
      item_template_id: template.id,
      template_code: template.template_code,
      template_description: template.template_description,
      item_type: template.item_type,
      category: template.category,
      sub_category: template.sub_category,
      valuation_method: template.valuation_method,
      item_tracking: template.item_tracking,
      item_tracking_no_series_id: template.item_tracking_no_series_id,
      inventory_type: template.inventory_type,
      qr_code_enabled: template.qr_code_enabled,
      inventory_gl_account: template.inventory_gl_account,
      cogs_gl_account: template.cogs_gl_account,
      manual_nos: series.manual_nos ?? false,
      status: 'DRAFT',
    };
  }

  /**
   * `includeBlocked` is what the read endpoint passes. findAll deliberately
   * keeps soft-deleted rows in the list so a blocked item can be found and
   * restored (see its comment), but this filtered them out — so the row was
   * listed and then 404'd the moment it was opened. Blocking an item is not
   * supposed to make it unreadable.
   *
   * Left off everywhere else: update() and remove() call this to load the row
   * they are about to change, and neither should act on a blocked one.
   */
  async findOne(id: string, includeBlocked = false) {
    const [item] = await this.db
      .select()
      .from(schema.itemMaster)
      .where(
        includeBlocked
          ? eq(schema.itemMaster.item_id, id)
          : and(
              eq(schema.itemMaster.item_id, id),
              isNull(schema.itemMaster.deleted_at),
            ),
      )
      .limit(1);

    if (!item) {
      throw new NotFoundException(`Item with ID '${id}' not found.`);
    }

    // Fetch mapped attributes
    const attributes = await this.db
      .select({
        attribute_id: schema.itemAttributeValues.attribute_id,
        attribute_code: schema.itemAttributeMaster.attribute_code,
        attribute_name: schema.itemAttributeMaster.attribute_name,
        attribute_value: schema.itemAttributeValues.attribute_value,
      })
      .from(schema.itemAttributeValues)
      .leftJoin(
        schema.itemAttributeMaster,
        eq(
          schema.itemAttributeValues.attribute_id,
          schema.itemAttributeMaster.attribute_id,
        ),
      )
      .where(eq(schema.itemAttributeValues.item_id, id));

    return {
      ...item,
      attributes,
      source: isBcItem(item) ? 'BC' : 'NAVFARM',
      bc_managed: isBcItem(item),
      ...bcItemDisplay(item),
    };
  }

  async findAll(query: QueryItemDto, tenantId: string) {
    // No isNull(deleted_at) filter here — remove() sets both is_active=false and deleted_at, and
    // the list view is meant to show both states (Active/Inactive badge) so a blocked item can be
    // found again and restored, rather than vanishing from the list entirely.
    const conditions: any[] = [eq(schema.itemMaster.tenant_id, tenantId)];

    conditions.push(
      ...masterScopeConditions(this.cls, schema.itemMaster, query.companyId),
    );
    if (query.categoryId) {
      conditions.push(eq(schema.itemMaster.category_id, query.categoryId));
    }
    if (query.itemType) {
      // Item kinds (29 Sep): a tenant names its own item types, so ?itemType=LIVING_ASSET
      // has to reach Porta Farm's "LA-001"/"Living Asset" as well as the literal code.
      // Anything that is not one of our kinds keeps its exact match.
      conditions.push(
        itemKindCondition(query.itemType, tenantId, this.cls, query.companyId),
      );
    }
    if (query.nobId) {
      conditions.push(eq(schema.itemMaster.nob_id, query.nobId));
    }
    if (query.lobId) {
      conditions.push(eq(schema.itemMaster.lob_id, query.lobId));
    }
    if (query.isActive !== undefined) {
      const activeVal =
        String(query.isActive) === 'true' || query.isActive === true;
      conditions.push(eq(schema.itemMaster.is_active, activeVal));
    }
    if (query.isBlocked !== undefined) {
      const blockedVal =
        String(query.isBlocked) === 'true' || query.isBlocked === true;
      conditions.push(eq(schema.itemMaster.is_blocked, blockedVal));
    }
    if (query.search) {
      conditions.push(
        or(
          like(schema.itemMaster.item_code, `%${query.search}%`),
          like(schema.itemMaster.item_name, `%${query.search}%`),
        ),
      );
    }

    const filter = { ...(query.filter || {}) };
    const templateFilter = filter['template_code'] || query.templateCode;
    delete filter['template_code'];

    if (query.itemTemplateId) {
      conditions.push(
        eq(schema.itemMaster.item_template_id, query.itemTemplateId),
      );
    }

    if (templateFilter) {
      if (typeof templateFilter === 'string' && templateFilter.includes('*')) {
        conditions.push(
          like(
            schema.itemTemplate.template_code,
            `%${templateFilter.replace(/\*/g, '')}%`,
          ),
        );
      } else if (typeof templateFilter === 'string') {
        conditions.push(
          like(schema.itemTemplate.template_code, `%${templateFilter}%`),
        );
      }
    }

    conditions.push(...listFilterConditions(schema.itemMaster, filter));

    const limit = query.limit || 50;
    const offset = query.offset || 0;

    const data = await this.db
      .select({
        ...getTableColumns(schema.itemMaster),
        category_code: schema.itemCategoryMaster.category_code,
        category_name: schema.itemCategoryMaster.category_name,
        template_code: schema.itemTemplate.template_code,
        // Lets the form lock Valuation Method once any ledger entry exists.
        has_inventory:
          sql<number>`exists (select 1 from ${schema.inventoryLedger} where ${schema.inventoryLedger.item_id} = ${schema.itemMaster.item_id})`.mapWith(
            Boolean,
          ),
        // Tracking (lot / serial) can change only while nothing carries lot or serial numbers for the item:
        // no stock on hand, and no open document naming it. See trackingBlockers.
        on_hand_qty:
          sql<number>`(select coalesce(sum(${schema.inventoryLedger.remaining_quantity}), 0) from ${schema.inventoryLedger} where ${schema.inventoryLedger.item_id} = ${schema.itemMaster.item_id} and ${schema.inventoryLedger.quantity} > 0 and ${schema.inventoryLedger.entry_type} in ('POSITIVE', 'TRANSFER'))`.mapWith(
            Number,
          ),
        open_documents: sql<number>`(
          (select count(*) from ${schema.goodsReceiptLine} gl join ${schema.goodsReceipt} g on g.receipt_id = gl.receipt_id where gl.item_id = ${schema.itemMaster.item_id} and g.status = 'DRAFT' and g.deleted_at is null)
          + (select count(*) from ${schema.stockTransferLine} tl join ${schema.stockTransfer} t on t.transfer_id = tl.transfer_id where tl.item_id = ${schema.itemMaster.item_id} and t.status in ('DRAFT', 'IN_TRANSIT'))
          + (select count(*) from ${schema.stockAdjustmentLine} al join ${schema.stockAdjustment} a on a.adjustment_id = al.adjustment_id where al.item_id = ${schema.itemMaster.item_id} and a.status = 'DRAFT')
          + (select count(*) from ${schema.batchInputLine} bl join ${schema.batchHeader} b on b.batch_id = bl.batch_id where bl.item_id = ${schema.itemMaster.item_id} and b.status = 'DRAFT')
        )`.mapWith(Number),
      })
      .from(schema.itemMaster)
      .leftJoin(
        schema.itemCategoryMaster,
        eq(
          schema.itemCategoryMaster.category_id,
          schema.itemMaster.category_id,
        ),
      )
      .leftJoin(
        schema.itemTemplate,
        eq(schema.itemTemplate.id, schema.itemMaster.item_template_id),
      )
      .where(and(...conditions))
      .orderBy(
        listOrderBy(schema.itemMaster, query, schema.itemMaster.item_code),
      )
      .limit(limit)
      .offset(offset);

    const [counted] = await this.db
      .select({ total: count() })
      .from(schema.itemMaster)
      .leftJoin(
        schema.itemTemplate,
        eq(schema.itemTemplate.id, schema.itemMaster.item_template_id),
      )
      .where(and(...conditions));

    // The edit form reads the list row: it shows the accounts the item's posting group gives it, and locks the group once a run has charged its animals.
    const groupTexts = await this.postingGroupAccountTexts(data.map((r) => r.posting_group_id as string));
    const costed = await this.costedItemIds(data.filter((r) => r.is_biological_asset).map((r) => r.item_id as string));
    // The form locks Tracking while stock is on hand or an open document names the item.
    const rows = data.map((row) => ({
      ...row,
      posting_group_accounts: row.posting_group_id ? groupTexts.get(row.posting_group_id as string) ?? '' : '',
      bio_costing_locked: costed.has(row.item_id as string),
      tracking_locked: row.on_hand_qty > 0.0001 || row.open_documents > 0,
      // The form locks Valuation Method for a biological asset (TDD: un-editable) and once the item has inventory entries.
      valuation_locked: !!row.is_biological_asset || !!row.has_inventory,
      // Items brought in by the BC item sync: the list shows where each item comes from, the form locks BC's fields.
      source: isBcItem(row) ? 'BC' : 'NAVFARM',
      bc_managed: isBcItem(row),
      ...bcItemDisplay(row),
    }));
    return { data: rows, total: Number(counted?.total ?? 0), limit, offset };
  }

  /** True once any inventory ledger row (receipt, issue, transfer, adjustment) exists for the item. */
  async hasInventory(itemId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ ledger_id: schema.inventoryLedger.ledger_id })
      .from(schema.inventoryLedger)
      .where(eq(schema.inventoryLedger.item_id, itemId))
      .limit(1);
    return !!row;
  }

  /**
   * What stands in the way of changing an item's tracking (lot, serial, or none): stock on hand, whose
   * layers carry lot or serial numbers that the new setting would strand, and open documents (draft
   * receipts, transfers on the way or in draft, draft adjustments, draft batches) whose lines carry
   * them too. Finished history does not block: past entries keep the lot or serial they were posted with.
   */
  async trackingBlockers(itemId: string): Promise<{
    onHand: number;
    byLot: Array<{ lot: string | null; quantity: number }>;
    openDocuments: string[];
  }> {
    // Stock on hand is what the receipts still hold; which lot each unit sits in is read off the lots
    // themselves (a lot's stock is not any receipt's remaining quantity).
    const [owner] = await this.db
      .select({ tenant_id: schema.itemMaster.tenant_id })
      .from(schema.itemMaster)
      .where(eq(schema.itemMaster.item_id, itemId))
      .limit(1);
    const [held] = await this.db
      .select({
        quantity: sql<string>`COALESCE(SUM(${schema.inventoryLedger.remaining_quantity}), 0)`,
      })
      .from(schema.inventoryLedger)
      .where(
        and(
          eq(schema.inventoryLedger.item_id, itemId),
          sql`${schema.inventoryLedger.quantity} > 0`,
          sql`${schema.inventoryLedger.remaining_quantity} > 0`,
          sql`${schema.inventoryLedger.entry_type} in ('POSITIVE', 'TRANSFER')`,
        ),
      );
    const total = Number(held?.quantity ?? 0);
    const lots = owner
      ? (
          await lotBalances(this.db, { tenantId: owner.tenant_id, itemId })
        ).filter((l) => l.quantity > 0.0001)
      : [];
    const byLot: Array<{ lot: string | null; quantity: number }> = lots.map(
      (l) => ({ lot: l.lot_no, quantity: l.quantity }),
    );
    const withoutLot =
      Math.round((total - lots.reduce((n, l) => n + l.quantity, 0)) * 1e4) /
      1e4;
    if (withoutLot > 0.0001) byLot.push({ lot: null, quantity: withoutLot });

    const open: string[] = [];
    const drafts = await Promise.all([
      this.db
        .select({ no: schema.goodsReceipt.receipt_no })
        .from(schema.goodsReceiptLine)
        .innerJoin(
          schema.goodsReceipt,
          eq(
            schema.goodsReceipt.receipt_id,
            schema.goodsReceiptLine.receipt_id,
          ),
        )
        .where(
          and(
            eq(schema.goodsReceiptLine.item_id, itemId),
            eq(schema.goodsReceipt.status, 'DRAFT'),
            isNull(schema.goodsReceipt.deleted_at),
          ),
        ),
      this.db
        .select({ no: schema.stockTransfer.transfer_no })
        .from(schema.stockTransferLine)
        .innerJoin(
          schema.stockTransfer,
          eq(
            schema.stockTransfer.transfer_id,
            schema.stockTransferLine.transfer_id,
          ),
        )
        .where(
          and(
            eq(schema.stockTransferLine.item_id, itemId),
            sql`${schema.stockTransfer.status} in ('DRAFT', 'IN_TRANSIT')`,
          ),
        ),
      this.db
        .select({ no: schema.stockAdjustment.adjustment_no })
        .from(schema.stockAdjustmentLine)
        .innerJoin(
          schema.stockAdjustment,
          eq(
            schema.stockAdjustment.adjustment_id,
            schema.stockAdjustmentLine.adjustment_id,
          ),
        )
        .where(
          and(
            eq(schema.stockAdjustmentLine.item_id, itemId),
            eq(schema.stockAdjustment.status, 'DRAFT'),
          ),
        ),
      this.db
        .select({ no: schema.batchHeader.batch_no })
        .from(schema.batchInputLine)
        .innerJoin(
          schema.batchHeader,
          eq(schema.batchHeader.batch_id, schema.batchInputLine.batch_id),
        )
        .where(
          and(
            eq(schema.batchInputLine.item_id, itemId),
            eq(schema.batchHeader.status, 'DRAFT'),
          ),
        ),
    ]);
    for (const rows of drafts)
      for (const r of rows) if (!open.includes(r.no)) open.push(r.no);
    return { onHand: total, byLot, openDocuments: open };
  }

  /**
   * Valuation method decides how existing stock layers were costed, so it cannot change once the item
   * has any inventory entry. Tracking decides which lot or serial each unit carries, so it can change
   * only while nothing carries them: no stock on hand and no open document (trackingBlockers). A
   * receipt line of the old type would otherwise fail on its own post, and stock received under lots
   * could never be issued once serials are demanded.
   */
  private async assertCostingAndTrackingUnlocked(
    item: typeof schema.itemMaster.$inferSelect,
    dto: UpdateItemDto,
  ): Promise<void> {
    const trackingChanged =
      (dto.is_lot_tracked !== undefined &&
        !!dto.is_lot_tracked !== !!item.is_lot_tracked) ||
      (dto.is_serial_tracked !== undefined &&
        !!dto.is_serial_tracked !== !!item.is_serial_tracked) ||
      // Supplying a series the item never had is not a tracking change; replacing an existing one is.
      (dto.tracking_series_id !== undefined &&
        !!item.tracking_series_id &&
        (dto.tracking_series_id || null) !== item.tracking_series_id);
    const valuationChanged =
      dto.valuation_method !== undefined &&
      (dto.valuation_method || null) !== (item.valuation_method || null);
    if (!trackingChanged && !valuationChanged) return;

    // TDD Item Card: "For Bio Asset = Normal Costing Method should be un-editable". The value it has when the item is (or becomes) a biological asset stays.
    if (valuationChanged && item.is_biological_asset) {
      throw new BadRequestException(
        `Valuation Method cannot be changed because ${item.item_code} is a biological asset: its normal costing method is fixed. Its costing is the Bio Asset Costing tab's.`,
      );
    }
    if (valuationChanged && (await this.hasInventory(item.item_id))) {
      throw new BadRequestException(
        'Valuation Method cannot be changed because this item already has inventory entries. Create a new item if you need a different one.',
      );
    }
    if (!trackingChanged) return;

    const { onHand, byLot, openDocuments } = await this.trackingBlockers(
      item.item_id,
    );
    const reasons: string[] = [];
    if (onHand > 0.0001) {
      const lots = byLot
        .map((l) => `${l.lot ?? 'no lot'}: ${l.quantity}`)
        .join(', ');
      reasons.push(
        `${onHand} ${item.uom_primary} is on hand (${lots}) — consume it or adjust it out first`,
      );
    }
    if (openDocuments.length > 0)
      reasons.push(
        `open documents still name it: ${openDocuments.join(', ')} — post or cancel them first`,
      );
    if (reasons.length) {
      throw new BadRequestException(
        `Tracking cannot be changed for ${item.item_code} while ${reasons.join('; and ')}.`,
      );
    }
  }

  /** The tab's terms present in a DTO or a row (a key that was not sent is left out, so "not sent" differs from "cleared"). */
  private bioTermsOf(src: object): BioCostingTerms {
    const from = src as Record<string, unknown>;
    const terms: Record<string, unknown> = {};
    for (const c of BIO_COSTING_COLUMNS) if (from[c] !== undefined) terms[c] = from[c];
    return terms as BioCostingTerms;
  }

  private assertBioCosting(terms: BioCostingTerms): void {
    const problems = validateItemBioCosting(terms);
    if (problems.length) throw new BadRequestException(problems.join(' '));
  }

  /** The tab's columns as they are stored: dropped for a non-biological item, defaulted for a costed one, decimals as strings. */
  private bioColumnsToWrite(terms: BioCostingTerms): Record<string, unknown> {
    const stored = storedBioCosting(terms);
    const out: Record<string, unknown> = {};
    for (const c of BIO_COSTING_COLUMNS) {
      const v = stored[c];
      out[c] = BIO_DECIMAL_COLUMNS.has(c) && v !== null ? String(v) : v;
    }
    return out;
  }

  /**
   * The Posting Group of an item (plan 2026-11-13-posting-group-setup). Naming a group copies its accounts into the dto's account fields, so
   * the checks and the copy that follow are the ones an account has always had. An item that has a group takes its accounts from it: accounts
   * sent that differ are refused, and so is a costing method or kind the group cannot serve. Returns the value to store, or undefined to leave it.
   */
  private async applyPostingGroup(
    dto: Record<string, any>,
    current: { posting_group_id?: string | null; is_biological_asset?: boolean | null; bio_costing_method?: string | null; item_code?: string } | null,
    tenantId: string,
    companyId: string | null | undefined,
  ): Promise<string | null | undefined> {
    const sent: string | null | undefined = dto.posting_group_id === '' ? null : dto.posting_group_id;
    if (sent === null) return null; // unlinked; the accounts stay as they are
    const facts = {
      is_biological_asset: dto.is_biological_asset !== undefined ? dto.is_biological_asset : current?.is_biological_asset,
      bio_costing_method: dto.bio_costing_method !== undefined ? dto.bio_costing_method : current?.bio_costing_method,
    };
    const groupId = sent ?? current?.posting_group_id;
    if (!groupId) return undefined;
    const [group] = await this.db.select().from(schema.glPostingGroup).where(eq(schema.glPostingGroup.posting_group_id, groupId)).limit(1);
    if (!group) throw new BadRequestException('The selected posting group does not exist.');
    if (sent) {
      if (group.tenant_id !== tenantId || (companyId && group.company_id !== companyId)) throw new BadRequestException("Select a posting group of the item's company.");
      if (group.deleted_at || !group.is_active) throw new BadRequestException(`${group.group_code} is inactive.`);
    }
    const why = groupFitsItem(group as any, facts);
    if (why) throw new BadRequestException(why);
    const contradicting = sent ? [] : accountsContradictingGroup(group as any, dto);
    if (contradicting.length) {
      throw new BadRequestException(`The accounts of this item come from posting group ${group.group_code}; change the group to change them (${contradicting.join(', ')}).`);
    }
    if (sent) Object.assign(dto, itemColumnsFromGroup(group as any));
    return sent ?? undefined;
  }

  /** The accounts of posting groups, one text per group (`label: code - name` per line), for the Item Card and the item list. */
  private async postingGroupAccountTexts(groupIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const ids = [...new Set(groupIds.filter(Boolean))];
    if (!ids.length) return out;
    const groups = await this.db.select().from(schema.glPostingGroup).where(inArray(schema.glPostingGroup.posting_group_id, ids));
    const accountIds = [...new Set(groups.flatMap((g) => fieldsOfKind(g.kind).map((f) => g[f]).filter((v): v is string => !!v)))];
    const accounts = accountIds.length ? await this.db.select().from(schema.glAccountMaster).where(inArray(schema.glAccountMaster.gl_account_id, accountIds)) : [];
    const byId = new Map(accounts.map((a) => [a.gl_account_id, `${a.account_code} - ${a.account_name}`]));
    for (const g of groups) {
      out.set(g.posting_group_id, fieldsOfKind(g.kind).filter((f) => g[f]).map((f) => `${ACCOUNT_LABELS[f]}: ${byId.get(g[f] as string) ?? '?'}`).join('\n'));
    }
    return out;
  }

  async postingGroupAccountsText(item: { posting_group_id?: string | null }): Promise<string> {
    if (!item.posting_group_id) return '';
    return (await this.postingGroupAccountTexts([item.posting_group_id])).get(item.posting_group_id) ?? '';
  }

  /** Of these items, the ones an animal of which a costing run has charged (their costing terms and group are then fixed). */
  private async costedItemIds(itemIds: string[]): Promise<Set<string>> {
    if (!itemIds.length) return new Set();
    const rows = await this.db
      .selectDistinct({ id: schema.animalRegister.item_id })
      .from(schema.bioCostingRunLine)
      .innerJoin(schema.animalRegister, eq(schema.animalRegister.animal_id, schema.bioCostingRunLine.animal_id))
      .where(and(inArray(schema.animalRegister.item_id, itemIds), eq(schema.bioCostingRunLine.status, 'CHARGED')));
    return new Set(rows.map((r) => r.id as string));
  }

  private async assertBioGlAccounts(terms: BioCostingTerms, tenantId: string, companyId: string | null | undefined): Promise<void> {
    const ids = BIO_GL_COLUMNS.map((c) => terms[c]).filter((v): v is string => typeof v === 'string' && v !== '');
    if (!ids.length) return;
    const found = await this.db
      .select({ id: schema.glAccountMaster.gl_account_id })
      .from(schema.glAccountMaster)
      .where(
        and(
          inArray(schema.glAccountMaster.gl_account_id, ids),
          eq(schema.glAccountMaster.tenant_id, tenantId),
          eq(schema.glAccountMaster.is_active, true),
          companyId
            ? or(eq(schema.glAccountMaster.company_id, companyId), isNull(schema.glAccountMaster.company_id))
            : isNull(schema.glAccountMaster.company_id),
        ),
      );
    const ok = new Set(found.map((f) => f.id));
    const missing = ids.find((i) => !ok.has(i));
    if (missing) throw new BadRequestException(`GL account ${missing} is not an active account of this company.`);
  }

  /** How many charges animals of this item have had from a costing run. Once any has, the item's costing terms are locked. */
  async costedAnimalCount(itemId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<string>`COUNT(*)` })
      .from(schema.bioCostingRunLine)
      .innerJoin(schema.animalRegister, eq(schema.animalRegister.animal_id, schema.bioCostingRunLine.animal_id))
      .where(and(eq(schema.animalRegister.item_id, itemId), eq(schema.bioCostingRunLine.status, 'CHARGED')));
    return Number(r?.n ?? 0);
  }

  async update(
    id: string,
    dto: UpdateItemDto,
    tenantId: string,
    userPayload?: any,
  ) {
    const item = await this.findOne(id);
    if (isBcItem(item)) {
      const changed = BC_LOCKED_ITEM_FIELDS.filter(
        (f) => (dto as Record<string, unknown>)[f] !== undefined && !sameItemValue((dto as Record<string, unknown>)[f], (item as Record<string, unknown>)[f]),
      );
      if (changed.length) throw new BadRequestException(`${BC_ITEM_MESSAGE} Fields maintained in BC: ${changed.join(', ')}.`);
    }
    await this.assertCostingAndTrackingUnlocked(item, dto);
    const postingGroupId = await this.applyPostingGroup(dto as Record<string, any>, item as any, tenantId, item.company_id);

    if (dto.category_id) {
      const [category] = await this.db
        .select()
        .from(schema.itemCategoryMaster)
        .where(
          and(
            eq(schema.itemCategoryMaster.category_id, dto.category_id),
            isNull(schema.itemCategoryMaster.deleted_at),
          ),
        )
        .limit(1);

      if (!category) {
        throw new NotFoundException(
          `Item Category with ID '${dto.category_id}' not found.`,
        );
      }
    }

    if (dto.item_type !== undefined && dto.item_type !== item.item_type) {
      await this.assertItemTypeExists(dto.item_type, tenantId, item.company_id);
    }

    const updates: any = {
      updated_by: userPayload?.userId || null,
      updated_at: toMysqlTimestamp(),
    };
    if (postingGroupId !== undefined) updates.posting_group_id = postingGroupId;

    assertCodeUnchanged('Item', item.item_code, dto.item_code);
    if (dto.item_code && dto.item_code.trim() !== item.item_code) {
      const trimmedCode = dto.item_code.trim().toUpperCase();
      const [dup] = await this.db
        .select({ id: schema.itemMaster.item_id })
        .from(schema.itemMaster)
        .where(
          and(
            eq(schema.itemMaster.tenant_id, tenantId),
            eq(schema.itemMaster.item_code, trimmedCode),
            ne(schema.itemMaster.item_id, id),
            isNull(schema.itemMaster.deleted_at),
            item.company_id
              ? eq(schema.itemMaster.company_id, item.company_id)
              : isNull(schema.itemMaster.company_id),
          ),
        )
        .limit(1);
      if (dup) {
        throw new ConflictException(
          `Item code '${trimmedCode}' already exists in this scope.`,
        );
      }
      updates.item_code = trimmedCode;
    }

    const effectiveItemType = dto.item_type ?? item.item_type;
    const effectiveWithdrawalDays =
      dto.withdrawal_days !== undefined
        ? dto.withdrawal_days
        : item.withdrawal_days;
    this.assertWithdrawalDays(effectiveItemType, effectiveWithdrawalDays);
    this.assertFeedForm(effectiveItemType, dto.feed_form);

    const effectiveValuationMethod =
      dto.valuation_method !== undefined
        ? dto.valuation_method
        : item.valuation_method;
    const effectiveStandardCost =
      dto.standard_cost !== undefined
        ? dto.standard_cost
        : item.standard_cost != null
          ? Number(item.standard_cost)
          : null;
    this.assertStandardCost(effectiveValuationMethod, effectiveStandardCost);

    const effectiveIsLotTracked =
      dto.is_lot_tracked !== undefined
        ? dto.is_lot_tracked
        : item.is_lot_tracked;
    const effectiveIsSerialTracked =
      dto.is_serial_tracked !== undefined
        ? dto.is_serial_tracked
        : item.is_serial_tracked;
    const effectiveTrackingSeriesId =
      dto.tracking_series_id !== undefined
        ? dto.tracking_series_id
        : item.tracking_series_id;
    this.assertTrackingSeries(
      effectiveIsLotTracked,
      effectiveIsSerialTracked,
      effectiveTrackingSeriesId,
    );
    if (
      dto.tracking_series_id !== undefined ||
      dto.is_lot_tracked !== undefined ||
      dto.is_serial_tracked !== undefined
    ) {
      await this.assertTrackingSeriesKind(
        effectiveIsLotTracked,
        effectiveIsSerialTracked,
        effectiveTrackingSeriesId,
      );
    }

    // Chart of Accounts validation
    const effectiveInventoryGl =
      dto.inventory_gl_account !== undefined
        ? dto.inventory_gl_account
        : item.inventory_gl_account;
    if (effectiveInventoryGl) {
      await this.assertGlAccountExists(
        effectiveInventoryGl,
        tenantId,
        item.company_id,
        'Inventory GL Account not found in Chart of Accounts.',
      );
    }

    const effectiveCogsGl =
      dto.cogs_gl_account !== undefined
        ? dto.cogs_gl_account
        : item.cogs_gl_account;
    if (effectiveCogsGl) {
      await this.assertGlAccountExists(
        effectiveCogsGl,
        tenantId,
        item.company_id,
        'COGS GL Account not found in Chart of Accounts.',
      );
    }

    // Required fields when saving or activating a draft item
    if (item.status === 'DRAFT' || dto.status === 'ACTIVE') {
      const effectiveName =
        dto.item_name !== undefined ? dto.item_name : item.item_name;
      if (!effectiveName || !effectiveName.trim()) {
        throw new BadRequestException('Item Name is mandatory.');
      }

      const effectiveUom =
        dto.uom_primary !== undefined ? dto.uom_primary : item.uom_primary;
      if (!effectiveUom || !effectiveUom.trim()) {
        throw new BadRequestException('Unit of Measure is mandatory.');
      }

      if (item.status === 'DRAFT' && dto.status === undefined) {
        updates.status = 'ACTIVE';
        updates.is_active = true;
      }
    }

    if (dto.item_name !== undefined) updates.item_name = dto.item_name;
    if (dto.item_type !== undefined) updates.item_type = dto.item_type;
    if (dto.nob_id !== undefined) updates.nob_id = dto.nob_id;
    if (dto.lob_id !== undefined) updates.lob_id = dto.lob_id;
    if (dto.category_id !== undefined) updates.category_id = dto.category_id;
    if (dto.sub_category !== undefined) updates.sub_category = dto.sub_category;
    if (dto.uom_primary !== undefined) updates.uom_primary = dto.uom_primary;
    if (dto.uom_secondary !== undefined)
      updates.uom_secondary = dto.uom_secondary;
    if (dto.uom_conversion_factor !== undefined)
      updates.uom_conversion_factor =
        dto.uom_conversion_factor?.toString() || null;
    if (dto.valuation_method !== undefined)
      updates.valuation_method = dto.valuation_method;
    if (dto.posting_group !== undefined)
      updates.posting_group = dto.posting_group;
    if (dto.standard_cost !== undefined)
      updates.standard_cost = dto.standard_cost?.toString() || null;
    if (dto.is_lot_tracked !== undefined)
      updates.is_lot_tracked = dto.is_lot_tracked;
    if (dto.is_serial_tracked !== undefined)
      updates.is_serial_tracked = dto.is_serial_tracked;
    if (dto.tracking_series_id !== undefined)
      updates.tracking_series_id = dto.tracking_series_id;
    // Switching tracking off takes the series with it. A series left standing on
    // an untracked item reads as configuration still in force, and whoever turns
    // tracking back on inherits a choice nobody made on this visit.
    if (!effectiveIsLotTracked && !effectiveIsSerialTracked)
      updates.tracking_series_id = null;
    if (dto.is_biological_asset !== undefined)
      updates.is_biological_asset = dto.is_biological_asset;
    if (dto.is_biological_costing_method !== undefined)
      updates.is_biological_costing_method = dto.is_biological_costing_method;
    if (dto.is_inventoriable !== undefined)
      updates.is_inventoriable = dto.is_inventoriable;
    if (
      (dto.is_qc_required ?? item.is_qc_required) &&
      (dto.is_biological_asset ?? item.is_biological_asset)
    )
      throw new BadRequestException(
        'A biological asset cannot be QC required: animals are registered, not received into stock.',
      );
    if (dto.is_qc_required !== undefined)
      updates.is_qc_required = dto.is_qc_required;
    if (dto.min_stock_level !== undefined)
      updates.min_stock_level = dto.min_stock_level?.toString() || null;
    if (dto.max_stock_level !== undefined)
      updates.max_stock_level = dto.max_stock_level?.toString() || null;
    if (dto.reorder_level !== undefined)
      updates.reorder_level = dto.reorder_level?.toString() || null;
    if (dto.diet_no !== undefined) updates.diet_no = dto.diet_no;
    if (dto.feed_form !== undefined) updates.feed_form = dto.feed_form;
    // Moving an item off a feed type drops its Feed Form with it.
    else if (item.feed_form && !isFeedTypeCode(effectiveItemType))
      updates.feed_form = null;
    if (dto.lead_time_days !== undefined)
      updates.lead_time_days = dto.lead_time_days;
    if (dto.shelf_life_days !== undefined)
      updates.shelf_life_days = dto.shelf_life_days;
    if (dto.storage_temp_min !== undefined)
      updates.storage_temp_min = dto.storage_temp_min?.toString() || null;
    if (dto.storage_temp_max !== undefined)
      updates.storage_temp_max = dto.storage_temp_max?.toString() || null;
    if (dto.withdrawal_days !== undefined)
      updates.withdrawal_days = dto.withdrawal_days;
    // Only a medicine or vaccine carries one. An item re-typed away from those
    // loses it, rather than keeping a slaughter block nothing shows any more.
    if (!carriesWithdrawal(effectiveItemType)) updates.withdrawal_days = null;
    if (dto.is_qr_enabled !== undefined)
      updates.is_qr_enabled = dto.is_qr_enabled;
    if (dto.qr_trigger_event !== undefined)
      updates.qr_trigger_event = dto.qr_trigger_event;
    if (dto.item_image_url !== undefined)
      updates.item_image_url = dto.item_image_url;
    if (dto.is_active !== undefined) updates.is_active = dto.is_active;
    if (dto.item_template_id !== undefined)
      updates.item_template_id = dto.item_template_id;
    if (dto.inventory_gl_account !== undefined)
      updates.inventory_gl_account = dto.inventory_gl_account;
    if (dto.cogs_gl_account !== undefined)
      updates.cogs_gl_account = dto.cogs_gl_account;
    if (dto.status !== undefined) updates.status = dto.status;
    // Status is the lifecycle: an item saved as ACTIVE is active, whatever flag the form carried over from its draft.
    if (updates.status === 'ACTIVE') updates.is_active = true;
    if (dto.extension_config !== undefined)
      updates.extension_config = JSON.stringify(dto.extension_config);

    // The animals' costing start dates to move when the item's start period is set or changes (an animal with feed or a run booked on the old date keeps hers).
    let restart: { bio_start_age_weeks: number | null; bio_start_age_days: number | null } | null = null;
    // TDD Item Card, Bio Asset Costing tab: what is stored overlaid by what was sent, checked as a whole. Once an animal of the item has been
    // charged by a costing run the terms are locked (as a profile's were), and the item stays a biological asset.
    if (
      dto.is_biological_asset !== undefined ||
      BIO_COSTING_COLUMNS.some((c) => (dto as Record<string, unknown>)[c] !== undefined)
    ) {
      const effective: BioCostingTerms = {
        ...this.bioTermsOf(item),
        ...this.bioTermsOf(dto),
        is_biological_asset: dto.is_biological_asset ?? item.is_biological_asset,
      };
      this.assertBioCosting(effective);
      const next = this.bioColumnsToWrite(effective);
      const locked = changedLockedBioColumns(item as unknown as BioCostingTerms, next as BioCostingTerms);
      const turnsOff = item.is_biological_asset && effective.is_biological_asset === false;
      // Terms not yet set on the item (an item whose animals are still costed by a profile) can be set for the first time; only set terms lock.
      if ((item.bio_costing_method && locked.length) || turnsOff) {
        const costed = await this.costedAnimalCount(id);
        if (costed > 0) {
          throw new BadRequestException(
            turnsOff
              ? `${item.item_code} cannot stop being a biological asset: its animals have been charged by a costing run.`
              : `The costing terms of ${item.item_code} cannot be changed (${locked.join(', ')}): its animals have been charged by a costing run.`,
          );
        }
      }
      await this.assertBioGlAccounts(effective, tenantId, item.company_id);
      Object.assign(updates, next);
      if (
        next.bio_costing_method &&
        (!item.bio_costing_method ||
          item.bio_start_age_weeks !== next.bio_start_age_weeks ||
          (item.bio_start_age_days ?? 0) !== (next.bio_start_age_days ?? 0))
      ) {
        restart = {
          bio_start_age_weeks: next.bio_start_age_weeks as number | null,
          bio_start_age_days: next.bio_start_age_days as number | null,
        };
      }
    }

    const willBeActive =
      updates.status === 'ACTIVE' ||
      (item.status === 'DRAFT' && dto.status === 'ACTIVE');
    if (willBeActive && item.status === 'DRAFT') {
      const templateId = dto.item_template_id || item.item_template_id;
      if (templateId) {
        const [template] = await this.db
          .select({ no_series_id: schema.itemTemplate.no_series_id })
          .from(schema.itemTemplate)
          .where(eq(schema.itemTemplate.id, templateId))
          .limit(1);
        if (template?.no_series_id) {
          await this.numberSeriesService.recordNumberUsedById(
            template.no_series_id,
            updates.item_code || item.item_code,
          );
        }
      }
    }

    await this.db.transaction(async (tx) => {
      await tx
        .update(schema.itemMaster)
        .set(updates)
        .where(eq(schema.itemMaster.item_id, id));

      if (restart) {
        await recomputeStartsForItem(tx as unknown as MySql2Database<typeof schema>, {
          item_id: id,
          tenant_id: item.tenant_id,
          ...restart,
        });
      }

      await this.recordUomConversion(tx, {
        tenantId,
        companyId: item.company_id || null,
        fromUom:
          dto.uom_primary !== undefined ? dto.uom_primary : item.uom_primary,
        toUom:
          dto.uom_secondary !== undefined
            ? dto.uom_secondary
            : item.uom_secondary,
        factor:
          dto.uom_conversion_factor !== undefined
            ? dto.uom_conversion_factor
            : item.uom_conversion_factor,
        userId: userPayload?.userId,
      });

      if (dto.attributes) {
        // Drop existing attributes map
        await tx
          .delete(schema.itemAttributeValues)
          .where(eq(schema.itemAttributeValues.item_id, id));

        // Insert new ones
        for (const attr of dto.attributes) {
          const [attrDef] = await tx
            .select()
            .from(schema.itemAttributeMaster)
            .where(
              and(
                eq(schema.itemAttributeMaster.attribute_id, attr.attribute_id),
                isNull(schema.itemAttributeMaster.deleted_at),
              ),
            )
            .limit(1);

          if (!attrDef) {
            throw new NotFoundException(
              `Attribute definition with ID '${attr.attribute_id}' not found.`,
            );
          }

          await tx.insert(schema.itemAttributeValues).values({
            value_id: randomUUID(),
            item_id: id,
            attribute_id: attr.attribute_id,
            attribute_value: attr.attribute_value,
          });
        }
      }
    });

    await this.auditService.log({
      tenantId,
      companyId: item.company_id || undefined,
      userId: userPayload?.userId,
      action: 'UPDATE',
      entityName: 'item_master',
      entityId: id,
      oldValues: item,
      newValues: updates,
    });

    return this.findOne(id);
  }

  async remove(id: string, tenantId: string, userPayload?: any) {
    const item = await this.findOne(id, true);
    if (isBcItem(item)) {
      throw new BadRequestException(`${BC_ITEM_MESSAGE} To stop using it here, untick "NavFarm Sync" on the BC item; the sync deactivates it.`);
    }

    // If this was an uncompleted draft, hard delete it so it frees up the item code
    if (item.status === 'DRAFT' || !item.item_name || !item.item_name.trim()) {
      await this.db
        .delete(schema.itemMaster)
        .where(eq(schema.itemMaster.item_id, id));
      return { success: true, message: 'Draft discarded.' };
    }

    const deletedTime = toMysqlTimestamp();

    await this.db
      .update(schema.itemMaster)
      .set({
        is_active: false,
        status: 'INACTIVE',
        deleted_at: deletedTime as any,
        updated_by: userPayload?.userId || null,
      })
      .where(eq(schema.itemMaster.item_id, id));

    await this.auditService.log({
      tenantId,
      companyId: item.company_id || undefined,
      userId: userPayload?.userId,
      action: 'DELETE',
      entityName: 'item_master',
      entityId: id,
      oldValues: item,
      newValues: { status: 'INACTIVE', deleted_at: deletedTime },
    });

    return {
      success: true,
      message: `Item '${item.item_name}' has been soft-deleted.`,
    };
  }

  async restore(id: string, tenantId: string, userPayload?: any) {
    const [item] = await this.db
      .select()
      .from(schema.itemMaster)
      .where(eq(schema.itemMaster.item_id, id))
      .limit(1);

    if (!item) {
      throw new NotFoundException(`Item with ID '${id}' not found.`);
    }
    if (isBcItem(item)) {
      throw new BadRequestException(`${BC_ITEM_MESSAGE} Tick "NavFarm Sync" on the BC item to bring it back.`);
    }

    // Already usable: nothing to restore. Checking deleted_at alone missed an item that is inactive
    // without being deleted - the toggle then reported "Activated" and changed nothing.
    if (!item.deleted_at && item.is_active) {
      return item;
    }
    // A draft has no name or UoM yet; it is completed and saved, not switched on.
    if (item.status === 'DRAFT') {
      throw new BadRequestException(
        'This item is still a draft — open it, complete the required fields and save to activate it.',
      );
    }

    await this.db
      .update(schema.itemMaster)
      .set({
        is_active: true,
        status: 'ACTIVE',
        deleted_at: null,
        updated_by: userPayload?.userId || null,
        updated_at: toMysqlTimestamp(),
      })
      .where(eq(schema.itemMaster.item_id, id));

    await this.auditService.log({
      tenantId,
      companyId: item.company_id || undefined,
      userId: userPayload?.userId,
      action: 'RESTORE',
      entityName: 'item_master',
      entityId: id,
      oldValues: item,
      newValues: { status: 'ACTIVE', deleted_at: null },
    });

    return this.findOne(id);
  }
}
