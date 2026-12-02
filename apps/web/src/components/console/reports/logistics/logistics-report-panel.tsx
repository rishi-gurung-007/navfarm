'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, FileSpreadsheet, Loader2, Play, RefreshCw } from 'lucide-react';
import { api } from '@/services/api-client';
import { getActiveCompanyId } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { formatDateTime } from '@/utils/date-short';
import { Button } from '@/components/ui/button';
import { DateInput } from '@/components/ui/date-input';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { ScrollTable } from '@/components/ui/scroll-table';
import { EmptyState } from '@/components/ui/states';
import { Tabs } from '@/components/ui/tabs';
import { Toast } from '@/components/ui/toast';
import { NA } from '@/utils/na';
import { downloadExcel } from '@/utils/excel-export';
import LogisticsReportCharts from './logistics-report-charts';
import type {
  FilterDef,
  FilterOption,
  ReportData,
  ReportDef,
  TotalDef,
} from './report-types';

function unwrap<T = any>(res: any): T {
  return (Array.isArray(res) ? res : (res?.data ?? res)) as T;
}

/** A total as shown: grouped, two decimals for money, `NA` when unknown, the currency code after an amount. */
function totalText(
  d: TotalDef,
  v: number | null | undefined,
  currency: string | null,
) {
  if (v === null || v === undefined || !Number.isFinite(v)) return NA;
  const text = d.money
    ? v.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  const suffix =
    d.money && currency ? ` ${currency}` : d.unit ? ` ${d.unit}` : '';
  return `${text}${suffix}`;
}

const initialValues = (filters: FilterDef[]) =>
  Object.fromEntries(filters.map((f) => [f.name, f.default ?? '']));

/**
 * Any logistics report (Phase 7), drawn from its definition with the Monthly Ops behaviour: the filter card,
 * Generate / Generated / Regenerate (a changed filter keeps the report shown), Export Excel of the rows on screen, and
 * the Table | Charts tabs fed by the one request. The active company goes as `companyId`, as Monthly Ops sends it.
 */
