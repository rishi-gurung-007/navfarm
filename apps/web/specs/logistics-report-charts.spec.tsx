import React from 'react';
import { render, screen } from '@testing-library/react';
import LogisticsReportCharts from '../src/components/console/reports/logistics/logistics-report-charts';
import type { ChartDef } from '../src/components/console/reports/logistics/report-types';

jest.mock('../src/hooks/useLanguage', () => ({
  useLanguage: () => ({ t: (key: string) => key }),
}));
// recharts needs a measured box to draw; the stubs show what the component asked it to draw.
jest.mock('recharts', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    ResponsiveContainer: Pass,
    BarChart: Pass,
    LineChart: Pass,
    Bar: ({ dataKey, name }: any) => (
      <i data-testid="bar" data-key={dataKey} data-name={name} />
    ),
    Line: () => <i data-testid="line" />,
    ReferenceLine: ({ y }: any) => <i data-testid="ref" data-y={String(y)} />,
    Legend: () => <i data-testid="legend" />,
    CartesianGrid: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Tooltip: () => null,
  };
});

type Row = { l: string; a: number | null; b: number | null };
const rows: Row[] = [
  { l: 'x', a: 1, b: 2 },
  { l: 'y', a: 3, b: 4 },
];
const base: ChartDef<Row> = {
  key: 'c',
  titleKey: 'lgrChartByBand',
  kind: 'bar',
  series: (r) => r.map((p) => ({ label: p.l, value: p.a })),
};

describe('LogisticsReportCharts extensions', () => {
  it('a plain chart draws one series, no legend and no line', () => {
    render(<LogisticsReportCharts charts={[base]} rows={rows} />);
    expect(screen.getAllByTestId('bar')).toHaveLength(1);
    expect(screen.queryByTestId('legend')).toBeNull();
    expect(screen.queryByTestId('ref')).toBeNull();
  });

  it('a second series draws a second bar and a legend', () => {
    const chart: ChartDef<Row> = {
      ...base,
      labelKey: 'lgrEstimatedCost',
      second: {
        labelKey: 'lgrActualCost',
        series: (r) => r.map((p) => ({ label: p.l, value: p.b })),
      },
    };
    render(<LogisticsReportCharts charts={[chart]} rows={rows} />);
    const bars = screen.getAllByTestId('bar');
    expect(bars.map((b) => b.getAttribute('data-name'))).toEqual([
      'lgrEstimatedCost',
      'lgrActualCost',
    ]);
    expect(screen.getByTestId('legend')).toBeTruthy();
  });

  it('draws a reference line at each given value, and none for an empty list', () => {
    const withLines: ChartDef<Row> = { ...base, lines: () => [10, -10] };
    const { unmount } = render(
      <LogisticsReportCharts charts={[withLines]} rows={rows} />,
    );
    expect(
      screen.getAllByTestId('ref').map((r) => r.getAttribute('data-y')),
    ).toEqual(['10', '-10']);
    unmount();
    render(
      <LogisticsReportCharts
        charts={[{ ...base, lines: () => [] }]}
        rows={rows}
      />,
    );
    expect(screen.queryByTestId('ref')).toBeNull();
  });
});
