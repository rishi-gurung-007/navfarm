import { formatDate } from '@/utils/date-short';
import { NA } from '@/utils/na';
import { trucks } from './document-expiry.report';
import { en, words, type ReportDef } from './report-types';

export type MaintenanceState = 'OK' | 'DUE_SOON' | 'OVERDUE' | 'NOT_RECORDED';

/** One service plan of one truck as GET /reports/logistics/maintenance-due returns it (maintenance-due.metrics.ts). */
export type MaintenanceDueRow = {
  vehicle_id: string;
  registration_no: string;
  plan_id: string;
  plan_name: string;
  /** Phase 5's state, never changed by the "due within" window. */
  state: MaintenanceState;
  due_km: number | null;
  /** Due km minus the odometer: negative once past it; null when either is not known. */
  km_left: number | null;
  due_date: string | null;
  /** Negative once past the date. */
  days_left: number | null;
};

const STATES: Array<[MaintenanceState, Parameters<typeof en>[0]]> = [
  ['OVERDUE', 'woState_OVERDUE'],
  ['DUE_SOON', 'woState_DUE_SOON'],
  ['OK', 'woState_OK'],
  ['NOT_RECORDED', 'woState_NOT_RECORDED'],
];

const ownerships = () =>
  ['OWN', 'HIRED', 'COLCOM_POOL'].map((o) => ({ value: o, label: words(o) }));

const km = (n: number | null) => (n === null ? NA : n.toLocaleString('en-US'));

function kmLeft(n: number | null): string {
  if (n === null) return NA;
  return n < 0
    ? en('woOverKm', { km: (-n).toLocaleString('en-US') })
    : n.toLocaleString('en-US');
}

function daysLeft(n: number | null): string {
  if (n === null) return NA;
  if (n === 0) return en('lgrToday');
  if (n < 0) return en('woOverDays', { days: -n });
  if (n === 1) return en('lgrDayLeft');
  return en('lgrDaysLeftN', { n });
}

/** Logistics report 5 (spec): today's picture of every truck's service plans; the state is always Phase 5's. */
export const MAINTENANCE_DUE_REPORT: ReportDef<MaintenanceDueRow> = {
  reportKey: 'LOGISTICS_MAINTENANCE_DUE',
  endpoint: '/reports/logistics/maintenance-due',
  titleKey: 'lgrMaintenanceDue',
  fileName: 'maintenance-due',
  filters: [
    {
      name: 'withinDays',
      labelKey: 'lgrWithinDays',
      kind: 'number',
      default: '30',
      max: 365,
    },
    { name: 'truckId', labelKey: 'lgrTruck', kind: 'select', options: trucks },
    {
      name: 'ownership',
      labelKey: 'lgrOwnership',
      kind: 'select',
      options: ownerships,
    },
    {
      name: 'state',
      labelKey: 'lgrState',
      kind: 'select',
      options: () => STATES.map(([value, key]) => ({ value, label: en(key) })),
    },
  ],
  columns: [
    {
      key: 'registration_no',
      labelKey: 'lgrTruck',
      cell: (r) => r.registration_no,
      excel: (r) => r.registration_no,
    },
    {
      key: 'plan_name',
      labelKey: 'lgrServicePlan',
      cell: (r) => r.plan_name,
      excel: (r) => r.plan_name,
    },
    {
      key: 'state',
      labelKey: 'lgrState',
      cell: (r) => en(`woState_${r.state}`),
      excel: (r) => en(`woState_${r.state}`),
    },
    {
      key: 'due_km',
      labelKey: 'lgrDueKm',
      num: true,
      cell: (r) => km(r.due_km),
      excel: (r) => r.due_km,
    },
    {
      key: 'km_left',
      labelKey: 'lgrKmLeft',
      num: true,
      cell: (r) => kmLeft(r.km_left),
      excel: (r) => r.km_left,
    },
    {
      key: 'due_date',
      labelKey: 'lgrDueDate',
      cell: (r) => (r.due_date ? formatDate(r.due_date) : NA),
      excel: (r) => (r.due_date ? formatDate(r.due_date) : null),
    },
    {
      key: 'days_left',
      labelKey: 'lgrDaysLeft',
      num: true,
      cell: (r) => daysLeft(r.days_left),
      excel: (r) => r.days_left,
    },
  ],
  charts: [
    {
      key: 'by_state',
      titleKey: 'lgrChartPlansByState',
      kind: 'bar',
      series: (rows) =>
        STATES.map(([state, key]) => ({
          label: en(key),
          value: rows.filter((r) => r.state === state).length,
        })),
    },
    {
      key: 'overdue_by_truck',
      titleKey: 'lgrChartOverdueByTruck',
      kind: 'bar',
      series: (rows) => {
        const counts = new Map<string, number>();
        for (const r of rows)
          if (r.state === 'OVERDUE')
            counts.set(
              r.registration_no,
              (counts.get(r.registration_no) ?? 0) + 1,
            );
        return [...counts.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, 10)
          .map(([label, value]) => ({ label, value }));
      },
    },
  ],
};
