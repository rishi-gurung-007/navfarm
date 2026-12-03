import type { MasterDataConfig, MasterDataField } from './types';
import { LOGISTICS_CONFIGS } from './logistics-configs';
import { BUDGET_CONFIGS } from './budget-configs';
import {
  ANIMAL_ACCOUNT_NOTE,
  GL_MAPPING_TYPE_RULES,
  mappingDimensions,
  type MappingDimension,
  type MappingPath,
} from './gl-mapping-fields';

const STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'ARCHIVE', label: 'Archive' },
];

// ── Farm Operations ─────────────────────────────────────────────────────────

const locationType: MasterDataConfig = {
  key: 'location-type',
  label: 'Location Types',
  description:
    'Location classifications, hierarchy rules and prefixes for generated location codes.',
  apiBase: '/location-type',
  idKey: 'location_type_id',
  group: 'Farm Operations',
  lookupFor: ['location'],
  columns: [
    { key: 'type_code', label: 'Code' },
    { key: 'type_name', label: 'Name' },
    { key: 'code_prefix', label: 'Prefix' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this location type is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this location type is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'type_code',
      label: 'Code',
      type: 'text',
      required: true,
      placeholder: 'FARM',
      createOnly: true,
      helpText:
        "The type's own identity code. Fixed after create. Locations reference it by this code.",
    },
    {
      key: 'type_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Farm',
    },
    {
      key: 'code_prefix',
      label: 'Code Prefix',
      type: 'text',
      required: true,
      placeholder: 'FARM',
      helpText: 'Future locations use PREFIX-001, PREFIX-002, and so on.',
    },
    {
      key: 'allowed_parent_types',
      label: 'Allowed Parent Types',
      type: 'select-entity',
      multiple: true,
      entityEndpoint: '/location-type',
      entityValueKey: 'type_code',
      entityLabelKeys: ['type_code', 'type_name'],
      excludeValuesOf: ['type_code'],
      showInLookup: true,
      helpText:
        'Leave empty for a level 1 root type. Otherwise choose the location type(s) allowed at the immediately preceding level.',
    },
  ],
};

const location: MasterDataConfig = {
  key: 'location',
  label: 'Locations',
  description:
    'One hierarchy for farms, sheds, pens, cages, stores, silos, mills and loading bins.',
  apiBase: '/location',
  idKey: 'location_id',
  codeField: 'location_code',
  codeFieldGenerated: true,
  group: 'Farm Operations',
  isPrimary: true,
  columns: [
    { key: 'location_code', label: 'Code' },
    { key: 'location_type', label: 'Type' },
    { key: 'location_name', label: 'Name' },
    { key: 'location_level', label: 'Level' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this location is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this location is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'location_code',
      label: 'Code',
      labelWhen: {
        key: 'location_type',
        labels: { MILL: 'Mill Code', BIN: 'Bin Code' },
      },
      type: 'text',
      readOnly: true,
      createOnly: true,
      importable: true,
      aliases: [
        'Master Code',
        'Master Code ID',
        'Identifier',
        'ID',
        'Location Code',
      ],
      helpText:
        'Generated from the selected Location Type prefix and kept permanently.',
      section: 'Identification',
    },
    {
      key: 'location_type',
      label: 'Location Type',
      type: 'select-entity',
      required: true,
      searchable: true,
      entityEndpoint: '/location-type',
      entityValueKey: 'type_code',
      entityLabelKeys: ['type_code', 'type_name'],
      section: 'Identification',
    },
    {
      key: 'location_name',
      label: 'Name',
      labelWhen: {
        key: 'location_type',
        labels: { MILL: 'Mill Name', BIN: 'Bin Name' },
      },
      type: 'text',
      required: true,
      maxLength: 100,
      placeholder: 'Porta Farm',
      section: 'Identification',
    },
    {
      key: 'location_address',
      label: 'Location Address',
      type: 'text',
      maxLength: 255,
      visibleWhen: {
        anyOf: [{ key: 'location_type', equals: ['FARM', 'MILL'] }],
      },
      requiredWhen: { anyOf: [{ key: 'location_type', equals: 'FARM' }] },
      helpText:
        'Physical address. Required on Farm; optional on Mill. Child locations inherit context from their parent hierarchy.',
      section: 'Identification',
    },
    {
      // Filtered by the API, not only here. The picker used to fetch "/location"
      // and narrow it in the browser — but the list is paged at 50 rows sorted by
      // code, which on the nine-farm data is 48 pens and 12 sheds, so choosing
      // SHED filtered 50 rows that held no Farm and offered nothing. parentForType
      // asks for exactly the allowed parent types, whatever the table's size.
      key: 'parent_location_id',
      label: 'Parent Location',
      labelWhen: { key: 'location_type', labels: { BIN: 'Parent Mill' } },
      type: 'select-entity',
      required: true,
      searchable: true,
      entityEndpoint: '/location?parentForType={value}&isActive=true',
      entityValueKey: 'location_id',
      entityLabelKeys: ['location_code', 'location_name'],
      dependsOn: 'location_type',
      restrictOptionsBy: {
        selectorKey: 'location_type',
        selectorEntityEndpoint: '/location-type',
        selectorCodeKey: 'type_code',
        allowListKey: 'allowed_parent_types',
        optionCodeKey: 'location_type',
        hideWhenEmpty: true,
      },
      helpText:
        'Only locations from the immediately preceding hierarchy level are available. Level 1 root types, such as Farm and Mill, have no Parent Location field. A Bin must select an active Mill.',
      section: 'Identification',
    },
    {
      key: 'location_level',
      label: 'Hierarchy Level',
      type: 'number',
      min: 0,
      hideInForm: true,
      helpText: 'Computed from the parent location.',
    },
    {
      key: 'department_id',
      label: 'Department',
      type: 'select-entity',
      entityEndpoint: '/cost-center?costCenterType=DEPARTMENT',
      entityValueKey: 'cost_center_id',
      entityLabelKeys: ['cost_center_code', 'cost_center_name'],
      helpText:
        'Optional owning department (Cost Centre of type DEPARTMENT). Transfer Shipment and Receipt check it on the From and To sub-locations.',
      // Rishi, 12 Oct: hidden from the Location form and table. Existing values stay (a hidden field is
      // never sent, so an edit keeps it) and Transfer Shipment/Receipt still check them.
      hideInForm: true,
      hideInTable: true,
      section: 'Identification',
    },
    // CC (11 Oct): a mill's cost centre; inventory journals take it from here. Hidden on farms (Rishi, 14 Oct) — a
    // farm keeps any value it already has (an unshown field is not sent, so an edit leaves it as it is).
    {
      key: 'cost_center_id',
      label: 'Cost Centre',
      type: 'select-entity',
      entityEndpoint: '/cost-center?isActive=true',
      entityValueKey: 'cost_center_id',
      entityLabelKeys: ['cost_center_code', 'cost_center_name'],
      visibleWhen: { anyOf: [{ key: 'location_type', equals: ['MILL'] }] },
      hideStoredWhenHidden: true,
      helpText:
        'The cost centre every inventory journal for this mill is posted against. Optional.',
      section: 'Identification',
    },
    // Hidden for SILO (2026-09-24, client request) — a silo is a sealed vessel
    // sized by what it holds, not by the ground it covers. There is no floor
    // area to walk, stock or apportion, so Area Size and Area UOM were left
    // blank on every silo row and the pair read as a question that should not
    // have been asked; Silo Capacity below is the only capacity a silo has.
    // notEquals rather than an enumerated equals list, for exactly the reason
    // spelled out under Max Capacity just below: a location type added later
    // stays visible by default instead of silently inheriting the SILO
    // exception.
    {
      key: 'area_size',
      label: 'Area Size',
      type: 'number',
      min: 0,
      max: 999999.99,
      step: '0.01',
      visibleWhen: {
        anyOf: [{ key: 'location_type', notEquals: ['SILO', 'MILL', 'BIN'] }],
      },
      section: 'Identification',
    },
    {
      key: 'area_unit',
      label: 'Area UOM',
      type: 'select-entity',
      entityEndpoint: '/uom?uomType=AREA',
      entityValueKey: 'uom_code',
      entityLabelKeys: ['uom_code', 'uom_name'],
      visibleWhen: {
        anyOf: [{ key: 'location_type', notEquals: ['SILO', 'MILL', 'BIN'] }],
      },
      section: 'Identification',
    },
    // Hidden for SILO (2026-09-22, client request) — asking for a general Max
    // Capacity right next to Silo Capacity read as the same question
    // twice. Silo Capacity + Silo Reorder Days are what a silo's own
    // capacity/reorder logic actually uses; every other location type still
    // needs Max Capacity, which is what the child-fits-in-parent capacity
    // check validates against. notEquals rather than an enumerated equals
    // list, so a location type added later stays required by default instead
    // of silently inheriting the SILO exception.
    // Hidden for STORE too (client, 18 Nov): a store holds stock, not head, so a head-count
    // capacity means nothing there. The API never required it; the child-fits-in-parent
    // check skips a parent with no Max Capacity.
    {
      key: 'max_capacity',
      label: 'Max Capacity',
      type: 'number',
      min: 0,
      max: 9999999,
      step: '1',
      visibleWhen: {
        anyOf: [
          { key: 'location_type', notEquals: ['SILO', 'MILL', 'BIN', 'STORE'] },
        ],
      },
      requiredWhen: {
        anyOf: [
          { key: 'location_type', notEquals: ['SILO', 'MILL', 'BIN', 'STORE'] },
        ],
      },
      section: 'Identification',
    },
    {
      key: 'capacity_uom',
      label: 'Capacity UOM',
      type: 'select-entity',
      entityEndpoint: '/uom?uomType=COUNT',
      entityValueKey: 'uom_code',
      entityLabelKeys: ['uom_code', 'uom_name'],
      visibleWhen: {
        anyOf: [
          { key: 'location_type', notEquals: ['SILO', 'MILL', 'BIN', 'STORE'] },
        ],
      },
      requiredWhen: {
        anyOf: [
          { key: 'location_type', notEquals: ['SILO', 'MILL', 'BIN', 'STORE'] },
        ],
      },
      section: 'Identification',
    },
    {
      key: 'mill_daily_capacity_ton',
      label: 'Daily Capacity TON',
      type: 'number',
      min: 0,
      step: '0.001',
      nativeNumber: true,
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'MILL' }] },
      requiredWhen: { anyOf: [{ key: 'location_type', equals: 'MILL' }] },
      section: 'Identification',
    },
    {
      key: 'mill_hourly_capacity_ton',
      label: 'Hourly Capacity TON',
      type: 'number',
      min: 0,
      step: '0.001',
      nativeNumber: true,
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'MILL' }] },
      requiredWhen: { anyOf: [{ key: 'location_type', equals: 'MILL' }] },
      section: 'Identification',
    },
    {
      key: 'mill_bulk_daily_allocation_ton',
      label: 'Bulk Daily Allocation TON',
      type: 'number',
      min: 0,
      step: '0.001',
      nativeNumber: true,
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'MILL' }] },
      requiredWhen: { anyOf: [{ key: 'location_type', equals: 'MILL' }] },
      section: 'Identification',
    },
    {
      key: 'mill_bagged_daily_allocation_ton',
      label: 'Bagged Daily Allocation TON',
      type: 'number',
      min: 0,
      step: '0.001',
      nativeNumber: true,
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'MILL' }] },
      requiredWhen: { anyOf: [{ key: 'location_type', equals: 'MILL' }] },
      section: 'Identification',
    },
    {
      key: 'bin_capacity_ton',
      label: 'Bin Capacity TON',
      type: 'number',
      min: 0,
      step: '0.001',
      nativeNumber: true,
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'BIN' }] },
      requiredWhen: { anyOf: [{ key: 'location_type', equals: 'BIN' }] },
      section: 'Identification',
    },
    {
      key: 'bin_feed_type',
      label: 'Feed Type',
      type: 'select',
      options: [
        { value: 'BULK', label: 'Bulk' },
        { value: 'BAGGED', label: 'Bagged' },
      ],
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'BIN' }] },
      requiredWhen: { anyOf: [{ key: 'location_type', equals: 'BIN' }] },
      section: 'Identification',
    },
    // Hidden (2026-09-22, client request) — Storage Location duplicated
    // Location Type (STORE/SILO were already choices there); MasterDataTable's
    // setField now derives this straight from location_type instead. Kept in
    // fields[], not deleted, so editing an existing record still loads its
    // stored value and the payload-building loop below still sends it.
    {
      key: 'storage_type',
      label: 'Storage Location',
      type: 'select',
      hideInForm: true,
      options: ['STORE', 'SILO'].map((v) => ({ value: v, label: v })),
      section: 'Identification',
    },
    // The unit moved out of the label and into a field of its own (2026-09-24,
    // client request): silos here are quoted in tonnes as often as in
    // kilograms, and a label that only ever said KG invited the tonne figure
    // to be typed in as though it were kilograms. Two options and no more —
    // the client restricted this to exactly KG and TON, so it is a plain
    // select rather than the WEIGHT UOM master, which would also offer grams
    // and pounds that no silo is ever quoted in.
    //
    // silo_capacity_kg keeps storing canonical KILOGRAMS whichever unit is
    // chosen; silo_capacity_uom records only how the number was typed, so the
    // form can show it back unchanged. That keeps every stock and reorder
    // comparison in one unit. The column was deliberately not renamed — ten
    // live references for a cosmetic gain, and the stored value is still KG.
    {
      key: 'silo_capacity_kg',
      label: 'Silo Capacity',
      type: 'number',
      min: 0,
      max: 999999.99,
      step: '0.01',
      visibleWhen: { anyOf: [{ key: 'storage_type', equals: 'SILO' }] },
      requiredWhen: { anyOf: [{ key: 'storage_type', equals: 'SILO' }] },
      helpText: 'Required when Storage Location is SILO.',
      section: 'Identification',
    },
    {
      key: 'silo_capacity_uom',
      label: 'Silo Capacity UOM',
      type: 'select',
      options: ['KG', 'TON'].map((v) => ({ value: v, label: v })),
      defaultValue: 'KG',
      visibleWhen: { anyOf: [{ key: 'storage_type', equals: 'SILO' }] },
      requiredWhen: { anyOf: [{ key: 'storage_type', equals: 'SILO' }] },
      helpText:
        'The unit the capacity above is entered in. The capacity is stored in kilograms whichever unit is chosen. A tonne figure is converted on save.',
      section: 'Identification',
    },
    // I4 (final whole-branch review, 4 Oct): this field used to drive a Feed
    // Forecast refill date; that calculation is gone from the forecast (TDD
    // alignment), but the column and the field stay — required on a silo —
    // per the "keep silo_reorder_days, the forecast must not read it" ruling.
    // The help text must not claim a behaviour that no longer exists.
    {
      key: 'silo_reorder_days',
      label: 'Refill Lead Time (days)',
      type: 'number',
      min: 0,
      max: 365,
      step: '1',
      visibleWhen: { anyOf: [{ key: 'storage_type', equals: 'SILO' }] },
      requiredWhen: { anyOf: [{ key: 'storage_type', equals: 'SILO' }] },
      helpText:
        'How many days before this silo reaches its low stock level it must be refilled. A Location Master record only. The Feed Forecast does not read it. Standard 2.',
      section: 'Identification',
    },
    // Master Setup §1 rows 10 and 12 (spec D10) — alongside Silo Reorder
    // Days, not replacing it. Required on a silo since D22 (Rishi, 27 Sep):
    // the forecast's run-down and the feed alerts read them.
    {
      key: 'low_level_kg',
      label: 'Below Feed Level KG',
      type: 'number',
      min: 0,
      step: '1',
      nativeNumber: true,
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'SILO' }] },
      requiredWhen: { anyOf: [{ key: 'location_type', equals: 'SILO' }] },
      section: 'Identification',
      helpText:
        'Low feed alert when the System Balance is at or below this. Usually 20% of capacity.',
    },
    {
      key: 'high_level_kg',
      label: 'Above Threshold KG',
      type: 'number',
      min: 0,
      step: '1',
      nativeNumber: true,
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'SILO' }] },
      requiredWhen: { anyOf: [{ key: 'location_type', equals: 'SILO' }] },
      section: 'Identification',
      helpText:
        'Over-stock notice when the System Balance is at or above this. Usually 90% of capacity.',
    },
    // Requisition r15: Feed Type is read from the silo record (stored as feed_in_bags).
    {
      key: 'silo_feed_type',
      label: 'Feed Type',
      type: 'select',
      options: [
        { value: 'BULK', label: 'Bulk' },
        { value: 'BAGGED', label: 'Bagged' },
      ],
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'SILO' }] },
      section: 'Identification',
      helpText:
        'Bulk or Bagged. Requisitions and the loading sheet take their truck type and rounding from this.',
    },
    // D32 (Rishi, 28 Sep): the six per-farm feed settings — refill buffer, lead
    // time, bulk order multiple, bag size, truck target, production weekday —
    // are NOT edited here. They are columns on the farm's row, which is the
    // only reason the generic form ever showed them; they describe how a
    // farm's feed is ordered, not the farm. Settings → Inventory Setup → Feed
    // Planning edits them through GET/PUT /feed-forecast/farm-settings. The
    // columns and the location DTO are unchanged, so the forecast engine and
    // the requisition rules keep reading them.
    // Which sheds this silo feeds. One silo may serve many sheds, and — since
    // silo_shed_link replaced the old one-silo-per-shed feed_silo_id column
    // (spec D7) — a shed may now draw from several silos too, one per feed
    // item; D9 (never two silos feeding the same shed the same item) is
    // enforced on the API side rather than by narrowing this picker. This
    // multi-select is a view of that link table read from the silo's side:
    // ticking a shed links it to this silo, unticking removes the link.
    //
    // dependsOn parent_location_id with {value} in the path scopes the list to
    // the farm chosen as this silo's parent, so a silo can never be attached
    // to a shed standing on another farm; requiresParent keeps the picker off
    // the form until that farm is chosen, rather than offering every shed in
    // the tenant. No allOption deliberately — "all sheds" is not a value a
    // silo can hold, and an allOption arrives pre-selected on create
    // (MasterDataTable openCreate), which would silently claim every shed on
    // the farm for the first silo anyone added.
    {
      key: 'attached_sheds',
      label: 'Attached Sheds',
      type: 'select-entity',
      multiple: true,
      entityEndpoint: '/location?shedsForSilo={value}',
      entityValueKey: 'location_id',
      entityLabelKeys: ['location_code', 'location_name'],
      dependsOn: 'parent_location_id',
      requiresParent: true,
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'SILO' }] },
      emptyMultipleLabel: 'None attached',
      section: 'Identification',
      helpText:
        "The sheds on this silo's parent farm that may take their feed from it. A shed can draw from several silos, one per feed item; two silos feeding the same shed may not hold the same feed.",
    },
    // W4G2 (Master Setup rows 13-20): the silo's feed facts, read from the same
    // ledger / stock count / forecast the Feed Silo Status screen uses. Computed
    // by the API on every read; never submitted.
    ...(
      [
        {
          key: 'silo_feed_item',
          label: 'Feed in Silo',
          type: 'text',
          helpText:
            'The feed item last received into this silo, from its latest posted transfer receipt. Opens the item record.',
        },
        {
          key: 'available_stock_kg',
          label: 'Available Stock KG',
          type: 'number',
          step: '0.001',
          helpText:
            'What the inventory ledger holds of the Feed in Silo item now.',
        },
        {
          key: 'system_balance_kg',
          label: 'System Balance KG',
          type: 'number',
          step: '0.001',
          helpText:
            'Ledger balance of the Feed in Silo item. A physical count creates a variance for approval; it never resets this.',
        },
        {
          key: 'last_approved_count_kg',
          label: 'Last Approved Physical Count KG',
          type: 'number',
          step: '0.001',
          helpText:
            'Quantity on the latest posted physical stock count of this silo.',
        },
        {
          key: 'last_approved_count_at',
          label: 'Last Approved Physical Count Date',
          type: 'date',
          helpText: 'Date of that stock count.',
        },
        {
          key: 'last_feed_receipt_date',
          label: 'Last Feed Receipt Date',
          type: 'date',
          helpText: 'Date of the last posted transfer receipt into this silo.',
        },
        {
          key: 'first_shortage_date',
          label: 'First Shortage Date',
          type: 'date',
          helpText:
            'The first date this silo cannot meet the feed demand drawn from it, from the feed forecast.',
        },
        {
          key: 'next_diet_change_date',
          label: 'Next Diet Change Date',
          type: 'date',
          helpText:
            'The next date a batch fed from this silo changes diet, from the feed forecast.',
        },
      ] as MasterDataField[]
    ).map((f): MasterDataField => ({
      ...f,
      readOnly: true,
      editOnly: true,
      hideInTable: true,
      emptyLabel: 'Not available',
      section: 'Identification',
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'SILO' }] },
    })),
    {
      key: 'downtime_days_required',
      label: 'Downtime Days Required',
      type: 'number',
      min: 0,
      max: 365,
      step: '1',
      visibleWhen: {
        anyOf: [{ key: 'location_type', notEquals: ['MILL', 'BIN'] }],
      },
      helpText: 'Empty days required between batches for biosecurity.',
      section: 'Identification',
    },
    // D32: "Silo / Store Name" is gone from the form — it duplicated the
    // required Name field. The storage_name column is kept, and the seeds
    // still fill it for the silos and stores the client's master names.
    {
      key: 'gps_latitude',
      label: 'Latitude',
      type: 'number',
      min: -90,
      max: 90,
      step: '0.00000001',
      placeholder: '-17.82722000',
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'FARM' }] },
      helpText:
        'GPS latitude in decimal degrees, e.g. -17.82722000. Applies to Farm only.',
      section: 'Identification',
    },
    {
      key: 'gps_longitude',
      label: 'Longitude',
      type: 'number',
      min: -180,
      max: 180,
      step: '0.00000001',
      placeholder: '30.99755000',
      visibleWhen: { anyOf: [{ key: 'location_type', equals: 'FARM' }] },
      helpText:
        'GPS longitude in decimal degrees, e.g. 30.99755000. Applies to Farm only.',
      section: 'Identification',
    },
  ],
};

// ── Production ───────────────────────────────────────────────────────────────

const stage: MasterDataConfig = {
  key: 'stage',
  label: 'Stages',
  description:
    'Production stages for each NOB/LOB, with the order and transition rules for batches. For piggery: Quarantine → Gilt Grower → ... → Disposed.',
  apiBase: '/stage',
  idKey: 'stage_id',
  codeField: 'stage_code',
  codeFieldGenerated: true,
  group: 'Production',
  isPrimary: true,
  supportsNobLobFilter: true,
  columns: [
    { key: 'stage_sequence', label: 'Display Order' },
    { key: 'stage_code', label: 'Code' },
    { key: 'stage_name', label: 'Name' },
    { key: 'stage_category', label: 'Category' },
    { key: 'transition_trigger', label: 'Trigger' },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      section: 'Identification',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      section: 'Identification',
    },
    {
      key: 'stage_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      helpText:
        'Leave blank to derive from the stage name via the number series. Can be customized.',
      placeholder: 'QUARANTINE',
      section: 'Identification',
    },
    {
      key: 'stage_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Quarantine',
      section: 'Identification',
    },
    {
      key: 'stage_category',
      label: 'Category',
      type: 'select',
      required: true,
      section: 'Identification',
      options: ['PRE_PRODUCTIVE', 'PRODUCTIVE', 'OUTPUT', 'DISPOSAL'].map(
        (v) => ({ value: v, label: v.replace(/_/g, ' ') }),
      ),
    },
    {
      key: 'stage_sequence',
      label: 'Display Order',
      type: 'number',
      min: 1,
      max: 999,
      maxLength: 3,
      required: true,
      helpText: 'Must be unique per Line of Business (max 3 digits).',
      section: 'Identification',
    },
    {
      key: 'stage_description',
      label: 'Description',
      type: 'text',
      maxLength: 50,
      section: 'Identification',
    },
    {
      key: 'typical_duration_days',
      label: 'Duration (days)',
      type: 'number',
      min: 0,
      max: 999,
      maxLength: 3,
      section: 'Duration',
    },
    {
      key: 'min_days_before_move',
      label: 'Min Days Before Move',
      type: 'number',
      min: 0,
      max: 999,
      maxLength: 3,
      helpText: 'Minimum days in this stage before a transition is allowed.',
      section: 'Duration',
    },
    {
      // EVENT_BASED added 2026-09-21, client review — the schema column
      // comment already named it; nothing wired it until now. This records
      // intent only: no transition engine evaluates an event and acts on
      // alt_next_stage_id yet, so selecting it here does not by itself move a
      // batch or animal automatically. KPI_BASED was removed (2026-09-22) —
      // never wired to anything and not offered as a choice.
      key: 'transition_trigger',
      label: 'Transition Trigger',
      type: 'select',
      required: true,
      section: 'Transitions',
      options: ['AUTO_BY_DAY', 'MANUAL', 'EVENT_BASED'].map((v) => ({
        value: v,
        label: v.replace(/_/g, ' '),
      })),
    },
    // Moved into Transitions (2026-09-21) — it only ever shows once Transition
    // Trigger above is set to Auto By Day, so it belongs beside the control
    // that reveals it, not back in Duration where filling it in meant
    // switching tabs.
    {
      key: 'auto_move_on_day',
      label: 'Auto-Move On Day',
      type: 'number',
      min: 1,
      max: 999,
      maxLength: 3,
      section: 'Transitions',
      helpText: 'Required when Transition Trigger is Auto By Day.',
      visibleWhen: {
        anyOf: [{ key: 'transition_trigger', equals: 'AUTO_BY_DAY' }],
      },
      requiredWhen: {
        anyOf: [{ key: 'transition_trigger', equals: 'AUTO_BY_DAY' }],
      },
    },
    {
      key: 'next_stage_id',
      label: 'Next Stage',
      type: 'select-entity',
      entityEndpoint: '/stage',
      entityValueKey: 'stage_id',
      entityLabelKeys: ['stage_code', 'stage_name'],
      section: 'Transitions',
      helpText:
        'Leave blank for a terminal stage. Applicable only when Transition Trigger is Auto By Day.',
      visibleWhen: {
        anyOf: [{ key: 'transition_trigger', equals: 'AUTO_BY_DAY' }],
      },
    },
    {
      key: 'alt_next_stage_id',
      label: 'Alternate Next Stage',
      type: 'select-entity',
      entityEndpoint: '/stage',
      entityValueKey: 'stage_id',
      entityLabelKeys: ['stage_code', 'stage_name'],
      section: 'Transitions',
      visibleWhen: {
        anyOf: [{ key: 'transition_trigger', equals: 'EVENT_BASED' }],
      },
      requiredWhen: {
        anyOf: [{ key: 'transition_trigger', equals: 'EVENT_BASED' }],
      },
    },
    {
      key: 'alt_trigger_condition',
      label: 'Alternate Trigger Condition',
      type: 'select',
      section: 'Transitions',
      options: [
        'PREGNANCY_FAILED',
        'WEIGHT_NOT_ACHIEVED',
        'PARITY_LIMIT_REACHED',
      ].map((v) => ({ value: v, label: v.replace(/_/g, ' ') })),
      visibleWhen: {
        anyOf: [{ key: 'transition_trigger', equals: 'EVENT_BASED' }],
      },
      requiredWhen: {
        anyOf: [{ key: 'transition_trigger', equals: 'EVENT_BASED' }],
      },
    },
    // Data Entry tab removed (2026-09-22, client request) — these three kept
    // their section value (harmless once nothing renders it) but are hidden
    // from the form entirely, which is what drops the tab: a tab only shows
    // up when a visible field claims its section. hideInForm, not deleted —
    // the columns and any values a record already has are untouched.
    {
      key: 'data_entry_form',
      label: 'Data Entry Form',
      type: 'select',
      section: 'Data Entry',
      hideInForm: true,
      options: ['STANDARD', 'FARROWING', 'WEANING', 'SLAUGHTER'].map((v) => ({
        value: v,
        label: v,
      })),
    },
    {
      key: 'applicable_gender',
      label: 'Applies To',
      type: 'select',
      section: 'Identification',
      options: [
        { value: 'F', label: 'Female only' },
        { value: 'M', label: 'Male only' },
      ],
      helpText:
        'Leave empty when either sex belongs in this stage. A stage set to one sex refuses animals of the other.',
    },
    {
      key: 'scheduler_auto_create',
      label: 'Auto-Create Scheduler',
      type: 'boolean',
      section: 'Identification',
    },
    {
      key: 'show_on_animal_card',
      label: 'Show on Animal Card',
      type: 'boolean',
      section: 'Data Entry',
      hideInForm: true,
    },
    {
      key: 'required_kpi_to_pass',
      label: 'Required KPI to Pass',
      type: 'json',
      section: 'Data Entry',
      hideInForm: true,
      helpText:
        'KPI checks validated before a stage transition, e.g. [{"metric":"BODY_WEIGHT","min_value":100}]. A failure warns; a farmer may override with approval.',
    },
  ],
};

