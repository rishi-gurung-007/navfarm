/**
 * The two finance CSV exports: the journal list (one row per line of every entry, header repeated) and the IAS 41 reconciliation statement
 * (every section the page shows plus the per-animal fair value split). Before this the journal page had no export, and the statement's CSV
 * carried the movement lines only and joined cells with bare commas, so an account name with a comma shifted every column after it.
 */
import {
  buildJournalCsv,
  JOURNAL_CSV_HEADERS,
  journalCsvFileName,
} from '../src/components/console/finance/journal-export';
import { buildRollForwardCsv } from '../src/components/console/finance/bio-asset-roll-forward-export';

const t = (key: string, vars?: Record<string, unknown>) =>
  vars ? `${key}:${Object.values(vars).join('|')}` : key;
const rowsOf = (csv: string) => csv.split('\r\n');

describe('journal CSV export', () => {
  const entry = {
    journal_no: 'JE-000007',
    posting_date: '2026-11-02',
    status: 'POSTED',
    source: 'SYSTEM',
    source_document_type: 'GOODS_RECEIPT',
    source_document_no: 'GR-000003',
    description: 'Feed, "starter" bags',
    total_debit: '1500.0000',
    total_credit: '1500.0000',
    created_by_name: 'Tari Admin',
    created_at: '2026-11-02T09:15:00.000Z',
    posted_by_name: 'Tari Admin',
    posted_at: '2026-11-02 09:16:00',
  };

  it("writes one row per line, with the entry's header on each and every column in its place", () => {
    const csv = buildJournalCsv([
      {
        ...entry,
        line_no: 1,
        account_code: '1300',
        account_name: 'Feed Inventory',
        cost_center_code: 'CC-MUL100',
        cost_center_name: 'Mulgowie',
        nob_code: null,
        lob_code: 'PIGGERY',
        line_description: 'Starter',
        debit_amount: '1500.0000',
        credit_amount: '0.0000',
      },
      {
        ...entry,
        line_no: 2,
        account_code: '2100',
        account_name: 'Payables, trade',
        cost_center_code: null,
        cost_center_name: null,
        nob_code: null,
        lob_code: null,
        line_description: null,
        debit_amount: '0.0000',
        credit_amount: '1500.0000',
      },
    ]);
    const [head, first, second] = rowsOf(csv);
    expect(head).toBe(JOURNAL_CSV_HEADERS.join(','));
    expect(first).toBe(
      'JE-000007,2026-11-02,POSTED,SYSTEM,GOODS_RECEIPT,GR-000003,"Feed, ""starter"" bags",1500.0000,1500.0000,Tari Admin,2026-11-02 09:15:00,Tari Admin,2026-11-02 09:16:00,' +
        '1,1300,Feed Inventory,CC-MUL100,Mulgowie,,PIGGERY,Starter,1500.0000,0.0000',
    );
    expect(
      second.endsWith('2,2100,"Payables, trade",,,,,,0.0000,1500.0000'),
    ).toBe(true);
    expect(rowsOf(csv)).toHaveLength(3);
  });

  it('keeps an entry with no lines, so the file lists every entry the filters matched', () => {
    const csv = buildJournalCsv([
      {
        ...entry,
        line_no: null,
        account_code: null,
        debit_amount: null,
        credit_amount: null,
      },
    ]);
    expect(rowsOf(csv)).toHaveLength(2);
    expect(rowsOf(csv)[1].startsWith('JE-000007,2026-11-02,POSTED')).toBe(true);
  });

  it('names the file after the posting dates it covers', () => {
    expect(journalCsvFileName('2026-01-01', '2026-03-31')).toBe(
      'journal-entries_2026-01-01_to_2026-03-31.csv',
    );
    expect(journalCsvFileName('2026-01-01', '')).toBe(
      'journal-entries_2026-01-01_to_today.csv',
    );
    expect(journalCsvFileName('', '')).toMatch(
      /^journal-entries-\d{4}-\d{2}-\d{2}\.csv$/,
    );
  });
});

