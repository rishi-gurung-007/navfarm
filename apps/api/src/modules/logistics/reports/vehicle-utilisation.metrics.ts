import { clipDays } from './report-common';

export type UtilisationVehicle = {
  vehicle_id: string;
  registration_no: string;
  ownership: string;
  vehicle_type: string;
};

export type UtilisationTrip = {
  vehicle_id: string | null;
  status: string;
  actual_departure: string | null;
  planned_departure: string | null;
  returned_at: string | null;
  actual_arrival: string | null;
  /** The trip's route distance; null when the trip has no route or the route has none. */
  distance_km: number | null;
};

export type UtilisationWorkOrder = {
  vehicle_id: string;
  status: string;
  started_at: string | null;
  planned_start: string | null;
  completion_date: string | null;
  planned_end: string | null;
};

export type VehicleUtilisationRow = {
  vehicle_id: string;
  registration_no: string;
  trips: number;
  /** Sum of the counted trips' distances; null when any counted trip has none. */
  km: number | null;
  days_on_road: number;
  days_in_maintenance: number;
  utilisation_pct: number | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}/;
const dayOf = (v: string | null | undefined): string | null =>
  v && DAY.test(v) ? v.slice(0, 10) : null;
const round2 = (x: number) => Math.round(x * 100) / 100;
const DAY_MS = 86_400_000;

/**
 * The calendar days of [start,end] inside [from,to], added to `into`. A missing or reversed end counts the start day
 * only (the end is not known); a missing start counts nothing.
 */
function addDays(
  into: Set<string>,
  start: string | null,
  end: string | null,
  from: string,
  to: string,
): void {
  if (start === null) return;
  const last = end !== null && end >= start ? end : start;
  const lo = start > from ? start : from;
  const hi = last < to ? last : to;
  if (hi < lo) return;
  const n = clipDays(lo, hi, lo, hi);
  if (n === null) return;
  const t0 = Date.parse(`${lo}T00:00:00Z`);
  for (let i = 0; i < n; i++)
    into.add(new Date(t0 + i * DAY_MS).toISOString().slice(0, 10));
}

/**
 * One row per truck. A trip counts (with its km) when it departed inside the range and is not cancelled; its days on the
 * road run from the departure day to the day it returned, else arrived, and count even when it left before the range. A work order that is not cancelled counts from the day it
 * started, else its planned start, to its completion date, else its planned end. Days are sets of dates, clipped to the
 * range, so overlaps never count a day twice. A truck with no activity shows zeros.
 */
export function vehicleUtilisationRows(
  vehicles: UtilisationVehicle[],
  trips: UtilisationTrip[],
  workOrders: UtilisationWorkOrder[],
  range: { from: string; to: string },
  filter: { truckId?: string; ownership?: string; vehicleType?: string },
): VehicleUtilisationRow[] {
  const rangeDays = clipDays(range.from, range.to, range.from, range.to) ?? 0;
  const rows: VehicleUtilisationRow[] = [];
  for (const v of vehicles) {
    if (filter.truckId && v.vehicle_id !== filter.truckId) continue;
    if (filter.ownership && v.ownership !== filter.ownership) continue;
    if (filter.vehicleType && v.vehicle_type !== filter.vehicleType) continue;

    const road = new Set<string>();
    let count = 0;
    let km: number | null = 0;
    for (const t of trips) {
      if (t.vehicle_id !== v.vehicle_id || t.status === 'CANCELLED') continue;
      const out = dayOf(t.actual_departure);
      if (out === null) continue;
      // The trip and its km belong to the day it departed; the days it was on the road count wherever they fall in the range.
      if (out >= range.from && out <= range.to) {
        count += 1;
        km = km === null || t.distance_km === null ? null : km + t.distance_km;
      }
      addDays(
        road,
        out,
        dayOf(t.returned_at) ?? dayOf(t.actual_arrival),
        range.from,
        range.to,
      );
    }

    const shop = new Set<string>();
    for (const w of workOrders) {
      if (w.vehicle_id !== v.vehicle_id || w.status === 'CANCELLED') continue;
      addDays(
        shop,
        dayOf(w.started_at) ?? dayOf(w.planned_start),
        dayOf(w.completion_date) ?? dayOf(w.planned_end),
        range.from,
        range.to,
      );
    }

    rows.push({
      vehicle_id: v.vehicle_id,
      registration_no: v.registration_no,
      trips: count,
      km: km === null ? null : round2(km),
      days_on_road: road.size,
      days_in_maintenance: shop.size,
      utilisation_pct:
        rangeDays > 0
          ? Math.min(100, round2((road.size / rangeDays) * 100))
          : null,
    });
  }
  return rows.sort((a, b) =>
    a.registration_no.localeCompare(b.registration_no),
  );
}

/** Sums of the rows; a truck with an unknown km adds nothing to km and is counted in `left_out`. */
export function vehicleUtilisationTotals(rows: VehicleUtilisationRow[]) {
  return {
    trips: rows.reduce((a, r) => a + r.trips, 0),
    km: round2(rows.reduce((a, r) => a + (r.km ?? 0), 0)),
    days_on_road: rows.reduce((a, r) => a + r.days_on_road, 0),
    days_in_maintenance: rows.reduce((a, r) => a + r.days_in_maintenance, 0),
    left_out: rows.filter((r) => r.km === null).length,
  };
}