const numberSeries: MasterDataConfig = {
  key: 'number-series',
  label: 'Number Series',
  singular: 'Number Series',
  description: 'Sequential business number generators for all master entities.',
  apiBase: '/no-series',
  idKey: 'id',
  group: 'Production',
  isPrimary: true,
  supportsNobLobFilter: false,
  supportsRestore: true,
  supportsDelete: false,
  columns: [
    { key: 'code', label: 'Code' },
    { key: 'document_type', label: 'Applies To' },
    { key: 'description', label: 'Description' },
    { key: 'pattern', label: 'Prefix / Pattern' },
    { key: 'seq_length', label: 'Digits' },
    { key: 'is_default', label: 'Default' },
    { key: 'last_no_used', label: 'Last No. Used' },
    { key: 'manual_nos', label: 'Allow Manual' },
  ],
  // "Blocked" is this master's own Active/Inactive fact — surfaced through the
  // generic table's toggle switch (is_active, computed server-side as
  // !blocked) like every other master, not repeated as its own data column.
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'code',
      label: 'Code',
      type: 'text',
      required: true,
      createOnly: true,
      maxLength: 20,
      placeholder: 'NS-SUP',
      helpText: 'Unique identifier for this number series (max 20 characters).',
    },
    {
      key: 'document_type',
      label: 'Applies To (Master)',
      type: 'select',
      required: true,
      lockWhenIssued: true,
      options: [
        { value: 'ITEM', label: 'Item' },
        { value: 'SUPPLIER', label: 'Supplier' },
        { value: 'CUSTOMER', label: 'Customer' },
        { value: 'LOCATION', label: 'Location' },
        { value: 'LOCATION_TYPE', label: 'Location Type' },
        { value: 'ANIMAL', label: 'Animal' },
        { value: 'SPECIES', label: 'Species' },
        { value: 'BREED', label: 'Breed' },
        { value: 'BREED_LIFECYCLE_STAGE', label: 'Breed Lifecycle Stage' },
        { value: 'FEED_FORMULA', label: 'Feed Formula' },
        { value: 'DISEASE', label: 'Disease' },
        { value: 'REASON', label: 'Reason' },
        { value: 'RESOURCE', label: 'Resource' },
        { value: 'STAGE', label: 'Stage' },
        { value: 'UOM', label: 'Unit of Measure' },
        { value: 'UOM_CONVERSION', label: 'UOM Conversion' },
        { value: 'ITEM_CATEGORY', label: 'Item Category' },
        { value: 'ITEM_TYPE', label: 'Item Type' },
        { value: 'ITEM_ATTRIBUTE', label: 'Item Attribute' },
        { value: 'GL_ACCOUNT', label: 'GL Account' },
        { value: 'GL_MAPPING', label: 'GL Mapping' },
        { value: 'COST_CENTER', label: 'Cost Centre' },
        { value: 'BATCH', label: 'Batch' },
        { value: 'LOT', label: 'Lot' },
        { value: 'SERIAL', label: 'Serial' },
        { value: 'APPLICATION', label: 'Item Application' },
        { value: 'GOODS_RECEIPT', label: 'Goods Receipt (GRN)' },
        { value: 'QC_INSPECTION', label: 'QC Inspection' },
        { value: 'BATCH_TRANSFER', label: 'Batch Transfer' },
        { value: 'STOCK_TRANSFER', label: 'Stock Transfer' },
        { value: 'STOCK_ADJUSTMENT', label: 'Stock Adjustment' },
        { value: 'JOURNAL', label: 'Journal Entry' },
        { value: 'QR_PACK', label: 'QR Pack' },
      ],
      helpText:
        'Select which master entity this number sequence generates codes for. Each master can have only one series (only Item can have several), and it cannot be changed once the series has issued a number.',
    },
    {
      key: 'description',
      label: 'Description',
      type: 'text',
      maxLength: 50,
      placeholder: 'Vendor Supplier Series',
      helpText: 'Human readable label (max 50 characters).',
    },
    {
      key: 'no_series_code',
      label: 'Prefix / Code Pattern',
      type: 'text',
      required: true,
      lockWhenIssued: true,
      maxLength: 20,
      placeholder: 'SUP-',
      helpText:
        'Prefix pattern (max 20 characters, e.g. SUP- with 3 digits generates SUP-001).',
    },
    {
      key: 'seq_length',
      label: 'Digits (Sequence Length)',
      type: 'number',
      nativeNumber: true,
      lockWhenIssued: true,
      defaultValue: '4',
      min: 1,
      max: 10,
      step: '1',
      required: true,
      helpText:
        'Length of digits for zero-padding (1 to 10 digits, e.g. 3 for -001, 4 for -0001).',
    },
    {
      key: 'increment_by',
      label: 'Increment By',
      type: 'number',
      lockWhenIssued: true,
      defaultValue: '1',
      min: 1,
      max: 100,
      step: '1',
      required: true,
      helpText: 'How much to add on each generation (between 1 and 100).',
    },
    {
      key: 'is_default',
      label: 'Is Default for this Master',
      type: 'boolean',
      lockWhenIssued: true,
      defaultValue: 'true',
      helpText:
        'If checked, forms for this master will use this number series by default.',
    },
    {
      key: 'manual_nos',
      label: 'Allow Manual Numbers',
      type: 'boolean',
      helpText:
        'If checked, users can overwrite the generated number on the form. Can be changed at any time, even after numbers have been issued.',
    },
    {
      key: 'blocked',
      label: 'Blocked',
      type: 'boolean',
      helpText: 'If checked, this series cannot be used to generate numbers.',
    },
  ],
};

const activity: MasterDataConfig = {
  key: 'activity',
  label: 'Activity',
  description:
    'Standard activities catalog (feed, vaccines, weigh, tasks) used across schedulers and daily data entry.',
  apiBase: '/activity',
  idKey: 'activity_id',
  group: 'Production',
  isPrimary: true,
  supportsNobLobFilter: true,
  supportsRestore: true,
  columns: [
    { key: 'activity_code', label: 'Code' },
    { key: 'activity_name', label: 'Name' },
    { key: 'line_type', label: 'Activity Type' },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'activity_code',
      label: 'Code',
      type: 'text',
      required: true,
      placeholder: 'e.g. MORN_FEED',
      createOnly: true,
      helpText:
        'Short unique uppercase code (e.g. MORN_FEED) for lookups and reporting.',
    },
    {
      key: 'activity_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'e.g. Morning Feed',
    },
    {
      key: 'line_type',
      label: 'Activity Type',
      type: 'select',
      required: true,
      options: [
        { value: 'CONSUMPTION', label: 'CONSUMPTION' },
        { value: 'OUTPUT', label: 'OUTPUT' },
        { value: 'DESCRIPTIVE', label: 'DESCRIPTIVE' },
        { value: 'OVERHEAD', label: 'OVERHEAD' },
        { value: 'RESOURCE', label: 'RESOURCE' },
        { value: 'TRANSFER', label: 'TRANSFER' },
      ],
    },
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this activity is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this activity is shared across all LOBs under the selected NOB.',
    },
    {
      key: 'description',
      label: 'Description',
      type: 'text',
      maxLength: 50,
      placeholder: 'Optional notes or instructions for this activity',
    },
  ],
};

// ── Piggery ──────────────────────────────────────────────────────────────────

const animal: MasterDataConfig = {
  bcFields: [
    { key: 'bc_fixed_asset_no', label: 'Fixed Asset No.' },
    {
      key: 'bc_converted_to_inventory_date',
      label: 'Converted to Inventory Date',
    },
    { key: 'bc_bio_asset_value', label: 'Bio Asset Value (Non-current Asset)' },
  ],
  key: 'animal',
  label: 'Animal Register',
  description:
    'One record per animal for its whole life: lineage, entry, cost, current stage and location. Animals are never deleted. Use Dispose to record a sale, slaughter or death.',
  apiBase: '/animal',
  idKey: 'animal_id',
  codeField: 'animal_code',
  group: 'Piggery',
  isPrimary: true,
  supportsRestore: false,
  supportsDelete: false,
  detailPanel: 'animal',
  // The in-herd statuses. CULLED / DEAD / SOLD / SLAUGHTERED mean the animal
  // has left; Dispose sets those, after checking medicine withdrawal periods
  // and posting the gain or loss on disposal, and the API now rejects them on
  // the plain update path.
  statusActiveValues: [
    'ACTIVE',
    'QUARANTINE',
    'SICK',
    'PREGNANT',
    'LACTATING',
    'DRY',
  ],
  // Rishi, 14 Oct: an animal that died (or left the herd) stays findable here, greyed by its status.
  listParams: { includeDisposed: 'true' },
  columns: [
    { key: 'animal_code', label: 'Code' },
    { key: 'animal_type', label: 'Type' },
    { key: 'gender', label: 'Gender' },
    // Item and GRN No. are columns so the list can be filtered by them (client, 18 Nov).
    { key: 'item_id', label: 'Item (Living Asset)' },
    { key: 'source_receipt_id', label: 'GRN No.' },
    { key: 'status', label: 'Status' },
  ],
  fields: [
    {
      key: 'animal_code',
      label: 'Code',
      type: 'text',
      required: true,
      createOnly: true,
      aliases: ['Master Code', 'Identifier', 'ID', 'Animal ID'],
      section: 'Identification',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    // Not a form field: Dispose and the breeding events set an animal's status. Declared only so the
    // list's Status filter is a dropdown of the real values, not a free-text box (client, 18 Nov).
    {
      key: 'status',
      label: 'Status',
      type: 'select',
      hideInForm: true,
      options: [
        'ACTIVE',
        'QUARANTINE',
        'SICK',
        'PREGNANT',
        'LACTATING',
        'DRY',
        'CULLED',
        'DEAD',
        'SOLD',
        'SLAUGHTERED',
        'CONVERTED_INV',
      ].map((v) => ({ value: v, label: v })),
    },
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      required: true,
      createOnly: true,
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      section: 'Identification',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      required: true,
      createOnly: true,
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      section: 'Identification',
    },
    {
      key: 'animal_type',
      label: 'Animal Type',
      type: 'select',
      required: true,
      createOnly: true,
      section: 'Identification',
      options: ['SOW', 'BOAR', 'GILT', 'PIGLET', 'COMMERCIAL_PIG'].map((v) => ({
        value: v,
        label: v.replace(/_/g, ' '),
      })),
    },
    // A Breed profile is per-farm, so the farm is what tells two otherwise
    // identical breed rows apart — which is why the option shows the breed and
    // the farm it belongs to. The code said nothing the name does not, and four
    // columns of code, name, farm code and farm name read as one run-on line.
    {
      key: 'breed_id',
      label: 'Breed',
      type: 'select-entity',
      required: true,
      searchable: true,
      entityEndpoint: '/breed',
      entityValueKey: 'breed_id',
      entityLabelKeys: ['breed_code', 'breed_name'],
      section: 'Identification',
    },
    {
      key: 'gender',
      label: 'Gender',
      type: 'select',
      required: true,
      createOnly: true,
      section: 'Identification',
      options: [
        { value: 'F', label: 'Female' },
        { value: 'M', label: 'Male' },
      ],
      // A boar is male; a sow or gilt is female. Shown the moment the gender is chosen, and refused by the API as well.
      validate: (value, form) => {
        const type = String(form.animal_type ?? '');
        if (type === 'BOAR' && value !== 'M')
          return 'Wrong gender selection: a boar must be male.';
        if ((type === 'SOW' || type === 'GILT') && value !== 'F')
          return `Wrong gender selection: a ${type.toLowerCase()} must be female.`;
        return null;
      },
    },
    {
      key: 'dob',
      label: 'Date of Birth',
      type: 'date',
      helpText:
        'Leave blank if born on this farm and unknown, or imported/unknown.',
      section: 'Identification',
    },
    {
      key: 'rfid_tag',
      label: 'RFID',
      type: 'text',
      maxLength: 50,
      aliases: ['Ear Tag', 'Tag No', 'RFID Tag'],
      helpText:
        'The only tag an animal carries. Each animal needs its own RFID; a tag already used by another animal is refused.',
      section: 'Identification',
    },
    {
      key: 'ear_tag_image_url',
      label: 'Ear Tag Image',
      type: 'image',
      uploadEndpoint: '/animal/upload-image',
      section: 'Identification',
    },
    {
      key: 'entry_type',
      label: 'Entry Type',
      type: 'select',
      required: true,
      createOnly: true,
      section: 'Acquisition',
      options: [
        'PURCHASED_IMPORTED',
        'PURCHASED_LOCAL',
        'BORN_ON_FARM',
        'TRANSFERRED_IN',
      ].map((v) => ({ value: v, label: v.replace(/_/g, ' ') })),
    },
    // A GRN is the source document for a purchased animal, so its posting date
    // is the entry date and cannot be edited independently after the GRN is chosen.
    {
      key: 'entry_date',
      label: 'Entry Date',
      type: 'date',
      required: true,
      createOnly: true,
      readOnlyWhenSet: 'source_receipt_id',
      section: 'Acquisition',
    },
    // Sits with Entry Date rather than beside Date of Birth (where the master
    // template puts it) because it is the entry that gives it meaning, and the
    // two dates it is computed from are the ones either side of it here.
    // readOnly: the API computes it on every write and discards anything sent
    // alongside a DOB, so an editable box would take input it then throws away.
    {
      key: 'age_at_entry_weeks',
      label: 'Age at Entry (Weeks)',
      type: 'number',
      min: 0,
      readOnly: true,
      ageFromDates: { from: 'dob', to: 'entry_date', unit: 'weeksAndDays' },
      helpText:
        "The animal's age on the Entry Date, in weeks and days. Calculated from Date of Birth and Entry Date.",
      section: 'Acquisition',
    },
    // The same age as a single count of days (3 weeks 2 days reads as 23). Shown only; the API stores whole weeks.
    {
      key: 'age_at_entry_days',
      label: 'Age at Entry (Days)',
      type: 'number',
      min: 0,
      readOnly: true,
      hideInTable: true,
      ageFromDates: { from: 'dob', to: 'entry_date', unit: 'totalDays' },
      helpText:
        "The animal's age on the Entry Date, in total days. Calculated; not typed.",
      section: 'Acquisition',
    },
    // LIVING_ASSET is the item type seeded for living biological assets. There is
    // The picker filters by the canonical LIVING_ASSET item type code.
    {
      key: 'item_id',
      searchable: true,
      label: 'Item (Living Asset)',
      type: 'select-entity',
      required: true,
      createOnly: true,
      entityEndpoint: '/item?itemType=LIVING_ASSET',
      entityValueKey: 'item_id',
      entityLabelKeys: ['item_code', 'item_name'],
      filterEndpoint: '/item?itemType=LIVING_ASSET',
      section: 'Acquisition',
    },
    // Shown only for the entry types they belong to. The API has always
    // enforced these as COND rules and rejected the wrong combination; the form
    // asked for both from everyone, so a born-on-farm piglet was offered a
    // goods receipt it could never legally carry.
    // 14 Oct (Rishi): only posted GRNs that still hold an animal of the chosen item, with how many are left; registering
    // takes one out of that GRN's stock and the animal's cost is the GRN's rate.
    {
      key: 'source_receipt_id',
      searchable: true,
      label: 'Source GRN',
      type: 'select-entity',
      createOnly: true,
      entityEndpoint: '/goods-receipt',
      entityValueKey: 'receipt_id',
      entityLabelKeys: ['receipt_no', 'animals_left_label'],
      selectedLabelKey: 'receipt_no',
      // The list filter has no chosen Item to scope by (unlike the form field above, which does), so it
      // offers every posted GRN of a living-asset item instead (19 Nov).
      filterEndpoint: '/goods-receipt?status=POSTED&itemType=LIVING_ASSET',
      entityColumnHeaders: ['GRN No.', 'Animals Left'],
      fills: [
        { key: 'entry_date', rowKeys: ['posting_date'] },
        { key: 'acquisition_cost', rowKeys: ['unit_cost'] },
        { key: 'total_opening_asset_value', rowKeys: ['unit_cost'] },
      ],
      dependsOn: 'item_id',
      dependsOnMode: 'query',
      queryParams: { item_id: 'animalItemId' },
      visibleWhen: {
        anyOf: [
          {
            key: 'entry_type',
            equals: ['PURCHASED_IMPORTED', 'PURCHASED_LOCAL'],
          },
        ],
      },
      requiredWhen: {
        anyOf: [{ key: 'entry_type', equals: 'PURCHASED_IMPORTED' }],
      },
      helpText:
        "The receipt this animal arrived on: choose the Item first, then a GRN that still has one of it in stock. Registering takes one animal out of that GRN's stock. Entry Date is taken from the GRN's Posting Date. Leave empty if N/A for local purchase.",
      section: 'Acquisition',
    },
    {
      key: 'source_batch_id',
      searchable: true,
      label: 'Source Batch',
      type: 'select-entity',
      createOnly: true,
      entityEndpoint: '/batch?litterLotsOnly=true&limit=100',
      entityValueKey: 'batch_id',
      entityLabelKeys: ['sow_batch_no', 'sow_code', 'piglets_label'],
      selectedLabelKey: 'sow_batch_no',
      entityColumnHeaders: ['Batch No.', 'Sow', 'Piglets'],
      visibleWhen: { anyOf: [{ key: 'entry_type', equals: 'BORN_ON_FARM' }] },
      requiredWhen: { anyOf: [{ key: 'entry_type', equals: 'BORN_ON_FARM' }] },
      helpText:
        "The litter this animal was born from (only litters that still hold piglets are listed). Its cost per piglet becomes the animal's acquisition cost.",
      section: 'Acquisition',
    },
    // An imported animal's cost is read off its goods receipt by the API and anything
    // typed is discarded, so it stays readOnly. A local purchase without a GRN requires manual cost entry.
    {
      key: 'acquisition_cost',
      label: 'Acquisition Cost',
      type: 'number',
      step: '0.01',
      min: 0,
      max: 99999999999999,
      readOnly: true,
      createOnly: true,
      visibleWhen: {
        anyOf: [{ key: 'entry_type', equals: 'PURCHASED_IMPORTED' }],
      },
      helpText: 'Taken from the rate on the source goods receipt.',
      section: 'Acquisition',
    },
    {
      key: 'acquisition_cost',
      label: 'Acquisition Cost',
      type: 'number',
      step: '0.01',
      min: 0,
      max: 99999999999999,
      createOnly: true,
      requiredWhen: {
        anyOf: [
          { key: 'entry_type', equals: ['BORN_ON_FARM', 'TRANSFERRED_IN'] },
        ],
        allOf: [
          { key: 'entry_type', equals: 'PURCHASED_LOCAL' },
          { key: 'source_receipt_id', equals: '' },
        ],
      },
      visibleWhen: {
        anyOf: [
          {
            key: 'entry_type',
            equals: ['PURCHASED_LOCAL', 'BORN_ON_FARM', 'TRANSFERRED_IN'],
          },
        ],
      },
      // With a Source GRN the cost is that GRN's unit cost, filled in when the GRN is picked (14 Oct).
      readOnlyWhenSet: 'source_receipt_id',
      helpText:
        "Purchase price or production cost per animal. Required if no Source GRN is selected; with one, it is the GRN's unit cost.",
      section: 'Acquisition',
    },
    // Equal to the Acquisition Cost, set by the service on save. Shown rather than
    // hidden because it is the figure the opening bio-asset value and the whole
    // amortisation schedule are built from. Read-only: the service recomputes it
    // on every write, so an entered figure would be overwritten.
    {
      key: 'total_opening_asset_value',
      label: 'Total Opening Asset Value',
      type: 'number',
      step: '0.01',
      min: 0,
      readOnly: true,
      createOnly: true,
      helpText: 'Equal to the Acquisition Cost. Calculated on save.',
      section: 'Acquisition',
    },
    // Lineage sits after Acquisition on purpose: the form's tabs follow the order of
    // these fields, and the tabs were asked for as Identification, Acquisition,
    // Lineage, then the rest (13 Oct 2026).
    // D42 (Rishi, 29 Sep): a parent is either a registered animal here — picked,
    // and the list is narrowed to the right sex so a boar is never offered as a
    // dam — or it is not, in which case the papers' serial number is typed
    // beside it. Rishi's addendum: both serial fields are available for EVERY
    // animal, whatever its entry type and whether or not a parent is picked, so
    // neither carries a visibleWhen, a requiredWhen or a dependsOn.
    {
      key: 'sire_animal_id',
      label: 'Sire (Father)',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/animal?gender=M',
      entityValueKey: 'animal_id',
      entityLabelKeys: ['animal_code', 'rfid_tag'],
      fills: [{ key: 'sire_serial_no', rowKeys: ['rfid_tag', 'animal_code'] }],
      section: 'Lineage',
      helpText:
        'A registered boar on this farm. Leave empty and use the serial number beside it when the sire is not registered here.',
    },
    {
      key: 'sire_serial_no',
      label: 'Sire Serial No.',
      type: 'text',
      maxLength: 100,
      readOnlyWhenSet: 'sire_animal_id',
      section: 'Lineage',
      helpText:
        'Filled in automatically when a Sire is selected. Type it only when the sire is not registered here, using the number on its papers.',
    },
    {
      key: 'dam_animal_id',
      label: 'Dam (Mother)',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/animal?gender=F',
      entityValueKey: 'animal_id',
      entityLabelKeys: ['animal_code', 'rfid_tag'],
      fills: [{ key: 'dam_serial_no', rowKeys: ['rfid_tag', 'animal_code'] }],
      section: 'Lineage',
      helpText:
        'A registered sow or gilt on this farm. Leave empty and use the serial number beside it when the dam is not registered here.',
    },
    {
      key: 'dam_serial_no',
      label: 'Dam Serial No.',
      type: 'text',
      maxLength: 100,
      readOnlyWhenSet: 'dam_animal_id',
      section: 'Lineage',
      helpText:
        'Filled in automatically when a Dam is selected. Type it only when the dam is not registered here, using the number on its papers.',
    },
    // Bio-Asset shows for males too (Rishi, 2026-09-15, reversing the
    // female-only call of 2026-09-08). Book value, amortisation and residual
    // value are IAS 41 figures that apply to any biological asset — a boar
    // included — and dispose() computes his gain or loss against book_value.
    // No. of Teats stays female-only: it is a gilt-selection measure (BBP §6).
    // Parity and litter totals below stay female-only as well; they count a
    // sow's farrowings.
    {
      key: 'current_bio_asset_value',
      label: 'Current Bio-Asset Value',
      type: 'number',
      step: '0.01',
      min: 0,
      hideInForm: true,
      helpText:
        "Worked out from the animal's bio-asset ledger (acquisition + capitalised cost - amortisation +/- fair value); it cannot be typed.",
      section: 'Bio-Asset',
    },
    {
      key: 'book_value',
      label: 'Book Value NBV',
      type: 'number',
      step: '0.01',
      min: 0,
      hideInForm: true,
      helpText:
        "Worked out from the animal's bio-asset ledger (acquisition + capitalised cost - amortisation +/- fair value); it cannot be typed.",
      section: 'Bio-Asset',
    },
    {
      key: 'total_amortised',
      label: 'Total Amortised',
      type: 'number',
      step: '0.01',
      min: 0,
      hideInForm: true,
      helpText:
        "Worked out from the animal's bio-asset ledger; it cannot be typed.",
      section: 'Bio-Asset',
    },
    {
      key: 'disposal_date',
      label: 'Disposal Date',
      type: 'date',
      hideInForm: true,
      helpText: 'Set via the Dispose action, not direct edit.',
      section: 'Bio-Asset',
    },
    {
      key: 'disposal_type',
      label: 'Disposal Type',
      type: 'text',
      hideInForm: true,
      helpText: 'Set via the Dispose action, not direct edit.',
      section: 'Bio-Asset',
    },
    {
      key: 'no_of_teats',
      label: 'No. of Teats',
      type: 'number',
      min: 1,
      max: 99,
      maxLength: 2,
      helpText: 'Count of functional teats (1–99).',
      visibleWhen: {
        allOf: [
          { key: 'gender', equals: 'F' },
          { key: 'animal_type', equals: ['SOW', 'GILT'] },
        ],
      },
      requiredWhen: {
        allOf: [
          { key: 'gender', equals: 'F' },
          { key: 'animal_type', equals: ['SOW', 'GILT'] },
        ],
      },
      section: 'Bio-Asset',
    },
    {
      key: 'tsi',
      label: 'TSI',
      type: 'number',
      step: '0.01',
      min: 0,
      max: 999,
      helpText: 'Total Sow Index score.',
      section: 'Bio-Asset',
    },
    // Grading is a whole number 0–99, typed rather than picked: the old
    // three-option select (1/2/3) could not record any other grade. Stored as
    // text in the varchar(20) column; the API DTO validates the same range.
    {
      key: 'grading',
      label: 'Grading',
      type: 'number',
      min: 0,
      max: 99,
      step: '1',
      maxLength: 2,
      helpText: 'Whole number from 0 to 99.',
      section: 'Bio-Asset',
    },
    {
      key: 'current_stage_id',
      label: 'Current Stage',
      type: 'select-entity',
      createOnly: true,
      required: true,
      entityEndpoint: '/stage?breedId={value}',
      entityValueKey: 'stage_id',
      entityLabelKeys: ['stage_code', 'stage_name'],
      dependsOn: 'breed_id',
      helpText: 'Stages configured for the selected breed.',
      section: 'Current Position',
    },
    {
      key: 'current_batch_id',
      label: 'Current Batch',
      type: 'select-entity',
      searchable: true,
      createOnly: true,
      entityEndpoint:
        '/batch?status=ACTIVE&trackingMode=ANIMAL_WISE&breedId={value}',
      entityValueKey: 'batch_id',
      entityLabelKeys: ['batch_no'],
      dependsOn: 'breed_id',
      helpText: 'Choose an active animal-wise batch for the selected breed.',
      section: 'Current Position',
    },
    // Not a column: it only narrows the Current Location list to Sheds or Pens.
    {
      key: 'location_type',
      label: 'Location Type',
      type: 'select',
      filterOnly: true,
      createOnly: true,
      defaultValue: 'PEN',
      options: [
        { value: 'SHED', label: 'Shed' },
        { value: 'PEN', label: 'Pen' },
      ],
      helpText:
        'Choose whether the animal is kept in a whole Shed or in a Pen.',
      section: 'Current Position',
    },
    {
      key: 'current_location_id',
      label: 'Current Location',
      type: 'select-entity',
      searchable: true,
      createOnly: true,
      entityEndpoint: '/location',
      entityValueKey: 'location_id',
      entityLabelKeys: ['location_code', 'location_name'],
      dependsOn: 'location_type',
      dependsOnMode: 'query',
      queryParams: { location_type: 'locationType' },
      helpText:
        'Choose where this animal is: a batch or a location on your farm.',
      section: 'Current Position',
    },
    // editOnly, not because they are uninteresting at registration but because
    // CreateAnimalDto does not accept them and the API runs
    // forbidNonWhitelisted — sending them on create would 400 the whole form.
    // A sow transferred in with a parity history gets it on the first edit.
    {
      key: 'parity_count',
      label: 'Parity Count',
      type: 'number',
      min: 0,
      editOnly: true,
      visibleWhen: { anyOf: [{ key: 'gender', equals: 'F' }] },
      hideStoredWhenHidden: true,
      helpText:
        'Completed pregnancies, incremented on weaning. Rolled up from farrowing records, so a manual figure is replaced at the next weaning.',
      section: 'Bio-Asset',
    },
    {
      key: 'total_piglets_born_live',
      label: 'Total Piglets Born Live',
      type: 'number',
      min: 0,
      editOnly: true,
      visibleWhen: { anyOf: [{ key: 'gender', equals: 'F' }] },
      section: 'Bio-Asset',
    },
    {
      key: 'total_piglets_weaned',
      label: 'Total Piglets Weaned',
      type: 'number',
      min: 0,
      editOnly: true,
      visibleWhen: { anyOf: [{ key: 'gender', equals: 'F' }] },
      section: 'Bio-Asset',
    },
    {
      key: 'productive_life_start',
      label: 'Productive Life Start',
      type: 'date',
      section: 'Production',
    },
    {
      key: 'expected_cull_date',
      label: 'Expected Cull Date',
      type: 'date',
      section: 'Production',
    },
    // Rishi, 14 Oct: when it actually left — derived by the API from the disposal (never edited here).
    {
      key: 'date_of_death',
      label: 'Date of Death',
      type: 'date',
      readOnly: true,
      hideInForm: true,
      section: 'Production',
    },
    {
      key: 'actual_cull_date',
      label: 'Actual Cull Date',
      type: 'date',
      readOnly: true,
      hideInForm: true,
      section: 'Production',
    },
    { key: 'notes', label: 'Notes', type: 'textarea', section: 'Production' },
  ],
};

