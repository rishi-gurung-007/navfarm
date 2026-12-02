import {
  ESTIMATE_VS_ACTUAL_REPORT,
  type EstimateVsActualRow,
} from '../src/components/console/reports/logistics/estimate-vs-actual.report';
import { NA } from '../src/utils/na';

jest.mock('../src/services/api-client', () => ({ api: { get: jest.fn() } }));

const row = (over: Partial<EstimateVsActualRow>): EstimateVsActualRow => ({
  trip_id: 't1',
  trip_no: 'TRP-001',
  status: 'CLOSED',
  registration_no: 'ABC 123',
  route_code: 'R-1',
  estimated_cost: 1000,
  actual_cost: 1250.5,
  variance: 250.5,
  variance_pct: 25.05,
  over_threshold: true,
  draft: false,
  ...over,
});
const D = ESTIMATE_VS_ACTUAL_REPORT;
const column = (key: string) => {
  const c = D.columns.find((x) => x.key === key);
  if (!c) throw new Error(`no column ${key}`);
  return c;
};
const chart = (key: string) => {
  const c = D.charts.find((x) => x.key === key);
  if (!c) throw new Error(`no chart ${key}`);
  return c;
};

describe('Estimate vs Actual report definition', () => {
  it('reads the API route and the report permission key', () => {
    expect(D.endpoint).toBe('/reports/logistics/estimate-vs-actual');
    expect(D.reportKey).toBe('LOGISTICS_ESTIMATE_VS_ACTUAL');
  });

  it('filters: required From and To, then truck and route', () => {
    expect(D.filters.map((f) => [f.name, f.kind, !!f.required])).toEqual([
      ['from', 'date', true],
      ['to', 'date', true],
      ['truckId', 'select', false],
      ['routeId', 'select', false],
    ]);
  });

  it('declares the totals: money for the three amounts, a percent for the variance, and the limit', () => {
    expect(D.totals).toEqual([
      { key: 'estimated', labelKey: 'lgrEstimatedCost', money: true },
      { key: 'actual', labelKey: 'lgrActualCost', money: true },
      { key: 'variance', labelKey: 'lgrVariance', money: true },
      { key: 'variance_pct', labelKey: 'lgrVariancePct', unit: '%' },
      { key: 'threshold_pct', labelKey: 'lgrVarianceLimit', unit: '%' },
    ]);
    expect(D.totalsNoteKey).toBe('lgrTotalsNeedBoth');
  });

  it('marks the three amount columns as money', () => {
    expect(D.columns.filter((c) => c.money).map((c) => c.key)).toEqual([
      'estimated_cost',
      'actual_cost',
      'variance',
    ]);
  });

  it('shows N/A, not a dash, 0 or NaN, where a figure is missing', () => {
    const blank = row({
      registration_no: null,
      route_code: null,
      estimated_cost: null,
      actual_cost: null,
      variance: null,
      variance_pct: null,
      over_threshold: false,
    });
    for (const key of [
      'registration_no',
      'route_code',
      'estimated_cost',
      'actual_cost',
      'variance',
      'variance_pct',
    ]) {
      expect(column(key).cell(blank)).toBe(NA);
      expect(column(key).excel(blank)).toBeNull();
    }
  });

  it('shows amounts with two decimals and the percent with a sign', () => {
    const r = row({});
    expect(column('estimated_cost').cell(r)).toBe('1,000.00');
    expect(column('actual_cost').cell(r)).toBe('1,250.50');
    expect(column('variance').cell(r)).toBe('250.50');
    expect(column('variance_pct').cell(r)).toBe('+25.05%');
    expect(column('variance_pct').cell(row({ variance_pct: -4.5 }))).toBe(
      '-4.5%',
    );
    expect(column('variance_pct').excel(r)).toBe(25.05);
    expect(column('actual_cost').excel(r)).toBe(1250.5);
  });

  it('says "Draft" in the hint line under the actual figure until the costs are submitted', () => {
    expect(column('actual_cost').hint!(row({ draft: true }))).toBe('Draft');
    expect(column('actual_cost').hint!(row({ draft: false }))).toBeNull();
    // Nothing to qualify when there is no actual figure.
    expect(
      column('actual_cost').hint!(row({ draft: true, actual_cost: null })),
    ).toBeNull();
  });

  it('flags a trip over the limit and states whether the costs are submitted', () => {
    expect(column('over_threshold').cell(row({}))).toBe('Over limit');
    expect(column('over_threshold').cell(row({ over_threshold: false }))).toBe(
      'Within limit',
    );
    expect(column('costs').cell(row({ draft: true }))).toBe('Draft');
    expect(column('costs').cell(row({ draft: false }))).toBe('Submitted');
  });

  it('says nothing about the limit where there is no variance to judge', () => {
    // No estimate or no actual cost: the trip was never compared with the limit.
    const unknown = row({
      estimated_cost: null,
      variance: null,
      variance_pct: null,
      over_threshold: false,
    });
    expect(column('over_threshold').cell(unknown)).toBe(NA);
    expect(column('over_threshold').excel(unknown)).toBeNull();
    // A known variance still reads Within limit / Over limit.
    expect(
      column('over_threshold').cell(
        row({ variance: 10, variance_pct: 5, over_threshold: false }),
      ),
    ).toBe('Within limit');
  });

  it('charts estimate against actual per trip with two series, leaving out trips without both figures', () => {
    const c = chart('estimate_vs_actual');
    expect(c.kind).toBe('bar');
    const rows = [
      row({ trip_no: 'A', estimated_cost: 100, actual_cost: 120 }),
      row({ trip_no: 'B', estimated_cost: 100, actual_cost: null }),
      row({ trip_no: 'C', estimated_cost: null, actual_cost: 50 }),
    ];
    expect(c.series(rows)).toEqual([{ label: 'A', value: 100 }]);
    expect(c.second!.series(rows)).toEqual([{ label: 'A', value: 120 }]);
    expect(c.second!.labelKey).toBe('lgrActualCost');
    expect(c.labelKey).toBe('lgrEstimatedCost');
  });

  it('charts the variance percent of the 15 trips furthest from the estimate, and draws the limit as a line', () => {
    const c = chart('variance_pct');
    const rows = Array.from({ length: 20 }, (_, i) =>
      row({ trip_no: `T${i}`, variance_pct: i }),
    ).concat(row({ trip_no: 'NONE', variance_pct: null }));
    const pts = c.series(rows);
    expect(pts).toHaveLength(15);
    expect(pts[0]).toEqual({ label: 'T19', value: 19 });
    expect(pts.some((p) => p.label === 'NONE')).toBe(false);
    expect(c.lines!(rows, { threshold_pct: 10 })).toEqual([10, -10]);
  });

  it('draws no limit line, never NaN, when the limit is null', () => {
    const c = chart('variance_pct');
    expect(c.lines!([row({})], { threshold_pct: null })).toEqual([]);
  });
});
