import {
  vehicleUtilisationRows,
  vehicleUtilisationTotals,
} from './vehicle-utilisation.metrics';

/** Logistics Phase 7, Vehicle Utilisation: trips, km, days on the road and in the workshop per truck. */
describe('vehicleUtilisationRows', () => {
  const range = { from: '2026-12-01', to: '2026-12-31' };
  const truck = (id: string, over: Record<string, string> = {}) => ({
    vehicle_id: id,
    registration_no: `REG-${id}`,
    ownership: 'OWN',
    vehicle_type: 'LIVESTOCK',
    ...over,
  });
  const trip = (id: string, over: Record<string, unknown> = {}) => ({
    vehicle_id: 'v1',
    status: 'RETURNED',
    actual_departure: '2026-12-02 08:00:00',
    planned_departure: '2026-12-02 06:00:00',
    returned_at: '2026-12-04 17:00:00',
    actual_arrival: '2026-12-03 12:00:00',
    distance_km: 100,
    ...over,
    trip_id: id,
  });
  const order = (over: Record<string, unknown> = {}) => ({
    vehicle_id: 'v1',
    status: 'COMPLETED',
    started_at: '2026-12-10 08:00:00',
    planned_start: '2026-12-09',
    completion_date: '2026-12-12',
    planned_end: '2026-12-11',
    ...over,
  });
  const run = (
    trips: any[] = [],
    orders: any[] = [],
    filter = {},
    trucks = [truck('v1')],
  ) => vehicleUtilisationRows(trucks, trips, orders, range, filter);

  it('counts a trip that departed, from its departure day to the day it returned', () => {
    const [r] = run([trip('t1')]);
    expect(r).toMatchObject({
      vehicle_id: 'v1',
      trips: 1,
      km: 100,
      days_on_road: 3,
      days_in_maintenance: 0,
    });
    expect(r.utilisation_pct).toBe(9.68);
  });

  it('falls back to the arrival day when the trip has not returned', () => {
    expect(run([trip('t1', { returned_at: null })])[0].days_on_road).toBe(2);
  });

  it('leaves out cancelled trips and trips that never departed', () => {
    const [r] = run([
      trip('t1', { status: 'CANCELLED' }),
      trip('t2', { actual_departure: null }),
      trip('t3', { status: 'PLANNED', actual_departure: null }),
    ]);
    expect(r).toMatchObject({
      trips: 0,
      km: 0,
      days_on_road: 0,
      utilisation_pct: 0,
    });
  });

  it('clips a trip running past the end of the range', () => {
    const [r] = run([
      trip('t1', {
        actual_departure: '2026-12-29 08:00:00',
        returned_at: '2027-01-05 10:00:00',
      }),
    ]);
    expect(r.days_on_road).toBe(3);
  });

  it('clips a trip that began before the range', () => {
    const [r] = run([
      trip('t1', {
        actual_departure: '2026-11-29 08:00:00',
        returned_at: '2026-12-02 10:00:00',
      }),
    ]);
    expect(r.days_on_road).toBe(2);
  });

  it('counts a trip and its km by the day it departed, but its road days by every day it was out inside the range', () => {
    // Left on 29 Nov, back on 2 Dec: the trip belongs to November, but the truck was on the road on 1 and 2 Dec.
    const [r] = run([
      trip('t1', {
        actual_departure: '2026-11-29 08:00:00',
        returned_at: '2026-12-02 10:00:00',
        distance_km: null,
      }),
    ]);
    expect(r).toMatchObject({
      trips: 0,
      km: 0,
      days_on_road: 2,
      days_in_maintenance: 0,
    });
    expect(r.utilisation_pct).toBe(6.45);
  });

  it('does not count a trip that departed after the range, nor its days', () => {
    const [r] = run([
      trip('t1', {
        actual_departure: '2027-01-02 08:00:00',
        returned_at: '2027-01-04 10:00:00',
      }),
    ]);
    expect(r).toMatchObject({ trips: 0, km: 0, days_on_road: 0 });
  });

  it('adds the days of a trip from before the range to those of a trip inside it, once per day', () => {
    const [r] = run([
      trip('t1', {
        actual_departure: '2026-11-29 08:00:00',
        returned_at: '2026-12-02 10:00:00',
      }),
      trip('t2', {
        actual_departure: '2026-12-02 12:00:00',
        returned_at: '2026-12-03 10:00:00',
      }),
    ]);
    expect(r).toMatchObject({ trips: 1, km: 100, days_on_road: 3 });
  });

  it('counts the days as a set of dates: overlapping trips never count a day twice, and never pass 100 percent', () => {
    const [r] = run([
      trip('t1', {
        actual_departure: '2026-12-01 08:00:00',
        returned_at: '2026-12-31 10:00:00',
      }),
      trip('t2', {
        actual_departure: '2026-12-05 08:00:00',
        returned_at: '2026-12-20 10:00:00',
      }),
    ]);
    expect(r.days_on_road).toBe(31);
    expect(r.utilisation_pct).toBe(100);
    expect(r.trips).toBe(2);
  });

  it('sums the km of the counted trips', () => {
    expect(
      run([
        trip('t1', { distance_km: 120.5 }),
        trip('t2', { distance_km: 80 }),
      ])[0].km,
    ).toBe(200.5);
  });

  it('shows null km when a counted trip has no distance, and ignores a trip not counted', () => {
    expect(
      run([trip('t1'), trip('t2', { distance_km: null })])[0].km,
    ).toBeNull();
    expect(
      run([
        trip('t1'),
        trip('t2', { distance_km: null, status: 'CANCELLED' }),
      ])[0].km,
    ).toBe(100);
  });

  it('counts a started work order from its start to its completion date', () => {
    expect(run([], [order()])[0].days_in_maintenance).toBe(3);
  });

  it('uses the planned dates when the order has not started or completed', () => {
    expect(
      run(
        [],
        [
          order({
            status: 'IN_PROGRESS',
            started_at: null,
            completion_date: null,
          }),
        ],
      )[0].days_in_maintenance,
    ).toBe(3);
    expect(
      run(
        [],
        [
          order({
            status: 'SCHEDULED',
            started_at: null,
            completion_date: null,
            planned_start: '2026-12-20',
            planned_end: '2026-12-22',
          }),
        ],
      )[0].days_in_maintenance,
    ).toBe(3);
  });

  it('clips a work order to the range', () => {
    expect(
      run(
        [],
        [
          order({
            started_at: '2026-11-28 08:00:00',
            completion_date: '2026-12-02',
          }),
        ],
      )[0].days_in_maintenance,
    ).toBe(2);
    expect(
      run(
        [],
        [
          order({
            started_at: '2026-12-30 08:00:00',
            completion_date: '2027-01-10',
          }),
        ],
      )[0].days_in_maintenance,
    ).toBe(2);
  });

  it('does not count a cancelled work order', () => {
    expect(
      run([], [order({ status: 'CANCELLED' })])[0].days_in_maintenance,
    ).toBe(0);
  });

  it('counts the days of a work order once even when two orders overlap', () => {
    const [r] = run(
      [],
      [
        order(),
        order({
          started_at: '2026-12-11 08:00:00',
          completion_date: '2026-12-14',
        }),
      ],
    );
    expect(r.days_in_maintenance).toBe(5);
  });

  it('shows a truck with no activity as zeros', () => {
    expect(run()).toEqual([
      {
        vehicle_id: 'v1',
        registration_no: 'REG-v1',
        trips: 0,
        km: 0,
        days_on_road: 0,
        days_in_maintenance: 0,
        utilisation_pct: 0,
      },
    ]);
  });

  it('keeps each truck to its own trips and orders, and sorts by registration', () => {
    const rows = run(
      [trip('t1', { vehicle_id: 'v2' })],
      [order({ vehicle_id: 'v2' })],
      {},
      [truck('v2'), truck('v1')],
    );
    expect(
      rows.map((r) => [r.vehicle_id, r.trips, r.days_in_maintenance]),
    ).toEqual([
      ['v1', 0, 0],
      ['v2', 1, 3],
    ]);
  });

  it('filters by truck, ownership and vehicle type', () => {
    const trucks = [
      truck('v1'),
      truck('v2', { ownership: 'HIRED' }),
      truck('v3', { vehicle_type: 'BULK_FEED' }),
    ];
    expect(
      run([], [], { truckId: 'v2' }, trucks).map((r) => r.vehicle_id),
    ).toEqual(['v2']);
    expect(
      run([], [], { ownership: 'HIRED' }, trucks).map((r) => r.vehicle_id),
    ).toEqual(['v2']);
    expect(
      run([], [], { vehicleType: 'BULK_FEED' }, trucks).map(
        (r) => r.vehicle_id,
      ),
    ).toEqual(['v3']);
  });
});

describe('vehicleUtilisationTotals', () => {
  it('adds the counts, adds the known km and counts the trucks whose km is unknown as left out', () => {
    const base = { registration_no: 'x', utilisation_pct: 0 };
    expect(
      vehicleUtilisationTotals([
        {
          ...base,
          vehicle_id: 'a',
          trips: 2,
          km: 100,
          days_on_road: 3,
          days_in_maintenance: 1,
        },
        {
          ...base,
          vehicle_id: 'b',
          trips: 1,
          km: null,
          days_on_road: 2,
          days_in_maintenance: 0,
        },
      ]),
    ).toEqual({
      trips: 3,
      km: 100,
      days_on_road: 5,
      days_in_maintenance: 1,
      left_out: 1,
    });
  });
  it('is zero, not null, for no trucks', () => {
    expect(vehicleUtilisationTotals([])).toEqual({
      trips: 0,
      km: 0,
      days_on_road: 0,
      days_in_maintenance: 0,
      left_out: 0,
    });
  });
});
