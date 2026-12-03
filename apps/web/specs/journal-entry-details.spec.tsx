/**
 * The journal entry window (/finance/journal, eye icon): header with who created and posted it, debits and credits in the company
 * currency (debits red, credits green) with blank cells instead of N/A, and a totals row that says whether the entry balances.
 */
import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { JournalEntryDetails } from '../src/components/console/finance/journal-entry-details';
import { api } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({ api: { get: jest.fn() } }));
jest.mock('../src/hooks/useLanguage', () => ({
  useLanguage: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key}:${Object.values(vars).join(',')}` : key,
  }),
}));
jest.mock('../src/hooks/useAuth', () => ({ getActiveCompanyId: () => 'co-1' }));

const entry = {
  journal_id: 'j-1',
  company_id: 'co-1',
  journal_no: 'JE-000001',
  status: 'POSTED',
  source: 'SYSTEM',
  source_document_type: 'GOODS_RECEIPT',
  source_document_no: 'GR-000001',
  posting_date: '2026-11-02',
  description: 'Feed received',
  created_at: '2026-11-02 09:15:00',
  created_by_name: 'Tari Admin',
  posted_at: '2026-11-02 09:16:00',
  posted_by_name: 'Tari Admin',
  lines: [
    {
      line_id: 'l2',
      line_no: 2,
      gl_account_id: 'a2',
      account_code: '170100',
      account_name: 'Feed Inventory',
      debit_amount: '600.0000',
      credit_amount: '0.0000',
      nob_id: 'n1',
      lob_id: 'b1',
    },
    {
      line_id: 'l1',
      line_no: 1,
      gl_account_id: 'a1',
      account_code: '210100',
      account_name: 'Trade Payables',
      debit_amount: '0.0000',
      credit_amount: '600.0000',
      nob_id: 'n1',
      lob_id: null,
    },
  ],
};

beforeEach(() => {
  (api.get as jest.Mock).mockImplementation((url: string) => {
    if (url.startsWith('/setup/wizard/company-details'))
      return Promise.resolve({ company: { base_currency_id: 'usd' } });
    if (url === '/currency')
      return Promise.resolve({
        data: [
          {
            currency_id: 'usd',
            iso_code: 'USD',
            symbol: '$',
            symbol_position: 'PREFIX',
            decimal_places: 2,
          },
        ],
      });
    return Promise.resolve({ data: [] });
  });
});

describe('JournalEntryDetails', () => {
  it('shows the header: number, status, source, document, who created and posted it', async () => {
    const onOpenSource = jest.fn();
    render(<JournalEntryDetails entry={entry} onOpenSource={onOpenSource} />);
    expect(screen.getByText('JE-000001')).toBeTruthy();
    expect(screen.getByText('POSTED').className).toContain('var(--success)');
    expect(screen.getByText('jevSourceSystem')).toBeTruthy();
    expect(screen.getByText('Feed received')).toBeTruthy();
    expect(screen.getByText('jsdGoodsReceipt')).toBeTruthy();
    expect(screen.getAllByText('Tari Admin')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'GR-000001' }));
    expect(onOpenSource).toHaveBeenCalled();
  });

  it('shows the posted time as stored, the same way as the created time', async () => {
    // posted_at used to be written in UTC and this view added the offset back; it is the database's clock now, like created_at.
    render(<JournalEntryDetails entry={entry} />);
    expect(screen.getByText('02/11/26 09:15')).toBeTruthy();
    expect(screen.getByText('02/11/26 09:16')).toBeTruthy();
  });

  it('lists lines in order with money in the company currency, blanks for empty sides, debits red and credits green, and a balanced total', async () => {
    render(<JournalEntryDetails entry={entry} />);
    await waitFor(() =>
      expect(screen.getAllByText('$ 600.00').length).toBeGreaterThan(0),
    );
    const rows = screen.getAllByTestId('journal-line');
    expect(within(rows[0]).getByText('Trade Payables')).toBeTruthy();
    expect(within(rows[1]).getByText('Feed Inventory')).toBeTruthy();
    expect(screen.queryByText(/N\/A/)).toBeNull();
    const cells = within(rows[0]).getAllByRole('cell');
    expect(cells[cells.length - 2].textContent).toBe('');
    expect(cells[cells.length - 1].textContent).toBe('$ 600.00');
    expect(screen.queryByText('jevNobLob')).toBeNull();
    // Debits red, credits green.
    expect((cells[cells.length - 1] as HTMLElement).style.color).toBe(
      'var(--success)',
    );
    const debitCells = within(rows[1]).getAllByRole('cell');
    expect((debitCells[debitCells.length - 2] as HTMLElement).style.color).toBe(
      'var(--danger)',
    );
    expect(screen.getByTestId('journal-balance').textContent).toBe(
      'jevBalanced',
    );
  });

  it('says by how much an entry is out of balance, and draft entries show amber and not posted', async () => {
    const draft = {
      ...entry,
      status: 'DRAFT',
      posted_at: null,
      posted_by_name: null,
      lines: [entry.lines[0], { ...entry.lines[1], credit_amount: '550.0000' }],
    };
    render(<JournalEntryDetails entry={draft} />);
    await waitFor(() =>
      expect(screen.getByTestId('journal-balance').textContent).toBe(
        'jevOutOfBalance:$ 50.00',
      ),
    );
    expect(screen.getByText('DRAFT').className).toContain('var(--warning)');
    expect(screen.getByText('jevNotPostedYet')).toBeTruthy();
  });
});
