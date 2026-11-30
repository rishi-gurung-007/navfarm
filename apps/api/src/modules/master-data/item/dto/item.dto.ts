import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, IsUUID, IsBoolean, IsInt, Min, Max, MaxLength, IsNumber, IsArray, ValidateNested, IsIn } from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { MasterListQueryDto } from '../../../../common/master-list-query';
import { ItemQcSpecLineDto } from '../../../inventory/qc-inspection/dto/qc-inspection.dto';

export const FEED_FORMS = ['BULK', 'BAGGED'] as const;

// TDD row 21 specifies the withdrawal period as two digits.
const MAX_WITHDRAWAL_DAYS = 99;

export class ItemAttributeValueInput {
  @ApiProperty({ description: 'Attribute UUID definition link' })
  @IsUUID()
  @IsNotEmpty()
  attribute_id: string;

  @ApiProperty({ description: 'Value representing the attribute', example: 'Red' })
  @IsString()
  @IsNotEmpty()
  attribute_value: string;
}

/**
 * The Bio Asset Costing tab of the Item Card (TDD Item Card customization, row 8). Read only when the item is a biological asset; sent for any
 * other item it is dropped. Values are checked by item-bio-costing.rules.ts. A null or empty value clears a term.
 */
export class ItemBioCostingDto {
  @ApiPropertyOptional({ description: 'FA/Bio Asset Costing Method', enum: ['AMORTIZATION', 'FAIR_VALUE'], nullable: true })
  @IsOptional() @IsString()
  bio_costing_method?: string | null;

  @ApiPropertyOptional({ description: 'Gender the item stands for; drives where the residual applies (Female = sow)', enum: ['F', 'M'], nullable: true })
  @IsOptional() @IsString() @MaxLength(1)
  bio_gender?: string | null;

  @ApiPropertyOptional({ description: 'Amortization / Fair Value start period, weeks of age', nullable: true })
  @IsOptional() @IsInt() @Min(0)
  bio_start_age_weeks?: number | null;

  @ApiPropertyOptional({ description: 'Start period, days of age beyond the weeks (0 to 6)', nullable: true })
  @IsOptional() @IsInt() @Min(0) @Max(6)
  bio_start_age_days?: number | null;

  @ApiPropertyOptional({ description: 'Useful life in months', nullable: true })
  @IsOptional() @IsInt() @Min(1)
  bio_useful_life_months?: number | null;

  @ApiPropertyOptional({ description: 'Residual value rule', enum: ['NONE', 'FIXED', 'WEIGHT_X_PRICE'], nullable: true })
  @IsOptional() @IsString()
  bio_residual_rule?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional() @IsNumber() @Min(0)
  bio_residual_fixed_amount?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional() @IsNumber() @Min(0)
  bio_residual_weight_kg?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional() @IsNumber() @Min(0)
  bio_residual_price_per_kg?: number | null;