export default function LogisticsReportPanel({ def }: { def: ReportDef<any> }) {
  const { t } = useLanguage();
  const company = getActiveCompanyId() || '';
  const [values, setValues] = useState<Record<string, string>>(() =>
    initialValues(def.filters),
  );
  const [options, setOptions] = useState<Record<string, FilterOption[]>>({});
  const [tab, setTab] = useState('table');
  const [report, setReport] = useState<ReportData<any> | null>(null);
  /** The filters the shown report was generated for: the button reads Generated while they still match. */
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  /** The filters line of the shown report, fixed when it was generated: the Excel sheet states what the rows are for. */
  const [generatedInfo, setGeneratedInfo] = useState('');
  /** The company the pickers were last filled for. */
  const optionsCompany = useRef(company);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // The pickers' choices, for the active company; a list that cannot be read leaves its picker empty.
  useEffect(() => {
    let current = true;
    // Another company's truck (or route, farm…) means nothing here: a switch clears what was picked from a list.
    if (optionsCompany.current !== company) {
      optionsCompany.current = company;
      setValues((v) => ({
        ...v,
        ...Object.fromEntries(
          def.filters
            .filter((f) => f.kind === 'select' && f.options)
            .map((f) => [f.name, f.default ?? '']),
        ),
      }));
    }
    for (const f of def.filters) {
      if (f.kind !== 'select' || !f.options) continue;
      Promise.resolve()
        .then(() => f.options!({ company }))
        .then(
          (list) => current && setOptions((o) => ({ ...o, [f.name]: list })),
        )
        .catch(() => current && setOptions((o) => ({ ...o, [f.name]: [] })));
    }
    return () => {
      current = false;
    };
  }, [def, company]);

  const setValue = (name: string, value: string) =>
    setValues((v) => ({ ...v, [name]: value }));

  /** What the report uses for a filter: the value entered, else the filter's default. */
  const used = (f: FilterDef) => values[f.name] || f.default || '';
  /** A number outside 0…max (or not whole) is stopped here, before the API refuses it. */
  const numberError = (f: FilterDef) => {
    const v = values[f.name];
    if (f.kind !== 'number' || !v) return '';
    const n = Number(v);
    const fits = Number.isInteger(n) && n >= 0 && (f.max == null || n <= f.max);
    if (fits) return '';
    return f.max == null
      ? t('lgrNumberMin', { min: 0 })
      : t('lgrNumberRange', { min: 0, max: f.max });
  };
  const ready = def.filters.every(
    (f) => (!f.required || values[f.name]) && !numberError(f),
  );
  const filtersKey = JSON.stringify([company, values]);
  const upToDate = !!report && generatedKey === filtersKey;
  const rows = report?.rows ?? [];

  const generate = async () => {
    if (!ready) return;
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      for (const f of def.filters) if (used(f)) qs.set(f.name, used(f));
      if (company) qs.set('companyId', company);
      setReport(
        unwrap<ReportData<any>>(
          await api.get(`${def.endpoint}?${qs.toString()}`),
        ),
      );
      setGeneratedKey(filtersKey);
      setGeneratedInfo(
        def.filters
          .map((f) => `${t(f.labelKey)}: ${shownValue(f)}`)
          .join('   '),
      );
    } catch (err: any) {
      setReport(null);
      setGeneratedKey(null);
      setGeneratedInfo('');
      setError(err?.message || t('rptLoadFailed'));
    } finally {
      setLoading(false);
    }
  };

  /** The money column's heading names the currency once the report knows it. */
  const heading = (c: (typeof def.columns)[number]) =>
    c.money && report?.currency
      ? `${t(c.labelKey)} (${report.currency})`
      : t(c.labelKey);
  const totalLines = def.totals
    ? def.totals.map((d) => ({
        d,
        text: totalText(d, report?.totals?.[d.key], report?.currency ?? null),
      }))
    : [];

  const leftOutNote =
    report && report.left_out > 0
      ? t(def.leftOutNoteKey ?? 'lgrLeftOutNote', { count: report.left_out })
      : '';

  /** A filter as the Excel sheet states it: the value used (a picker's by its name), or All. */
  const shownValue = (f: FilterDef) => {
    const v = used(f);
    if (!v) return t('rptAll');
    return options[f.name]?.find((o) => o.value === v)?.label ?? v;
  };

  const exportExcel = async () => {
    if (!report) return;
    try {
      await downloadExcel(
        `${def.fileName}_${report.generated_at.slice(0, 10)}.xlsx`,
        {
          name: t(def.titleKey),
          title: t(def.titleKey),
          info: [
            generatedInfo,
            t('rptGeneratedAt', { at: formatDateTime(report.generated_at) }),
            // The totals of the report generated (the snapshot), as the screen shows them.
            ...totalLines.map(({ d, text }) => `${t(d.labelKey)}: ${text}`),
            ...(totalLines.length && def.totalsNoteKey
              ? [t(def.totalsNoteKey)]
              : []),
          ],
          headers: def.columns.map(heading),
          rows: rows.map((r) => def.columns.map((c) => c.excel(r))),
          note: leftOutNote || undefined,
        },
      );
    } catch (err: any) {
      setError(err?.message || t('rptLoadFailed'));
    }
  };

  const control = (f: FilterDef) => {
    const id = `lgr-filter-${f.name}`;
    const label = t(f.labelKey);
    if (f.kind === 'number')
      return (
        <Input
          id={id}
          type="number"
          min={0}
          max={f.max}
          inputMode="numeric"
          aria-label={label}
          aria-required={f.required || undefined}
          value={values[f.name] ?? ''}
          onChange={(e) => setValue(f.name, e.target.value)}
        />
      );
    if (f.kind === 'date')
      return (
        <DateInput
          id={id}
          aria-label={label}
          value={values[f.name] ?? ''}
          onChange={(e) => setValue(f.name, e.target.value)}
          className="nf-input w-full"
        />
      );
    return (
      <SearchableSelect
        ariaLabel={label}
        ariaRequired={f.required}
        value={values[f.name] ?? ''}
        onChange={(v) => setValue(f.name, v)}
        options={options[f.name] ?? []}
        columnHeaders={false}
        onClear={f.required ? undefined : () => setValue(f.name, '')}
        placeholder={t(f.required ? 'lgrSelect' : 'rptAll')}
      />
    );
  };

  const [first, ...rest] = def.columns;
  const TH =
    'h-9 whitespace-nowrap border-b px-3 text-[10px] font-semibold uppercase tracking-wider';
  const TD = 'border-b px-3 py-2 align-top text-xs';
  const cell = (c: (typeof def.columns)[number], r: any) => {
    const text = c.cell(r);
    const hint = c.hint?.(r);
    return (
      <>
        <div
          className="whitespace-pre-line"
          style={{ color: 'var(--text-primary)' }}
        >
          {text || NA}
        </div>
        {hint && (
          <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
            {hint}
          </div>
        )}
      </>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div
        className="grid grid-cols-1 gap-3 rounded-[var(--radius-md)] border p-4 sm:grid-cols-2 lg:grid-cols-4"
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--border)',
        }}
      >
        {def.filters.map((f) => (
          <Field
            key={f.name}
            label={t(f.labelKey)}
            htmlFor={f.kind === 'select' ? undefined : `lgr-filter-${f.name}`}
            required={f.required}
            error={numberError(f) || undefined}
          >
            {control(f)}
          </Field>
        ))}
        <div className="flex flex-wrap items-end justify-end gap-2 sm:col-span-2 lg:col-span-4">
          {/* As Monthly Ops: Generate; Generated while the filters match the report shown; Regenerate once one changes. */}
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

      {rows.length > 0 && totalLines.length > 0 && (
        <div
          className="flex flex-col gap-1 rounded-[var(--radius-md)] border px-4 py-3"
          style={{
            backgroundColor: 'var(--surface)',
            borderColor: 'var(--border)',
          }}
        >
          <div className="flex flex-wrap gap-x-8 gap-y-2">
            {totalLines.map(({ d, text }) => (
              <div key={d.key} className="flex flex-col">
                <span
                  className="text-[10px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {t(d.labelKey)}
                </span>
                <span
                  data-testid={`lgr-total-${d.key}`}
                  className="text-sm font-semibold tabular-nums"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {text}
                </span>
              </div>
            ))}
          </div>
          {def.totalsNoteKey && (
            <span
              className="text-[12px]"
              style={{ color: 'var(--text-muted)' }}
            >
              {t(def.totalsNoteKey)}
            </span>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <Tabs
          items={[
            { value: 'table', label: t('mopViewTable') },
            { value: 'charts', label: t('mopViewCharts') },
          ]}
          value={tab}
          onChange={setTab}
        />
      )}

      {!report ? (
        <EmptyState title={t('lgrPrompt')} />
      ) : rows.length === 0 ? (
        <EmptyState title={t('lgrNoRows')} />
      ) : tab === 'charts' ? (
        <LogisticsReportCharts
          charts={def.charts}
          rows={rows}
          totals={report.totals}
        />
      ) : (
        <ScrollTable label={t(def.titleKey)}>
          <thead>
            <tr style={{ color: 'var(--text-secondary)' }}>
              <th
                scope="col"
                data-sticky-col="last"
                style={{ ['--sticky-left' as string]: '0rem' }}
                className={`${TH} ${first.num ? 'text-right' : ''}`}
              >
                {heading(first)}
              </th>
              {rest.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={`${TH} ${c.num ? 'text-right' : ''}`}
                >
                  {heading(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr
                key={i}
                data-group-alt={i % 2 ? 'true' : undefined}
                data-strong={def.strongRow?.(r) ? 'true' : undefined}
                className={def.strongRow?.(r) ? 'font-semibold' : undefined}
              >
                <td
                  data-sticky-col="last"
                  style={{ ['--sticky-left' as string]: '0rem' }}
                  className={`${TD} font-medium ${first.num ? 'text-right tabular-nums' : ''}`}
                >
                  {cell(first, r)}
                </td>
                {rest.map((c) => (
                  <td
                    key={c.key}
                    className={`${TD} ${c.num ? 'text-right tabular-nums' : ''}`}
                  >
                    {cell(c, r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}

      {leftOutNote && (
        <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
          {leftOutNote}
        </p>
      )}
    </div>
  );
}
