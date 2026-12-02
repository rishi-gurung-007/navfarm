import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WorkOrdersScreen } from './work-orders-screen';

jest.mock('@/hooks/useLanguage', () => {
  const { translations } = jest.requireActual('@/utils/translations');
  const t = (key: string, vars?: Record<string, string>) =>
    String((translations.en as Record<string, string>)[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m, n) => vars?.[n] ?? '');
  return { useLanguage: () => ({ t }) };
});
jest.mock('@/services/api-client', () => ({ api: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));
jest.mock('@/components/ui/toast', () => ({ showToast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/components/ui/confirm-dialog', () => ({ confirmAction: jest.fn() }));
jest.mock('@/hooks/useCompanyCurrency', () => ({
  useCompanyCurrency: () => ({ formatMoney: (v: unknown) => `ZWG ${Number(v).toFixed(2)}` }),
}));
const auth = { user: null as any };
jest.mock('@/hooks/useAuth', () => {
  const actual = jest.requireActual('@/hooks/useAuth');
  return { ...actual, getStoredUser: () => auth.user };
});

const { api } = jest.requireMock('@/services/api-client') as { api: Record<'get' | 'post' | 'put', jest.Mock> };
const { confirmAction } = jest.requireMock('@/components/ui/confirm-dialog') as { confirmAction: jest.Mock };

const maintenance = (create: boolean, edit: boolean) => ({
  userType: 'STANDARD_USER',
  permissions: [{ moduleCode: 'LOGISTICS', resource: 'MAINTENANCE', canView: true, canCreate: create, canEdit: edit, canApprove: false }],
});

const base = { vehicle_id: 'v-1', vehicle_no: 'VER-T01', plan_id: null, plan_name: null, workshop_name: null, remarks: null, cancel_reason: null,
  started_at: null, completed_at: null, completion_date: null, cost: null, odometer_km: null, is_service_record: false, vouchers: [] };
const scheduled = { ...base, work_order_id: 'wo-4', work_order_no: 'WO-000004', title: 'Brake repair', status: 'SCHEDULED',
  planned_start: '2026-12-08', planned_end: '2026-12-09' };
const running = { ...base, work_order_id: 'wo-3', work_order_no: 'WO-000003', vehicle_id: 'v-2', vehicle_no: 'VER-T02', title: '10,000 km',
  status: 'IN_PROGRESS', planned_start: '2026-12-01', planned_end: '2026-12-02', started_at: '2026-12-01 08:00:00' };
const completed = { ...base, work_order_id: 'wo-2', work_order_no: 'WO-000002', title: 'Annual service', status: 'COMPLETED',
  planned_start: '2026-11-20', planned_end: '2026-11-21', started_at: '2026-11-20 08:00:00', completed_at: '2026-11-21 12:00:00',
  completion_date: '2026-11-21', cost: '420.00',
  vouchers: [{ expense_id: 'e-9', document_no: 'EXP000009', amount: '420.00', status: 'SUBMITTED', waiting_for: 'FINANCE', rejection_reason: null, remarks: null }] };
const rejected = { ...base, work_order_id: 'wo-1', work_order_no: 'WO-000001', title: 'Clutch', status: 'COMPLETED',
  planned_start: '2026-11-10', planned_end: '2026-11-10', started_at: '2026-11-10 08:00:00', completed_at: '2026-11-10 17:00:00',
  completion_date: '2026-11-10', cost: '650.00',
  vouchers: [{ expense_id: 'e-1', document_no: 'EXP000001', amount: '650.00', status: 'REJECTED', waiting_for: null, rejection_reason: 'Wrong amount', remarks: 'Clutch plate' }] };
const orders = [scheduled, running, completed, rejected];

const status = [
  {
    vehicle_id: 'v-1', registration_no: 'VER-T01', vehicle_type: 'BULK_FEED', odometer_km: '52950.0',
    plans: [
      { plan_id: 'p-1', plan_name: '10,000 km service', state: 'OVERDUE', dueKm: 52400, dueDate: null, overKm: 550, overDays: null, beyondGrace: true },
      { plan_id: 'p-2', plan_name: 'Annual service', state: 'OK', dueKm: null, dueDate: '2027-03-14', overKm: null, overDays: null, beyondGrace: false },
    ],
  },
  {
    vehicle_id: 'v-2', registration_no: 'VER-T02', vehicle_type: 'BULK_FEED', odometer_km: null,
    plans: [
      { plan_id: 'p-1', plan_name: '10,000 km service', state: 'NOT_RECORDED', dueKm: 52400, dueDate: null, overKm: null, overDays: null, beyondGrace: false },
      { plan_id: 'p-3', plan_name: 'Brake check', state: 'DUE_SOON', dueKm: null, dueDate: '2026-12-20', overKm: null, overDays: null, beyondGrace: false },
    ],
  },
];
const byType = { vehicle_id: null, vehicle_type: 'BULK_FEED' };
const plans = [
  { plan_id: 'p-1', plan_name: '10,000 km service', ...byType, interval_km: '10000.0', interval_days: null },
  { plan_id: 'p-2', plan_name: 'Annual service', ...byType, interval_km: null, interval_days: 365 },
  { plan_id: 'p-3', plan_name: 'Brake check', ...byType, interval_km: '5000.0', interval_days: 90 },
  { plan_id: 'p-4', plan_name: 'Livestock deck check', vehicle_id: null, vehicle_type: 'LIVESTOCK', interval_km: null, interval_days: 30 },
  { plan_id: 'p-5', plan_name: 'T02 gearbox', vehicle_id: 'v-2', vehicle_type: 'BULK_FEED', interval_km: '1000.0', interval_days: null },
];
const formOptions = {
  vehicles: [
    { vehicle_id: 'v-1', registration_no: 'VER-T01', vehicle_type: 'BULK_FEED' },
    { vehicle_id: 'v-2', registration_no: 'VER-T02', vehicle_type: 'BULK_FEED' },
  ],
  plans,
  workshops: [{ supplier_id: 's-1', supplier_name: 'Porta Motors' }],
};

beforeEach(() => {
  jest.resetAllMocks();
  auth.user = maintenance(true, true);
  confirmAction.mockResolvedValue(true);
  api.get.mockImplementation((path: string) => {
    if (path.startsWith('/logistics/work-order/service-status')) return Promise.resolve({ data: status });
    if (path === '/logistics/work-order/form-options') return Promise.resolve({ data: formOptions });
    const one = /^\/logistics\/work-order\/(wo-\d)$/.exec(path);
    if (one) return Promise.resolve({ data: orders.find((o) => o.work_order_id === one[1]) });
    if (path.startsWith('/logistics/work-order')) return Promise.resolve({ data: orders, total: orders.length });
    return Promise.resolve({ data: [] });
  });
});

const rowOf = async (no: string) => (await screen.findByText(no)).closest('tr') as HTMLElement;

describe('WorkOrdersScreen', () => {
  // Final review (1 Dec): the master lists need their own grants; the pickers must not depend on them.
  it('fills the pickers from the work-order route alone, which the Maintenance grant covers', async () => {
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'New work order' }));
    await screen.findByRole('option', { name: 'VER-T01' });
    const paths = api.get.mock.calls.map((c) => String(c[0]));
    expect(paths).toContain('/logistics/work-order/form-options');
    expect(paths.filter((p) => /^\/(supplier|logistics\/(vehicle|service-plan))/.test(p))).toEqual([]);
  });

  it('shows why the pickers are empty when their list is refused', async () => {
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation((path: string) =>
      path === '/logistics/work-order/form-options' ? Promise.reject(new Error('Insufficient permissions to execute this request.')) : answer(path));
    render(<WorkOrdersScreen />);
    expect(await screen.findByText('Insufficient permissions to execute this request.')).toBeTruthy();
  });

  it.each(['New work order', 'Record last service'])('%s offers only the chosen truck\u2019s service plans, and drops one that stops applying', async (open) => {
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByRole('button', { name: open }));
    await screen.findByRole('option', { name: 'VER-T02' });
    expect(screen.queryByRole('option', { name: 'Annual service' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Truck'), { target: { value: 'v-2' } });
    expect(screen.getByRole('option', { name: 'Annual service' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'T02 gearbox' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Livestock deck check' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Service plan'), { target: { value: 'p-5' } });
    fireEvent.change(screen.getByLabelText('Truck'), { target: { value: 'v-1' } });
    expect((screen.getByLabelText('Service plan') as HTMLSelectElement).value).toBe('');
    expect(screen.queryByRole('option', { name: 'T02 gearbox' })).toBeNull();
  });

  it('lists number, truck, title, status, dates, downtime, cost and voucher state', async () => {
    render(<WorkOrdersScreen />);
    const done = await rowOf('WO-000002');
    expect(within(done).getByText('VER-T01')).toBeTruthy();
    expect(within(done).getByText('Annual service')).toBeTruthy();
    expect(within(done).getByText('Completed')).toBeTruthy();
    expect(within(done).getByText('20/11/26 – 21/11/26')).toBeTruthy();
    expect(within(done).getByText('1 d 4 h')).toBeTruthy();
    expect(within(done).getByText('ZWG 420.00')).toBeTruthy();
    expect(within(done).getByText('EXP000009 · Waiting: Finance')).toBeTruthy();

    const run = await rowOf('WO-000003');
    expect(within(run).getByText('In progress')).toBeTruthy();
    expect(within(run).getByText('from 01/12/26')).toBeTruthy();

    const booked = await rowOf('WO-000004');
    expect(within(booked).getByText('Scheduled')).toBeTruthy();
    expect(within(booked).getByText('08/12/26 – 09/12/26')).toBeTruthy();
    expect(booked.textContent).not.toMatch(/NaN|undefined/);
  });

  it('New posts the booking', async () => {
    api.post.mockResolvedValue({ data: { ...scheduled, work_order_id: 'wo-5', work_order_no: 'WO-000005' } });
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'New work order' }));
    await screen.findByRole('option', { name: 'VER-T01' });
    fireEvent.change(screen.getByLabelText('Truck'), { target: { value: 'v-1' } });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Brake repair' } });
    await screen.findByRole('option', { name: 'Annual service' });
    fireEvent.change(screen.getByLabelText('Service plan'), { target: { value: 'p-2' } });
    await screen.findByRole('option', { name: 'Porta Motors' });
    fireEvent.change(screen.getByLabelText('Workshop'), { target: { value: 's-1' } });
    fireEvent.change(screen.getByLabelText('Planned start'), { target: { value: '2026-12-08' } });
    fireEvent.change(screen.getByLabelText('Planned end'), { target: { value: '2026-12-09' } });
    fireEvent.change(screen.getByLabelText('Remarks'), { target: { value: 'Pads worn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Book' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/logistics/work-order', {
        vehicle_id: 'v-1', title: 'Brake repair', plan_id: 'p-2', workshop_supplier_id: 's-1',
        planned_start: '2026-12-08', planned_end: '2026-12-09', remarks: 'Pads worn',
      }),
    );
  });

  it('shows a refused booking in the server words and keeps the form', async () => {
    api.post.mockRejectedValue(new Error('VER-T01 is on trip TRP-000001 from 08/12/26 to 08/12/26. Book the work order on other dates, or move the trip first.'));
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'New work order' }));
    fireEvent.click(screen.getByRole('button', { name: 'Book' }));
    expect(await screen.findByText(/is on trip TRP-000001/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Book' })).toBeTruthy();
  });

  it('Start asks first and calls its route', async () => {
    api.post.mockResolvedValue({ data: { ...scheduled, status: 'IN_PROGRESS', started_at: '2026-12-08 07:00:00' } });
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByText('WO-000004'));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/logistics/work-order/wo-4/start'));
    expect(confirmAction).toHaveBeenCalled();
  });

  it('Start does nothing when the confirmation is declined', async () => {
    confirmAction.mockResolvedValue(false);
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByText('WO-000004'));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await waitFor(() => expect(confirmAction).toHaveBeenCalled());
    expect(api.post).not.toHaveBeenCalled();
  });

  it('Cancel needs a reason', async () => {
    api.post.mockResolvedValue({ data: { ...running, status: 'CANCELLED', cancel_reason: 'Parts not in stock' } });
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByText('WO-000003'));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel work order' }));
    const go = screen.getByRole('button', { name: 'Cancel the work order' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason for cancelling'), { target: { value: '   ' } });
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason for cancelling'), { target: { value: 'Parts not in stock' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/logistics/work-order/wo-3/cancel', { reason: 'Parts not in stock' }));
  });

  it('Complete sends cost, date, odometer and remarks; its date offers no future day', async () => {
    api.post.mockResolvedValue({ data: { ...running, status: 'COMPLETED', completed_at: '2026-12-02 10:00:00', cost: '420.00' } });
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByText('WO-000003'));
    fireEvent.click(await screen.findByRole('button', { name: 'Complete' }));
    const date = screen.getByLabelText('Completion date');
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    expect(date.getAttribute('max')).toBe(today);
    fireEvent.change(date, { target: { value: '2026-11-30' } });
    fireEvent.change(screen.getByLabelText('Cost'), { target: { value: '420.00' } });
    fireEvent.change(screen.getByLabelText('Odometer (km, optional)'), { target: { value: '52950' } });
    fireEvent.change(screen.getByLabelText('Remarks'), { target: { value: 'Filters changed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Complete the work order' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/logistics/work-order/wo-3/complete', {
        completion_date: '2026-11-30', cost: '420.00', odometer_km: '52950', remarks: 'Filters changed',
      }),
    );
    expect(confirmAction).toHaveBeenCalled();
  });

  it('Record last service posts the truck, plan, date and km; its date offers no future day', async () => {
    api.post.mockResolvedValue({ data: { ...base, work_order_id: 'wo-9', work_order_no: 'WO-000009', status: 'COMPLETED', is_service_record: true } });
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record last service' }));
    await screen.findByRole('option', { name: 'VER-T02' });
    fireEvent.change(screen.getByLabelText('Truck'), { target: { value: 'v-2' } });
    await screen.findByRole('option', { name: '10,000 km service' });
    fireEvent.change(screen.getByLabelText('Service plan'), { target: { value: 'p-1' } });
    const date = screen.getByLabelText('Service date');
    expect(date.getAttribute('max')).toBeTruthy();
    fireEvent.change(date, { target: { value: '2026-10-01' } });
    fireEvent.change(screen.getByLabelText('Odometer (km, optional)'), { target: { value: '42400' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/logistics/work-order/record-service', {
        vehicle_id: 'v-2', plan_id: 'p-1', completion_date: '2026-10-01', odometer_km: '42400',
      }),
    );
  });

  it('a REJECTED voucher shows its reason and Resubmit', async () => {
    api.put.mockResolvedValue({ data: { ...rejected, cost: '600.00', vouchers: [{ ...rejected.vouchers[0], status: 'SUBMITTED', waiting_for: 'FINANCE', amount: '600.00' }] } });
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByText('WO-000001'));
    expect(await screen.findByText('Rejected: Wrong amount')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Resubmit' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '600.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send to Finance' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/logistics/voucher/e-1/resubmit', { amount: '600.00', remarks: 'Clutch plate' }));
    expect(await screen.findByText('Waiting: Finance')).toBeTruthy();
  });

  it('Service status shows each truck’s plans, due km and date, and the state; km never checked reads Not recorded', async () => {
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Service status' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/logistics/work-order/service-status'));

    const overdue = (await screen.findAllByText('10,000 km service'))[0].closest('tr') as HTMLElement;
    expect(within(overdue).getByText('VER-T01')).toBeTruthy();
    expect(within(overdue).getByText('Now 52,950 km')).toBeTruthy();
    expect(within(overdue).getByText('52,400 km')).toBeTruthy();
    expect(within(overdue).getByText('Overdue')).toBeTruthy();
    expect(within(overdue).getByText('Overdue by 550 km')).toBeTruthy();

    const annual = screen.getByText('Annual service').closest('tr') as HTMLElement;
    expect(within(annual).getByText('14/03/27')).toBeTruthy();
    expect(within(annual).getByText('OK')).toBeTruthy();
    // A plan by days only has no km side at all.
    expect(within(annual).queryByText('Not recorded')).toBeNull();

    // VER-T02 has no odometer: its km side is not checked, whatever the plan's due km.
    const noReading = (await screen.findAllByText('10,000 km service'))[1].closest('tr') as HTMLElement;
    expect(within(noReading).getByText('VER-T02')).toBeTruthy();
    expect(within(noReading).getByText('Odometer not recorded')).toBeTruthy();
    expect(within(noReading).getAllByText('Not recorded').length).toBeGreaterThan(0);

    // A km plan with no recorded km: the km side reads Not recorded, never NaN.
    const brake = screen.getByText('Brake check').closest('tr') as HTMLElement;
    expect(within(brake).getByText('Not recorded')).toBeTruthy();
    expect(within(brake).getByText('20/12/26')).toBeTruthy();
    expect(within(brake).getByText('Due soon')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/NaN/);
  });

  const openEdit = async (no = 'WO-000004') => {
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByText(no));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  };
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
  const stored = { ...scheduled, plan_id: 'p-2', plan_name: 'Annual service', workshop_supplier_id: 's-1', workshop_name: 'Porta Motors', remarks: 'Pads worn' };
  const answerWith = (order: object) => {
    const base = api.get.getMockImplementation() as (path: string) => Promise<unknown>;
    api.get.mockImplementation((path: string) => (path === '/logistics/work-order/wo-4' ? Promise.resolve({ data: order }) : base(path)));
  };

  it('Edit prefills the stored values with the truck read-only, asks, and puts the changes', async () => {
    answerWith(stored);
    api.put.mockResolvedValue({ data: { ...stored, title: 'Brakes and pads', planned_start: '2026-12-10', planned_end: '2026-12-11' } });
    await openEdit();
    await screen.findByRole('option', { name: 'Porta Motors' });
    expect(field('Truck').value).toBe('VER-T01');
    expect(field('Truck').readOnly).toBe(true);
    expect(field('Title').value).toBe('Brake repair');
    expect(field('Service plan').value).toBe('p-2');
    expect(field('Workshop').value).toBe('s-1');
    expect(field('Planned start').value).toBe('08/12/26');
    expect(field('Planned end').value).toBe('09/12/26');
    expect(field('Remarks').value).toBe('Pads worn');
    fireEvent.change(field('Title'), { target: { value: 'Brakes and pads' } });
    fireEvent.change(field('Planned start'), { target: { value: '2026-12-10' } });
    fireEvent.change(field('Planned end'), { target: { value: '2026-12-11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/logistics/work-order/wo-4', {
        title: 'Brakes and pads', plan_id: 'p-2', workshop_supplier_id: 's-1',
        planned_start: '2026-12-10', planned_end: '2026-12-11', remarks: 'Pads worn',
      }),
    );
    expect(confirmAction).toHaveBeenCalled();
    // The form closes and the detail shows what the server answered.
    expect(await screen.findByText('10/12/26 – 11/12/26')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('Edit sends null for a cleared plan, workshop and remarks', async () => {
    answerWith(stored);
    api.put.mockResolvedValue({ data: scheduled });
    await openEdit();
    await screen.findByRole('option', { name: 'Porta Motors' });
    fireEvent.change(field('Service plan'), { target: { value: '' } });
    fireEvent.change(field('Workshop'), { target: { value: '' } });
    fireEvent.change(field('Remarks'), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/logistics/work-order/wo-4', {
        title: 'Brake repair', plan_id: null, workshop_supplier_id: null,
        planned_start: '2026-12-08', planned_end: '2026-12-09', remarks: null,
      }),
    );
  });

  it('Edit keeps a stored plan and workshop that the pickers no longer list', async () => {
    answerWith({ ...stored, plan_id: 'p-old', plan_name: 'Retired plan', workshop_supplier_id: 's-old', workshop_name: 'Old Garage' });
    await openEdit();
    await screen.findByRole('option', { name: 'Porta Motors' });
    expect(field('Service plan').value).toBe('p-old');
    expect(field('Workshop').value).toBe('s-old');
    expect(screen.getByRole('option', { name: 'Retired plan' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Old Garage' })).toBeTruthy();
  });

  it('Edit shows a refusal in the server words and keeps the input', async () => {
    api.put.mockRejectedValue(new Error('VER-T01 is on trip TRP-000001 from 10/12/26 to 10/12/26. Book the work order on other dates, or move the trip first.'));
    await openEdit();
    fireEvent.change(field('Planned start'), { target: { value: '2026-12-10' } });
    fireEvent.change(field('Planned end'), { target: { value: '2026-12-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/is on trip TRP-000001/)).toBeTruthy();
    expect(field('Planned start').value).toBe('10/12/26');
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('Edit does nothing when the confirmation is declined', async () => {
    confirmAction.mockResolvedValue(false);
    await openEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(confirmAction).toHaveBeenCalled());
    expect(api.put).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('Edit is offered only on a scheduled work order', async () => {
    render(<WorkOrdersScreen />);
    for (const [no, action] of [['WO-000003', 'Complete'], ['WO-000002', null], ['WO-000004', 'Start']] as const) {
      fireEvent.click(await screen.findByText(no));
      await screen.findByText('VER-T0' + (no === 'WO-000003' ? '2' : '1'));
      if (action) await screen.findByRole('button', { name: action });
      expect(!!screen.queryByRole('button', { name: 'Edit' })).toBe(no === 'WO-000004');
      fireEvent.click(screen.getByRole('button', { name: 'Back to work orders' }));
    }
  });

  it('Edit needs can_edit', async () => {
    auth.user = maintenance(true, false);
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByText('WO-000004'));
    await screen.findByText('VER-T01');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('hides New, Record last service and the actions without create and edit', async () => {
    auth.user = maintenance(false, false);
    render(<WorkOrdersScreen />);
    fireEvent.click(await screen.findByText('WO-000003'));
    await screen.findByRole('button', { name: 'Back to work orders' });
    expect(screen.queryByRole('button', { name: 'Complete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel work order' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to work orders' }));
    await screen.findByText('WO-000004');
    expect(screen.queryByRole('button', { name: 'New work order' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record last service' })).toBeNull();
  });
});