  @ApiPropertyOptional({ description: 'How often the costing run is made', enum: ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'], nullable: true })
  @IsOptional() @IsString()
  bio_run_frequency?: string | null;

  @ApiPropertyOptional({ description: 'Days counted in a period', enum: ['FREQUENCY_DAYS', 'ACTUAL'], nullable: true })
  @IsOptional() @IsString()
  bio_day_basis?: string | null;

  @ApiPropertyOptional({ description: 'The date costing should start for this item; the scheduler never catches up before it', nullable: true })
  @IsOptional() @IsString()
  bio_effective_from?: string | null;

  @ApiPropertyOptional({ description: 'A scheduled run is posted without waiting for a person' })
  @IsOptional() @IsBoolean()
  bio_auto_post?: boolean;

  @ApiPropertyOptional({ description: 'GL account: acquisition cost of the asset', nullable: true })
  @IsOptional() @IsUUID()
  bio_acquisition_gl_id?: string | null;

  @ApiPropertyOptional({ description: 'GL account: accumulated amortisation', nullable: true })
  @IsOptional() @IsUUID()
  bio_accum_amort_gl_id?: string | null;

  @ApiPropertyOptional({ description: 'GL account: amortisation expense', nullable: true })
  @IsOptional() @IsUUID()
  bio_amort_expense_gl_id?: string | null;

  @ApiPropertyOptional({ description: 'GL account: fair value gain / loss', nullable: true })
  @IsOptional() @IsUUID()
  bio_fv_gain_loss_gl_id?: string | null;

  @ApiPropertyOptional({ description: 'GL account: fair value loss. Left out, a loss goes to the fair value gain / loss account.', nullable: true })
  @IsOptional() @IsUUID()
  bio_fv_loss_gl_id?: string | null;

  @ApiPropertyOptional({ description: 'GL account: fair value adjustment (an asset account apart from acquisition cost). Left out, a fair value adjustment posts to the acquisition cost account.', nullable: true })
  @IsOptional() @IsUUID()
  bio_fv_adjustment_gl_id?: string | null;

  @ApiPropertyOptional({ description: 'GL account: mortality / impairment loss', nullable: true })
  @IsOptional() @IsUUID()
  bio_writeoff_gl_id?: string | null;

  @ApiPropertyOptional({ description: 'Posting group the item takes its accounts from (biological group for an animal item, inventory group for stock); blank to unlink', nullable: true })
  @IsOptional() @Transform(({ value }) => (value === '' ? null : value)) @IsUUID()
  posting_group_id?: string | null;
}

export class CreateItemDto extends ItemBioCostingDto {
  @ApiProperty({ required: false, description: 'Manual code when the number series permits it; otherwise generated.' })
  @IsString()
  @IsOptional()
  item_code?: string;

  @ApiProperty({ description: 'Company UUID scope', required: false })
  @IsUUID()
  @IsOptional()
  company_id?: string;

  @ApiProperty({ description: 'Full descriptive name of the item', example: 'Cobb Broiler Chicks' })
  @IsString()
  @IsNotEmpty()
  item_name: string;

  @ApiProperty({ description: 'Item type classification — code from item_type_master (GET /item-type)', example: 'RAW_MATERIAL' })
  @IsString()
  @IsNotEmpty()
  item_type: string;

  @ApiProperty({ description: 'Nature of Business UUID scope (blank = usable across all NOBs)', required: false, example: 'nob-uuid-here' })
  @IsString()
  @IsOptional()
  nob_id?: string;

  @ApiProperty({ description: 'Line of Business UUID scope', required: false })
  @IsString()
  @IsOptional()
  lob_id?: string;

  @ApiProperty({ description: 'Item Category UUID link', required: false })
  @IsUUID()
  @IsOptional()
  category_id?: string;

  @ApiProperty({ description: 'Legacy text subcategory', required: false })
  @IsString()
  @IsOptional()
  sub_category?: string;

  @ApiProperty({ description: 'Primary Unit of Measure code', example: 'PCS' })
  @IsString()
  @IsNotEmpty()
  uom_primary: string;

  @ApiProperty({ description: 'Secondary Unit of Measure code', required: false })
  @IsString()
  @IsOptional()
  uom_secondary?: string;

  @ApiProperty({ description: 'UOM conversion multiplier from primary to secondary', required: false })
  @IsNumber()
  @IsOptional()
  @Min(0)
  uom_conversion_factor?: number;

  @ApiProperty({ description: 'Valuation method model — code from costing_method_config (GET /costing-method)', required: false, example: 'FIFO', enum: ['STANDARD', 'FIFO', 'BIO_ASSET', 'AVG'] })
  @IsString()
  @IsOptional()
  valuation_method?: string;

  @ApiProperty({ description: 'GL posting classification — defaults from item_type if omitted', required: false })
  @IsString()
  @IsOptional()
  posting_group?: string;

  @ApiProperty({ description: 'Standard unit cost valuation', required: false })
  @IsNumber()
  @IsOptional()
  @Min(0)
  standard_cost?: number;

  @ApiProperty({ description: 'Is item tracked by lot numbers', default: false, required: false })
  @IsBoolean()
  @IsOptional()
  is_lot_tracked?: boolean;

  @ApiProperty({ description: 'Is item tracked by serial numbers', default: false, required: false })
  @IsBoolean()
  @IsOptional()
  is_serial_tracked?: boolean;

  @ApiProperty({ description: 'no_series_master row the lot/serial numbers for this item are drawn from. The numbers themselves are recorded per transaction, on goods_receipt_line and inventory_ledger.', required: false })
  @IsUUID()
  @IsOptional()
  tracking_series_id?: string;

  @ApiProperty({ description: 'Is item classified as a biological asset', default: false, required: false })
  @IsBoolean()
  @IsOptional()
  is_biological_asset?: boolean;

  @ApiProperty({ description: 'Costing method model for biological assets', required: false })
  @IsString()
  @IsOptional()
  is_biological_costing_method?: string;

  @ApiProperty({ description: 'Is item trackable in inventory counts', default: true, required: false })
  @IsBoolean()
  @IsOptional()
  is_inventoriable?: boolean;

  @ApiProperty({ description: 'QC required: a received quantity is written to the Inventory Ledger only when its QC inspection is completed and accepted. Needs a QC specification on the item.', default: false, required: false })
  @IsBoolean()
  @IsOptional()
  is_qc_required?: boolean;

  @ApiProperty({ description: 'How many dated rounds a QC inspection of this item has (1 = a single check). The semen item uses 5: collection day + 4 days. A transfer receipt is always one check.', default: 1, required: false, minimum: 1, maximum: 10 })
  @IsInt()
  @Min(1)
  @Max(10)
  @IsOptional()
  qc_rounds?: number;

  @ApiProperty({ description: 'A semen item: offered for semen collections, semen requests and as a breeding line\'s semen item. Not for an animal item.', default: false, required: false })
  @IsBoolean()
  @IsOptional()
  is_semen?: boolean;

  @ApiProperty({ type: [ItemQcSpecLineDto], description: 'The QC checks (QC Code, Description, QC Type, Min/Max) saved with a new QC-required item. Edit them later through /item-qc-spec.', required: false })
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => ItemQcSpecLineDto)
  qc_specs?: ItemQcSpecLineDto[];

  @ApiProperty({ description: 'Minimum stock count limit', required: false })
  @IsNumber()
  @IsOptional()
  @Min(0)
  min_stock_level?: number;

  @ApiProperty({ description: 'Maximum stock count limit', required: false })
  @IsNumber()
  @IsOptional()
  @Min(0)
  max_stock_level?: number;

  @ApiProperty({ description: 'Reorder alert stock count limit', required: false })
  @IsNumber()
  @IsOptional()
  @Min(0)
  reorder_level?: number;

  @ApiProperty({ description: 'Diet number 1 to 14 (TDD Master Setup §2)', required: false })
  @IsOptional()
  @IsInt()
  @Min(1, { message: 'Diet No. must be between 1 and 14.' })
  @Max(14, { message: 'Diet No. must be between 1 and 14.' })
  diet_no?: number;

  @ApiProperty({ description: 'Bulk or Bagged; feed items only. null clears it.', required: false, enum: FEED_FORMS, nullable: true })
  @IsOptional()
  @IsIn(FEED_FORMS, { message: 'Feed Form must be BULK or BAGGED.' })
  feed_form?: 'BULK' | 'BAGGED' | null;

  @ApiProperty({ description: 'Procurement lead time in days, for feed/stock forecast planning', required: false })
  @IsInt()
  @Min(0)
  @IsOptional()
  lead_time_days?: number;

  @ApiProperty({ description: 'Expected shelf life in days', required: false })
  @IsInt()
  @Min(0)
  @IsOptional()
  shelf_life_days?: number;

  @ApiProperty({ description: 'Minimum storage temperature allowed', required: false })
  @IsNumber()
  @IsOptional()
  storage_temp_min?: number;

  @ApiProperty({ description: 'Maximum storage temperature allowed', required: false })
  @IsNumber()
  @IsOptional()
  storage_temp_max?: number;

  @ApiProperty({ description: 'Days after last administration before an animal treated with this item may be slaughtered. Mandatory for MEDICINE/VACCINE items.', required: false, maximum: MAX_WITHDRAWAL_DAYS })
  @IsInt()
  @Min(0)
  @Max(MAX_WITHDRAWAL_DAYS)
  @IsOptional()
  withdrawal_days?: number;

  @ApiProperty({ description: 'Is QR code tracking enabled', default: false, required: false })
  @IsBoolean()
  @IsOptional()
  is_qr_enabled?: boolean;

  @ApiProperty({ description: 'Event trigger mapping for QR codes', required: false })
  @IsString()
  @IsOptional()
  qr_trigger_event?: string;

  @ApiProperty({ description: 'Item image URL', required: false })
  @IsString()
  @IsOptional()
  item_image_url?: string;

  @ApiProperty({ description: 'GL account this item posts inventory value to', required: false })
  @IsString()
  @IsOptional()
  inventory_gl_account?: string;

  @ApiProperty({ description: 'GL account this item posts cost of goods sold to', required: false })
  @IsString()
  @IsOptional()
  cogs_gl_account?: string;

  @ApiProperty({ description: 'Item template UUID link', required: false })
  @IsString()
  @IsOptional()
  item_template_id?: string;

  @ApiProperty({ description: 'Blocked items stay visible/historical but cannot be transacted', default: false, required: false })
  @IsBoolean()
  @IsOptional()
  is_blocked?: boolean;

  @ApiProperty({ description: 'Flexible custom config configurations in JSON format', required: false })
  @IsOptional()
  @IsString()
  extension_config?: any;

  @ApiProperty({ description: 'Item attribute values map', type: [ItemAttributeValueInput], required: false })
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => ItemAttributeValueInput)
  attributes?: ItemAttributeValueInput[];
}