// ── Inventory ────────────────────────────────────────────────────────────────

const itemCategory: MasterDataConfig = {
  key: 'item-category',
  label: 'Item Categories',
  description: 'Hierarchical classification for inventory items.',
  apiBase: '/item-category',
  idKey: 'category_id',
  codeField: 'category_code',
  codeFieldGenerated: true,
  group: 'Inventory',
  lookupFor: ['item'],
  columns: [
    { key: 'category_code', label: 'Code' },
    { key: 'category_name', label: 'Name' },
    { key: 'item_type', label: 'Item Type' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this category is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this category is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'category_code',
      label: 'Code',
      type: 'text',
      required: true,
      createOnly: true,
      helpText:
        'Leave blank to derive from the category name via the number series. After create, the code follows the series when the name changes.',
      placeholder: 'FEED',
    },
    {
      key: 'category_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Animal Feed Products',
    },
    {
      key: 'item_type',
      label: 'Item Type',
      type: 'select-entity',
      entityEndpoint: '/item-type',
      entityValueKey: 'type_code',
      entityLabelKeys: ['type_code', 'type_name'],
      helpText:
        "Assigns this category to an Item Type so it shows up in the Item form's Category picker once that type is chosen. Leave blank for a category not yet classified.",
    },
    {
      key: 'parent_category_id',
      label: 'Parent Category',
      type: 'select-entity',
      entityEndpoint: '/item-category',
      entityValueKey: 'category_id',
      entityLabelKeys: ['category_code', 'category_name'],
    },
  ],
};

const itemType: MasterDataConfig = {
  key: 'item-type',
  label: 'Item Types',
  description:
    'Item type classification (RAW_MATERIAL, CONSUMABLE, MEDICINE, ...) used by the Items master.',
  apiBase: '/item-type',
  idKey: 'item_type_id',
  codeField: 'type_code',
  codeFieldGenerated: true,
  group: 'Inventory',
  lookupFor: ['item'],
  columns: [
    { key: 'type_code', label: 'Code' },
    { key: 'type_name', label: 'Name' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this item type is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this item type is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    // createOnly: the code follows the ITEM_TYPE series after create — renaming
    // the type name recomposes it, refused while an item still carries the old
    // code. The field is create-only because UpdateItemTypeDto has no type_code,
    // and the global pipe's forbidNonWhitelisted would 400 the whole edit if the
    // form kept resending it.
    {
      key: 'type_code',
      label: 'Code',
      type: 'text',
      required: true,
      placeholder: 'RAW_MATERIAL',
      createOnly: true,
      helpText:
        'Leave blank to derive from the type name via the number series. After create, the code follows the series when the name changes. This is refused while an item still uses the old code.',
    },
    {
      key: 'type_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Raw Material',
    },
    { key: 'description', label: 'Description', type: 'textarea' },
  ],
};

const uom: MasterDataConfig = {
  key: 'uom',
  label: 'Units of Measure',
  singular: 'Unit of Measure',
  description: 'Measurement units used across items and transactions.',
  apiBase: '/uom',
  idKey: 'uom_id',
  codeField: 'uom_code',
  codeFieldGenerated: true,
  group: 'Inventory',
  // Freebuff task-3 item 7: the Inventory badge next to the page title reads as
  // an icon the client asked to remove; the sidebar grouping itself still works
  // off `group`, so only the chip is hidden here.
  hideGroupBadge: true,
  isPrimary: true,
  lookupFor: ['item', 'location', 'resource'],
  columns: [
    { key: 'uom_code', label: 'Code' },
    { key: 'uom_name', label: 'Name' },
    { key: 'uom_type', label: 'Type' },
    { key: 'is_base_uom', label: 'Base Unit' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this unit is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this unit is shared across all LOBs under the selected NOB.',
    },
    {
      key: 'company_id',
      label: 'Company (blank = global)',
      type: 'text',
      hideInForm: true,
    },
    {
      key: 'uom_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      helpText:
        'Leave blank to derive from the unit name via the number series, or type a standard symbol such as KG.',
      placeholder: 'KG',
    },
    {
      key: 'uom_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Kilogram',
      pattern: '[A-Za-z ]*',
      helpText:
        'Name of the unit (e.g. Kilogram, Litre). Letters and spaces only.',
    },
    {
      key: 'uom_type',
      label: 'UOM Type',
      type: 'select',
      required: true,
      options: ['WEIGHT', 'VOLUME', 'COUNT', 'AREA', 'TIME', 'OTHER'].map(
        (v) => ({ value: v, label: v }),
      ),
      // The consequence of the choice is invisible until a second base unit is
      // attempted: one base unit per type is what makes From × Factor = To
      // resolvable (uom.service.ts refuses a second base for the same type).
      helpText:
        'Classifies the unit: WEIGHT, VOLUME, COUNT, AREA, TIME or OTHER. Conversions always land on the base unit of the same type, and each type keeps exactly one base unit.',
    },
    { key: 'decimal_places', label: 'Decimal Places', type: 'number', min: 0 },
    { key: 'is_base_uom', label: 'Is Base Unit', type: 'boolean' },
  ],
};

/**
 * Conversion factors are not decoration: batch data entry prices a line through
 * them (see standardRate() in batch.service.ts), so a missing or wrong factor
 * silently mis-prices consumption — medicine was being costed per vial as if it
 * were per ml until a VIAL→ML factor of 100 was added. Until now the five API
 * endpoints behind this had no screen at all.
 */
const uomConversion: MasterDataConfig = {
  key: 'uom-conversion',
  label: 'UOM Conversions',
  description:
    'Conversion factors between units: From × Factor = To. Used to price data entry.',
  apiBase: '/uom/conversion',
  idKey: 'conversion_id',
  group: 'Inventory',
  tabOf: 'uom',
  tabLabel: 'UOM Conversions',
  supportsRestore: false,
  columns: [
    { key: 'conversion_code', label: 'Code' },
    { key: 'from_uom', label: 'From' },
    { key: 'to_uom', label: 'To' },
    // Column is decimal(18,8) — shows 2 places by default, or the To UOM's
    // own Decimal Places setting when one is configured (uom.service.ts joins
    // it in as to_uom_decimal_places). Display only; the stored value and the
    // form keep full precision.
    {
      key: 'conversion_factor',
      label: 'Factor',
      decimals: 2,
      decimalsFromKey: 'to_uom_decimal_places',
    },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this conversion is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this conversion is shared across all LOBs under the selected NOB.',
    },
    {
      key: 'company_id',
      label: 'Company (blank = global)',
      type: 'text',
      hideInForm: true,
    },
    {
      key: 'conversion_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      placeholder: 'CONV-001',
    },
    // The four fields below are the whole of the client's "UOM Conversion" sheet
    // (Unit Of Measure.xlsx). Their wording is the sheet's own, not a paraphrase.
    {
      key: 'item_id',
      label: 'Item',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/item',
      entityValueKey: 'item_id',
      entityLabelKeys: ['item_code', 'item_name'],
      helpText:
        'Leave blank for a factor that applies to every item using these units.',
    },
    // Both of these store a UOM *code* (the rows hold GRAM, KG, TONNE), which is
    // why the value key is uom_code and not uom_id. They were free-text boxes:
    // nothing stopped you typing a unit that does not exist, and the placeholders
    // invented a VIAL→ML example the client never wrote.
    {
      key: 'from_uom',
      label: 'From UOM',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/uom',
      entityValueKey: 'uom_code',
      entityLabelKeys: ['uom_code', 'uom_name'],
      helpText: 'Entry or purchase UOM.',
    },
    {
      key: 'to_uom',
      label: 'To UOM',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/uom',
      entityValueKey: 'uom_code',
      entityLabelKeys: ['uom_code', 'uom_name'],
      helpText: 'Base UOM. A factor always converts TO the base unit.',
    },
    {
      key: 'conversion_factor',
      label: 'Conversion Factor',
      type: 'number',
      step: '0.01',
      min: 0,
      required: true,
      placeholder: '50',
      helpText:
        'Multiply the From quantity to get the base quantity. 1 BAG = 50 KG, so the factor is 50.',
    },
  ],
};

const itemAttribute: MasterDataConfig = {
  key: 'item-attribute',
  label: 'Item Attributes',
  description:
    'Custom item attributes (e.g. Protein %, Colour) available to select when editing an item.',
  apiBase: '/item-attribute',
  idKey: 'attribute_id',
  group: 'Inventory',
  supportsNobLobFilter: true,
  tabOf: 'item',
  tabLabel: 'Item Attributes',
  columns: [
    { key: 'attribute_code', label: 'Code' },
    { key: 'attribute_name', label: 'Name' },
    // uom_code/uom_name come from item-attribute.service.ts's findAll join —
    // uom_id itself is a UUID and would render raw if used here directly.
    { key: 'uom_code', label: 'UOM' },
    { key: 'default_value', label: 'Value' },
  ],
  fields: [
    {
      key: 'company_id',
      label: 'Company (blank = global)',
      type: 'text',
      hideInForm: true,
    },
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText: 'Leave blank to make this attribute available across all NOBs.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank to make this attribute available across all LOBs under the selected NOB.',
    },
    {
      key: 'attribute_code',
      label: 'Code',
      type: 'text',
      required: true,
      createOnly: true,
      maxLength: 255,
      helpText:
        'Leave blank to derive from the attribute name via the number series. After create, the code follows the series when the name changes.',
      placeholder: 'PROTEIN_PCT',
    },
    {
      key: 'attribute_name',
      label: 'Name',
      type: 'text',
      required: true,
      maxLength: 100,
      placeholder: 'Protein %',
    },
    // Client review, 2026-09-21: replaces Data Type + Unit on the form. This
    // reverses the 2026-09-08 call below (TDD row 132's "(UOM master)")
    // against reusing uom_master here, on the client's own instruction — if
    // "PCT" or similar needs to exist for an attribute, it now goes into UOM
    // Master like any other unit, the same picker Primary/Output UOM use.
    {
      key: 'uom_id',
      label: 'UOM',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/uom',
      entityValueKey: 'uom_id',
      entityLabelKeys: ['uom_code', 'uom_name'],
      helpText: 'The unit this attribute is measured in, if it has one.',
    },
    {
      key: 'default_value',
      label: 'Value',
      type: 'number',
      step: '0.0001',
      min: 0,
      helpText:
        'Optional default/example value. Informational only. The actual value for each item is still entered on the Item form.',
    },
    // Data Type and Unit are off the form (data_type defaults to NUMBER at
    // create; unit is superseded by uom_id above) but kept for any row that
    // still carries them and for API/script use — not deleted, just not on
    // this screen. is_mandatory/affects_costing/is_variant likewise: none of
    // the three has a downstream consumer anywhere in the app (checked
    // 2026-09-21, same as mandatory_weight on Reason).
    {
      key: 'data_type',
      label: 'Data Type',
      type: 'select',
      hideInForm: true,
      options: ['TEXT', 'NUMBER'].map((v) => ({ value: v, label: v })),
    },
    { key: 'unit', label: 'Unit', type: 'text', hideInForm: true },
    {
      key: 'is_mandatory',
      label: 'Mandatory on every item in scope',
      type: 'boolean',
      hideInForm: true,
    },
    {
      key: 'affects_costing',
      label: 'Affects Costing',
      type: 'boolean',
      hideInForm: true,
    },
    {
      key: 'is_variant',
      label: 'Distinguishes Item Variants',
      type: 'boolean',
      hideInForm: true,
    },
  ],
};

const itemTemplateConfig: MasterDataConfig = {
  key: 'item-template',
  label: 'Item Templates',
  singular: 'Item Template',
  description:
    'Templates for creating items, with accounting and tracking defaults filled in.',
  apiBase: '/item-template',
  idKey: 'id',
  group: 'Inventory',
  tabOf: 'item',
  tabLabel: 'Item Templates',
  supportsNobLobFilter: false,
  columns: [
    { key: 'template_code', label: 'Code' },
    { key: 'template_description', label: 'Description' },
    { key: 'item_type', label: 'Item Type' },
    { key: 'category_code', label: 'Category' },
    { key: 'sub_category', label: 'Sub Category' },
    { key: 'valuation_method', label: 'Valuation Method' },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'template_code',
      label: 'Code',
      type: 'text',
      required: true,
      createOnly: true,
      maxLength: 20,
      placeholder: 'FEED-BROILER',
      helpText: 'Unique template identifier code (max 20 characters).',
    },
    {
      key: 'template_description',
      label: 'Description',
      type: 'text',
      placeholder: 'Broiler Starter Feed Template',
    },
    {
      key: 'no_series_id',
      label: 'Number Series',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/no-series',
      entityValueKey: 'id',
      entityLabelKeys: ['code', 'description'],
      helpText:
        'The sequential number series used to auto-generate item codes from this template.',
    },
    {
      key: 'item_type',
      label: 'Item Type',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/item-type',
      entityValueKey: 'type_code',
      entityLabelKeys: ['type_code', 'type_name'],
      helpText: 'Selected from Item Type Master.',
    },
    {
      key: 'category',
      label: 'Category',
      type: 'select-entity',
      entityEndpoint: '/item-category?rootOnly=true',
      entityValueKey: 'category_id',
      entityLabelKeys: ['category_code', 'category_name'],
      dependsOn: 'item_type',
      dependsOnMode: 'query',
      queryParams: { item_type: 'itemType' },
      requiresParent: true,
      helpText: 'Root category belonging to the selected Item Type.',
    },
    {
      key: 'sub_category',
      label: 'Sub Category',
      type: 'select-entity',
      entityEndpoint: '/item-category',
      entityValueKey: 'category_code',
      entityLabelKeys: ['category_code', 'category_name'],
      dependsOn: 'category',
      dependsOnMode: 'query',
      queryParams: { category: 'parentCategoryId' },
      requiresParent: true,
      helpText: 'Sub-category belonging to the selected Category.',
    },
    {
      key: 'valuation_method',
      label: 'Valuation Method',
      type: 'select',
      options: [
        { value: 'FIFO', label: 'FIFO' },
        { value: 'LIFO', label: 'LIFO' },
        { value: 'AVERAGE', label: 'Average' },
        { value: 'STANDARD', label: 'Standard' },
      ],
      defaultValue: 'FIFO',
      required: true,
    },
    {
      key: 'item_tracking',
      label: 'Item Tracking',
      type: 'select',
      options: [
        { value: 'NONE', label: 'None' },
        { value: 'LOT', label: 'Lot' },
        { value: 'SERIAL', label: 'Serial' },
      ],
      defaultValue: 'NONE',
    },
    {
      key: 'item_tracking_no_series_id',
      label: 'Tracking No. Series',
      type: 'select-entity',
      entityEndpoint: '/no-series',
      entityValueKey: 'id',
      entityLabelKeys: ['code', 'description'],
      helpText: 'Required when Item Tracking is LOT or SERIAL.',
      visibleWhen: {
        anyOf: [{ key: 'item_tracking', equals: ['LOT', 'SERIAL'] }],
      },
      requiredWhen: {
        anyOf: [{ key: 'item_tracking', equals: ['LOT', 'SERIAL'] }],
      },
    },
    {
      key: 'inventory_type',
      label: 'Inventory Type',
      type: 'select',
      options: [
        { value: 'INVENTORY', label: 'Inventory' },
        { value: 'NON_INVENTORY', label: 'Non-Inventory' },
        { value: 'SERVICE', label: 'Service' },
      ],
      defaultValue: 'INVENTORY',
    },
    {
      key: 'inventory_gl_account',
      label: 'Inventory GL Account',
      type: 'select-entity',
      entityEndpoint: '/gl-account',
      entityValueKey: 'account_code',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText: 'Default Chart of Accounts code for inventory valuation.',
    },
    {
      key: 'cogs_gl_account',
      label: 'COGS GL Account',
      type: 'select-entity',
      entityEndpoint: '/gl-account',
      entityValueKey: 'account_code',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText: 'Default Chart of Accounts code for Cost of Goods Sold.',
    },
    { key: 'qr_code_enabled', label: 'QR Code Enabled', type: 'boolean' },
    // No is_active checkbox here — new templates are always active; the row
    // toggle switch (supportsRestore now left at its default true) is how a
    // template is deactivated afterward.
  ],
};

// TDD row 13's inventory flag decides whether any of the stock-control numbers
// mean anything: an item that is not held in inventory has no balance to carry a
// minimum, a maximum, a reorder point or a shelf life. One shared gate, so the
// seven fields cannot drift apart.
const WHEN_INVENTORIED = { anyOf: [{ key: 'is_inventoriable', equals: true }] };

/**
 * Why an item's Tracking is locked: tracking can change only while nothing carries lot or serial numbers
 * for it — no stock on hand and no open document (the API's `trackingBlockers`). The row carries both counts.
 */
const trackingLockReason = (
  row: Record<string, unknown>,
): string | undefined => {
  const onHand = Number(row.on_hand_qty ?? 0);
  const open = Number(row.open_documents ?? 0);
  const parts: string[] = [];
  if (onHand > 0)
    parts.push(
      `${onHand} ${String(row.uom_primary ?? '')} on hand. Consume it or adjust it out first`.replace(
        '  ',
        ' ',
      ),
    );
  if (open > 0)
    parts.push(
      `${open} open document${open === 1 ? '' : 's'} name this item. Post or cancel ${open === 1 ? 'it' : 'them'} first`,
    );
  return parts.join(' · ') || undefined;
};

