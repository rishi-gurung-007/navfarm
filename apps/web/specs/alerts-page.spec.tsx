import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import AlertPanel from '../src/components/console/production/alert-panel';
import { fromBatchAlert, fromFeedAlert, fromLogisticsAlert, mergeAlerts } from '../src/components/console/production/alerts-list';
import { toast } from 'react-toastify';
import { api } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({ api: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../src/hooks/useLanguage', () => {
  const stableT = (key: string, vars?: Record<string, any>) => (vars ? `${key}:${JSON.stringify(vars)}` : key);
  return { useLanguage: () => ({ t: stableT }) };
});
jest.mock('../src/hooks/useAuth', () => ({ getActiveCompanyId: jest.fn(() => 'co-1'), getStoredUser: jest.fn(() => ({ userId: 'u', userType: 'TENANT_ADMIN' })) }));
jest.mock('../src/components/console/inventory/use-feed-farm', () => ({
  loadFeedFarms: jest.fn(async () => [
    { farmId: 'farm-gra', code: 'GRA100', name: 'Grasmere', companyId: 'co-1', companyName: 'T' },
    { farmId: 'farm-vil', code: 'VIL100', name: 'Villa Franca', companyId: 'co-1', companyName: 'T' },
  ]),
}));

const get = api.get as jest.Mock;
const post = api.post as jest.Mock;

const batchAlert = {
  alert_id: 'b1', company_id: 'co-1', severity: 'WARNING', title: 'ADG below target', message: 'BATCH-000013 ADG 520 g against 600 g.',
  batch_no: 'BATCH-000013', farm_id: 'farm-gra', is_read: false, created_at: '2026-09-26 08:00:00',
};
const feedAlert = {
  alert_id: 'f1', company_id: 'co-1', farm_id: 'farm-vil', farm_code: 'VIL100', priority_level: 'CRITICAL_FIRST_PRIORITY', status: 'ACTIVE',
  title: 'Low feed: VIL100/SILO-004', message: 'VIL100/SILO-004 has 900 kg of Weaner Diet R1, at or below its low level of 1,000 kg.',
  raised_at: '2026-09-27 06:00:00', last_notified_at: '2026-09-27 06:00:00', acknowledged_at: null,
};

const logisticsAlert = {
  alert_id: 'l1', company_id: 'co-1', farm_id: null, priority_level: 'HIGH', status: 'ACTIVE',
  subject_type: 'VEHICLE_DOCUMENT', subject_id: 'veh-doc-1', title: 'Insurance expires in 5 days', message: 'Truck T-12 insurance expires on 2026-10-02.',
  raised_at: '2026-09-27 07:00:00', last_notified_at: '2026-09-27 07:00:00', acknowledged_at: null,
};

