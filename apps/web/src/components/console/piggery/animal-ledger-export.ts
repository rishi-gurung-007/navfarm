import { escapeCsvCell } from '@/modules/master-data/utils/master-csv';

type Row = Record<string, any>;

export const LEDGER_CSV_HEADERS = [
  'Animal', 'Posting date', 'Entry type', 'Treatment', 'Item', 'Document', 'Reference', 'Quantity', 'UOM', 'Unit cost / rate', 'Amount', 'Journal entry',
  'Debit GL code', 'Debit GL name', 'Debit', 'Credit GL code', 'Credit GL name', 'Credit', 'Journal total', 'Journal id',
] as const;

/** A posting's amount as the GL carries it: unsigned, on the debit of one account and the credit of the other. Blank where it has no journal. */
const glAmount = (e: Row) => (e.journal_no ? Math.abs(Number(e.cost_amount ?? e.amount ?? 0) || 0).toFixed(4) : '');

/**
 * An animal's postings as a flat file for reconciliation: one row per posting, the capitalised ones and the expensed ones, each with its journal number so Finance can
 * tie a row to the journal and the journal to the GL. `Treatment` says whether the posting is in her book value (Capitalised, Amortisation, Fair value, ...) or charged to
 * expense (Expensed); only the first kind adds up to her net. Amounts are as stored, with the sign the ledger gives them.
 *
 * The GL columns say where each posting went: the account its journal debits and the one it credits (code and name), each for this posting's amount, so the
 * rows add up per account. `Journal total` is the whole journal, which is more than the posting where one journal carries others too (a feed issue for a
 * group of animals, a costing run for every animal of the item).
 */
/** The kind a posting is filed under in the file. The screen says "Consumption (expensed)" to tell the two kinds apart in one column; the file has a
 * Treatment column for that, so the type reads plain "Consumption" (or "Overhead") and filters the same as the capitalised rows. */
const csvEntryType = (text: string) => text.replace(/\s*\(expensed\)\s*$/i, '');

export function buildLedgerCsv(entries: Row[], label: (entry: Row) => string, animalCode: string): string {
  const out: string[] = [LEDGER_CSV_HEADERS.join(',')];
  for (const e of entries) {
    const cells = [
      animalCode,
      String(e.posting_date ?? '').slice(0, 10),
      csvEntryType(label(e)),
      e.expensed ? 'Expensed' : 'In book value',
      e.item_code ? `${e.item_code}${e.item_name ? ` ${e.item_name}` : ''}` : '',
      e.document_type,
      e.document_no,
      e.quantity,
      e.uom,
      e.cost_amount_each_unit ?? e.unit_cost,
      e.cost_amount ?? e.amount,
      e.journal_no,
      e.gl_debit_code,
      e.gl_debit_name,
      glAmount(e),
      e.gl_credit_code,
      e.gl_credit_name,
      glAmount(e),
      e.journal_total != null ? Number(e.journal_total).toFixed(4) : '',
      e.journal_id,
    ];
    out.push(cells.map(escapeCsvCell).join(','));
  }
  return out.join('\r\n');
}
