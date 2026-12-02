import type { TranslationKeys } from "@/utils/translations";

export type FieldType =
  | "text"
  | "textarea"
  | "number"
  | "boolean"
  | "email"
  | "date"
  | "time"
  | "select"
  | "select-entity"
  | "field-list"
  | "json"
  | "string-list"
  | "image"
  | "map"
  | "latlng";

export interface SelectOption {
  value: string;
  label: string;
}

/** One condition for `requiredWhen`: matches when `key`'s current form value equals `equals`
 * (or one of `equals`, if an array), or when it's anything OTHER than `notEquals` (or none of
 * them, if an array) — useful for "every type except this one," where enumerating every other
 * value would silently miss one added later. With neither given, matches on any non-empty
 * value. */
export interface RequiredCondition {
  key: string;
  equals?: string | boolean | Array<string | boolean | null | undefined>;
  notEquals?: string | boolean | Array<string | boolean | null | undefined>;
  /** Matches when the value, upper-cased, starts with this prefix (e.g. every FEED-* item type). */
  startsWith?: string;
}

export interface MasterDataField {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /**
   * Marks this field conditionally required — required only when at least one of `anyOf`'s
   * conditions (or all of `allOf`'s conditions) currently matches the form's live values.
   */
  requiredWhen?: { anyOf?: RequiredCondition[]; allOf?: RequiredCondition[] };
  /** Live check against the form's values: returns the message to show under the field (and to block saving with), or null. */
  validate?: (value: any, form: Record<string, any>) => string | null;
  /** Render and submit only while condition matches. Supports anyOf or allOf. */
  visibleWhen?: { anyOf?: RequiredCondition[]; allOf?: RequiredCondition[] };
  /** With visibleWhen: stay hidden on edit even when the record already holds a value (it is kept, not sent). */
  hideStoredWhenHidden?: boolean;
  /**
   * On edit, send only a value that differs from the one the record opened with. For a figure the system also writes
   * (a truck's odometer), so saving the form does not put back what it was when the form opened.
   */
  sendOnlyWhenChanged?: boolean;
  /**
   * Edited in a stacked dialog opened from a button in the record dialog's header, not in the form grid. Still part
   * of the form state and payload. `true` = the "KPIs & Alerts" dialog; a string names another dialog (and button).
   */
  subDialog?: boolean | string;
  placeholder?: string;
  /** Extra CSV header labels the generic importer accepts for this field, beyond its own key and
   * label (e.g. "Master Code", "ID" for a master's primary identity field). Configuration-only —
   * never inferred from the field's type or name, so it can't collide with an unrelated field. */
  aliases?: string[];
  /**
   * The form key holding the longitude. On a `latlng` field this field's own key holds the latitude; on a `map`
   * field `mapLatitudeKey` names it, because the map itself writes no column of its own.
   *
   * A coordinate pair is two columns but one thing to fill in, so `latlng` renders both boxes inside a single
   * form cell — the width of any other field — and the `map` that sets them sits full-width below (Rishi,
   * 5 Nov). Only the `latlng` field carries them into the payload; the `map` is `filterOnly`.
   */
  mapLongitudeKey?: string;
  /** `map` field only: the form key holding the latitude, since a map field's own key is not a column. */
  mapLatitudeKey?: string;
  /**
   * `latlng` field only: take the point from the record chosen in another field rather than asking for it twice.
   * A Delivery Zone names a Location, and the Location Master already holds that place's coordinates — so
   * choosing the farm should put the pin on the farm (Rishi, 5 Nov).
   *
   * Fills on a *change* of `sourceKey`, never on open, so a point moved by hand survives reopening the record;
   * and never clears, so choosing a location that has no coordinates of its own leaves what is already there.
   */
  coordinatesFrom?: {
    /** The field holding the chosen record (e.g. `location_id`); its own `entityEndpoint` supplies the rows. */
    sourceKey: string;
    latitudeKey: string;
    longitudeKey: string;
  };
  /**
   * Take this field's value off the record chosen in another field, rather than asking for something already
   * known. A Service Plan for one truck does not need to be told what type that truck is (Rishi, 5 Nov).
   *
   * Filled whenever the source changes and cleared when the source is cleared, because the value was derived
   * rather than chosen — leaving it behind would silently turn "this truck" into "every truck of this type".
   * Pair with `readOnlyWhenSet: sourceKey` so a derived value cannot be edited out of step with its source.
   */
  copyFrom?: {
    /** The field holding the chosen record; its own `entityEndpoint` supplies the rows. */
    sourceKey: string;
    /** The column to take off that record. */
    valueKey: string;
  };
  /**
   * `map` field only: after a point is picked, ask the API how far it is from the previous one and put the answer
   * in `targetKey`. `params` maps a query parameter to the form field supplying it; the call is skipped until all
   * of them have a value. The filled number stays editable — it is a suggestion, not a lock.
   */
  mapAutoDistance?: {
    endpoint: string;
    params: Record<string, string>;
    targetKey: string;
  };
  /**
   * `map` field only: points to draw on the map for context, fetched whenever every field in `params` has a
   * value. A route's stops are placed against where the route starts, where it ends and the stops already on it,
   * so the map has to show them. `idParam` names the query parameter carrying the record being edited, so a stop
   * is not drawn as context for itself.
   */
  mapMarks?: {
    endpoint: string;
    params: Record<string, string>;
    idParam?: string;
  };
  /** jsonRow select only: key of a header form field whose value this column falls back to when left empty; the fallback is shown as the placeholder. */
  defaultFromField?: string;
  /** With defaultFromField: the column is display-only and always equals the header field (lifecycle KPI Period). */
  readOnlyFollow?: boolean;
  /** json field: lay each row's cells out on one non-wrapping line (scrolls horizontally if too wide). */
  singleRow?: boolean;
  helpText?: string;
  /** Static dropdown options, for type: "select" */
  options?: SelectOption[];
  /** For type "select": narrows (or adds to) `options` from the form's live values, e.g. the entry types a chosen transaction type is written with. */
  filterOptions?: (options: SelectOption[], form: Record<string, any>) => SelectOption[];
  /** A line shown under the field, worked out from the form's live values (what the chosen type posts to). Shown when no lock or template hint applies. */
  hintFor?: (form: Record<string, any>) => string | undefined;
  /** The tooltip, worked out from the form's live values; falls back to `helpText`. */
  helpTextFor?: (form: Record<string, any>) => string | undefined;
  /** API path to fetch related records from, for type: "select-entity". In "path" mode (default), include "{value}" as a placeholder for the (single) parent field's current value. */
  entityEndpoint?: string;
  /** Field on the related record to use as the option value (defaults to its idKey) */
  entityValueKey?: string;
  /** Fields on the related record to join (" — ") for the option label */
  entityLabelKeys?: string[];
  /** Display only the related record's business code instead of its name (IDs remain internal). */
  entityDisplay?: "name" | "code";
  /** Offer inactive rows too: for a lookup where active is not what makes a row selectable, e.g. a Reporting Period; default false. */
  entityIncludeInactive?: boolean;
  /** Select multiple related values with checkboxes (submitted as an array). */
  multiple?: boolean;
  /**
   * A synthetic "All" row prepended to a `multiple` field's options, shaped
   * like a real one (e.g. `{ stage_code: "ALL", stage_name: "All Stages" }`)
   * so `entityValueKey`/`entityLabelKeys` render it exactly like the rest.
   * Selecting it clears every other selection and vice versa (MasterDataTable
   * enforces this in `setField`); it never reaches the API — an edit whose
   * value is only this option submits the field as empty, and a stored empty
   * value opens the form with this option pre-selected. Reason Master's Stage
   * Filter is the first use: the template asks for one field, and the
   * underlying column already treats empty as "no restriction" — this makes
   * that state pickable instead of implicit in leaving everything unchecked.
   */
  allOption?: Record<string, unknown>;
  /**
   * What an empty `multiple` value means on the record view. It defaults to
   * "All (no restriction)", which is right where empty widens the rule —
   * Allowed Parent Types, Applicable Stages — and wrong where empty just means
   * nothing was recorded. A currency with no countries is not legal tender
   * everywhere.
   */
  emptyMultipleLabel?: string;
  /** What a read-only record view shows when the value is empty, instead of a dash (e.g. "Not available"). */
  emptyLabel?: string;
  /**
   * For type "select-entity": key(s) of other field(s) in this form whose value this dropdown
   * depends on (e.g. lob_id depending on nob_id). Disabled until every parent has a value;
   * resets when any parent changes.
   */
  dependsOn?: string | string[];
  /**
   * How dependsOn resolves into the fetch endpoint:
   * - "path" (default): a single dependsOn key substituted for "{value}" in entityEndpoint
   *   (e.g. entityEndpoint "/setup/wizard/lobs/{value}").
   * - "query": each dependsOn key is appended to entityEndpoint as a query param, named via
   *   queryParams (e.g. entityEndpoint "/item", queryParams { nob_id: "nobId", lob_id: "lobId" }
   *   produces "/item?nobId=...&lobId=..."). Unlike "path", a parent left unset simply omits
   *   that param rather than blocking the fetch — matches the backend treating an absent
   *   filter as "show all".
   */
  dependsOnMode?: "path" | "query";
  /** Required when dependsOnMode is "query": maps each dependsOn field key to its query-param name. */
  queryParams?: Record<string, string>;
  /**
   * Optional with dependsOnMode "query": translates the parent's value before it
   * is sent, keyed by parent field then by that field's value.
   *
   * Without it the parent's raw value is the param value, which only works when
   * the two vocabularies match. A UOM list narrowed by item type does not:
   * item_type is LIVING_ASSET but the UOM master's type is COUNT. A value with no
   * entry sends no param at all, so the field falls back to the unfiltered list
   * rather than showing nothing.
   */
  queryValueMap?: Record<string, Record<string, string>>;
  /**
   * Narrows this select-entity field's options to whichever "types" another already-selected
   * master row allows — driven entirely by live master data, not a hardcoded rule. Location's
   * Parent Location uses this: the selected Location Type's own `allowed_parent_types` list
   * says which location types may be its parent (an empty list means it's a root type, e.g.
   * Farm, and the field has no options at all).
   *
   * Pair with `dependsOn: selectorKey` (default "path" mode) so the field is disabled until
   * the selector has a value and resets when the selector changes — this prop only adds the
   * type-filter and the "root type, no parent allowed" disabled state on top of that.
   */
  restrictOptionsBy?: {
    /** Field in this form holding the selector's current code (e.g. "location_type"). */
    selectorKey: string;
    /** Entity endpoint the selector field itself already fetches full rows from (e.g. "/location-type"). */
    selectorEntityEndpoint: string;
    /** Column on a selector row holding its own code, matched against the selector field's value (e.g. "type_code"). */
    selectorCodeKey: string;
    /** Column on a selector row holding the array of codes this field's options are allowed to have (e.g. "allowed_parent_types"). */
    allowListKey: string;
    /** Column on this field's own option rows to test against the allow-list (e.g. "location_type"). */
    optionCodeKey: string;
    /** Hide the control when the selected row's allow-list is empty (e.g. a root Location Type has no parent). */
    hideWhenEmpty?: boolean;
  };
  /**
   * For dependsOnMode "query": hide this field until every parent has a value,
   * and hide it when the filtered picker would be empty.
   *
   * Query mode deliberately omits an unset parent rather than blocking the
   * fetch, which is right for an optional filter but wrong for a hierarchy —
   * without this, Sub Category listed every category in the tenant while no
   * Category was chosen, and Category listed every one while no Item Type was.
   * A picker that cannot be filtered yet should not be offered at all.
   */
  requiresParent?: boolean;
  /**
   * Fill this field from another master instead of asking for it. The Item
   * Master Template describes the UOM Conversion Factor as "Auto-filled from
   * uom_conversion_master. 1 secondary = N primary", so a value that table
   * already holds should not be typed again — and the two can then never
   * disagree.
   *
   * `params` maps a field on this form to the query param that filters the
   * lookup. When every one has a value the endpoint is queried: a hit fills the
   * field and locks it, a miss leaves it editable so the value is captured here
   * for the first time.
   */
  derivedFrom?: { endpoint: string; params: Record<string, string>; valueKey: string; missingHelpText?: string };
  /**
   * Describes one entry of a `json` array field so it can be edited as rows of
   * real inputs — add, fill, delete — instead of asking someone to type valid
   * JSON into a textarea. Typing JSON by hand is how you get a trailing comma
   * and a rejected save with nothing useful to say about it.
   *
   * Each column may itself be a select-entity, so an entry that references
   * another master (an item attribute, a feed ingredient) is chosen rather
   * than pasted as a UUID — or a plain `select` with `options`, for a closed
   * set of values that is not a master at all (a vaccination's route, or what
   * its schedule counts from). Anything else renders as a text or number input.
   */
  jsonRow?: MasterDataField[];
  /**
   * Rows this list always carries. Every row from `endpoint` whose `flag`
   * column is true is present from the moment the form opens, keyed by `key`,
   * and cannot be removed or repointed — an item attribute marked Mandatory is
   * on every item in scope, so leaving it off is not one of the choices the
   * form should offer.
   *
   * The value is still typed per item; only the row's presence is fixed.
   */
  requiredRows?: { endpoint: string; flag: string; key: string };
  /**
   * Field exists purely to scope a sibling select-entity field's options (e.g. a helper
   * nob_id/lob_id pair on a form whose own table has no such column) — collected in the form
   * but excluded from the save payload.
   */
  filterOnly?: boolean;
  /**
   * List-filter source for a select-entity column whose form picker depends on another field (the
   * Animal Register's Source GRN follows its Item). The list loads this endpoint once, offers its rows
   * as the column's filter choices and shows their label in the column instead of the raw id.
   */
  filterEndpoint?: string;
  /** Excluded from the create/edit form (e.g. company_id, auto-injected) */
  hideInForm?: boolean;
  /** Visible for context but never editable or included in a save payload. */
  readOnly?: boolean;
  /** Include this field in the generic CSV importer/template even though it's readOnly on the
   * manual form — for a code that the live form hides (normally auto-generated) but that create
   * still accepts explicitly, e.g. Location's location_code. No effect unless readOnly is set. */
  importable?: boolean;
  /**
   * A display-only age worked out live from two date fields on this form: whole weeks, the days
   * past the last whole week ("11 weeks 6 days" is 11 and 6), both as one reading ("11 weeks 6 days"),
   * or the total days. Never saved - the API computes what it stores. Empty until both dates are
   * filled and the entry is not before birth.
   */
  ageFromDates?: { from: string; to: string; unit: "weeks" | "days" | "weeksAndDays" | "totalDays" };
  /** Excluded from the list table */
  hideInTable?: boolean;
  /**
   * Column stays in the list table but is offered as no list filter — e.g. a
   * resource's Next Maintenance Date and Cost Rate, which are system-tracked
   * figures nobody narrows a resource list by.
   */
  noFilter?: boolean;
  /** When this field stands in as a list column (config.columns is omitted):
   *  same meaning as columns[].decimals/decimalsFromKey below. */
  decimals?: number;
  decimalsFromKey?: string;
  /** Column width hint for number inputs supporting decimals */
  step?: number | string;
  /** Bounds for type "number". Mirror whatever the DTO enforces, so the form
   *  refuses a value the API would reject rather than round-tripping a 400. */
  min?: number;
  max?: number;
  /** Maximum length for text inputs */
  maxLength?: number;
  /**
   * Character-format whitelist for text inputs, as a regex source tested
   * against the whole value (e.g. "[A-Za-z ]*" letters and spaces). Enforced
   * at save with a clear error, and passed to the input as its HTML pattern —
   * mirror whatever the DTO's @Matches enforces, so the form refuses what the
   * API would reject rather than round-tripping a 400.
   */
  pattern?: string;
  /**
   * Renders type "number" as a native <input type="number"> (spinner, browser
   * numeric validation) instead of the text-input-with-digit-filtering every
   * other number field uses. The text-input form exists to dodge two native
   * quirks — scientific notation on a very small/large value, and Chrome
   * silently discarding a keystroke that would exceed `max` mid-edit — which
   * only bite fields with a wide range or fractional step. A small bounded
   * integer like sequence digits never triggers either, so it can have the
   * native spinner back where that's what's wanted.
   */
  nativeNumber?: boolean;
  /**
   * Keys this switch clears when it is turned off, and the value to clear them
   * to. A form-only Yes/No that gates real columns: "Use a prefix" off must
   * actually blank the prefix, not merely hide it, or the code keeps carrying a
   * prefix nobody can see.
   */
  clearsWhenOff?: Record<string, string | number>;
  /** Seeds a form-only switch from a stored value: on when the value is truthy and not 0. */
  seedFromValueOf?: string;
  /**
   * For "field-list" and for a "select" over another master's fields: the key of
   * the sibling field naming that master (e.g. "series_code" on Number Series,
   * holding ITEM / BREED / LOCATION). The options are that master's own fields,
   * so the picker changes with the master rather than listing a fixed set.
   */
  fieldsOf?: string;
  /**
   * Render a `select` as a segmented group — every option's label visible at
   * once — rather than a dropdown. For a two-way choice the person filling the
   * form has to weigh (Lot vs Serial), a closed dropdown hides half the
   * question, and a plain on/off switch is worse still: "off" cannot say what
   * it means.
   */
  control?: "segmented" | "checkbox" | "toggle";
  /**
   * Value this control starts on once it appears. A segmented choice between
   * two options has no meaningful empty state — "neither" is what the switch
   * above it already says — so it opens on one rather than on nothing.
   */
  defaultValue?: string;
  /**
   * Label that follows another field's value: Tracking No. Series reads "Lot
   * No. Series" or "Serial No. Series" depending on what the item is tracked
   * by, because the series it points at is one or the other, never both. Falls
   * back to `label` when the named field holds a value with no entry here.
   */
  labelWhen?: { key: string; labels: Record<string, string> };
  /**
   * Drop from this field's options any value already chosen in the listed
   * sibling fields. Primary and Secondary UOM must not be the same unit — a
   * conversion factor between a unit and itself says nothing.
   *
   * Compared against `entityValueKey`, which is what the form actually stores
   * (UOM stores `uom_code`, most other pickers store the row's UUID), never
   * against the label, which joins code and name for display only.
   */
  excludeValuesOf?: string[];
  /**
   * A form-only control standing in for a set of boolean columns: the chosen
   * option's column is written `true` and every other one `false`. Set
   * `filterOnly` alongside it — the field's own key is not a column.
   *
   * TDD row 11 asks for one three-way choice (LOT, SERIAL, or neither) while
   * the table carries `is_lot_tracked` and `is_serial_tracked` as independent
   * flags that can both be ticked at once. This reconciles the two without a
   * migration: the form can only express the states the requirement allows,
   * and what gets written is the pair of columns the API already validates.
   *
   * While the control is hidden — its `visibleWhen` gate off — every column is
   * written `false`. Turning tracking off has to clear both flags, not leave
   * the last choice standing in the database.
   */
  booleanColumns?: Record<string, string>;
  /**
   * Seed a form-only boolean when editing: on when any of the listed columns on
   * the record is true. The "is this tracked at all?" gate has no column of its
   * own — it is precisely whether either tracking flag is set — so without this
   * an already-tracked item would open with the gate off and its own tracking
   * fields hidden.
   */
  seedFromAnyTrue?: string[];
  /**
   * For type "json" holding an array of objects: when the API's read shape has
   * more keys than its write shape accepts (e.g. a joined display field), list
   * the keys to keep when pre-filling the edit form so the round-tripped JSON
   * doesn't get rejected by a strict (forbidNonWhitelisted) update DTO.
   */
  jsonListKeys?: string[];
  /** Custom endpoint for uploading image/file. Defaults to `${config.apiBase}/upload-image` with fallback to `/item/upload-image`. */
  uploadEndpoint?: string;
  /** Only sent on create — omit from the edit form/payload (e.g. the API's update endpoint doesn't accept this field). */
  createOnly?: boolean;
  /**
   * Editable until the record has issued its first number, then read-only. For a
   * number series: its master, prefix, length and step become part of the codes
   * already handed out, so changing them afterwards would make new codes
   * disagree with the old ones. The API refuses the change too.
   */
  lockWhenIssued?: boolean;
  /**
   * On a select-entity field: when the user picks an option, copy values from that option's
   * row into other fields of the form. `rowKeys` are tried in order and the first non-empty
   * one wins. An animal's Sire fills Sire Serial No. from the sire's RFID tag this way.
   */
  fills?: Array<{ key: string; rowKeys: string[] }>;
  /** searchable select-entity: the row key the closed box shows once picked (Source GRN shows its GRN No.). */
  selectedLabelKey?: string;
  /** searchable select-entity: the open list's column headings, instead of Code / Name. */
  entityColumnHeaders?: string[];
  /** Read-only while the named field holds a value: the value is supplied by that field's `fills`. */
  readOnlyWhenSet?: string;
  /**
   * Read-only while editing a row whose `<this key>` flag is true. An item's
   * Valuation Method and Tracking use `has_inventory`: once stock exists they
   * decide how its layers were costed, so they can no longer change.
   */
  lockWhenRowFlag?: string;
  /** Says why the field is locked, shown under it while `lockWhenRowFlag` holds. */
  lockReason?: (row: Record<string, unknown>) => string | undefined;
  /**
   * Only shown once editing — omit from the create form/payload (e.g. a value the service
   * computes on create, such as an animal's opening bio-asset value, that the API's create
   * endpoint doesn't accept but its update endpoint does).
   */
  editOnly?: boolean;
  /**
   * Key(s) of other field(s) in this form that must be left empty when this one is set (e.g.
   * a location's farm_id/shed_id/warehouse_id, where exactly one may be chosen) — setting this
   * field to a non-empty value clears each listed field, so the mutual-exclusivity the backend
   * enforces can't be violated from the form itself.
   */
  exclusiveWith?: string[];
  /** Card this field belongs to. Fields with no section land in the first card. */
  section?: string;
  /** Show this optional field in the compact inline lookup creator. */
  showInLookup?: boolean;
  /** A lot label template (Breeding Line Setup): built with ready formats and part buttons, checked and previewed as typed. */
  labelTemplate?: boolean;
  /**
   * Renders a single (non-multiple) select-entity field as a searchable combobox — a text
   * filter over the option list — instead of a plain `<select>`. Set on fields whose catalog
   * realistically grows long enough that scrolling a native dropdown stops being usable (Item,
   * GL Account, Location, Animal, Batch, Breed, Goods Receipt); left off catalogs that stay
   * short by nature (NOB/LOB, UOM, Item Type, Costing Method, ...).
   */
  searchable?: boolean;
}

