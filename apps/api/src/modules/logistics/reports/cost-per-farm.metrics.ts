import { COST_TYPES } from '../trip-cost.rules';
import { shareByWeight } from '../trip.rules';

/** The name of the part of a trip that goes to a place that is no farm (or cannot be placed on one). */
export const NO_FARM = 'No farm';

/** A trip as the Cost per Farm loader reads it. */
export type CostPerFarmTrip = {
  trip_id: string;
  status: string;
  costs_submitted_at: string | null;
  /** The trip's actual cost (non-estimate lines) per cost type. */
  actual_by_type: { cost_type: string; amount: number }[];
  /** The trip's farm shares (the farm of each line's Transfer Order); a null farm is a place that is no farm. */
  shares: {
    farm_id: string | null;
    farm_name: string | null;
    share_pct: number;
    weight_kg: number | null;
  }[];
  /** The trip's vouchers that Finance has (submitted or posted), as positive amounts, by farm. */
  vouchers: {
    farm_id: string | null;
    farm_name?: string | null;
    amount: number;
  }[];
};

/** One farm and cost type: cost only (trips and weight are on the farm's subtotal). */
export type CostPerFarmRow = {
  farm_id: string | null;
  farm_name: string;
  cost_type: string;
  amount: number;
  draft: boolean;
};

/** One farm: its cost, and its trips and weight shipped counted once. `amount` is null when no cost is recorded yet. */
export type FarmSubtotal = {
  farm_id: string | null;
  farm_name: string;
  amount: number | null;
  trips: number;
  weight_kg: number | null;
  draft: boolean;
};

export type CostPerFarmTotals = {
  amount: number | null;
  trips: number;
  weight_kg: number | null;
};

type Farm = {
  farm_id: string | null;
  farm_name: string;
  byType: Map<string, { cents: number; draft: boolean }>;
  trips: Set<string>;
  /** Weight in hundredths of a kg; null until a known weight is added. */
  weight: number | null;
};

const keyOf = (farmId: string | null) => farmId ?? '';
const typeOrder = (t: string) => {
  const i = (COST_TYPES as readonly string[]).indexOf(t);
  return i < 0 ? COST_TYPES.length : i;
};

/**
 * Cost per Farm (spec "Our calls"): one row per farm and cost type carrying cost only; trips and weight once per farm on
 * its subtotal, so totals never count them twice. A submitted trip's farm amounts are its vouchers (what Finance sees),
 * spread over its cost types; any other trip's cost types are each split over its farm shares by `share_pct`, cents-exact
 * (`shareByWeight`, as `submitCosts`), and marked draft. A submitted trip with no voucher falls back to the split (draft).
 * Shares summing to 0, or none, send the whole trip to "No farm" with a null weight. Cancelled trips are left out.
 */
