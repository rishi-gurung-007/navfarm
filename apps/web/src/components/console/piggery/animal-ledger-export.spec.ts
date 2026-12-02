import { buildLedgerCsv, LEDGER_CSV_HEADERS } from './animal-ledger-export';

const label = (e: Record<string, unknown>) => (e.expensed ? 'Consumption (expensed)' : String(e.label ?? 'Consumption'));
const rowsOf = (csv: string) => csv.split('\r\n').map((line) => line.split(','));
const col = (name: (typeof LEDGER_CSV_HEADERS)[number]) => LEDGER_CSV_HEADERS.indexOf(name);

describe('buildLedgerCsv: the GL columns', () => {
  it('puts the debit and credit account, code and name, beside the journal number, each for the posting\'s own amount', () => {
    const [head, row] = rowsOf(buildLedgerCsv([{
      posting_date: '2026-06-30', label: 'Amortization', document_type: 'BIO_COSTING_RUN', document_no: 'BCR-2026-00059', cost_amount: '-35.2957', journal_no: 'JE-000659', journal_id: 'j1',
      gl_debit_code: '520100', gl_debit_name: 'Amortization Expense - GGP-Imp-F', gl_credit_code: '150110', gl_credit_name: 'Accumulated Amortization - GGP-Imp-F', journal_total: 70.5914,
    }], label, 'PIG-2025-T0112'));
    expect(head.slice(col('Journal entry'), col('Journal id') + 1)).toEqual(['Journal entry', 'Debit GL code', 'Debit GL name', 'Debit', 'Credit GL code', 'Credit GL name', 'Credit', 'Journal total', 'Journal id']);
    expect(row[col('Debit GL code')]).toBe('520100');
    expect(row[col('Debit GL name')]).toBe('Amortization Expense - GGP-Imp-F');
    expect(row[col('Debit')]).toBe('35.2957');
    expect(row[col('Credit GL code')]).toBe('150110');
    expect(row[col('Credit')]).toBe('35.2957');
    expect(row[col('Journal total')]).toBe('70.5914');
    expect(row[col('Journal id')]).toBe('j1');
  });

  it('leaves the GL columns blank for a posting with no journal (a purchase on a goods receipt)', () => {
    const [, row] = rowsOf(buildLedgerCsv([{ posting_date: '2025-12-01', label: 'Acquisition', document_type: 'ANIMAL_REGISTRATION', document_no: 'PIG-1', cost_amount: '3000', journal_no: null, gl_debit_code: null, journal_total: null }], label, 'PIG-1'));
    expect([row[col('Debit GL code')], row[col('Debit')], row[col('Credit')], row[col('Journal total')]]).toEqual(['', '', '', '']);
  });
});