// The Bio Asset Costing tab of the Item Card (TDD, Item Card customization and row 8). It is for a biological asset only; a term shows once the
// method that uses it is chosen. Once an animal of the item has been charged by a costing run the terms are fixed (the API refuses a change too).
const BIO_SECTION = 'Bio Asset Costing';
const bioWhen = (
  methods: string[],
  extra: Array<{ key: string; equals: string | string[] }> = [],
): NonNullable<MasterDataField['visibleWhen']> => ({
  allOf: [
    { key: 'is_biological_asset', equals: true },
    { key: 'bio_costing_method', equals: methods },
    ...extra,
  ],
});
const BIO_ANY = bioWhen(['AMORTIZATION', 'FAIR_VALUE']);
const BIO_AMORT = bioWhen(['AMORTIZATION']);
const bioLock: Pick<MasterDataField, 'lockWhenRowFlag' | 'lockReason'> = {
  lockWhenRowFlag: 'bio_costing_locked',
  lockReason: () =>
    'an animal of this item has been charged by a costing run, so its costing terms are fixed',
};
const item: MasterDataConfig = {
  key: 'item',
  owner: 'BC',
  bcNote:
    'BBP-1 §1.5: \u201CItems (feed, medicine, vaccine, semen dose, overhead supplies) are CREATED IN D365BC only. NAVFarm cannot create items independently.\u201D',
  bcFields: [
    { key: 'item_code', label: 'Item No.' },
    { key: 'item_name', label: 'Description' },
    { key: 'uom_primary', label: 'Base Unit of Measure' },
    { key: 'item_type', label: 'Item Type' },
    { key: 'bc_lot_nos', label: 'Lot Nos.' },
    { key: 'withdrawal_days', label: 'Withdrawal Days' },
    { key: 'bc_inventory_posting_group', label: 'Inventory Posting Group' },
    {
      key: 'bc_gen_prod_posting_group',
      label: 'General Product Posting Group',
    },
    { key: 'inventory_gl_account', label: 'Inventory GL Account' },
    { key: 'cogs_gl_account', label: 'COGS GL Account' },
    { key: 'bc_consumption_gl_account', label: 'Consumption GL Account' },
  ],
  label: 'Items',
  description: 'Inventory item master — raw materials, finished goods, assets.',
  apiBase: '/item',
  idKey: 'item_id',
  group: 'Inventory',
  isPrimary: true,
  // Classification belongs on the list. An item's identity here is its type,
  // its category and its sub-category — the three questions the form asks in
  // that order, and the three segments its own code is built from — yet the
  // list showed only the type, so the category an item was filed under could
  // not be seen without opening it.
  //
  // category_code is joined by the API. The column itself holds a UUID, and a
  // list rendering it raw would show the reader a UUID; sub_category already
  // stores the child category's own code and needs no join.
  columns: [
    { key: 'item_code', label: 'Code' },
    { key: 'item_name', label: 'Name' },
    { key: 'item_type', label: 'Type' },
    { key: 'feed_form', label: 'Feed Form' },
    { key: 'category_code', label: 'Category' },
    { key: 'sub_category', label: 'Sub Category' },
    { key: 'template_code', label: 'Template' },
    { key: 'uom_primary', label: 'UOM' },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'item_template_id',
      label: 'Item Template ID',
      type: 'text',
      hideInForm: true,
    },
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this item is used across all business verticals.',
      section: 'Classification',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this item is used across all LOBs under the selected NOB.',
      section: 'Classification',
    },
    {
      key: 'item_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      aliases: ['Master Code', 'Identifier', 'ID', 'Item Code'],
      helpText: 'Assigned from the Item number series; can be customized.',
      section: 'Identification',
    },
    {
      key: 'item_type',
      label: 'Item Type',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/item-type',
      entityValueKey: 'type_code',
      entityLabelKeys: ['type_code', 'type_name'],
      section: 'Identification',
    },
    // Rishi 12 Oct: an item of a feed type says whether it is Bulk or Bagged (replaces separate FEED_BULK / FEED_BAG types).
    {
      key: 'feed_form',
      label: 'Feed Form',
      type: 'select',
      options: [
        { value: 'BULK', label: 'Bulk' },
        { value: 'BAGGED', label: 'Bagged' },
      ],
      visibleWhen: { anyOf: [{ key: 'item_type', startsWith: 'FEED' }] },
      helpText: 'Bulk (silo) or Bagged. Feed item types only.',
      section: 'Identification',
    },
    {
      key: 'item_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Sow lactation feed',
      section: 'Identification',
    },
    {
      // Depends on Item Type via the query mechanism, not path substitution — a
      // category is not nested under a type in the URL, it's filtered by it. See
      // resolveEndpoint()'s doc comment above for the general mechanism.
      // requiresParent is what makes the field appear only once there is an Item
      // Type to filter by, and only if that filter leaves something to choose;
      // an earlier note here described the opposite behaviour, which is what the
      // field did before requiresParent was added.
      // rootOnly: a Category picker must offer categories, not sub-categories —
      // without it the list showed FEED-STARTER and MED-VACCINE next to their
      // own parents. Sub-categories are reached through the Sub Category field
      // below, which filters to children of whatever is chosen here.
      key: 'category_id',
      label: 'Category',
      type: 'select-entity',
      entityEndpoint: '/item-category?rootOnly=true',
      entityValueKey: 'category_id',
      entityLabelKeys: ['category_code', 'category_name'],
      dependsOn: 'item_type',
      dependsOnMode: 'query',
      queryParams: { item_type: 'itemType' },
      requiresParent: true,
      section: 'Identification',
    },
    {
      // A sub-category is just a category whose parent_category_id is the chosen
      // Category (no separate table) — filtered the same way, by parentCategoryId.
      // sub_category stays the free-text column it always was; this field now
      // writes the chosen category's category_code into it instead of typed text.
      key: 'sub_category',
      label: 'Sub Category',
      type: 'select-entity',
      entityEndpoint: '/item-category',
      entityValueKey: 'category_code',
      entityLabelKeys: ['category_code', 'category_name'],
      dependsOn: 'category_id',
      dependsOnMode: 'query',
      queryParams: { category_id: 'parentCategoryId' },
      requiresParent: true,
      section: 'Identification',
      helpText:
        "Optional. Lists categories whose parent is the selected Category above. Create one there first if the subcategory you need doesn't exist yet.",
    },
    // Left unfiltered: an item's primary/secondary UOM legitimately spans every
    // uom_type — KG for feed, LITER for medicine, BAG or HEAD for others — there is
    // no single obviously-correct type to narrow this picker to.
    {
      key: 'uom_primary',
      label: 'Primary UOM',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/uom',
      entityValueKey: 'uom_code',
      entityLabelKeys: ['uom_code', 'uom_name'],
      excludeValuesOf: ['uom_secondary'],
      section: 'Units & Valuation',
    },
    {
      key: 'uom_secondary',
      // A living asset has one unit only (client, 18 Nov).
      visibleWhen: { allOf: [{ key: 'is_biological_asset', notEquals: true }] },
      label: 'Secondary UOM',
      type: 'select-entity',
      entityEndpoint: '/uom',
      entityValueKey: 'uom_code',
      entityLabelKeys: ['uom_code', 'uom_name'],
      excludeValuesOf: ['uom_primary'],
      section: 'Units & Valuation',
    },
    {
      // Item Master Template: "Auto-filled from uom_conversion_master. 1
      // secondary = N primary." Shown read-only when that table already holds
      // the pair; asked for, and recorded there, when it does not.
      key: 'uom_conversion_factor',
      // A living asset has one unit only (client, 18 Nov).
      visibleWhen: { allOf: [{ key: 'is_biological_asset', notEquals: true }] },
      label: 'UOM Conversion Factor',
      type: 'number',
      step: '0.000001',
      min: 0,
      section: 'Units & Valuation',
      derivedFrom: {
        endpoint: '/uom/conversion',
        params: { uom_primary: 'fromUom', uom_secondary: 'toUom' },
        valueKey: 'conversion_factor',
        missingHelpText:
          'No conversion exists for these units yet. Enter it once and it is saved to UOM Conversion.',
      },
      helpText:
        'Choose a Primary and Secondary UOM; the factor comes from UOM Conversion.',
    },
    {
      key: 'valuation_method',
      label: 'Valuation Method',
      type: 'select-entity',
      lockWhenRowFlag: 'valuation_locked',
      lockReason: (row) =>
        row.is_biological_asset
          ? 'a biological asset keeps its normal costing method. Its costing is on the Bio Asset Costing tab'
          : 'this item already has inventory entries. Create a new item for a different valuation method',
      entityEndpoint: '/costing-method',
      entityValueKey: 'method_code',
      entityLabelKeys: ['method_code', 'method_name'],
      helpText:
        'Leave blank to inherit the LOB default. Cannot be changed once the item has inventory entries, or once it is a biological asset.',
      section: 'Units & Valuation',
    },
    // Asked immediately after the method that demands it, and only then: on any
    // other method the cost is not merely optional, it has no meaning.
    {
      key: 'standard_cost',
      label: 'Standard Cost',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Units & Valuation',
      visibleWhen: { anyOf: [{ key: 'valuation_method', equals: 'STANDARD' }] },
      // Rishi, 2 Nov: hidden on edit too when the item is not Standard, even if an old cost is stored.
      hideStoredWhenHidden: true,
      requiredWhen: {
        anyOf: [{ key: 'valuation_method', equals: 'STANDARD' }],
      },
      helpText: 'Per Primary UOM. Required when Valuation Method is STANDARD.',
    },
    // TDD row 11 asks for one three-way choice — LOT, SERIAL or neither. The
    // table carries two independent flags, so the form could tick both, a state
    // the requirement has no name for and no downstream code reads. Neither
    // control here is a column: the gate is "is either flag set", and the
    // segmented choice writes the pair (see booleanColumns in types.ts).
    //
    // The series also used to sit in the Classification card, beside Nature of
    // Business, while the switches that make it mandatory sat in another card
    // entirely. All three now stand together, in the order they are decided.
    {
      key: 'is_tracked',
      label: 'Item Tracking',
      type: 'boolean',
      filterOnly: true,
      lockWhenRowFlag: 'tracking_locked',
      lockReason: trackingLockReason,
      seedFromAnyTrue: ['is_lot_tracked', 'is_serial_tracked'],
      clearsWhenOff: { tracking_type: '', tracking_series_id: '' },
      helpText:
        'Track individual lots or serial numbers of this item through the chain.',
      section: 'Tracking',
    },
    {
      key: 'tracking_type',
      label: 'Tracked By',
      type: 'select',
      control: 'toggle',
      filterOnly: true,
      lockWhenRowFlag: 'tracking_locked',
      lockReason: trackingLockReason,
      options: [
        { value: 'LOT', label: 'Lot' },
        { value: 'SERIAL', label: 'Serial' },
      ],
      defaultValue: 'LOT',
      booleanColumns: { LOT: 'is_lot_tracked', SERIAL: 'is_serial_tracked' },
      visibleWhen: { anyOf: [{ key: 'is_tracked', equals: true }] },
      requiredWhen: { anyOf: [{ key: 'is_tracked', equals: true }] },
      section: 'Tracking',
    },
    // The lot or serial number series, filtered to whichever Tracked By says.
    // It was removed on 2026-09-09 because the picker offered BREED and
    // CUSTOMER and no LOT or SERIAL series existed; restored 2026-09-15 on
    // Rishi's call, as decisions.md "Item tracking is one three-way choice"
    // already records. The segmented value passes straight through as
    // ?documentType=, so a Lot item is only ever offered LOT series. Tracked By
    // is its parent, so switching Lot to Serial clears the choice, and the API
    // clears the column when tracking is turned off.
    {
      key: 'tracking_series_id',
      label: 'Tracking No. Series',
      type: 'select-entity',
      lockWhenRowFlag: 'tracking_locked',
      lockReason: trackingLockReason,
      entityEndpoint: '/no-series',
      entityValueKey: 'id',
      entityLabelKeys: ['code', 'description'],
      dependsOn: 'tracking_type',
      dependsOnMode: 'query',
      queryParams: { tracking_type: 'document_type' },
      requiresParent: true,
      labelWhen: {
        key: 'tracking_type',
        labels: { LOT: 'Lot No. Series', SERIAL: 'Serial No. Series' },
      },
      visibleWhen: { anyOf: [{ key: 'is_tracked', equals: true }] },
      requiredWhen: { anyOf: [{ key: 'is_tracked', equals: true }] },
      helpText:
        'The number series lot or serial numbers for this item are issued from.',
      section: 'Tracking',
    },
    // The columns the segmented control above writes. Kept in the config so the
    // record view can still state which kind of tracking is in force — each is
    // shown only when it is the one that is set, so an item never reads back a
    // pair of flags where the form asked one question.
    {
      key: 'is_lot_tracked',
      label: 'Lot Tracked',
      type: 'boolean',
      hideInForm: true,
      readOnly: true,
      hideInTable: true,
      visibleWhen: { anyOf: [{ key: 'is_lot_tracked', equals: true }] },
      section: 'Tracking',
    },
    {
      key: 'is_serial_tracked',
      label: 'Serial Tracked',
      type: 'boolean',
      hideInForm: true,
      readOnly: true,
      hideInTable: true,
      visibleWhen: { anyOf: [{ key: 'is_serial_tracked', equals: true }] },
      section: 'Tracking',
    },
    {
      key: 'is_biological_asset',
      label: 'Living Asset',
      type: 'boolean',
      section: 'Identification',
    },
    {
      key: 'is_inventoriable',
      label: 'Inventoriable',
      type: 'boolean',
      visibleWhen: { allOf: [{ key: 'is_biological_asset', notEquals: true }] },
      helpText:
        'Held as stock, with a balance and a valuation. Off for services and consumables that are expensed on receipt.',
      section: 'Inventory',
    },
    // Incoming QC (3 Nov). A QC-required item is not written to the inventory ledger when it is received: an inspection is raised and the
    // entry is posted when the inspection is completed and accepted. Its checks are on the QC Specification button of the item card.
    {
      key: 'is_qc_required',
      label: 'QC Required',
      type: 'boolean',
      visibleWhen: { allOf: [{ key: 'is_biological_asset', notEquals: true }] },
      helpText:
        'Each received lot is inspected first. It enters stock only when the QC inspection is completed and accepted. Add the checks under QC Specification.',
      section: 'Inventory',
    },
    // QC rounds (0263, the client's semen QC): an inspection of this item is done in this many dated rounds, the first on the receipt or
    // collection date and one more each following day. The lot enters stock only after the last round passes.
    {
      key: 'qc_rounds',
      label: 'QC Rounds',
      type: 'number',
      step: '1',
      min: 1,
      max: 10,
      visibleWhen: { allOf: [{ key: 'is_qc_required', equals: true }] },
      helpText:
        'How many daily checks a lot needs before it passes. 1 = a single check. Semen: 5 (collection day + 4 days). A transfer receipt at a farm is always one check.',
      section: 'Inventory',
    },
    // Semen item (0266): only items marked so are offered for a semen collection, a semen request and a breeding line's semen item.
    {
      key: 'is_semen',
      label: 'Semen Item',
      type: 'boolean',
      visibleWhen: { allOf: [{ key: 'is_biological_asset', notEquals: true }] },
      helpText:
        "Boar semen, counted in doses. Only semen items can be collected, requested by a farm or set as a breeding line's semen item.",
      section: 'Inventory',
    },
    {
      key: 'min_stock_level',
      label: 'Min Stock Level',
      type: 'number',
      step: '0.01',
      min: 0,
      visibleWhen: WHEN_INVENTORIED,
      section: 'Inventory',
    },
    {
      key: 'max_stock_level',
      label: 'Max Stock Level',
      type: 'number',
      step: '0.01',
      min: 0,
      visibleWhen: WHEN_INVENTORIED,
      section: 'Inventory',
    },
    // TDD Master Setup §2 / Loading Sheet row 65: the feed diet number, 1 to 14.
    {
      key: 'diet_no',
      label: 'Diet No.',
      type: 'number',
      min: 1,
      max: 14,
      step: '1',
      nativeNumber: true,
      visibleWhen: { anyOf: [{ key: 'item_type', equals: 'FEED' }] },
      helpText: 'Feed diet number, 1 to 14.',
      section: 'Inventory',
    },
    {
      key: 'reorder_level',
      label: 'Reorder Level',
      type: 'number',
      step: '0.01',
      min: 0,
      visibleWhen: WHEN_INVENTORIED,
      section: 'Inventory',
    },
    {
      key: 'lead_time_days',
      label: 'Lead Time (days)',
      type: 'number',
      min: 0,
      visibleWhen: WHEN_INVENTORIED,
      helpText: 'Procurement lead time, for feed/stock forecast planning.',
      section: 'Inventory',
    },
    {
      key: 'shelf_life_days',
      label: 'Shelf Life (days)',
      type: 'number',
      min: 0,
      visibleWhen: WHEN_INVENTORIED,
      section: 'Inventory',
    },
    // Genuinely sub-zero (frozen vaccine/semen storage) — no min.
    {
      key: 'storage_temp_min',
      label: 'Storage Temp Min (°C)',
      type: 'number',
      step: '0.01',
      visibleWhen: WHEN_INVENTORIED,
      section: 'Inventory',
    },
    {
      key: 'storage_temp_max',
      label: 'Storage Temp Max (°C)',
      type: 'number',
      step: '0.01',
      visibleWhen: WHEN_INVENTORIED,
      section: 'Inventory',
    },
    {
      // Medicines and vaccines only (Rishi, 2026-09-15 — supersedes showing it
      // for any inventoried item). The withdrawal period is a food-safety block
      // that animal disposal reads before a slaughter is allowed; on feed or a
      // consumable it means nothing, and the API now clears it for other types.
      key: 'withdrawal_days',
      label: 'Withdrawal Period (days)',
      type: 'number',
      min: 0,
      max: 99,
      section: 'Inventory',
      visibleWhen: {
        anyOf: [{ key: 'item_type', equals: ['MEDICINE', 'VACCINE'] }],
      },
      requiredWhen: {
        anyOf: [{ key: 'item_type', equals: ['MEDICINE', 'VACCINE'] }],
      },
      helpText:
        'Up to 99 days. Required for MEDICINE/VACCINE items. Minimum days after last administration before an animal treated with this item may be slaughtered.',
    },
    {
      key: 'is_qr_enabled',
      label: 'QR Tracking Enabled',
      type: 'boolean',
      section: 'Tracking',
    },
    {
      key: 'item_image_url',
      label: 'Item Photo',
      type: 'image',
      section: 'Identification',
    },
    {
      // The accounts of an item are set once in a Posting Group (Finance, Posting Groups) and picked here. A stock item takes an inventory
      // group (stock and cost-of-sales accounts); a biological item a biological group (the animal accounts its costing method uses).
      // The list is inventory groups unless the item is a biological asset; the API takes the last `kind` it is sent.
      key: 'posting_group_id',
      label: 'Posting Group',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-posting-group?isActive=true&kind=INVENTORY',
      entityValueKey: 'posting_group_id',
      entityLabelKeys: ['group_code', 'group_name'],
      dependsOn: 'is_biological_asset',
      dependsOnMode: 'query',
      queryParams: { is_biological_asset: 'kind' },
      queryValueMap: { is_biological_asset: { true: 'BIOLOGICAL' } },
      helpText:
        'The group that holds this item\u2019s GL accounts: an inventory group for a stock item, a biological group for an animal item (its accounts must cover the costing method). Set the accounts under Posting Groups. Once the item\u2019s animals have been charged, a group can still be picked if its accounts are the ones already charged; it may add a fair value adjustment account the item does not have yet.',
      section: 'Accounting',
      // Not locked with the costing terms (bioLock): the API refuses a group that would change an account a run has charged, and lets a first fair value
      // adjustment account through (0268). Locking the field here left a charged item with no group no way to name that account at all.
    },
    {
      key: 'posting_group_accounts',
      label: 'Accounts From The Group',
      type: 'textarea',
      readOnly: true,
      hideInForm: false,
      helpText: 'Read only. Change them on the Posting Group, not on the item.',
      visibleWhen: {
        allOf: [
          { key: 'posting_group_accounts', notEquals: ['', null, undefined] },
        ],
      },
      section: 'Accounting',
    },
    {
      key: 'is_blocked',
      label: 'Blocked',
      type: 'boolean',
      helpText:
        'A blocked item stays visible/historical but cannot be transacted.',
      section: 'Accounting',
    },
    // ── Bio Asset Costing (TDD Item Card). Leave the method empty on a biological item that is not costed yet (PIGLETS, Finisher). ──
    {
      key: 'bio_costing_method',
      label: 'FA/Bio Asset Costing Method',
      type: 'select',
      options: [
        { value: 'AMORTIZATION', label: 'Amortization' },
        { value: 'FAIR_VALUE', label: 'Fair Value' },
      ],
      visibleWhen: { allOf: [{ key: 'is_biological_asset', equals: true }] },
      helpText:
        'How the animals of this item are costed. Leave empty for an item that is not costed (yet).',
      section: BIO_SECTION,
      ...bioLock,
    },
    {
      key: 'bio_gender',
      label: 'Gender',
      type: 'select',
      options: [
        { value: 'F', label: 'Female (sow)' },
        { value: 'M', label: 'Male (boar)' },
      ],
      visibleWhen: BIO_ANY,
      helpText:
        'Which animals the item stands for; the residual value applies to females.',
      section: BIO_SECTION,
      ...bioLock,
    },
    {
      key: 'bio_start_age_weeks',
      label: 'Start Period (weeks of age)',
      type: 'number',
      min: 0,
      step: '1',
      nativeNumber: true,
      visibleWhen: BIO_ANY,
      requiredWhen: BIO_ANY,
      helpText:
        'Amortization / Fair Value starts when the animal reaches this age (for example, sow 33 and boar 26).',
      section: BIO_SECTION,
      ...bioLock,
    },
    {
      key: 'bio_useful_life_months',
      label: 'Useful Life (months)',
      type: 'number',
      min: 1,
      step: '1',
      nativeNumber: true,
      visibleWhen: BIO_AMORT,
      requiredWhen: BIO_AMORT,
      helpText: 'Counted from birth (for example, female 36 and male 18).',
      section: BIO_SECTION,
      ...bioLock,
    },
    {
      key: 'bio_residual_rule',
      label: 'Residual Value',
      type: 'select',
      options: [
        { value: 'NONE', label: 'None' },
        { value: 'FIXED', label: 'Fixed amount' },
        { value: 'WEIGHT_X_PRICE', label: 'Weight × price per kg' },
      ],
      defaultValue: 'NONE',
      visibleWhen: BIO_AMORT,
      section: BIO_SECTION,
      ...bioLock,
    },
    {
      key: 'bio_residual_fixed_amount',
      label: 'Residual Amount',
      type: 'number',
      min: 0,
      step: '0.01',
      visibleWhen: bioWhen(
        ['AMORTIZATION'],
        [{ key: 'bio_residual_rule', equals: 'FIXED' }],
      ),
      requiredWhen: bioWhen(
        ['AMORTIZATION'],
        [{ key: 'bio_residual_rule', equals: 'FIXED' }],
      ),
      section: BIO_SECTION,
      ...bioLock,
    },
    {
      key: 'bio_residual_weight_kg',
      label: 'Residual Weight (kg)',
      type: 'number',
      min: 0,
      step: '0.001',
      visibleWhen: bioWhen(
        ['AMORTIZATION'],
        [{ key: 'bio_residual_rule', equals: 'WEIGHT_X_PRICE' }],
      ),
      requiredWhen: bioWhen(
        ['AMORTIZATION'],
        [{ key: 'bio_residual_rule', equals: 'WEIGHT_X_PRICE' }],
      ),
      section: BIO_SECTION,
      ...bioLock,
    },
    {
      key: 'bio_residual_price_per_kg',
      label: 'Residual Price per kg',
      type: 'number',
      min: 0,
      step: '0.01',
      visibleWhen: bioWhen(
        ['AMORTIZATION'],
        [{ key: 'bio_residual_rule', equals: 'WEIGHT_X_PRICE' }],
      ),
      requiredWhen: bioWhen(
        ['AMORTIZATION'],
        [{ key: 'bio_residual_rule', equals: 'WEIGHT_X_PRICE' }],
      ),
      section: BIO_SECTION,
      ...bioLock,
    },
    {
      key: 'bio_residual_total',
      label: 'Total Residual Value',
      type: 'number',
      readOnly: true,
      visibleWhen: bioWhen(
        ['AMORTIZATION'],
        [{ key: 'bio_residual_rule', equals: 'WEIGHT_X_PRICE' }],
      ),
      helpText:
        'Residual Weight × Residual Price per kg, worked out for you. Not stored; only weight and price are saved.',
      section: BIO_SECTION,
    },
    {
      key: 'bio_run_frequency',
      label: 'Frequency',
      type: 'select',
      options: [
        { value: 'WEEKLY', label: 'Weekly' },
        { value: 'MONTHLY', label: 'Monthly' },
        { value: 'QUARTERLY', label: 'Quarterly' },
        { value: 'YEARLY', label: 'Yearly' },
      ],
      defaultValue: 'MONTHLY',
      visibleWhen: BIO_ANY,
      section: BIO_SECTION,
      ...bioLock,
    },
    {
      key: 'bio_day_basis',
      label: 'Days in a Period',
      type: 'select',
      options: [
        {
          value: 'FREQUENCY_DAYS',
          label: 'Frequency days (7 / 30 / 90 / 360)',
        },
        { value: 'ACTUAL', label: 'Actual days' },
      ],
      defaultValue: 'FREQUENCY_DAYS',
      visibleWhen: BIO_ANY,
      section: BIO_SECTION,
      ...bioLock,
    },
    {
      key: 'bio_auto_post',
      label: 'Post Scheduled Runs Automatically',
      type: 'boolean',
      visibleWhen: BIO_ANY,
      helpText:
        'Off: a scheduled run is calculated and waits for a person to post it.',
      section: BIO_SECTION,
    },
    {
      // A Mandatory attribute is on every item in scope, so the form opens with
      // a row for each one already in place and no way to take it out. The
      // value is still typed per item; it is the row that is not optional.
      key: 'attributes',
      label: 'Attribute Values',
      type: 'json',
      section: 'Identification',
      requiredRows: {
        endpoint: '/item-attribute',
        flag: 'is_mandatory',
        key: 'attribute_id',
      },
      jsonListKeys: ['attribute_id', 'attribute_value'],
      jsonRow: [
        {
          key: 'attribute_id',
          label: 'Attribute',
          type: 'select-entity',
          entityEndpoint: '/item-attribute',
          entityValueKey: 'attribute_id',
          entityLabelKeys: ['attribute_code', 'attribute_name'],
        },
        {
          key: 'attribute_value',
          label: 'Value',
          type: 'text',
          placeholder: '8.5',
        },
      ],
    },
  ],
};

// ── Livestock & Health ────────────────────────────────────────────────────────

const species: MasterDataConfig = {
  key: 'species',
  label: 'Species',
  singular: 'Species',
  description: 'Base species catalog used by breeds.',
  apiBase: '/species',
  idKey: 'species_id',
  group: 'Livestock & Health',
  lookupFor: ['breed'],
  columns: [
    { key: 'species_code', label: 'Code' },
    { key: 'species_name', label: 'Name' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this species is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this species is shared across all LOBs under the selected NOB.',
    },
    {
      key: 'company_id',
      label: 'Company (blank = global)',
      type: 'text',
      hideInForm: true,
    },
    {
      key: 'species_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      helpText:
        'Leave blank to derive from the species name via the number series.',
      placeholder: 'PIG',
    },
    {
      key: 'species_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Domestic Pig',
    },
  ],
};