export function costPerFarmRows(
  trips: CostPerFarmTrip[],
  filter: { farmId?: string; costType?: string },
): {
  rows: CostPerFarmRow[];
  farms: FarmSubtotal[];
  totals: CostPerFarmTotals;
  left_out: number;
} {
  const farms = new Map<string, Farm>();
  const tripsCounted = new Set<string>();
  let leftOut = 0;
  const farmOf = (
    farmId: string | null,
    name: string | null | undefined,
  ): Farm => {
    const key = keyOf(farmId);
    let f = farms.get(key);
    if (!f) {
      // A farm whose name cannot be read keeps an empty name (shown as N/A), never "No farm".
      f = {
        farm_id: farmId,
        farm_name: farmId ? (name ?? '') : NO_FARM,
        byType: new Map(),
        trips: new Set(),
        weight: null,
      };
      farms.set(key, f);
    } else if (farmId && name && !f.farm_name) f.farm_name = name;
    return f;
  };
  const wanted = (farmId: string | null) =>
    !filter.farmId || farmId === filter.farmId;

  for (const t of trips) {
    if (t.status === 'CANCELLED') continue;

    // Where the trip shipped: its shares grouped by farm; none with a positive share means "No farm", weight unknown.
    const positive = t.shares.filter((s) => Number(s.share_pct) > 0);
    // `weight` is null when any part of the farm's load has no weight: the farm's weight for this trip is then unknown.
    const shipped = new Map<
      string,
      {
        farm_id: string | null;
        farm_name: string | null;
        pct: number;
        weight: number | null;
      }
    >();
    if (positive.length) {
      for (const s of positive) {
        const k = keyOf(s.farm_id);
        const seen = shipped.get(k);
        const w =
          s.weight_kg === null || s.weight_kg === undefined
            ? null
            : Number(s.weight_kg);
        const known = w !== null && Number.isFinite(w) ? w : null;
        if (!seen)
          shipped.set(k, {
            farm_id: s.farm_id,
            farm_name: s.farm_name,
            pct: Number(s.share_pct),
            weight: known,
          });
        else {
          seen.pct += Number(s.share_pct);
          seen.weight =
            seen.weight === null || known === null ? null : seen.weight + known;
        }
      }
    } else {
      shipped.set('', { farm_id: null, farm_name: null, pct: 1, weight: null });
    }
    const parts = [...shipped.values()];

    // The trip's cost parts: farm, cost type, cents, draft.
    const costParts: {
      farm_id: string | null;
      farm_name: string | null;
      cost_type: string;
      cents: number;
      draft: boolean;
    }[] = [];
    const types = t.actual_by_type.filter((c) =>
      Number.isFinite(Number(c.amount)),
    );
    if (t.costs_submitted_at && t.vouchers.length) {
      const byFarm = new Map<
        string,
        { farm_id: string | null; farm_name: string | null; amount: number }
      >();
      for (const v of t.vouchers) {
        const k = keyOf(v.farm_id);
        const e = byFarm.get(k) ?? {
          farm_id: v.farm_id,
          farm_name: v.farm_name ?? shipped.get(k)?.farm_name ?? null,
          amount: 0,
        };
        e.amount = Math.round((e.amount + Number(v.amount)) * 100) / 100;
        byFarm.set(k, e);
      }
      const weights = types.map((c) => Number(c.amount));
      const anyWeight = weights.some((w) => w > 0);
      for (const f of byFarm.values()) {
        if (!anyWeight) {
          // Vouchers but no cost line to name the type (a data oddity): the amount is still the farm's.
          costParts.push({
            farm_id: f.farm_id,
            farm_name: f.farm_name,
            cost_type: 'OTHER',
            cents: Math.round(f.amount * 100),
            draft: false,
          });
          continue;
        }
        shareByWeight(f.amount, weights).forEach((amount, i) =>
          costParts.push({
            farm_id: f.farm_id,
            farm_name: f.farm_name,
            cost_type: types[i].cost_type,
            cents: Math.round(amount * 100),
            draft: false,
          }),
        );
      }
    } else {
      for (const c of types) {
        shareByWeight(
          Number(c.amount),
          parts.map((p) => p.pct),
        ).forEach((amount, i) =>
          costParts.push({
            farm_id: parts[i].farm_id,
            farm_name: parts[i].farm_name,
            cost_type: c.cost_type,
            cents: Math.round(amount * 100),
            draft: true,
          }),
        );
      }
    }

    const kept = costParts.filter(
      (p) =>
        wanted(p.farm_id) &&
        (!filter.costType || p.cost_type === filter.costType),
    );
    for (const p of kept) {
      const f = farmOf(p.farm_id, p.farm_name);
      const e = f.byType.get(p.cost_type) ?? { cents: 0, draft: false };
      e.cents += p.cents;
      e.draft = e.draft || p.draft;
      f.byType.set(p.cost_type, e);
    }

    // The farms this trip counts for: with a cost-type filter, those that carry that type; else every farm it reached.
    const counted = new Map<
      string,
      { farm_id: string | null; farm_name: string | null }
    >();
    for (const p of kept) counted.set(keyOf(p.farm_id), p);
    if (!filter.costType)
      for (const p of parts)
        if (wanted(p.farm_id)) counted.set(keyOf(p.farm_id), p);
    for (const [k, c] of counted) {
      const f = farmOf(c.farm_id, c.farm_name);
      if (f.trips.has(t.trip_id)) continue;
      f.trips.add(t.trip_id);
      tripsCounted.add(t.trip_id);
      const w = shipped.get(k)?.weight;
      // Not shipped there by share (a voucher only) or an unknown weight: left out of the weight figures.
      if (w === undefined || w === null) leftOut += 1;
      else f.weight = (f.weight ?? 0) + Math.round(w * 100);
    }
  }

  const ordered = [...farms.values()].sort(
    (a, b) =>
      (a.farm_id === null ? 1 : 0) - (b.farm_id === null ? 1 : 0) ||
      a.farm_name.localeCompare(b.farm_name),
  );
  const rows: CostPerFarmRow[] = [];
  const subtotals: FarmSubtotal[] = [];
  for (const f of ordered) {
    const types = [...f.byType.entries()].sort(
      ([a], [b]) => typeOrder(a) - typeOrder(b) || a.localeCompare(b),
    );
    let cents = 0;
    let draft = false;
    for (const [cost_type, e] of types) {
      rows.push({
        farm_id: f.farm_id,
        farm_name: f.farm_name,
        cost_type,
        amount: e.cents / 100,
        draft: e.draft,
      });
      cents += e.cents;
      draft = draft || e.draft;
    }
    subtotals.push({
      farm_id: f.farm_id,
      farm_name: f.farm_name,
      amount: types.length ? cents / 100 : null,
      trips: f.trips.size,
      weight_kg: f.weight === null ? null : f.weight / 100,
      draft,
    });
  }
  const withAmount = subtotals.filter((s) => s.amount !== null);
  const withWeight = subtotals.filter((s) => s.weight_kg !== null);
  const totals: CostPerFarmTotals = {
    amount: withAmount.length
      ? withAmount.reduce(
          (a, s) => a + Math.round((s.amount as number) * 100),
          0,
        ) / 100
      : null,
    // A trip split over two farms is one trip here.
    trips: tripsCounted.size,
    weight_kg: withWeight.length
      ? withWeight.reduce(
          (a, s) => a + Math.round((s.weight_kg as number) * 100),
          0,
        ) / 100
      : null,
  };
  return { rows, farms: subtotals, totals, left_out: leftOut };
}

/**
 * A row of GET /reports/logistics/cost-per-farm: each farm's cost-type rows (`TYPE`, cost only) followed by its subtotal
 * (`FARM`, cost type null) carrying the farm's trips and weight once. Amounts are null when the base currency is unknown.
 */
export type CostPerFarmReportRow = {
  kind: 'TYPE' | 'FARM';
  farm_id: string | null;
  farm_name: string;
  cost_type: string | null;
  amount: number | null;
  draft: boolean;
  trips: number | null;
  weight_kg: number | null;
};
