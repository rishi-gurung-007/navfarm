'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { FileText, Loader2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '@/services/api-client';
import { getStoredUser, hasPermission } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { buttonVariants } from '@/components/ui/button';
import { Dialog, DialogHeaderActions } from '@/components/ui/dialog';
import { formatDate } from '@/utils/date-short';
import { NA } from '@/utils/na';
import type {
  FarrowingReport,
  FarrowingReportRow,
} from './farrowing-report-columns';
import {
  figureLines,
  RATE_CHARTS,
  ratePoints,
  type BatchDetail,
  type SowRecord,
} from './farrowing-batch-figures';

const S = {
  primary: { color: 'var(--text-primary)' },
  sub: { color: 'var(--text-secondary)' },
  muted: { color: 'var(--text-muted)' },
  box: { backgroundColor: 'var(--surface)', borderColor: 'var(--border)' },
  head: {
    backgroundColor: 'var(--surface-secondary)',
    color: 'var(--text-secondary)',
    borderColor: 'var(--border)',
  },
  cell: { borderColor: 'var(--border)' },
};

const TONE = { good: 'var(--success)', bad: 'var(--danger)' };
const FIGURE_COLUMNS = [
  'rptActual',
  'rptTarget',
  'rptPriorYear',
  'rptPriorChange',
  'rptYoyPct',
] as const;
const RATE_FILL = {
  rptActual: 'var(--accent)',
  rptTarget: 'var(--warning)',
  rptPriorYear: 'var(--text-muted)',
};

const tick = { fontSize: 11, fill: 'var(--text-muted)' };
const tooltipStyle = {
  backgroundColor: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  fontSize: 12,
  color: 'var(--text-primary)',
};

const show = (v: number | string | null) =>
  v === null || v === ''
    ? NA
    : typeof v === 'number' && !Number.isInteger(v)
      ? v.toFixed(2)
      : String(v);
const day = (v: string | null) => (v ? formatDate(v) : NA);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold" style={S.primary}>
        {title}
      </h3>
      {children}
    </section>
  );
}

