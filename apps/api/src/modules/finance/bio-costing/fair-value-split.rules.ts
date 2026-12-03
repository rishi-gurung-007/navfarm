/**
 * Why a fair value adjustment is what it is (fair value review, gap D). IAS 41.51 encourages splitting the change in fair value into a physical part and a price
 * part, and Triple C's own workbook ("FV Split Analysis Mth") does it every month: CDM movement x price, price movement x CDM, and cost movement. Pure: the
 * report loads each fair value posting and its previous valuation, and this decides the split.
 *
 * For one subject (an animal, or a weaner or grower lot) valued at `fair_value_now`, where Q is head x priced (CDM) weight and p the price per kg net of costs to sell:
 *
 *   adjustment posted              = fair value now - carrying value before
 *   weight and head (physical)     = (Q now - Q before) x p before
 *   price                          = (p now - p before) x Q now
 *   cost added and exits           = fair value before - carrying value before   (feed and other cost capitalised since, less deaths and sales)
 *
 * The three add up to the adjustment exactly. The first valuation of a subject has no "before": all of it is the move from cost to fair value. A valuation that
 * no rate explains (a manual revaluation typed per head) keeps its fair value change whole as "not split", so the total still ties.
 */
import { pricedWeightKg, type FairValueRate } from './bio-costing.engine';

export interface FairValueMeasure {
  /** Head x priced (CDM) weight, kg. */
  quantity_kg: number;
  /** Price per kg net of costs to sell. */
  net_price_per_kg: number;
  /** The head measured (1 for an animal). */
  head?: number;
}

export interface FairValueSplitInput {
  /** The gain (+) or loss (-) posted. */
  adjustment: number;
  /** What the subject was valued at by this posting. */
  fair_value_now: number;
  /** How that value was measured, where a rate explains it. */
  now: FairValueMeasure | null;
  /** The previous valuation of the same subject; null for its first. */
  before: { fair_value: number; measure: FairValueMeasure | null } | null;
}

export interface FairValueSplit {
  /** Growth in weight and change in head count, at the previous price. */
  weight_and_head: number;
  /** Change in the price per kg, on the current weight. */
  price: number;
  /** Cost capitalised since the previous valuation, less what left (deaths, sales), reversed out of the gain. */
  cost_and_exits: number;
  /** The first valuation of a subject: from its cost to its fair value. */
  first_valuation: number;
  /** A fair value change no rate explains. */
  not_split: number;
}

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const TOL = 0.01;

/** Head x priced weight and the net price, for a rate. */
export function measureOf(rate: FairValueRate, head: number): FairValueMeasure {
  return {
    quantity_kg: head * pricedWeightKg(rate),
    net_price_per_kg:
      Number(rate.price_per_kg) * (1 - (rate.costs_to_sell_pct ?? 0) / 100),
    head,
  };
}

/**
 * A measure explains a value only when it multiplies out to it (a manual revaluation, or a rate changed by hand, does not). A lot's value is read back as head x its
 * fair value per head, which is stored to 4 decimals, so it can be off by half of 0.0001 a head: on a lot of 800 that is 0.04, and with the cent alone allowed most
 * large lots fell to "not split".
 */
const explains = (
  m: FairValueMeasure | null,
  value: number,
): m is FairValueMeasure =>
  !!m &&
  Math.abs(m.quantity_kg * m.net_price_per_kg - value) <=
    TOL + Math.abs(m.head ?? 0) * 0.00005;

export function splitFairValue(i: FairValueSplitInput): FairValueSplit {
  const zero: FairValueSplit = {
    weight_and_head: 0,
    price: 0,
    cost_and_exits: 0,
    first_valuation: 0,
    not_split: 0,
  };
  if (!i.before) return { ...zero, first_valuation: r4(i.adjustment) };

  const carryingBefore = i.fair_value_now - i.adjustment;
  const costAndExits = r4(i.before.fair_value - carryingBefore);
  // What is left after the cost and exits is the change in fair value itself; computing it as a remainder keeps the parts summing to the posting to the cent.
  const fairValueChange = r4(i.adjustment - costAndExits);
  if (
    !explains(i.now, i.fair_value_now) ||
    !explains(i.before.measure, i.before.fair_value)
  ) {
    return {
      ...zero,
      cost_and_exits: costAndExits,
      not_split: fairValueChange,
    };
  }
  const weightAndHead = r4(
    (i.now.quantity_kg - i.before.measure.quantity_kg) *
      i.before.measure.net_price_per_kg,
  );
  return {
    ...zero,
    cost_and_exits: costAndExits,
    weight_and_head: weightAndHead,
    price: r4(fairValueChange - weightAndHead),
  };
}

/** Adds splits together, rounded. */
export function sumSplits(parts: FairValueSplit[]): FairValueSplit {
  const out: FairValueSplit = {
    weight_and_head: 0,
    price: 0,
    cost_and_exits: 0,
    first_valuation: 0,
    not_split: 0,
  };
  for (const p of parts)
    for (const k of Object.keys(out) as Array<keyof FairValueSplit>)
      out[k] += p[k];
  for (const k of Object.keys(out) as Array<keyof FairValueSplit>)
    out[k] = r4(out[k]);
  return out;
}
