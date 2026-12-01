import {
  DUE_SOON_DAYS,
  DUE_SOON_KM,
  lastServiceOf,
  PlanFacts,
  plansFor,
  serviceReasons,
  serviceStatus,
  WORK_ORDER_STATUSES,
  WorkOrderFacts,
  workOrderReasons,
} from './maintenance.rules';

const plan = (o: Partial<PlanFacts> = {}): PlanFacts => ({
  plan_id: 'p1',
  plan_name: '10,000 km service',
  vehicle_id: 'v1',
  vehicle_type: null,
  interval_km: 10000,
  interval_days: null,
  grace_km: 500,
  grace_days: null,
  ...o,
});
const annual = (o: Partial<PlanFacts> = {}) =>
  plan({ plan_id: 'p2', plan_name: 'Annual service', interval_km: null, interval_days: 90, grace_km: null, ...o });
const order = (o: Partial<WorkOrderFacts> = {}): WorkOrderFacts => ({
  work_order_no: 'WO-000001',
  status: 'COMPLETED',
  plan_id: 'p1',
  planned_start: null,
  planned_end: null,
  completion_date: '2026-09-01',
  odometer_km: 42400,
  ...o,
});
const last = { date: '2026-09-01', odometer_km: 42400 };
const at = (odometerKm: number | null, on = '2026-09-02', defaultGraceDays = 0) => ({
  odometerKm,
  on,
  defaultGraceDays,
});
const vehicle = (odometer_km: number | null = 52950) => ({ vehicle_id: 'v1', vehicle_type: 'LIVESTOCK', odometer_km });

