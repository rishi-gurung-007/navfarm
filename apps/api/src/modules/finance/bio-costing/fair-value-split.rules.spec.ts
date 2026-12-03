import { measureOf, splitFairValue, sumSplits } from './fair-value-split.rules';

const rate = (w: number, p: number, extra: Record<string, unknown> = {}) => ({
  expected_weight_kg: w,
  price_per_kg: p,
  costs_to_sell_pct: null,
  ...extra,
});

describe("splitFairValue (gap D: the client's FV Split Analysis, IAS 41.51)", () => {
  // A Porta grower lot: last month 100 head x 60 kg x 2.00 = 12,000. Since then 900 of feed was capitalised and 5 pigs died at 120 each,
  // so it was carried at 12,300. This month 95 head x 66 kg x 2.10 = 13,167, a gain of 867.
  const before = { fair_value: 12000, measure: measureOf(rate(60, 2), 100) };
  const now = measureOf(rate(66, 2.1), 95);

  it('splits a gain into growth and head count at the old price, the price change on the new weight, and the cost added less exits', () => {
    const s = splitFairValue({
      adjustment: 867,
      fair_value_now: 13167,
      now,
      before,
    });
    expect(s).toEqual({
      weight_and_head: 540,
      price: 627,
      cost_and_exits: -300,
      first_valuation: 0,
      not_split: 0,
    });
    // (6,270 - 6,000) kg x 2.00 = 540; (2.10 - 2.00) x 6,270 kg = 627; 12,000 - 12,300 = -300
    expect(s.weight_and_head + s.price + s.cost_and_exits).toBe(867);
  });

  it('splits a loss the same way: a lower price with the weight unchanged is all price', () => {
    const s = splitFairValue({
      adjustment: -600,
      fair_value_now: 11400,
      now: measureOf(rate(60, 1.9), 100),
      before,
    });
    expect(s).toMatchObject({
      weight_and_head: 0,
      price: -600,
      cost_and_exits: 0,
    });
  });

  it('measures CDM weight and costs to sell the way the run does', () => {
    const m = measureOf(
      rate(76.9, 2.09, {
        cdm_based: true,
        dressing_pct: 62,
        costs_to_sell_pct: 5,
      }),
      1,
    );
    expect(m.quantity_kg).toBeCloseTo(47.678, 6);
    expect(m.net_price_per_kg).toBeCloseTo(1.9855, 6);
  });

  it("puts all of a subject's first valuation down to the move from cost to fair value", () => {
    expect(
      splitFairValue({
        adjustment: 7000,
        fair_value_now: 12000,
        now: before.measure,
        before: null,
      }),
    ).toEqual({
      weight_and_head: 0,
      price: 0,
      cost_and_exits: 0,
      first_valuation: 7000,
      not_split: 0,
    });
  });

  it('keeps a change no rate explains whole as not split (a revaluation typed per head), so the parts still add up to the posting', () => {
    const s = splitFairValue({
      adjustment: 867,
      fair_value_now: 13167,
      now: null,
      before,
    });
    expect(s).toEqual({
      weight_and_head: 0,
      price: 0,
      cost_and_exits: -300,
      first_valuation: 0,
      not_split: 1167,
    });
    // a rate that no longer multiplies out to what was posted is treated the same
    expect(
      splitFairValue({
        adjustment: 867,
        fair_value_now: 13167,
        now: measureOf(rate(70, 2.1), 95),
        before,
      }).not_split,
    ).toBe(1167);
  });

  it('splits a large lot read back as head x a per-head value stored to 4 decimals (800 head were all "not split")', () => {
    // last month 800 head x 50.11 kg x 2.113 = 84,705.94; its per-head value was stored as 105.8824, so the lot reads back 84,705.92, 0.024 off
    const m = (w: number, p: number) => measureOf(rate(w, p), 800);
    const perHead = (w: number, p: number) => Math.round(w * p * 1e4) / 1e4;
    const was = 800 * perHead(50.11, 2.113),
      is = 800 * perHead(52.37, 2.113);
    expect(
      Math.abs(
        was - m(50.11, 2.113).quantity_kg * m(50.11, 2.113).net_price_per_kg,
      ),
    ).toBeGreaterThan(0.01);
    const s = splitFairValue({
      adjustment: is - was,
      fair_value_now: is,
      now: m(52.37, 2.113),
      before: { fair_value: was, measure: m(50.11, 2.113) },
    });
    expect(s.not_split).toBe(0);
    expect(s.weight_and_head + s.price + s.cost_and_exits).toBeCloseTo(
      is - was,
      4,
    );
    // a value 1.00 a head away is still not explained by the rate
    expect(
      splitFairValue({
        adjustment: is + 800 - was,
        fair_value_now: is + 800,
        now: m(52.37, 2.113),
        before: { fair_value: was, measure: m(50.11, 2.113) },
      }).not_split,
    ).not.toBe(0);
  });

  it('adds splits together', () => {
    const a = splitFairValue({
      adjustment: 867,
      fair_value_now: 13167,
      now,
      before,
    });
    const b = splitFairValue({
      adjustment: 100,
      fair_value_now: 100,
      now: null,
      before: null,
    });
    expect(sumSplits([a, b])).toEqual({
      weight_and_head: 540,
      price: 627,
      cost_and_exits: -300,
      first_valuation: 100,
      not_split: 0,
    });
  });
});
