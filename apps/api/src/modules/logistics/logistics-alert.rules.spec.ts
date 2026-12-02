import type { TripStatus } from './trip.rules';
import type { WORK_ORDER_STATUSES } from './maintenance.rules';
import { EVENT_TYPES } from '../system/alert-rule/alert-rule.rules';
import {
  LOGISTICS_ALERT_EVENTS,
  conditionsFor,
  planLogisticsAlerts,
  type ActiveFact,
  type Condition,
  type LogisticsFacts,
  type RuleFact,
} from './logistics-alert.rules';

const facts = (over: Partial<LogisticsFacts> = {}): LogisticsFacts => ({
  today: '2026-12-02',
  now: '2026-12-02 10:00:00',
  podReminderHours: 24,
  documents: [],
  services: [],
  workOrders: [],
  trips: [],
  ...over,
});
const doc = (expiry_date: string, over = {}) => ({
  document_id: 'd1', vehicle_id: 'v1', registration_no: 'VER-T01', document_type: 'Insurance', expiry_date, ...over,
});
const svc = (state: 'NOT_RECORDED' | 'OK' | 'DUE_SOON' | 'OVERDUE', over = {}) => ({
  vehicle_id: 'v1', registration_no: 'VER-T01', plan_id: 'p1', plan_name: 'Oil change', state,
  dueKm: 12000 as number | null, dueDate: '2026-12-10' as string | null, ...over,
});
const wo = (status: (typeof WORK_ORDER_STATUSES)[number], planned_end: string | null, over = {}) => ({
  work_order_id: 'w1', work_order_no: 'WO-001', registration_no: 'VER-T01', status, planned_end,
  is_service_record: false, ...over,
});
const trip = (status: TripStatus, over = {}) => ({
  trip_id: 't1', trip_no: 'TR-001', status, planned_departure: null as string | null,
  actual_arrival: null as string | null, ...over,
});
const noBad = (c: Condition[]) =>
  c.forEach((x) => expect(`${x.title} ${x.message}`).not.toMatch(/NaN|null|undefined/));

describe('LOGISTICS_ALERT_EVENTS', () => {
  it('is the six events, all known to the Alert Rules master', () => {
    expect(LOGISTICS_ALERT_EVENTS).toHaveLength(6);
    for (const e of LOGISTICS_ALERT_EVENTS) expect(EVENT_TYPES as readonly string[]).toContain(e);
  });
});

describe('VEHICLE_DOC_EXPIRY', () => {
  const run = (expiry: string, threshold: number | null = 30) =>
    conditionsFor('VEHICLE_DOC_EXPIRY', threshold, facts({ documents: [doc(expiry)] }));
  it('raises within the threshold with the days left', () => {
    const [c] = run('2026-12-20');
    expect(c.observedValue).toBe(18);
    expect(c.subjectType).toBe('VEHICLE_DOCUMENT');
    expect(c.subjectId).toBe('d1');
    expect(c.suffix).toBe('d1');
    expect(c.title).toBe('VER-T01: Insurance expires 20/12/26');
  });
  it('does not raise beyond the threshold', () => expect(run('2027-02-01')).toEqual([]));
  it('raises on the day and after', () => {
    expect(run('2026-12-02')[0].observedValue).toBe(0);
    expect(run('2026-12-02')[0].message).toContain('expires today, 02/12/26');
    expect(run('2026-12-02')[0].message).not.toContain('in 0 days');
    const [late] = run('2026-11-30');
    expect(late.observedValue).toBe(-2);
    expect(late.title).toBe('VER-T01: Insurance expired 30/11/26');
  });
  it('raises nothing without a threshold', () => expect(run('2026-12-20', null)).toEqual([]));
});

describe('service alerts', () => {
  const run = (event: 'SERVICE_DUE_SOON' | 'SERVICE_OVERDUE', state: 'NOT_RECORDED' | 'OK' | 'DUE_SOON' | 'OVERDUE', over = {}) =>
    conditionsFor(event, null, facts({ services: [svc(state, over)] }));
  it('DUE_SOON raises only the due-soon event', () => {
    expect(run('SERVICE_DUE_SOON', 'DUE_SOON')).toHaveLength(1);
    expect(run('SERVICE_OVERDUE', 'DUE_SOON')).toEqual([]);
  });
  it('OVERDUE raises only the overdue event', () => {
    expect(run('SERVICE_OVERDUE', 'OVERDUE')).toHaveLength(1);
    expect(run('SERVICE_DUE_SOON', 'OVERDUE')).toEqual([]);
  });
  it('OK and NOT_RECORDED raise neither', () => {
    for (const s of ['OK', 'NOT_RECORDED'] as const) {
      expect(run('SERVICE_DUE_SOON', s)).toEqual([]);
      expect(run('SERVICE_OVERDUE', s)).toEqual([]);
    }
  });
  it('keys on truck and plan and names plan, truck, km and date', () => {
    const [c] = run('SERVICE_DUE_SOON', 'DUE_SOON');
    expect(c.suffix).toBe('v1:p1');
    expect(c.subjectType).toBe('VEHICLE');
    expect(c.subjectId).toBe('v1');
    expect(c.title).toContain('VER-T01');
    expect(c.title).toContain('Oil change');
    expect(c.message).toContain('12,000');
    expect(c.message).toContain('10/12/26');
  });
  it('never prints missing due values', () => {
    noBad(run('SERVICE_OVERDUE', 'OVERDUE', { dueKm: null, dueDate: null }));
    noBad(run('SERVICE_OVERDUE', 'OVERDUE', { dueKm: null }));
    noBad(run('SERVICE_OVERDUE', 'OVERDUE', { dueDate: null }));
  });
});

