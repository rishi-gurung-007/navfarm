'use client';

import { useEffect, useState } from 'react';
import { Check, FileSpreadsheet, Loader2, Play, RefreshCw } from 'lucide-react';
import { api } from '@/services/api-client';
import { getActiveCompanyId, getActiveFarmId } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { formatDate, formatDateTime } from '@/utils/date-short';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { ScrollTable } from '@/components/ui/scroll-table';
import { EmptyState } from '@/components/ui/states';
import { Tabs } from '@/components/ui/tabs';
import { Toast } from '@/components/ui/toast';
import { NA } from '@/utils/na';
import { downloadExcel } from '@/utils/excel-export';
import type { TranslationKeys } from '@/utils/translations';
import MonthlyOpsCharts from './monthly-ops-charts';

type Row = Record<string, any>;

/** Which line a set of figures covers: all of them, the Z-line, or the one breed filtered to. */
export type OpsView = 'ALL' | 'Z_LINE' | 'BREED';

export interface OpsMetrics {
  empty_days: number;
  empty_sows: number;
  sows_culled: number;
  total_born: number;
  born_alive: number;
  litters_farrowed: number;
  total_born_per_sow: number | null;
  born_alive_per_sow: number | null;
  born_alive_pct: number | null;
  sows_served_one_gestation_earlier: number;
  services_farrowed: number;
  farrowing_rate_pct: number | null;
  avg_wean_weight_kg: number | null;
  total_litter_mass_kg: number | null;
  litters_weaned: number;
  cdm_kg: number;
  kg_sold: number;
  average_sows: number | null;
  kg_sold_per_sow_year: number | null;
  sows_due: number;
  standovers: number;
  standovers_pct: number | null;
  mortality_total: number;
  mortality_by_category: Array<{
    category: string;
    deaths: number;
    share_pct: number;
  }>;
  sows_on_last_day: number;
  parity_distribution: Array<{
    parity: string;
    sows: number;
    share_pct: number;
  }>;
}

export interface MonthlyOpsReport {
  farm: { farm_id: string; farm_code: string; farm_name: string };
  year: string;
  generated_at: string;
  breed: { breed_id: string; breed_name: string } | null;
  rows: Array<{
    month: string;
    start_date: string;
    end_date: string;
    view: OpsView;
    /** null for a month that has not started. */
    metrics: OpsMetrics | null;
  }>;
}

function unwrap<T = any>(res: any): T {
  return (Array.isArray(res) ? res : (res?.data ?? res)) as T;
}

const fmt = (v: number | null | undefined, places = 2) =>
  v == null ? NA : v.toLocaleString('en-US', { maximumFractionDigits: places });
const titleCase = (s: string) =>
  s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** The report's columns in the client's order (R12 sheet); Farm is the filter, so it is not a column. */
