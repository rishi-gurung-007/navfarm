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
import type { TranslationKeys } from '@/utils/translations';
import type { OpsMetrics, OpsView } from './monthly-ops-panel';

/** One line on the trend charts: the Z-line, all lines, or the breed the report was narrowed to. */
export interface OpsSeries {
  view: OpsView;
  label: string;
}

export interface OpsMonthPoint {
  month: string;
  /** Empty for a month that has not started. */
  metrics: Partial<Record<OpsView, OpsMetrics | null>>;
}

// The colour follows the line, not its position: the Z-line is always blue, all lines always orange.
const SERIES_COLOR: Record<OpsView, string> = {
  Z_LINE: 'var(--viz-1)',
  ALL: 'var(--viz-2)',
  BREED: 'var(--viz-3)',
};

const TRENDS: Array<{
  key: TranslationKeys;
  kind: 'line' | 'bar';
  unit?: string;
  value: (m: OpsMetrics) => number | null;
}> = [
  {
    key: 'mopTotalBornPerSow',
    kind: 'line',
    value: (m) => m.total_born_per_sow,
  },
  {
    key: 'mopBornAlivePerSow',
    kind: 'line',
    value: (m) => m.born_alive_per_sow,
  },
  {
    key: 'mopBornAlivePct',
    kind: 'line',
    unit: '%',
    value: (m) => m.born_alive_pct,
  },
  {
    key: 'mopFarrowingRate',
    kind: 'line',
    unit: '%',
    value: (m) => m.farrowing_rate_pct,
  },
  {
    key: 'mopAvgWeanWeight',
    kind: 'line',
    unit: ' kg',
    value: (m) => m.avg_wean_weight_kg,
  },
  {
    key: 'mopTotalLitterMass',
    kind: 'line',
    unit: ' kg',
    value: (m) => m.total_litter_mass_kg,
  },
  {
    key: 'mopKgSoldSowYear',
    kind: 'line',
    value: (m) => m.kg_sold_per_sow_year,
  },
  { key: 'mopCdm', kind: 'line', unit: ' kg', value: (m) => m.cdm_kg },
  { key: 'mopEmptyDays', kind: 'bar', value: (m) => m.empty_days },
  { key: 'mopCull', kind: 'bar', value: (m) => m.sows_culled },
  {
    key: 'mopStandovers',
    kind: 'bar',
    unit: '%',
    value: (m) => m.standovers_pct,
  },
];

/** The mortality chart names this many categories; the rest are drawn together as Other. */
const MORTALITY_SERIES = 7;
/** The key of that remainder: not a category code, since a reason category may itself be OTHER. */
const REST = '__rest';

const tick = { fontSize: 11, fill: 'var(--text-secondary)' };
const tooltipStyle = {
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--surface-raised)',
  color: 'var(--text-primary)',
  fontSize: 12,
};
/** "August 2026" → "Aug 26", so all twelve months of a year fit along an axis. */
const shortMonth = (label: string) =>
  label.replace(/^([A-Za-z]{3})[A-Za-z]* \d{2}(\d{2})$/, '$1 $2');
const number = (v: unknown) =>
  Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
const titleCase = (s: string) =>
  s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

interface StackSeries {
  key: string;
  label: string;
  color: string;
}