function ChartBox({
  empty,
  height,
  children,
}: {
  empty: boolean;
  height: number;
  children: React.ReactElement;
}) {
  const { t } = useLanguage();
  return (
    <div className="rounded-[var(--radius-md)] border p-3" style={S.box}>
      {empty ? (
        <p className="py-8 text-center text-xs" style={S.muted}>
          {t('rptNoChartRecords')}
        </p>
      ) : (
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            {children}
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

function Table({
  label,
  heads,
  children,
}: {
  label: string;
  heads: string[];
  children: ReactNode;
}) {
  return (
    <div
      className="overflow-x-auto rounded-[var(--radius-md)] border"
      style={S.box}
    >
      <table
        aria-label={label}
        className="w-full border-collapse text-xs tabular-nums"
      >
        <thead>
          <tr>
            {heads.map((h, i) => (
              <th
                key={i}
                scope="col"
                className={`border-b px-3 py-2 font-semibold whitespace-nowrap ${i ? 'text-right' : 'text-left'}`}
                style={S.head}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function FarrowingBatchDialog({
  report,
  row,
  query,
  batchStatus,
  onClose,
}: {
  report: FarrowingReport;
  row: FarrowingReportRow;
  /** The query the shown report was generated with, so the records match the row. */
  query: string;
  batchStatus: string | undefined;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [detail, setDetail] = useState<BatchDetail | null>(null);
  const [error, setError] = useState('');
  const batchId = row.batch_id as string;
  const [mayEnter] = useState(() => {
    const user = getStoredUser();
    return Boolean(
      user && hasPermission(user, 'PRODUCTION', 'BATCH_ENTRY', 'can_view'),
    );
  });

  useEffect(() => {
    let live = true;
    setDetail(null);
    setError('');
    const qs = new URLSearchParams(query);
    qs.set('batchId', batchId);
    api
      .get(`/reports/farrowing/batch-detail?${qs.toString()}`)
      .then((res: any) => {
        if (live) setDetail(res?.data ?? res);
      })
      .catch((err: any) => {
        if (live) setError(err?.message || t('rptDetailLoadFailed'));
      });
    return () => {
      live = false;
    };
  }, [query, batchId]);

  const f = report.filters;
  const description = [
    report.farm.farm_name,
    batchStatus === 'ACTIVE'
      ? t('rptBatchTypeActive')
      : batchStatus === 'CLOSED'
        ? t('rptBatchTypeClosed')
        : null,
    `${day(f.date_from)} – ${day(f.date_to)}`,
    f.parity ? `${t('rptParity')} ${f.parity}` : null,
    f.sow_code ? `${t('rptSow')} ${f.sow_code}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const litters = (detail?.sows ?? [])
    .filter((s) => s.farrowed)
    .map((s) => ({
      label: `${s.sow_code} · P${s.parity ?? ''}`,
      born_live: s.born_live,
      born_dead: s.born_dead,
      mummified: s.mummified,
    }));
  const weeks = (detail?.weekly_deaths ?? []).map((w) => ({
    ...w,
    label: formatDate(w.week_start),
  }));

  const sowCells = (s: SowRecord): ReactNode[] => [
    show(s.parity),
    s.served.length ? s.served.map((d) => formatDate(d)).join(', ') : NA,
    day(s.farrowed),
    show(s.born_total),
    show(s.born_live),
    show(s.born_dead),
    show(s.mummified),
    <>
      {day(s.weaned)}
      {s.weaned_outside_dates && (
        <span className="ml-1" style={S.muted}>
          ({t('rptOutsideDates')})
        </span>
      )}
    </>,
    show(s.piglets_weaned),
    show(s.avg_weaning_weight_kg),
  ];

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t('rptBatch')} ${row.batch_no}`}
      description={description}
    >
      {/* The Data Entry page opens only an active batch from a link; for any other it shows a different batch. */}
      {mayEnter && batchStatus === 'ACTIVE' && (
        <DialogHeaderActions>
          <Link
            href={`/batches/entry?batchId=${encodeURIComponent(batchId)}`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            <FileText className="h-4 w-4" />
            {t('rptOpenDataEntry')}
          </Link>
        </DialogHeaderActions>
      )}
      <div className="flex flex-col gap-6">
        <Section title={t('rptAllFigures')}>
          <Table
            label={t('rptAllFigures')}
            heads={[t('rptMeasure'), ...FIGURE_COLUMNS.map((c) => t(c))]}
          >
            {figureLines(row, t).map((line) => (
              <tr key={line.group}>
                <th
                  scope="row"
                  className="border-b px-3 py-1.5 text-left font-medium"
                  style={{ ...S.cell, ...S.primary }}
                >
                  {t(line.group)}
                </th>
                {FIGURE_COLUMNS.map((c) => {
                  const cell = line.cells[c];
                  return (
                    <td
                      key={c}
                      className="border-b px-3 py-1.5 text-right whitespace-nowrap"
                      style={{
                        ...S.cell,
                        color: cell?.tone
                          ? TONE[cell.tone]
                          : 'var(--text-primary)',
                      }}
                    >
                      {cell?.text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </Table>
        </Section>

        {error ? (
          <p
            role="alert"
            className="text-sm"
            style={{ color: 'var(--danger)' }}
          >
            {error}
          </p>
        ) : !detail ? (
          <div className="flex justify-center py-8">
            <Loader2
              className="h-5 w-5 animate-spin"
              style={{ color: 'var(--accent)' }}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <Section title={t('rptBornPerSowChart')}>
              <ChartBox empty={!litters.length} height={260}>
                <BarChart data={litters}>
                  <CartesianGrid
                    stroke="var(--border)"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis dataKey="label" tick={tick} tickLine={false} />
                  <YAxis
                    tick={tick}
                    tickLine={false}
                    axisLine={false}
                    allowDecimals={false}
                    width={32}
                  />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar
                    stackId="born"
                    dataKey="born_live"
                    name={t('rptBaPerSow')}
                    fill="var(--success)"
                    isAnimationActive={false}
                  />
                  <Bar
                    stackId="born"
                    dataKey="born_dead"
                    name={t('rptBornDead')}
                    fill="var(--danger)"
                    isAnimationActive={false}
                  />
                  <Bar
                    stackId="born"
                    dataKey="mummified"
                    name={t('rptMummified')}
                    fill="var(--warning)"
                    isAnimationActive={false}
                  />
                </BarChart>
              </ChartBox>
            </Section>
            <Section title={t('rptDeathsByWeekChart')}>
              <ChartBox empty={!weeks.length} height={260}>
                <ComposedChart data={weeks}>
                  <CartesianGrid
                    stroke="var(--border)"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis dataKey="label" tick={tick} tickLine={false} />
                  <YAxis
                    tick={tick}
                    tickLine={false}
                    axisLine={false}
                    allowDecimals={false}
                    width={32}
                  />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar
                    dataKey="deaths"
                    name={t('rptDeathsInWeek')}
                    fill="var(--danger)"
                    isAnimationActive={false}
                  />
                  <Line
                    dataKey="total"
                    name={t('rptRunningTotal')}
                    stroke="var(--text-primary)"
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ChartBox>
            </Section>
          </div>
        )}

        <Section title={t('rptRatesChart')}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {RATE_CHARTS.map((chart) => {
              const line = figureLines(row, t).find(
                (l) => l.group === chart.group,
              );
              const points = ratePoints(row, chart.metric, chart.target).map(
                (p) => ({ ...p, label: t(p.key) }),
              );
              return (
                <figure key={chart.metric} className="flex flex-col gap-1">
                  <figcaption className="text-xs font-medium" style={S.primary}>
                    {t(chart.group)}
                  </figcaption>
                  <ChartBox
                    empty={points.every((p) => p.value === null)}
                    height={140}
                  >
                    <BarChart data={points}>
                      <XAxis dataKey="label" tick={tick} tickLine={false} />
                      <YAxis
                        tick={tick}
                        tickLine={false}
                        axisLine={false}
                        width={36}
                        domain={[0, 'auto']}
                      />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Bar
                        dataKey="value"
                        name={t(chart.group)}
                        isAnimationActive={false}
                      >
                        {points.map((p) => (
                          <Cell key={p.key} fill={RATE_FILL[p.key]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ChartBox>
                  {/* The same text the table shows, so a band or a missing value is never read off a bar. */}
                  <p className="text-[11px]" style={S.sub}>
                    {(['rptActual', 'rptTarget', 'rptPriorYear'] as const)
                      .map((k) => `${t(k)} ${line?.cells[k]?.text ?? NA}`)
                      .join(' · ')}
                  </p>
                </figure>
              );
            })}
          </div>
        </Section>

        {detail && !error && (
          <Section title={t('rptSowRecords')}>
            {detail.sows.length ? (
              <Table
                label={t('rptSowRecords')}
                heads={[
                  t('rptSow'),
                  t('rptParity'),
                  t('rptServed'),
                  t('rptFarrowed'),
                  t('rptTotalBorn'),
                  t('rptBaPerSow'),
                  t('rptBornDead'),
                  t('rptMummified'),
                  t('rptWeanedOn'),
                  t('rptPigletsWeaned'),
                  t('rptAvgWeaningWeight'),
                ]}
              >
                {detail.sows.map((s) => (
                  <tr key={`${s.sow_animal_id}|${s.parity ?? ''}`}>
                    <th
                      scope="row"
                      className="border-b px-3 py-1.5 text-left font-medium whitespace-nowrap"
                      style={{ ...S.cell, ...S.primary }}
                    >
                      {s.sow_code}
                    </th>
                    {sowCells(s).map((content, i) => (
                      <td
                        key={i}
                        className="border-b px-3 py-1.5 text-right whitespace-nowrap"
                        style={{ ...S.cell, ...S.primary }}
                      >
                        {content}
                      </td>
                    ))}
                  </tr>
                ))}
              </Table>
            ) : (
              <p className="text-xs" style={S.muted}>
                {t('rptNoChartRecords')}
              </p>
            )}
          </Section>
        )}
      </div>
    </Dialog>
  );
}
