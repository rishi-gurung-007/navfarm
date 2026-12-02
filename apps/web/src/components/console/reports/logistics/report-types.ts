import { translations, type TranslationKeys } from '@/utils/translations';

/**
 * A logistics report as data (Phase 7, approach A): the one panel (logistics-report-panel.tsx) draws the filter card,
 * the Generate / Generated / Regenerate rule, the Table | Charts tabs and the Excel export from it, so the six reports
 * cannot drift apart. Each report is a small `*.report.ts` file.
 */

export type FilterOption = { value: string; label: string };

export type FilterDef = {
  /** The query parameter the API reads. */
  name: string;
  labelKey: TranslationKeys;
  kind: 'date' | 'select' | 'number';
  required?: boolean;
  /** A select's choices; may be fetched for the active company. */
  options?: (ctx: {
    company: string;
  }) => Promise<FilterOption[]> | FilterOption[];
  /** Used when the field is left empty: sent to the API and stated in the Excel sheet. */
  default?: string;
  /** A number filter's largest allowed value (the API's own limit); Generate waits until the value fits. */
  max?: number;
};

export type ColumnDef<Row> = {
  key: string;
  labelKey: TranslationKeys;
  num?: boolean;
  /** An amount in the company's base currency: its header reads `<label> (<CODE>)` once the report knows the code. */
  money?: boolean;
  /** The text on screen; never empty, `NA` for a missing fact. */
  cell: (r: Row) => string;
  /** A muted line under the value, or null for none. */
  hint?: (r: Row) => string | null;
  /** The value in the Excel sheet: a number stays a number so Excel can sum it. */
  excel: (r: Row) => string | number | null;
};

export type ChartDef<Row> = {
  key: string;
  titleKey: TranslationKeys;
  kind: 'bar' | 'line';
  unit?: string;
  /** One point per label; a chart whose values are all null shows "no data". */
  series: (rows: Row[]) => { label: string; value: number | null }[];
  /** The name of the series, shown in a legend when the chart has a `second` one. */
  labelKey?: TranslationKeys;
  /** A bar chart's second series, drawn beside the first over the same labels (estimate beside actual). */
  second?: {
    labelKey: TranslationKeys;
    series: (rows: Row[]) => { label: string; value: number | null }[];
  };
  /** Horizontal reference lines at these values (a limit); none for an empty list. Gets the report's `totals`. */
  lines?: (rows: Row[], totals: Record<string, number | null>) => number[];
};

/** A figure of `data.totals`, shown in the strip above the rows and written to Excel. */
export type TotalDef = {
  /** The key of `data.totals`. */
  key: string;
  labelKey: TranslationKeys;
  /** An amount in the base currency: two decimals and the currency code. */
  money?: boolean;
  unit?: string;
};

export type ReportDef<Row> = {
  /** The REPORTS permission key, e.g. LOGISTICS_DOCUMENT_EXPIRY. */
  reportKey: string;
  endpoint: string;
  titleKey: TranslationKeys;
  filters: FilterDef[];
  columns: ColumnDef<Row>[];
  charts: ChartDef<Row>[];
  /** The Excel file's name, without the extension. */
  fileName: string;
  /** The note under the table when rows were left out; `lgrLeftOutNote` otherwise. */
  leftOutNoteKey?: TranslationKeys;
  /** The report's totals, shown above the rows when set. */
  totals?: TotalDef[];
  /** A line shown with the totals (what they leave out). */
  totalsNoteKey?: TranslationKeys;
  /** A row drawn in bold, e.g. a subtotal among its detail rows. */
  strongRow?: (r: Row) => boolean;
};

/** What every logistics report route returns inside `data`. */
export type ReportData<Row> = {
  generated_at: string;
  rows: Row[];
  totals: Record<string, number | null>;
  left_out: number;
  currency: string | null;
};

/**
 * The English text of a key, for the cells and chart labels a definition builds outside React (UI strings are English
 * only; `t()` falls back to the same dictionary).
 */
export function en(
  key: TranslationKeys,
  vars?: Record<string, string | number>,
): string {
  const template: string = translations.en[key] ?? key;
  return vars
    ? template.replace(/\{\{(\w+)\}\}/g, (m, name) =>
        name in vars ? String(vars[name]) : m,
      )
    : template;
}

/** "BULK_FEED" -> "Bulk Feed". */
export const words = (code: string) =>
  code
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