describe('WORK_ORDER_LATE', () => {
  const run = (w: ReturnType<typeof wo>) => conditionsFor('WORK_ORDER_LATE', null, facts({ workOrders: [w] }));
  it('raises for open work orders past their planned end', () => {
    for (const s of ['SCHEDULED', 'IN_PROGRESS'] as const) {
      const [c] = run(wo(s, '2026-12-01'));
      expect(c.subjectType).toBe('WORK_ORDER');
      expect(c.subjectId).toBe('w1');
      expect(c.observedValue).toBe(1);
      expect(c.title).toContain('WO-001');
      expect(c.message).toContain('01/12/26');
    }
  });
  it('does not raise on the planned end day', () => expect(run(wo('SCHEDULED', '2026-12-02'))).toEqual([]));
  it('does not raise for service records, no end, completed or cancelled', () => {
    expect(run(wo('SCHEDULED', '2026-12-01', { is_service_record: true }))).toEqual([]);
    expect(run(wo('SCHEDULED', null))).toEqual([]);
    expect(run(wo('COMPLETED', '2026-12-01'))).toEqual([]);
    expect(run(wo('CANCELLED', '2026-12-01'))).toEqual([]);
  });
});

describe('POD_OVERDUE', () => {
  const run = (t: ReturnType<typeof trip>) => conditionsFor('POD_OVERDUE', null, facts({ trips: [t] }));
  it('raises once the reminder hours have passed since arrival', () => {
    const [c] = run(trip('ARRIVED', { actual_arrival: '2026-12-01 09:00:00' }));
    expect(c.subjectType).toBe('TRIP');
    expect(c.subjectId).toBe('t1');
    expect(c.observedValue).toBe(25);
    expect(c.title).toContain('TR-001');
  });
  it('waits inside the window', () => expect(run(trip('ARRIVED', { actual_arrival: '2026-12-01 11:00:00' }))).toEqual([]));
  it('ignores received and missing arrivals', () => {
    expect(run(trip('POD_RECEIVED', { actual_arrival: '2026-12-01 09:00:00' }))).toEqual([]);
    expect(run(trip('ARRIVED'))).toEqual([]);
  });
});

describe('TRIP_NOT_LEFT', () => {
  const run = (t: ReturnType<typeof trip>, threshold: number | null = 2) =>
    conditionsFor('TRIP_NOT_LEFT', threshold, facts({ trips: [t] }));
  it('raises past the threshold hours after the planned departure', () => {
    for (const s of ['PLANNED', 'CONFIRMED'] as const) {
      const [c] = run(trip(s, { planned_departure: '2026-12-02 07:00:00' }));
      expect(c.observedValue).toBe(3);
      expect(c.title).toContain('TR-001');
      expect(c.message).toContain('02/12/26');
    }
  });
  it('waits inside the threshold', () => expect(run(trip('PLANNED', { planned_departure: '2026-12-02 09:00:00' }))).toEqual([]));
  it('ignores other statuses and no departure', () => {
    for (const s of ['DRAFT', 'IN_TRANSIT'] as const) expect(run(trip(s, { planned_departure: '2026-12-02 07:00:00' }))).toEqual([]);
    expect(run(trip('PLANNED'))).toEqual([]);
  });
  it('raises nothing without a threshold', () =>
    expect(run(trip('PLANNED', { planned_departure: '2026-12-02 07:00:00' }), null)).toEqual([]));
});

