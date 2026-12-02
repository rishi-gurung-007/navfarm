'use client';

import { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  ChevronDown,
  Download,
  Layers,
  Loader2,
} from 'lucide-react';
import { Pagination } from '@/components/ui/pagination';
import { JournalEntryDialog } from '../finance/journal-entry-dialog';
import { downloadCsvFile } from '@/modules/master-data/utils/master-csv';
import { buildLedgerCsv } from './animal-ledger-export';
import {
  BIO_DOCUMENT_LABEL,
  BIO_EVENT_LABEL,
} from '../inventory/bio-asset-ledger-detail';
import {
  formatEntryType,
  formatTransactionType,
} from '../inventory/inventory-ledger-detail';

type Row = Record<string, any>;

interface Formatters {
  date: (value?: string | null) => string;
  money: (value?: number | string | null) => string;
  quantity: (value?: unknown) => string;
}

/** What a posting is called on screen: whatever is consumed reads Consumption; otherwise the event the API read from the row's codes; a manual entry, its document. */
export function postingLabel(entry: Row): string {
  if (entry.expensed)
    return entry.transaction_type === 'OVERHEAD'
      ? 'Overhead (expensed)'
      : 'Consumption (expensed)';
  if (entry.transaction_type === 'CONSUMPTION') return 'Consumption';
  if (entry.event) return BIO_EVENT_LABEL[entry.event] ?? entry.event;
  return `${BIO_DOCUMENT_LABEL[entry.document_type] ?? entry.document_type} · ${formatTransactionType(entry.transaction_type)}`;
}

/** A posting's parity as it reads on screen and in the file: P0 (the gilt), P1, ...; blank for a male. */
export const parityText = (entry: Row): string =>
  entry.parity_number === null || entry.parity_number === undefined
    ? ''
    : `P${entry.parity_number}`;

const amountOf = (entry: Row): number =>
  Number(entry.cost_amount ?? (entry.computed_cost || entry.amount) ?? 0) || 0;
const PAGE_SIZES = [10, 25, 50];

/**
 * An animal's Bio-Asset Ledger postings, as a card that folds away to a one-line summary, with the postings filtered by kind, ordered newest or oldest first,
 * and paged. Folded, it still says how many postings there are, what they add up to (her carrying value) and the date of the last.
 */
