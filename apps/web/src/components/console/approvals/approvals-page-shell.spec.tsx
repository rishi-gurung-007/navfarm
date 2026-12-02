import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApprovalsPageShell } from './approvals-page-shell';

jest.mock('next/navigation', () => {
  const router = { replace: jest.fn(), push: jest.fn() };
  return { useRouter: () => router };
});
jest.mock('@/hooks/useLanguage', () => {
  const { translations } = jest.requireActual('@/utils/translations');
  const t = (key: string, vars?: Record<string, string>) =>
    String((translations.en as Record<string, string>)[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m, n) => vars?.[n] ?? '');
  return { useLanguage: () => ({ t }) };
});
jest.mock('@/hooks/useAuth', () => {
  const user = { userId: 'u-1', userType: 'STANDARD_USER' };
  return {
  getStoredUser: () => user,
  getActiveCompanyId: () => 'co-1',
  getActiveOperationalAreaId: () => null,
  };
});
jest.mock('@/hooks/useCompanyCurrency', () => {
  const actual = jest.requireActual('@/hooks/useCompanyCurrency');
  const result = { currency: null };
  return { ...actual, useCompanyCurrency: () => result };
});
jest.mock('@/services/api-client', () => ({ api: { get: jest.fn(), post: jest.fn() } }));

const { api } = jest.requireMock('@/services/api-client') as { api: Record<'get' | 'post', jest.Mock> };

const request = (doc_type: string) => ({
  request_id: 'req-1', doc_type, doc_no: 'EXP000031', title: 'Trip cost', status: 'PENDING', cost_impact: '500.00',
});

const openReject = async (docType: string) => {
  api.get.mockImplementation(async (url: string) => (url.startsWith('/approval/counts') ? { PENDING: 1 } : [request(docType)]));
  api.post.mockResolvedValue({});
  render(<ApprovalsPageShell activeTab="PENDING" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
  return screen.findByRole('button', { name: 'Confirm Rejection' });
};

beforeEach(() => jest.resetAllMocks());

describe('ApprovalsPageShell rejection reason', () => {
  it.each(['LOGISTICS_VOUCHER', 'LOGISTICS_VOUCHER_HOF'])('%s cannot be rejected until a reason is typed', async (docType) => {
    const confirm = await openReject(docType);
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByPlaceholderText(/Feed moisture/), { target: { value: '   ' } });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByPlaceholderText(/Feed moisture/), { target: { value: 'Wrong amount' } });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/approval/req-1/reject', { rejection_reason: 'Wrong amount' }));
  });

  it('other document types can still be rejected without a reason', async () => {
    const confirm = await openReject('LOGISTICS_FREIGHT_RATE');
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/approval/req-1/reject', { rejection_reason: undefined }));
  });

  it.each([
    ['LOGISTICS_VOUCHER', 'Logistics cost (Finance)'],
    ['LOGISTICS_VOUCHER_HOF', 'Logistics cost (Head of Farm)'],
  ])('%s reads %s: trip and work-order vouchers share it', async (docType, label) => {
    api.get.mockImplementation(async (url: string) => (url.startsWith('/approval/counts') ? { PENDING: 1 } : [request(docType)]));
    render(<ApprovalsPageShell activeTab="PENDING" />);
    expect(await screen.findByText(label)).toBeTruthy();
  });
});