describe('malformed input raises nothing', () => {
  it('a malformed paper expiry', () => {
    for (const bad of ['', 'soon', '2026-13-45x', undefined as unknown as string]) {
      const c = conditionsFor('VEHICLE_DOC_EXPIRY', 30, facts({ documents: [doc(bad)] }));
      expect(c).toEqual([]);
      noBad(c);
    }
  });
  it('a malformed trip departure', () => {
    const c = conditionsFor('TRIP_NOT_LEFT', 2, facts({ trips: [trip('PLANNED', { planned_departure: 'tomorrow morning' })] }));
    expect(c).toEqual([]);
    noBad(c);
  });
  it('a malformed arrival stamp', () => {
    const c = conditionsFor('POD_OVERDUE', null, facts({ trips: [trip('ARRIVED', { actual_arrival: 'yesterday' })] }));
    expect(c).toEqual([]);
    noBad(c);
  });
  it('a malformed planned end', () => {
    const c = conditionsFor('WORK_ORDER_LATE', null, facts({ workOrders: [wo('SCHEDULED', 'later')] }));
    expect(c).toEqual([]);
  });
  it('a non-finite POD reminder', () => {
    for (const h of [NaN, undefined as unknown as number]) {
      const c = conditionsFor('POD_OVERDUE', null, facts({ podReminderHours: h, trips: [trip('ARRIVED', { actual_arrival: '2026-12-01 09:00:00' })] }));
      expect(c).toEqual([]);
      noBad(c);
    }
  });
  it('a malformed now', () => {
    const c = conditionsFor('TRIP_NOT_LEFT', 2, facts({ now: 'garbage', trips: [trip('PLANNED', { planned_departure: '2026-12-02 07:00:00' })] }));
    expect(c).toEqual([]);
  });
});

describe('planLogisticsAlerts', () => {
  const rules: RuleFact[] = [{ ruleId: 'r1', event: 'VEHICLE_DOC_EXPIRY', thresholdValue: 30 }];
  const f = facts({ documents: [doc('2026-12-20')] });
  it('raises a new condition', () => {
    const plan = planLogisticsAlerts(rules, f, [], new Set());
    expect(plan.raise).toHaveLength(1);
    expect(plan.raise[0].ruleId).toBe('r1');
    expect(plan.resolve).toEqual([]);
  });
  it('raises nothing the second time', () => {
    const active: ActiveFact[] = [{ alertId: 'a1', ruleId: 'r1', dedupKey: 'r1|d1', subjectId: 'd1' }];
    const first = planLogisticsAlerts(rules, f, [], new Set());
    expect(first.raise[0].condition.suffix).toBe('d1');
    expect(planLogisticsAlerts(rules, f, active, new Set())).toEqual({ raise: [], resolve: [] });
  });
  it('resolves RECOVERED when the condition clears', () => {
    const active: ActiveFact[] = [{ alertId: 'a1', ruleId: 'r1', dedupKey: 'r1|d1', subjectId: 'd1' }];
    const plan = planLogisticsAlerts(rules, facts({ documents: [doc('2027-06-01')] }), active, new Set());
    expect(plan.resolve).toEqual([{ alertId: 'a1', reason: 'RECOVERED' }]);
  });
  it('resolves CLOSED when the subject is gone', () => {
    const active: ActiveFact[] = [{ alertId: 'a1', ruleId: 'r1', dedupKey: 'r1|d1', subjectId: 'd1' }];
    const plan = planLogisticsAlerts(rules, facts(), active, new Set(['d1']));
    expect(plan.resolve).toEqual([{ alertId: 'a1', reason: 'CLOSED' }]);
  });
  it('closes the alerts of a rule that is no longer passed (switched off or deleted)', () => {
    const active: ActiveFact[] = [{ alertId: 'a9', ruleId: 'r-other', dedupKey: 'r-other|d1', subjectId: 'd1' }];
    expect(planLogisticsAlerts(rules, f, active, new Set()).resolve).toEqual([{ alertId: 'a9', reason: 'CLOSED' }]);
  });
  it('closes every active alert when no rules remain', () => {
    const active: ActiveFact[] = [
      { alertId: 'a1', ruleId: 'r1', dedupKey: 'r1|d1', subjectId: 'd1' },
      { alertId: 'a2', ruleId: 'r2', dedupKey: 'r2|t1', subjectId: 't1' },
    ];
    expect(planLogisticsAlerts([], f, active, new Set()).resolve).toEqual([
      { alertId: 'a1', reason: 'CLOSED' },
      { alertId: 'a2', reason: 'CLOSED' },
    ]);
  });
  it('a rule for another event never resolves this event\'s alert', () => {
    const both: RuleFact[] = [...rules, { ruleId: 'r2', event: 'POD_OVERDUE', thresholdValue: null }];
    const active: ActiveFact[] = [{ alertId: 'a1', ruleId: 'r1', dedupKey: 'r1|d1', subjectId: 'd1' }];
    expect(planLogisticsAlerts(both, f, active, new Set())).toEqual({ raise: [], resolve: [] });
  });
  it('raises nothing for a null threshold where one is needed', () => {
    const r: RuleFact[] = [{ ruleId: 'r1', event: 'VEHICLE_DOC_EXPIRY', thresholdValue: null }];
    expect(planLogisticsAlerts(r, f, [], new Set()).raise).toEqual([]);
  });
});
