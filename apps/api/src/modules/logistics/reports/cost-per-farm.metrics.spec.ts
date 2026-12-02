import {
  costPerFarmRows,
  NO_FARM,
  type CostPerFarmTrip,
} from './cost-per-farm.metrics';

/** Logistics Phase 7, Cost per Farm: one row per farm and cost type (cost only), trips and weight once per farm. */
describe('costPerFarmRows', () => {
  const trip = (
    id: string,
    over: Partial<CostPerFarmTrip> = {},
  ): CostPerFarmTrip => ({
    trip_id: id,
    status: 'RETURNED',
    costs_submitted_at: null,
    actual_by_type: [{ cost_type: 'FREIGHT', amount: 100 }],
    shares: [
      { farm_id: 'f1', farm_name: 'Farm A', share_pct: 100, weight_kg: 1000 },
    ],
    vouchers: [],
    ...over,
  });
  const cents = (xs: { amount: number | null }[]) =>
    xs.reduce((a, r) => a + Math.round((r.amount ?? 0) * 100), 0);

  it('a submitted trip takes its farm amounts from its vouchers, not from a re-split of the cost lines', () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          costs_submitted_at: '2026-12-05 10:00:00',
          actual_by_type: [{ cost_type: 'FREIGHT', amount: 1000 }],
          shares: [
            {
              farm_id: 'f1',
              farm_name: 'Farm A',
              share_pct: 50,
              weight_kg: 500,
            },
            {
              farm_id: 'f2',
              farm_name: 'Farm B',
              share_pct: 50,
              weight_kg: 500,
            },
          ],
          // Finance posted 700 / 300 (e.g. a voucher corrected on resubmission): the report shows what Finance sees.
          vouchers: [
            { farm_id: 'f1', farm_name: 'Farm A', amount: 700 },
            { farm_id: 'f2', farm_name: 'Farm B', amount: 300 },
          ],
        }),
      ],
      {},
    );
    expect(
      out.rows.map((r) => [r.farm_id, r.cost_type, r.amount, r.draft]),
    ).toEqual([
      ['f1', 'FREIGHT', 700, false],
      ['f2', 'FREIGHT', 300, false],
    ]);
    expect(out.farms.map((f) => [f.farm_id, f.amount])).toEqual([
      ['f1', 700],
      ['f2', 300],
    ]);
  });

  it("a submitted trip's voucher amount is split over the trip's cost types to the cent", () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          costs_submitted_at: '2026-12-05 10:00:00',
          actual_by_type: [
            { cost_type: 'FREIGHT', amount: 200 },
            { cost_type: 'FUEL', amount: 100 },
          ],
          vouchers: [{ farm_id: 'f1', farm_name: 'Farm A', amount: 100 }],
        }),
      ],
      {},
    );
    expect(out.rows.map((r) => [r.cost_type, r.amount])).toEqual([
      ['FREIGHT', 66.67],
      ['FUEL', 33.33],
    ]);
    expect(cents(out.rows)).toBe(10000);
  });

  it('a submitted trip with no voucher (a data oddity) falls back to the share split and is marked draft', () => {
    const out = costPerFarmRows(
      [trip('t1', { costs_submitted_at: '2026-12-05 10:00:00', vouchers: [] })],
      {},
    );
    expect(out.rows).toEqual([
      {
        farm_id: 'f1',
        farm_name: 'Farm A',
        cost_type: 'FREIGHT',
        amount: 100,
        draft: true,
      },
    ]);
  });

  it('an unsubmitted trip splits each cost type by share_pct and is marked draft', () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          actual_by_type: [
            { cost_type: 'FREIGHT', amount: 500 },
            { cost_type: 'TOLL', amount: 50 },
          ],
          shares: [
            {
              farm_id: 'f1',
              farm_name: 'Farm A',
              share_pct: 60,
              weight_kg: 600,
            },
            {
              farm_id: 'f2',
              farm_name: 'Farm B',
              share_pct: 40,
              weight_kg: 400,
            },
          ],
        }),
      ],
      {},
    );
    expect(
      out.rows.map((r) => [r.farm_id, r.cost_type, r.amount, r.draft]),
    ).toEqual([
      ['f1', 'FREIGHT', 300, true],
      ['f1', 'TOLL', 30, true],
      ['f2', 'FREIGHT', 200, true],
      ['f2', 'TOLL', 20, true],
    ]);
  });

  it("a trip split 60/40 adds up to the trip's cost to the cent (largest remainder, as submitCosts)", () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          actual_by_type: [
            { cost_type: 'FREIGHT', amount: 100.01 },
            { cost_type: 'FUEL', amount: 33.33 },
          ],
          shares: [
            {
              farm_id: 'f1',
              farm_name: 'Farm A',
              share_pct: 60,
              weight_kg: 600,
            },
            {
              farm_id: 'f2',
              farm_name: 'Farm B',
              share_pct: 40,
              weight_kg: 400,
            },
          ],
        }),
      ],
      {},
    );
    expect(cents(out.rows)).toBe(13334);
    expect(
      out.rows.find((r) => r.farm_id === 'f1' && r.cost_type === 'FREIGHT')!
        .amount,
    ).toBe(60.01);
    expect(
      out.rows.find((r) => r.farm_id === 'f2' && r.cost_type === 'FREIGHT')!
        .amount,
    ).toBe(40);
    expect(out.totals.amount).toBe(133.34);
  });

  it('a share going to a place that is no farm becomes "No farm" and is not dropped', () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          shares: [
            {
              farm_id: 'f1',
              farm_name: 'Farm A',
              share_pct: 75,
              weight_kg: 750,
            },
            { farm_id: null, farm_name: null, share_pct: 25, weight_kg: 250 },
          ],
        }),
      ],
      {},
    );
    expect(out.rows.map((r) => [r.farm_id, r.farm_name, r.amount])).toEqual([
      ['f1', 'Farm A', 75],
      [null, NO_FARM, 25],
    ]);
    expect(out.farms.map((f) => [f.farm_name, f.trips, f.weight_kg])).toEqual([
      ['Farm A', 1, 750],
      [NO_FARM, 1, 250],
    ]);
    expect(NO_FARM).toBe('No farm');
  });

  it('trips and weight appear once per farm however many cost types; totals do not double-count', () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          actual_by_type: [
            { cost_type: 'FREIGHT', amount: 100 },
            { cost_type: 'FUEL', amount: 50 },
            { cost_type: 'TOLL', amount: 10 },
          ],
          shares: [
            {
              farm_id: 'f1',
              farm_name: 'Farm A',
              share_pct: 50,
              weight_kg: 500,
            },
            {
              farm_id: 'f2',
              farm_name: 'Farm B',
              share_pct: 50,
              weight_kg: 500,
            },
          ],
        }),
        trip('t2', {
          shares: [
            {
              farm_id: 'f1',
              farm_name: 'Farm A',
              share_pct: 100,
              weight_kg: 2000,
            },
          ],
        }),
      ],
      {},
    );
    expect(out.rows.every((r) => !('trips' in r) && !('weight_kg' in r))).toBe(
      true,
    );
    expect(out.farms).toEqual([
      {
        farm_id: 'f1',
        farm_name: 'Farm A',
        amount: 180,
        trips: 2,
        weight_kg: 2500,
        draft: true,
      },
      {
        farm_id: 'f2',
        farm_name: 'Farm B',
        amount: 80,
        trips: 1,
        weight_kg: 500,
        draft: true,
      },
    ]);
    // Two trips, 3000 kg, 260.00: a trip split over two farms is one trip in the total.
    expect(out.totals).toEqual({ amount: 260, trips: 2, weight_kg: 3000 });
    expect(out.left_out).toBe(0);
  });

  it('a trip with no actual cost yet still counts its trip and weight, with a null amount', () => {
    const out = costPerFarmRows([trip('t1', { actual_by_type: [] })], {});
    expect(out.rows).toEqual([]);
    expect(out.farms).toEqual([
      {
        farm_id: 'f1',
        farm_name: 'Farm A',
        amount: null,
        trips: 1,
        weight_kg: 1000,
        draft: false,
      },
    ]);
    expect(out.totals).toEqual({ amount: null, trips: 1, weight_kg: 1000 });
  });

  it('the farm filter keeps only that farm', () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          shares: [
            {
              farm_id: 'f1',
              farm_name: 'Farm A',
              share_pct: 60,
              weight_kg: 600,
            },
            {
              farm_id: 'f2',
              farm_name: 'Farm B',
              share_pct: 40,
              weight_kg: 400,
            },
          ],
        }),
      ],
      { farmId: 'f2' },
    );
    expect(out.rows.map((r) => [r.farm_id, r.amount])).toEqual([['f2', 40]]);
    expect(out.farms.map((f) => f.farm_id)).toEqual(['f2']);
    expect(out.totals).toEqual({ amount: 40, trips: 1, weight_kg: 400 });
  });

  it('the cost-type filter keeps that type, and counts only the trips that carry it', () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          actual_by_type: [
            { cost_type: 'FREIGHT', amount: 100 },
            { cost_type: 'FUEL', amount: 40 },
          ],
        }),
        trip('t2', { actual_by_type: [{ cost_type: 'FREIGHT', amount: 60 }] }),
      ],
      { costType: 'FUEL' },
    );
    expect(out.rows.map((r) => [r.cost_type, r.amount])).toEqual([
      ['FUEL', 40],
    ]);
    expect(out.farms).toEqual([
      {
        farm_id: 'f1',
        farm_name: 'Farm A',
        amount: 40,
        trips: 1,
        weight_kg: 1000,
        draft: true,
      },
    ]);
  });

  it('leaves cancelled trips out', () => {
    const out = costPerFarmRows(
      [trip('t1'), trip('x', { status: 'CANCELLED' })],
      {},
    );
    expect(out.farms).toEqual([
      {
        farm_id: 'f1',
        farm_name: 'Farm A',
        amount: 100,
        trips: 1,
        weight_kg: 1000,
        draft: true,
      },
    ]);
  });

  it('shares summing to 0 give a null weight and send the cost to "No farm", never dividing by zero', () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          actual_by_type: [{ cost_type: 'FREIGHT', amount: 99.99 }],
          shares: [
            { farm_id: 'f1', farm_name: 'Farm A', share_pct: 0, weight_kg: 0 },
          ],
        }),
      ],
      {},
    );
    expect(out.rows).toEqual([
      {
        farm_id: null,
        farm_name: NO_FARM,
        cost_type: 'FREIGHT',
        amount: 99.99,
        draft: true,
      },
    ]);
    expect(out.farms).toEqual([
      {
        farm_id: null,
        farm_name: NO_FARM,
        amount: 99.99,
        trips: 1,
        weight_kg: null,
        draft: true,
      },
    ]);
    expect(out.totals).toEqual({ amount: 99.99, trips: 1, weight_kg: null });
    expect(out.left_out).toBe(1);
    expect(JSON.stringify(out)).not.toMatch(/NaN|Infinity/);
  });

  it('a trip with no shares at all goes to "No farm" with a null weight', () => {
    const out = costPerFarmRows([trip('t1', { shares: [] })], {});
    expect(out.farms).toEqual([
      {
        farm_id: null,
        farm_name: NO_FARM,
        amount: 100,
        trips: 1,
        weight_kg: null,
        draft: true,
      },
    ]);
  });

  it('a share with a null weight gives the farm a null weight, counted as left out, and its cost still splits', () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          shares: [
            {
              farm_id: 'f1',
              farm_name: 'Farm A',
              share_pct: 50,
              weight_kg: null,
            },
            {
              farm_id: 'f2',
              farm_name: 'Farm B',
              share_pct: 50,
              weight_kg: 500,
            },
          ],
        }),
      ],
      {},
    );
    expect(out.farms.map((f) => [f.farm_id, f.amount, f.weight_kg])).toEqual([
      ['f1', 50, null],
      ['f2', 50, 500],
    ]);
    expect(out.totals).toEqual({ amount: 100, trips: 1, weight_kg: 500 });
    expect(out.left_out).toBe(1);
  });

  it('sums a farm over trips, and a farm with a draft and a submitted part is draft', () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          costs_submitted_at: '2026-12-05',
          vouchers: [{ farm_id: 'f1', farm_name: 'Farm A', amount: 100 }],
        }),
        trip('t2', { actual_by_type: [{ cost_type: 'FREIGHT', amount: 0.1 }] }),
      ],
      {},
    );
    expect(out.rows).toEqual([
      {
        farm_id: 'f1',
        farm_name: 'Farm A',
        cost_type: 'FREIGHT',
        amount: 100.1,
        draft: true,
      },
    ]);
  });

  it('orders farms by name with "No farm" last, and cost types in the cost screen order', () => {
    const out = costPerFarmRows(
      [
        trip('t1', {
          actual_by_type: [
            { cost_type: 'OTHER', amount: 10 },
            { cost_type: 'FREIGHT', amount: 10 },
          ],
          shares: [
            { farm_id: null, farm_name: null, share_pct: 1, weight_kg: 1 },
            { farm_id: 'f2', farm_name: 'Zeta', share_pct: 1, weight_kg: 1 },
            { farm_id: 'f1', farm_name: 'Alpha', share_pct: 1, weight_kg: 1 },
          ],
        }),
      ],
      {},
    );
    expect(out.farms.map((f) => f.farm_name)).toEqual([
      'Alpha',
      'Zeta',
      NO_FARM,
    ]);
    expect(
      out.rows.filter((r) => r.farm_id === 'f1').map((r) => r.cost_type),
    ).toEqual(['FREIGHT', 'OTHER']);
  });
});
