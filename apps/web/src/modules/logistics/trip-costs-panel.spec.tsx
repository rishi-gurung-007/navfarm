import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TripCostsPanel } from './trip-costs-panel';

jest.mock('@/hooks/useLanguage', () => {
  const { translations } = jest.requireActual('@/utils/translations');
  const t = (key: string, vars?: Record<string, string>) =>
    String((translations.en as Record<string, string>)[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m, n) => vars?.[n] ?? '');
  return { useLanguage: () => ({ t }) };
});
jest.mock('@/services/api-client', () => ({ api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() } }));
jest.mock('@/components/ui/confirm-dialog', () => ({ confirmAction: jest.fn() }));
jest.mock('@/components/ui/toast', () => ({ showToast: { success: jest.fn(), error: jest.fn() } }));
// A company whose base currency is not the dollar: the panel must print this one.
jest.mock('@/hooks/useCompanyCurrency', () => {
  const actual = jest.requireActual('@/hooks/useCompanyCurrency');
  const currency = { currency_id: 'c1', iso_code: 'ZWG', currency_name: 'ZiG', symbol: 'ZiG', symbol_position: 'PREFIX', decimal_places: 2 };
  return { ...actual, useCompanyCurrency: () => ({ currency, ready: true, formatMoney: (a: unknown) => actual.formatMoney(a, currency) }) };
});

const { confirmAction } = jest.requireMock('@/components/ui/confirm-dialog') as { confirmAction: jest.Mock };
const { api } = jest.requireMock('@/services/api-client') as { api: Record<'get' | 'post' | 'put' | 'delete', jest.Mock> };

const view = (over: Record<string, unknown> = {}) => ({
  trip_id: 'trip-1', status: 'RETURNED', locked: false, estimate: '400.00', actual: '620.00', variance_pct: 55, variance_limit_pct: 10,
  variance_reason: null,
  lines: [
    { cost_id: 'l-1', cost_type: 'FUEL', amount: '380.00', remarks: null },
    { cost_id: 'l-2', cost_type: 'TOLL', amount: '240.00', remarks: 'Border' },
  ],
  vouchers: [],
  ...over,
});

const voucher = (over: Record<string, unknown>) => ({
  expense_id: 'e-1', document_no: 'EXP000031', farm_name: 'Porta', amount: '406.00', status: 'SUBMITTED', waiting_for: 'FINANCE',
  journal_no: null, rejection_reason: null, remarks: null, ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  api.get.mockResolvedValue({ data: view() });
  confirmAction.mockResolvedValue(true);
});

