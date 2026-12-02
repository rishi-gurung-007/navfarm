import {
  MAINTENANCE_DUE_REPORT,
  type MaintenanceDueRow,
} from '../src/components/console/reports/logistics/maintenance-due.report';
import { NA } from '../src/utils/na';

jest.mock('../src/services/api-client', () => ({ api: { get: jest.fn() } }));

const row = (over: Partial<MaintenanceDueRow>): MaintenanceDueRow => ({
  vehicle_id: 'v1',
  registration_no: 'ABC 123',
  plan_id: 'p1',
  plan_name: 'Oil change',
  state: 'OVERDUE',
  due_km: 9500,
  km_left: -500,
  due_date: '2026-11-20',
  days_left: -12,
  ...over,
});

const column = (key: string) => {
  const c = MAINTENANCE_DUE_REPORT.columns.find((x) => x.key === key);
  if (!c) throw new Error(`no column ${key}`);
  return c;
};
const chart = (key: string) => {
  const c = MAINTENANCE_DUE_REPORT.charts.find((x) => x.key === key);
  if (!c) throw new Error(`no chart ${key}`);
  return c;
};

describe('Maintenance Due report definition', () => {
  it('reads the API route and the report permission key', () => {
    expect(MAINTENANCE_DUE_REPORT.endpoint).toBe(
      '/reports/logistics/maintenance-due',
    );
    expect(MAINTENANCE_DUE_REPORT.reportKey).toBe('LOGISTICS_MAINTENANCE_DUE');
  });

  it('filters: due within N days (default 30, max 365), truck, ownership, state; none required', () => {
    expect(MAINTENANCE_DUE_REPORT.filters.map((f) => f.name)).toEqual([
      'withinDays',
      'truckId',
      'ownership',
      'state',
    ]);
    const within = MAINTENANCE_DUE_REPORT.filters[0];
    expect(within.default).toBe('30');
    expect(within.max).toBe(365);
    expect(MAINTENANCE_DUE_REPORT.filters.some((f) => f.required)).toBe(false);
  });

  it('the state column reads the four Phase 5 labels', () => {
    const state = column('state');
    expect(state.cell(row({ state: 'OVERDUE' }))).toBe('Overdue');
    expect(state.cell(row({ state: 'DUE_SOON' }))).toBe('Due soon');
    expect(state.cell(row({ state: 'OK' }))).toBe('OK');
    expect(state.cell(row({ state: 'NOT_RECORDED' }))).toBe('Not recorded');
  });

  it('shows N/A, not a dash or 0, where a figure is null', () => {
    const blank = row({
      state: 'NOT_RECORDED',
      due_km: null,
      km_left: null,
      due_date: null,
      days_left: null,
    });
    for (const key of ['due_km', 'km_left', 'due_date', 'days_left']) {
      expect(column(key).cell(blank)).toBe(NA);
      expect(column(key).excel(blank)).toBeNull();
    }
  });

  it('km left reads the km over when negative, the km to go otherwise', () => {
    expect(column('km_left').cell(row({ km_left: 400 }))).toBe('400');
    expect(column('km_left').cell(row({ km_left: -1500 }))).toBe(
      'Overdue by 1,500 km',
    );
    expect(column('km_left').excel(row({ km_left: -1500 }))).toBe(-1500);
    expect(column('due_km').cell(row({ due_km: 12000 }))).toBe('12,000');
  });

  it('days left reads Today, the days to go, or the days overdue; the date is DD/MM/YY', () => {
    const d = column('days_left');
    expect(d.cell(row({ days_left: 0 }))).toBe('Today');
    expect(d.cell(row({ days_left: 1 }))).toBe('1 day');
    expect(d.cell(row({ days_left: 45 }))).toBe('45 days');
    expect(d.cell(row({ days_left: -12 }))).toBe('Overdue by 12 days');
    expect(column('due_date').cell(row({}))).toBe('20/11/26');
  });

  it('an OK plan listed by the window keeps its OK state', () => {
    expect(
      column('state').cell(row({ state: 'OK', days_left: 45, km_left: null })),
    ).toBe('OK');
  });

  it('the state chart gives four buckets in order, zero where none', () => {
    expect(
      chart('by_state').series([
        row({ state: 'OVERDUE' }),
        row({ state: 'OVERDUE' }),
        row({ state: 'OK' }),
        row({ state: 'NOT_RECORDED' }),
      ]),
    ).toEqual([
      { label: 'Overdue', value: 2 },
      { label: 'Due soon', value: 0 },
      { label: 'OK', value: 1 },
      { label: 'Not recorded', value: 1 },
    ]);
  });

  it('the truck chart counts overdue plans per truck, most first, ignoring other states', () => {
    expect(
      chart('overdue_by_truck').series([
        row({ registration_no: 'B-2', plan_id: 'a' }),
        row({ registration_no: 'A-1', plan_id: 'b' }),
        row({ registration_no: 'A-1', plan_id: 'c' }),
        row({ registration_no: 'C-3', state: 'DUE_SOON' }),
      ]),
    ).toEqual([
      { label: 'A-1', value: 2 },
      { label: 'B-2', value: 1 },
    ]);
  });
});