function Legend({ items }: { items: Array<{ label: string; color: string }> }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-(--text-secondary)">
      {items.map((i) => (
        <li key={i.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: i.color }}
          />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

function ChartCard({
  title,
  empty,
  legend,
  wide,
  children,
}: {
  title: string;
  empty: boolean;
  legend?: StackSeries[];
  wide?: boolean;
  children: React.ReactElement;
}) {
  const { t } = useLanguage();
  return (
    <Card className={wide ? 'lg:col-span-2' : undefined}>
      <CardHeader className="p-4 pb-2">
        <CardTitle>{title}</CardTitle>
        {legend && !empty && <Legend items={legend} />}
      </CardHeader>
      <CardContent className="p-4 pt-0">
        {empty ? (
          <EmptyState className="h-56 py-0" title={t('mopChartNoData')} />
        ) : (
          <div role="img" aria-label={title} className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {children}
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Monthly Ops as charts (Rishi, 30 Nov). The trends compare the lines month by month; mortality and parity are
 * parts of a whole, so they show the one line chosen above the report. The figures are the Table tab's.
 */
export default function MonthlyOpsCharts({
  points,
  series,
  view,
}: {
  points: OpsMonthPoint[];
  series: OpsSeries[];
  view: OpsView;
}) {
  const { t } = useLanguage();
  const viewLabel = series.find((s) => s.view === view)?.label ?? '';

  const deathsByCategory = new Map<string, number>();
  for (const p of points)
    for (const c of p.metrics[view]?.mortality_by_category ?? [])
      deathsByCategory.set(
        c.category,
        (deathsByCategory.get(c.category) ?? 0) + c.deaths,
      );
  const named = [...deathsByCategory.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MORTALITY_SERIES)
    .map(([category]) => category);
  const mortalitySeries: StackSeries[] = named.map((category, i) => ({
    key: category,
    label: titleCase(category),
    color: `var(--viz-${i + 1})`,
  }));
  const hasOther = deathsByCategory.size > named.length;
  if (hasOther)
    mortalitySeries.push({
      key: REST,
      label: t('mopChartOther'),
      color: 'var(--text-disabled)',
    });
  const mortality = points.map((p) => {
    const row: Record<string, string | number> = { month: p.month };
    for (const c of p.metrics[view]?.mortality_by_category ?? []) {
      const key = named.includes(c.category) ? c.category : REST;
      row[key] = Number(row[key] ?? 0) + c.deaths;
    }
    return row;
  });

  const parities = [
    ...new Set(
      points.flatMap(
        (p) =>
          p.metrics[view]?.parity_distribution
            .filter((x) => x.sows)
            .map((x) => x.parity) ?? [],
      ),
    ),
  ];
  const paritySeries: StackSeries[] = ['0', '1', '2', '3', '4', '5', '6+']
    .map((parity, i) => ({
      key: parity,
      label: `P${parity}`,
      color: `var(--viz-ord-${i + 1})`,
    }))
    .filter((s) => parities.includes(s.key));
  const parity = points.map((p) => ({
    month: p.month,
    ...Object.fromEntries(
      (p.metrics[view]?.parity_distribution ?? []).map((x) => [
        x.parity,
        x.share_pct,
      ]),
    ),
  }));

  // A share chart keeps its axis at 100: rounded shares can add to 100.01, which would otherwise label it.
  const axes = (unit: string, share = false) => [
    <CartesianGrid key="grid" vertical={false} stroke="var(--border)" />,
    <XAxis
      key="x"
      dataKey="month"
      tick={tick}
      tickMargin={6}
      minTickGap={2}
      tickFormatter={shortMonth}
    />,
    <YAxis
      key="y"
      tick={tick}
      width={52}
      {...(share
        ? {
            domain: [0, 100],
            ticks: [0, 25, 50, 75, 100],
            allowDataOverflow: true,
          }
        : {})}
      tickFormatter={number}
    />,
    <Tooltip
      key="tip"
      contentStyle={tooltipStyle}
      itemStyle={{ color: 'var(--text-primary)' }}
      cursor={{ fill: 'var(--row-hover)', stroke: 'var(--border-strong)' }}
      formatter={(value) => `${number(value)}${unit}`}
    />,
  ];

  return (
    <div className="mop-viz flex flex-col gap-3">
      {series.length > 1 && (
        <Legend
          items={series.map((s) => ({
            label: s.label,
            color: SERIES_COLOR[s.view],
          }))}
        />
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {TRENDS.map((chart) => {
          const data = points.map((p) => ({
            month: p.month,
            ...Object.fromEntries(
              series.map((s) => {
                const m = p.metrics[s.view];
                return [s.view, m ? chart.value(m) : null];
              }),
            ),
          })) as Array<Record<string, string | number | null>>;
          const empty = data.every((row) =>
            series.every((s) => row[s.view] == null),
          );
          return (
            <ChartCard key={chart.key} title={t(chart.key)} empty={empty}>
              {chart.kind === 'line' ? (
                <LineChart data={data} margin={{ top: 8, right: 12 }}>
                  {axes(chart.unit ?? '')}
                  {series.map((s) => (
                    <Line
                      key={s.view}
                      dataKey={s.view}
                      name={s.label}
                      stroke={SERIES_COLOR[s.view]}
                      strokeWidth={2}
                      dot={{ r: 4, fill: SERIES_COLOR[s.view] }}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              ) : (
                <BarChart data={data} margin={{ top: 8, right: 12 }} barGap={2}>
                  {axes(chart.unit ?? '')}
                  {series.map((s) => (
                    <Bar
                      key={s.view}
                      dataKey={s.view}
                      name={s.label}
                      fill={SERIES_COLOR[s.view]}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                      isAnimationActive={false}
                    />
                  ))}
                </BarChart>
              )}
            </ChartCard>
          );
        })}
        <ChartCard
          wide
          title={`${t('mopMortalityByCategory')} · ${viewLabel}`}
          empty={!mortalitySeries.length}
          legend={mortalitySeries}
        >
          <BarChart data={mortality} margin={{ top: 8, right: 12 }}>
            {axes('')}
            {mortalitySeries.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                stackId="deaths"
                fill={s.color}
                stroke="var(--surface)"
                strokeWidth={1}
                maxBarSize={40}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ChartCard>
        <ChartCard
          wide
          title={`${t('mopParityDistribution')} · ${viewLabel}`}
          empty={!paritySeries.length}
          legend={paritySeries}
        >
          <BarChart data={parity} margin={{ top: 8, right: 12 }}>
            {axes('%', true)}
            {paritySeries.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                stackId="parity"
                fill={s.color}
                stroke="var(--surface)"
                strokeWidth={1}
                maxBarSize={40}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ChartCard>
      </div>
    </div>
  );
}
