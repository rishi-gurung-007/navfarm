'use client';

import type { CSSProperties, ReactNode } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  CalendarDays,
  FileText,
  UserRound,
  Send,
  Cpu,
  PenLine,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  TableHeader,
  TableBody,
  TableFooter,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/table';
import { useLanguage } from '@/hooks/useLanguage';
import { useCompanyCurrency } from '@/hooks/useCompanyCurrency';
import { formatDate, formatDateTime } from '@/utils/date-short';
import type { TranslationKeys } from '@/utils/translations';

type Row = Record<string, any>;

/** Status colours shared by the journal list and the entry view: posted green, draft amber, cancelled or reversed red. */
export const JOURNAL_STATUS_VARIANT: Record<
  string,
  'warning' | 'success' | 'danger'
> = {
  DRAFT: 'warning',
  POSTED: 'success',
  CANCELLED: 'danger',
  REVERSED: 'danger',
};

// The source document types the app already names (the same labels the source document window uses).
const SOURCE_TYPE_LABEL: Record<string, TranslationKeys> = {
  GOODS_RECEIPT: 'jsdGoodsReceipt',
  STOCK_ADJUSTMENT: 'jsdStockAdjustment',
  BATCH: 'jsdBatch',
  EXPENSE: 'jsdExpense',
  MILL_PRODUCTION_OUTPUT: 'jsdMillOutput',
};

// Debit and credit each keep one colour through the tiles, the column headings and the amounts.
const DEBIT = 'var(--danger)';
const CREDIT = 'var(--success)';

const cents = (v: unknown) => Math.round((Number(v) || 0) * 100);

const humanize = (code: string) =>
  code
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