describe('IAS 41 reconciliation CSV export', () => {
  const statement = {
    dateFrom: '2026-01-01',
    dateTo: '2026-11-30',
    transactionCount: 42,
    openingCarryingValue: 1000,
    closingCarryingValue: 1450,
    movements: {
      acquisitions: 300,
      growthCapitalization: 200,
      amortization: -50,
      fairValueAdjustments: 25,
      harvestTransfers: -25,
      disposals: 0,
      netMovement: 450,
    },
    fairValueSplit: {
      total: {
        weight_and_head: 20,
        price: 5,
        cost_and_exits: 0,
        first_valuation: 0,
        not_split: 0,
      },
      lines: [
        {
          entry_id: 'e1',
          subject: 'SOW-001',
          kind: 'ANIMAL',
          posting_date: '2026-06-30T00:00:00.000Z',
          adjustment: 25,
          weight_and_head: 20,
          price: 5,
          cost_and_exits: 0,
          first_valuation: 0,
          not_split: 0,
        },
      ],
    },
    assetTypeBreakdown: { batchCarryingValue: 450, animalCarryingValue: 1000 },
    glReconciliation: {
      available: true,
      status: 'AVAILABLE',
      totalGlBalance: 1450,
      variance: 0,
      isReconciled: true,
      glAccounts: [
        {
          account_code: '1050',
          account_name: 'Biological assets, at cost',
          balance: 1450,
        },
      ],
    },
    byProfile: [
      {
        key: 'p1',
        label: 'PROFILE',
        profile_code: 'SOW-BREEDER',
        opening: 1000,
        acquisitions: 0,
        capitalised: 0,
        amortisation: -50,
        fairValue: 25,
        exits: 0,
        closing: 975,
      },
      {
        key: 'b',
        label: 'BATCH_LEVEL',
        profile_code: null,
        opening: 0,
        acquisitions: 300,
        capitalised: 200,
        amortisation: 0,
        fairValue: 0,
        exits: -25,
        closing: 475,
      },
    ],
    costingTieOut: {
      available: true,
      reason: null,
      rows: [
        {
          role: 'AMORTISATION_EXPENSE',
          account_code: '5200',
          basis: 'PERIOD',
          ledger: 50,
          gl: 48,
          difference: 2,
          reconciled: false,
        },
      ],
    },
  };

  it('carries every section of the statement, not only the movement lines', () => {
    const rows = rowsOf(
      buildRollForwardCsv(statement, t as any, '2026-01-01', '2026-11-30'),
    );
    expect(rows[0]).toBe('barfCsvTitle');
    expect(rows[1]).toBe('barfCsvPeriod:2026-01-01|2026-11-30');
    expect(rows).toContain('barfCsvTransactions,42');
    expect(rows).toContain('barfClosingCarryingValue,1450');
    expect(rows).toContain('barfCsvReconciledStatus,barfCsvReconciled');
    // An account name with a comma stays in its own column.
    expect(rows).toContain('1050,"Biological assets, at cost",1450');
    expect(rows).toContain('barfBatchCohortAssets,450');
    expect(rows).toContain('barfIndividualTaggedAnimals,1000');
    expect(rows).toContain('SOW-BREEDER,1000,0,0,-50,25,0,975');
    expect(rows).toContain('barfBatchLevelRow,0,300,200,0,0,-25,475');
    expect(rows).toContain(
      '5200,barfRole_AMORTISATION_EXPENSE,barfBasisPeriod,50,48,2,barfTieOutVariance',
    );
    expect(rows).toContain('SOW-001,ANIMAL,2026-06-30,25,20,5,0,0,0');
  });

  it("rounds the report's sums to the ledger's 4 decimals, so float noise never reaches the file", () => {
    const rows = rowsOf(
      buildRollForwardCsv(
        {
          ...statement,
          movements: {
            ...statement.movements,
            amortization: -1700.3901999999998,
          },
        },
        t as any,
        '2026-01-01',
        '2026-11-30',
      ),
    );
    expect(rows).toContain('barfCsvAmortization,-1700.3902');
  });

  it("heads the amount column with the company's currency, not a fixed INR", () => {
    expect(
      rowsOf(
        buildRollForwardCsv(
          statement,
          t as any,
          '2026-01-01',
          '2026-11-30',
          'USD',
        ),
      ),
    ).toContain('barfCsvMovementLine,barfCsvAmountIn:USD');
    expect(
      rowsOf(
        buildRollForwardCsv(statement, t as any, '2026-01-01', '2026-11-30'),
      ),
    ).toContain('barfCsvMovementLine,barfCsvAmountInr');
  });

  it('says why when the GL side or the tie-out cannot be read, instead of printing blanks', () => {
    const rows = rowsOf(
      buildRollForwardCsv(
        {
          ...statement,
          glReconciliation: {
            available: false,
            status: 'UNAVAILABLE',
            reason:
              'GL reconciliation is unavailable for a farm-filtered report.',
          },
          costingTieOut: {
            available: false,
            reason: 'GL journal lines do not carry a farm dimension.',
            rows: [],
          },
        },
        t as any,
        '2026-01-01',
        '2026-11-30',
      ),
    );
    expect(rows).toContain('barfCsvReconciledStatus,UNAVAILABLE');
    expect(rows).toContain(
      'barfCsvReason,GL reconciliation is unavailable for a farm-filtered report.',
    );
    expect(rows).toContain(
      'barfCsvReason,GL journal lines do not carry a farm dimension.',
    );
    expect(rows).not.toContain('barfGeneralLedgerAccounts');
  });
});
