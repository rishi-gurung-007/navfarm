import {
  TRIP_REGISTER_REPORT,
  type TripRegisterRow,
} from '../src/components/console/reports/logistics/trip-register.report';
import { NA } from '../src/utils/na';

jest.mock('../src/services/api-client', () => ({ api: { get: jest.fn() } }));

const row = (over: Partial<TripRegisterRow>): TripRegisterRow => ({
  trip_id: 't1',
  trip_no: 'TRP-001',
  status: 'IN_TRANSIT',
  registration_no: 'ABC 123',
  driver_name: 'Sam',
  route_code: 'R-1',
  planned_departure: '2026-12-05 08:00:00',
  actual_departure: '2026-12-05 09:30:00',
  actual_arrival: null,
  load_value: 120,
  load_unit: 'HEAD',
  capacity_pct: 85.5,
  estimated_cost: 1000,
  actual_cost: 1250.5,
  in_range_on: '2026-12-05',
  ...over,
});

const column = (key: string) => {
  const c = TRIP_REGISTER_REPORT.columns.find((x) => x.key === key);
  if (!c) throw new Error(`no column ${key}`);
  return c;
};
const chart = (key: string) => {
  const c = TRIP_REGISTER_REPORT.charts.find((x) => x.key === key);
  if (!c) throw new Error(`no chart ${key}`);
  return c;
};

