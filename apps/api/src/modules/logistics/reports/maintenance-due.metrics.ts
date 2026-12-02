import { daysBetween } from '../logistics-alert.rules';
import type { ServiceState } from '../maintenance.rules';

/** One service plan of a truck as Phase 5's `statusOfVehicles` returns it (only the fields this report reads). */
export type PlanStatus = {
  plan_id: string;
  plan_name: string;
  state: ServiceState;
  dueKm: number | null;
  dueDate: string | null;
};

export type MaintenanceDueFact = {
  vehicle_id: string;
  registration_no: string;
  ownership: string;
  odometer_km: number | null;
};

export type MaintenanceDueRow = {
  vehicle_id: string;
  registration_no: string;
  plan_id: string;
  plan_name: string;
  state: ServiceState;
  due_km: number | null;
  km_left: number | null;
  due_date: string | null;
  days_left: number | null;
};

const ORDER: Record<ServiceState, number> = {
  OVERDUE: 0,
  DUE_SOON: 1,
  OK: 2,
  NOT_RECORDED: 3,
};
const finite = (x: unknown): number | null =>
  typeof x === 'number' && Number.isFinite(x) ? x : null;
const oneDecimal = (x: number) => Math.round(x * 10) / 10;

/**
 * Service plans to look at today, one row per truck and plan. The state is Phase 5's and is never changed here: a plan
 * is listed when it is Overdue or Due soon (by days or km, whichever Phase 5 says), has nothing recorded yet, or is OK
 * with its due date within `withinDays` (so a wide window can list an OK plan, its state column still says OK).
 * A truck with no plan has no row. Figures that cannot be worked out are null, never NaN.
 */
export function maintenanceDueRows(
  vehicles: MaintenanceDueFact[],
  status: Map<string, PlanStatus[]>,
  today: string,
  withinDays: number,
  filter: { truckId?: string; ownership?: string; state?: string },
): MaintenanceDueRow[] {
  const rows: MaintenanceDueRow[] = [];
  for (const v of vehicles) {
    if (filter.truckId && v.vehicle_id !== filter.truckId) continue;
    if (filter.ownership && v.ownership !== filter.ownership) continue;
    for (const p of status.get(v.vehicle_id) ?? []) {
      if (filter.state && p.state !== filter.state) continue;
      // Nothing recorded: no due figures, whatever the status carries.
      const recorded = p.state !== 'NOT_RECORDED';
      const dueDate =
        recorded && p.dueDate ? String(p.dueDate).slice(0, 10) : null;
      const daysLeft = daysBetween(today, dueDate);
      const listed =
        p.state === 'OVERDUE' ||
        p.state === 'DUE_SOON' ||
        p.state === 'NOT_RECORDED' ||
        (daysLeft !== null && daysLeft <= withinDays);
      if (!listed) continue;
      const dueKm = recorded ? finite(p.dueKm) : null;
      const odometer = finite(v.odometer_km);
      rows.push({
        vehicle_id: v.vehicle_id,
        registration_no: v.registration_no,
        plan_id: p.plan_id,
        plan_name: p.plan_name,
        state: p.state,
        due_km: dueKm,
        km_left:
          dueKm !== null && odometer !== null
            ? oneDecimal(dueKm - odometer)
            : null,
        due_date: daysLeft === null ? null : dueDate,
        days_left: daysLeft,
      });
    }
  }
  return rows.sort(
    (a, b) =>
      ORDER[a.state] - ORDER[b.state] ||
      (a.days_left ?? Infinity) - (b.days_left ?? Infinity) ||
      a.registration_no.localeCompare(b.registration_no) ||
      a.plan_name.localeCompare(b.plan_name),
  );
}
