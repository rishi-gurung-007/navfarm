import type { TranslationKeys } from '@/utils/translations';
import {
  changeTone,
  FARROWING_COLUMNS,
  type FarrowingMetrics,
  type FarrowingReportRow,
  type ReportColumn,
} from './farrowing-report-columns';

/** The Farrowing Report batch dialog's figures (29 Nov): one clicked row, read through the table's own columns. */

type T = (key: TranslationKeys) => string;

export interface FigureCell {
  text: string;
  tone: 'good' | 'bad' | null;
}

export interface FigureLine {
  group: TranslationKeys;
  cells: Partial<Record<ReportColumn['sub'], FigureCell>>;
}

/** One line per report group; the table's separate Prior Year Sows column is the Prior YR of Sows Served. */
export function figureLines(row: FarrowingReportRow, t: T): FigureLine[] {
  const lines: FigureLine[] = [];
  for (const column of FARROWING_COLUMNS) {
    const group =
      column.group === 'rptPriorYearSows' ? 'rptSowsServed' : column.group;
    let line = lines.find((l) => l.group === group);
    if (!line) {
      line = { group, cells: {} };
      lines.push(line);
    }
    const text = column.cell(row, t);
    line.cells[column.sub] = { text, tone: changeTone(column, text) };
  }
  return lines;
}

/** The measures with their own Actual · Target · Prior YR chart: their units differ, so each has its own axis. */
export const RATE_CHARTS: Array<{
  group: TranslationKeys;
  metric: keyof FarrowingMetrics;
  target: string;
}> = [
  {
    group: 'rptFarrowingRate',
    metric: 'farrowing_rate_pct',
    target: 'farrowing_rate',
  },
  {
    group: 'rptTotalBornPerSow',
    metric: 'total_born_per_sow',
    target: 'total_born',
  },
  { group: 'rptBaPerSow', metric: 'born_alive_per_sow', target: 'born_alive' },
  {
    group: 'rptPreWeanMortality',
    metric: 'pre_wean_mortality_pct',
    target: 'pre_wean_mortality',
  },
  {
    group: 'rptAvgWeaningWeight',
    metric: 'avg_weaning_weight_kg',
    target: 'weaning_weight',
  },
  { group: 'rptWeanPerSow', metric: 'wean_per_sow', target: 'wean_per_sow' },
];

/** A target is drawn at its average, or at its single limit when it has no average. */
export function ratePoints(
  row: FarrowingReportRow,
  metric: keyof FarrowingMetrics,
  targetKey: string,
): Array<{
  key: 'rptActual' | 'rptTarget' | 'rptPriorYear';
  value: number | null;
}> {
  const target = row.targets[targetKey];
  return [
    { key: 'rptActual', value: row.metrics[metric] },
    {
      key: 'rptTarget',
      value: target?.average ?? target?.upper ?? target?.lower ?? null,
    },
    { key: 'rptPriorYear', value: row.prior_year?.[metric] ?? null },
  ];
}

export interface SowRecord {
  sow_animal_id: string;
  sow_code: string;
  parity: number | null;
  served: string[];
  farrowed: string | null;
  born_total: number | null;
  born_live: number | null;
  born_dead: number | null;
  mummified: number | null;
  weaned: string | null;
  weaned_outside_dates: boolean;
  piglets_weaned: number | null;
  avg_weaning_weight_kg: number | null;
}

export interface BatchDetail {
  batch_id: string;
  sows: SowRecord[];
  weekly_deaths: Array<{ week_start: string; deaths: number; total: number }>;
}