function Meta({
  icon,
  label,
  children,
}: {
  icon: ReactNode;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span
        className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
        style={{
          backgroundColor: 'var(--surface)',
          color: 'var(--text-secondary)',
          border: '1px solid var(--border)',
        }}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <p
          className="text-[10px] font-semibold uppercase tracking-wider"
          style={{ color: 'var(--text-muted)' }}
        >
          {label}
        </p>
        <div
          className="text-sm break-words"
          style={{ color: 'var(--text-primary)' }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

function Tile({
  label,
  value,
  tone,
  tint,
  icon,
  className = '',
}: {
  label: string;
  value: ReactNode;
  tone: string;
  tint: string;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`min-w-0 rounded-[var(--radius-md)] border px-3.5 py-3 ${className}`}
      style={{
        borderColor: 'var(--border)',
        backgroundColor: tint,
        borderLeft: `3px solid ${tone}`,
      }}
    >
      <p
        className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider"
        style={{ color: tone }}
      >
        {icon}
        {label}
      </p>
      <p
        className="mt-1 truncate font-mono text-base font-semibold tabular-nums"
        style={{ color: 'var(--text-primary)' }}
      >
        {value}
      </p>
    </div>
  );
}

/**
 * The body of the journal entry window: who and what posted it, the totals and whether they balance, then every line with its account,
 * cost centre and description, debits and credits in the company currency. `entry` is GET /journal/:id.
 */
export function JournalEntryDetails({
  entry,
  onOpenSource,
}: {
  entry: Row;
  onOpenSource?: () => void;
}) {
  const { t } = useLanguage();
  const { formatMoney } = useCompanyCurrency(entry.company_id);

  const lines: Row[] = [...(entry.lines || [])].sort(
    (a, b) => (a.line_no ?? 0) - (b.line_no ?? 0),
  );
  const totalDebit = lines.reduce(
    (s, l) => s + (Number(l.debit_amount) || 0),
    0,
  );
  const totalCredit = lines.reduce(
    (s, l) => s + (Number(l.credit_amount) || 0),
    0,
  );
  const gap = (cents(totalDebit) - cents(totalCredit)) / 100;
  const balanced = gap === 0;

  const hasCostCentre = lines.some((l) => l.cost_center_id);
  const hasDescription = lines.some((l) => l.description);

  const status = String(entry.status || '');
  const statusTone = `var(--${JOURNAL_STATUS_VARIANT[status] ?? 'border'})`;
  const system = entry.source === 'SYSTEM';
  const sourceType = entry.source_document_type as string | undefined;
  const sourceTypeLabel = sourceType
    ? SOURCE_TYPE_LABEL[sourceType]
      ? t(SOURCE_TYPE_LABEL[sourceType])
      : humanize(sourceType)
    : '';

  const money = (v: string | number | null | undefined) =>
    Number(v) > 0 ? formatMoney(v) : '';
  const cell = 'px-3 py-2.5 align-top';
  const amountHead = (color: string): CSSProperties => ({ color });

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* Header */}
      <section
        className="rounded-[var(--radius-md)] border p-4 sm:p-5"
        style={{
          backgroundColor: 'var(--surface-raised)',
          borderColor: 'var(--border)',
          borderTop: `3px solid ${statusTone}`,
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="font-mono text-lg font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            {entry.journal_no}
          </span>
          <Badge variant={JOURNAL_STATUS_VARIANT[status] || 'neutral'} dot>
            {status}
          </Badge>
          <Badge variant={system ? 'info' : 'accent'}>
            {system ? (
              <Cpu className="h-3 w-3" />
            ) : (
              <PenLine className="h-3 w-3" />
            )}
            {system ? t('jevSourceSystem') : t('jevSourceManual')}
          </Badge>
        </div>
        {entry.description && (
          <p
            className="mt-2 text-sm leading-5"
            style={{ color: 'var(--text-secondary)' }}
          >
            {entry.description}
          </p>
        )}

        <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
          <Meta
            icon={<CalendarDays className="h-3.5 w-3.5" />}
            label={t('jpPostingDate')}
          >
            {formatDate(entry.posting_date)}
          </Meta>
          <Meta
            icon={<FileText className="h-3.5 w-3.5" />}
            label={t('jpSourceDocument')}
          >
            {entry.source_document_no ? (
              <>
                {onOpenSource ? (
                  <button
                    type="button"
                    onClick={onOpenSource}
                    className="font-mono font-semibold hover:underline"
                    style={{ color: 'var(--accent)' }}
                    title={t('jsdOpenSource', { no: entry.source_document_no })}
                  >
                    {entry.source_document_no}
                  </button>
                ) : (
                  <span className="font-mono">{entry.source_document_no}</span>
                )}
                {sourceTypeLabel && (
                  <span
                    className="block text-xs"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {sourceTypeLabel}
                  </span>
                )}
              </>
            ) : (
              <span style={{ color: 'var(--text-muted)' }}>
                {t('jevNoSourceDocument')}
              </span>
            )}
          </Meta>
          <Meta
            icon={<UserRound className="h-3.5 w-3.5" />}
            label={t('jevCreated')}
          >
            {entry.created_by_name || (
              <span style={{ color: 'var(--text-muted)' }}>
                {t('jevSystemUser')}
              </span>
            )}
            <span
              className="block text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              {formatDateTime(entry.created_at)}
            </span>
          </Meta>
          <Meta icon={<Send className="h-3.5 w-3.5" />} label={t('jevPosted')}>
            {entry.posted_at ? (
              <>
                {entry.posted_by_name || (
                  <span style={{ color: 'var(--text-muted)' }}>
                    {t('jevSystemUser')}
                  </span>
                )}
                <span
                  className="block text-xs"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {/* Both stamps are the database's clock now, so both read as stored. */}
                  {formatDateTime(entry.posted_at)}
                </span>
              </>
            ) : (
              <span style={{ color: 'var(--warning)' }}>
                {t('jevNotPostedYet')}
              </span>
            )}
          </Meta>
        </div>
      </section>

      {/* Totals */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Tile
          label={t('jevTotalDebit')}
          value={formatMoney(totalDebit)}
          tone={DEBIT}
          tint="var(--surface)"
        />
        <Tile
          label={t('jevTotalCredit')}
          value={formatMoney(totalCredit)}
          tone={CREDIT}
          tint="var(--surface)"
        />
        <Tile
          className="col-span-2 sm:col-span-1"
          label={t('jevBalance')}
          tone={balanced ? 'var(--success)' : 'var(--danger)'}
          tint={balanced ? 'var(--success-muted)' : 'var(--danger-muted)'}
          icon={
            balanced ? (
              <CheckCircle2 className="h-3 w-3" />
            ) : (
              <AlertTriangle className="h-3 w-3" />
            )
          }
          value={
            <span
              data-testid="journal-balance"
              style={{ color: balanced ? 'var(--success)' : 'var(--danger)' }}
            >
              {balanced
                ? t('jevBalanced')
                : t('jevOutOfBalance', { amount: formatMoney(Math.abs(gap)) })}
            </span>
          }
        />
      </div>

      {/* Lines */}
      <section className="min-w-0">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3
            className="text-xs font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            {t('jpLines')}
          </h3>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {t('jevLineCount', { count: lines.length })}
          </span>
        </div>
        <div
          className="max-w-full overflow-x-auto rounded-[var(--radius-md)] border"
          style={{
            backgroundColor: 'var(--surface)',
            borderColor: 'var(--border)',
          }}
          data-testid="journal-lines-scroll"
        >
          <table className="w-full min-w-[560px] border-collapse text-left text-sm">
            <TableHeader>
              <tr>
                <TableHead className="h-auto w-10 px-3 py-2 text-center">
                  #
                </TableHead>
                <TableHead className="h-auto px-3 py-2">
                  {t('jevAccount')}
                </TableHead>
                {hasCostCentre && (
                  <TableHead className="h-auto px-3 py-2">
                    {t('jevCostCentre')}
                  </TableHead>
                )}
                {hasDescription && (
                  <TableHead className="h-auto px-3 py-2">
                    {t('jpDescription')}
                  </TableHead>
                )}
                <TableHead
                  className="h-auto px-3 py-2 text-right"
                  style={amountHead(DEBIT)}
                >
                  {t('jpDebit')}
                </TableHead>
                <TableHead
                  className="h-auto px-3 py-2 text-right"
                  style={amountHead(CREDIT)}
                >
                  {t('jpCredit')}
                </TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {lines.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="px-3 py-6 text-center"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {t('jevNoLines')}
                  </TableCell>
                </TableRow>
              ) : (
                lines.map((l, i) => {
                  const debit = Number(l.debit_amount) > 0;
                  return (
                    <TableRow key={l.line_id ?? i} data-testid="journal-line">
                      <TableCell
                        className={`${cell} text-center font-mono text-xs`}
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {l.line_no ?? i + 1}
                      </TableCell>
                      <TableCell className={cell}>
                        <span className="flex items-start gap-2">
                          <span
                            aria-hidden
                            className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: debit ? DEBIT : CREDIT }}
                          />
                          <span className="min-w-0">
                            <span
                              className="block font-medium"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {l.account_name || l.gl_account_id}
                            </span>
                            {l.account_code && (
                              <span
                                className="block font-mono text-xs"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                {l.account_code}
                              </span>
                            )}
                          </span>
                        </span>
                      </TableCell>
                      {hasCostCentre && (
                        <TableCell
                          className={cell}
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {l.cost_center_id ? (
                            <>
                              {l.cost_center_name || l.cost_center_id}
                              {l.cost_center_code && (
                                <span
                                  className="block font-mono text-xs"
                                  style={{ color: 'var(--text-muted)' }}
                                >
                                  {l.cost_center_code}
                                </span>
                              )}
                            </>
                          ) : null}
                        </TableCell>
                      )}
                      {hasDescription && (
                        <TableCell
                          className={`${cell} text-xs`}
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {l.description || ''}
                        </TableCell>
                      )}
                      <TableCell
                        className={`${cell} whitespace-nowrap text-right font-mono tabular-nums`}
                        style={{ color: DEBIT, fontWeight: 600 }}
                      >
                        {money(l.debit_amount)}
                      </TableCell>
                      <TableCell
                        className={`${cell} whitespace-nowrap text-right font-mono tabular-nums`}
                        style={{ color: CREDIT, fontWeight: 600 }}
                      >
                        {money(l.credit_amount)}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
            <TableFooter>
              <tr
                style={{
                  backgroundColor: 'var(--surface-raised)',
                  borderTop: '2px solid var(--border)',
                }}
              >
                <td
                  colSpan={
                    2 + (hasCostCentre ? 1 : 0) + (hasDescription ? 1 : 0)
                  }
                  className="px-3 py-2.5"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span
                      className="text-xs font-semibold uppercase tracking-wider"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {t('jpTotal')}
                    </span>
                    <Badge variant={balanced ? 'success' : 'danger'}>
                      {balanced ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      {balanced
                        ? t('jevBalanced')
                        : t('jevOutOfBalance', {
                            amount: formatMoney(Math.abs(gap)),
                          })}
                    </Badge>
                  </span>
                </td>
                <td
                  className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-bold tabular-nums"
                  style={{ color: DEBIT }}
                >
                  {formatMoney(totalDebit)}
                </td>
                <td
                  className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-bold tabular-nums"
                  style={{ color: CREDIT }}
                >
                  {formatMoney(totalCredit)}
                </td>
              </tr>
            </TableFooter>
          </table>
        </div>
      </section>
    </div>
  );
}