const COLUMNS: Array<{
  key: TranslationKeys;
  num?: boolean;
  cell: (m: OpsMetrics) => string;
  hint?: (m: OpsMetrics) => string;
}> = [
  // Rishi, 2 Nov: two columns. Empty Days is the month's total of days sows were not productive after farrowing.
  {
    key: 'mopEmptyDays',
    num: true,
    cell: (m) => fmt(m.empty_days, 0),
    hint: (m) => `${m.empty_sows} sows`,
  },
  { key: 'mopCull', num: true, cell: (m) => fmt(m.sows_culled, 0) },
  {
    key: 'mopTotalBorn',
    num: true,
    cell: (m) => fmt(m.total_born, 0),
    hint: (m) => `${m.litters_farrowed} litters`,
  },
  { key: 'mopBornAlive', num: true, cell: (m) => fmt(m.born_alive, 0) },
  // Rishi, 30 Nov: total born and born alive per sow, and born alive as a share of total born.
  {
    key: 'mopTotalBornPerSow',
    num: true,
    cell: (m) => fmt(m.total_born_per_sow),
    hint: (m) => `${m.total_born} / ${m.litters_farrowed} sows`,
  },
  {
    key: 'mopBornAlivePerSow',
    num: true,
    cell: (m) => fmt(m.born_alive_per_sow),
    hint: (m) => `${m.born_alive} / ${m.litters_farrowed} sows`,
  },
  {
    key: 'mopBornAlivePct',
    num: true,
    cell: (m) => (m.born_alive_pct == null ? NA : `${fmt(m.born_alive_pct)}%`),
    hint: (m) => `${m.born_alive} / ${m.total_born} born`,
  },
  {
    key: 'mopFarrowingRate',
    num: true,
    cell: (m) =>
      m.farrowing_rate_pct == null ? NA : `${fmt(m.farrowing_rate_pct)}%`,
    hint: (m) =>
      `${m.services_farrowed} / ${m.sows_served_one_gestation_earlier} served`,
  },
  {
    key: 'mopAvgWeanWeight',
    num: true,
    cell: (m) =>
      m.avg_wean_weight_kg == null ? NA : `${fmt(m.avg_wean_weight_kg)} kg`,
  },
  {
    key: 'mopTotalLitterMass',
    num: true,
    cell: (m) =>
      m.total_litter_mass_kg == null ? NA : `${fmt(m.total_litter_mass_kg)} kg`,
    hint: (m) => `${m.litters_weaned} weaned`,
  },
  { key: 'mopCdm', num: true, cell: (m) => `${fmt(m.cdm_kg)} kg` },
  {
    key: 'mopKgSoldSowYear',
    num: true,
    cell: (m) => fmt(m.kg_sold_per_sow_year),
    hint: (m) => `${fmt(m.kg_sold)} kg · ${fmt(m.average_sows)} sows`,
  },
  {
    key: 'mopStandovers',
    num: true,
    cell: (m) => (m.standovers_pct == null ? NA : `${fmt(m.standovers_pct)}%`),
    hint: (m) => `${m.standovers} / ${m.sows_due} due`,
  },
  {
    key: 'mopMortalityByCategory',
    cell: (m) =>
      m.mortality_total
        ? m.mortality_by_category
            .map(
              (c) =>
                `${titleCase(c.category)} ${c.deaths} (${fmt(c.share_pct, 1)}%)`,
            )
            .join('\n')
        : '0',
  },
  {
    key: 'mopParityDistribution',
    cell: (m) =>
      m.sows_on_last_day
        ? m.parity_distribution
            .filter((p) => p.sows)
            .map((p) => `P${p.parity} ${fmt(p.share_pct, 1)}%`)
            .join('\n')
        : NA,
    hint: (m) => `${m.sows_on_last_day} sows`,
  },
];

/** The report as the Excel sheet (Rishi, 2 Nov: reports export to Excel only): the same columns as the screen. */
function exportMonthlyOpsExcel(
  report: MonthlyOpsReport,
  /** The rows on screen, and the line they cover. */
  rows: MonthlyOpsReport['rows'],
  line: string,
  t: (k: TranslationKeys, vars?: Record<string, string | number>) => string,
) {
  return downloadExcel(
    `monthly-ops_${report.farm.farm_code}_${report.year}.xlsx`,
    {
      name: t('rptMonthlyOps'),
      title: t('rptMonthlyOps'),
      info: [
        `${t('rptFarm')}: ${report.farm.farm_code} - ${report.farm.farm_name}   ${t('mopYear')}: ${report.year}   ${t('mopLine')}: ${line}`,
        t('rptGeneratedAt', {
          at: formatDateTime(report.generated_at),
        }),
      ],
      headers: [
        t('mopMonth'),
        t('mopFrom'),
        t('mopTo'),
        t('mopLine'),
        ...COLUMNS.map((c) => t(c.key)),
      ],
      rows: rows.map((r) => [
        r.month,
        r.start_date,
        r.end_date,
        line,
        ...COLUMNS.map((c) => (r.metrics ? c.cell(r.metrics) : NA)),
      ]),
    },
  );
}