describe('TripCostsPanel', () => {
  it('shows estimate, actual, variance and the lines, in the company currency', async () => {
    render(<TripCostsPanel tripId="trip-1" />);
    expect(await screen.findByText('ZiG 400.00')).toBeTruthy();
    expect(screen.getByText('ZiG 620.00')).toBeTruthy();
    expect(screen.getByText('+55.00 %')).toBeTruthy();
    expect(screen.getByText('ZiG 380.00')).toBeTruthy();
    expect(screen.getByText('Border')).toBeTruthy();
    expect(document.body.textContent).not.toContain('$');
    expect(api.get).toHaveBeenCalledWith('/logistics/trip/trip-1/costs');
  });

  it('adds a cost line with its type, amount and remarks', async () => {
    api.post.mockResolvedValue({ data: view() });
    render(<TripCostsPanel tripId="trip-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add cost' }));
    fireEvent.change(screen.getByLabelText('Cost type'), { target: { value: 'WAITING' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '25.50' } });
    fireEvent.change(screen.getByLabelText('Remarks'), { target: { value: 'Queue at the border' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/logistics/trip/trip-1/costs', { cost_type: 'WAITING', amount: '25.50', remarks: 'Queue at the border' }),
    );
  });

  it('asks for a reason only above the limit, and holds Submit until it is given', async () => {
    api.post.mockResolvedValue({ data: view({ locked: true }) });
    render(<TripCostsPanel tripId="trip-1" />);
    const submit = await screen.findByRole('button', { name: 'Submit for close' });
    const reason = screen.getByLabelText('Variance reason');
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(reason, { target: { value: 'Diesel price rose' } });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/logistics/trip/trip-1/submit-costs', { variance_reason: 'Diesel price rose' }));
  });

  it('needs no reason exactly at the limit, or when there are no cost lines', async () => {
    api.get.mockResolvedValue({ data: view({ variance_pct: 10 }) });
    const { unmount } = render(<TripCostsPanel tripId="trip-1" />);
    const submit = await screen.findByRole('button', { name: 'Submit for close' });
    expect(screen.queryByLabelText('Variance reason')).toBeNull();
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    unmount();
    api.get.mockResolvedValue({ data: view({ variance_pct: null, lines: [], actual: '0.00' }) });
    render(<TripCostsPanel tripId="trip-1" />);
    const again = await screen.findByRole('button', { name: 'Submit for close' });
    expect(screen.queryByLabelText('Variance reason')).toBeNull();
    expect((again as HTMLButtonElement).disabled).toBe(false);
  });

  it('offers Submit only when the trip has returned', async () => {
    api.get.mockResolvedValue({ data: view({ status: 'IN_TRANSIT' }) });
    render(<TripCostsPanel tripId="trip-1" />);
    await screen.findByText('ZiG 380.00');
    expect(screen.queryByRole('button', { name: 'Submit for close' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add cost' })).toBeTruthy();
  });

  it('after submit the lines are read-only and each farm voucher shows who it waits for', async () => {
    api.get.mockResolvedValue({
      data: view({
        locked: true,
        variance_reason: 'Diesel price rose',
        vouchers: [
          voucher({}),
          voucher({ expense_id: 'e-2', document_no: 'EXP000032', farm_name: 'Grasmere', amount: '714.00', waiting_for: 'HEAD_OF_FARM' }),
          voucher({ expense_id: 'e-3', document_no: 'EXP000033', farm_name: 'Marondera', amount: '10.00', status: 'POSTED', waiting_for: null, journal_no: 'JV-000019' }),
        ],
      }),
    });
    render(<TripCostsPanel tripId="trip-1" />);
    expect(await screen.findByText('EXP000031')).toBeTruthy();
    expect(screen.getByText('Porta')).toBeTruthy();
    expect(screen.getByText('ZiG 406.00')).toBeTruthy();
    expect(screen.getByText('Waiting: Finance')).toBeTruthy();
    expect(screen.getByText('Waiting: Head of Farm')).toBeTruthy();
    expect(screen.getByText('Posted')).toBeTruthy();
    expect(screen.getByText(/JV-000019/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add cost' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Submit for close' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
  });

  it('shows the reason a voucher was rejected and resubmits it corrected', async () => {
    api.get.mockResolvedValue({
      data: view({ locked: true, vouchers: [voucher({ status: 'REJECTED', waiting_for: null, rejection_reason: 'Fuel looks high', remarks: 'first' })] }),
    });
    api.put.mockResolvedValue({ data: view({ locked: true }) });
    render(<TripCostsPanel tripId="trip-1" />);
    expect(await screen.findByText(/Fuel looks high/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Resubmit' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '350.00' } });
    fireEvent.change(screen.getByLabelText('Remarks'), { target: { value: 'Corrected' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send to Finance' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/logistics/voucher/e-1/resubmit', { amount: '350.00', remarks: 'Corrected' }));
  });

  describe('Submit for close', () => {
    it('posts nothing when the confirmation is cancelled', async () => {
      confirmAction.mockResolvedValue(false);
      api.get.mockResolvedValue({ data: view({ variance_pct: 10 }) });
      render(<TripCostsPanel tripId="trip-1" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Submit for close' }));
      await waitFor(() => expect(confirmAction).toHaveBeenCalledTimes(1));
      expect(confirmAction.mock.calls[0][0].message).toContain('locked');
      expect(api.post).not.toHaveBeenCalled();
    });

    it('posts once confirmed', async () => {
      api.get.mockResolvedValue({ data: view({ variance_pct: 10 }) });
      api.post.mockResolvedValue({ data: view({ locked: true }) });
      render(<TripCostsPanel tripId="trip-1" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Submit for close' }));
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/logistics/trip/trip-1/submit-costs', {}));
    });

    it('says plainly that a trip with no cost lines closes', async () => {
      api.get.mockResolvedValue({ data: view({ variance_pct: null, lines: [], actual: '0.00' }) });
      render(<TripCostsPanel tripId="trip-1" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Submit for close' }));
      await waitFor(() => expect(confirmAction).toHaveBeenCalledTimes(1));
      expect(confirmAction.mock.calls[0][0].message).toBe('No costs recorded — this closes the trip.');
    });
  });

  it('shows the vouchers total next to Actual when the trip has vouchers', async () => {
    api.get.mockResolvedValue({
      data: view({ actual: '1000.00', vouchers: [voucher({ expense_id: 'e-1', amount: '750.00' }), voucher({ expense_id: 'e-2', amount: '500.00' })] }),
    });
    render(<TripCostsPanel tripId="trip-1" />);
    expect(await screen.findByText('Vouchers total')).toBeTruthy();
    expect(screen.getByText('ZiG 1,250.00')).toBeTruthy();
    expect(screen.getByText('ZiG 1,000.00')).toBeTruthy();
  });

  it('shows no vouchers total when there are no vouchers', async () => {
    render(<TripCostsPanel tripId="trip-1" />);
    await screen.findByText('ZiG 620.00');
    expect(screen.queryByText('Vouchers total')).toBeNull();
  });
});
