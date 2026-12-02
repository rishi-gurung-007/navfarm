import { NA } from '@/utils/na';
import { trucks } from './document-expiry.report';
import { type ReportDef, words } from './report-types';
import { money, routes } from './trip-register.report';

/** One trip as GET /reports/logistics/estimate-vs-actual returns it (estimate-vs-actual.metrics.ts). */
export type EstimateVsActualRow = {
  trip_id: string;
  trip_no: string;
  status: string;
  registration_no: string | null;
  route_code: string | null;
  estimated_cost: number | null;
  /** Null until a non-estimate cost line exists. */
  actual_cost: number | null;
  variance: number | null;
  variance_pct: number | null;
  over_threshold: boolean;
  /** The trip's costs are not submitted yet. */
  draft: boolean;
};

const text = (v: string | null) => v || NA;
const signed = (n: number) =>
  `${n > 0 ? '+' : ''}${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
const TOP = 15;

/**
 * Logistics report 3 (spec): estimated against actual cost per trip, the variance and whether it passes the company's
 * limit. The cost lines are counted as they stand; a trip is "draft" until its costs are submitted.
 */
export const ESTIMATE_VS_ACTUAL_REPORT: ReportDef<EstimateVsActualRow> = {
  reportKey: 'LOGISTICS_ESTIMATE_VS_ACTUAL',
  endpoint: '/reports/logistics/estimate-vs-actual',
  titleKey: 'lgrEstimateVsActual',
  fileName: 'estimate-vs-actual',
  filters: [
    { name: 'from', labelKey: 'rptDateFrom', kind: 'date', required: true },
    { name: 'to', labelKey: 'rptDateTo', kind: 'date', required: true },
    { name: 'truckId', labelKey: 'lgrTruck', kind: 'select', options: trucks },
    { name: 'routeId', labelKey: 'lgrRoute', kind: 'select', options: routes },
  ],
  totals: [
    { key: 'estimated', labelKey: 'lgrEstimatedCost', money: true },
    { key: 'actual', labelKey: 'lgrActualCost', money: true },
    { key: 'variance', labelKey: 'lgrVariance', money: true },
    { key: 'variance_pct', labelKey: 'lgrVariancePct', unit: '%' },
    { key: 'threshold_pct', labelKey: 'lgrVarianceLimit', unit: '%' },
  ],
  totalsNoteKey: 'lgrTotalsNeedBoth',
  leftOutNoteKey: 'lgrEvaLeftOutNote',
  columns: [
    {
      key: 'trip_no',
      labelKey: 'lgrTripNo',
      cell: (r) => r.trip_no,
      excel: (r) => r.trip_no,
    },
    {
      key: 'status',
      labelKey: 'lgrStatus',
      cell: (r) => words(r.status),
      excel: (r) => words(r.status),
    },
    {
      key: 'registration_no',
      labelKey: 'lgrTruck',
      cell: (r) => text(r.registration_no),
      excel: (r) => r.registration_no,
    },
    {
      key: 'route_code',
      labelKey: 'lgrRoute',
      cell: (r) => text(r.route_code),
      excel: (r) => r.route_code,
    },
    {
      key: 'estimated_cost',
      labelKey: 'lgrEstimatedCost',
      num: true,
      money: true,
      cell: (r) => money(r.estimated_cost),
      excel: (r) => r.estimated_cost,
    },
    {
      key: 'actual_cost',
      labelKey: 'lgrActualCost',
      num: true,
      money: true,
      cell: (r) => money(r.actual_cost),
      // A figure from costs not yet submitted is marked, so a reader can tell it may still change.
      hint: (r) => (r.draft && r.actual_cost !== null ? 'Draft' : null),
      excel: (r) => r.actual_cost,
    },
    {
      key: 'variance',
      labelKey: 'lgrVariance',
      num: true,
      money: true,
      cell: (r) => money(r.variance),
      excel: (r) => r.variance,
    },
    {
      key: 'variance_pct',
      labelKey: 'lgrVariancePct',
      num: true,
      cell: (r) => (r.variance_pct === null ? NA : signed(r.variance_pct)),
      excel: (r) => r.variance_pct,
    },
    {
      key: 'over_threshold',
      labelKey: 'lgrVarianceFlag',
      // A trip with no variance (no estimate or no actual cost yet) was never compared with the limit.
      cell: (r) =>
        r.variance === null
          ? NA
          : r.over_threshold
            ? 'Over limit'
            : 'Within limit',
      excel: (r) =>
        r.variance === null
          ? null
          : r.over_threshold
            ? 'Over limit'
            : 'Within limit',
    },
    {
      key: 'costs',
      labelKey: 'lgrCosts',
      cell: (r) => (r.draft ? 'Draft' : 'Submitted'),
      excel: (r) => (r.draft ? 'Draft' : 'Submitted'),
    },
  ],
  charts: [
    {
      key: 'estimate_vs_actual',
      titleKey: 'lgrChartEstimateVsActual',
      kind: 'bar',
      labelKey: 'lgrEstimatedCost',
      // Only trips with both figures can be set side by side; the second series reads the same trips.
      series: (rows) =>
        both(rows).map((r) => ({ label: r.trip_no, value: r.estimated_cost })),
      second: {
        labelKey: 'lgrActualCost',
        series: (rows) =>
          both(rows).map((r) => ({ label: r.trip_no, value: r.actual_cost })),
      },
    },
    {
      key: 'variance_pct',
      titleKey: 'lgrChartVariancePct',
      kind: 'bar',
      unit: '%',
      series: (rows) =>
        rows
          .filter(
            (r): r is EstimateVsActualRow & { variance_pct: number } =>
              r.variance_pct !== null,
          )
          .sort(
            (a, b) =>
              Math.abs(b.variance_pct) - Math.abs(a.variance_pct) ||
              a.trip_no.localeCompare(b.trip_no),
          )
          .slice(0, TOP)
          .map((r) => ({ label: r.trip_no, value: r.variance_pct })),
      // The limit applies either way (over or under the estimate); no limit, no line.
      lines: (_rows, totals) => {
        const limit = totals.threshold_pct;
        return typeof limit === 'number' && Number.isFinite(limit)
          ? [limit, -limit]
          : [];
      },
    },
  ],
};

function both(rows: EstimateVsActualRow[]) {
  return rows
    .filter((r) => r.estimated_cost !== null && r.actual_cost !== null)
    .slice(0, TOP);
}
