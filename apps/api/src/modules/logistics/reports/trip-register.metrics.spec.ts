import {
  tripRegisterRows,
  tripRegisterTotals,
  type TripFact,
} from './trip-register.metrics';

const RANGE = { from: '2026-12-01', to: '2026-12-31' };
const trip = (id: string, over: Partial<TripFact> = {}): TripFact => ({
  trip_id: id,
  trip_no: `TRP-${id}`,
  status: 'CLOSED',
  vehicle_id: 'v1',
  driver_id: 'd1',
  route_id: 'r1',
  registration_no: 'ABC 123',
  driver_name: 'Sam',
  route_code: 'R-1',
  planned_departure: '2026-12-05 08:00:00',
  actual_departure: null,
  actual_arrival: null,
  load_value: 10,
  load_unit: 'HEAD',
  capacity_pct: 80,
  estimated_cost: 100,
  actual_cost: 120,
  ...over,
});

describe('tripRegisterRows', () => {
  it('places a trip by its actual departure date, else its planned departure date', () => {
    const rows = tripRegisterRows(
      [
        trip('a', {
          planned_departure: '2026-11-20 08:00:00',
          actual_departure: '2026-12-03 09:00:00',
        }),
        trip('b', {
          planned_departure: '2026-12-09 08:00:00',
          actual_departure: null,
        }),
        trip('c', {
          planned_departure: '2026-12-09 08:00:00',
          actual_departure: '2027-01-02 09:00:00',
        }),
      ],
      RANGE,
      {},
    );
    expect(rows.map((r) => [r.trip_id, r.in_range_on])).toEqual([
      ['a', '2026-12-03'],
      ['b', '2026-12-09'],
    ]);
  });

  it('a trip departing 2026-12-01 23:59 is in a range starting 2026-12-01, not one ending 2026-11-30', () => {
    const t = trip('a', { actual_departure: '2026-12-01 23:59:00' });
    expect(
      tripRegisterRows([t], { from: '2026-12-01', to: '2026-12-01' }, {}),
    ).toHaveLength(1);
    expect(
      tripRegisterRows([t], { from: '2026-11-01', to: '2026-11-30' }, {}),
    ).toHaveLength(0);
  });

  it('leaves out a trip with no usable departure date', () => {
    const rows = tripRegisterRows(
      [
        trip('a', { planned_departure: null, actual_departure: null }),
        trip('b', { planned_departure: 'garbage' }),
      ],
      RANGE,
      {},
    );
    expect(rows).toEqual([]);
  });

  it('lists a cancelled trip but keeps it out of the totals', () => {
    const rows = tripRegisterRows(
      [
        trip('a'),
        trip('x', {
          status: 'CANCELLED',
          estimated_cost: 50,
          actual_cost: null,
        }),
      ],
      RANGE,
      {},
    );
    expect(rows.map((r) => r.status).sort()).toEqual(['CANCELLED', 'CLOSED']);
    expect(tripRegisterTotals(rows)).toEqual({
      trips: 1,
      estimated_cost: 100,
      actual_cost: 120,
    });
  });

  it('totals are null, not 0, when no counted trip has the figure', () => {
    const rows = tripRegisterRows(
      [trip('a', { estimated_cost: null, actual_cost: null })],
      RANGE,
      {},
    );
    expect(tripRegisterTotals(rows)).toEqual({
      trips: 1,
      estimated_cost: null,
      actual_cost: null,
    });
    expect(tripRegisterTotals([])).toEqual({
      trips: 0,
      estimated_cost: null,
      actual_cost: null,
    });
  });

  it('adds the costs of the counted trips that have them', () => {
    const rows = tripRegisterRows(
      [
        trip('a', { estimated_cost: 10.1, actual_cost: null }),
        trip('b', { estimated_cost: 20.2, actual_cost: 5 }),
      ],
      RANGE,
      {},
    );
    expect(tripRegisterTotals(rows)).toEqual({
      trips: 2,
      estimated_cost: 30.3,
      actual_cost: 5,
    });
  });

  it('keeps null names for a trip with no truck, driver or route, and null actual cost', () => {
    const [r] = tripRegisterRows(
      [
        trip('a', {
          registration_no: null,
          driver_name: null,
          route_code: null,
          actual_cost: null,
        }),
      ],
      RANGE,
      {},
    );
    expect(r).toMatchObject({
      registration_no: null,
      driver_name: null,
      route_code: null,
      actual_cost: null,
    });
  });

  it('filters by status, truck, route and driver', () => {
    const facts = [
      trip('a', {
        status: 'PLANNED',
        vehicle_id: 'v1',
        route_id: 'r1',
        driver_id: 'd1',
      }),
      trip('b', {
        status: 'CLOSED',
        vehicle_id: 'v2',
        route_id: 'r2',
        driver_id: 'd2',
      }),
    ];
    const ids = (f: object) =>
      tripRegisterRows(facts, RANGE, f).map((r) => r.trip_id);
    expect(ids({ status: 'PLANNED' })).toEqual(['a']);
    expect(ids({ truckId: 'v2' })).toEqual(['b']);
    expect(ids({ routeId: 'r1' })).toEqual(['a']);
    expect(ids({ driverId: 'd2' })).toEqual(['b']);
    expect(ids({ truckId: 'v1', driverId: 'd2' })).toEqual([]);
  });

  it('orders by the day in range, then departure time, then trip number', () => {
    const rows = tripRegisterRows(
      [
        trip('c', { planned_departure: '2026-12-05 10:00:00' }),
        trip('b', { planned_departure: '2026-12-05 08:00:00' }),
        trip('a', { planned_departure: '2026-12-02 23:00:00' }),
      ],
      RANGE,
      {},
    );
    expect(rows.map((r) => r.trip_id)).toEqual(['a', 'b', 'c']);
  });

  it('carries the trip figures through unchanged', () => {
    const [r] = tripRegisterRows(
      [
        trip('a', {
          actual_arrival: '2026-12-05 12:00:00',
          actual_departure: '2026-12-05 09:00:00',
        }),
      ],
      RANGE,
      {},
    );
    expect(r).toMatchObject({
      trip_no: 'TRP-a',
      load_value: 10,
      load_unit: 'HEAD',
      capacity_pct: 80,
      estimated_cost: 100,
      actual_cost: 120,
      actual_departure: '2026-12-05 09:00:00',
      actual_arrival: '2026-12-05 12:00:00',
    });
  });
});
