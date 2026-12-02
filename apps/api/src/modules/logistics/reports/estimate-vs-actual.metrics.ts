/** A trip as the Estimate vs Actual loader reads it: its estimate, its actual cost (sum of non-estimate lines) and its state. */
export type EstimateVsActualFact = {
  trip_id: string;
  trip_no: string;
  status: string;
  registration_no: string | null;
  route_code: string | null;
  estimated_cost: number | null;
  /** Null when the trip has no cost line yet (which is not 0). */
  actual_cost: number | null;
  costs_submitted_at: string | null;
};

export type EstimateVsActualRow = {
  trip_id: string;
  trip_no: string;
  status: string;
  registration_no: string | null;
  route_code: string | null;
  estimated_cost: number | null;
  actual_cost: number | null;
  /** actual - estimate; null when either is missing. */
  variance: number | null;
  /** variance / estimate * 100, 2 decimals; null when the estimate is missing or 0, or the variance is. */
  variance_pct: number | null;
  /** abs(variance_pct) is more than the company's limit; never true when there is no limit. */
  over_threshold: boolean;
  /** The trip's costs have not been submitted yet. */
  draft: boolean;
};

export type EstimateVsActualTotals = {
  estimated: number | null;
  actual: number | null;
  variance: number | null;
  variance_pct: number | null;
  threshold_pct: number | null;
  left_out: number;
};

const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * One row per trip, in the order given (the loader orders them). Cancelled trips are not listed. The percent matches
 * `variancePct` of the cost screen (trip-cost.rules.ts): an estimate of 0 or none gives null, never Infinity.
 */
export function estimateVsActualRows(
  trips: EstimateVsActualFact[],
  thresholdPct: number | null,
): EstimateVsActualRow[] {
  return trips
    .filter((t) => t.status !== 'CANCELLED')
    .map((t) => {
      const variance =
        t.estimated_cost !== null && t.actual_cost !== null
          ? round2(t.actual_cost - t.estimated_cost)
          : null;
      const pct =
        variance !== null && t.estimated_cost
          ? round2((variance / t.estimated_cost) * 100)
          : null;
      return {
        trip_id: t.trip_id,
        trip_no: t.trip_no,
        status: t.status,
        registration_no: t.registration_no,
        route_code: t.route_code,
        estimated_cost: t.estimated_cost,
        actual_cost: t.actual_cost,
        variance,
        variance_pct: pct,
        over_threshold:
          thresholdPct !== null && pct !== null && Math.abs(pct) > thresholdPct,
        draft: t.costs_submitted_at === null,
      };
    });
}

/**
 * Totals of the trips that have both figures (so variance is always actual minus estimated); the rest are `left_out`.
 * The percent comes from the totals, not from the rows. Null, not 0, when no trip is counted.
 */
export function estimateVsActualTotals(
  rows: EstimateVsActualRow[],
  thresholdPct: number | null,
): EstimateVsActualTotals {
  const counted = rows.filter(
    (r) => r.estimated_cost !== null && r.actual_cost !== null,
  );
  const left_out = rows.length - counted.length;
  if (!counted.length)
    return {
      estimated: null,
      actual: null,
      variance: null,
      variance_pct: null,
      threshold_pct: thresholdPct,
      left_out,
    };
  const estimated = round2(
    counted.reduce((a, r) => a + (r.estimated_cost as number), 0),
  );
  const actual = round2(
    counted.reduce((a, r) => a + (r.actual_cost as number), 0),
  );
  const variance = round2(actual - estimated);
  return {
    estimated,
    actual,
    variance,
    variance_pct: estimated ? round2((variance / estimated) * 100) : null,
    threshold_pct: thresholdPct,
    left_out,
  };
}