const breed: MasterDataConfig = {
  key: 'breed',
  label: 'Breeds',
  description: 'Breed benchmarks for growth, FCR, mortality and reproduction.',
  apiBase: '/breed',
  idKey: 'breed_id',
  codeField: 'breed_code',
  codeFieldGenerated: true,
  group: 'Livestock & Health',
  isPrimary: true,
  supportsNobLobFilter: true,
  columns: [
    { key: 'breed_code', label: 'Code' },
    { key: 'breed_name', label: 'Name' },
    { key: 'breed_type', label: 'Type' },
  ],
  fields: [
    {
      key: 'company_id',
      label: 'Company (blank = global)',
      type: 'text',
      hideInForm: true,
    },
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      section: 'Identification',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this breed applies to all LOBs under the selected NOB.',
      section: 'Identification',
    },
    {
      key: 'breed_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      helpText:
        'Leave blank to derive from the breed name via the BREED series; can be customized.',
      section: 'Identification',
    },
    {
      key: 'breed_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Yorkshire',
      section: 'Identification',
    },
    {
      key: 'species_id',
      label: 'Species',
      type: 'select-entity',
      entityEndpoint: '/species',
      entityValueKey: 'species_id',
      entityLabelKeys: ['species_code', 'species_name'],
      section: 'Identification',
    },
    {
      key: 'breed_type',
      label: 'Breed Type',
      type: 'select',
      section: 'Identification',
      // Piggery is the only line of business in scope, so the poultry, aquaculture
      // and agri types (BROILER, LAYER, DAIRY, BEEF, TREE, FISH) are not offered —
      // a pig farm being asked to choose "Tree" or "Layer" is the LOB taxonomy
      // leaking into the form. MEAT is what all existing breeds already use.
      options: ['MEAT', 'BREEDER', 'DUAL_PURPOSE'].map((v) => ({
        value: v,
        label: v.replace(/_/g, ' '),
      })),
    },
    {
      key: 'description',
      label: 'Description',
      type: 'text',
      maxLength: 50,
      section: 'Identification',
    },
    {
      key: 'avg_growth_rate_g_day',
      label: 'Avg Growth Rate (g/day)',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Growth & Performance',
    },
    {
      key: 'avg_fcr',
      label: 'Avg FCR',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Growth & Performance',
    },
    {
      key: 'avg_mortality_pct',
      label: 'Avg Mortality %',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Growth & Performance',
    },
    {
      key: 'avg_yield_per_unit',
      label: 'Avg Yield per Unit',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Growth & Performance',
    },
    {
      key: 'gestation_days',
      label: 'Gestation Days',
      type: 'number',
      min: 0,
      section: 'Reproduction — Female (Sow)',
    },
    {
      key: 'lactation_days',
      label: 'Lactation Days',
      type: 'number',
      min: 0,
      section: 'Reproduction — Female (Sow)',
    },
    {
      key: 'avg_litter_size_born',
      label: 'Avg Litter Size Born',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Reproduction — Female (Sow)',
    },
    {
      key: 'avg_litter_size_weaned',
      label: 'Avg Litter Size Weaned',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Reproduction — Female (Sow)',
    },
    {
      key: 'avg_weaning_weight_kg',
      label: 'Avg Weaning Weight (KG)',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Reproduction — Female (Sow)',
    },
    {
      key: 'farrowing_rate_pct',
      label: 'Farrowing Rate %',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Reproduction — Female (Sow)',
    },
    {
      key: 'productive_life_months',
      label: 'Productive Life (months)',
      type: 'number',
      min: 0,
      section: 'Reproduction — Female (Sow)',
    },
    {
      key: 'productive_life_cycles',
      label: 'Productive Life Cycles',
      type: 'number',
      min: 0,
      helpText:
        'Expected number of parities in productive life. A parity count only applies to a female.',
      section: 'Reproduction — Female (Sow)',
    },
    {
      key: 'boar_doses_per_week',
      label: 'Doses per Week',
      type: 'number',
      step: '0.01',
      min: 0,
      helpText: 'Semen doses collected per week. A male KPI.',
      section: 'Reproduction — Male (Boar)',
    },
    {
      key: 'boar_productive_life_months',
      label: 'Boar Productive Life (months)',
      type: 'number',
      min: 0,
      helpText:
        'How long a boar stays productive. Amortisation input for a male.',
      section: 'Reproduction — Male (Boar)',
    },
    {
      key: 'mature_age_months',
      label: 'Mature Age (months)',
      type: 'number',
      min: 0,
      section: 'Productive Life',
    },
    {
      key: 'residual_value_pct',
      label: 'Residual Value %',
      type: 'number',
      step: '0.01',
      min: 0,
      helpText:
        'Salvage value as percent of opening asset value. Amortisation input.',
      section: 'Productive Life',
    },
    // Stage Age Labels (age_labels) is not offered (Rishi, 20 Oct): it asked for JSON and nothing in the app reads it.
    {
      key: 'is_blocked',
      label: 'Blocked',
      type: 'boolean',
      helpText:
        'A blocked breed stays visible/historical but cannot be used on new animals.',
      section: 'Productive Life',
    },
  ],
};

const KPI_PERIOD_OPTIONS = ['DAILY', 'WEEKLY'].map((v) => ({
  value: v,
  label: v.charAt(0) + v.slice(1).toLowerCase(),
}));

const breedLifecycleStage: MasterDataConfig = {
  key: 'breed-lifecycle-stage',
  label: 'Breed Lifecycle Stages',
  description:
    'Production standards for each breed and stage over a period range within that stage: feed rate, ADG, FCR, mortality and expected output.',
  apiBase: '/breed-lifecycle-stage',
  idKey: 'lifecycle_id',
  codeField: 'lifecycle_code',
  // One stage's several Feed Consumption lines export (and re-import) as several CSV rows sharing
  // one lifecycle_code, re-joined by mergeLifecycleFeedRows after staging; and re-uploading an
  // existing lifecycle_code is a deliberate upsert, not an error. Both break the duplicate checks'
  // "one code = one new row" assumption, so this master keeps the preview display and skips them.
  codeFieldSkipDuplicateChecks: true,
  group: 'Livestock & Health',
  tabOf: 'breed',
  tabLabel: 'Lifecycle Stages',
  columns: [
    { key: 'lifecycle_code', label: 'Code' },
    { key: 'breed_id', label: 'Breed' },
    { key: 'stage', label: 'Stage' },
    { key: 'calc_unit', label: 'Unit' },
    { key: 'period_from', label: 'Effective From' },
    { key: 'period_to', label: 'Effective To' },
    { key: 'std_fcr', label: 'Std FCR' },
    // LFO (11 Oct): blank = the default row; a farm name marks a farm-level override.
    { key: 'farm_name', label: 'Farm (override)', noFilter: true },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this lifecycle row is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this lifecycle row is shared across all LOBs under the selected NOB.',
    },
    {
      key: 'lifecycle_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      placeholder: 'BLS-001',
      helpText:
        'Optional. Leave blank until the numbering convention is agreed; a series can generate it later.',
    },
    // breed_id is set at creation and is immutable — UpdateBreedLifecycleStageDto does not
    // accept it. createOnly: true allows picking it on creation and disables it on edit.
    {
      key: 'breed_id',
      label: 'Breed',
      type: 'select-entity',
      required: true,
      createOnly: true,
      searchable: true,
      entityEndpoint: '/breed',
      entityValueKey: 'breed_id',
      entityLabelKeys: ['breed_code'],
      entityDisplay: 'code',
    },
    {
      key: 'stage_id',
      label: 'Stage',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/stage',
      entityValueKey: 'stage_id',
      entityLabelKeys: ['stage_code', 'stage_name'],
    },
    {
      key: 'category',
      label: 'Category',
      type: 'select',
      helpText:
        'The class of animal this standard is written for. It is the same list the Animal Register uses.',
      options: ['SOW', 'GILT', 'BOAR', 'PIGLET', 'COMMERCIAL_PIG'].map((v) => ({
        value: v,
        label: v.replace(/_/g, ' '),
      })),
    },
    {
      key: 'calc_unit',
      label: 'Period Unit',
      type: 'select',
      required: true,
      options: ['DAY', 'WEEK', 'MONTH'].map((v) => ({ value: v, label: v })),
    },
    // With Feed Consumption lines the stage's range is the lines' (first From .. last To) and these are not needed;
    // they set the range only for a stage with no feed (13 Oct).
    {
      key: 'period_from',
      label: 'Effective From',
      type: 'number',
      min: 0,
      helpText:
        "Stage day numbers, counted from the day the batch or animal entered this stage, not calendar dates. Only for a stage without feed lines; with feed lines the range is the lines' first Effective From to last Effective To.",
    },
    {
      key: 'period_to',
      label: 'Effective To',
      type: 'number',
      min: 0,
      helpText:
        "Stage day numbers, counted from the day the batch or animal entered this stage, not calendar dates. Only for a stage without feed lines; with feed lines the range is the lines' first Effective From to last Effective To.",
    },
    // Breed Master Template, Lifecycle sheet: "Teats" (mandatory). The standard
    // for the stage; BBP §6 hard-blocks gilt selection below 15. Shown only for
    // Category SOW (2026-09-21) — the same restriction Animal Register's own
    // No. of Teats field applies (female-only there, by gender).
    {
      key: 'std_teats',
      label: 'Standard Teat Count',
      type: 'number',
      min: 0,
      helpText:
        'Minimum teat count expected at this stage. BBP §6 blocks gilt selection below 15.',
      visibleWhen: { anyOf: [{ key: 'category', equals: 'SOW' }] },
    },
    // Matches breed.dto.ts's SEASON_TYPES exactly — the API already rejected
    // anything else via @IsIn; this was free text on the form until now, so a
    // typed value outside these three only failed after submit.
    {
      key: 'season_type',
      label: 'Season',
      type: 'select',
      options: ['ALL', 'SUMMER', 'WINTER'].map((v) => ({
        value: v,
        label: v.charAt(0) + v.slice(1).toLowerCase(),
      })),
    },
    {
      key: 'farm_id',
      label: 'Farm (override)',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/location?locationType=FARM&rootOnly=true&isActive=true',
      entityValueKey: 'location_id',
      entityLabelKeys: ['location_code', 'location_name'],
      helpText:
        'Optional. Pick a farm to make this feed item and rate apply to that farm only, over the default row. Blank = the default for every farm.',
    },
    {
      key: 'std_body_weight_kg',
      label: 'Std Body Weight (KG)',
      type: 'number',
      step: '0.01',
      min: 0,
    },
    {
      key: 'std_adg_gpd',
      label: 'Std ADG (g/day)',
      type: 'number',
      step: '0.01',
      min: 0,
    },
    {
      key: 'std_fcr',
      label: 'Std FCR',
      type: 'number',
      step: '0.01',
      min: 0,
      max: 99.999,
    },
    {
      key: 'std_mortality_rate_pct',
      label: 'Std Mortality Rate %',
      type: 'number',
      step: '0.01',
      min: 0,
      max: 99.999,
    },
    {
      key: 'output_item_id',
      label: 'Output Item',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/item',
      entityValueKey: 'item_id',
      entityLabelKeys: ['item_code', 'item_name'],
    },
    { key: 'output_uom', label: 'Output UOM', type: 'text' },
    {
      key: 'std_output_qty',
      label: 'Std Output Qty',
      type: 'number',
      step: '0.01',
      min: 0,
    },
    // Rows, not a typed array (Rishi, 2026-09-15). metric names a row in the
    // KPI Metric master (kpi_metric_master) — a real, per-tenant-extensible
    // catalog now, not a hardcoded list — by its metric_code, the same words a
    // DESCRIPTIVE scheduler line captures so a threshold names a value the
    // daily entry actually records. The picker's own New/View All buttons are
    // how a tenant adds one of their own without leaving this form.
    {
      key: 'kpi_thresholds',
      label: 'KPIs & Alerts',
      type: 'json',
      subDialog: true,
      singleRow: true,
      jsonRow: [
        {
          key: 'metric',
          label: 'KPI Item',
          type: 'select-entity',
          entityEndpoint: '/kpi-metric',
          entityValueKey: 'metric_code',
          entityLabelKeys: ['metric_code', 'metric_name'],
        },
        {
          key: 'uom',
          label: 'UOM',
          type: 'select-entity',
          entityEndpoint: '/uom',
          entityValueKey: 'uom_code',
          entityLabelKeys: ['uom_code', 'uom_name'],
        },
        // Display only: a line's period is always the header's KPI period (Rishi, 12 Oct).
        {
          key: 'kpi_period',
          label: 'KPI Period',
          type: 'select',
          defaultFromField: 'kpi_alert_period',
          readOnlyFollow: true,
          options: KPI_PERIOD_OPTIONS,
        },
        // Stage days (day-in-stage, 1 = first day of the stage); both empty = the whole stage.
        { key: 'from_day', label: 'From', type: 'number', step: '1', min: 1 },
        { key: 'to_day', label: 'To', type: 'number', step: '1', min: 1 },
        {
          key: 'average_value',
          label: 'Average Value',
          type: 'number',
          step: '0.01',
        },
        {
          key: 'tolerance_pct',
          label: 'Tolerance (%)',
          type: 'number',
          step: '0.01',
          min: 0,
          max: 100,
        },
        {
          key: 'tolerance_type',
          label: 'Tolerance Type',
          type: 'select',
          options: [
            { value: 'UPPER', label: 'Upper' },
            { value: 'LOWER', label: 'Lower' },
          ],
        },
        {
          key: 'severity',
          label: 'Alert Severity',
          type: 'select',
          options: ['INFO', 'WARNING', 'CRITICAL'].map((v) => ({
            value: v,
            label: v,
          })),
        },
      ],
      helpText:
        'One row per KPI. Leave a limit empty for a one-sided threshold. Tolerance is measured around the Average Value. From / To are stage days (day 1 = first day of the stage); leave both empty to check the whole stage. KPI Period is the header period.',
    },
    {
      key: 'kpi_alert_period',
      label: 'KPI period',
      type: 'select',
      subDialog: true,
      options: KPI_PERIOD_OPTIONS,
      helpText: 'The KPI period for every line below (Daily or Weekly).',
    },
    // Feed Consumption (Rishi, 13 Oct): the stage's feeds as lines in the form, just before Resource Requirements
    // and laid out like them. Each line is a run of the stage's days (in the Period Unit) with its own feed; several feeds may share
    // days (A 1-9 with B 1-15; Rishi, 14 Oct), a feed is on a day once, and no day between the first and last line is without feed. Each is stored as one of the stage's rows, which the scheduler,
    // forecast and requisition already read. TDD Master Setup row 37: Feed Form = how that feed is supplied.
    {
      key: 'feed_lines',
      label: 'Feed Consumption',
      type: 'json',
      jsonRow: [
        {
          key: 'feed_item_id',
          label: 'Feed Item',
          type: 'select-entity',
          entityEndpoint: '/item?itemType=FEED',
          entityValueKey: 'item_id',
          entityLabelKeys: ['item_code', 'item_name'],
        },
        {
          key: 'period_from',
          label: 'Effective From',
          type: 'number',
          step: '1',
          min: 0,
        },
        {
          key: 'period_to',
          label: 'Effective To',
          type: 'number',
          step: '1',
          min: 0,
        },
        {
          key: 'feed_form',
          label: 'Feed Form',
          type: 'select',
          options: [
            { value: 'BULK', label: 'Bulk' },
            { value: 'BAGGED', label: 'Bagged' },
          ],
        },
        {
          key: 'feed_qty_per_head_per_day_kg',
          label: 'Daily Feed per Head',
          type: 'number',
          step: '0.01',
          min: 0,
        },
        // 0195 (14 Oct): the amount's own weight UOM; blank = KG. The API keeps the kg equivalent for the forecast.
        {
          key: 'feed_qty_uom',
          label: 'UOM',
          type: 'select-entity',
          entityEndpoint: '/uom?uomType=WEIGHT',
          entityValueKey: 'uom_code',
          entityLabelKeys: ['uom_code'],
        },
        {
          key: 'feed_wastage_pct',
          label: 'Feed Wastage (%)',
          type: 'number',
          step: '0.01',
          min: 0,
          max: 100,
        },
      ],
      helpText:
        "One line per feed. Daily Feed per Head is in the line's UOM (blank = KG). Effective From / Effective To are the stage's days in the Period Unit, counted from the day the batch or animal entered the stage; several feeds can share the same days (e.g. Feed A 1-9 and Feed B 1-15), but the same feed cannot be on a day twice, and every day from the first line to the last needs a feed.",
    },
    // These two columns have existed on breed_lifecycle_stages since the schema
    // was written but were never exposed, so there was no way to record a
    // vaccination or medication plan for a breed at a stage at all.
    // Breed Master Template, Lifecycle sheet: "Resource Requirements". The
    // column existed and nothing on the form could fill it. Each row picks a
    // Resource Master record, as Feed Item picks an item; no row had been
    // written before this, so the shape is new: { resource_id, quantity, notes }.
    {
      key: 'resource_requirements',
      label: 'Resource Requirements',
      type: 'json',
      jsonRow: [
        {
          key: 'resource_id',
          label: 'Resource',
          type: 'select-entity',
          entityEndpoint: '/resource',
          entityValueKey: 'resource_id',
          entityLabelKeys: ['resource_code', 'resource_name'],
        },
        {
          key: 'quantity',
          label: 'Quantity',
          type: 'number',
          step: '0.01',
          min: 0,
        },
        { key: 'notes', label: 'Notes', type: 'text' },
      ],
      helpText: 'One row per resource this breed needs at this stage.',
    },
    // Rows, not a JSON textarea. The Breed Master workbook's Vaccination
    // Schedule was filled in as five repeated columns — "1st vaccine -
    // farrowsure (gilt) 25 weeks", "Vaccine porcillis 11 weeks pregnant every
    // pregnancy cycle" — which is a spreadsheet saying "this is a list of
    // unknown length". Five columns cannot be a schema and hand-typed JSON is
    // not a form, so each entry is a row that can be added and deleted.
    //
    // trigger_type is what makes the client's own entries expressible: the
    // triggers are not one kind of number. Some count from the animal's age in
    // weeks, some from weeks pregnant, and some recur every pregnancy cycle. A
    // single age_days field — which is what the template's own JSON example
    // proposed — can hold only the first of the three.
    //
    // The master holds the plan; the scheduler holds the dated instances, as
    // the template says ("Auto-populates scheduler params on batch create").
    {
      key: 'vaccination_protocol',
      label: 'Vaccination Protocol',
      type: 'json',
      jsonRow: [
        {
          key: 'vaccine_item_id',
          label: 'Vaccine',
          type: 'select-entity',
          entityEndpoint: '/item?itemType=VACCINE',
          entityValueKey: 'item_id',
          entityLabelKeys: ['item_code', 'item_name'],
        },
        {
          key: 'trigger_type',
          label: 'Triggered by',
          type: 'select',
          options: [
            { value: 'AGE_WEEKS', label: 'Age (weeks)' },
            { value: 'WEEKS_PREGNANT', label: 'Weeks pregnant' },
            { value: 'PER_CYCLE', label: 'Every pregnancy cycle' },
          ],
        },
        {
          key: 'trigger_value',
          label: 'At',
          type: 'number',
          step: '0.5',
          min: 0,
        },
        {
          key: 'dose_ml',
          label: 'Dose (ml)',
          type: 'number',
          step: '0.01',
          min: 0,
        },
        {
          key: 'route',
          label: 'Route',
          type: 'select',
          options: ['IM', 'SC', 'IN', 'ORAL'].map((v) => ({
            value: v,
            label: v,
          })),
        },
        // As on medication rows (2026-09-15): a vaccine can hold an animal back
        // from slaughter just as a drug can.
        {
          key: 'withdrawal_days',
          label: 'Withdrawal (days)',
          type: 'number',
          min: 0,
        },
      ],
      helpText:
        "One row per vaccination. Triggered by tells the scheduler what to count from: the animal's age, weeks pregnant, or every pregnancy cycle.",
    },
    {
      key: 'medication_protocol',
      label: 'Medication Protocol',
      type: 'json',
      // The workbook's Medication Table is symptom-driven, not dated: Problem →
      // Symptom → Drug → Dose → Repeat, grouped by Suckling Piglets /
      // Lactating Sows / Dry Sows. It is a treatment reference the stockman
      // reads when an animal presents, so it carries no trigger — the problem
      // is the trigger.
      jsonRow: [
        {
          key: 'problem',
          label: 'Problem',
          type: 'text',
          placeholder: 'E.coli',
        },
        {
          key: 'symptom',
          label: 'Symptom',
          type: 'text',
          placeholder: 'Scour — 1st line',
        },
        {
          key: 'medicine_item_id',
          label: 'Drug',
          type: 'select-entity',
          entityEndpoint: '/item?itemType=MEDICINE',
          entityValueKey: 'item_id',
          entityLabelKeys: ['item_code', 'item_name'],
        },
        { key: 'dose', label: 'Dose', type: 'text', placeholder: '0.5ml' },
        {
          key: 'repeat',
          label: 'Repeat',
          type: 'text',
          placeholder: 'every day for 3 days',
        },
        {
          key: 'withdrawal_days',
          label: 'Withdrawal (days)',
          type: 'number',
          min: 0,
        },
      ],
      helpText:
        "One row per problem, as the farm's treatment card is written. Dose is free text because the card records it per head and per kg both.",
    },
    {
      key: 'notes',
      label: 'Stage Notes',
      type: 'textarea',
      helpText: 'Shown as a tooltip on the data entry screen.',
    },
    // TDD row 102 — traceability. The column has always been written; nothing
    // ever displayed it. hideInForm keeps it off the create/edit form while
    // readOnly lets the detail view through, which is the filter it checks.
    {
      key: 'created_at',
      label: 'Created At',
      type: 'date',
      hideInForm: true,
      readOnly: true,
      hideInTable: true,
    },
  ],
};

const kpiMetric: MasterDataConfig = {
  key: 'kpi-metric',
  label: 'KPI Metrics',
  singular: 'KPI Metric',
  apiBase: '/kpi-metric',
  idKey: 'kpi_metric_id',
  group: 'Livestock & Health',
  isPrimary: true,
  supportsRestore: true,
  supportsNobLobFilter: true,
  description:
    "The KPI vocabulary Breed Lifecycle Stage thresholds and a Scheduler DESCRIPTIVE line both name their metric from, so a threshold and the daily entry it bounds mean the same value. Add one here, or from the KPI picker on a lifecycle stage's own New button, when you need a metric that isn't on this list.",
  columns: [
    { key: 'metric_code', label: 'Code' },
    { key: 'metric_name', label: 'Name' },
    { key: 'default_uom', label: 'UOM' },
  ],
  fields: [
    {
      key: 'company_id',
      label: 'Company (blank = global)',
      type: 'text',
      hideInForm: true,
    },
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this metric is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this metric is shared across all LOBs under the selected NOB.',
    },
    {
      key: 'metric_code',
      label: 'Code',
      type: 'text',
      required: true,
      createOnly: true,
      placeholder: 'EAR_LENGTH',
      helpText:
        "Uppercase letters, digits and underscore. This is what a lifecycle threshold and a Scheduler DESCRIPTIVE line both reference. Pick something they'll recognize.",
    },
    {
      key: 'metric_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Body Weight',
    },
    {
      key: 'default_uom',
      label: 'Default UOM',
      type: 'select-entity',
      entityEndpoint: '/uom',
      entityValueKey: 'uom_code',
      entityLabelKeys: ['uom_code', 'uom_name'],
      helpText:
        "The unit this metric is normally recorded in, from the UOM master. Add a RATIO/PCT/HEAD unit there first if this metric needs one that isn't in the list yet.",
    },
  ],
};

const reason: MasterDataConfig = {
  key: 'reason',
  label: 'Reasons',
  singular: 'Reason',
  apiBase: '/reason',
  idKey: 'reason_id',
  group: 'Livestock & Health',
  isPrimary: true,
  businessAdminOnly: true,
  description:
    "Company-wide reasons for mortality, culling, returns, selection, disposal, transfers, scans, adjustments and requisitions. Fields follow the client's Reason Master Template: Reason Code, Category, Sub-Category, Description, Stage Filter and Mandatory Comment.",
  columns: [
    { key: 'reason_code', label: 'Code' },
    { key: 'category', label: 'Category' },
    { key: 'sub_category', label: 'Sub-Category' },
    { key: 'reason_name', label: 'Description' },
    { key: 'applicable_stages', label: 'Stage Filter' },
    { key: 'mandatory_comment', label: 'Mandatory Comment' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this reason is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this reason is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'reason_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
    },
    {
      key: 'category',
      label: 'Category',
      type: 'select',
      required: true,
      options: [
        'MORTALITY',
        'CULL',
        'RETURN',
        'SELECTION',
        'DISPOSAL',
        'TRANSFER',
        'SCAN',
        'ADJUSTMENT',
        'REQUISITION',
        'HEAT',
        'SERVICING',
      ].map((value) => ({ value, label: value })),
    },
    {
      key: 'sub_category',
      label: 'Sub-Category',
      type: 'text',
      maxLength: 50,
      placeholder: 'Disease',
    },
    // Template column D is "Description"; the schema/API field is reason_name
    // (entrenched elsewhere — unique index, seed scripts, tests) — relabelled
    // here rather than renamed, so this is the only place the word "Name" is gone.
    {
      key: 'reason_name',
      label: 'Description',
      type: 'text',
      required: true,
      maxLength: 50,
    },
    // Multi-select over real stage_master rows, with an "All Stages" option
    // standing in for "no restriction" (the column's own meaning when empty —
    // see allOption in types.ts). This is what reason.service.ts actually
    // filters/validates on, so unlike the fields below it is the real thing,
    // not a display convenience.
    {
      key: 'applicable_stages',
      label: 'Stage Filter',
      type: 'select-entity',
      multiple: true,
      entityEndpoint: '/stage',
      entityValueKey: 'stage_code',
      entityLabelKeys: ['stage_code', 'stage_name'],
      allOption: { stage_code: 'ALL', stage_name: 'All Stages' },
    },
    { key: 'mandatory_comment', label: 'Mandatory Comment', type: 'boolean' },
    // Both below are ours, not template columns — kept off the form so it
    // matches the template's seven fields exactly.
    // stage_filter_note keeps the template's own Stage Filter wording verbatim
    // ("SOW", "LACTATION (piglet)") for the 57 seeded rows — several values
    // don't reduce to a stage_master code, so the picker above can only ever
    // hold part of what this text says. Not re-editable here; it's a record of
    // what the client wrote, not a second place to set the same thing.
    {
      key: 'stage_filter_note',
      label: 'Stage Filter (template text)',
      type: 'text',
      maxLength: 100,
      hideInForm: true,
    },
    // mandatory_weight has no consumer anywhere in the app (checked 2026-09-21).
    {
      key: 'mandatory_weight',
      label: 'Weight Required',
      type: 'boolean',
      hideInForm: true,
    },
  ],
};