function route(over: { feed?: () => Promise<any>; logistics?: () => Promise<any> } = {}) {
  get.mockImplementation((url: string) => {
    if (url.startsWith('/logistics/alert')) return over.logistics ? over.logistics() : Promise.resolve({ data: [] });
    if (url.startsWith('/feed-alert/scope')) return over.feed ? over.feed() : Promise.resolve({ data: [feedAlert] });
    return Promise.resolve({ data: [batchAlert] });
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  route();
  post.mockResolvedValue({ data: { farms: 2, failed: [], forecastErrors: [], companies: 1 } });
});

describe('alerts-list (D24)', () => {
  it('maps both kinds onto one row shape and orders newest first', () => {
    const rows = mergeAlerts([fromBatchAlert(batchAlert, () => 'GRA100')], [fromFeedAlert(feedAlert)]);
    expect(rows.map((r) => [r.kind, r.id, r.farmCode, r.state, r.priority])).toEqual([
      ['FEED', 'f1', 'VIL100', 'OPEN', 'CRITICAL_FIRST_PRIORITY'],
      ['BATCH', 'b1', 'GRA100', 'OPEN', 'WARNING'],
    ]);
    expect(fromFeedAlert({ ...feedAlert, acknowledged_at: '2026-09-27 07:00:00' }).state).toBe('ACKNOWLEDGED');
    expect(fromFeedAlert({ ...feedAlert, status: 'RESOLVED' }).state).toBe('RESOLVED');
    expect(fromBatchAlert({ ...batchAlert, is_read: true }, () => null).state).toBe('READ');
  });
});

describe('Alerts page (D24)', () => {
  it('evaluates feed alerts once on open, then lists both kinds in one table with labels', async () => {
    render(<AlertPanel />);
    const table = await screen.findByRole('table', { name: 'alrtTableLabel' });
    await within(table).findByText('Low feed: VIL100/SILO-004');
    expect(post).toHaveBeenCalledWith('/feed-alert/evaluate-scope', {});
    expect(post.mock.invocationCallOrder[0]).toBeLessThan(get.mock.invocationCallOrder.find((_, i) => String(get.mock.calls[i][0]).startsWith('/feed-alert/scope'))!);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('prioUrgent')).toBeTruthy();
    expect(within(rows[0]).getByText('VIL100')).toBeTruthy();
    expect(within(rows[1]).getByText('GRA100')).toBeTruthy();
    expect(within(rows[1]).getByText('26/09/26 08:00')).toBeTruthy();
    expect(screen.queryByText('CRITICAL_FIRST_PRIORITY')).toBeNull();
    expect(get).toHaveBeenCalledWith('/feed-alert/scope?status=ACTIVE');
    expect(get).toHaveBeenCalledWith('/alert?companyId=co-1&isRead=false&limit=200');
  });

  it('filters by type and farm without evaluating again', async () => {
    render(<AlertPanel />);
    await screen.findByText('Low feed: VIL100/SILO-004');
    get.mockClear();
    fireEvent.change(screen.getByLabelText('alrtType'), { target: { value: 'FEED' } });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/feed-alert/scope?status=ACTIVE'));
    expect(get.mock.calls.some(([url]) => String(url).startsWith('/alert?'))).toBe(false);
    fireEvent.change(screen.getByLabelText('alrtFarm'), { target: { value: 'farm-vil' } });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/feed-alert/scope?status=ACTIVE&farmId=farm-vil'));
    expect(post).toHaveBeenCalledTimes(2); // one feed and one logistics evaluation, none after a filter change
  });

  it('acknowledges a feed alert and marks a batch alert read', async () => {
    render(<AlertPanel />);
    await screen.findByText('Low feed: VIL100/SILO-004');
    fireEvent.click(screen.getByRole('button', { name: 'alrtAcknowledge' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/feed-alert/f1/acknowledge', {}));
    fireEvent.click(await screen.findByRole('button', { name: 'alrtMarkRead' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/alert/b1/read', { companyId: 'co-1' }));
  });

  it('still shows batch alerts when the feed read is refused, without an error', async () => {
    route({ feed: () => Promise.reject({ message: 'Forbidden resource', statusCode: 403 }) });
    render(<AlertPanel />);
    expect(await screen.findByText('ADG below target')).toBeTruthy();
    expect(screen.queryByText('Forbidden resource')).toBeNull();
  });

  it('says which farms could not be fully checked', async () => {
    post.mockResolvedValue({ data: { farms: 2, failed: [{ farmCode: 'GRA100', reason: 'x' }], forecastErrors: [{ farmCode: 'VIL100', reason: 'y' }] } });
    render(<AlertPanel />);
    expect(await screen.findByText('alrtFeedPartly:{"farms":"GRA100, VIL100"}')).toBeTruthy();
  });

  it('keeps the alert title and message on separate lines inside a bounded cell', async () => {
    render(<AlertPanel />);
    const table = await screen.findByRole('table', { name: 'alrtTableLabel' });
    const title = await within(table).findByText('Low feed: VIL100/SILO-004');
    const message = within(table).getByText(feedAlert.message);
    const alertCell = title.closest('td');
    expect(alertCell).not.toBeNull();
    expect(title.className).toContain('block');
    expect(message.className).toContain('block');
    expect(alertCell!.className).toContain('max-w');
  });
});

/** W2D W11: the alert's subject (silo, requisition, batch) and its farm are links; nothing shows "—". */
describe('W2D W11: alert subject and farm links', () => {
  it('maps the subject of each kind', () => {
    expect(fromFeedAlert({ ...feedAlert, subject_type: 'SILO', subject_id: 'silo-4' }).subject).toEqual({ type: 'SILO', id: 'silo-4', code: null });
    expect(fromFeedAlert({ ...feedAlert, subject_type: 'REQUISITION', subject_id: 'req-1' }).subject).toEqual({ type: 'REQUISITION', id: 'req-1', code: null });
    expect(fromBatchAlert({ ...batchAlert, batch_id: 'batch-13' }, () => 'GRA100').subject).toEqual({ type: 'BATCH', id: 'batch-13', code: 'BATCH-000013' });
    expect(fromBatchAlert({ ...batchAlert, batch_id: null }, () => 'GRA100').subject).toBeNull();
  });

  it('links silo, requisition and batch subjects and the farm, and never shows a dash', async () => {
    get.mockImplementation((url: string) => {
      if (url.startsWith('/logistics/alert')) return Promise.resolve({ data: [] });
      if (url.startsWith('/feed-alert/scope')) return Promise.resolve({ data: [
        { ...feedAlert, subject_type: 'SILO', subject_id: 'silo-4' },
        { ...feedAlert, alert_id: 'f2', subject_type: 'REQUISITION', subject_id: 'req-1', farm_code: null, farm_id: 'farm-x' },
      ] });
      return Promise.resolve({ data: [{ ...batchAlert, batch_id: 'batch-13' }] });
    });
    render(<AlertPanel />);
    const table = await screen.findByRole('table');
    await waitFor(() => expect(within(table).getAllByRole('link').length).toBeGreaterThan(3));
    const hrefs = within(table).getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(expect.arrayContaining([
      '/master-data/location?recordId=silo-4',
      '/requisitions?id=req-1',
      '/batches/entry?batchId=batch-13',
      '/master-data/location?recordId=farm-vil',
      '/master-data/location?recordId=farm-gra',
    ]));
    expect(within(table).getByRole('link', { name: 'BATCH-000013' })).toBeTruthy();
    expect(within(table).getByRole('link', { name: 'VIL100' })).toBeTruthy();
    expect(within(table).queryByText('—')).toBeNull();
    expect(within(table).getAllByText('alrtNoFarmCode').length).toBe(1);
  });
});

describe('Logistics alerts (Phase 6)', () => {
  it('maps a logistics alert onto the row shape', () => {
    const row = fromLogisticsAlert(logisticsAlert);
    expect(row).toMatchObject({
      key: 'LOGISTICS|l1', kind: 'LOGISTICS', id: 'l1', companyId: 'co-1', priority: 'HIGH', title: 'Insurance expires in 5 days',
      message: 'Truck T-12 insurance expires on 2026-10-02.', farmId: null, farmCode: null, raisedAt: '2026-09-27 07:00:00', raisedUtc: true, state: 'OPEN',
      subject: { type: 'VEHICLE_DOCUMENT', id: 'veh-doc-1', code: null },
    });
    expect(fromLogisticsAlert({ ...logisticsAlert, acknowledged_at: '2026-09-27 08:00:00' }).state).toBe('ACKNOWLEDGED');
    expect(fromLogisticsAlert({ ...logisticsAlert, status: 'RESOLVED' }).state).toBe('RESOLVED');
    expect(fromLogisticsAlert({ ...logisticsAlert, subject_type: 'SOMETHING', subject_id: 'x' }).subject).toBeNull();
    expect(fromLogisticsAlert({ ...logisticsAlert, subject_id: null }).subject).toBeNull();
  });

  it('merges logistics rows with feed and batch rows, newest first', () => {
    const rows = mergeAlerts([fromBatchAlert(batchAlert, () => 'GRA100')], [fromFeedAlert(feedAlert)], [fromLogisticsAlert(logisticsAlert)]);
    expect(rows.map((r) => r.kind)).toEqual(['LOGISTICS', 'FEED', 'BATCH']);
  });

  it('evaluates logistics once on open, lists the rows, and labels the type', async () => {
    route({ logistics: () => Promise.resolve({ data: [logisticsAlert] }) });
    render(<AlertPanel />);
    const table = await screen.findByRole('table', { name: 'alrtTableLabel' });
    await within(table).findByText('Insurance expires in 5 days');
    expect(post).toHaveBeenCalledWith('/logistics/alert/evaluate', {});
    expect(post.mock.calls.filter(([url]) => url === '/logistics/alert/evaluate').length).toBe(1);
    expect(get).toHaveBeenCalledWith('/logistics/alert?status=ACTIVE');
    expect(within(table).getByText('alrtTypeLogistics')).toBeTruthy();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.length).toBe(3);
    expect(within(rows[0]).getByText('Insurance expires in 5 days')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('alrtShow'), { target: { value: 'ALL' } });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/logistics/alert?status=ALL'));
    expect(post.mock.calls.filter(([url]) => url === '/logistics/alert/evaluate').length).toBe(1);
  });

  it('the Logistics type filter shows only logistics rows and reads no other list', async () => {
    route({ logistics: () => Promise.resolve({ data: [logisticsAlert] }) });
    render(<AlertPanel />);
    await screen.findByText('Insurance expires in 5 days');
    get.mockClear();
    fireEvent.change(screen.getByLabelText('alrtType'), { target: { value: 'LOGISTICS' } });
    expect(await screen.findByText('Insurance expires in 5 days')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Low feed: VIL100/SILO-004')).toBeNull());
    expect(screen.queryByText('ADG below target')).toBeNull();
    expect(get.mock.calls.map(([u]) => String(u))).toEqual(['/logistics/alert?status=ACTIVE']);
  });

  it('choosing a farm hides the logistics list and does not ask for it', async () => {
    route({ logistics: () => Promise.resolve({ data: [logisticsAlert] }) });
    render(<AlertPanel />);
    await screen.findByText('Insurance expires in 5 days');
    get.mockClear();
    fireEvent.change(screen.getByLabelText('alrtFarm'), { target: { value: 'farm-vil' } });
    expect(await screen.findByText('Low feed: VIL100/SILO-004')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Insurance expires in 5 days')).toBeNull());
    expect(get.mock.calls.some(([u]) => String(u).startsWith('/logistics/alert'))).toBe(false);
  });

  it('keeps the other alerts when the logistics list is refused, without an error', async () => {
    route({ logistics: () => Promise.reject({ message: 'Forbidden resource', statusCode: 403 }) });
    render(<AlertPanel />);
    expect(await screen.findByText('ADG below target')).toBeTruthy();
    expect(screen.getByText('Low feed: VIL100/SILO-004')).toBeTruthy();
    expect(screen.queryByText('Forbidden resource')).toBeNull();
    expect(screen.queryByText('alrtLoadFailed')).toBeNull();
    const typeFilter = screen.getByLabelText('alrtType') as HTMLSelectElement;
    await waitFor(() => expect([...typeFilter.options].map((o) => o.value)).not.toContain('LOGISTICS'));
  });

  it('a failed logistics evaluation shows the notice and still loads', async () => {
    route({ logistics: () => Promise.resolve({ data: [logisticsAlert] }) });
    post.mockImplementation((url: string) =>
      url === '/logistics/alert/evaluate' ? Promise.reject(new Error('no grant')) : Promise.resolve({ data: { farms: 2, failed: [], forecastErrors: [] } }));
    render(<AlertPanel />);
    expect(await screen.findByText('alrtLogisticsCheckFailed')).toBeTruthy();
    expect(await screen.findByText('Insurance expires in 5 days')).toBeTruthy();
  });

  it('acknowledges a logistics alert through the logistics route', async () => {
    get.mockImplementation((url: string) => url.startsWith('/logistics/alert')
      ? Promise.resolve({ data: [logisticsAlert] }) : Promise.resolve({ data: [] }));
    render(<AlertPanel />);
    await screen.findByText('Insurance expires in 5 days');
    fireEvent.click(screen.getByRole('button', { name: 'alrtAcknowledge' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/logistics/alert/l1/acknowledge', {}));
  });

  it('opens each logistics subject on its page', async () => {
    const subjects = [
      ['VEHICLE', 'v1', '/logistics/work-orders'],
      ['VEHICLE_DOCUMENT', 'd1', '/logistics/work-orders'],
      ['WORK_ORDER', 'w1', '/logistics/work-orders'],
      ['TRIP', 't1', '/logistics/trips'],
    ];
    get.mockImplementation((url: string) => url.startsWith('/logistics/alert')
      ? Promise.resolve({ data: subjects.map(([subject_type, subject_id], i) => ({ ...logisticsAlert, alert_id: `l${i}`, subject_type, subject_id })) })
      : Promise.resolve({ data: [] }));
    render(<AlertPanel />);
    const table = await screen.findByRole('table');
    await waitFor(() => expect(within(table).getAllByRole('link').length).toBe(4));
    const hrefs = within(table).getAllByRole('link').map((a) => a.getAttribute('href')).sort();
    expect(hrefs).toEqual(['/logistics/trips', '/logistics/work-orders', '/logistics/work-orders', '/logistics/work-orders']);
    expect(within(table).getByText('alrtSubjectVehicle')).toBeTruthy();
    expect(within(table).getByText('alrtSubjectVehicleDocument')).toBeTruthy();
    expect(within(table).getByText('alrtSubjectWorkOrder')).toBeTruthy();
    expect(within(table).getByText('alrtSubjectTrip')).toBeTruthy();
  });

  it('farm cleared: the logistics request goes out again and the rows come back', async () => {
    route({ logistics: () => Promise.resolve({ data: [logisticsAlert] }) });
    render(<AlertPanel />);
    await screen.findByText('Insurance expires in 5 days');
    fireEvent.change(screen.getByLabelText('alrtFarm'), { target: { value: 'farm-vil' } });
    await screen.findByText('Low feed: VIL100/SILO-004');
    expect(screen.queryByText('Insurance expires in 5 days')).toBeNull();
    get.mockClear();
    fireEvent.change(screen.getByLabelText('alrtFarm'), { target: { value: '' } });
    expect(await screen.findByText('Insurance expires in 5 days')).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/logistics/alert?status=ACTIVE');
  });
});

describe('Alerts page load-failed error across three sources', () => {
  const refuse = () => Promise.reject({ message: 'Network down' });
  let toastError: jest.SpyInstance;
  beforeEach(() => { toastError = jest.spyOn(toast, 'error').mockImplementation((() => 'id') as any); });
  afterEach(() => toastError.mockRestore());

  it('farm chosen, batch and feed both rejected: error shown, logistics not requested', async () => {
    route({ logistics: () => Promise.resolve({ data: [logisticsAlert] }) });
    render(<AlertPanel />);
    await screen.findByText('Insurance expires in 5 days');
    get.mockImplementation(() => refuse());
    fireEvent.change(screen.getByLabelText('alrtFarm'), { target: { value: 'farm-vil' } });
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Network down', expect.anything()));
    expect(get.mock.calls.some(([u]) => String(u).startsWith('/logistics/alert') && String(u).includes('farm'))).toBe(false);
  });

  it('no farm, all three rejected: error shown', async () => {
    get.mockImplementation(() => refuse());
    render(<AlertPanel />);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Network down', expect.anything()));
  });

  it('no farm, batch and feed rejected but logistics fulfilled: no error, logistics rows show', async () => {
    get.mockImplementation((url: string) => url.startsWith('/logistics/alert') ? Promise.resolve({ data: [logisticsAlert] }) : refuse());
    render(<AlertPanel />);
    expect(await screen.findByText('Insurance expires in 5 days')).toBeTruthy();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('type Feed with the feed rejected: no error (unchanged)', async () => {
    render(<AlertPanel />);
    await screen.findByText('Low feed: VIL100/SILO-004');
    get.mockImplementation(() => refuse());
    fireEvent.change(screen.getByLabelText('alrtType'), { target: { value: 'FEED' } });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/feed-alert/scope?status=ACTIVE'));
    await screen.findByText('alrtNoAlerts');
    expect(toastError).not.toHaveBeenCalled();
  });
});
