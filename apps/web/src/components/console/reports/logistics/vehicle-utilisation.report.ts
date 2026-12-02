import { NA } from '@/utils/na';
import { trucks } from './document-expiry.report';
import { words, type ReportDef } from './report-types';

/** One truck as GET /reports/logistics/vehicle-utilisation returns it (vehicle-utilisation.metrics.ts). */
export type VehicleUtilisationRow = {
  vehicle_id: string;
  registration_no: string;
  trips: number;
  /** Null when a counted trip has no route distance. */
  km: number | null;
  days_on_road: number;
  days_in_maintenance: number;
  utilisation_pct: number | null;
};

const VEHICLE_TYPES = ['LIVESTOCK', 'BULK_FEED', 'BAGGED_FEED'];
const OWNERSHIPS = ['OWN', 'HIRED', 'COLCOM_POOL'];
const options = (codes: string[]) => () =>
  codes.map((c) => ({ value: c, label: words(c) }));

const km = (n: number | null) =>
  n === null ? NA : n.toLocaleString('en-US', { maximumFractionDigits: 1 });
const pct = (n: number | null) =>
  n === null
    ? NA
    : `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
const count = (n: number) => n.toLocaleString('en-US');

/**
 * Logistics report 2 (spec): per truck, the trips that departed, the km, the days on the road and in the workshop, and
 * the share of the range's days on the road. Days are counted once, clipped to the dates chosen.
 */
export const VEHICLE_UTILISATION_REPORT: ReportDef<VehicleUtilisationRow> = {
  reportKey: 'LOGISTICS_VEHICLE_UTILISATION',
  endpoint: '/reports/logistics/vehicle-utilisation',
  titleKey: 'lgrVehicleUtilisation',
  fileName: 'vehicle-utilisation',
  filters: [
    { name: 'from', labelKey: 'rptDateFrom', kind: 'date', required: true },
    { name: 'to', labelKey: 'rptDateTo', kind: 'date', required: true },
    { name: 'truckId', labelKey: 'lgrTruck', kind: 'select', options: trucks },
    {
      name: 'vehicleType',
      labelKey: 'lgrVehicleType',
      kind: 'select',
      options: options(VEHICLE_TYPES),
    },
    {
      name: 'ownership',
      labelKey: 'lgrOwnership',
      kind: 'select',
      options: options(OWNERSHIPS),
    },
  ],
  totals: [
    { key: 'trips', labelKey: 'lgrTotalTrips' },
    { key: 'km', labelKey: 'lgrKm' },
    { key: 'days_on_road', labelKey: 'lgrDaysOnRoad' },
    { key: 'days_in_maintenance', labelKey: 'lgrDaysInMaintenance' },
  ],
  totalsNoteKey: 'lgrVuTotalsNote',
  leftOutNoteKey: 'lgrVuLeftOutNote',
  columns: [
    {
      key: 'registration_no',
      labelKey: 'lgrTruck',
      cell: (r) => r.registration_no || NA,
      excel: (r) => r.registration_no,
    },
    {
      key: 'trips',
      labelKey: 'lgrTotalTrips',
      num: true,
      cell: (r) => count(r.trips),
      excel: (r) => r.trips,
    },
    {
      key: 'km',
      labelKey: 'lgrKm',
      num: true,
      cell: (r) => km(r.km),
      excel: (r) => r.km,
    },
    {
      key: 'days_on_road',
      labelKey: 'lgrDaysOnRoad',
      num: true,
      cell: (r) => count(r.days_on_road),
      excel: (r) => r.days_on_road,
    },
    {
      key: 'days_in_maintenance',
      labelKey: 'lgrDaysInMaintenance',
      num: true,
      cell: (r) => count(r.days_in_maintenance),
      excel: (r) => r.days_in_maintenance,
    },
    {
      key: 'utilisation_pct',
      labelKey: 'lgrUtilisationPct',
      num: true,
      cell: (r) => pct(r.utilisation_pct),
      excel: (r) => r.utilisation_pct,
    },
  ],
  charts: [
    {
      key: 'km',
      titleKey: 'lgrChartKmPerTruck',
      kind: 'bar',
      series: (rows) =>
        rows.map((r) => ({ label: r.registration_no, value: r.km })),
    },
    {
      key: 'utilisation',
      titleKey: 'lgrChartUtilisationPerTruck',
      kind: 'bar',
      unit: '%',
      series: (rows) =>
        rows.map((r) => ({
          label: r.registration_no,
          value: r.utilisation_pct,
        })),
    },
    {
      key: 'days',
      titleKey: 'lgrChartRoadVsShop',
      kind: 'bar',
      labelKey: 'lgrDaysOnRoad',
      series: (rows) =>
        rows.map((r) => ({
          label: r.registration_no,
          value: r.days_on_road,
        })),
      second: {
        labelKey: 'lgrDaysInMaintenance',
        series: (rows) =>
          rows.map((r) => ({
            label: r.registration_no,
            value: r.days_in_maintenance,
          })),
      },
    },
  ],
};
