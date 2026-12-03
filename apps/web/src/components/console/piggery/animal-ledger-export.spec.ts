import { buildLedgerCsv, LEDGER_CSV_HEADERS } from './animal-ledger-export';

const label = (e: Record<string, unknown>) =>
  e.expensed ? 'Consumption (expensed)' : String(e.label ?? 'Consumption');
const rowsOf = (csv: string) =>
  csv.split('\r\n').map((line) => line.split(','));
const col = (name: (typeof LEDGER_CSV_HEADERS)[number]) =>
  LEDGER_CSV_HEADERS.indexOf(name);

describe('buildLedgerCsv: the GL columns', () => {
  it("puts the debit and credit account, code and name, beside the journal number, each for the posting's own amount", () => {
    const [head, row] = rowsOf(
      buildLedgerCsv(
        [
          {
            posting_date: '2026-06-30',
            label: 'Amortization',
            document_type: 'BIO_COSTING_RUN',
            document_no: 'BCR-2026-00059',
            cost_amount: '-35.2957',
            journal_no: 'JE-000659',
            journal_id: 'j1',
            gl_debit_code: '520100',
            gl_debit_name: 'Amortization Expense - GGP-Imp-F',
            gl_credit_code: '150110',
            gl_credit_name: 'Accumulated Amortization - GGP-Imp-F',
            journal_total: 70.5914,
          },
        ],
        label,
        'PIG-2025-T0112',
      ),
    );
    expect(head.slice(col('Journal entry'))).toEqual([
      'Journal entry',
      'Debit GL code',
      'Debit GL name',
      'Debit',
      'Credit GL code',
      'Credit GL name',
      'Credit',
      'Journal total',
    ]);
    expect(row[col('Debit GL code')]).toBe('520100');
    expect(row[col('Debit GL name')]).toBe('Amortization Expense - GGP-Imp-F');
    expect(row[col('Debit')]).toBe('35.2957');
    expect(row[col('Credit GL code')]).toBe('150110');
    expect(row[col('Credit')]).toBe('35.2957');
    expect(row[col('Journal total')]).toBe('70.5914');
  });

  it('leaves the GL columns blank for a posting with no journal (a purchase on a goods receipt)', () => {
    const [, row] = rowsOf(
      buildLedgerCsv(
        [
          {
            posting_date: '2025-12-01',
            label: 'Acquisition',
            document_type: 'ANIMAL_REGISTRATION',
            document_no: 'PIG-1',
            cost_amount: '3000',
            journal_no: null,
            gl_debit_code: null,
            journal_total: null,
          },
        ],
        label,
        'PIG-1',
      ),
    );
    expect([
      row[col('Debit GL code')],
      row[col('Debit')],
      row[col('Credit')],
      row[col('Journal total')],
    ]).toEqual(['', '', '', '']);
  });
});

describe('buildLedgerCsv: what Finance reads', () => {
  it('has no journal id: the internal key meant nothing in the file, the journal number is what is looked up', () => {
    const csv = buildLedgerCsv(
      [
        {
          posting_date: '2026-11-06',
          journal_no: 'JE-001288',
          journal_id: '38b54b5b-0462-454a-8876-bfbdffcb1bd6',
          cost_amount: '1.25',
        },
      ],
      label,
      'PIG-2026-T02',
    );
    expect(LEDGER_CSV_HEADERS).not.toContain('Journal id' as never);
    expect(csv).not.toContain('38b54b5b-0462-454a-8876-bfbdffcb1bd6');
    expect(csv).toContain('JE-001288');
  });

  it('says which parity and stage each posting is in, right after its date, and leaves both blank for a male', () => {
    const [head, sow, boar] = rowsOf(
      buildLedgerCsv(
        [
          {
            posting_date: '2026-07-09',
            parity_number: 0,
            stage_name: 'Quarantine',
            cost_amount: '1.25',
          },
          {
            posting_date: '2026-07-10',
            parity_number: null,
            stage_name: null,
            cost_amount: '1.25',
          },
        ],
        label,
        'PIG-2026-T02',
      ),
    );
    expect(head.slice(0, 5)).toEqual([
      'Animal',
      'Posting date',
      'Parity',
      'Stage',
      'Transaction type',
    ]);
    expect(LEDGER_CSV_HEADERS).not.toContain('Entry type' as never);
    expect([sow[col('Parity')], sow[col('Stage')]]).toEqual([
      'P0',
      'Quarantine',
    ]);
    expect([boar[col('Parity')], boar[col('Stage')]]).toEqual(['', '']);
  });

  it('writes every figure to four places, the expensed rows as the capitalised ones', () => {
    const [, expensed, capitalised] = rowsOf(
      buildLedgerCsv(
        [
          {
            posting_date: '2026-11-06',
            expensed: true,
            quantity: '2.5000',
            cost_amount_each_unit: '0.500000',
            cost_amount: '1.25',
            item_code: 'ICAT-004-ITM-0002',
            uom: 'KG',
          },
          {
            posting_date: '2026-01-04',
            quantity: '2.5000',
            cost_amount_each_unit: '0.5000',
            cost_amount: '1.2500',
            item_code: 'ICAT-004-ITM-0002',
            uom: 'KG',
          },
        ],
        label,
        'PIG-2026-T02',
      ),
    );
    const figures = (r: string[]) => [
      r[col('Quantity')],
      r[col('Unit cost / rate')],
      r[col('Amount')],
      r[col('UOM')],
    ];
    expect(figures(expensed)).toEqual(['2.5000', '0.5000', '1.2500', 'KG']);
    expect(figures(capitalised)).toEqual(figures(expensed));
  });
});