// Alerts and Notifications Master — feed workbook, Master Setup §4, fields in
// the workbook's order. Recipient roles are role codes typed as chips (Q1: the
// workbook's FARM_MANAGER / HEAD_OF_FARM exist in no tenant yet, so a picker
// over role_master could not even offer them).
// Plan S (review A8): the words the list and the form show for each stored code.
const ALERT_EVENT_TYPES = [
  { value: 'FEED_BELOW_L1', label: 'Feed at or below low level' },
  { value: 'FEED_ABOVE', label: 'Feed at or above high level' },
  { value: 'DIET_CHANGE', label: 'Diet change coming' },
  { value: 'REQ_DEADLINE', label: 'Requisition deadline' },
  { value: 'PLAN_AVAILABLE', label: 'Feed plan available' },
  { value: 'MILL_DISPATCH', label: 'Feed dispatched from the mill' },
  { value: 'MILL_ADJUSTED', label: 'Mill approved a different quantity' },
  { value: 'RECEIPT_VARIANCE', label: 'Feed receipt short of shipment' },
  { value: 'NO_NEXT_FEED_ROW', label: 'No next feed row for a batch' },
  { value: 'NEXT_DIET_NO_SILO', label: 'No silo for the next diet' },
  { value: 'CAPACITY_EXCEEDED', label: 'Mill capacity exceeded' },
  { value: 'SHORTFALL', label: 'Projected shortfall in a silo' },
  { value: 'NOT_DRAFTED', label: 'Shortfall with no requisition drafted' },
  { value: 'TRUCK_TARGET', label: 'Farm order below the truck target' },
  { value: 'AUTO_DRAFTED', label: 'Requisition auto-drafted' },
  { value: 'STOCK_TAKE_DUE', label: 'Monthly stock take due' },
  { value: 'CHANGEOVER', label: 'Silo changeover needed' },
  { value: 'VEHICLE_DOC_EXPIRY', label: 'Vehicle document expiring' },
  { value: 'SERVICE_DUE_SOON', label: 'Vehicle service due soon' },
  { value: 'SERVICE_OVERDUE', label: 'Vehicle service overdue' },
  { value: 'WORK_ORDER_LATE', label: 'Work order past its due date' },
  { value: 'POD_OVERDUE', label: 'Proof of delivery overdue' },
  { value: 'TRIP_NOT_LEFT', label: 'Trip has not left on time' },
];
const ALERT_TRIGGER_ENTITIES = [
  { value: 'SILO', label: 'Silo' },
  { value: 'REQUISITION', label: 'Requisition' },
  { value: 'FEED_PLAN', label: 'Feed plan' },
  { value: 'STOCK_TAKE', label: 'Stock take' },
  { value: 'LOADING_SHEET', label: 'Loading sheet' },
  { value: 'CONSOLIDATION', label: 'Consolidation' },
  { value: 'RECEIPT', label: 'Feed receipt' },
  { value: 'BATCH', label: 'Batch' },
  { value: 'VEHICLE_DOCUMENT', label: 'Vehicle document' },
  { value: 'SERVICE_PLAN', label: 'Service plan' },
  { value: 'WORK_ORDER', label: 'Work order' },
  { value: 'TRIP', label: 'Trip' },
];
const ALERT_THRESHOLD_REFERENCES = [
  { value: 'SILO_BELOW', label: "Silo's low level" },
  { value: 'SILO_ABOVE', label: "Silo's high level" },
  { value: 'FIXED_VALUE', label: 'Fixed value' },
];
const ALERT_PRIORITIES = [
  { value: 'CRITICAL_FIRST_PRIORITY', label: 'Urgent' },
  { value: 'CRITICAL', label: 'Critical' },
  { value: 'WARNING', label: 'Warning' },
  { value: 'INFO', label: 'Info' },
];
const ALERT_FREQUENCIES = [
  { value: 'ONCE', label: 'Once until resolved' },
  { value: 'DAILY', label: 'Daily' },
  { value: 'ON_EACH_OCCURRENCE', label: 'Each time the value changes' },
  { value: 'ESCALATING', label: 'Escalating' },
];
const labelsOf = (options: { value: string; label: string }[]) =>
  Object.fromEntries(options.map((o) => [o.value, o.label]));

const alertRule: MasterDataConfig = {
  key: 'alert-rule',
  label: 'Alert Rules',
  singular: 'Alert Rule',
  apiBase: '/alert-rule',
  idKey: 'rule_id',
  group: 'Farm Operations',
  isPrimary: true,
  businessAdminOnly: true,
  description: 'Which feed events raise an alert, how urgently, and for whom.',
  columns: [
    { key: 'notification_code', label: 'Code' },
    { key: 'notification_name', label: 'Name' },
    {
      key: 'event_type',
      label: 'Event Type',
      labels: labelsOf(ALERT_EVENT_TYPES),
    },
    {
      key: 'priority_level',
      label: 'Priority Level',
      labels: labelsOf(ALERT_PRIORITIES),
    },
    { key: 'recipient_roles', label: 'Recipient Role(s)', format: 'codes' },
    {
      key: 'frequency',
      label: 'Frequency',
      labels: labelsOf(ALERT_FREQUENCIES),
    },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'notification_code',
      label: 'Code',
      type: 'text',
      required: true,
      createOnly: true,
      maxLength: 20,
    },
    {
      key: 'notification_name',
      label: 'Name',
      type: 'text',
      required: true,
      maxLength: 100,
    },
    {
      key: 'event_type',
      label: 'Event Type',
      type: 'select',
      required: true,
      options: ALERT_EVENT_TYPES,
    },
    {
      key: 'trigger_entity',
      label: 'Trigger Entity',
      type: 'select',
      required: true,
      options: ALERT_TRIGGER_ENTITIES,
      helpText:
        'FEED_BELOW_L1 and FEED_ABOVE: SILO. DIET_CHANGE, PLAN_AVAILABLE and NEXT_DIET_NO_SILO: FEED_PLAN. REQ_DEADLINE: REQUISITION. MILL_DISPATCH: LOADING_SHEET. MILL_ADJUSTED and CAPACITY_EXCEEDED: CONSOLIDATION. RECEIPT_VARIANCE: RECEIPT. NO_NEXT_FEED_ROW: BATCH. SHORTFALL and NOT_DRAFTED: SILO. TRUCK_TARGET: FEED_PLAN. AUTO_DRAFTED and CHANGEOVER: REQUISITION. STOCK_TAKE_DUE: STOCK_TAKE. VEHICLE_DOC_EXPIRY: VEHICLE_DOCUMENT. SERVICE_DUE_SOON and SERVICE_OVERDUE: SERVICE_PLAN. WORK_ORDER_LATE: WORK_ORDER. POD_OVERDUE and TRIP_NOT_LEFT: TRIP.',
    },
    {
      key: 'threshold_reference',
      label: 'Threshold Reference',
      type: 'select',
      required: true,
      options: ALERT_THRESHOLD_REFERENCES,
      helpText:
        "SILO_BELOW reads each silo's Below Feed Level, SILO_ABOVE its Above Threshold. FIXED_VALUE uses the value below.",
    },
    {
      key: 'threshold_value',
      label: 'Threshold Value',
      type: 'number',
      min: 0,
      nativeNumber: true,
      requiredWhen: {
        anyOf: [{ key: 'threshold_reference', equals: 'FIXED_VALUE' }],
      },
      helpText:
        'KG for a silo rule; days before the diet change for DIET_CHANGE; days before the submission deadline for REQ_DEADLINE; days ahead to look for NO_NEXT_FEED_ROW and NEXT_DIET_NO_SILO (default 7); days before the stock take date for STOCK_TAKE_DUE (default 3); KG the shortfall must exceed for SHORTFALL and NOT_DRAFTED (0 = any); days before expiry for VEHICLE_DOC_EXPIRY; hours past the planned departure for TRIP_NOT_LEFT; 0 for the other events.',
    },
    {
      key: 'priority_level',
      label: 'Priority Level',
      type: 'select',
      required: true,
      options: ALERT_PRIORITIES,
    },
    {
      key: 'recipient_roles',
      label: 'Recipient Role(s)',
      type: 'select-entity',
      multiple: true,
      required: true,
      entityEndpoint: '/alert-rule/role-options',
      entityValueKey: 'role_code',
      entityLabelKeys: ['role_code', 'role_name'],
      emptyMultipleLabel: 'None selected',
      helpText:
        'Pick from the Role Master. Tenant, company and operational admins see every alert regardless.',
    },
    {
      key: 'delivery_channel',
      label: 'Delivery Channel',
      type: 'select',
      required: true,
      options: [{ value: 'IN_APP', label: 'In app' }],
      helpText: 'In-app only for now; email is not sent yet.',
    },
    {
      key: 'frequency',
      label: 'Frequency',
      type: 'select',
      required: true,
      options: ALERT_FREQUENCIES,
      helpText:
        'ONCE until resolved; DAILY re-alerts each day; ON_EACH_OCCURRENCE re-alerts when the value changes; ESCALATING adds the escalation role if nobody acknowledges in time.',
    },
    {
      key: 'escalation_after_hours',
      label: 'Escalation After Hours',
      type: 'number',
      min: 1,
      step: '1',
      nativeNumber: true,
      visibleWhen: { anyOf: [{ key: 'frequency', equals: 'ESCALATING' }] },
      requiredWhen: { anyOf: [{ key: 'frequency', equals: 'ESCALATING' }] },
    },
    {
      key: 'escalation_role',
      label: 'Escalation Recipient Role',
      type: 'select-entity',
      entityEndpoint: '/alert-rule/role-options',
      entityValueKey: 'role_code',
      entityLabelKeys: ['role_code', 'role_name'],
      helpText: 'A role from the Role Master.',
      visibleWhen: { anyOf: [{ key: 'frequency', equals: 'ESCALATING' }] },
      requiredWhen: { anyOf: [{ key: 'frequency', equals: 'ESCALATING' }] },
    },
    {
      key: 'farm_id',
      label: 'Farm Filter',
      type: 'select-entity',
      entityEndpoint: '/location?locationType=FARM&rootOnly=true',
      entityValueKey: 'location_id',
      entityLabelKeys: ['location_code', 'location_name'],
      helpText: 'Leave blank for ALL farms.',
    },
  ],
};

// Reporting Period Master — spec D20; workbook Master Setup row 10 in its
// order. Business Year and Production Start Date are derived by the API
// (Production Start = the Sunday after End), so they are table columns only
// and never form fields. A year is drafted with "Generate July–June periods"
// on Inventory → Feed Forecast (Reporting Period view) and edited from its
// primary Farm Operations master page. It still uses the shared master-data engine.
const reportingPeriod: MasterDataConfig = {
  key: 'reporting-period',
  label: 'Reporting Periods',
  singular: 'Reporting Period',
  apiBase: '/reporting-period',
  idKey: 'period_id',
  group: 'Farm Operations',
  isPrimary: true,
  businessAdminOnly: true,
  draftLifecycle: {
    activatePath: 'activate',
    approvePermission: {
      moduleCode: 'MASTER_DATA',
      resource: 'REPORTING_PERIOD',
    },
  },
  statusActiveValues: ['ACTIVE'],
  description:
    'Review and edit inactive July–June draft periods, then activate them to use in forecasting.',
  columns: [
    { key: 'period_code', label: 'Code' },
    { key: 'business_year', label: 'Business Year' },
    { key: 'start_date', label: 'Start Date', format: 'date' },
    { key: 'end_date', label: 'End Date', format: 'date' },
    { key: 'stock_take_date', label: 'Stock Take Date', format: 'date' },
    {
      key: 'production_start_date',
      label: 'Production Start Date',
      format: 'date',
    },
    { key: 'status', label: 'Status' },
    { key: 'period_status', label: 'Period Status' },
  ],
  // Period Close (workbook Checkpoints r31/r32): the API refuses Close until every farm and the mill
  // have a posted Monthly Stock Take.
  rowCommands: [
    {
      key: 'close',
      label: 'Close Period',
      path: 'close',
      visibleWhen: (row) => row.period_status !== 'CLOSED',
      successMessage: 'Period closed',
    },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'period_code',
      label: 'Code',
      type: 'text',
      required: true,
      createOnly: true,
      maxLength: 20,
      helpText: 'For example 2026-09 for the September 2026 period.',
    },
    {
      key: 'start_date',
      label: 'Start Date',
      type: 'date',
      required: true,
      helpText: "Normally the Sunday after the previous period's End Date.",
    },
    {
      key: 'end_date',
      label: 'End Date',
      type: 'date',
      required: true,
      helpText:
        'The month-end Saturday. Production Start Date is set to the Sunday after it.',
    },
    {
      key: 'stock_take_date',
      label: 'Stock Take Date',
      type: 'date',
      helpText: 'Leave blank to use the End Date.',
    },
  ],
};

/**
 * Accounting Period Master (Business Central's Accounting Periods). A period runs from its Starting Date to
 * the day before the next one's; a New Fiscal Year row starts a fiscal year. The Monthly Ops report (R12)
 * reads its months from here; Reporting Periods stays the feed screens' calendar.
 */
const accountingPeriod: MasterDataConfig = {
  key: 'accounting-period',
  label: 'Accounting Periods',
  singular: 'Accounting Period',
  apiBase: '/accounting-period',
  idKey: 'accounting_period_id',
  group: 'Farm Operations',
  isPrimary: true,
  businessAdminOnly: true,
  description:
    'Monthly accounting periods: each runs from its Starting Date to the day before the next one starts.',
  columns: [
    { key: 'starting_date', label: 'Starting Date', format: 'date' },
    { key: 'name', label: 'Name' },
    { key: 'ending_date', label: 'Ending Date', format: 'date' },
    { key: 'fiscal_year', label: 'Fiscal Year' },
    { key: 'new_fiscal_year', label: 'New Fiscal Year' },
    { key: 'closed', label: 'Closed' },
    { key: 'date_locked', label: 'Date Locked' },
    { key: 'inventory_period_closed', label: 'Inventory Period Closed' },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'starting_date',
      label: 'Starting Date',
      type: 'date',
      required: true,
      helpText: 'The period runs to the day before the next period starts.',
    },
    {
      key: 'name',
      label: 'Name',
      type: 'text',
      required: true,
      maxLength: 30,
      helpText: 'The month name shown on reports, for example July.',
    },
    { key: 'new_fiscal_year', label: 'New Fiscal Year', type: 'boolean' },
    { key: 'closed', label: 'Closed', type: 'boolean' },
    { key: 'date_locked', label: 'Date Locked', type: 'boolean' },
    {
      key: 'inventory_period_closed',
      label: 'Inventory Period Closed',
      type: 'boolean',
    },
  ],
};

const binDietAssignment: MasterDataConfig = {
  key: 'bin-diet-assignment',
  label: 'BIN Diet Assignments',
  singular: 'BIN Diet Assignment',
  description:
    'Assign the feed diet produced in a mill BIN for an exact production date. A BIN carries one diet per production date. Release uses this assignment without guessing a later date.',
  apiBase: '/bin-diet-assignment',
  idKey: 'assignment_id',
  group: 'Inventory',
  tabOf: 'location',
  tabLabel: 'BIN Diet Assignments',
  isPrimary: false,
  businessAdminOnly: true,
  columns: [
    { key: 'bin_code', label: 'BIN Code' },
    { key: 'bin_name', label: 'BIN Name' },
    { key: 'feed_item_no', label: 'Feed Item No.' },
    { key: 'feed_item_description', label: 'Feed Item Name' },
    { key: 'production_date', label: 'Production Date', format: 'date' },
    { key: 'diet_priority', label: 'Diet Priority' },
    { key: 'status', label: 'Status' },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'bin_location_id',
      label: 'BIN',
      type: 'select-entity',
      required: true,
      searchable: true,
      entityEndpoint: '/location?locationType=BIN&isActive=true',
      entityValueKey: 'location_id',
      entityLabelKeys: ['location_code', 'location_name'],
    },
    {
      key: 'feed_item_id',
      label: 'Feed Item',
      type: 'select-entity',
      required: true,
      searchable: true,
      entityEndpoint: '/item?itemType=FEED&isActive=true',
      entityValueKey: 'item_id',
      entityLabelKeys: ['item_code', 'item_name'],
      helpText: 'Feed items only (item type FEED BULK or FEED BAGGED).',
    },
    {
      key: 'production_date',
      label: 'Production Date',
      type: 'date',
      required: true,
      helpText:
        'Release requires an active assignment on this exact date. A BIN can carry only one active diet per date.',
    },
    {
      key: 'diet_priority',
      label: 'Diet Priority',
      type: 'number',
      required: true,
      min: 1,
      step: '1',
    },
  ],
};

const disease: MasterDataConfig = {
  key: 'disease',
  label: 'Diseases',
  description:
    'Disease reference catalog with symptoms and treatment guidelines.',
  apiBase: '/disease',
  idKey: 'disease_id',
  codeField: 'disease_code',
  codeFieldGenerated: true,
  group: 'Livestock & Health',
  lookupFor: ['breed'],
  columns: [
    { key: 'disease_code', label: 'Code' },
    { key: 'disease_name', label: 'Name' },
    { key: 'scientific_name', label: 'Scientific Name' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this disease is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this disease is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'disease_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      placeholder: 'DIS-ND',
    },
    {
      key: 'disease_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Newcastle Disease',
    },
    {
      key: 'scientific_name',
      label: 'Scientific Name',
      type: 'text',
      placeholder: 'Avian paramyxovirus 1',
    },
    { key: 'symptoms', label: 'Symptoms', type: 'textarea' },
    {
      key: 'treatment_guideline',
      label: 'Treatment Guideline',
      type: 'textarea',
    },
  ],
};

const feedFormula: MasterDataConfig = {
  key: 'feed-formula',
  label: 'Feed Formulas',
  description:
    'Feed recipes (BOM): the produced feed and its ingredients, one line per raw material.',
  apiBase: '/feed-formula',
  idKey: 'formula_id',
  codeField: 'formula_code',
  codeFieldGenerated: true,
  group: 'Livestock & Health',
  lookupFor: ['item'],
  columns: [
    { key: 'formula_code', label: 'Code' },
    { key: 'formula_name', label: 'Name' },
    { key: 'batch_size', label: 'Batch Size' },
    { key: 'batch_unit', label: 'Unit' },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'formula_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      placeholder: 'FORM-BR-STARTER',
    },
    {
      key: 'formula_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Broiler Starter Feed Formula',
    },
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      filterOnly: true,
      helpText:
        "Scopes the Produced Item picker below. Feed formulas aren't NOB/LOB-scoped themselves.",
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      filterOnly: true,
    },
    {
      key: 'target_item_id',
      label: 'Produced Item',
      type: 'select-entity',
      required: true,
      searchable: true,
      entityEndpoint: '/item',
      entityValueKey: 'item_id',
      entityLabelKeys: ['item_code', 'item_name'],
      dependsOn: ['nob_id', 'lob_id'],
      dependsOnMode: 'query',
      queryParams: { nob_id: 'nobId', lob_id: 'lobId' },
    },
    {
      key: 'batch_size',
      label: 'Batch Size',
      type: 'number',
      required: true,
      step: '0.01',
      min: 0,
    },
    // Feed batches are always weighed out (KG/TONNE), never counted or measured
    // by volume, so this is filtered — unlike Item's Primary/Secondary UOM below,
    // which legitimately spans every type.
    {
      key: 'batch_unit',
      label: 'Batch Unit',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/uom?uomType=WEIGHT',
      entityValueKey: 'uom_code',
      entityLabelKeys: ['uom_code', 'uom_name'],
    },
    { key: 'description', label: 'Description', type: 'textarea' },
    {
      key: 'ingredients',
      label: 'Ingredients',
      type: 'json',
      required: true,
      createOnly: true,
      jsonRow: [
        {
          key: 'item_id',
          label: 'Item',
          type: 'select-entity',
          searchable: true,
          entityEndpoint: '/item',
          entityValueKey: 'item_id',
          entityLabelKeys: ['item_code', 'item_name'],
        },
        {
          key: 'quantity',
          label: 'Quantity',
          type: 'number',
          step: '0.001',
          min: 0,
        },
        {
          key: 'unit',
          label: 'Unit',
          type: 'select-entity',
          entityEndpoint: '/uom?uomType=WEIGHT',
          entityValueKey: 'uom_code',
          entityLabelKeys: ['uom_code', 'uom_name'],
        },
        {
          key: 'inclusion_pct',
          label: 'Inclusion %',
          type: 'number',
          step: '0.01',
          min: 0,
        },
      ],
      helpText:
        'One line per raw material: the item, its quantity and unit for one batch, and its inclusion %. Set when the formula is created; ingredients cannot be changed afterwards.',
    },
  ],
};

// ── Business Partners ─────────────────────────────────────────────────────────

const supplier: MasterDataConfig = {
  owner: 'BC',
  bcNote:
    'MOM 18 Aug 2026 (Triple C Office), procurement flow Req \u2192 Order \u2192 Vendor \u2192 GRV \u2192 PI: \u201CRequisition (Req) will be raised and maintained in NavFarm. Order, Vendor selection, GRV and PI will be processed in D365BC.\u201D BBP-1 \u00A71 also lists Vendor among the masters, without specifying it.',
  key: 'supplier',
  label: 'Suppliers',
  description: 'Vendors and raw material suppliers.',
  apiBase: '/supplier',
  idKey: 'supplier_id',
  group: 'Business Partners',
  isPrimary: true,
  columns: [
    { key: 'supplier_code', label: 'Code' },
    { key: 'supplier_name', label: 'Name' },
    { key: 'vendor_type', label: 'Type' },
    { key: 'is_approved', label: 'Approved' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this supplier is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this supplier is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'supplier_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      placeholder: 'Generated as SUP-001',
      helpText:
        "Generated automatically from this company's Supplier sequence; can be customized.",
      section: 'Identification',
    },
    {
      key: 'supplier_name',
      label: 'Name',
      type: 'text',
      required: true,
      maxLength: 50,
      placeholder: 'Feed Ingredients Corp Ltd',
      section: 'Identification',
    },
    {
      key: 'vendor_type',
      label: 'Vendor Type',
      type: 'select',
      section: 'Identification',
      options: [
        'ANIMAL_SUPPLIER',
        'BREEDING_FARM',
        'SEMEN_SUPPLIER',
        'FEED_SUPPLIER',
        'MEDICINE_SUPPLIER',
        'EQUIPMENT_SUPPLIER',
        'SERVICES',
        'GENERAL',
      ].map((v) => ({ value: v, label: v.replace(/_/g, ' ') })),
    },
    {
      key: 'is_approved',
      label: 'Approved',
      type: 'boolean',
      hideInForm: true,
      helpText: 'Use the Approve action, not direct edit.',
      section: 'Identification',
    },
    // Contact/address order: Phone No., Email Address, then Address: Country,
    // State, Postal Code, City.
    {
      key: 'phone',
      label: 'Phone No.',
      type: 'text',
      maxLength: 50,
      section: 'Contact',
    },
    {
      key: 'email',
      label: 'Email Address',
      type: 'email',
      placeholder: 'orders@feedingredients.com',
      section: 'Contact',
    },
    {
      key: 'country',
      label: 'Country',
      type: 'text',
      maxLength: 50,
      pattern: '[A-Za-z ]*',
      section: 'Contact',
    },
    {
      key: 'state',
      label: 'State',
      type: 'text',
      maxLength: 50,
      pattern: '[A-Za-z ]*',
      section: 'Contact',
    },
    {
      key: 'pincode',
      label: 'Postal Code',
      type: 'text',
      maxLength: 50,
      pattern: '[0-9]*',
      section: 'Contact',
    },
    {
      key: 'city',
      label: 'City',
      type: 'text',
      maxLength: 50,
      pattern: '[A-Za-z ]*',
      section: 'Contact',
    },
    // Form-only removal, not a schema change: address_line1 stays a real
    // supplier column and is still written by any caller that sends it.
    {
      key: 'address_line1',
      label: 'Address Line 1',
      type: 'text',
      hideInForm: true,
      maxLength: 50,
      section: 'Contact',
    },
    {
      key: 'tax_number',
      label: 'Tax Number',
      type: 'text',
      maxLength: 50,
      section: 'Commercial',
    },
    {
      key: 'payment_terms',
      label: 'Payment Terms',
      type: 'text',
      maxLength: 50,
      placeholder: 'NET30',
      section: 'Commercial',
    },
    {
      key: 'credit_limit',
      label: 'Credit Limit',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Commercial',
    },
    {
      key: 'bank_account_no',
      label: 'Bank Account Number',
      type: 'text',
      maxLength: 50,
      helpText:
        'Stored encrypted. Enter a value here to replace it; leave blank to keep the existing one.',
      section: 'Banking',
    },
    {
      key: 'bank_ifsc',
      label: 'Bank IFSC / Routing Code',
      type: 'text',
      maxLength: 50,
      section: 'Banking',
    },
    {
      key: 'bank_account_last4',
      label: 'Bank Account (masked)',
      type: 'text',
      hideInForm: true,
      section: 'Banking',
    },
    {
      key: 'health_cert_url',
      label: 'Health Certificate URL',
      type: 'text',
      maxLength: 50,
      helpText:
        'Required for ANIMAL_SUPPLIER. Checked before a GRN from this vendor can post.',
      section: 'Compliance',
    },
    {
      key: 'breeding_farm_code',
      label: 'Breeding Farm Registration No.',
      type: 'text',
      maxLength: 50,
      helpText: 'Required for ANIMAL_SUPPLIER / BREEDING_FARM.',
      section: 'Compliance',
    },
  ],
};

