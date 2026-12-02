import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TripsScreen } from './trips-screen';

jest.mock('@/hooks/useLanguage', () => {
  const { translations } = jest.requireActual('@/utils/translations');
  const t = (key: string, vars?: Record<string, string>) =>
    String((translations.en as Record<string, string>)[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m, n) => vars?.[n] ?? '');
  return { useLanguage: () => ({ t }) };
});
jest.mock('@/services/api-client', () => ({ api: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));
jest.mock('@/components/ui/toast', () => ({ showToast: { success: jest.fn(), error: jest.fn() } }));
const auth = { user: null as any };
jest.mock('@/hooks/useAuth', () => {
  const actual = jest.requireActual('@/hooks/useAuth');
  return { ...actual, getStoredUser: () => auth.user };
});
const overrider = {
  userType: 'STANDARD_USER',
  permissions: [{ moduleCode: 'LOGISTICS', resource: 'MAINTENANCE_OVERRIDE', canView: false, canCreate: false, canEdit: false, canApprove: true }],
};

const { api } = jest.requireMock('@/services/api-client') as { api: Record<'get' | 'post' | 'put', jest.Mock> };

const row = {
  trip_id: 'trip-1', trip_no: 'TRP-000001', status: 'PLANNED', route_id: 'r-1', vehicle_id: 'v-1', driver_id: 'd-1',
  planned_departure: '2026-11-13 06:00:00', estimated_arrival: '2026-11-13 09:00:00', estimated_cost: '1250.00', estimate_note: null,
};
const detail = { ...row, route_code: 'R-MILL-F1', vehicle_no: 'ABZ-4821', driver_name: 'Tafadzwa Moyo', lines: [], farm_shares: [] };

beforeEach(() => {
  jest.resetAllMocks();
  auth.user = null;
  api.get.mockImplementation((path: string) => {
    if (path.startsWith('/logistics/trip/trip-1')) return Promise.resolve({ data: detail });
    if (path.startsWith('/logistics/trip')) return Promise.resolve({ data: [row], total: 1 });
    if (path.startsWith('/logistics/route')) return Promise.resolve({ data: [{ route_id: 'r-1', route_code: 'R-MILL-F1' }] });
    if (path.startsWith('/logistics/vehicle')) return Promise.resolve({ data: [{ vehicle_id: 'v-1', registration_no: 'ABZ-4821' }] });
    if (path.startsWith('/logistics/driver')) return Promise.resolve({ data: [{ driver_id: 'd-1', driver_name: 'Tafadzwa Moyo' }] });
    return Promise.resolve({ data: [] });
  });
});

describe('TripsScreen', () => {
  it('lists trips with their route, truck and driver by name', async () => {
    render(<TripsScreen />);
    expect(await screen.findByText('TRP-000001')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('R-MILL-F1')).toBeTruthy());
    expect(screen.getByText('ABZ-4821')).toBeTruthy();
    expect(screen.getByText('Tafadzwa Moyo')).toBeTruthy();
  });

  it('confirms a PLANNED trip, and asks for the HQ reference when the server refuses for it', async () => {
    api.post.mockRejectedValueOnce(new Error('A trip to Colcom needs the HQ approval reference before it is confirmed.'));
    render(<TripsScreen />);
    fireEvent.click(await screen.findByText('TRP-000001'));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.getByText('A trip to Colcom needs the HQ approval reference before it is confirmed.')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/logistics/trip/trip-1/move', { to: 'CONFIRMED' });
    const ref = screen.getByLabelText('HQ Approval Ref.');
    fireEvent.change(ref, { target: { value: 'HQ-77' } });
    api.post.mockResolvedValueOnce({ data: { ...detail, status: 'CONFIRMED' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/logistics/trip/trip-1/move', { to: 'CONFIRMED', hq_approval_ref: 'HQ-77' }));
  });

  it('offers the HQ reference on any refused Confirm, whatever the server says', async () => {
    api.post.mockRejectedValueOnce(new Error('The trip cannot be confirmed yet.'));
    render(<TripsScreen />);
    fireEvent.click(await screen.findByText('TRP-000001'));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.getByText('The trip cannot be confirmed yet.')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('HQ Approval Ref.'), { target: { value: 'HQ-12' } });
    api.post.mockResolvedValueOnce({ data: { ...detail, status: 'CONFIRMED' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/logistics/trip/trip-1/move', { to: 'CONFIRMED', hq_approval_ref: 'HQ-12' }));
  });

  it('has no manual Close step at RETURNED: the trip closes through Submit for close', async () => {
    api.get.mockImplementation((path: string) => {
      if (path === '/logistics/trip/trip-1/costs')
        return Promise.resolve({ data: { trip_id: 'trip-1', status: 'RETURNED', locked: false, estimate: '1250.00', actual: '0.00', variance_pct: null, variance_limit_pct: 10, variance_reason: null, lines: [], vouchers: [] } });
      if (path === '/logistics/trip/trip-1') return Promise.resolve({ data: { ...detail, status: 'RETURNED' } });
      return Promise.resolve({ data: [{ ...row, status: 'RETURNED' }], total: 1 });
    });
    render(<TripsScreen />);
    fireEvent.click(await screen.findByText('TRP-000001'));
    expect(await screen.findByRole('button', { name: 'Submit for close' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close Trip' })).toBeNull();
  });

  it('shows no costs panel before the trip is under way', async () => {
    render(<TripsScreen />);
    fireEvent.click(await screen.findByText('TRP-000001'));
    await screen.findByRole('button', { name: 'Confirm' });
    expect(screen.queryByRole('button', { name: 'Add cost' })).toBeNull();
    expect(api.get).not.toHaveBeenCalledWith('/logistics/trip/trip-1/costs');
  });

  it("shows the trip's recorded override: truck, who, when and why", async () => {
    const overridden = { ...detail, service_override: { vehicle_id: 'v-1', reason: 'Service booked for Monday', by_name: 'Rishi Gurung', at: '2026-12-01 10:15:00' } };
    api.get.mockImplementation((path: string) => {
      if (path === '/logistics/trip/trip-1') return Promise.resolve({ data: overridden });
      if (path.startsWith('/logistics/trip')) return Promise.resolve({ data: [row], total: 1 });
      return Promise.resolve({ data: [] });
    });
    render(<TripsScreen />);
    fireEvent.click(await screen.findByText('TRP-000001'));
    expect(
      await screen.findByText('Overdue service overridden for ABZ-4821 by Rishi Gurung, 01/12/26 10:15: Service booked for Monday'),
    ).toBeTruthy();
  });

  it('offers Override overdue service on a planned trip with a truck, to a holder of the permission, with a required reason', async () => {
    auth.user = overrider;
    const after = { ...detail, service_override: { vehicle_id: 'v-1', reason: 'Booked for Monday', by_name: 'Rishi Gurung', at: '2026-12-01 10:15:00' } };
    api.post.mockResolvedValue({ data: after });
    render(<TripsScreen />);
    fireEvent.click(await screen.findByText('TRP-000001'));
    fireEvent.click(await screen.findByRole('button', { name: 'Override overdue service' }));
    const go = screen.getByRole('button', { name: 'Override' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason for the override'), { target: { value: 'Booked for Monday' } });
    fireEvent.click(go);
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/logistics/trip/trip-1/override-service', { vehicle_id: 'v-1', reason: 'Booked for Monday' }),
    );
    expect(await screen.findByText(/Overdue service overridden for ABZ-4821/)).toBeTruthy();
  });

  it('offers no override without the permission, without a truck, or once the trip has left', async () => {
    render(<TripsScreen />);
    fireEvent.click(await screen.findByText('TRP-000001'));
    await screen.findByRole('button', { name: 'Confirm' });
    expect(screen.queryByRole('button', { name: 'Override overdue service' })).toBeNull();
  });

  it.each([
    ['no truck', { vehicle_id: null, vehicle_no: null }],
    ['in transit', { status: 'IN_TRANSIT' }],
  ])('offers no override with %s', async (_name, over) => {
    auth.user = overrider;
    api.get.mockImplementation((path: string) => {
      if (path === '/logistics/trip/trip-1/costs') return Promise.reject(new Error('n/a'));
      if (path === '/logistics/trip/trip-1') return Promise.resolve({ data: { ...detail, ...over } });
      if (path.startsWith('/logistics/trip')) return Promise.resolve({ data: [row], total: 1 });
      return Promise.resolve({ data: [] });
    });
    render(<TripsScreen />);
    fireEvent.click(await screen.findByText('TRP-000001'));
    await screen.findByText('Back to trips');
    await screen.findByText('R-MILL-F1');
    expect(screen.queryByRole('button', { name: 'Override overdue service' })).toBeNull();
  });
});