export function AnimalLedgerPostings({
  entries,
  loading,
  format,
  animalCode = '',
}: {
  entries: Row[];
  loading: boolean;
  format: Formatters;
  animalCode?: string;
}) {
  const [open, setOpen] = useState(true);
  const [kind, setKind] = useState<string>('ALL');
  const [parity, setParity] = useState<string>('ALL');
  const [newestFirst, setNewestFirst] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [journalId, setJournalId] = useState<string | null>(null);

  const kinds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries)
      counts.set(
        postingLabel(entry),
        (counts.get(postingLabel(entry)) ?? 0) + 1,
      );
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [entries]);

  // Her parities, in order, each with how many postings fall in it. None for a male.
  const parities = useMemo(() => {
    const counts = new Map<number, number>();
    for (const entry of entries)
      if (entry.parity_number !== null && entry.parity_number !== undefined)
        counts.set(
          Number(entry.parity_number),
          (counts.get(Number(entry.parity_number)) ?? 0) + 1,
        );
    return [...counts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([n, count]) => [`P${n}`, count] as [string, number]);
  }, [entries]);
  const hasParity = parities.length > 0;
  const hasStage = entries.some((entry) => entry.stage_name);

  // Her net is what is in her book value; the feed and overhead charged to expense are posted on her too, but add nothing to it.
  const net = useMemo(
    () =>
      entries
        .filter((entry) => !entry.expensed)
        .reduce((sum, entry) => sum + amountOf(entry), 0),
    [entries],
  );
  const expensedTotal = useMemo(
    () =>
      entries
        .filter((entry) => entry.expensed)
        .reduce((sum, entry) => sum + amountOf(entry), 0),
    [entries],
  );
  const last = useMemo(
    () =>
      entries.reduce(
        (latest, entry) =>
          String(entry.posting_date) > latest
            ? String(entry.posting_date)
            : latest,
        '',
      ),
    [entries],
  );

  const shown = useMemo(() => {
    const filtered = entries.filter(
      (entry) =>
        (kind === 'ALL' || postingLabel(entry) === kind) &&
        (parity === 'ALL' || parityText(entry) === parity),
    );
    // Date, then entry number where the rows carry one, so postings of one day keep the order they were made in.
    const sorted = [...filtered].sort(
      (a, b) =>
        String(a.posting_date).localeCompare(String(b.posting_date)) ||
        Number(a.entry_no ?? 0) - Number(b.entry_no ?? 0),
    );
    return newestFirst ? sorted.reverse() : sorted;
  }, [entries, kind, parity, newestFirst]);

  const pageRows = shown.slice((page - 1) * pageSize, page * pageSize);
  const pickKind = (next: string) => {
    setKind(next);
    setPage(1);
  };
  const pickParity = (next: string) => {
    setParity(next);
    setPage(1);
  };
  // Every posting, whatever the filter or page, in the order on screen.
  const exportAll = () => {
    const sorted = [...entries].sort(
      (a, b) =>
        String(a.posting_date).localeCompare(String(b.posting_date)) ||
        Number(a.entry_no ?? 0) - Number(b.entry_no ?? 0),
    );
    downloadCsvFile(
      `bio-asset-postings-${animalCode || 'animal'}-${new Date().toISOString().slice(0, 10)}.csv`,
      buildLedgerCsv(
        newestFirst ? sorted.reverse() : sorted,
        postingLabel,
        animalCode,
      ),
    );
  };

  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] shadow-2xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] px-4 py-3 text-left transition hover:bg-[var(--surface-raised)]/60"
      >
        <span className="flex items-center gap-2">
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform ${open ? '' : '-rotate-90'}`}
          />
          <Layers className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span className="font-bold text-[var(--text-primary)] uppercase tracking-wider text-[11px]">
            Bio-Asset Ledger Postings
          </span>
          <span className="rounded-full bg-[var(--accent)]/10 px-2 py-0.5 text-[10px] font-bold font-mono text-[var(--accent)]">
            {entries.length}
          </span>
        </span>
        {entries.length > 0 && (
          <span className="flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
            <span>
              Book value{' '}
              <span className="font-mono font-bold text-[var(--text-primary)]">
                {format.money(net)}
              </span>
            </span>
            {expensedTotal > 0 && (
              <span className="hidden sm:inline">
                Expensed{' '}
                <span className="font-mono text-[var(--text-secondary)]">
                  {format.money(expensedTotal)}
                </span>
              </span>
            )}
            {last && (
              <span className="hidden sm:inline">
                Last posting{' '}
                <span className="font-mono text-[var(--text-secondary)]">
                  {format.date(last)}
                </span>
              </span>
            )}
            <span className="text-[10px] uppercase tracking-wider">
              {open ? 'Hide' : 'Show'}
            </span>
          </span>
        )}
      </button>

      {open && (
        <div className="border-t border-[var(--border)] px-4 pb-3 pt-3">
          {loading ? (
            <div className="py-8 text-center">
              <Loader2 className="mx-auto h-5 w-5 animate-spin text-[var(--text-muted)]" />
              <p className="mt-2 text-xs text-[var(--text-muted)]">
                Loading ledger entries…
              </p>
            </div>
          ) : entries.length === 0 ? (
            <p className="py-4 text-center text-[var(--text-muted)]">
              No standalone bio-asset ledger entries posted yet. Valuation
              reflects registered acquisition cost.
            </p>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label="Filter postings by kind"
                >
                  {[['ALL', entries.length] as [string, number], ...kinds].map(
                    ([label, count]) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => pickKind(label)}
                        aria-pressed={kind === label}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                          kind === label
                            ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]'
                            : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
                        }`}
                      >
                        {label === 'ALL' ? 'All' : label}{' '}
                        <span className="font-mono opacity-70">{count}</span>
                      </button>
                    ),
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={exportAll}
                    className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--surface-raised)]"
                  >
                    <Download className="h-3 w-3" /> Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewestFirst((v) => !v);
                      setPage(1);
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--surface-raised)]"
                  >
                    <ArrowDownUp className="h-3 w-3" />{' '}
                    {newestFirst ? 'Newest first' : 'Oldest first'}
                  </button>
                </div>
              </div>

              {hasParity && (
                <div
                  className="mb-3 flex flex-wrap items-center gap-1.5"
                  role="group"
                  aria-label="Filter postings by parity"
                >
                  <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Parity
                  </span>
                  {[['ALL', entries.length] as [string, number], ...parities].map(
                    ([label, count]) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => pickParity(label)}
                        aria-pressed={parity === label}
                        title={
                          label === 'P0'
                            ? 'P0: the gilt, from her registration to the day before her first service'
                            : label === 'ALL'
                              ? undefined
                              : `${label}: from the day after the previous weaning to this parity's weaning day`
                        }
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                          parity === label
                            ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]'
                            : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
                        }`}
                      >
                        {label === 'ALL' ? 'All' : label}{' '}
                        <span className="font-mono opacity-70">{count}</span>
                      </button>
                    ),
                  )}
                </div>
              )}

              <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border)]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[10px] uppercase font-bold text-[var(--text-muted)] bg-[var(--surface-raised)]">
                      <th className="px-3 py-2">Posting Date</th>
                      {hasParity && <th className="px-3 py-2">Parity</th>}
                      {hasStage && <th className="px-3 py-2">Stage</th>}
                      {/* What the posting was (Acquisition, Consumption, Amortization, ...): the transaction type, as the inventory ledger calls it. */}
                      <th className="px-3 py-2">Transaction Type</th>
                      <th className="px-3 py-2 text-right">Unit Cost</th>
                      <th className="px-3 py-2 text-right">Quantity</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2">Reference</th>
                      <th className="px-3 py-2">Journal Entry</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {pageRows.map((entry, index) => {
                      const amount = amountOf(entry);
                      return (
                        <tr
                          key={entry.entry_id || entry.ledger_id || index}
                          className="hover:bg-[var(--surface-raised)]/60"
                        >
                          <td className="px-3 py-2 font-mono text-[var(--text-primary)]">
                            {format.date(entry.posting_date)}
                          </td>
                          {hasParity && (
                            <td className="px-3 py-2 font-mono font-semibold text-[var(--text-primary)]">
                              {parityText(entry) || '—'}
                            </td>
                          )}
                          {hasStage && (
                            <td className="px-3 py-2 text-[var(--text-secondary)] whitespace-nowrap">
                              {entry.stage_name || '—'}
                            </td>
                          )}
                          <td className="px-3 py-2 font-semibold text-[var(--text-primary)]">
                            {/* The pair of types and the document are the hover text. */}
                            <span
                              title={
                                entry.expensed
                                  ? `${entry.item_name ?? ''}: charged to expense, not part of her book value`.trim()
                                  : `${formatEntryType(entry.entry_type)} · ${formatTransactionType(entry.transaction_type)} · ${BIO_DOCUMENT_LABEL[entry.document_type] ?? entry.document_type}`
                              }
                            >
                              {postingLabel(entry)}
                            </span>
                            {entry.item_name && (
                              <span className="block text-[10px] font-normal text-[var(--text-muted)]">
                                {entry.item_name}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-[var(--text-secondary)]">
                            {format.money(
                              entry.cost_amount_each_unit ?? entry.unit_cost,
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-[var(--text-secondary)]">
                            {format.quantity(entry.quantity ?? 1)}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono font-bold ${amount < 0 ? 'text-[var(--danger,#dc2626)]' : entry.expensed ? 'text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}
                          >
                            {format.money(
                              entry.cost_amount ??
                                (entry.computed_cost || entry.amount),
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono text-[var(--text-muted)]">
                            {entry.document_no ||
                              entry.posting_reference ||
                              entry.reference ||
                              '—'}
                          </td>
                          <td className="px-3 py-2 font-mono">
                            {entry.journal_id ? (
                              <button
                                type="button"
                                onClick={() => setJournalId(entry.journal_id)}
                                title="Open this journal entry"
                                className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline"
                              >
                                {entry.journal_no}
                              </button>
                            ) : (
                              <span
                                className="text-[var(--text-muted)]"
                                title={
                                  entry.event === 'MORTALITY'
                                    ? 'No journal: her purchase cost was never journalled and she held no capitalised cost, so the GL had nothing to write off.'
                                    : undefined
                                }
                              >
                                —
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <Pagination
                page={page}
                pageSize={pageSize}
                total={shown.length}
                onPageChange={setPage}
                onPageSizeChange={(size) => {
                  setPageSize(size);
                  setPage(1);
                }}
                pageSizeOptions={PAGE_SIZES}
              />
            </>
          )}
        </div>
      )}
      <JournalEntryDialog
        journalId={journalId}
        onClose={() => setJournalId(null)}
      />
    </div>
  );
}
