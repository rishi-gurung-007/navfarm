/**
 * Vehicle maintenance rules (NAVFarm TDD: Logistics Module): when a service is due or overdue, and why maintenance
 * keeps a truck off a trip. Pure: no database, no clock. Dates are `YYYY-MM-DD` strings and compare as strings.
 * Due and overdue are worked out here each time, never stored.
 */

export const WORK_ORDER_STATUSES = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;
export const DUE_SOON_KM = 500;
export const DUE_SOON_DAYS = 30;

export type PlanFacts = {
  plan_id: string;
  plan_name: string;
  vehicle_id: string | null;
  vehicle_type: string | null;
  interval_km: number | null;
  interval_days: number | null;
  grace_km: number | null;
  grace_days: number | null;
};

export type LastService = { date: string; odometer_km: number | null } | null;

export type ServiceState = 'NOT_RECORDED' | 'OK' | 'DUE_SOON' | 'OVERDUE';

export type WorkOrderFacts = {
  work_order_no: string;
  status: string;
  plan_id: string | null;
  planned_start: string | null;
  planned_end: string | null;
  completion_date: string | null;
  odometer_km: number | null;
};

const DAY_MS = 86_400_000;
const utc = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
const addDays = (date: string, days: number) => new Date(utc(date) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY_MS);
/** Odometer columns carry one decimal; rounding keeps float noise out of limits and messages. */
const oneDecimal = (x: number) => Math.round(x * 10) / 10;
const fmt = (x: number) => x.toLocaleString('en-US');
const ddmmyy = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(2, 4)}`;

/** A plan that names a vehicle is for that vehicle only, whatever type it also carries. */
export function plansFor(vehicle: { vehicle_id: string; vehicle_type: string }, plans: PlanFacts[]): PlanFacts[] {
  return plans.filter((p) =>
    p.vehicle_id ? p.vehicle_id === vehicle.vehicle_id : p.vehicle_type === vehicle.vehicle_type,
  );
}

/**
 * `orders` are one truck's. Of two completed the same day, the one with an odometer reading counts, then the later
 * work order number, so the answer does not depend on the order the rows arrive in.
 */
export function lastServiceOf(planId: string, orders: WorkOrderFacts[]): LastService {
  const rank = (o: WorkOrderFacts) => `${o.completion_date} ${o.odometer_km === null ? 0 : 1} ${o.work_order_no}`;
  let best: WorkOrderFacts | null = null;
  for (const o of orders) {
    if (o.plan_id !== planId || o.status !== 'COMPLETED' || !o.completion_date) continue;
    if (!best || rank(o) > rank(best)) best = o;
  }
  return best?.completion_date ? { date: best.completion_date, odometer_km: best.odometer_km } : null;
}

/** Each side of a plan on its own: how far past due, and whether that is past the grace too. */
function sides(
  plan: PlanFacts,
  last: LastService,
  opts: { odometerKm: number | null; on: string; defaultGraceDays: number },
) {
  const dueKm =
    last && last.odometer_km !== null && plan.interval_km ? oneDecimal(last.odometer_km + plan.interval_km) : null;
  const dueDate = last && plan.interval_days ? addDays(last.date, plan.interval_days) : null;

  const kmPast = dueKm !== null && opts.odometerKm !== null ? oneDecimal(opts.odometerKm - dueKm) : null;
  const daysPast = dueDate !== null ? daysBetween(dueDate, opts.on) : null;

  return {
    dueKm,
    dueDate,
    kmPast,
    daysPast,
    kmBeyond: kmPast !== null && kmPast > (plan.grace_km ?? 0),
    daysBeyond: daysPast !== null && daysPast > (plan.grace_days ?? opts.defaultGraceDays),
  };
}

/**
 * `on` is the date the plan is judged at. OVERDUE means past due, within grace or not; `beyondGrace` says whether it
 * excludes the truck. A side that cannot be judged (no starting point, no reading) is left out; with neither side the
 * plan is NOT_RECORDED.
 */
export function serviceStatus(
  plan: PlanFacts,
  last: LastService,
  opts: { odometerKm: number | null; on: string; defaultGraceDays: number },
): {
  state: ServiceState;
  dueKm: number | null;
  dueDate: string | null;
  overKm: number | null;
  overDays: number | null;
  beyondGrace: boolean;
} {
  const { dueKm, dueDate, kmPast, daysPast, kmBeyond, daysBeyond } = sides(plan, last, opts);
  const overKm = kmPast !== null && kmPast > 0 ? kmPast : null;
  const overDays = daysPast !== null && daysPast > 0 ? daysPast : null;

  let state: ServiceState = 'OK';
  if (kmPast === null && daysPast === null) state = 'NOT_RECORDED';
  else if (overKm !== null || overDays !== null) state = 'OVERDUE';
  else if ((kmPast !== null && -kmPast <= DUE_SOON_KM) || (daysPast !== null && -daysPast <= DUE_SOON_DAYS))
    state = 'DUE_SOON';

  return { state, dueKm, dueDate, overKm, overDays, beyondGrace: kmBeyond || daysBeyond };
}

/**
 * Why booked or running maintenance keeps a truck off a trip. `orders` are one truck's. A work order still open after
 * its planned end excludes every trip until it is completed, cancelled or rescheduled.
 */
export function workOrderReasons(
  orders: WorkOrderFacts[],
  trip: { departureDate: string; returnDate: string; today: string },
): string[] {
  const out: string[] = [];
  for (const o of orders) {
    if (o.status === 'IN_PROGRESS') {
      out.push(`In maintenance (${o.work_order_no}).`);
      continue;
    }
    if (o.status !== 'SCHEDULED') continue;
    // One planned date alone is a one-day booking.
    const start = o.planned_start ?? o.planned_end;
    const end = o.planned_end ?? o.planned_start;
    if (!start || !end) continue;
    if (end < trip.today) out.push(`Maintenance ${o.work_order_no} was due to end ${ddmmyy(end)} and is still open.`);
    else if (start <= trip.returnDate.slice(0, 10) && end >= trip.departureDate.slice(0, 10))
      out.push(`Maintenance ${o.work_order_no} booked ${ddmmyy(start)} - ${ddmmyy(end)}.`);
  }
  return out;
}

/**
 * One reason for each plan overdue beyond its grace by the trip's return. `orders` are this truck's. The reason names
 * the side that is beyond grace, km first when both are. Km uses the odometer as it is now.
 */
export function serviceReasons(
  vehicle: { vehicle_id: string; vehicle_type: string; odometer_km: number | null },
  plans: PlanFacts[],
  orders: WorkOrderFacts[],
  opts: { returnDate: string; defaultGraceDays: number },
): string[] {
  const out: string[] = [];
  for (const plan of plansFor(vehicle, plans)) {
    const s = sides(plan, lastServiceOf(plan.plan_id, orders), {
      odometerKm: vehicle.odometer_km,
      on: opts.returnDate,
      defaultGraceDays: opts.defaultGraceDays,
    });
    if (s.kmBeyond && s.kmPast !== null) out.push(`${plan.plan_name} overdue by ${fmt(s.kmPast)} km.`);
    else if (s.daysBeyond && s.daysPast !== null)
      out.push(`${plan.plan_name} overdue by ${fmt(s.daysPast)} ${s.daysPast === 1 ? 'day' : 'days'}.`);
  }
  return out;
}