const customer: MasterDataConfig = {
  key: 'customer',
  label: 'Customers',
  description: 'Buyers and wholesale/retail customer accounts.',
  apiBase: '/customer',
  idKey: 'customer_id',
  group: 'Business Partners',
  // Intentionally reachable by its existing URL until Sales enters scope.
  columns: [
    { key: 'customer_code', label: 'Code' },
    { key: 'customer_name', label: 'Name' },
    { key: 'mobile', label: 'Mobile' },
    { key: 'credit_limit', label: 'Credit Limit' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this customer is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this customer is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'customer_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      placeholder: 'Generated as CUS-001',
      helpText:
        "Generated automatically from this company's Customer sequence; can be customized.",
      section: 'Identification',
    },
    {
      key: 'customer_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'John Doe Wholesalers',
      section: 'Identification',
    },
    {
      key: 'email',
      label: 'Email',
      type: 'email',
      placeholder: 'billing@johndoe.com',
      section: 'Contact',
    },
    {
      key: 'mobile',
      label: 'Mobile',
      type: 'text',
      required: true,
      section: 'Contact',
    },
    {
      key: 'address_line1',
      label: 'Address Line 1',
      type: 'text',
      section: 'Contact',
    },
    { key: 'city', label: 'City', type: 'text', section: 'Contact' },
    { key: 'state', label: 'State', type: 'text', section: 'Contact' },
    { key: 'country', label: 'Country', type: 'text', section: 'Contact' },
    { key: 'pincode', label: 'Postal code', type: 'text', section: 'Contact' },
    {
      key: 'tax_number',
      label: 'Tax number',
      type: 'text',
      section: 'Commercial',
    },
    {
      key: 'credit_limit',
      label: 'Credit Limit',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Commercial',
    },
  ],
};

const resource: MasterDataConfig = {
  key: 'resource',
  label: 'Resources',
  description: 'Manpower, equipment and utilities used in operations.',
  apiBase: '/resource',
  idKey: 'resource_id',
  group: 'Business Partners',
  isPrimary: true,
  supportsNobLobFilter: true,
  columns: [
    { key: 'resource_code', label: 'Code' },
    { key: 'resource_name', label: 'Name' },
    { key: 'resource_type', label: 'Type' },
    { key: 'cost_rate', label: 'Cost Rate', noFilter: true },
    {
      key: 'next_maintenance_date',
      label: 'Next Service Date',
      noFilter: true,
    },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this resource is shared across all business verticals.',
      section: 'Identification',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this resource is shared across all LOBs under the selected NOB.',
      section: 'Identification',
    },
    {
      key: 'resource_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      placeholder: 'Generated as RES-001',
      helpText:
        "Generated automatically from this company's Resource sequence; can be customized.",
      section: 'Identification',
    },
    // Form order: Resource Code, Resource Type, Resource Sub-Type, Resource Name.
    {
      key: 'resource_type',
      label: 'Resource Type',
      type: 'select',
      required: true,
      section: 'Identification',
      // The client template lists MANPOWER, EQUIPMENT, VEHICLE, UTILITY, OTHER.
      // LABOR was a legacy alias for MANPOWER and offering both made the list
      // read as two ways to say the same thing, so it was dropped as a choice.
      // VEHICLE, UTILITY, and OTHER were removed on Rishi/user instruction. The API
      // refuses them as a new value; a row already holding one keeps it until
      // its type is changed.
      options: ['MANPOWER', 'EQUIPMENT'].map((v) => ({ value: v, label: v })),
    },
    {
      key: 'resource_sub_type',
      label: 'Resource Sub-Type',
      type: 'select',
      section: 'Identification',
      // Show the relevant sub-type options based on the selected resource type.
      // MANPOWER/LABOR: employment mode. EQUIPMENT: ownership mode.
      options: [
        'PERMANENT',
        'CONTRACT',
        'DAILY',
        'OWNED',
        'LEASED',
        'RENTED',
      ].map((v) => ({ value: v, label: v })),
      helpText:
        'PERMANENT / CONTRACT / DAILY for Manpower; OWNED / LEASED / RENTED for Equipment.',
    },
    {
      key: 'resource_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Senior Laborer',
      section: 'Identification',
    },
    // People section — only relevant for Manpower/Labor resources.
    {
      key: 'employee_id',
      label: 'Employee ID',
      type: 'text',
      placeholder: 'EMP-001',
      helpText: 'Labor/manpower only.',
      section: 'People',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'MANPOWER' }] },
    },
    {
      key: 'designation',
      label: 'Designation',
      type: 'text',
      placeholder: 'Senior Farm Worker',
      helpText: 'Labor/manpower only.',
      section: 'People',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'MANPOWER' }] },
    },
    {
      key: 'department',
      label: 'Department',
      type: 'text',
      placeholder: 'Farm Operations',
      helpText: 'Department or team.',
      section: 'People',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'MANPOWER' }] },
    },
    {
      key: 'capacity',
      label: 'Capacity',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Capacity & Cost',
    },
    // Left unfiltered: a resource's capacity spans MANPOWER (HEAD), EQUIPMENT (KG,
    // LITER for a tank, BAG for a mixer) and UTILITY — no single type fits.
    {
      key: 'capacity_uom',
      label: 'Capacity UOM',
      type: 'select-entity',
      entityEndpoint: '/uom',
      entityValueKey: 'uom_code',
      entityLabelKeys: ['uom_code', 'uom_name'],
      section: 'Capacity & Cost',
    },
    // Left unfiltered: cost rate is quoted per HOUR (labor), per KG/LITER (material
    // consumption), or per HEAD/trip — spans every type.
    {
      key: 'unit',
      label: 'Cost UOM',
      type: 'select-entity',
      entityEndpoint: '/uom',
      entityValueKey: 'uom_code',
      entityLabelKeys: ['uom_code', 'uom_name'],
      section: 'Capacity & Cost',
    },
    {
      key: 'cost_rate',
      label: 'Cost Rate',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Capacity & Cost',
    },
    {
      key: 'cost_element',
      label: 'Cost Element',
      type: 'text',
      maxLength: 50,
      placeholder: 'DIRECT_LABOR',
      helpText:
        'GL cost classification, e.g. DIRECT_LABOR / INDIRECT_LABOR / EQUIPMENT_HIRE / FUEL / MAINTENANCE.',
      section: 'Capacity & Cost',
    },
    {
      key: 'gl_cost_account',
      label: 'GL Cost Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText: 'GL account this resource posts cost to.',
      section: 'Capacity & Cost',
    },
    // Asset & Maintenance sections — only relevant for Equipment resources.
    {
      key: 'asset_code',
      label: 'Asset Code',
      type: 'text',
      placeholder: 'ASSET-PELLETISER-01',
      helpText: 'Equipment only.',
      section: 'Asset',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'asset_make',
      label: 'Asset Make',
      type: 'text',
      section: 'Asset',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'asset_model',
      label: 'Asset Model',
      type: 'text',
      section: 'Asset',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'asset_serial_no',
      label: 'Asset Serial No.',
      type: 'text',
      section: 'Asset',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'purchase_date',
      label: 'Purchase Date',
      type: 'date',
      section: 'Asset',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'warranty_expiry_date',
      label: 'Warranty Expiry',
      type: 'date',
      section: 'Asset',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'maintenance_frequency_days',
      label: 'Maintenance Frequency (days)',
      type: 'number',
      min: 0,
      helpText:
        'Days between scheduled services. Logging a completed service auto-calculates the next due date.',
      section: 'Maintenance',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'maintenance_cost_per_service',
      label: 'Est. Cost per Service',
      type: 'number',
      step: '0.01',
      min: 0,
      section: 'Maintenance',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'maintenance_vendor',
      label: 'Preferred Maintenance Vendor',
      type: 'text',
      section: 'Maintenance',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'last_maintenance_date',
      label: 'Last Maintenance (system-tracked)',
      type: 'date',
      readOnly: true,
      section: 'Maintenance',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'next_maintenance_date',
      label: 'Next Service Date',
      type: 'date',
      helpText:
        'Next maintenance / service due date. Auto-updated when logging completed maintenance, or can be set manually.',
      section: 'Maintenance',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
    {
      key: 'license_expiry',
      label: 'License Expiry',
      type: 'date',
      helpText: 'License/certification expiry. Alert 30 days before.',
      section: 'Maintenance',
      visibleWhen: { anyOf: [{ key: 'resource_type', equals: 'EQUIPMENT' }] },
    },
  ],
};

// ── Finance ──────────────────────────────────────────────────────────────────

const glAccount: MasterDataConfig = {
  key: 'gl-account',
  owner: 'BC',
  bcNote:
    'BBP-1 §1.6: \u201CNAVFarm does NOT maintain its own Chart of Accounts. COA lives entirely in D365BC.\u201D',
  bcFields: [
    { key: 'account_code', label: 'Account No.' },
    { key: 'account_name', label: 'Account Name' },
    { key: 'bc_direct_posting', label: 'Direct Posting' },
    { key: 'bc_blocked', label: 'Blocked in BC' },
  ],
  label: 'GL Accounts',
  description: 'Chart of Accounts.',
  apiBase: '/gl-account',
  idKey: 'gl_account_id',
  group: 'Finance',
  isPrimary: true,
  columns: [
    { key: 'account_code', label: 'Code' },
    { key: 'account_name', label: 'Name' },
    { key: 'account_type', label: 'Type' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this G/L account is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this G/L account is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'account_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      placeholder: '101000',
      section: 'Identification',
    },
    {
      key: 'account_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Cash at Bank',
      section: 'Identification',
    },
    {
      key: 'account_type',
      label: 'Account Type',
      type: 'select',
      required: true,
      section: 'Identification',
      options: ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'].map(
        (v) => ({ value: v, label: v }),
      ),
    },
    {
      key: 'parent_account_id',
      label: 'Parent Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      section: 'Hierarchy',
    },
    {
      key: 'is_sub_account',
      label: 'Sub-Account',
      type: 'boolean',
      section: 'Hierarchy',
    },
    {
      key: 'is_reconciliation',
      label: 'Reconciliation Account',
      type: 'boolean',
      section: 'Hierarchy',
    },
  ],
};

// What a GL Mapping of the chosen transaction type can be narrowed by, and what its accounts are for (gl-mapping-fields.ts, from the posting code).
const glRule = (form: Record<string, any>) =>
  GL_MAPPING_TYPE_RULES.find(
    (r) => r.type === String(form.transaction_type ?? '').toUpperCase(),
  );
const glMatchedOn = (
  dimension: MappingDimension,
): NonNullable<MasterDataField['visibleWhen']> => ({
  anyOf: [
    {
      key: 'transaction_type',
      equals: GL_MAPPING_TYPE_RULES.filter((r) =>
        mappingDimensions(r.type).includes(dimension),
      ).map((r) => r.type),
    },
  ],
});
const GL_PATH_HINT: Record<MappingPath, string> = {
  INVENTORY:
    'Posted from an Inventory Ledger row: matched on Item Category, NOB, LOB, Stage, Valuation Method and Entry Type.',
  BATCH:
    'Posted as a batch or animal cost: matched on NOB, LOB and Stage only.',
  UNUSED: 'In the starter chart, but no posting reads this type.',
};
const glSideHint =
  (side: 'debit' | 'credit') => (form: Record<string, any>) => {
    const rule = glRule(form);
    if (!rule) return undefined;
    const role = side === 'debit' ? rule.debit : rule.credit;
    return rule.replaced === side
      ? `${role}. Replaced by ${ANIMAL_ACCOUNT_NOTE}; this account is the fallback.`
      : role;
  };

const glMapping: MasterDataConfig = {
  key: 'gl-mapping',
  label: 'GL Mappings',
  description:
    "Maps each posting's transaction type to its debit and credit GL accounts. The form shows only the fields that type is matched on.",
  apiBase: '/gl-mapping',
  idKey: 'mapping_id',
  group: 'Finance',
  isPrimary: true,
  lookupFor: ['gl-account'],
  columns: [
    { key: 'mapping_code', label: 'Code' },
    { key: 'transaction_type', label: 'Transaction Type' },
    { key: 'entry_type', label: 'Entry Type' },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'mapping_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      placeholder: 'MAP-001',
      helpText:
        'Optional. Leave blank until the numbering convention is agreed; a series can generate it later.',
    },
    {
      key: 'item_category_id',
      label: 'Item Category',
      type: 'select-entity',
      visibleWhen: glMatchedOn('item_category_id'),
      helpText:
        "Leave blank to match every category. Set to send one category's stock to its own accounts (e.g. vaccines to Veterinary Inventory).",
      entityEndpoint: '/item-category',
      entityValueKey: 'category_id',
      entityLabelKeys: ['category_code', 'category_name'],
    },
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText: 'Leave blank to match all NOBs.',
      visibleWhen: glMatchedOn('nob_id'),
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText: 'Leave blank to match all LOBs under the selected NOB.',
      visibleWhen: glMatchedOn('lob_id'),
    },
    {
      key: 'stage_id',
      label: 'Production Stage',
      type: 'select-entity',
      entityEndpoint: '/stage',
      entityValueKey: 'stage_id',
      entityLabelKeys: ['stage_code', 'stage_name'],
      helpText:
        'Leave blank to match all stages (wildcard). Set to make this mapping win only when the batch/animal is in this specific stage.',
      visibleWhen: glMatchedOn('stage_id'),
    },
    {
      key: 'valuation_method',
      label: 'Valuation Method',
      type: 'select-entity',
      entityEndpoint: '/costing-method',
      entityValueKey: 'method_code',
      entityLabelKeys: ['method_code', 'method_name'],
      helpText: 'Leave blank to match all costing methods.',
      visibleWhen: glMatchedOn('valuation_method'),
    },
    {
      key: 'transaction_type',
      label: 'Transaction Type',
      type: 'select',
      required: true,
      // The Inventory Ledger's own transaction types (INVENTORY_TRANSACTION_TYPES in the API); gl-mapping-transaction-types.spec.ts holds the two together.
      helpText:
        "Which posting this mapping answers. New mappings are made for the Inventory Ledger's own types; the BIO_*, mortality and variance types come from the setup seed and are edited only.",
      // A seeded type (BIO_*, MORTALITY, the variances) is not offered for a new mapping, but one already held is shown as it is.
      filterOptions: (options, form) => {
        const held = String(form.transaction_type ?? '');
        return held && !options.some((o) => o.value === held)
          ? [...options, { value: held, label: `${held} (system)` }]
          : options;
      },
      hintFor: (form) => {
        const rule = glRule(form);
        return rule ? GL_PATH_HINT[rule.path] : undefined;
      },
      options: [
        { value: 'PURCHASE', label: 'Purchase — goods receipt (GRN)' },
        { value: 'CONSUMPTION', label: 'Consumption — stock issued' },
        { value: 'OUTPUT', label: 'Output — produced stock in' },
        { value: 'TRANSFER_SHIPMENT', label: 'Transfer Out — shipment' },
        { value: 'TRANSFER_RECEIPT', label: 'Transfer In — receipt' },
        { value: 'SALES', label: 'Sales — stock sold' },
        {
          value: 'VARIANCE_POSITIVE',
          label: 'Stock Adjustment — positive variance',
        },
        {
          value: 'VARIANCE_NEGATIVE',
          label: 'Stock Adjustment — negative variance',
        },
        { value: 'OVERHEAD', label: 'Overhead — no stock moves' },
        { value: 'DESCRIPTIVE', label: 'Descriptive — observation only' },
      ],
    },
    {
      key: 'entry_type',
      label: 'Entry Type',
      type: 'select',
      helpText:
        'Leave blank to match every entry type. Set to make this mapping win only for ledger rows written with this entry type.',
      visibleWhen: glMatchedOn('entry_type'),
      // Only the entry types a row of the chosen transaction type is written with.
      filterOptions: (options, form) => {
        const rule = glRule(form);
        return rule
          ? options.filter((o) => rule.entryTypes.includes(o.value))
          : options;
      },
      options: [
        { value: 'POSITIVE', label: 'Positive — stock in' },
        { value: 'NEGATIVE', label: 'Negative — stock out' },
        { value: 'TRANSFER', label: 'Transfer — between locations' },
        { value: 'OVERHEAD', label: 'Overhead — no stock moves' },
        { value: 'DESCRIPTIVE', label: 'Descriptive — observation only' },
      ],
    },
    {
      key: 'debit_gl_account_id',
      label: 'Debit GL Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      hintFor: glSideHint('debit'),
    },
    {
      key: 'credit_gl_account_id',
      label: 'Credit GL Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      hintFor: glSideHint('credit'),
    },
  ],
};

const glPostingGroup: MasterDataConfig = {
  key: 'gl-posting-group',
  label: 'Posting Groups',
  description:
    'The GL accounts of a class of items, set once. An item picks one group and takes its accounts from it. A biological group holds the animal accounts; an inventory group holds the stock and cost-of-sales accounts.',
  apiBase: '/gl-posting-group',
  idKey: 'posting_group_id',
  group: 'Finance',
  isPrimary: true,
  lookupFor: ['item'],
  columns: [
    { key: 'group_code', label: 'Code' },
    { key: 'group_name', label: 'Name' },
    // "Group Type", not "Kind" (client, 18 Nov); the list shows the same words as the form.
    {
      key: 'kind',
      label: 'Group Type',
      labels: {
        BIOLOGICAL: 'Biological (animals)',
        INVENTORY: 'Inventory (stock items)',
      },
    },
    { key: 'item_count', label: 'Items' },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'group_code',
      label: 'Code',
      type: 'text',
      required: true,
      createOnly: true,
      placeholder: 'GP-IMP-F',
      helpText:
        'Short and unique within the company. It cannot be changed later.',
    },
    {
      key: 'group_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Imported gilts',
    },
    {
      key: 'kind',
      label: 'Group Type',
      type: 'select',
      required: true,
      createOnly: true,
      options: [
        { value: 'BIOLOGICAL', label: 'Biological (animals)' },
        { value: 'INVENTORY', label: 'Inventory (stock items)' },
      ],
      defaultValue: 'BIOLOGICAL',
      helpText:
        'Biological items take a biological group; stock items an inventory group. It cannot be changed later.',
    },
    {
      key: 'asset_gl_id',
      label: 'Acquisition Cost Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText: 'GL account the animals are carried in. Required.',
      visibleWhen: { allOf: [{ key: 'kind', equals: 'BIOLOGICAL' }] },
    },
    {
      key: 'accum_amort_gl_id',
      label: 'Accumulated Amortization Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText:
        'Credited by each amortization charge. Needed for amortization costing.',
      visibleWhen: { allOf: [{ key: 'kind', equals: 'BIOLOGICAL' }] },
    },
    {
      key: 'amort_expense_gl_id',
      label: 'Amortization Expense Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText:
        'Debited by each amortization charge. Needed for amortization costing.',
      visibleWhen: { allOf: [{ key: 'kind', equals: 'BIOLOGICAL' }] },
    },
    {
      key: 'fv_gain_gl_id',
      label: 'Fair Value Gain Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText: 'Credited by a fair value gain. Needed for fair value costing.',
      visibleWhen: { allOf: [{ key: 'kind', equals: 'BIOLOGICAL' }] },
    },
    {
      key: 'fv_loss_gl_id',
      label: 'Fair Value Loss Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText:
        'Debited by a fair value loss. Leave empty to post losses to the gain account.',
      visibleWhen: { allOf: [{ key: 'kind', equals: 'BIOLOGICAL' }] },
    },
    {
      key: 'fv_adjustment_gl_id',
      label: 'Fair Value Adjustment Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText:
        "An asset account apart from acquisition cost: a breeding animal's fair value gains and losses are carried here, so cost and fair value stay separate. Leave empty to carry them in the acquisition cost account.",
      visibleWhen: { allOf: [{ key: 'kind', equals: 'BIOLOGICAL' }] },
    },
    {
      key: 'writeoff_gl_id',
      label: 'Mortality / Impairment Loss Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText: 'Debited when an animal of an item in this group dies.',
      visibleWhen: { allOf: [{ key: 'kind', equals: 'BIOLOGICAL' }] },
    },
    {
      key: 'inventory_gl_id',
      label: 'Inventory Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText: 'GL account the stock is carried in. Required.',
      visibleWhen: { allOf: [{ key: 'kind', equals: 'INVENTORY' }] },
    },
    {
      key: 'cogs_gl_id',
      label: 'COGS Account',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/gl-account',
      entityValueKey: 'gl_account_id',
      entityLabelKeys: ['account_code', 'account_name'],
      helpText: 'GL account the cost of stock used or sold is posted to.',
      visibleWhen: { allOf: [{ key: 'kind', equals: 'INVENTORY' }] },
    },
    // Create takes no is_active (a new group is active by default); only the update API accepts it.
    {
      key: 'is_active',
      label: 'Active',
      type: 'boolean',
      editOnly: true,
      helpText: 'A group in use by an item cannot be made inactive.',
    },
  ],
};

const costCenter: MasterDataConfig = {
  owner: 'BC',
  bcNote:
    'BBP-1 §1.8: \u201CDimensions are configured in D365BC and mirrored in NAVFarm dimension master via API sync. The dimensions (cost centre) will be created in NAVFarm same as in BC365.\u201D The primary mandatory dimension is Cost Centre = Farm Code.',
  key: 'cost-center',
  label: 'Cost Centres',
  description: 'Dimensions for cost allocation and reporting.',
  apiBase: '/cost-center',
  idKey: 'cost_center_id',
  codeField: 'cost_center_code',
  codeFieldGenerated: true,
  group: 'Finance',
  isPrimary: true,
  lookupFor: ['gl-account'],
  columns: [
    { key: 'cost_center_code', label: 'Code' },
    { key: 'cost_center_name', label: 'Name' },
    { key: 'cost_center_type', label: 'Type' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this cost centre is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this cost centre is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'cost_center_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      placeholder: 'DEPT-ADMIN',
    },
    {
      key: 'cost_center_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Administrative Department',
    },
    {
      key: 'cost_center_type',
      label: 'Cost Centre Type',
      type: 'select',
      required: true,
      options: ['DEPARTMENT', 'FARM', 'WAREHOUSE', 'PROJECT', 'OTHER'].map(
        (v) => ({ value: v, label: v }),
      ),
    },
    {
      key: 'parent_cost_center_id',
      label: 'Parent Cost Centre',
      type: 'select-entity',
      entityEndpoint: '/cost-center',
      entityValueKey: 'cost_center_id',
      entityLabelKeys: ['cost_center_code', 'cost_center_name'],
    },
  ],
};

/**
 * Departments (Rishi, 12 Oct): the company's Cost Centre rows of type
 * DEPARTMENT, managed from Company Settings > Departments. Not a master-data
 * page of its own (it is not in MASTER_DATA_CONFIGS); it is the Cost Centre
 * master with the type fixed, so the same API, permission and validation apply.
 */
export const departmentMaster: MasterDataConfig = {
  key: 'department',
  label: 'Departments',
  singular: 'Department',
  apiBase: '/cost-center',
  idKey: 'cost_center_id',
  codeField: 'cost_center_code',
  codeFieldGenerated: true,
  group: 'Finance',
  hideGroupBadge: true,
  fixedFilter: {
    queryParam: 'costCenterType',
    payloadKey: 'cost_center_type',
    value: 'DEPARTMENT',
  },
  columns: [
    { key: 'cost_center_code', label: 'Code' },
    { key: 'cost_center_name', label: 'Name' },
  ],
  fields: [
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'cost_center_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      placeholder: 'STORES',
    },
    {
      key: 'cost_center_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Stores',
    },
  ],
};

/**
 * Both tables have been in the database since the start — currency_master and
 * exchange_rate, with endpoints behind them — and neither had a screen. It
 * showed: exchange_rate held zero rows, because there was no way to enter one,
 * and currency_master held three, one of which was the Indian Rupee.
 *
 * No NOB/LOB or company scoping. currency_master has no company_id column and a
 * currency means the same thing in every workspace, so unlike the other masters
 * this one is platform-wide reference data the client curates.
 */
/**
 * Countries are reference data, not a picker with no home: Currencies names the
 * countries a currency is legal tender in, and Suppliers and Customers record
 * one. Without a screen the list could only be read, never extended — the 25
 * seeded rows were the whole world as far as the app was concerned.
 *
 * Tenant-scoped despite living in the platform schema too: CountryService reads
 * the tenant database, so adding one here adds it for this tenant only.
 *
 * It sits in the Currencies workbook rather than the sidebar — see tabOf below.
 */
