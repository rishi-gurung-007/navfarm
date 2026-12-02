import {
  estimateVsActualRows,
  estimateVsActualTotals,
  type EstimateVsActualFact,
} from './estimate-vs-actual.metrics';

const fact = (
  id: string,
  over: Partial<EstimateVsActualFact> = {},
): EstimateVsActualFact => ({
  trip_id: id,
  trip_no: `TRP-${id}`,
  status: 'CLOSED',
  registration_no: 'ABC 123',
  route_code: 'R-1',
  estimated_cost: 100,
  actual_cost: 120,
  costs_submitted_at: '2026-12-06 10:00:00',
  ...over,
});

describe('estimateVsActualRows', () => {
  it('variance is actual minus estimate and the percent is variance over estimate, rounded to 2', () => {
    const [r] = estimateVsActualRows(
      [fact('a', { estimated_cost: 300, actual_cost: 400 })],
      10,
    );
    expect(r.variance).toBe(100);
    expect(r.variance_pct).toBe(33.33);
    const [under] = estimateVsActualRows(
      [fact('b', { estimated_cost: 200, actual_cost: 150 })],
      10,
    );
    expect(under).toMatchObject({ variance: -50, variance_pct: -25 });
  });

  it('an estimate of 0 or null gives a null percent, never Infinity or NaN', () => {
    const rows = estimateVsActualRows(
      [
        fact('z', { estimated_cost: 0, actual_cost: 50 }),
        fact('n', { estimated_cost: null, actual_cost: 50 }),
      ],
      10,
    );
    expect(rows[0]).toMatchObject({
      variance: 50,
      variance_pct: null,
      over_threshold: false,
    });
    expect(rows[1]).toMatchObject({
      variance: null,
      variance_pct: null,
      over_threshold: false,
    });
  });

  it('an actual of null gives a null variance and percent', () => {
    const [r] = estimateVsActualRows([fact('a', { actual_cost: null })], 10);
    expect(r).toMatchObject({
      actual_cost: null,
      variance: null,
      variance_pct: null,
      over_threshold: false,
    });
  });

  it('flags a trip when the percent passes the threshold either way, not when it equals it', () => {
    const rows = estimateVsActualRows(
      [
        fact('over', { actual_cost: 111 }),
        fact('under', { actual_cost: 89 }),
        fact('edge', { actual_cost: 110 }),
        fact('ok', { actual_cost: 105 }),
      ],
      10,
    );
    expect(rows.map((r) => [r.trip_id, r.over_threshold])).toEqual([
      ['over', true],
      ['under', true],
      ['edge', false],
      ['ok', false],
    ]);
  });

  it('never flags a trip when the threshold is null', () => {
    const [r] = estimateVsActualRows([fact('a', { actual_cost: 1000 })], null);
    expect(r.variance_pct).toBe(900);
    expect(r.over_threshold).toBe(false);
  });

  it('a trip is a draft while its costs are not submitted', () => {
    const rows = estimateVsActualRows(
      [fact('a', { costs_submitted_at: null }), fact('b')],
      10,
    );
    expect(rows.map((r) => r.draft)).toEqual([true, false]);
  });

  it('leaves cancelled trips out and keeps the order given', () => {
    const rows = estimateVsActualRows(
      [fact('b'), fact('x', { status: 'CANCELLED' }), fact('a')],
      10,
    );
    expect(rows.map((r) => r.trip_id)).toEqual(['b', 'a']);
  });
});

describe('estimateVsActualTotals', () => {
  it('sums the counted trips and takes the percent from the totals, not the mean of the rows', () => {
    const rows = estimateVsActualRows(
      [
        fact('a', { estimated_cost: 100, actual_cost: 200 }),
        fact('b', { estimated_cost: 900, actual_cost: 900 }),
      ],
      10,
    );
    // Rows are +100% and 0%: the mean would be 50, the total is 100 / 1000.
    expect(estimateVsActualTotals(rows, 10)).toEqual({
      estimated: 1000,
      actual: 1100,
      variance: 100,
      variance_pct: 10,
      threshold_pct: 10,
      left_out: 0,
    });
  });

  it('does not count a trip with no actual, and reports it as left out', () => {
    const rows = estimateVsActualRows(
      [fact('a'), fact('b', { actual_cost: null, estimated_cost: 500 })],
      10,
    );
    expect(estimateVsActualTotals(rows, 10)).toMatchObject({
      estimated: 100,
      actual: 120,
      variance: 20,
      variance_pct: 20,
      left_out: 1,
    });
  });

  it('a trip with an actual but no estimate is left out too, so variance is always actual minus estimated', () => {
    const rows = estimateVsActualRows(
      [fact('a'), fact('n', { estimated_cost: null, actual_cost: 70 })],
      10,
    );
    expect(estimateVsActualTotals(rows, 10)).toMatchObject({
      estimated: 100,
      actual: 120,
      variance: 20,
      left_out: 1,
    });
  });

  it('an estimated total of 0 gives a null percent', () => {
    const rows = estimateVsActualRows(
      [fact('a', { estimated_cost: 0, actual_cost: 30 })],
      10,
    );
    expect(estimateVsActualTotals(rows, 10)).toMatchObject({
      estimated: 0,
      actual: 30,
      variance: 30,
      variance_pct: null,
    });
  });

  it('is all null, not 0, when nothing is counted, and carries a null threshold', () => {
    expect(estimateVsActualTotals([], null)).toEqual({
      estimated: null,
      actual: null,
      variance: null,
      variance_pct: null,
      threshold_pct: null,
      left_out: 0,
    });
  });
});
