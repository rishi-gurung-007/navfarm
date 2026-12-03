import { escapeCsvCell } from '@/modules/master-data/utils/master-csv';

type Row = Record<string, any>;

/**
 * The journal list as a flat file: one row per line of every entry the page's filters match (GET /journal/export), the entry's own figures
 * repeated on each of its lines, so Finance can filter by account or cost centre in a spreadsheet and still see which entry a line came from.
 * Amounts are the API's, as stored (plain numbers, no thousands separators), so the debits and credits total straight to the trial balance.
 */
export const JOURNAL_CSV_HEADERS = [
  'Journal no',
  'Posting date',
  'Status',
  'Source',
  'Source document type',
  'Source document no',
  'Entry description',
  'Entry total debit',
  'Entry total credit',
  'Created by',
  'Created at',
  'Posted by',
  'Posted at',
  'Line no',
  'Account code',
  'Account name',
  'Cost centre code',
  'Cost centre name',
  'NOB',
  'LOB',
  'Line description',
  'Debit',
  'Credit',
] as const;

const day = (v: unknown) => (v ? String(v).slice(0, 10) : '');
const stamp = (v: unknown) =>
  v ? String(v).slice(0, 19).replace('T', ' ') : '';

export function buildJournalCsv(rows: Row[]): string {
  const out: string[] = [JOURNAL_CSV_HEADERS.join(',')];
  for (const r of rows) {
    const cells = [
      r.journal_no,
      day(r.posting_date),
      r.status,
      r.source,
      r.source_document_type,
      r.source_document_no,
      r.description,
      r.total_debit,
      r.total_credit,
      r.created_by_name,
      stamp(r.created_at),
      r.posted_by_name,
      stamp(r.posted_at),
      r.line_no,
      r.account_code,
      r.account_name,
      r.cost_center_code,
      r.cost_center_name,
      r.nob_code,
      r.lob_code,
      r.line_description,
      r.debit_amount,
      r.credit_amount,
    ];
    out.push(cells.map(escapeCsvCell).join(','));
  }
  return out.join('\r\n');
}

/** The file name says which posting dates it covers, so two exports of different periods never overwrite each other. */
export function journalCsvFileName(dateFrom?: string, dateTo?: string): string {
  if (!dateFrom && !dateTo)
    return `journal-entries-${new Date().toISOString().slice(0, 10)}.csv`;
  return `journal-entries_${dateFrom || 'start'}_to_${dateTo || 'today'}.csv`;
}
