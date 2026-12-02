/**
 * Logistics Phase 6 alerts: which conditions hold right now, and what to raise or close. Pure: no database, no clock,
 * no Nest. The caller reads the facts, calls `planLogisticsAlerts`, and writes the rows. Dates are `YYYY-MM-DD`
 * strings compared as strings; stamps are naive `YYYY-MM-DD HH:mm:ss` and read as UTC so the server zone cannot shift
 * them.
 */
import { WORK_ORDER_STATUSES } from './maintenance.rules';
import type { TripStatus } from './trip.rules';
import { LOGISTICS_EVENTS } from '../system/alert-rule/alert-rule.rules';

export const LOGISTICS_ALERT_EVENTS = LOGISTICS_EVENTS;
type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];
export type LogisticsAlertEvent = (typeof LOGISTICS_ALERT_EVENTS)[number];

export type LogisticsFacts = {
  today: string;
  now: string;
  podReminderHours: number;
  documents: { document_id: string; vehicle_id: string; registration_no: string; document_type: string; expiry_date: string }[];
  services: {
    vehicle_id: string;
    registration_no: string;
    plan_id: string;
    plan_name: string;
    state: 'NOT_RECORDED' | 'OK' | 'DUE_SOON' | 'OVERDUE';
    dueKm: number | null;
    dueDate: string | null;
  }[];
  workOrders: {
    work_order_id: string;
    work_order_no: string;
    registration_no: string;
    status: WorkOrderStatus;
    planned_end: string | null;
    is_service_record: boolean;
  }[];
  trips: {
    trip_id: string;
    trip_no: string;
    status: TripStatus;
    planned_departure: string | null;
    actual_arrival: string | null;
  }[];
};

export type Condition = {
  subjectType: 'VEHICLE_DOCUMENT' | 'VEHICLE' | 'WORK_ORDER' | 'TRIP';
  subjectId: string;
  suffix: string;
  title: string;
  message: string;
  observedValue: number | null;
};

