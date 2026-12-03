import { linkLedgerJournals, postingAccounts } from './animal-ledger-journal';

const row = (over: Record<string, unknown> = {}) =>
  ({
    entry_id: 'e1',
    document_no: 'BATCH-1',
    run_id: null,
    posting_date: '2026-01-05',
    cost_amount: '10.0000',
    bio_asset_item_id: 'item-a',
    ...over,
  }) as any;
const journal = (
  id: string,
  debits: Array<[string, number]>,
  over: Record<string, unknown> = {},
) =>
  ({
    journal_id: id,
    journal_no: `JE-${id}`,
    posting_date: '2026-01-05',
    source_document_no: 'BATCH-1',
    debits: debits.map(([gl_account_id, amount]) => ({
      gl_account_id,
      amount,
    })),
    ...over,
  }) as any;
const accounts = new Map([['item-a', 'acq-a']]);

describe('linkLedgerJournals', () => {
  it('links a row to the one journal of its document and day', () => {
    const links = linkLedgerJournals(
      [row()],
      [
        journal('1', [['acq-a', 50]]),
        journal('2', [['acq-a', 5]], { posting_date: '2026-01-06' }),
      ],
      new Map(),
      accounts,
    );
    expect(links.get('e1')?.journal_no).toBe('JE-1');
  });

  it('with several journals on the day, takes the one that debits her own account for at least her share', () => {
    const links = linkLedgerJournals(
      [row()],
      [
        journal('x', [['acq-b', 50]]),
        journal('y', [['acq-a', 3]]),
        journal('z', [['acq-a', 40]]),
      ],
      new Map(),
      accounts,
    );
    expect(links.get('e1')?.journal_no).toBe('JE-z');
  });

  it('falls back to the journal with a big enough debit elsewhere, an expense journal', () => {
    const links = linkLedgerJournals(
      [row()],
      [journal('x', [['acq-a', 1]]), journal('y', [['exp', 20]])],
      new Map(),
      accounts,
    );
    expect(links.get('e1')?.journal_no).toBe('JE-y');
  });

  it('reads a costing run row by its run number, whatever the day', () => {
    const links = linkLedgerJournals(
      [row({ document_no: null, run_id: 'r1' })],
      [
        journal('r', [['acq-a', 9]], {
          source_document_no: 'BCR-1',
          posting_date: '2026-01-31',
        }),
      ],
      new Map([['r1', 'BCR-1']]),
      accounts,
    );
    expect(links.get('e1')?.journal_no).toBe('JE-r');
  });

  it('leaves a row with no journal unlinked', () => {
    expect(linkLedgerJournals([row()], [], new Map(), accounts).size).toBe(0);
  });
});

describe('linkLedgerJournals for expensed postings', () => {
  it('prefers the expense journal over one that debits her asset account', () => {
    const links = linkLedgerJournals(
      [row({ expensed: true, cost_amount: '10.0000' })],
      [journal('asset', [['acq-a', 50]]), journal('expense', [['exp', 50]])],
      new Map(),
      accounts,
    );
    expect(links.get('e1')?.journal_no).toBe('JE-expense');
  });
});

describe('linkLedgerJournals for a death', () => {
  it('finds the mortality journal of the batch she died in that day, and never a feed journal of that batch', () => {
    const death = row({
      event: 'MORTALITY',
      document_no: 'PIG-1',
      batch_no: 'BATCH-1',
      cost_amount: '-352.5000',
    });
    const feed = journal('feed', [['exp', 400]], {
      description: 'CONSUMPTION - ITEM (BATCH-1)',
    });
    const mortality = journal('dead', [['loss', 352.5]], {
      description: 'Mortality - BATCH-1',
    });
    expect(
      linkLedgerJournals([death], [feed, mortality], new Map(), accounts).get(
        'e1',
      )?.journal_no,
    ).toBe('JE-dead');
    expect(linkLedgerJournals([death], [feed], new Map(), accounts).size).toBe(
      0,
    );
  });
});

describe('postingAccounts (the GL columns of the reconciliation file)', () => {
  const line = (id: string, debit: number, credit: number) => ({
    gl_account_id: id,
    account_code: `C-${id}`,
    account_name: `Name ${id}`,
    debit,
    credit,
  });

  it('names the one account each side of a two-line journal, and the journal total', () => {
    expect(
      postingAccounts(
        { cost_amount: '1.2500' },
        [line('acq', 1.25, 0), line('feed', 0, 1.25)],
        'acq',
      ),
    ).toEqual({
      gl_debit_code: 'C-acq',
      gl_debit_name: 'Name acq',
      gl_credit_code: 'C-feed',
      gl_credit_name: 'Name feed',
      journal_total: 1.25,
    });
  });

  it('in one feed issue for a group, takes her own asset account for the debit; the credit is the one feed line, and the total is the whole issue', () => {
    const issue = [
      line('gp', 5, 0),
      line('p', 5, 0),
      line('loc', 5, 0),
      line('feed', 0, 15),
    ];
    expect(postingAccounts({ cost_amount: '5' }, issue, 'p')).toMatchObject({
      gl_debit_code: 'C-p',
      gl_credit_code: 'C-feed',
      journal_total: 15,
    });
  });

  it('without her own account on the side, takes the line of her size, and failing that names every account rather than guess', () => {
    const issue = [line('a', 3, 0), line('b', 7, 0), line('feed', 0, 10)];
    expect(
      postingAccounts({ cost_amount: '-7' }, issue, 'none').gl_debit_code,
    ).toBe('C-b');
    expect(postingAccounts({ cost_amount: '4' }, issue, 'none')).toMatchObject({
      gl_debit_code: 'C-a / C-b',
      gl_debit_name: 'Name a / Name b',
    });
  });

  it('a costing run for two animals: her accounts, and a journal total of both charges', () => {
    expect(
      postingAccounts(
        { cost_amount: '-35.2957' },
        [line('exp', 70.59, 0), line('accum', 0, 70.59)],
        'acq',
      ),
    ).toMatchObject({
      gl_debit_code: 'C-exp',
      gl_credit_code: 'C-accum',
      journal_total: 70.59,
    });
  });

  it('is empty for a posting with no journal', () => {
    expect(postingAccounts({ cost_amount: '3000' }, [], 'acq')).toEqual({
      gl_debit_code: null,
      gl_debit_name: null,
      gl_credit_code: null,
      gl_credit_name: null,
      journal_total: null,
    });
  });
});
