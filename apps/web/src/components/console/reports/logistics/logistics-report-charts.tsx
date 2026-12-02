'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/states';
import { useLanguage } from '@/hooks/useLanguage';
import type { ChartDef } from './report-types';

const tick = { fontSize: 11, fill: 'var(--text-secondary)' };
const tooltipStyle = {
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--surface-raised)',
  color: 'var(--text-primary)',
  fontSize: 12,
};
const number = (v: unknown) =>
  Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });

/**
 * A logistics report's Charts tab: one card per chart of the definition, drawn from the rows the Table tab shows, in
 * the Monthly Ops card look (monthly-ops-charts.tsx) and its `--viz-*` colours. A chart with no figure says so.
 */
export default function LogisticsReportCharts<Row>({
  charts,
  rows,
}: {
  charts: ChartDef<Row>[];
  rows: Row[];
}) {
  const { t } = useLanguage();
  return (
    <div className="mop-viz grid gap-4 lg:grid-cols-2">
      {charts.map((chart) => {
        const data = chart.series(rows);
        const empty = data.every((p) => p.value == null);
        const title = t(chart.titleKey);
        const unit = chart.unit ?? '';
        const axes = [
          <CartesianGrid key="grid" vertical={false} stroke="var(--border)" />,
          <XAxis
            key="x"
            dataKey="label"
            tick={tick}
            tickMargin={6}
            minTickGap={2}
          />,
          <YAxis key="y" tick={tick} width={52} tickFormatter={number} />,
          <Tooltip
            key="tip"
            contentStyle={tooltipStyle}
            itemStyle={{ color: 'var(--text-primary)' }}
            cursor={{
              fill: 'var(--row-hover)',
              stroke: 'var(--border-strong)',
            }}
            formatter={(value) => `${number(value)}${unit}`}
          />,
        ];
        return (
          <Card key={chart.key}>
            <CardHeader className="p-4 pb-2">
              <CardTitle>{title}</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              {empty ? (
                <EmptyState className="h-56 py-0" title={t('lgrChartNoData')} />
              ) : (
                <div role="img" aria-label={title} className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {chart.kind === 'line' ? (
                      <LineChart data={data} margin={{ top: 8, right: 12 }}>
                        {axes}
                        <Line
                          dataKey="value"
                          name={title}
                          stroke="var(--viz-1)"
                          strokeWidth={2}
                          dot={{ r: 4, fill: 'var(--viz-1)' }}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    ) : (
                      <BarChart data={data} margin={{ top: 8, right: 12 }}>
                        {axes}
                        <Bar
                          dataKey="value"
                          name={title}
                          fill="var(--viz-1)"
                          radius={[4, 4, 0, 0]}
                          maxBarSize={40}
                          isAnimationActive={false}
                        />
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
