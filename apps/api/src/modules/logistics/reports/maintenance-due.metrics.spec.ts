import { maintenanceDueRows, type PlanStatus } from './maintenance-due.metrics';

const TODAY = '2026-12-02';
const truck = (id: string, over: Record<string, unknown> = {}) => ({
  vehicle_id: id,
  registration_no: `REG-${id}`,
  ownership: 'OWN',
  odometer_km: 10_000 as number | null,
  ...over,
});
const plan = (id: string, over: Partial<PlanStatus> = {}): PlanStatus => ({
  plan_id: id,
  plan_name: `Plan ${id}`,
  state: 'OK',
  dueKm: null,
  dueDate: null,
  ...over,
});
const status = (m: Record<string, PlanStatus[]>) => new Map(Object.entries(m));

describe('maintenanceDueRows', () => {
  it('always lists an overdue plan', () => {
    const rows = maintenanceDueRows(
      [truck('v1')],
      status({ v1: [plan('p', { state: 'OVERDUE', dueDate: '2026-11-20' })] }),
      TODAY,
      0,
      {},
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      state: 'OVERDUE',
      due_date: '2026-11-20',
      days_left: -12,
    });
  });

  it('lists a due-soon plan by km (400 km left, no near date)', () => {
    const rows = maintenanceDueRows(
      [truck('v1', { odometer_km: 10_000 })],
      status({
        v1: [
          plan('p', {
            state: 'DUE_SOON',
            dueKm: 10_400,
            dueDate: '2027-06-01',
          }),
        ],
      }),
      TODAY,
      30,
      {},
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      state: 'DUE_SOON',
      due_km: 10_400,
      km_left: 400,
    });
  });

  it('lists a due-soon plan by days', () => {
    const rows = maintenanceDueRows(
      [truck('v1')],
      status({ v1: [plan('p', { state: 'DUE_SOON', dueDate: '2026-12-20' })] }),
      TODAY,
      0,
      {},
    );
    expect(rows[0]).toMatchObject({ days_left: 18, state: 'DUE_SOON' });
  });

  it('lists an OK plan only when its due date is within N days, and its state stays OK', () => {
    const s = status({
      v1: [plan('p', { state: 'OK', dueDate: '2027-01-16' })],
    }); // 45 days out
    expect(maintenanceDueRows([truck('v1')], s, TODAY, 60, {})).toMatchObject([
      { state: 'OK', days_left: 45 },
    ]);
    expect(maintenanceDueRows([truck('v1')], s, TODAY, 30, {})).toEqual([]);
  });

  it('does not list an OK plan that has no due date', () => {
    const s = status({ v1: [plan('p', { state: 'OK', dueKm: 20_000 })] });
    expect(maintenanceDueRows([truck('v1')], s, TODAY, 365, {})).toEqual([]);
  });

  it('lists a plan with nothing recorded, with null due figures', () => {
    const rows = maintenanceDueRows(
      [truck('v1')],
      status({ v1: [plan('p', { state: 'NOT_RECORDED' })] }),
      TODAY,
      30,
      {},
    );
    expect(rows).toEqual([
      expect.objectContaining({
        state: 'NOT_RECORDED',
        due_km: null,
        km_left: null,
        due_date: null,
        days_left: null,
      }),
    ]);
  });

  it('gives a NOT_RECORDED plan null figures even when the status carries a due km and date', () => {
    const s = status({
      v1: [
        plan('p', {
          state: 'NOT_RECORDED',
          dueKm: 12_000,
          dueDate: '2026-12-20',
        }),
      ],
    });
    const rows = maintenanceDueRows(
      [truck('v1', { odometer_km: null })],
      s,
      TODAY,
      30,
      {},
    );
    expect(rows).toEqual([
      expect.objectContaining({
        state: 'NOT_RECORDED',
        due_km: null,
        km_left: null,
        due_date: null,
        days_left: null,
      }),
    ]);
  });

  it('km left is the due km minus the odometer, null when the odometer is unknown', () => {
    const s = status({ v1: [plan('p', { state: 'OVERDUE', dueKm: 9_500 })] });
    expect(
      maintenanceDueRows(
        [truck('v1', { odometer_km: 10_000 })],
        s,
        TODAY,
        30,
        {},
      )[0].km_left,
    ).toBe(-500);
    expect(
      maintenanceDueRows(
        [truck('v1', { odometer_km: null })],
        s,
        TODAY,
        30,
        {},
      )[0].km_left,
    ).toBeNull();
  });

  it('gives a truck with no plan no row', () => {
    expect(
      maintenanceDueRows(
        [truck('v1'), truck('v2')],
        status({ v1: [] }),
        TODAY,
        30,
        {},
      ),
    ).toEqual([]);
  });

  it('filters by truck, ownership and state', () => {
    const s = status({
      v1: [
        plan('a', { state: 'OVERDUE' }),
        plan('b', { state: 'DUE_SOON', dueDate: '2026-12-10' }),
      ],
      v2: [plan('c', { state: 'OVERDUE' })],
    });
    const trucks = [truck('v1'), truck('v2', { ownership: 'HIRED' })];
    expect(
      maintenanceDueRows(trucks, s, TODAY, 30, { truckId: 'v2' }).map(
        (r) => r.plan_id,
      ),
    ).toEqual(['c']);
    expect(
      maintenanceDueRows(trucks, s, TODAY, 30, { ownership: 'HIRED' }).map(
        (r) => r.plan_id,
      ),
    ).toEqual(['c']);
    expect(
      maintenanceDueRows(trucks, s, TODAY, 30, { state: 'DUE_SOON' }).map(
        (r) => r.plan_id,
      ),
    ).toEqual(['b']);
  });

  it('puts overdue first, then soonest due, and never produces NaN', () => {
    const s = status({
      v1: [
        plan('soon', { state: 'DUE_SOON', dueDate: '2026-12-05' }),
        plan('late', { state: 'OVERDUE', dueDate: '2026-11-01' }),
        plan('junk', {
          state: 'OVERDUE',
          dueKm: Number.NaN,
          dueDate: 'garbage',
        }),
      ],
    });
    const rows = maintenanceDueRows(
      [truck('v1', { odometer_km: Number.NaN })],
      s,
      TODAY,
      30,
      {},
    );
    expect(rows.map((r) => r.plan_id)).toEqual(['late', 'junk', 'soon']);
    expect(JSON.stringify(rows)).not.toContain('NaN');
    expect(rows[1]).toMatchObject({
      due_km: null,
      km_left: null,
      due_date: null,
      days_left: null,
    });
  });
});