export default function MonthlyOpsPanel() {
  const { t } = useLanguage();
  const [farms, setFarms] = useState<Row[]>([]);
  const [farmId, setFarmId] = useState<string>(() => getActiveFarmId() || '');
  const [years, setYears] = useState<string[]>([]);
  const [year, setYear] = useState('');
  const [calendar, setCalendar] = useState<
    Array<{ fiscalYear: string; name: string; startDate: string }>
  >([]);
  /** The month range and line filters; empty means the whole year and all lines. */
  const [fromMonth, setFromMonth] = useState('');
  const [toMonth, setToMonth] = useState('');
  const [breedId, setBreedId] = useState('');
  const [breeds, setBreeds] = useState<Row[]>([]);
  const [view, setView] = useState<OpsView>('ALL');
  const [tab, setTab] = useState('table');
  const [report, setReport] = useState<MonthlyOpsReport | null>(null);
  /** The filters the shown report was generated for: the button reads Generated while they still match. */
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/reports/monthly-ops/farms')
      .then((res: any) => setFarms(unwrap<Row[]>(res) || []))
      .catch(() => setFarms([]));
  }, []);
  const companyId =
    farms.find((f) => f.farm_id === farmId)?.company_id ?? getActiveCompanyId();

  // The fiscal years of the Accounting Period Master; the one holding today is chosen to begin with.
  useEffect(() => {
    const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : '';
    api
      .get(`/reports/monthly-ops/years${qs}`)
      .then((res: any) => {
        const data = unwrap<{
          years: string[];
          current: string | null;
          months?: typeof calendar;
        }>(res);
        setYears(data?.years ?? []);
        setCalendar(data?.months ?? []);
        setYear((y) => y || data?.current || data?.years?.[0] || '');
      })
      .catch(() => {
        setYears([]);
        setCalendar([]);
      });
  }, [companyId]);

  // The sow breeds of the chosen farm, for the Line filter.
  useEffect(() => {
    setBreedId('');
    setBreeds([]);
    if (!farmId) return;
    let current = true;
    const qs = new URLSearchParams({ farmId });
    if (companyId) qs.set('companyId', companyId);
    api
      .get(`/reports/monthly-ops/lines?${qs.toString()}`)
      .then((res: any) => current && setBreeds(unwrap<Row[]>(res) || []))
      .catch(() => current && setBreeds([]));
    return () => {
      current = false;
    };
  }, [farmId, companyId]);

  const months = calendar.filter((m) => m.fiscalYear === year);
  const chooseYear = (y: string) => {
    setYear(y);
    setFromMonth('');
    setToMonth('');
  };

  // Rishi, 2 Nov: a changed filter keeps the report on screen and offers Regenerate, as the Farrowing Report does.
  const ready = Boolean(farmId && year);
  const filtersKey = JSON.stringify([
    year,
    farmId,
    fromMonth,
    toMonth,
    breedId,
  ]);
  const upToDate = !!report && generatedKey === filtersKey;
  const generate = async () => {
    if (!ready) return;
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ farmId, year });
      if (companyId) qs.set('companyId', companyId);
      if (fromMonth) qs.set('fromMonth', fromMonth);
      if (toMonth) qs.set('toMonth', toMonth);
      if (breedId) qs.set('breedId', breedId);
      setReport(
        unwrap<MonthlyOpsReport>(
          await api.get(`/reports/monthly-ops?${qs.toString()}`),
        ),
      );
      setGeneratedKey(filtersKey);
    } catch (err: any) {
      setReport(null);
      setGeneratedKey(null);
      setError(err?.message || t('rptLoadFailed'));
    } finally {
      setLoading(false);
    }
  };

  // A report narrowed to one breed has that view alone; otherwise all lines, or the Z-line on its own.
  const shownView: OpsView = report?.breed ? 'BREED' : view;
  const lineLabel = (v: OpsView) =>
    v === 'Z_LINE'
      ? t('mopZLine')
      : v === 'BREED'
        ? (report?.breed?.breed_name ?? '')
        : t('mopAllLines');
  const rows = report?.rows.filter((r) => r.view === shownView) ?? [];
  const views: OpsView[] = report?.breed ? ['BREED'] : ['Z_LINE', 'ALL'];
  const series = views
    .filter((v) => report?.rows.some((r) => r.view === v))
    .map((v) => ({ view: v, label: lineLabel(v) }));
  const points = [...new Set(report?.rows.map((r) => r.start_date) ?? [])].map(
    (start) => {
      const ofMonth = report!.rows.filter((r) => r.start_date === start);
      return {
        month: ofMonth[0].month,
        metrics: Object.fromEntries(ofMonth.map((r) => [r.view, r.metrics])),
      };
    },
  );

  const exportExcel = async () => {
    if (!report) return;
    try {
      await exportMonthlyOpsExcel(report, rows, lineLabel(shownView), t);
    } catch (err: any) {
      setError(err?.message || t('rptLoadFailed'));
    }
  };

  const TH =
    'h-9 whitespace-nowrap border-b px-3 text-[10px] font-semibold uppercase tracking-wider';
  const TD = 'border-b px-3 py-2 align-top text-xs';
  return (
    <div className="flex flex-col gap-4">
      <div
        className="grid grid-cols-1 gap-3 rounded-[var(--radius-md)] border p-4 sm:grid-cols-2 lg:grid-cols-5"
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--border)',
        }}
      >
        <Field label={t('mopYear')} required>
          <SearchableSelect
            ariaLabel={t('mopYear')}
            ariaRequired
            value={year}
            onChange={chooseYear}
            options={years.map((y) => ({ value: y, label: y }))}
            columnHeaders={false}
            placeholder={years.length ? t('mopSelectYear') : t('mopNoYears')}
            disabled={!years.length}
          />
        </Field>
        <Field label={t('rptFarm')} required>
          <SearchableSelect
            ariaLabel={t('rptFarm')}
            ariaRequired
            value={farmId}
            onChange={setFarmId}
            options={farms}
            valueKey="farm_id"
            getLabel={(r) => String(r.farm_name ?? '')}
            placeholder={t('rptSelectFarm')}
          />
        </Field>
        {/* Rishi, 30 Nov: the month range and the line, beside Year and Farm. */}
        <Field label={t('mopMonthFrom')}>
          <SearchableSelect
            ariaLabel={t('mopMonthFrom')}
            value={fromMonth}
            onChange={(v) => {
              setFromMonth(v);
              if (v && toMonth && toMonth < v) setToMonth('');
            }}
            options={months.map((m) => ({
              value: m.startDate,
              label: m.name,
            }))}
            columnHeaders={false}
            onClear={() => setFromMonth('')}
            placeholder={t('mopFirstMonth')}
            disabled={!months.length}
          />
        </Field>
        <Field label={t('mopMonthTo')}>
          <SearchableSelect
            ariaLabel={t('mopMonthTo')}
            value={toMonth}
            onChange={setToMonth}
            options={months
              .filter((m) => !fromMonth || m.startDate >= fromMonth)
              .map((m) => ({ value: m.startDate, label: m.name }))}
            columnHeaders={false}
            onClear={() => setToMonth('')}
            placeholder={t('mopLatestMonth')}
            disabled={!months.length}
          />
        </Field>
        <Field label={t('mopLine')}>
          <SearchableSelect
            ariaLabel={t('mopLine')}
            value={breedId}
            onChange={setBreedId}
            options={breeds}
            valueKey="breed_id"
            getLabel={(r) => String(r.breed_name ?? '')}
            columnHeaders={false}
            onClear={() => setBreedId('')}
            placeholder={t('mopAllLines')}
            disabled={!breeds.length}
          />
        </Field>
        <div className="flex flex-wrap items-end justify-end gap-2 sm:col-span-2 lg:col-span-5">
          {/* Rishi, 2 Nov: Generate; Generated while the filters match the report shown; Regenerate once one changes. */}
          <Button onClick={generate} disabled={!ready || loading || upToDate}>
            {loading ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : upToDate ? (
              <Check className="mr-1.5 h-4 w-4" />
            ) : report ? (
              <RefreshCw className="mr-1.5 h-4 w-4" />
            ) : (
              <Play className="mr-1.5 h-4 w-4" />
            )}
            {t(
              upToDate
                ? 'rptGenerated'
                : report
                  ? 'rptRegenerate'
                  : 'rptGenerate',
            )}
          </Button>
          <Button
            variant="outline"
            onClick={exportExcel}
            disabled={!rows.length}
          >
            <FileSpreadsheet className="mr-1.5 h-4 w-4" />
            {t('rptExportExcel')}
          </Button>
        </div>
      </div>

      <Toast variant="danger" message={error} onClose={() => setError('')} />

      {report && report.rows.length > 0 && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Tabs
            items={[
              { value: 'table', label: t('mopViewTable') },
              { value: 'charts', label: t('mopViewCharts') },
            ]}
            value={tab}
            onChange={setTab}
          />
          {/* Rishi, 30 Nov: the Z-line on its own, or together with the other lines. */}
          {!report.breed && (
            <div
              role="group"
              aria-label={t('mopLineViewLabel')}
              className="flex gap-2"
            >
              {(['ALL', 'Z_LINE'] as const).map((v) => (
                <Button
                  key={v}
                  size="sm"
                  variant={view === v ? 'default' : 'outline'}
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                >
                  {lineLabel(v)}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {!report ? (
        <EmptyState title={t('mopPrompt')} />
      ) : report.rows.length === 0 ? (
        <EmptyState title={t('mopNoRows')} />
      ) : tab === 'charts' ? (
        <MonthlyOpsCharts points={points} series={series} view={shownView} />
      ) : rows.length === 0 ? (
        <EmptyState title={t('mopNoZLine')} />
      ) : (
        <ScrollTable label={t('rptMonthlyOps')}>
          <thead>
            <tr style={{ color: 'var(--text-secondary)' }}>
              <th
                scope="col"
                data-sticky-col="true"
                style={{ ['--sticky-left' as string]: '0rem' }}
                className={`${TH} w-[8rem] min-w-[8rem]`}
              >
                {t('mopMonth')}
              </th>
              <th
                scope="col"
                data-sticky-col="last"
                style={{ ['--sticky-left' as string]: '8rem' }}
                className={`${TH} w-[9rem] min-w-[9rem]`}
              >
                {t('mopLine')}
              </th>
              {COLUMNS.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={`${TH} ${c.num ? 'text-right' : ''}`}
                >
                  {t(c.key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr
                key={r.start_date}
                data-group-alt={i % 2 ? 'true' : undefined}
              >
                <td
                  data-sticky-col="true"
                  style={{ ['--sticky-left' as string]: '0rem' }}
                  className={`${TD} w-[8rem]`}
                >
                  <div
                    className="font-medium"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {r.month}
                  </div>
                  <div
                    className="text-[10px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {formatDate(r.start_date)} – {formatDate(r.end_date)}
                  </div>
                </td>
                <td
                  data-sticky-col="last"
                  style={{ ['--sticky-left' as string]: '8rem' }}
                  className={`${TD} w-[9rem]`}
                >
                  {lineLabel(r.view)}
                </td>
                {COLUMNS.map((c) => (
                  <td
                    key={c.key}
                    className={`${TD} ${c.num ? 'text-right tabular-nums' : ''}`}
                  >
                    <div
                      className="whitespace-pre-line"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {r.metrics ? c.cell(r.metrics) : NA}
                    </div>
                    {c.hint && r.metrics && (
                      <div
                        className="text-[10px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {c.hint(r.metrics)}
                      </div>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
    </div>
  );
}