describe('Trip Register report definition', () => {
  it('reads the API route and the report permission key', () => {
    expect(TRIP_REGISTER_REPORT.endpoint).toBe(
      '/reports/logistics/trip-register',
    );
    expect(TRIP_REGISTER_REPORT.reportKey).toBe('LOGISTICS_TRIP_REGISTER');
  });

  it('filters: required From and To dates, then truck, route, driver, status', () => {
    expect(
      TRIP_REGISTER_REPORT.filters.map((f) => [f.name, f.kind, !!f.required]),
    ).toEqual([
      ['from', 'date', true],
      ['to', 'date', true],
      ['truckId', 'select', false],
      ['routeId', 'select', false],
      ['driverId', 'select', false],
      ['status', 'select', false],
    ]);
  });

  it('the status filter offers the nine trip statuses', async () => {
    const status = TRIP_REGISTER_REPORT.filters.find(
      (f) => f.name === 'status',
    )!;
    const options = await status.options!({ company: 'co' });
    expect(options.map((o) => o.value)).toEqual([
      'DRAFT',
      'PLANNED',
      'CONFIRMED',
      'IN_TRANSIT',
      'ARRIVED',
      'POD_RECEIVED',
      'RETURNED',
      'CLOSED',
      'CANCELLED',
    ]);
    expect(options[3].label).toBe('In Transit');
  });

  it('reads the route and driver pickers from the logistics lists, and none when they cannot be read', async () => {
    const { api } = jest.requireMock('../src/services/api-client');
    const routeFilter = TRIP_REGISTER_REPORT.filters.find(
      (f) => f.name === 'routeId',
    )!;
    const driverFilter = TRIP_REGISTER_REPORT.filters.find(
      (f) => f.name === 'driverId',
    )!;
    api.get.mockResolvedValueOnce({
      data: [{ route_id: 'r1', route_code: 'R-1' }],
    });
    expect(await routeFilter.options!({ company: 'co-1' })).toEqual([
      { value: 'r1', label: 'R-1' },
    ]);
    expect(api.get.mock.calls.at(-1)[0]).toMatch(
      /^\/logistics\/route\?.*companyId=co-1/,
    );
    api.get.mockResolvedValueOnce([{ driver_id: 'd1', driver_name: 'Sam' }]);
    expect(await driverFilter.options!({ company: 'co-1' })).toEqual([
      { value: 'd1', label: 'Sam' },
    ]);
    expect(api.get.mock.calls.at(-1)[0]).toMatch(/^\/logistics\/driver\?/);
    api.get.mockRejectedValueOnce(new Error('403'));
    expect(await routeFilter.options!({ company: 'co-1' })).toEqual([]);
  });

  it('shows N/A, not a dash or 0, where a name or figure is missing', () => {
    const blank = row({
      registration_no: null,
      driver_name: null,
      route_code: null,
      actual_departure: null,
      actual_arrival: null,
      planned_departure: null,
      load_value: null,
      capacity_pct: null,
      estimated_cost: null,
      actual_cost: null,
    });
    for (const key of [
      'registration_no',
      'driver_name',
      'route_code',
      'planned_departure',
      'actual_departure',
      'actual_arrival',
      'load',
      'capacity_pct',
      'estimated_cost',
      'actual_cost',
    ]) {
      expect(column(key).cell(blank)).toBe(NA);
    }
    for (const key of ['estimated_cost', 'actual_cost', 'capacity_pct'])
      expect(column(key).excel(blank)).toBeNull();
  });

  it('formats status, dates, load, capacity and money', () => {
    const r = row({});
    expect(column('status').cell(r)).toBe('In Transit');
    expect(column('planned_departure').cell(r)).toBe('05/12/26 08:00');
    expect(column('load').cell(r)).toBe('120 Head');
    expect(column('capacity_pct').cell(r)).toBe('85.5%');
    expect(column('estimated_cost').cell(r)).toBe('1,000.00');
    expect(column('actual_cost').cell(r)).toBe('1,250.50');
    expect(column('actual_cost').excel(r)).toBe(1250.5);
  });

  it('trips by status chart counts every status present, in the trip order', () => {
    const rows = [
      row({ status: 'CLOSED' }),
      row({ status: 'PLANNED' }),
      row({ status: 'CLOSED' }),
    ];
    expect(chart('by_status').series(rows)).toEqual([
      { label: 'Planned', value: 1 },
      { label: 'Closed', value: 2 },
    ]);
  });

  it('cost per trip chart is the top 15 by actual cost and skips trips with no actual', () => {
    const rows = Array.from({ length: 17 }, (_, i) =>
      row({ trip_id: `t${i}`, trip_no: `T${i}`, actual_cost: i + 1 }),
    ).concat(row({ trip_id: 'none', trip_no: 'NONE', actual_cost: null }));
    const s = chart('cost_per_trip').series(rows);
    expect(s).toHaveLength(15);
    expect(s[0]).toEqual({ label: 'T16', value: 17 });
    expect(s.at(-1)).toEqual({ label: 'T2', value: 3 });
    expect(chart('cost_per_trip').series([row({ actual_cost: null })])).toEqual(
      [],
    );
  });

  it('trips per truck chart counts by registration, with N/A for no truck', () => {
    const rows = [
      row({ registration_no: 'B' }),
      row({ registration_no: 'A' }),
      row({ registration_no: 'B' }),
      row({ registration_no: null }),
    ];
    expect(chart('per_truck').series(rows)).toEqual([
      { label: 'B', value: 2 },
      { label: 'A', value: 1 },
      { label: NA, value: 1 },
    ]);
  });

  it('trips per truck chart leaves out cancelled trips, as the totals do', () => {
    const rows = [
      row({ registration_no: 'A' }),
      row({ registration_no: 'A', status: 'CANCELLED' }),
      row({ registration_no: 'A', status: 'CANCELLED' }),
      row({ registration_no: null, status: 'CANCELLED' }),
      row({ registration_no: 'B' }),
    ];
    expect(chart('per_truck').series(rows)).toEqual([
      { label: 'A', value: 1 },
      { label: 'B', value: 1 },
    ]);
    // Only cancelled trips: nothing to draw.
    expect(chart('per_truck').series([row({ status: 'CANCELLED' })])).toEqual(
      [],
    );
  });

  it('marks the money columns and declares the totals, with the cancelled note', () => {
    expect(
      TRIP_REGISTER_REPORT.columns.filter((c) => c.money).map((c) => c.key),
    ).toEqual(['estimated_cost', 'actual_cost']);
    expect(TRIP_REGISTER_REPORT.totals).toEqual([
      { key: 'trips', labelKey: 'lgrTotalTrips' },
      { key: 'estimated_cost', labelKey: 'lgrEstimatedCost', money: true },
      { key: 'actual_cost', labelKey: 'lgrActualCost', money: true },
    ]);
    expect(TRIP_REGISTER_REPORT.totalsNoteKey).toBe(
      'lgrTotalsExcludeCancelled',
    );
  });
});