export class CreateItemFromTemplateDto {
  @ApiProperty({ description: 'Item Template UUID' })
  @IsNotEmpty()
  @IsString()
  template_id: string;

  @ApiPropertyOptional({ description: 'Company UUID' })
  @IsOptional()
  @IsString()
  company_id?: string;
}

export class UpdateItemDto extends ItemBioCostingDto {
  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  item_code?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  item_name?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  item_type?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  nob_id?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  lob_id?: string;

  @ApiProperty({ required: false })
  @IsUUID()
  @IsOptional()
  category_id?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  sub_category?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  uom_primary?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  uom_secondary?: string;

  @ApiProperty({ required: false })
  @IsNumber()
  @IsOptional()
  @Min(0)
  uom_conversion_factor?: number;

  @ApiProperty({ required: false, enum: ['STANDARD', 'FIFO', 'BIO_ASSET', 'AVG'] })
  @IsString()
  @IsOptional()
  valuation_method?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  posting_group?: string;

  @ApiProperty({ required: false })
  @IsNumber()
  @IsOptional()
  @Min(0)
  standard_cost?: number;

  @ApiProperty({ required: false })
  @IsBoolean()
  @IsOptional()
  is_lot_tracked?: boolean;

  @ApiProperty({ required: false })
  @IsBoolean()
  @IsOptional()
  is_serial_tracked?: boolean;

