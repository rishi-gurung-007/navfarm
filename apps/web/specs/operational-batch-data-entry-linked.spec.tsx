import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import OperationalBatchDataEntry from '../src/components/console/production/operational-batch-data-entry';
import { api } from '../src/services/api-client';

let mockSearch = '';
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mockSearch),
}));

jest.mock('../src/services/api-client', () => ({
  api: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), put: jest.fn() },
}));

jest.mock('../src/hooks/useLanguage', () => {
  const stableT = (key: string, vars?: Record<string, any>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key;
  return { useLanguage: () => ({ t: stableT }) };
});

jest.mock('../src/hooks/useAuth', () => ({
  getActiveCompanyId: jest.fn(() => 'co-test-123'),
  getStoredUser: jest.fn(() => ({ userId: 'u-1', userType: 'TENANT_ADMIN' })),
}));

const get = api.get as jest.Mock;

const row = (id: string, no: string, status: string) => ({
  batch_id: id,
  batch_no: no,
  status,
  start_date: '2026-01-01',
  opening_quantity: 10,
  tracking_mode: 'BATCH_WISE',
});
const FIRST = row('b-first', 'BATCH-000001', 'ACTIVE');

/** The batch list answers ACTIVE rows; a lookup by id answers `linked` unless its own status filter excludes it. */
function serve(linked: ReturnType<typeof row> | null | Error) {
  get.mockImplementation((url: string) => {
    if (url.startsWith('/batch?')) {
      const qs = new URLSearchParams(url.split('?')[1]);
      if (!qs.get('batchId')) return Promise.resolve({ data: [FIRST] });
      if (linked instanceof Error) return Promise.reject(linked);
      const wanted = qs.get('status');
      return Promise.resolve({ data: linked && (!wanted || linked.status === wanted) ? [linked] : [] });
    }
    return Promise.resolve({ data: [] });
  });
}
const entryReadsFor = (id: string) =>
  get.mock.calls.filter(([url]) => String(url).startsWith(`/batch/${id}/data-entry`));

describe('Batch Data Entry opened from a link', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearch = '';
  });

  it('says a linked closed batch is not active and opens no other batch', async () => {
    mockSearch = 'batchId=b-closed';
    serve(row('b-closed', 'BATCH-000116', 'CLOSED'));
    render(<OperationalBatchDataEntry />);

    expect(
      await screen.findByText('deLinkedNotActive:{"code":"BATCH-000116","status":"closed"}'),
    ).toBeTruthy();
    expect(screen.queryByText('liveActive')).toBeNull();
    expect(entryReadsFor('b-first')).toHaveLength(0);
    expect(entryReadsFor('b-closed')).toHaveLength(0);
  });

  it('says when the linked batch is not found', async () => {
    mockSearch = 'batchId=b-missing';
    serve(null);
    render(<OperationalBatchDataEntry />);

    expect(await screen.findByText('deLinkedNotFound')).toBeTruthy();
    expect(screen.queryByText('liveActive')).toBeNull();
    expect(entryReadsFor('b-first')).toHaveLength(0);
  });

  it('shows the error and opens no other batch when the linked batch cannot be checked', async () => {
    mockSearch = 'batchId=b-closed';
    serve(new Error('Server unavailable'));
    render(<OperationalBatchDataEntry />);

    expect(
      await screen.findByText('deLinkedError:{"error":"Server unavailable"}'),
    ).toBeTruthy();
    expect(screen.queryByText('liveActive')).toBeNull();
    expect(entryReadsFor('b-first')).toHaveLength(0);
  });

  it('opens a batch only when the user picks it after a blocked link', async () => {
    mockSearch = 'batchId=b-closed';
    serve(row('b-closed', 'BATCH-000116', 'CLOSED'));
    render(<OperationalBatchDataEntry />);
    await screen.findByText(/^deLinkedNotActive/);

    fireEvent.click(screen.getByRole('button', { name: 'activeProductionBatch' }));
    await screen.findByRole('option', { name: /BATCH-000001/ });
    expect(screen.queryByRole('option', { name: /BATCH-000116/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /BATCH-000001/ }));

    await waitFor(() => expect(entryReadsFor('b-first').length).toBeGreaterThan(0));
    expect(screen.queryByText(/^deLinkedNotActive/)).toBeNull();
    expect(screen.getByText('liveActive')).toBeTruthy();
  });

  it('opens a linked active batch that is past the loaded pages', async () => {
    mockSearch = 'batchId=b-late';
    serve(row('b-late', 'BATCH-000900', 'ACTIVE'));
    render(<OperationalBatchDataEntry />);

    await waitFor(() => expect(entryReadsFor('b-late').length).toBeGreaterThan(0));
    expect(entryReadsFor('b-first')).toHaveLength(0);
  });

  it('opens the first batch when there is no link', async () => {
    serve(null);
    render(<OperationalBatchDataEntry />);

    await waitFor(() => expect(entryReadsFor('b-first').length).toBeGreaterThan(0));
  });
});
