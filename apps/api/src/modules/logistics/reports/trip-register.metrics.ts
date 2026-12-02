/** A trip as the Trip Register loader reads it: the trip's own columns, the names beside it and its actual cost. */
export type TripFact = {
  trip_id: string;
  trip_no: string;
  status: string;
  vehicle_id: string | null;
  driver_id: string | null;
  route_id: string | null;
  registration_no: string | null;
  driver_name: string | null;
  route_code: string | null;
  planned_departure: string | null;
  actual_departure: string | null;
  actual_arrival: string | null;
  load_value: number | null;
  load_unit: string | null;
  capacity_pct: number | null;
  estimated_cost: number | null;
  /** Sum of the trip's non-estimate cost lines; null when it has none. */
  actual_cost: number | null;
};

export type TripRegisterRow = {
  trip_id: string;
  trip_no: string;
  status: string;
  registration_no: string | null;
  driver_name: string | null;
  route_code: string | null;
  planned_departure: string | null;
  actual_departure: string | null;
  actual_arrival: string | null;
  load_value: number | null;
  load_unit: string | null;
  capacity_pct: number | null;
  estimated_cost: number | null;
  actual_cost: number | null;
  /** The calendar day that places the trip in the range: its actual departure day, else its planned departure day. */
  in_range_on: string;
};

const DAY = /^\d{4}-\d{2}-\d{2}/;
const dayOf = (v: string | null): string | null =>
  v && DAY.test(v) ? v.slice(0, 10) : null;
const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * The trips of the range, one row each. A trip is in the range by its actual departure day, else its planned departure
 * day (a trip with neither cannot be placed and is not listed). Cancelled trips are listed. Missing names and figures
 * stay null. Rows run by day in range, then departure time, then trip number.
 */
export function tripRegisterRows(
  trips: TripFact[],
  range: { from: string; to: string },
  filter: {
    truckId?: string;
    routeId?: string;
    status?: string;
    driverId?: string;
  },
): TripRegisterRow[] {
  const rows: (TripRegisterRow & { at: string })[] = [];
  for (const t of trips) {
    if (filter.truckId && t.vehicle_id !== filter.truckId) continue;
    if (filter.routeId && t.route_id !== filter.routeId) continue;
    if (filter.driverId && t.driver_id !== filter.driverId) continue;
    if (filter.status && t.status !== filter.status) continue;
    const actual = dayOf(t.actual_departure);
    const placed = actual ?? dayOf(t.planned_departure);
    if (placed === null || placed < range.from || placed > range.to) continue;
    rows.push({
      trip_id: t.trip_id,
      trip_no: t.trip_no,
      status: t.status,
      registration_no: t.registration_no,
      driver_name: t.driver_name,
      route_code: t.route_code,
      planned_departure: t.planned_departure,
      actual_departure: t.actual_departure,
      actual_arrival: t.actual_arrival,
      load_value: t.load_value,
      load_unit: t.load_unit,
      capacity_pct: t.capacity_pct,
      estimated_cost: t.estimated_cost,
      actual_cost: t.actual_cost,
      in_range_on: placed,
      at: actual ? t.actual_departure! : t.planned_departure!,
    });
  }
  rows.sort(
    (a, b) =>
      a.in_range_on.localeCompare(b.in_range_on) ||
      a.at.localeCompare(b.at) ||
      a.trip_no.localeCompare(b.trip_no),
  );
  return rows.map(({ at: _at, ...row }) => row);
}

/** Trips and money of the rows, cancelled trips left out; a money total is null when no counted trip has the figure. */
export function tripRegisterTotals(rows: TripRegisterRow[]): {
  trips: number;
  estimated_cost: number | null;
  actual_cost: number | null;
} {
  const counted = rows.filter((r) => r.status !== 'CANCELLED');
  const sum = (pick: (r: TripRegisterRow) => number | null) => {
    const values = counted.map(pick).filter((v): v is number => v !== null);
    return values.length ? round2(values.reduce((a, b) => a + b, 0)) : null;
  };
  return {
    trips: counted.length,
    estimated_cost: sum((r) => r.estimated_cost),
    actual_cost: sum((r) => r.actual_cost),
  };
}