const country: MasterDataConfig = {
  key: 'country',
  label: 'Countries',
  singular: 'Country',
  description:
    'Countries the business deals with. Used by currencies, suppliers and customers.',
  apiBase: '/country',
  idKey: 'country_id',
  group: 'Finance',
  // A sheet of the Currencies workbook, not a master of its own. A country is
  // only ever reached through the thing that needs it — which currency is legal
  // tender where, which country a supplier is in — so it earns a tab beside
  // Exchange Rates rather than its own line in the sidebar. Rishi's call.
  tabOf: 'currency',
  tabLabel: 'Countries',
  columns: [
    { key: 'iso2', label: 'Code' },
    { key: 'country_name', label: 'Name' },
    { key: 'iso3', label: 'ISO3' },
    { key: 'phone_code', label: 'Dialing Code' },
    { key: 'flag_emoji', label: 'Flag' },
  ],
  fields: [
    {
      key: 'iso2',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      placeholder: 'ZW',
      helpText:
        'The two-letter ISO 3166-1 alpha-2 code. This is what currencies and addresses store.',
    },
    {
      key: 'country_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'Zimbabwe',
    },
    {
      key: 'iso3',
      label: 'ISO3 Code',
      type: 'text',
      createOnly: true,
      required: true,
      placeholder: 'ZWE',
      helpText: 'The three-letter ISO 3166-1 alpha-3 code.',
    },
    {
      key: 'phone_code',
      label: 'Dialing Code',
      type: 'text',
      placeholder: '+263',
    },
    { key: 'flag_emoji', label: 'Flag', type: 'text', placeholder: '🇿🇼' },
  ],
};

const currency: MasterDataConfig = {
  key: 'currency',
  label: 'Currencies',
  singular: 'Currency',
  description:
    'Currencies the business transacts in, and the countries each one is legal tender in.',
  apiBase: '/currency',
  idKey: 'currency_id',
  group: 'Finance',
  isPrimary: true,
  columns: [
    { key: 'iso_code', label: 'Code' },
    { key: 'currency_name', label: 'Name' },
    { key: 'symbol', label: 'Symbol' },
    { key: 'country_codes', label: 'Countries' },
    { key: 'decimal_places', label: 'Decimals' },
  ],
  fields: [
    {
      key: 'iso_code',
      label: 'Code',
      type: 'text',
      createOnly: true,
      required: true,
      placeholder: 'USD',
      helpText: 'The three-letter ISO 4217 code. Saved uppercase, and unique.',
    },
    {
      key: 'currency_name',
      label: 'Name',
      type: 'text',
      required: true,
      placeholder: 'US Dollar',
    },
    {
      key: 'symbol',
      label: 'Symbol',
      type: 'text',
      required: true,
      placeholder: '$',
    },
    {
      // Countries, not one country: the euro is legal tender across the
      // eurozone and the US dollar is legal tender in Zimbabwe as well as the
      // United States, so a single country field could record neither.
      key: 'country_codes',
      label: 'Countries',
      type: 'select-entity',
      multiple: true,
      entityEndpoint: '/country',
      entityValueKey: 'iso2',
      entityLabelKeys: ['iso2', 'country_name'],
      emptyMultipleLabel: 'None recorded',
      helpText: 'Every country where this currency is legal tender.',
    },
    {
      key: 'symbol_position',
      label: 'Symbol Position',
      type: 'select',
      options: [
        { value: 'PREFIX', label: 'Before the amount — $100' },
        { value: 'SUFFIX', label: 'After the amount — 100 $' },
      ],
    },
    {
      key: 'decimal_places',
      label: 'Decimal Places',
      type: 'number',
      min: 0,
      max: 6,
      placeholder: '2',
      helpText:
        '0 for currencies with no minor unit, such as the yen and the dong.',
    },
  ],
};

/**
 * Rates are entered by hand and kept per date, never overwritten: BBP-1 §1.1
 * has Finance entering the USD rate manually, and restating a past period needs
 * the rate as at that date.
 *
 * The source can be selected explicitly. When it is omitted, the API uses the
 * active company's canonical base currency; it never assumes USD.
 */
const exchangeRate: MasterDataConfig = {
  key: 'exchange-rate',
  label: 'Exchange Rates',
  singular: 'Exchange Rate',
  description:
    "Dated conversion rates for the active company. An omitted source uses that company's base currency.",
  apiBase: '/currency/rates',
  idKey: 'rate_id',
  group: 'Finance',
  tabOf: 'currency',
  tabLabel: 'Exchange Rates',
  supportsRestore: false,
  columns: [
    { key: 'from_currency', label: 'Base' },
    { key: 'to_currency', label: 'Currency' },
    { key: 'rate', label: 'Rate' },
    { key: 'rate_date', label: 'Date' },
    { key: 'rate_source', label: 'Source' },
  ],
  fields: [
    {
      key: 'from_currency_id',
      label: 'Source Currency',
      type: 'select-entity',
      entityEndpoint: '/currency',
      entityValueKey: 'currency_id',
      entityLabelKeys: ['iso_code', 'currency_name'],
      helpText:
        "Optional. When omitted, the active company's base currency is used.",
    },
    {
      key: 'to_currency_id',
      label: 'Currency',
      type: 'select-entity',
      required: true,
      entityEndpoint: '/currency',
      entityValueKey: 'currency_id',
      entityLabelKeys: ['iso_code', 'currency_name'],
      helpText: 'The currency being quoted by this rate.',
    },
    {
      key: 'rate',
      label: 'Conversion Rate',
      type: 'number',
      min: 0,
      required: true,
      step: '0.000001',
      placeholder: '36.25',
      helpText:
        'How many units of the quoted currency one unit of the source currency buys.',
    },
    {
      key: 'rate_date',
      label: 'Rate Date',
      type: 'date',
      required: true,
      helpText:
        'Rates are kept per date and never overwritten, so a past period can be restated at the rate that applied then.',
    },
    {
      key: 'rate_source',
      label: 'Source',
      type: 'text',
      placeholder: 'MANUAL',
      helpText: 'Where the rate came from. The client enters these by hand.',
    },
  ],
};

// AI Station (plan 2026-11-02-ai-station-semen-collection, Phase 1). The rules of each breeding line are master data,
// not code: nothing below carries a client figure as a default. A row with no Breeding Line is the company default.
const breedingLineSetup: MasterDataConfig = {
  key: 'breeding-line-setup',
  label: 'Breeding Line Setup',
  singular: 'Breeding Line Setup',
  apiBase: '/breeding-line-setup',
  idKey: 'setup_id',
  group: 'Piggery',
  isPrimary: true,
  description:
    'How each breeding line (Tempo, L-Line, Z-Line) is collected at the AI Station: its collection days, whether and how it is pooled, its colorant, its lot label, and where its semen may go. A setup with no Breeding Line is the default for any line without its own.',
  columns: [
    { key: 'line_label', label: 'Breeding Line' },
    { key: 'collection_mode', label: 'Collection' },
    { key: 'collection_weekdays', label: 'Days' },
    { key: 'pooling_allowed', label: 'Pooled' },
    { key: 'max_boars_per_lot', label: 'Max Boars / Lot' },
    { key: 'semen_item_code', label: 'Semen Item' },
    { key: 'colorant_name', label: 'Colorant' },
    { key: 'label_template', label: 'Label' },
    { key: 'destination_rule', label: 'Destination' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this setup is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this setup is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'breed_id',
      label: 'Breeding Line',
      type: 'select-entity',
      createOnly: true,
      searchable: true,
      entityEndpoint: '/breed',
      entityValueKey: 'breed_id',
      entityLabelKeys: ['breed_code', 'breed_name'],
      helpText:
        'The line these rules are for. Fixed after create. Leave blank for the company default, read for any line that has no setup of its own.',
      section: 'Line',
    },
    // The semen item the line's collections and requests use (0266): only items marked as semen are offered.
    {
      key: 'semen_item_id',
      label: 'Semen Item',
      type: 'select-entity',
      searchable: true,
      entityEndpoint: '/item?isSemen=true&isActive=true',
      entityValueKey: 'item_id',
      entityLabelKeys: ['item_code', 'item_name'],
      helpText:
        "The item this line's semen is collected and requested as. Only items with Semen Item switched on are listed.",
      section: 'Line',
    },
    {
      key: 'collection_mode',
      label: 'Collection',
      type: 'select',
      required: true,
      defaultValue: 'SCHEDULED',
      options: [
        { value: 'SCHEDULED', label: 'Scheduled (fixed weekdays)' },
        { value: 'ON_REQUEST', label: 'On request' },
      ],
      section: 'Collection',
    },
    {
      key: 'collection_weekdays',
      label: 'Collection Days',
      type: 'select-entity',
      multiple: true,
      entityEndpoint: '/breeding-line-setup/weekday-options',
      entityValueKey: 'weekday_code',
      entityLabelKeys: ['weekday_code', 'weekday_name'],
      emptyMultipleLabel: 'None selected',
      visibleWhen: { anyOf: [{ key: 'collection_mode', equals: 'SCHEDULED' }] },
      requiredWhen: {
        anyOf: [{ key: 'collection_mode', equals: 'SCHEDULED' }],
      },
      section: 'Collection',
    },
    {
      key: 'boars_per_collection_day',
      label: 'Boars per Collection Day',
      type: 'number',
      min: 1,
      step: '1',
      helpText:
        'How many boars of this line are tapped each collection day. Blank = no limit.',
      section: 'Collection',
    },
    {
      key: 'pooling_allowed',
      label: 'Semen may be pooled',
      type: 'boolean',
      defaultValue: 'true',
      helpText: 'Off means one boar per lot: the semen is never pooled.',
      section: 'Pooling',
    },
    {
      key: 'min_boars_per_lot',
      label: 'Min Boars per Lot',
      type: 'number',
      min: 1,
      step: '1',
      section: 'Pooling',
    },
    {
      key: 'max_boars_per_lot',
      label: 'Max Boars per Lot',
      type: 'number',
      min: 1,
      step: '1',
      section: 'Pooling',
    },
    {
      key: 'colorant_name',
      label: 'Colorant',
      type: 'text',
      maxLength: 50,
      helpText:
        'The colour added to the semen before it is packed (for example Green). Blank = none.',
      section: 'Colorant & Label',
    },
    {
      key: 'label_template',
      label: 'Lot Label Template',
      type: 'text',
      maxLength: 100,
      placeholder: 'Pick a format, or add parts below',
      labelTemplate: true,
      helpText:
        "The text printed on the lot's sachets. Pick a ready format, or add the parts with the buttons and type any plain text between them (for example POOL- before Week). The box shows what a sachet will read. Blank = no label.",
      section: 'Colorant & Label',
    },
    {
      key: 'destination_rule',
      label: 'Destination',
      type: 'select',
      required: true,
      defaultValue: 'ANY',
      options: [
        { value: 'ANY', label: 'Any farm' },
        { value: 'LIST', label: 'A list of farms' },
        { value: 'ONE', label: 'One farm' },
      ],
      section: 'Destination',
    },
    {
      key: 'destination_farm_ids',
      label: 'Destination Farms',
      type: 'select-entity',
      multiple: true,
      searchable: true,
      entityEndpoint: '/location?locationType=FARM&rootOnly=true&isActive=true',
      entityValueKey: 'location_id',
      entityLabelKeys: ['location_code', 'location_name'],
      emptyMultipleLabel: 'None selected',
      visibleWhen: { anyOf: [{ key: 'destination_rule', notEquals: 'ANY' }] },
      section: 'Destination',
    },
    {
      key: 'restrict_to_destination',
      label: 'Use Outside the Destination',
      type: 'select',
      defaultValue: 'NONE',
      options: [
        { value: 'NONE', label: 'Not restricted' },
        { value: 'WARN', label: 'Warn' },
        { value: 'BLOCK', label: 'Block' },
      ],
      visibleWhen: { anyOf: [{ key: 'destination_rule', notEquals: 'ANY' }] },
      section: 'Destination',
    },
    {
      key: 'reference_required',
      label: 'An outside reference is required',
      type: 'boolean',
      section: 'Destination',
    },
    {
      key: 'reference_label',
      label: 'Reference Label',
      type: 'text',
      maxLength: 50,
      placeholder: 'Breeding Web reference',
      visibleWhen: { anyOf: [{ key: 'reference_required', equals: true }] },
      section: 'Destination',
    },
    {
      key: 'grading_genetic_weight',
      label: 'Weight of Genetic Rank',
      type: 'number',
      min: 0,
      step: '0.01',
      helpText:
        "How much the boar's genetic rank counts in his overall grading on the Boar Selection table. The grading is a weighted average of the ranks; the lower the better. Blank or 0 = this rank is not used; both blank = no overall grading for this line.",
      section: 'Overall Grading',
    },
    {
      key: 'grading_morphology_weight',
      label: 'Weight of Morphology Rank',
      type: 'number',
      min: 0,
      step: '0.01',
      helpText:
        "How much the rank of the boar's last morphology counts in his overall grading. Blank or 0 = not used.",
      section: 'Overall Grading',
    },
    {
      key: 'bcs_frequency_days',
      label: 'Score a Boar Every (days)',
      type: 'number',
      min: 1,
      step: '1',
      helpText:
        "How often a boar's body condition is scored (SOP 21: monthly). A boar is due on the day and overdue the day after. Blank = no schedule, so no boar is ever due or overdue.",
      section: 'Body Condition',
    },
    {
      key: 'bcs_allow_feed_override',
      label: "Feed level may differ from the scale's",
      type: 'boolean',
      helpText:
        "Off: the feed level is always the scale's for the score. On: whoever assesses a boar may set another level.",
      section: 'Body Condition',
    },
    {
      key: 'bcs_override_reason_required',
      label: 'A different feed level needs a reason',
      type: 'boolean',
      defaultValue: 'true',
      visibleWhen: {
        anyOf: [{ key: 'bcs_allow_feed_override', equals: true }],
      },
      section: 'Body Condition',
    },
  ],
};

// The genetic levels of a breeding line, as bands of TSI (Average, Below average, Low, Very low on the client's sheets). The
// thresholds are the client's to enter; nothing is seeded.
const geneticLevelBand: MasterDataConfig = {
  key: 'genetic-level-band',
  label: 'Genetic Level Bands',
  singular: 'Genetic Level Band',
  apiBase: '/genetic-level-band',
  idKey: 'band_id',
  group: 'Piggery',
  isPrimary: true,
  description:
    "The genetic levels of a breeding line, as bands of TSI. A boar's level is the band his TSI falls in (both ends inclusive; a blank end is open). A band with no Breeding Line is the default for any line without its own.",
  columns: [
    { key: 'line_label', label: 'Breeding Line' },
    { key: 'level_name', label: 'Level' },
    { key: 'tsi_from', label: 'TSI From' },
    { key: 'tsi_to', label: 'TSI To' },
    { key: 'sort_order', label: 'Order' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this band is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this band is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'breed_id',
      label: 'Breeding Line',
      type: 'select-entity',
      createOnly: true,
      searchable: true,
      entityEndpoint: '/breed',
      entityValueKey: 'breed_id',
      entityLabelKeys: ['breed_code', 'breed_name'],
      helpText:
        'The line this level is for. Fixed after create. Leave blank for the company default.',
    },
    {
      key: 'level_name',
      label: 'Level',
      type: 'text',
      required: true,
      maxLength: 50,
      placeholder: 'Average',
    },
    {
      key: 'tsi_from',
      label: 'TSI From',
      type: 'number',
      step: '0.01',
      helpText: 'Inclusive. Blank = no lower end.',
    },
    {
      key: 'tsi_to',
      label: 'TSI To',
      type: 'number',
      step: '0.01',
      helpText: 'Inclusive. Blank = no upper end.',
    },
    {
      key: 'sort_order',
      label: 'Order',
      type: 'number',
      min: 0,
      step: '1',
      helpText: 'The order levels are listed in.',
    },
  ],
};

// The class a selected gilt takes from her parentage (BBP-2 "Selection of Gilts for Breeding": Z + Z Local GGP, Z + L Local GP, Z + Tempo Local Parent). A line is a
// breed; the client says the class depends on the dam and the sire. The pairs and the items are the client's to enter; nothing is seeded.
const giltClassRule: MasterDataConfig = {
  key: 'gilt-class-rule',
  label: 'Gilt Class Rules',
  singular: 'Gilt Class Rule',
  apiBase: '/gilt-class-rule',
  idKey: 'rule_id',
  group: 'Piggery',
  isPrimary: true,
  description:
    "The class a gilt takes when she is selected from a litter, by her parents' lines: the dam's breeding line and the sire's breeding line give the item she is registered as, and the item carries the class's accounts and costing terms. With no rule for a pair, whoever selects the gilts names the item.",
  columns: [
    { key: 'dam_line_label', label: "Dam's Line" },
    { key: 'sire_line_label', label: "Sire's Line" },
    { key: 'gilt_item_label', label: 'Gilt Item' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this rule is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this rule is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'dam_breed_id',
      label: "Dam's Line",
      type: 'select-entity',
      required: true,
      createOnly: true,
      searchable: true,
      entityEndpoint: '/breed',
      entityValueKey: 'breed_id',
      entityLabelKeys: ['breed_code', 'breed_name'],
      helpText:
        "The breeding line of the gilt's dam (the sow). Fixed after create.",
    },
    {
      key: 'sire_breed_id',
      label: "Sire's Line",
      type: 'select-entity',
      required: true,
      createOnly: true,
      searchable: true,
      entityEndpoint: '/breed',
      entityValueKey: 'breed_id',
      entityLabelKeys: ['breed_code', 'breed_name'],
      helpText:
        "The breeding line of the gilt's sire (the boar). Fixed after create.",
    },
    {
      key: 'gilt_item_id',
      label: 'Gilt Item',
      type: 'select-entity',
      required: true,
      searchable: true,
      entityEndpoint: '/item?itemType=LIVING_ASSET',
      entityValueKey: 'item_id',
      entityLabelKeys: ['item_code', 'item_name'],
      helpText:
        'The female breeding item a gilt of these parents is registered as, for example the Local GP or Local Parent female item.',
    },
  ],
};

// The body condition scale of a breeding line (SOP 21 Boar Body Condition Scoring): one row per score. The figures are the client's to
// enter; nothing is seeded.
const bcsScale: MasterDataConfig = {
  key: 'bcs-scale',
  label: 'Body Condition Scale',
  singular: 'Body Condition Scale',
  apiBase: '/bcs-scale',
  idKey: 'scale_id',
  group: 'Piggery',
  isPrimary: true,
  description:
    "The body condition scale boars are scored on (SOP 21): for each score, what a boar looks like, the action it needs and the feed level it sets. A row with no Breeding Line belongs to the company's default scale, used by any line without its own.",
  columns: [
    { key: 'line_label', label: 'Breeding Line' },
    { key: 'score', label: 'Score' },
    { key: 'score_name', label: 'Name' },
    { key: 'feed_kg_per_day', label: 'Feed (kg/day)' },
    { key: 'health_assessment_required', label: 'Health Assessment' },
    { key: 'medication_review', label: 'Medication Review' },
  ],
  supportsNobLobFilter: true,
  fields: [
    {
      key: 'nob_id',
      label: 'Nature of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/nobs',
      entityValueKey: 'nob_id',
      entityLabelKeys: ['nob_code', 'nob_name'],
      helpText:
        'Leave blank if this scale is shared across all business verticals.',
    },
    {
      key: 'lob_id',
      label: 'Line of Business',
      type: 'select-entity',
      entityEndpoint: '/setup/wizard/lobs/{value}',
      entityValueKey: 'lob_id',
      entityLabelKeys: ['lob_code', 'lob_name'],
      dependsOn: 'nob_id',
      helpText:
        'Leave blank if this scale is shared across all LOBs under the selected NOB.',
    },
    { key: 'company_id', label: 'Company', type: 'text', hideInForm: true },
    {
      key: 'breed_id',
      label: 'Breeding Line',
      type: 'select-entity',
      createOnly: true,
      searchable: true,
      entityEndpoint: '/breed',
      entityValueKey: 'breed_id',
      entityLabelKeys: ['breed_code', 'breed_name'],
      helpText:
        'The line this scale row is for. Fixed after create. Leave blank for the company default scale.',
    },
    {
      key: 'score',
      label: 'Score',
      type: 'number',
      required: true,
      createOnly: true,
      min: 0,
      max: 100,
      step: '1',
      helpText: 'Fixed after create.',
    },
    {
      key: 'score_name',
      label: 'Name',
      type: 'text',
      maxLength: 50,
      placeholder: 'Normal / ideal',
    },
    {
      key: 'indicators',
      label: 'Condition Indicators',
      type: 'textarea',
      maxLength: 300,
      helpText: 'What a boar at this score looks like.',
    },
    {
      key: 'required_action',
      label: 'Required Action',
      type: 'textarea',
      maxLength: 300,
      helpText: 'What is to be done for a boar at this score.',
    },
    {
      key: 'feed_kg_per_day',
      label: 'Feed Level (kg per day)',
      type: 'number',
      min: 0,
      step: '0.01',
      helpText:
        'The feed level this score sets. Blank = this score leaves the feed as it is.',
    },
    {
      key: 'health_assessment_required',
      label: 'Flag for a health assessment',
      type: 'boolean',
    },
    {
      key: 'medication_review',
      label: 'Flag for a medication review',
      type: 'boolean',
    },
  ],
};

export const MASTER_DATA_CONFIGS: MasterDataConfig[] = [
  locationType,
  location,
  numberSeries,
  stage,
  activity,
  item,
  itemCategory,
  itemType,
  itemAttribute,
  itemTemplateConfig,
  uom,
  uomConversion,
  animal,
  species,
  breed,
  breedLifecycleStage,
  kpiMetric,
  reason,
  breedingLineSetup,
  geneticLevelBand,
  giltClassRule,
  bcsScale,
  alertRule,
  reportingPeriod,
  accountingPeriod,
  binDietAssignment,
  disease,
  feedFormula,
  supplier,
  customer,
  resource,
  glAccount,
  glMapping,
  glPostingGroup,
  costCenter,
  country,
  currency,
  exchangeRate,
  ...LOGISTICS_CONFIGS,
  ...BUDGET_CONFIGS,
];

export const MASTER_DATA_GROUPS = [
  'Farm Operations',
  'Production',
  'Inventory',
  'Piggery',
  'Livestock & Health',
  'Business Partners',
  'Finance',
  'Logistics',
  'Budget',
] as const;

/**
 * Client-specified top-nav sequence (2026-09-22): Location, Number Series,
 * Item, Stage, Breed, Animal Register, Activity — a flat order, not grouped
 * by module. Masters not named here still appear; they're appended after, in
 * their existing relative order, so this only pins the front of the list.
 */
/**
 * The Farm Master flyout, in categories. It had grown to ~30 masters in one flat list; these headings are
 * navigation only — `config.group` (the badge on a master's own page) is left as it was. A primary master
 * not listed here still appears, under "Other", so a new master can never silently drop out of the menu.
 * The original client order (Locations, Number Series, Items, Stages, Breeds, Animal Register, Activity,
 * Reporting Periods, Accounting Periods, Alert Rules) is kept inside each category.
 */
export const MASTER_DATA_NAV_GROUPS: { label: string; keys: string[] }[] = [
  {
    label: 'General Setup',
    keys: ['location', 'number-series', 'currency', 'reason', 'resource'],
  },
  // QC Parameters is not a config-driven master; the layout inserts it right after Items.
  { label: 'Items & Purchasing', keys: ['item', 'uom', 'supplier'] },
  {
    label: 'Livestock & Breeding',
    keys: [
      'stage',
      'breed',
      'animal',
      'activity',
      'breeding-line-setup',
      'genetic-level-band',
      'gilt-class-rule',
      'bcs-scale',
    ],
  },
  {
    label: 'Finance & Accounting',
    keys: [
      'accounting-period',
      'gl-account',
      'gl-posting-group',
      'gl-mapping',
      'cost-center',
      'budget',
    ],
  },
  {
    label: 'Reporting & Alerts',
    keys: ['reporting-period', 'kpi-metric', 'alert-rule'],
  },
  {
    label: 'Logistics',
    keys: [
      'vehicle',
      'driver',
      'delivery-zone',
      'route',
      'freight-rate',
      'service-plan',
      'logistics-setting',
    ],
  },
];

export const MASTER_DATA_NAV_OTHER_GROUP = 'Other';

export const MASTER_DATA_NAV_ORDER: string[] = MASTER_DATA_NAV_GROUPS.flatMap(
  (g) => g.keys,
);

export function masterNavGroup(key: string): string {
  return (
    MASTER_DATA_NAV_GROUPS.find((g) => g.keys.includes(key))?.label ??
    MASTER_DATA_NAV_OTHER_GROUP
  );
}

export function getConfig(key: string): MasterDataConfig | undefined {
  if (key === 'no-series')
    return MASTER_DATA_CONFIGS.find((c) => c.key === 'number-series');
  return MASTER_DATA_CONFIGS.find((c) => c.key === key);
}

/**
 * The routes of a master's own tabs. A tab is a master in its own right at its own path — Vehicle Documents is
 * /master-data/vehicle-document, not a path under /master-data/vehicle — and only primary masters appear in the
 * sidebar. Without telling the menu that these paths belong to the parent, opening any tab left the whole Farm
 * Master flyout unhighlighted, so it could not say which master you were inside.
 */
export function masterTabRoutes(parentKey: string): string[] {
  return MASTER_DATA_CONFIGS.filter((c) => c.tabOf === parentKey).map(
    (c) => `/master-data/${c.key}`,
  );
}

export { STATUS_OPTIONS };
