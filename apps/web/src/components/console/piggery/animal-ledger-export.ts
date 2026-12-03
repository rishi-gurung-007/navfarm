import { escapeCsvCell } from '@/modules/master-data/utils/master-csv';

type Row = Record<string, any>;

export const LEDGER_CSV_HEADERS = [
  'Animal',
  'Posting date',
  'Parity',
  'Stage',
  'Transaction type',
  'Treatment',
  'Item',
  'Document',
  'Reference',
  'Quantity',
  'UOM',
  'Unit cost / rate',
  'Amount',
  'Journal entry',
  'Debit GL code',
  'Debit GL name',
  'Debit',
  'Credit GL code',
  'Credit GL name',
  'Credit',
  'Journal total',
] as const;

/** Every figure in the file to four places, as the ledger stores amounts: the expensed rows came as 0.500000 and 1.25 beside 0.5000 and 1.2500. Blank stays blank. */
const fixed4 = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(4) : String(value);
};

/** A posting's amount as the GL carries it: unsigned, on the debit of one account and the credit of the other. Blank where it has no journal. */
const glAmount = (e: Row) =>
  e.journal_no
    ? fixed4(Math.abs(Number(e.cost_amount ?? e.amount ?? 0) || 0))
    : '';

/**
 * An animal's postings as a flat file for reconciliation: one row per posting, the capitalised ones and the expensed ones, each with its journal number so Finance can
 * tie a row to the journal and the journal to the GL. `Treatment` says whether the posting is in her book value (Capitalised, Amortisation, Fair value, ...) or charged to
 * expense (Expensed); only the first kind adds up to her net. Amounts are as stored, with the sign the ledger gives them.
 *
 * `Parity` and `Stage` say which litter the cost belongs to and the stage she was in on the day (P0 is the gilt; each later parity runs from the day after the
 * previous weaning to its own weaning day; blank for a male). The journal's internal id is not in the file: it means nothing to a reader, and `Journal entry`
 * (its number) is what Finance looks up.
 *
 * The GL columns say where each posting went: the account its journal debits and the one it credits (code and name), each for this posting's amount, so the
 * rows add up per account. `Journal total` is the whole journal, which is more than the posting where one journal carries others too (a feed issue for a
 * group of animals, a costing run for every animal of the item).
 */
/** The transaction a posting is filed under in the file (Acquisition, Consumption, Amortization, ...; the column was headed "Entry type" until 2 Dec,
 * though entry type in the ledgers means Positive / Negative). The screen says "Consumption (expensed)" to tell the two kinds apart in one column; the
 * file has a Treatment column for that, so the type reads plain "Consumption" (or "Overhead") and filters the same as the capitalised rows. */
const csvEntryType = (text: string) => text.replace(/\s*\(expensed\)\s*$/i, '');

const parityCell = (e: Row) =>
  e.parity_number === null || e.parity_number === undefined
    ? ''
    : `P${e.parity_number}`;

export function buildLedgerCsv(
  entries: Row[],
  label: (entry: Row) => string,
  animalCode: string,
): string {
  const out: string[] = [LEDGER_CSV_HEADERS.join(',')];
  for (const e of entries) {
    const cells = [
      animalCode,
      String(e.posting_date ?? '').slice(0, 10),
      parityCell(e),
      e.stage_name ?? '',
      csvEntryType(label(e)),
      e.expensed ? 'Expensed' : 'In book value',
      e.item_code
        ? `${e.item_code}${e.item_name ? ` ${e.item_name}` : ''}`
        : '',
      e.document_type,
      e.document_no,
      fixed4(e.quantity),
      e.uom,
      fixed4(e.cost_amount_each_unit ?? e.unit_cost),
      fixed4(e.cost_amount ?? e.amount),
      e.journal_no,
      e.gl_debit_code,
      e.gl_debit_name,
      glAmount(e),
      e.gl_credit_code,
      e.gl_credit_name,
      glAmount(e),
      fixed4(e.journal_total),
    ];
    out.push(cells.map(escapeCsvCell).join(','));
  }
  return out.join('\r\n');
}