  @ApiProperty({ required: false })
  @IsUUID()
  @IsOptional()
  tracking_series_id?: string;

  @ApiProperty({ required: false })
  @IsBoolean()
  @IsOptional()
  is_biological_asset?: boolean;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  is_biological_costing_method?: string;

  @ApiProperty({ required: false })
  @IsBoolean()
  @IsOptional()
  is_inventoriable?: boolean;

  @ApiProperty({ description: 'QC required: a received quantity is written to the Inventory Ledger only when its QC inspection is completed and accepted. Needs a QC specification on the item.', default: false, required: false })
  @IsBoolean()
  @IsOptional()
  is_qc_required?: boolean;

  @ApiProperty({ description: 'How many dated rounds a QC inspection of this item has (1 = a single check). The semen item uses 5: collection day + 4 days. A transfer receipt is always one check.', default: 1, required: false, minimum: 1, maximum: 10 })
  @IsInt()
  @Min(1)
  @Max(10)
  @IsOptional()
  qc_rounds?: number;

  @ApiProperty({ description: 'A semen item: offered for semen collections, semen requests and as a breeding line\'s semen item. Not for an animal item.', default: false, required: false })
  @IsBoolean()
  @IsOptional()
  is_semen?: boolean;

  @ApiProperty({ required: false })
  @IsNumber()
  @IsOptional()
  @Min(0)
  min_stock_level?: number;

  @ApiProperty({ required: false })
  @IsNumber()
  @IsOptional()
  @Min(0)
  max_stock_level?: number;

  @ApiProperty({ required: false })
  @IsNumber()
  @IsOptional()
  @Min(0)
  reorder_level?: number;

  @ApiProperty({ description: 'Diet number 1 to 14 (TDD Master Setup §2)', required: false })
  @IsOptional()
  @IsInt()
  @Min(1, { message: 'Diet No. must be between 1 and 14.' })
  @Max(14, { message: 'Diet No. must be between 1 and 14.' })
  diet_no?: number;