export type RuleFact = { ruleId: string; event: LogisticsAlertEvent; thresholdValue: number | null };
export type ActiveFact = { alertId: string; ruleId: string; dedupKey: string; subjectId: string };

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** Malformed or missing dates and stamps give null, so a bad row raises nothing instead of printing NaN. */
const DAY = /^\d{4}-\d{2}-\d{2}/;
const STAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/;
const utcDay = (date: unknown): number | null => {
  if (typeof date !== 'string' || !DAY.test(date)) return null;
  const t = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? t : null;
};
const utcStamp = (stamp: unknown): number | null => {
  if (typeof stamp !== 'string' || !STAMP.test(stamp)) return null;
  const t = Date.parse(`${stamp.slice(0, 10)}T${stamp.slice(11, 16)}:${stamp.slice(17, 19) || '00'}Z`);
  return Number.isFinite(t) ? t : null;
};
export const daysBetween = (from: unknown, to: unknown): number | null => {
  const a = utcDay(from);
  const b = utcDay(to);
  return a === null || b === null ? null : Math.round((b - a) / DAY_MS);
};
const hoursBetween = (from: unknown, to: unknown): number | null => {
  const a = utcStamp(from);
  const b = utcStamp(to);
  return a === null || b === null ? null : Math.floor((b - a) / HOUR_MS);
};
const ddmmyy = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(2, 4)}`;
const fmt = (x: number) => x.toLocaleString('en-US');
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** Events that cannot be judged without the rule's number. */
const NEEDS_THRESHOLD: readonly LogisticsAlertEvent[] = ['VEHICLE_DOC_EXPIRY', 'TRIP_NOT_LEFT'];

export function conditionsFor(event: LogisticsAlertEvent, threshold: number | null, facts: LogisticsFacts): Condition[] {
  if (NEEDS_THRESHOLD.includes(event) && (threshold === null || !Number.isFinite(threshold))) return [];
  const out: Condition[] = [];

  if (event === 'VEHICLE_DOC_EXPIRY') {
    for (const d of facts.documents) {
      if (!d.expiry_date) continue;
      const left = daysBetween(facts.today, d.expiry_date);
      if (left === null || left > (threshold as number)) continue;
      const when = ddmmyy(d.expiry_date);
      out.push({
        subjectType: 'VEHICLE_DOCUMENT',
        subjectId: d.document_id,
        suffix: d.document_id,
        title: `${d.registration_no}: ${d.document_type} ${left < 0 ? 'expired' : 'expires'} ${when}`,
        message:
          left < 0
            ? `${d.document_type} of ${d.registration_no} expired on ${when}, ${plural(-left, 'day')} ago.`
            : left === 0
              ? `${d.document_type} of ${d.registration_no} expires today, ${when}.`
              : `${d.document_type} of ${d.registration_no} expires on ${when}, in ${plural(left, 'day')}.`,
        observedValue: left,
      });
    }
  } else if (event === 'SERVICE_DUE_SOON' || event === 'SERVICE_OVERDUE') {
    const wanted = event === 'SERVICE_DUE_SOON' ? 'DUE_SOON' : 'OVERDUE';
    for (const s of facts.services) {
      if (s.state !== wanted) continue;
      const dues: string[] = [];
      if (s.dueKm !== null && Number.isFinite(s.dueKm)) dues.push(`${fmt(s.dueKm)} km`);
      if (s.dueDate) dues.push(ddmmyy(s.dueDate));
      const verb = wanted === 'DUE_SOON' ? 'due soon' : 'overdue';
      out.push({
        subjectType: 'VEHICLE',
        subjectId: s.vehicle_id,
        suffix: `${s.vehicle_id}:${s.plan_id}`,
        title: `${s.registration_no}: ${s.plan_name} ${verb}`,
        message: `${s.plan_name} of ${s.registration_no} is ${verb}${dues.length ? `, due at ${dues.join(' or ')}` : ''}.`,
        observedValue: null,
      });
    }
  } else if (event === 'WORK_ORDER_LATE') {
    for (const w of facts.workOrders) {
      if (w.is_service_record || !w.planned_end) continue;
      if (w.status !== 'SCHEDULED' && w.status !== 'IN_PROGRESS') continue;
      const late = daysBetween(w.planned_end, facts.today);
      if (late === null || late < 1) continue;
      const when = ddmmyy(w.planned_end);
      out.push({
        subjectType: 'WORK_ORDER',
        subjectId: w.work_order_id,
        suffix: w.work_order_id,
        title: `${w.work_order_no}: Work order late since ${when}`,
        message: `Work order ${w.work_order_no} for ${w.registration_no} was planned to end on ${when} and is still ${w.status === 'SCHEDULED' ? 'scheduled' : 'in progress'}, ${plural(late, 'day')} late.`,
        observedValue: late,
      });
    }
  } else if (event === 'POD_OVERDUE') {
    for (const t of facts.trips) {
      if (t.status !== 'ARRIVED' || !t.actual_arrival) continue;
      const hours = hoursBetween(t.actual_arrival, facts.now);
      if (hours === null || !Number.isFinite(facts.podReminderHours) || hours < facts.podReminderHours) continue;
      out.push({
        subjectType: 'TRIP',
        subjectId: t.trip_id,
        suffix: t.trip_id,
        title: `${t.trip_no}: Proof of delivery overdue`,
        message: `Trip ${t.trip_no} arrived on ${ddmmyy(t.actual_arrival)} and no proof of delivery has been recorded after ${plural(hours, 'hour')}.`,
        observedValue: hours,
      });
    }
  } else if (event === 'TRIP_NOT_LEFT') {
    for (const t of facts.trips) {
      if ((t.status !== 'PLANNED' && t.status !== 'CONFIRMED') || !t.planned_departure) continue;
      const hours = hoursBetween(t.planned_departure, facts.now);
      if (hours === null || hours < (threshold as number)) continue;
      out.push({
        subjectType: 'TRIP',
        subjectId: t.trip_id,
        suffix: t.trip_id,
        title: `${t.trip_no}: Not left, planned ${ddmmyy(t.planned_departure)} ${t.planned_departure.slice(11, 16)}`,
        message: `Trip ${t.trip_no} was planned to leave on ${ddmmyy(t.planned_departure)} at ${t.planned_departure.slice(11, 16)} and has not left, ${plural(hours, 'hour')} later.`,
        observedValue: hours,
      });
    }
  }
  return out;
}

/** An alert's key is `ruleId|suffix`; the caller stores it that way. */
export function planLogisticsAlerts(
  rules: RuleFact[],
  facts: LogisticsFacts,
  active: ActiveFact[],
  gone: Set<string>,
): { raise: { ruleId: string; condition: Condition }[]; resolve: { alertId: string; reason: 'RECOVERED' | 'CLOSED' }[] } {
  const raise: { ruleId: string; condition: Condition }[] = [];
  const resolve: { alertId: string; reason: 'RECOVERED' | 'CLOSED' }[] = [];
  const holding = new Set<string>();
  for (const rule of rules) {
    for (const condition of conditionsFor(rule.event, rule.thresholdValue, facts)) {
      const key = `${rule.ruleId}|${condition.suffix}`;
      holding.add(key);
      if (!active.some((a) => a.ruleId === rule.ruleId && a.dedupKey === key)) raise.push({ ruleId: rule.ruleId, condition });
    }
  }
  const ruleIds = new Set(rules.map((r) => r.ruleId));
  for (const a of active) {
    if (!ruleIds.has(a.ruleId)) {
      // The rule was switched off or deleted: nothing will ever close this alert otherwise.
      resolve.push({ alertId: a.alertId, reason: 'CLOSED' });
      continue;
    }
    if (holding.has(a.dedupKey)) continue;
    resolve.push({ alertId: a.alertId, reason: gone.has(a.subjectId) ? 'CLOSED' : 'RECOVERED' });
  }
  return { raise, resolve };
}
