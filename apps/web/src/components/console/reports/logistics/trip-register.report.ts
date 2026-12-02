import { api } from '@/services/api-client';
import { formatDateTime } from '@/utils/date-short';
import { NA } from '@/utils/na';
import { trucks } from './document-expiry.report';
import { words, type FilterOption, type ReportDef } from './report-types';

/** One trip as GET /reports/logistics/trip-register returns it (trip-register.metrics.ts). */
export type TripRegisterRow = {
  trip_id: string;
  trip_no: string;
  status: string;
  registration_no: string | null;
  driver_name: string | null;
  route_code: string | null;
  planned_departure: string | null;
  actual_departure: string | null;
  actual_arrival: string | null;
  load_value: number | null;
  load_unit: string | null;
  capacity_pct: number | null;
  estimated_cost: number | null;
  /** Null until a non-estimate cost line exists. */
  actual_cost: number | null;
  in_range_on: string;
};

/** The trip statuses in their order (trip.rules.ts). */
const STATUSES = [
  'DRAFT',
  'PLANNED',
  'CONFIRMED',
  'IN_TRANSIT',
  'ARRIVED',
  'POD_RECEIVED',
  'RETURNED',
  'CLOSED',
  'CANCELLED',
];

export const money = (n: number | null) =>
  n === null
    ? NA
    : n.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
const moment = (v: string | null) => {
  const text = v ? formatDateTime(v) : NA;
  return text === '—' ? NA : text;
};
const text = (v: string | null) => v || NA;

/** A logistics master's active rows as picker options; none when the list cannot be read (as the truck picker). */
async function listOf(
  path: string,
  company: string,
  value: string,
  label: string,
): Promise<FilterOption[]> {
  const qs = new URLSearchParams({ isActive: 'true', limit: '500' });
  if (company) qs.set('companyId', company);
  try {
    const res: any = await api.get(`${path}?${qs.toString()}`);
    const list: any[] = Array.isArray(res) ? res : (res?.data ?? []);
    return list.map((r) => ({
      value: String(r[value]),
      label: String(r[label] ?? ''),
    }));
  } catch {
    return [];
  }
}

export const routes = ({ company }: { company: string }) =>
  listOf('/logistics/route', company, 'route_id', 'route_code');
const drivers = ({ company }: { company: string }) =>
  listOf('/logistics/driver', company, 'driver_id', 'driver_name');

/** Logistics report 1 (spec): the trips of a date range; cancelled trips are listed and left out of the totals. */
export const TRIP_REGISTER_REPORT: ReportDef<TripRegisterRow> = {
  reportKey: 'LOGISTICS_TRIP_REGISTER',
  endpoint: '/reports/logistics/trip-register',
  titleKey: 'lgrTripRegister',
  fileName: 'trip-register',
  filters: [
    { name: 'from', labelKey: 'rptDateFrom', kind: 'date', required: true },
    { name: 'to', labelKey: 'rptDateTo', kind: 'date', required: true },
    { name: 'truckId', labelKey: 'lgrTruck', kind: 'select', options: trucks },
    { name: 'routeId', labelKey: 'lgrRoute', kind: 'select', options: routes },
    {
      name: 'driverId',
      labelKey: 'lgrDriver',
      kind: 'select',
      options: drivers,
    },
    {
      name: 'status',
      labelKey: 'lgrStatus',
      kind: 'select',
      options: () => STATUSES.map((s) => ({ value: s, label: words(s) })),
    },
  ],
  totals: [
    { key: 'trips', labelKey: 'lgrTotalTrips' },
    { key: 'estimated_cost', labelKey: 'lgrEstimatedCost', money: true },
    { key: 'actual_cost', labelKey: 'lgrActualCost', money: true },
  ],
  totalsNoteKey: 'lgrTotalsExcludeCancelled',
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
      key: 'driver_name',
      labelKey: 'lgrDriver',
      cell: (r) => text(r.driver_name),
      excel: (r) => r.driver_name,
    },
    {
      key: 'route_code',
      labelKey: 'lgrRoute',
      cell: (r) => text(r.route_code),
      excel: (r) => r.route_code,
    },
    {
      key: 'planned_departure',
      labelKey: 'lgrPlannedDeparture',
      cell: (r) => moment(r.planned_departure),
      excel: (r) => (r.planned_departure ? moment(r.planned_departure) : null),
    },
    {
      key: 'actual_departure',
      labelKey: 'lgrActualDeparture',
      cell: (r) => moment(r.actual_departure),
      excel: (r) => (r.actual_departure ? moment(r.actual_departure) : null),
    },
    {
      key: 'actual_arrival',
      labelKey: 'lgrActualArrival',
      cell: (r) => moment(r.actual_arrival),
      excel: (r) => (r.actual_arrival ? moment(r.actual_arrival) : null),
    },
    {
      key: 'load',
      labelKey: 'lgrLoad',
      num: true,
      cell: (r) =>
        r.load_value === null
          ? NA
          : `${r.load_value.toLocaleString('en-US')}${r.load_unit ? ` ${words(r.load_unit)}` : ''}`,
      excel: (r) => r.load_value,
    },
    {
      key: 'capacity_pct',
      labelKey: 'lgrCapacityPct',
      num: true,
      cell: (r) => (r.capacity_pct === null ? NA : `${r.capacity_pct}%`),
      excel: (r) => r.capacity_pct,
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
      excel: (r) => r.actual_cost,
    },
  ],
  charts: [
    {
      key: 'by_status',
      titleKey: 'lgrChartTripsByStatus',
      kind: 'bar',
      series: (rows) =>
        STATUSES.map((s) => ({
          label: words(s),
          value: rows.filter((r) => r.status === s).length,
        })).filter((p) => p.value > 0),
    },
    {
      key: 'cost_per_trip',
      titleKey: 'lgrChartCostPerTrip',
      kind: 'bar',
      // A trip with no actual cost yet has nothing to draw (not a zero bar).
      series: (rows) =>
        rows
          .filter(
            (r): r is TripRegisterRow & { actual_cost: number } =>
              r.actual_cost !== null,
          )
          .sort(
            (a, b) =>
              b.actual_cost - a.actual_cost ||
              a.trip_no.localeCompare(b.trip_no),
          )
          .slice(0, 15)
          .map((r) => ({ label: r.trip_no, value: r.actual_cost })),
    },
    {
      key: 'per_truck',
      titleKey: 'lgrChartTripsPerTruck',
      kind: 'bar',
      series: (rows) => {
        const counts = new Map<string, number>();
        for (const r of rows) {
          // Cancelled trips are left out, as in the totals above the table.
          if (r.status === 'CANCELLED') continue;
          const k = r.registration_no ?? NA;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        return [...counts.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([label, value]) => ({ label, value }));
      },
    },
  ],
};