  @ApiProperty({ description: 'Bulk or Bagged; feed items only. null clears it.', required: false, enum: FEED_FORMS, nullable: true })
  @IsOptional()
  @IsIn(FEED_FORMS, { message: 'Feed Form must be BULK or BAGGED.' })
  feed_form?: 'BULK' | 'BAGGED' | null;

  @ApiProperty({ required: false })
  @IsInt()
  @Min(0)
  @IsOptional()
  lead_time_days?: number;

  @ApiProperty({ required: false })
  @IsInt()
  @Min(0)
  @IsOptional()
  shelf_life_days?: number;

  @ApiProperty({ required: false })
  @IsNumber()
  @IsOptional()
  storage_temp_min?: number;

  @ApiProperty({ required: false })
  @IsNumber()
  @IsOptional()
  storage_temp_max?: number;

  @ApiProperty({ required: false, maximum: MAX_WITHDRAWAL_DAYS })
  @IsInt()
  @Min(0)
  @Max(MAX_WITHDRAWAL_DAYS)
  @IsOptional()
  withdrawal_days?: number;

  @ApiProperty({ required: false })
  @IsBoolean()
  @IsOptional()
  is_qr_enabled?: boolean;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  qr_trigger_event?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  item_image_url?: string;

  @ApiProperty({ description: 'GL account this item posts inventory value to', required: false })
  @IsString()
  @IsOptional()
  inventory_gl_account?: string;

  @ApiProperty({ description: 'GL account this item posts cost of goods sold to', required: false })
  @IsString()
  @IsOptional()
  cogs_gl_account?: string;

  @ApiProperty({ description: 'Item template UUID link', required: false })
  @IsString()
  @IsOptional()
  item_template_id?: string;

  @ApiProperty({ description: 'Blocked items stay visible/historical but cannot be transacted', required: false })
  @IsBoolean()
  @IsOptional()
  is_blocked?: boolean;

  @ApiProperty({ required: false })
  @IsBoolean()
  @IsOptional()
  is_active?: boolean;

  @ApiProperty({ required: false, example: 'ACTIVE', enum: ['ACTIVE', 'INACTIVE', 'ARCHIVE'] })
  @IsString()
  @IsOptional()
  status?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  extension_config?: any;

  @ApiProperty({ description: 'Item attribute values map', type: [ItemAttributeValueInput], required: false })
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => ItemAttributeValueInput)
  attributes?: ItemAttributeValueInput[];
}

export class QueryItemDto extends MasterListQueryDto {
  @ApiProperty({ description: 'Filter by company UUID', required: false })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiProperty({ description: 'Filter by category UUID', required: false })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiProperty({ description: 'Filter by item type classification', required: false })
  @IsOptional()
  @IsString()
  itemType?: string;

  @ApiProperty({ description: 'Filter by NOB UUID', required: false })
  @IsOptional()
  @IsString()
  nobId?: string;

  @ApiProperty({ description: 'Filter by LOB UUID', required: false })
  @IsOptional()
  @IsString()
  lobId?: string;

  @ApiProperty({ description: 'Filter by active status', required: false })
  @IsOptional()
  @Transform(({ value }) => (value === 'true' || value === true || value === 1 || value === '1' ? true : value === 'false' || value === false || value === 0 || value === '0' ? false : value))
  @IsBoolean()
  isActive?: any;

  @ApiProperty({ description: 'Filter by blocked status', required: false })
  @IsOptional()
  @Transform(({ value }) => (value === 'true' || value === true || value === 1 || value === '1' ? true : value === 'false' || value === false || value === 0 || value === '0' ? false : value))
  @IsBoolean()
  isBlocked?: any;

  @ApiProperty({ description: 'Only semen items (true) or only other items (false)', required: false })
  @IsOptional()
  @Transform(({ value }) => (value === 'true' || value === true || value === 1 || value === '1' ? true : value === 'false' || value === false || value === 0 || value === '0' ? false : value))
  @IsBoolean()
  isSemen?: any;

  @ApiProperty({ description: 'Filter by item template code (supports trailing * wildcard)', required: false })
  @IsOptional()
  @IsString()
  templateCode?: string;

  @ApiProperty({ description: 'Filter by item template UUID', required: false })
  @IsOptional()
  @IsUUID()
  itemTemplateId?: string;

  @ApiProperty({ description: 'Search item code or name', required: false })
  @IsOptional()
  @IsString()
  search?: string;
}