describe('constants', () => {
  it('work order statuses and due-soon window', () => {
    expect(WORK_ORDER_STATUSES).toEqual(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
    expect(DUE_SOON_KM).toBe(500);
    expect(DUE_SOON_DAYS).toBe(30);
  });
});

describe('plansFor', () => {
  it('takes plans naming the vehicle, and type plans that name no vehicle', () => {
    const plans = [
      plan({ plan_id: 'own' }),
      plan({ plan_id: 'type', vehicle_id: null, vehicle_type: 'LIVESTOCK' }),
      plan({ plan_id: 'other-truck', vehicle_id: 'v2', vehicle_type: 'LIVESTOCK' }),
      plan({ plan_id: 'other-type', vehicle_id: null, vehicle_type: 'BULK_FEED' }),
    ];
    expect(plansFor(vehicle(), plans).map((p) => p.plan_id)).toEqual(['own', 'type']);
  });
});

describe('lastServiceOf', () => {
  it('is the latest completion date among completed orders of the plan', () => {
    const orders = [
      order({ completion_date: '2026-09-01', odometer_km: 42400 }),
      order({ completion_date: '2026-03-01', odometer_km: 30000 }),
      order({ completion_date: '2026-10-01', status: 'CANCELLED' }),
      order({ completion_date: '2026-10-02', status: 'IN_PROGRESS' }),
      order({ completion_date: '2026-10-03', plan_id: 'p2' }),
      order({ completion_date: '2026-10-04', plan_id: null }),
    ];
    expect(lastServiceOf('p1', orders)).toEqual(last);
  });
  it('is null with no completed order', () => {
    expect(lastServiceOf('p1', [order({ status: 'SCHEDULED', completion_date: null })])).toBeNull();
  });
  it('on the same day takes the order that has a reading, whatever the list order', () => {
    const a = order({ work_order_no: 'WO-000001', odometer_km: 42400 });
    const b = order({ work_order_no: 'WO-000002', odometer_km: null });
    expect(lastServiceOf('p1', [a, b])).toEqual(last);
    expect(lastServiceOf('p1', [b, a])).toEqual(last);
  });
  it('on the same day with two readings takes the later work order number', () => {
    const a = order({ work_order_no: 'WO-000001', odometer_km: 43000 });
    const b = order({ work_order_no: 'WO-000002', odometer_km: 42400 });
    expect(lastServiceOf('p1', [a, b])).toEqual(last);
    expect(lastServiceOf('p1', [b, a])).toEqual(last);
  });
});

describe('serviceStatus by km', () => {
  it('due at 52400 and OK well before it', () => {
    expect(serviceStatus(plan(), last, at(45000))).toEqual({
      state: 'OK',
      dueKm: 52400,
      dueDate: null,
      overKm: null,
      overDays: null,
      beyondGrace: false,
    });
  });
  it('due soon within 500 km, including exactly at due', () => {
    expect(serviceStatus(plan(), last, at(51899)).state).toBe('OK');
    expect(serviceStatus(plan(), last, at(51900)).state).toBe('DUE_SOON');
    expect(serviceStatus(plan(), last, at(52000)).state).toBe('DUE_SOON');
    expect(serviceStatus(plan(), last, at(52400)).state).toBe('DUE_SOON');
  });
  it('overdue beyond grace', () => {
    expect(serviceStatus(plan(), last, at(52950))).toMatchObject({ state: 'OVERDUE', overKm: 550, beyondGrace: true });
  });
  it('exactly at the grace limit is overdue but not excluded', () => {
    expect(serviceStatus(plan(), last, at(52900))).toMatchObject({ state: 'OVERDUE', overKm: 500, beyondGrace: false });
  });
  it('blank grace km is zero', () => {
    expect(serviceStatus(plan({ grace_km: null }), last, at(52401))).toMatchObject({ overKm: 1, beyondGrace: true });
  });
  it('keeps one decimal without float noise', () => {
    expect(serviceStatus(plan(), last, at(52900.1))).toMatchObject({ overKm: 500.1, beyondGrace: true });
  });
});

describe('serviceStatus by days', () => {
  it('is due on 2026-11-30 and not overdue that day', () => {
    expect(serviceStatus(annual(), last, at(null, '2026-11-30'))).toEqual({
      state: 'DUE_SOON',
      dueKm: null,
      dueDate: '2026-11-30',
      overKm: null,
      overDays: null,
      beyondGrace: false,
    });
  });
  it('due soon within 30 days', () => {
    expect(serviceStatus(annual(), last, at(null, '2026-10-30')).state).toBe('OK');
    expect(serviceStatus(annual(), last, at(null, '2026-10-31')).state).toBe('DUE_SOON');
  });
  it('overdue by 1 day the day after', () => {
    expect(serviceStatus(annual(), last, at(null, '2026-12-01', 7))).toMatchObject({
      state: 'OVERDUE',
      overDays: 1,
      beyondGrace: false,
    });
  });
  it('blank grace days take the default, excluded only after it', () => {
    expect(serviceStatus(annual(), last, at(null, '2026-12-07', 7)).beyondGrace).toBe(false);
    expect(serviceStatus(annual(), last, at(null, '2026-12-08', 7)).beyondGrace).toBe(true);
  });
  it("the plan's own grace days win over the default, including zero", () => {
    expect(serviceStatus(annual({ grace_days: 0 }), last, at(null, '2026-12-01', 7)).beyondGrace).toBe(true);
    expect(serviceStatus(annual({ grace_days: 10 }), last, at(null, '2026-12-08', 7)).beyondGrace).toBe(false);
  });
});

describe('serviceStatus with both sides and missing facts', () => {
  const both = plan({ interval_days: 90 });
  it('km side overdue makes the plan overdue', () => {
    expect(serviceStatus(both, last, at(52950, '2026-09-02'))).toMatchObject({
      state: 'OVERDUE',
      overKm: 550,
      overDays: null,
      beyondGrace: true,
    });
  });
  it('days side overdue makes the plan overdue', () => {
    expect(serviceStatus(both, last, at(43000, '2026-12-01'))).toMatchObject({
      state: 'OVERDUE',
      overKm: null,
      overDays: 1,
      beyondGrace: true,
    });
  });
  it('no last service is not recorded and excludes nothing', () => {
    expect(serviceStatus(both, null, at(99999, '2030-01-01'))).toEqual({
      state: 'NOT_RECORDED',
      dueKm: null,
      dueDate: null,
      overKm: null,
      overDays: null,
      beyondGrace: false,
    });
  });
  it('no odometer on the truck leaves the km side not recorded', () => {
    expect(serviceStatus(plan(), last, at(null))).toEqual({
      state: 'NOT_RECORDED',
      dueKm: 52400,
      dueDate: null,
      overKm: null,
      overDays: null,
      beyondGrace: false,
    });
  });
  it('no km at the last service leaves the km side not recorded', () => {
    expect(serviceStatus(plan(), { date: '2026-09-01', odometer_km: null }, at(99999))).toEqual({
      state: 'NOT_RECORDED',
      dueKm: null,
      dueDate: null,
      overKm: null,
      overDays: null,
      beyondGrace: false,
    });
  });
  it('the days side still counts when the km side is not recorded', () => {
    expect(serviceStatus(both, last, at(null, '2026-09-02')).state).toBe('OK');
    expect(serviceStatus(both, last, at(null, '2026-12-01')).state).toBe('OVERDUE');
  });
});

describe('workOrderReasons', () => {
  const booked = order({
    work_order_no: 'WO-000004',
    status: 'SCHEDULED',
    plan_id: null,
    planned_start: '2026-12-08',
    planned_end: '2026-12-09',
    completion_date: null,
    odometer_km: null,
  });
  const trip = (departureDate: string, returnDate: string, today = '2026-12-01') => ({
    departureDate,
    returnDate,
    today,
  });

  it('booked over the trip dates', () => {
    expect(workOrderReasons([booked], trip('2026-12-09', '2026-12-10'))).toEqual([
      'Maintenance WO-000004 booked 08/12/26 - 09/12/26.',
    ]);
    expect(workOrderReasons([booked], trip('2026-12-07', '2026-12-08'))).toHaveLength(1);
  });
  it('booked for other dates', () => {
    expect(workOrderReasons([booked], trip('2026-12-03', '2026-12-04'))).toEqual([]);
    expect(workOrderReasons([booked], trip('2026-12-10', '2026-12-11'))).toEqual([]);
  });
  it('in progress excludes any dates', () => {
    const running = order({ work_order_no: 'WO-000003', status: 'IN_PROGRESS', completion_date: null });
    expect(workOrderReasons([running], trip('2027-06-01', '2027-06-02'))).toEqual(['In maintenance (WO-000003).']);
  });
  it('still open after its planned end', () => {
    expect(workOrderReasons([booked], trip('2026-12-20', '2026-12-21', '2026-12-10'))).toEqual([
      'Maintenance WO-000004 was due to end 09/12/26 and is still open.',
    ]);
  });
  it('on its planned end day it is not yet overrunning', () => {
    expect(workOrderReasons([booked], trip('2026-12-20', '2026-12-21', '2026-12-09'))).toEqual([]);
  });
  it('completed and cancelled give nothing', () => {
    const orders = [
      { ...booked, status: 'COMPLETED' },
      { ...booked, status: 'CANCELLED' },
    ];
    expect(workOrderReasons(orders, trip('2026-12-08', '2026-12-09', '2026-12-20'))).toEqual([]);
  });
});

describe('serviceReasons', () => {
  const opts = { returnDate: '2026-09-02', defaultGraceDays: 0 };
  it('km overdue', () => {
    expect(serviceReasons(vehicle(), [plan()], [order()], opts)).toEqual(['10,000 km service overdue by 550 km.']);
  });
  it('days overdue', () => {
    expect(
      serviceReasons(vehicle(), [annual()], [order({ plan_id: 'p2' })], {
        returnDate: '2026-12-12',
        defaultGraceDays: 7,
      }),
    ).toEqual(['Annual service overdue by 12 days.']);
  });
  it('one day is singular, and thousands take commas', () => {
    expect(
      serviceReasons(vehicle(), [annual()], [order({ plan_id: 'p2' })], { ...opts, returnDate: '2026-12-01' }),
    ).toEqual(['Annual service overdue by 1 day.']);
    expect(serviceReasons(vehicle(53650), [plan()], [order()], opts)).toEqual([
      '10,000 km service overdue by 1,250 km.',
    ]);
  });
  it('overdue within grace gives nothing', () => {
    expect(serviceReasons(vehicle(52900), [plan()], [order()], opts)).toEqual([]);
  });
  it('names the side that is beyond grace', () => {
    const both = plan({ interval_days: 90 });
    expect(serviceReasons(vehicle(52900), [both], [order()], { ...opts, returnDate: '2026-12-12' })).toEqual([
      '10,000 km service overdue by 12 days.',
    ]);
  });
  it('one reason per plan, km first when both sides are beyond grace', () => {
    const both = plan({ interval_days: 90 });
    expect(serviceReasons(vehicle(), [both], [order()], { ...opts, returnDate: '2026-12-12' })).toEqual([
      '10,000 km service overdue by 550 km.',
    ]);
  });
  it('a plan for another truck, or a plan not given, yields nothing', () => {
    expect(serviceReasons(vehicle(), [plan({ vehicle_id: 'v2' })], [order()], opts)).toEqual([]);
    expect(serviceReasons(vehicle(), [], [order()], opts)).toEqual([]);
  });
});