/**
 * A list column. `decimals`/`decimalsFromKey` trim a stored-precision number
 * (display only). Plan S: `format: "date"` shows a day as DD/MM/YY (review
 * A9), `labels` maps a stored code to its words and `format: "codes"`
 * humanizes codes it has no label for (review A8) — both handle a list value.
 */
export type MasterDataColumn = {
  key: string;
  label: string;
  decimals?: number;
  decimalsFromKey?: string;
  format?: "date" | "codes";
  labels?: Record<string, string>;
  /**
   * Column stays in the list table but is offered as no list filter — e.g. a
   * resource's Next Maintenance Date and Cost Rate, system-tracked figures
   * nobody narrows a resource list by.
   */
  noFilter?: boolean;
};

export interface MasterDataConfig {
  key: string;
  /** Plural — the list heading and sidebar entry, e.g. "Item Categories". */
  label: string;
  /**
   * Singular form for "Add X" / "Edit X", when `label` is not simply the
   * singular plus an `s` (or `y` → `ies`). English plurals that are their own
   * singular ("Number Series", "Species") and heads that are not the last word
   * ("Units of Measure") must declare it — otherwise `singularLabel()` guesses,
   * and guessing produced "Add Number Serie".
   */
  singular?: string;
  description?: string;
  apiBase: string;
  idKey: string;
  /** The field key holding this master's own primary identity code (e.g. "location_code",
   * "lifecycle_code") — drives the generic import preview's Code column and duplicate checks.
   * Not inferred from field order or naming; every master that wants these must set it. */
  codeField?: string;
  /** Whether leaving codeField blank on create causes the backend to auto-generate it via a
   * configured Number Series (vs. simply staying unset). Only meaningful with codeField set. */
  codeFieldGenerated?: boolean;
  /** codeField names the field for the generic preview resolver, but this master's import shape
   * doesn't support the usual "one code = one row" assumption the duplicate/existing-record checks
   * are built on (e.g. several CSV rows legitimately share one code before merging into one record,
   * or re-uploading an existing code is a deliberate upsert, not an error). Set true to keep codeField
   * driving the preview display while skipping both blocking checks entirely. */
  codeFieldSkipDuplicateChecks?: boolean;
  fields: MasterDataField[];
  /** Frontend-only BC references. Never part of creation/edit payloads. */
  bcFields?: { key: string; label: string }[];
  /** BC owns this catalog; local users may browse but cannot mutate it. */
  owner?: "BC";
  /**
   * What the blueprint says about this catalog's source, quoted. Rendered by
   * BcOwnershipNotice so each master cites its own section rather than one
   * hardcoded sentence about Items and the COA.
   */
  bcNote?: string;
  /** BBP business administrator mapped to Tenant/Company Admin by the user. */
  businessAdminOnly?: boolean;
  /**
   * Table columns; defaults to all non-hidden fields plus status if omitted.
   * `decimals`/`decimalsFromKey` are for a stored-precision numeric column
   * (e.g. `decimal(18,8)`) whose raw value is more precision than a list
   * should show. `decimals` is the fallback shown count; `decimalsFromKey`
   * names a sibling field on the same row (typically joined in by the
   * service, e.g. a linked UOM's own `decimal_places`) that overrides it when
   * present and greater than 0. Neither affects the form or the API payload —
   * display only.
   */
  columns?: MasterDataColumn[];
  group: string;
  /**
   * Hides the group badge chip next to the page title. The chip names the
   * workbook section a master belongs to; Freebuff task-3 item 7 asked for it
   * gone from the UOM page specifically, so this is opt-in per config rather
   * than a global removal.
   */
  hideGroupBadge?: boolean;
  /** Show a Nature of Business / Line of Business filter pair in the list toolbar (for entities whose table carries nob_id/lob_id). */
  supportsNobLobFilter?: boolean;
  /**
   * Whether `apiBase` exposes `PATCH /:id/restore` to un-block a soft-deleted row. Defaults to
   * true (the pattern nearly every master-data controller follows) — set false for the handful
   * that don't (e.g. Stage, Number Series, Animal Register, Breed Lifecycle Stages, UOM
   * Conversions), so the table doesn't offer a Restore action that would 404.
   */
  supportsRestore?: boolean;
  /** Opt-in reviewed-draft lifecycle. Draft editing and activation approval remain separate authorities. */
  draftLifecycle?: {
    activatePath: string;
    approvePermission: { moduleCode: string; resource: string };
  };
  /**
   * Extra POST commands in a row's action menu (e.g. Reporting Period Close / Reopen).
   * `reasonPrompt` asks for a reason and sends it as `{ reason }`; the API enforces the rules.
   */
  rowCommands?: Array<{
    key: string;
    label: string;
    path: string;
    visibleWhen?: (row: Record<string, any>) => boolean;
    reasonPrompt?: string;
    successMessage: string;
  }>;
  /**
   * Extra row actions that POST to a path the row decides (e.g. Freight Rate Submit for approval), then
   * reload the list. Shown when `visible(row)`; the API enforces the rules and its refusal is shown as is.
   */
  rowActions?: Array<{
    key: string;
    labelKey: TranslationKeys;
    visible: (row: Record<string, any>) => boolean;
    path: (row: Record<string, any>) => string;
  }>;
  /** Whether the table row actions render a delete / deactivate trash button. Defaults to true. */
  supportsDelete?: boolean;
  /**
   * Opens a detail panel beside the list when a row is clicked, narrowing the
   * table to make room. Named rather than boolean because the panel's content
   * is master-specific — there is no generic "show everything" panel worth
   * having.
   */
  detailPanel?: "animal";
  /**
   * Which values of this master's own `status` column mean the record is still
   * in play. Used to colour the status chip: in-play reads as live, anything
   * else reads as spent.
   *
   * Animal Register's live values are the in-herd ones; CULLED / DEAD / SOLD /
   * SLAUGHTERED mean the animal has left, and are set only by Dispose.
   */
  statusActiveValues?: string[];
  /**
   * Shown in the master-data sub-sidebar. A master that is only a lookup for
   * another master (item category, UOM) is not primary — it is reached
   * through the card in its parent's dialog, not through its own nav entry.
   */
  isPrimary?: boolean;
  /** Primary master whose workbook contains this independently editable sheet. */
  tabOf?: string;
  /** Short label for this sheet in its master's tab bar. */
  tabLabel?: string;
  /**
   * Keys of the primary masters whose dialog renders this master as an
   * inline card. Order here is the order the cards appear.
   */
  lookupFor?: string[];
  /** Sub-tabs that filter rows by a field value (e.g. resource_type: MANPOWER vs EQUIPMENT). */
  filterTabs?: MasterDataFilterTabs;
  /**
   * A view of a shared table fixed to one value of a column: the list is
   * requested with `queryParam=value` and every saved row carries
   * `payloadKey=value`, without the column appearing in the form. Departments
   * are the Cost Centre table fixed to type DEPARTMENT.
   */
  fixedFilter?: { queryParam: string; payloadKey: string; value: string };
  /** Extra query parameters on every list request (e.g. the Animal Register asking for animals that left the herd). */
  listParams?: Record<string, string>;
}

export interface MasterDataFilterTabOption {
  value: string;
  label: string;
  filterValues?: string[];
  defaultFormValues?: Record<string, any>;
  columns?: MasterDataColumn[];
}

export interface MasterDataFilterTabs {
  key: string;
  queryParam?: string;
  options: MasterDataFilterTabOption[];
  defaultTab?: string;
}
