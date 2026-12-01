import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { transactionCls } from '../../test-utils/transaction-cls';
import * as schema from '../../core/database/schema';
import { LogisticsCostService } from './logistics-cost.service';

/** Logistics Phase 4, Task 3. The db double answers by table and applies inserts and updates so the view reads them back. */
describe('LogisticsCostService', () => {
  const rows = new Map<unknown, any[]>();
  const inserts: { table: unknown; values: any }[] = [];
  const updates: { table: unknown; set: any; params: unknown[] }[] = [];
  const locked: unknown[] = [];
  const params = (cond: any) => new MySqlDialect().sqlToQuery(cond).params;

  const chain = (table: unknown) => {
    let where: unknown[] = [];
    const result = () => {
      let all = rows.get(table) ?? [];
      if (table === schema.logisticsTripCost) {
        all = all.filter((r) => !r.deleted_at);
        if (all.some((r) => where.includes(r.cost_id)) || where.some((p) => String(p).startsWith('c-')))
          all = all.filter((r) => where.includes(r.cost_id) && where.includes(r.trip_id));
      }
      return all;
    };
    const self: any = {
      from: () => self, orderBy: () => self, limit: () => self,
      where: (cond: any) => { where = params(cond); return self; },
      for: () => { locked.push(table); return self; },
      then: (ok: any, err: any) => Promise.resolve(result()).then(ok, err),
    };
    return self;
  };
  const db: any = {
    select: jest.fn(() => ({ from: (t: unknown) => chain(t) })),
    insert: jest.fn((table: unknown) => ({
      values: jest.fn(async (values: any) => {
        inserts.push({ table, values });
        rows.get(table)?.push({ ...values });
      }),
    })),
    update: jest.fn((table: unknown) => ({
      set: jest.fn((set: any) => ({
        where: jest.fn(async (cond: any) => {
          const p = params(cond);
          updates.push({ table, set, params: p });
          if (table === schema.logisticsTrip) {
            // The claim is conditional on RETURNED and not yet submitted, as the SQL is.
            const [t] = rows.get(table) ?? [];
            if ('costs_submitted_at' in set && (t.status !== 'RETURNED' || t.costs_submitted_at)) return [{ affectedRows: 0 }];
            Object.assign(t, set);
            return [{ affectedRows: 1 }];
          }
          for (const r of rows.get(table) ?? []) if (p.includes(r.cost_id)) Object.assign(r, set);
          return [{ affectedRows: 1 }];
        }),
      })),
    })),
    delete: jest.fn(),
  };
  const audit = { log: jest.fn().mockResolvedValue({}) };
  const trips = { loadTrip: jest.fn(), findOne: jest.fn() };
  const expenses = { createPendingLogisticsVoucher: jest.fn() };
  const approvals = { submitFarmDocument: jest.fn() };
  const user = { userId: 'u-1' };
  let service: LogisticsCostService;

  const trip = (over: any = {}) => ({
    trip_id: 'trip-1', tenant_id: 't1', company_id: 'co-1', trip_no: 'TRP-000001', status: 'RETURNED',
    estimated_cost: '400.00', costs_submitted_at: null, cost_variance_reason: null, deleted_at: null, ...over,
  });
  const line = (over: any = {}) => ({
    cost_id: 'c-1', tenant_id: 't1', company_id: 'co-1', trip_id: 'trip-1', cost_type: 'FUEL', amount: '380.00',
    is_estimate: false, remarks: null, deleted_at: null, ...over,
  });
  const estimateLine = line({ cost_id: 'c-est', cost_type: 'FREIGHT', amount: '400.00', is_estimate: true });
  const body = (over: any = {}) => ({ cost_type: 'FUEL', amount: 380, remarks: 'Diesel', ...over });

  const setTrip = (over: any = {}) => {
    rows.set(schema.logisticsTrip, [trip(over)]);
    trips.loadTrip.mockImplementation(async () => ({ ...rows.get(schema.logisticsTrip)![0] }));
  };
  const nothingWritten = () => {
    expect(inserts).toHaveLength(0);
    expect(updates).toHaveLength(0);
    expect(audit.log).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    rows.clear();
    inserts.length = 0;
    updates.length = 0;
    locked.length = 0;
    jest.clearAllMocks();
    setTrip();
    rows.set(schema.logisticsTripCost, [{ ...estimateLine }]);
    rows.set(schema.logisticsSetting, []);
    let n = 0;
    expenses.createPendingLogisticsVoucher.mockImplementation(async () => ({ expense_id: `ex-${++n}`, document_no: `EXP00000${n}` }));
    approvals.submitFarmDocument.mockResolvedValue('req-1');
    service = new LogisticsCostService(transactionCls(db), audit as never, trips as never, expenses as never, approvals as never);
  });

  describe('view', () => {
    it('totals the actual lines, leaves the estimate line out and compares with the estimate', async () => {
      rows.get(schema.logisticsTripCost)!.push(line(), line({ cost_id: 'c-2', cost_type: 'TOLL', amount: '40.10' }), line({ cost_id: 'c-3', cost_type: 'FREIGHT', amount: '199.90' }));
      expect(await service.view('trip-1', 't1')).toEqual({
        trip_id: 'trip-1', status: 'RETURNED', locked: false, estimate: '400.00', actual: '620.00', variance_pct: 55,
        variance_limit_pct: 10, variance_reason: null,
        lines: [
          { cost_id: 'c-1', cost_type: 'FUEL', amount: '380.00', remarks: null },
          { cost_id: 'c-2', cost_type: 'TOLL', amount: '40.10', remarks: null },
          { cost_id: 'c-3', cost_type: 'FREIGHT', amount: '199.90', remarks: null },
        ],
        vouchers: [],
      });
      expect(trips.loadTrip).toHaveBeenCalledWith('trip-1', 't1');
    });

    it("uses the company's cost variance limit, and has no variance without an estimate", async () => {
      rows.set(schema.logisticsSetting, [{ cost_variance_pct: '25.00' }]);
      setTrip({ estimated_cost: null, cost_variance_reason: 'x' });
      expect(await service.view('trip-1', 't1')).toMatchObject({
        estimate: null, actual: '0.00', variance_pct: null, variance_limit_pct: 25, variance_reason: 'x',
      });
    });

    it('is locked once the costs are submitted, or outside the cost statuses', async () => {
      setTrip({ costs_submitted_at: '2026-12-01 10:00:00' });
      expect((await service.view('trip-1', 't1')).locked).toBe(true);
      setTrip({ status: 'CLOSED' });
      expect((await service.view('trip-1', 't1')).locked).toBe(true);
    });

    it('has no variance while there are no cost lines', async () => {
      expect(await service.view('trip-1', 't1')).toMatchObject({ estimate: '400.00', actual: '0.00', variance_pct: null });
    });

    it('does not read a trip the trip service will not give', async () => {
      trips.loadTrip.mockRejectedValue(new NotFoundException('Trip not found.'));
      await expect(service.view('trip-1', 't1')).rejects.toThrow('Trip not found.');
      await expect(service.add('trip-1', body(), 't1', user)).rejects.toThrow('Trip not found.');
      nothingWritten();
    });
  });

  describe('add', () => {
    it.each(['IN_TRANSIT', 'ARRIVED', 'POD_RECEIVED', 'RETURNED'])('adds an actual line while the trip is %s', async (status) => {
      setTrip({ status });
      const view = await service.add('trip-1', body({ amount: '380.5', remarks: '  Diesel  ' }), 't1', user);
      expect(inserts).toHaveLength(1);
      expect(inserts[0].table).toBe(schema.logisticsTripCost);
      expect(inserts[0].values).toMatchObject({
        tenant_id: 't1', company_id: 'co-1', trip_id: 'trip-1', cost_type: 'FUEL', amount: '380.50', is_estimate: false,
        remarks: 'Diesel', created_by: 'u-1', updated_by: 'u-1',
      });
      expect(view.actual).toBe('380.50');
      expect(locked).toContain(schema.logisticsTrip);
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
        tenantId: 't1', companyId: 'co-1', userId: 'u-1', action: 'CREATE', entityName: 'logistics_trip_cost',
        entityId: inserts[0].values.cost_id,
      }));
    });

    it.each(['CONFIRMED', 'CLOSED', 'CANCELLED'])('refuses while the trip is %s', async (status) => {
      setTrip({ status });
      await expect(service.add('trip-1', body(), 't1', user)).rejects.toThrow(BadRequestException);
      nothingWritten();
    });

    it.each([0, -1, 'abc', '', null, undefined, true, 0.004, Infinity, 1e15, '0.00', 1.005, '1.005', '1.500', '0x10', '1e3', ' 5 ', '5.', '.5', '+5', [5], 1e21, 0.1 + 0.2])('refuses the amount %p', async (amount) => {
      await expect(service.add('trip-1', body({ amount }), 't1', user)).rejects.toThrow(BadRequestException);
      nothingWritten();
    });

    it('refuses an unknown cost type', async () => {
      await expect(service.add('trip-1', body({ cost_type: 'BRIBE' }), 't1', user)).rejects.toThrow(
        'Cost type must be one of FREIGHT, FUEL, TOLL, WAITING, LOADING, OTHER.',
      );
      nothingWritten();
    });

    it.each([['380', '380.00'], ['0.01', '0.01'], [12.3, '12.30'], [999999999999.99, '999999999999.99']])('takes the amount %p as %s', async (amount, stored) => {
      await service.add('trip-1', body({ amount }), 't1', user);
      expect(inserts[0].values.amount).toBe(stored);
    });

    it.each([[5], [0], [false], [{ a: 1 }], [['x']]])('refuses remarks that are not text: %p', async (remarks) => {
      await expect(service.add('trip-1', body({ remarks }), 't1', user)).rejects.toThrow('Remarks must be text.');
      nothingWritten();
    });

    it('refuses remarks longer than the column', async () => {
      await expect(service.add('trip-1', body({ remarks: 'x'.repeat(501) }), 't1', user)).rejects.toThrow(BadRequestException);
      nothingWritten();
    });
  });

  describe('update and remove', () => {
    beforeEach(() => rows.get(schema.logisticsTripCost)!.push(line()));

    it('changes a line and audits the old and new values', async () => {
      const view = await service.update('trip-1', 'c-1', body({ cost_type: 'TOLL', amount: 40, remarks: undefined }), 't1', user);
      expect(updates[0].set).toMatchObject({ cost_type: 'TOLL', amount: '40.00', remarks: null, updated_by: 'u-1' });
      expect(view.lines).toEqual([{ cost_id: 'c-1', cost_type: 'TOLL', amount: '40.00', remarks: null }]);
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'UPDATE', entityId: 'c-1',
        oldValues: expect.objectContaining({ amount: '380.00' }), newValues: expect.objectContaining({ amount: '40.00' }),
      }));
    });

    it('deletes softly', async () => {
      const view = await service.remove('trip-1', 'c-1', 't1', user);
      expect(db.delete).not.toHaveBeenCalled();
      expect(updates[0].set).toMatchObject({ deleted_at: expect.any(String), updated_by: 'u-1' });
      expect(view.lines).toEqual([]);
      expect(view.actual).toBe('0.00');
      expect(view.variance_pct).toBeNull();
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'DELETE', entityId: 'c-1' }));
    });

    it('refuses to change or delete the estimate line', async () => {
      await expect(service.update('trip-1', 'c-est', body(), 't1', user)).rejects.toThrow('The freight estimate cannot be changed.');
      await expect(service.remove('trip-1', 'c-est', 't1', user)).rejects.toThrow('The freight estimate cannot be changed.');
      nothingWritten();
    });

    it("does not touch a line that is not this trip's", async () => {
      rows.get(schema.logisticsTripCost)!.push(line({ cost_id: 'c-9', trip_id: 'trip-9' }));
      await expect(service.update('trip-1', 'c-9', body(), 't1', user)).rejects.toThrow(NotFoundException);
      await expect(service.remove('trip-1', 'c-9', 't1', user)).rejects.toThrow(NotFoundException);
      nothingWritten();
    });

    it('refuses any change once the costs are submitted', async () => {
      setTrip({ costs_submitted_at: '2026-12-01 10:00:00' });
      const refused = "This trip's costs are submitted and locked.";
      await expect(service.add('trip-1', body(), 't1', user)).rejects.toThrow(refused);
      await expect(service.update('trip-1', 'c-1', body(), 't1', user)).rejects.toThrow(refused);
      await expect(service.remove('trip-1', 'c-1', 't1', user)).rejects.toThrow(refused);
      nothingWritten();
    });

    it('judges the status and lock on the locked row, not the earlier read', async () => {
      rows.set(schema.logisticsTrip, [trip({ costs_submitted_at: '2026-12-01 10:00:00' })]);
      await expect(service.add('trip-1', body(), 't1', user)).rejects.toThrow("This trip's costs are submitted and locked.");
      nothingWritten();
    });
  });

  describe('vouchers in the view', () => {
    const voucher = (over: any = {}) => ({
      expense_id: 'ex-1', document_no: 'EXP000001', location_id: 'f1', amount: '-405.9800', status: 'SUBMITTED', journal_id: null,
      remarks: null, trip_id: 'trip-1', deleted_at: null, ...over,
    });
    const request = (over: any = {}) => ({
      request_id: 'r-1', doc_type: 'LOGISTICS_VOUCHER', document_id: 'ex-1', status: 'PENDING', rejection_reason: null,
      submitted_at: '2026-12-01 10:00:00', deleted_at: null, ...over,
    });
    beforeEach(() => {
      rows.set(schema.locationMaster, [{ location_id: 'f1', location_name: 'Farm A' }]);
      rows.set(schema.journalHeader, [{ journal_id: 'j-1', journal_no: 'JV000009' }]);
      rows.set(schema.approvalRequest, []);
    });
    const vouchersOf = async () => (await service.view('trip-1', 't1')).vouchers as any[];

    it('lists a voucher waiting for Finance, with the amount positive', async () => {
      rows.set(schema.expenseDocument, [voucher()]);
      rows.set(schema.approvalRequest, [request()]);
      expect(await vouchersOf()).toEqual([{
        expense_id: 'ex-1', document_no: 'EXP000001', farm_name: 'Farm A', amount: '405.98', status: 'SUBMITTED',
        waiting_for: 'FINANCE', journal_no: null, rejection_reason: null, remarks: null,
      }]);
    });

    it('waits for the Head of Farm on the second request', async () => {
      rows.set(schema.expenseDocument, [voucher()]);
      rows.set(schema.approvalRequest, [
        request({ status: 'APPROVED', submitted_at: '2026-12-01 10:00:00' }),
        request({ request_id: 'r-2', doc_type: 'LOGISTICS_VOUCHER_HOF', submitted_at: '2026-12-02 10:00:00' }),
      ]);
      expect((await vouchersOf())[0].waiting_for).toBe('HEAD_OF_FARM');
    });

    it('a posted voucher waits for no one and shows its journal number', async () => {
      rows.set(schema.expenseDocument, [voucher({ status: 'POSTED', journal_id: 'j-1' })]);
      rows.set(schema.approvalRequest, [request({ status: 'APPROVED' })]);
      expect((await vouchersOf())[0]).toMatchObject({ status: 'POSTED', waiting_for: null, journal_no: 'JV000009', rejection_reason: null });
    });

    it('a rejected voucher shows the reason of its latest rejected request', async () => {
      rows.set(schema.expenseDocument, [voucher({ status: 'REJECTED' })]);
      rows.set(schema.approvalRequest, [
        request({ status: 'REJECTED', rejection_reason: 'old', submitted_at: '2026-11-30 10:00:00' }),
        request({ request_id: 'r-2', status: 'REJECTED', rejection_reason: 'Wrong farm', submitted_at: '2026-12-01 10:00:00' }),
      ]);
      expect(await vouchersOf()).toEqual([expect.objectContaining({ status: 'REJECTED', waiting_for: null, rejection_reason: 'Wrong farm' })]);
    });

    it('a rejected voucher whose latest request was withdrawn shows Withdrawn', async () => {
      rows.set(schema.expenseDocument, [voucher({ status: 'REJECTED' })]);
      rows.set(schema.approvalRequest, [request({ status: 'PENDING', deleted_at: '2026-12-01 11:00:00' })]);
      expect((await vouchersOf())[0]).toMatchObject({ rejection_reason: 'Withdrawn', waiting_for: null });
    });

    it('a withdrawn request is not a request the voucher waits on', async () => {
      rows.set(schema.expenseDocument, [voucher()]);
      rows.set(schema.approvalRequest, [request({ deleted_at: '2026-12-01 11:00:00' })]);
      expect((await vouchersOf())[0]).toMatchObject({ waiting_for: null, rejection_reason: null });
    });
  });

  describe('submitCosts', () => {
    const shares = (...pairs: [string | null, string | null, string][]) =>
      pairs.map(([farm_id, farm_name, share_pct]) => ({ farm_id, farm_name, share_pct }));
    const withLines = () => rows.get(schema.logisticsTripCost)!.push(
      line(), line({ cost_id: 'c-2', cost_type: 'TOLL', amount: '40.10' }), line({ cost_id: 'c-3', cost_type: 'FREIGHT', amount: '199.90' }),
    );
    const tripUpdates = () => updates.filter((u) => u.table === schema.logisticsTrip);
    const nothingPosted = () => {
      expect(expenses.createPendingLogisticsVoucher).not.toHaveBeenCalled();
      expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
      expect(inserts).toHaveLength(0);
    };
    const reason = { variance_reason: 'Extra waiting at the gate' };

    beforeEach(() => {
      withLines();
      rows.set(schema.logisticsSetting, [{ cost_variance_pct: '10.00', freight_expense_account_id: 'gl-exp', paid_from_account_id: 'gl-pay' }]);
      rows.set(schema.companyMaster, [{ base_currency_id: 'cur-1' }]);
      rows.set(schema.currencyMaster, [{ iso_code: 'USD' }]);
      trips.findOne.mockResolvedValue({ farm_shares: shares(['f1', 'Farm A', '65.48'], ['f2', 'Farm B', '34.52']) });
    });

    it.each(['DRAFT', 'IN_TRANSIT', 'POD_RECEIVED', 'CLOSED', 'CANCELLED'])('refuses unless the trip is RETURNED (%s)', async (status) => {
      setTrip({ status });
      await expect(service.submitCosts('trip-1', reason, 't1', user)).rejects.toThrow(BadRequestException);
      nothingPosted();
      expect(tripUpdates()).toHaveLength(0);
    });

    it('refuses without a reason when the actual is 55 % over a limit of 10, and for a blank reason', async () => {
      await expect(service.submitCosts('trip-1', {}, 't1', user)).rejects.toThrow(
        'The actual cost is 55% over the estimate, past the 10% limit; give the reason.',
      );
      await expect(service.submitCosts('trip-1', { variance_reason: '   ' }, 't1', user)).rejects.toThrow(BadRequestException);
      nothingPosted();
    });

    it('needs no reason within the limit', async () => {
      rows.set(schema.logisticsSetting, [{ cost_variance_pct: '60', freight_expense_account_id: 'gl-exp', paid_from_account_id: 'gl-pay' }]);
      await service.submitCosts('trip-1', {}, 't1', user);
      expect(expenses.createPendingLogisticsVoucher).toHaveBeenCalledTimes(2);
    });

    it('refuses a reason that is not text or is over 500 characters', async () => {
      await expect(service.submitCosts('trip-1', { variance_reason: 5 as never }, 't1', user)).rejects.toThrow(BadRequestException);
      await expect(service.submitCosts('trip-1', { variance_reason: 'x'.repeat(501) }, 't1', user)).rejects.toThrow(BadRequestException);
      nothingPosted();
    });

    it.each([['freight_expense_account_id'], ['paid_from_account_id']])('refuses when %s is not set in Logistics Settings', async (column) => {
      rows.set(schema.logisticsSetting, [{ cost_variance_pct: '10.00', freight_expense_account_id: 'gl-exp', paid_from_account_id: 'gl-pay', [column]: null }]);
      await expect(service.submitCosts('trip-1', reason, 't1', user)).rejects.toThrow(/Logistics Settings/);
      nothingPosted();
    });

    it('refuses without Logistics Settings at all, and without a base currency', async () => {
      // The test double keeps the claim a real transaction would roll back, so each attempt starts from a fresh trip.
      rows.set(schema.logisticsSetting, []);
      await expect(service.submitCosts('trip-1', reason, 't1', user)).rejects.toThrow(/Logistics Settings/);
      setTrip();
      rows.set(schema.logisticsSetting, [{ cost_variance_pct: '10.00', freight_expense_account_id: 'gl-exp', paid_from_account_id: 'gl-pay' }]);
      rows.set(schema.currencyMaster, []);
      await expect(service.submitCosts('trip-1', reason, 't1', user)).rejects.toThrow(/base currency/);
      setTrip();
      rows.set(schema.currencyMaster, [{ iso_code: 'USD' }]);
      rows.set(schema.companyMaster, []);
      await expect(service.submitCosts('trip-1', reason, 't1', user)).rejects.toThrow(/base currency/);
      nothingPosted();
    });

    it('refuses when a farm share has no farm', async () => {
      trips.findOne.mockResolvedValue({ farm_shares: shares(['f1', 'Farm A', '65.48'], [null, null, '34.52']) });
      await expect(service.submitCosts('trip-1', reason, 't1', user)).rejects.toThrow(/no farm/);
      nothingPosted();
    });

    it('refuses when there is no farm to post to', async () => {
      trips.findOne.mockResolvedValue({ farm_shares: [] });
      await expect(service.submitCosts('trip-1', reason, 't1', user)).rejects.toThrow(/no destination farm/);
      nothingPosted();
    });

    it('splits 620.00 over shares 65.48/34.52 into 405.98 and 214.02', async () => {
      await service.submitCosts('trip-1', reason, 't1', user);
      const amounts = expenses.createPendingLogisticsVoucher.mock.calls.map(([i]) => i.amount);
      expect(amounts).toEqual([405.98, 214.02]);
      expect(Math.round(amounts.reduce((a: number, b: number) => a + b, 0) * 100)).toBe(62000);
      expect(expenses.createPendingLogisticsVoucher.mock.calls[0][0]).toEqual({
        tenantId: 't1', companyId: 'co-1', tripId: 'trip-1', farmId: 'f1', amount: 405.98, expenseAccountId: 'gl-exp',
        paymentAccountId: 'gl-pay', description: 'Trip TRP-000001 logistics cost', postingDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      });
      expect(expenses.createPendingLogisticsVoucher.mock.calls[0][1]).toBe(user);
    });

    it('makes no voucher for a 0.00 share', async () => {
      trips.findOne.mockResolvedValue({ farm_shares: shares(['f1', 'Farm A', '100'], ['f2', 'Farm B', '0']) });
      await service.submitCosts('trip-1', reason, 't1', user);
      expect(expenses.createPendingLogisticsVoucher).toHaveBeenCalledTimes(1);
      expect(expenses.createPendingLogisticsVoucher.mock.calls[0][0]).toMatchObject({ farmId: 'f1', amount: 620 });
      expect(approvals.submitFarmDocument).toHaveBeenCalledTimes(1);
    });

    it('submits one LOGISTICS_VOUCHER request per voucher, with no farm, the positive amount and the farm as its label', async () => {
      await service.submitCosts('trip-1', reason, 't1', user);
      expect(approvals.submitFarmDocument).toHaveBeenCalledTimes(2);
      const [first, tenant, who] = approvals.submitFarmDocument.mock.calls[0];
      expect(first).toMatchObject({
        documentType: 'LOGISTICS_VOUCHER', documentId: 'ex-1', documentNo: 'EXP000001', companyId: 'co-1', costImpact: '405.98',
        location_label: 'Farm A', justification: 'Extra waiting at the gate',
      });
      expect(first.title).toContain('USD 405.98');
      expect(first).not.toHaveProperty('farmId');
      expect(tenant).toBe('t1');
      expect(who).toBe(user);
      expect(approvals.submitFarmDocument.mock.calls[1][0]).toMatchObject({ documentId: 'ex-2', costImpact: '214.02', location_label: 'Farm B' });
    });

    it('claims the trip first, keeps the reason, leaves the trip RETURNED, and audits', async () => {
      const view = await service.submitCosts('trip-1', reason, 't1', user);
      expect(tripUpdates()[0].set).toMatchObject({ costs_submitted_at: expect.any(String) });
      expect(tripUpdates()[0].set).not.toHaveProperty('status');
      expect(tripUpdates().find((u) => 'cost_variance_reason' in u.set)!.set).toMatchObject({ cost_variance_reason: 'Extra waiting at the gate' });
      expect(rows.get(schema.logisticsTrip)![0]).toMatchObject({ status: 'RETURNED', cost_variance_reason: 'Extra waiting at the gate' });
      expect(view.locked).toBe(true);
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ entityName: 'logistics_trip', entityId: 'trip-1', userId: 'u-1' }));
    });

    it('a trip with no cost lines goes straight to CLOSED: no voucher, no accounts, no currency, no reason', async () => {
      rows.set(schema.logisticsTripCost, [{ ...estimateLine }]);
      rows.set(schema.logisticsSetting, []);
      rows.set(schema.companyMaster, []);
      trips.findOne.mockResolvedValue({ farm_shares: [] });
      const view = await service.submitCosts('trip-1', {}, 't1', user);
      nothingPosted();
      expect(rows.get(schema.logisticsTrip)![0]).toMatchObject({ status: 'CLOSED', closed_at: expect.any(String), costs_submitted_at: expect.any(String) });
      expect(view).toMatchObject({ status: 'CLOSED', locked: true, actual: '0.00', variance_pct: null });
    });

    it('reads the cost lines and the trip with locking reads after the claim', async () => {
      await service.submitCosts('trip-1', reason, 't1', user);
      // Every table read under the lock after the claim: the trip row and the cost lines.
      expect(locked.filter((t) => t === schema.logisticsTripCost)).toHaveLength(1);
      expect(locked).toContain(schema.logisticsTrip);
    });

    it('a second submit is refused and creates nothing', async () => {
      await service.submitCosts('trip-1', reason, 't1', user);
      expenses.createPendingLogisticsVoucher.mockClear();
      approvals.submitFarmDocument.mockClear();
      await expect(service.submitCosts('trip-1', reason, 't1', user)).rejects.toThrow("This trip's costs are submitted and locked.");
      nothingPosted();
    });

    it('a submit that lost the race to another is refused by the claim, and creates nothing', async () => {
      const stale = { ...rows.get(schema.logisticsTrip)![0] };
      rows.get(schema.logisticsTrip)![0].costs_submitted_at = '2026-12-01 10:00:00';
      trips.loadTrip.mockResolvedValue(stale);
      await expect(service.submitCosts('trip-1', reason, 't1', user)).rejects.toThrow("This trip's costs are submitted and locked.");
      nothingPosted();
    });
  });
});
