import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { transactionCls } from '../../test-utils/transaction-cls';
import * as schema from '../../core/database/schema';
import { ExpenseService } from '../finance/expense/expense.service';
import type { ApprovalDocumentHandler } from '../production/approval/approval.service';
import { LogisticsVoucherApprovalService } from './logistics-voucher-approval.service';

/**
 * Logistics Phase 4, Task 5. The voucher is posted by the real ExpenseService; only the journal and cost-centre services
 * are doubles. The db double answers by table, filters vouchers by id or trip, and applies updates so reads see them.
 */
describe('LogisticsVoucherApprovalService', () => {
  const rows = new Map<unknown, any[]>();
  const updates: { table: unknown; set: any; params: unknown[] }[] = [];
  const locked: unknown[] = [];
  const grants = new Map<string, any[]>();
  const params = (cond: any) => new MySqlDialect().sqlToQuery(cond).params;

  const chain = (table: unknown) => {
    let where: unknown[] = [];
    const result = () => {
      if (table === schema.userRoleAssignment) return grants.get(String(where[0])) ?? [];
      let all = rows.get(table) ?? [];
      if (table === schema.expenseDocument) {
        all = all.filter((r) => !r.deleted_at);
        all = all.some((r) => where.includes(r.expense_id))
          ? all.filter((r) => where.includes(r.expense_id))
          : all.filter((r) => where.includes(r.trip_id));
      }
      return all.map((r) => ({ ...r }));
    };
    const self: any = {
      from: () => self, innerJoin: () => self, orderBy: () => self, limit: () => self,
      where: (cond: any) => { where = params(cond); return self; },
      for: () => { locked.push(table); return self; },
      then: (ok: any, err: any) => Promise.resolve(result()).then(ok, err),
    };
    return self;
  };
  const db: any = {
    select: jest.fn(() => ({ from: (t: unknown) => chain(t) })),
    update: jest.fn((table: unknown) => ({
      set: jest.fn((set: any) => ({
        where: jest.fn(async (cond: any) => {
          const p = params(cond);
          updates.push({ table, set, params: p });
          for (const r of rows.get(table) ?? []) if (p.includes(r.expense_id ?? r.trip_id)) Object.assign(r, set);
          return [{ affectedRows: 1 }];
        }),
      })),
    })),
    insert: jest.fn(),
  };
  const audit = { log: jest.fn().mockResolvedValue({}) };
  const journal = { createAndPostSystemJournal: jest.fn() };
  const glPosting = { resolveFarmCostCentre: jest.fn() };
  const approvals = { registerDocumentHandler: jest.fn(), submitFarmDocument: jest.fn() };
  const trips = { loadTrip: jest.fn() };
  const costs = { baseCurrency: jest.fn(), view: jest.fn() };
  const orders = { findOne: jest.fn() };

  const finance = { userId: 'u-fin', userType: 'STANDARD_USER' };
  const hof = { userId: 'u-hof', userType: 'STANDARD_USER' };
  const admin = { userId: 'u-adm', userType: 'TENANT_ADMIN' };
  const grant = (resource: string) => ({ moduleCode: 'LOGISTICS', resource, canView: true, canApprove: true });

  const voucher = (over: any = {}) => ({
    expense_id: 'ex-1', tenant_id: 't1', company_id: 'co-1', doc_type: 'EXPENSE', document_no: 'EXP000031', posting_date: '2026-11-30',
    description: 'Trip TRP-000012 logistics cost', amount: '-500.0000', expense_gl_account_id: 'gl-freight', payment_gl_account_id: 'gl-bank',
    location_id: 'farm-porta', remarks: null, journal_id: null, status: 'SUBMITTED', trip_id: 'trip-1', deleted_at: null, ...over,
  });
  const trip = (over: any = {}) => ({
    trip_id: 'trip-1', tenant_id: 't1', company_id: 'co-1', trip_no: 'TRP-000012', status: 'RETURNED',
    costs_submitted_at: '2026-12-01 08:00:00', closed_at: null, ...over,
  });
  const workOrder = (over: any = {}) => ({
    work_order_id: 'wo-3', tenant_id: 't1', company_id: 'co-1', work_order_no: 'WO-000003', vehicle_id: 'v-1', status: 'COMPLETED',
    cost: '420.00', is_service_record: false, deleted_at: null, ...over,
  });
  const request = (over: any = {}): any => ({
    request_id: 'req-fin', tenant_id: 't1', company_id: 'co-1', doc_type: 'LOGISTICS_VOUCHER', doc_no: 'EXP000031', document_id: 'ex-1',
    farm_id: null, title: 'Trip TRP-000012 logistics cost, Porta: USD 500.00', justification: 'Fuel price rose', cost_impact: '500.00',
    status: 'PENDING', decided_by: null, deleted_at: null, ...over,
  });
  const hofRequest = (over: any = {}) => request({ request_id: 'req-hof', doc_type: 'LOGISTICS_VOUCHER_HOF', farm_id: 'farm-porta', ...over });
  /** Finance approved it; the Head of Farm's request is the one now waiting. */
  const financeApproved = (by = 'u-fin') => rows.set(schema.approvalRequest, [request({ status: 'APPROVED', decided_by: by })]);

  let service: LogisticsVoucherApprovalService;
  const handler = (docType: string): ApprovalDocumentHandler => {
    service.onModuleInit();
    const call = approvals.registerDocumentHandler.mock.calls.find((c) => c[0] === docType);
    expect(call).toBeDefined();
    return call![1];
  };
  const decide = (docType: string, req: any, decision: 'APPROVED' | 'REJECTED', user: any, reason: string | null = decision === 'REJECTED' ? 'Wrong amount' : null) =>
    handler(docType).decide(req, decision, reason, 't1', user);
  const voucherNow = (id = 'ex-1') => rows.get(schema.expenseDocument)!.find((v) => v.expense_id === id)!;
  const tripNow = () => rows.get(schema.logisticsTrip)![0];
  const voucherWrites = () => updates.filter((u) => u.table === schema.expenseDocument);
  const tripWrites = () => updates.filter((u) => u.table === schema.logisticsTrip);
  const nothingWritten = () => {
    expect(updates).toEqual([]);
    expect(journal.createAndPostSystemJournal).not.toHaveBeenCalled();
    expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    rows.clear();
    updates.length = 0;
    locked.length = 0;
    grants.clear();
    jest.clearAllMocks();
    rows.set(schema.expenseDocument, [voucher()]);
    rows.set(schema.logisticsTrip, [trip()]);
    rows.set(schema.glAccountMaster, [{ company_id: 'co-1', is_active: true, account_code: '5100' }]);
    rows.set(schema.approvalRequest, []);
    rows.set(schema.locationMaster, [{ location_id: 'farm-porta', location_name: 'Porta' }]);
    grants.set('u-fin', [grant('COST_APPROVAL')]);
    grants.set('u-hof', [grant('HOF_APPROVAL')]);
    journal.createAndPostSystemJournal.mockResolvedValue({ journal_id: 'jn-1', journal_no: 'JE-000101' });
    glPosting.resolveFarmCostCentre.mockResolvedValue('cc-porta');
    approvals.submitFarmDocument.mockResolvedValue('req-new');
    trips.loadTrip.mockImplementation(async () => ({ ...tripNow() }));
    costs.baseCurrency.mockResolvedValue({ iso_code: 'USD' });
    costs.view.mockResolvedValue({ trip_id: 'trip-1' });
    // Phase 5: resubmit checks the source's own edit permission (the route admits either).
    grants.set('u-sub', [{ moduleCode: 'LOGISTICS', resource: 'TRIP', canView: true, canEdit: true }]);
    rows.set(schema.logisticsWorkOrder, [workOrder()]);
    orders.findOne.mockResolvedValue({ work_order_id: 'wo-3', vouchers: [] });
    const cls = transactionCls(db);
    const expenses = new ExpenseService(cls, journal as never, glPosting as never, audit as never);
    service = new LogisticsVoucherApprovalService(cls, audit as never, approvals as never, expenses, trips as never, costs as never, orders as never);
  });

  describe('Finance approval', () => {
    it('500.00 posts on Finance approval', async () => {
      await decide('LOGISTICS_VOUCHER', request(), 'APPROVED', finance);

      expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
      const today = (() => {
        const d = new Date();
        const p = (x: number) => String(x).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      })();
      expect(journal.createAndPostSystemJournal).toHaveBeenCalledTimes(1);
      const posted = journal.createAndPostSystemJournal.mock.calls[0][0];
      expect(posted).toMatchObject({
        tenantId: 't1', companyId: 'co-1', postingDate: today, sourceDocumentType: 'EXPENSE', sourceDocumentNo: 'EXP000031', userId: 'u-fin',
      });
      expect(posted.lines).toEqual([
        expect.objectContaining({ glAccountId: 'gl-freight', costCenterId: 'cc-porta', debitAmount: 500, creditAmount: 0 }),
        expect.objectContaining({ glAccountId: 'gl-bank', costCenterId: 'cc-porta', debitAmount: 0, creditAmount: 500 }),
      ]);
      expect(glPosting.resolveFarmCostCentre).toHaveBeenCalledWith('farm-porta');
      expect(voucherNow()).toMatchObject({ status: 'POSTED', journal_id: 'jn-1', posting_date: today });
    });

    it('500.01 raises LOGISTICS_VOUCHER_HOF with farmId and posts nothing', async () => {
      rows.set(schema.expenseDocument, [voucher({ amount: '-500.0100' })]);

      await decide('LOGISTICS_VOUCHER', request({ cost_impact: '500.01' }), 'APPROVED', finance);

      expect(approvals.submitFarmDocument).toHaveBeenCalledTimes(1);
      const [doc, tenant, by] = approvals.submitFarmDocument.mock.calls[0];
      expect(doc).toMatchObject({
        documentType: 'LOGISTICS_VOUCHER_HOF', documentId: 'ex-1', documentNo: 'EXP000031', farmId: 'farm-porta', companyId: 'co-1',
        title: 'Trip TRP-000012 logistics cost, Porta: USD 500.00', costImpact: '500.01',
      });
      expect([tenant, by]).toEqual(['t1', finance]);
      expect(journal.createAndPostSystemJournal).not.toHaveBeenCalled();
      expect(voucherWrites()).toEqual([]);
      expect(voucherNow().status).toBe('SUBMITTED');
    });
  });

  describe('Head of Farm approval', () => {
    beforeEach(() => {
      rows.set(schema.expenseDocument, [voucher({ amount: '-620.0000' })]);
      financeApproved();
    });

    it('Head of Farm approval posts', async () => {
      await decide('LOGISTICS_VOUCHER_HOF', hofRequest(), 'APPROVED', hof);

      expect(journal.createAndPostSystemJournal).toHaveBeenCalledTimes(1);
      expect(journal.createAndPostSystemJournal.mock.calls[0][0].lines).toEqual([
        expect.objectContaining({ glAccountId: 'gl-freight', debitAmount: 620, creditAmount: 0 }),
        expect.objectContaining({ glAccountId: 'gl-bank', debitAmount: 0, creditAmount: 620 }),
      ]);
      expect(voucherNow()).toMatchObject({ status: 'POSTED', journal_id: 'jn-1' });
      expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
    });

    it.each(['APPROVED', 'REJECTED'] as const)('a non-admin who gave the Finance approval cannot decide at Head of Farm (%s)', async (decision) => {
      financeApproved('u-hof');
      grants.set('u-hof', [grant('HOF_APPROVAL'), grant('COST_APPROVAL')]);

      await expect(decide('LOGISTICS_VOUCHER_HOF', hofRequest(), decision, hof)).rejects.toThrow(ForbiddenException);
      nothingWritten();
      expect(voucherNow().status).toBe('SUBMITTED');
    });

    it('an admin who gave the Finance approval can approve at Head of Farm', async () => {
      financeApproved('u-adm');
      await decide('LOGISTICS_VOUCHER_HOF', hofRequest(), 'APPROVED', admin);
      expect(voucherNow().status).toBe('POSTED');
    });

    it('an admin who gave the Finance approval can reject at Head of Farm', async () => {
      financeApproved('u-adm');
      await decide('LOGISTICS_VOUCHER_HOF', hofRequest(), 'REJECTED', admin);
      expect(voucherNow().status).toBe('REJECTED');
    });

    it('an admin may give the second approval when someone else gave the first', async () => {
      await decide('LOGISTICS_VOUCHER_HOF', hofRequest(), 'APPROVED', admin);
      expect(voucherNow().status).toBe('POSTED');
    });
  });

  describe('permissions', () => {
    it.each([
      ['Finance, by a Head of Farm', 'LOGISTICS_VOUCHER', () => request(), hof],
      ['Finance, by a production approver', 'LOGISTICS_VOUCHER', () => request(), { userId: 'u-prod', userType: 'STANDARD_USER' }],
      ['Head of Farm, by Finance', 'LOGISTICS_VOUCHER_HOF', () => hofRequest(), { userId: 'u-fin2', userType: 'STANDARD_USER' }],
      ['Head of Farm, by a production approver', 'LOGISTICS_VOUCHER_HOF', () => hofRequest(), { userId: 'u-prod', userType: 'STANDARD_USER' }],
    ])('wrong permission refused at each stage: %s', async (_name, docType, req, user) => {
      grants.set('u-fin2', [grant('COST_APPROVAL')]);
      grants.set('u-prod', [{ moduleCode: 'PRODUCTION', resource: 'APPROVAL', canView: true, canApprove: true }]);
      financeApproved();

      for (const decision of ['APPROVED', 'REJECTED'] as const) {
        await expect(decide(docType, req(), decision, user)).rejects.toThrow(
          new ForbiddenException('You do not have permission to approve this logistics request.'),
        );
      }
      nothingWritten();
    });
  });

  describe('rejection', () => {
    it.each([
      ['Finance', 'LOGISTICS_VOUCHER', () => request(), finance],
      ['Head of Farm', 'LOGISTICS_VOUCHER_HOF', () => hofRequest(), hof],
    ])('a rejection with no reason is refused and writes nothing (%s)', async (_stage, docType, req, user) => {
      for (const reason of [null, '']) {
        await expect(decide(docType, req(), 'REJECTED', user, reason)).rejects.toThrow(new BadRequestException('A rejection reason is required.'));
      }
      nothingWritten();
      expect(voucherNow().status).toBe('SUBMITTED');
    });

    it.each([
      ['Finance', 'LOGISTICS_VOUCHER', () => request(), finance],
      ['Head of Farm', 'LOGISTICS_VOUCHER_HOF', () => hofRequest(), hof],
    ])('reject at either stage → REJECTED, no journal (%s)', async (_stage, docType, req, user) => {
      financeApproved();
      rows.set(schema.expenseDocument, [voucher({ amount: '-620.0000' })]);

      await decide(docType, req(), 'REJECTED', user);

      expect(voucherNow().status).toBe('REJECTED');
      expect(voucherNow().journal_id).toBeNull();
      expect(journal.createAndPostSystemJournal).not.toHaveBeenCalled();
      expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
      expect(tripWrites()).toEqual([]);
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'REJECT', entityName: 'expense_document', entityId: 'ex-1', newValues: expect.objectContaining({ status: 'REJECTED' }),
      }));
    });

    it('refuses to decide a voucher that is no longer SUBMITTED', async () => {
      rows.set(schema.expenseDocument, [voucher({ status: 'POSTED', journal_id: 'jn-0' })]);

      await expect(decide('LOGISTICS_VOUCHER', request(), 'APPROVED', finance)).rejects.toThrow(BadRequestException);
      nothingWritten();
    });
  });

  describe('withdraw', () => {
    it.each([
      ['Finance', 'LOGISTICS_VOUCHER', () => request()],
      ['Head of Farm', 'LOGISTICS_VOUCHER_HOF', () => hofRequest()],
    ])('withdraw → REJECTED (%s request); the view then reads "Withdrawn"', async (_stage, docType, req) => {
      await handler(docType).withdraw(req(), 't1', { userId: 'u-sub' });

      expect(voucherNow().status).toBe('REJECTED');
      expect(journal.createAndPostSystemJournal).not.toHaveBeenCalled();
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'STATUS_CHANGE', entityName: 'expense_document', entityId: 'ex-1', newValues: expect.objectContaining({ status: 'REJECTED' }),
      }));
    });
  });

  describe('resubmit', () => {
    beforeEach(() => rows.set(schema.expenseDocument, [voucher({ status: 'REJECTED', remarks: 'old' })]));

    it('resubmit updates amount (stored negative) and raises a Finance request again', async () => {
      await expect(service.resubmit('ex-1', { amount: '480.50', remarks: ' Toll receipt found ' }, 't1', { userId: 'u-sub' }))
        .resolves.toEqual({ trip_id: 'trip-1' });

      expect(trips.loadTrip).toHaveBeenCalledWith('trip-1', 't1');
      expect(voucherNow()).toMatchObject({ amount: '-480.5000', remarks: 'Toll receipt found', status: 'SUBMITTED', journal_id: null });
      expect(approvals.submitFarmDocument).toHaveBeenCalledTimes(1);
      const doc = approvals.submitFarmDocument.mock.calls[0][0];
      expect(doc).toMatchObject({
        documentType: 'LOGISTICS_VOUCHER', documentId: 'ex-1', documentNo: 'EXP000031', companyId: 'co-1', location_label: 'Porta',
        title: 'Trip TRP-000012 logistics cost, Porta: USD 480.50', costImpact: '480.50',
      });
      expect(doc.farmId).toBeUndefined();
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'UPDATE', entityName: 'expense_document', entityId: 'ex-1',
        oldValues: expect.objectContaining({ amount: '-500.0000', status: 'REJECTED' }),
        newValues: expect.objectContaining({ amount: '-480.5000', status: 'SUBMITTED' }),
      }));
    });

    it('keeps the remarks when none are sent', async () => {
      await service.resubmit('ex-1', { amount: 480 }, 't1', { userId: 'u-sub' });
      expect(voucherNow()).toMatchObject({ amount: '-480.0000', remarks: 'old', status: 'SUBMITTED' });
    });

    it.each(['SUBMITTED', 'POSTED'])('resubmit refused unless REJECTED (%s)', async (status) => {
      rows.set(schema.expenseDocument, [voucher({ status })]);

      await expect(service.resubmit('ex-1', { amount: 480 }, 't1', { userId: 'u-sub' })).rejects.toThrow(BadRequestException);
      nothingWritten();
    });

    it.each([0, -5, '0.00', 'abc', 1.005, undefined])('resubmit refused when the amount is not above 0 (%p)', async (amount) => {
      await expect(service.resubmit('ex-1', { amount } as any, 't1', { userId: 'u-sub' })).rejects.toThrow(BadRequestException);
      nothingWritten();
    });

    it('does not resubmit a voucher whose trip the user cannot reach', async () => {
      trips.loadTrip.mockRejectedValue(new BadRequestException('Trip not found.'));
      await expect(service.resubmit('ex-1', { amount: 480 }, 't1', { userId: 'u-sub' })).rejects.toThrow('Trip not found.');
      nothingWritten();
    });
  });

  describe('trip close', () => {
    it('last POSTED voucher sets trip CLOSED and closed_at', async () => {
      rows.set(schema.expenseDocument, [voucher(), voucher({ expense_id: 'ex-2', document_no: 'EXP000032', status: 'POSTED', journal_id: 'jn-0' })]);

      await decide('LOGISTICS_VOUCHER', request(), 'APPROVED', finance);

      expect(tripNow()).toMatchObject({ status: 'CLOSED', closed_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/) });
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'STATUS_CHANGE', entityName: 'logistics_trip', entityId: 'trip-1',
        oldValues: { status: 'RETURNED' }, newValues: expect.objectContaining({ status: 'CLOSED' }),
      }));
      // The trip is locked before the voucher, the one order every voucher write takes.
      expect(locked.indexOf(schema.logisticsTrip)).toBeLessThan(locked.indexOf(schema.expenseDocument));
    });

    it.each(['SUBMITTED', 'REJECTED'])('not while another is %s', async (status) => {
      rows.set(schema.expenseDocument, [voucher(), voucher({ expense_id: 'ex-2', document_no: 'EXP000032', status })]);

      await decide('LOGISTICS_VOUCHER', request(), 'APPROVED', finance);

      expect(voucherNow().status).toBe('POSTED');
      expect(tripNow().status).toBe('RETURNED');
      expect(tripWrites()).toEqual([]);
    });
  });

  describe('post failure', () => {
    it('post failure leaves voucher SUBMITTED (the handler throws)', async () => {
      rows.set(schema.glAccountMaster, [{ company_id: 'co-1', is_active: false, account_code: '6100' }]);

      await expect(decide('LOGISTICS_VOUCHER', request(), 'APPROVED', finance)).rejects.toThrow(/inactive and cannot be posted to/);

      expect(voucherNow()).toMatchObject({ status: 'SUBMITTED', journal_id: null });
      expect(tripNow().status).toBe('RETURNED');
      nothingWritten();
    });

    it('a journal that refuses also throws out of the handler, and the trip is not closed', async () => {
      journal.createAndPostSystemJournal.mockRejectedValue(new BadRequestException('Accounting period is closed.'));

      await expect(decide('LOGISTICS_VOUCHER', request(), 'APPROVED', finance)).rejects.toThrow('Accounting period is closed.');
      expect(voucherNow().status).toBe('SUBMITTED');
      expect(tripWrites()).toEqual([]);
    });
  });

  /** Logistics Phase 5, Task 5: a work order's maintenance voucher takes the same approval; its source is the work order. */
  describe('work-order vouchers', () => {
    const woVoucher = (over: any = {}) => voucher({
      trip_id: null, work_order_id: 'wo-3', description: 'Work order WO-000003 maintenance cost', expense_gl_account_id: 'gl-maint',
      amount: '-420.0000', ...over,
    });
    const woRequest = (over: any = {}) => request({ title: 'Work order WO-000003 maintenance cost, Porta: USD 420.00', cost_impact: '420.00', ...over });
    const maintenance = { userId: 'u-mnt', userType: 'STANDARD_USER' };
    const woWrites = () => updates.filter((u) => u.table === schema.logisticsWorkOrder);

    beforeEach(() => {
      rows.set(schema.expenseDocument, [woVoucher()]);
      grants.set('u-mnt', [{ moduleCode: 'LOGISTICS', resource: 'MAINTENANCE', canView: true, canEdit: true }]);
    });

    it('Finance approval posts it, Dr maintenance Cr paid-from, without touching any trip', async () => {
      await decide('LOGISTICS_VOUCHER', woRequest(), 'APPROVED', finance);

      expect(journal.createAndPostSystemJournal).toHaveBeenCalledTimes(1);
      expect(journal.createAndPostSystemJournal.mock.calls[0][0].lines).toEqual([
        expect.objectContaining({ glAccountId: 'gl-maint', costCenterId: 'cc-porta', debitAmount: 420, creditAmount: 0 }),
        expect.objectContaining({ glAccountId: 'gl-bank', costCenterId: 'cc-porta', debitAmount: 0, creditAmount: 420 }),
      ]);
      expect(voucherNow()).toMatchObject({ status: 'POSTED', journal_id: 'jn-1' });
      expect(locked).not.toContain(schema.logisticsTrip);
      expect(tripWrites()).toEqual([]);
      expect(woWrites()).toEqual([]);
      expect(tripNow().status).toBe('RETURNED');
      // The source is locked before the voucher.
      expect(locked.indexOf(schema.logisticsWorkOrder)).toBeGreaterThanOrEqual(0);
      expect(locked.indexOf(schema.logisticsWorkOrder)).toBeLessThan(locked.indexOf(schema.expenseDocument));
    });

    it('500.01 raises the Head of Farm request for the home farm and posts nothing', async () => {
      rows.set(schema.expenseDocument, [woVoucher({ amount: '-500.0100' })]);

      await decide('LOGISTICS_VOUCHER', woRequest({ cost_impact: '500.01' }), 'APPROVED', finance);

      expect(approvals.submitFarmDocument).toHaveBeenCalledTimes(1);
      expect(approvals.submitFarmDocument.mock.calls[0][0]).toMatchObject({
        documentType: 'LOGISTICS_VOUCHER_HOF', documentId: 'ex-1', farmId: 'farm-porta', costImpact: '500.01',
        title: 'Work order WO-000003 maintenance cost, Porta: USD 420.00',
      });
      expect(journal.createAndPostSystemJournal).not.toHaveBeenCalled();
      expect(voucherNow().status).toBe('SUBMITTED');
    });

    it('Head of Farm approval posts it', async () => {
      rows.set(schema.expenseDocument, [woVoucher({ amount: '-620.0000' })]);
      financeApproved();
      await decide('LOGISTICS_VOUCHER_HOF', hofRequest(), 'APPROVED', hof);
      expect(voucherNow().status).toBe('POSTED');
      expect(tripWrites()).toEqual([]);
    });

    it('a rejection needs a reason, and with one the voucher is REJECTED', async () => {
      await expect(decide('LOGISTICS_VOUCHER', woRequest(), 'REJECTED', finance, null)).rejects.toThrow('A rejection reason is required.');
      nothingWritten();

      await decide('LOGISTICS_VOUCHER', woRequest(), 'REJECTED', finance, 'Invoice missing');
      expect(voucherNow().status).toBe('REJECTED');
      expect(journal.createAndPostSystemJournal).not.toHaveBeenCalled();
    });

    it('withdraw returns it as REJECTED', async () => {
      await handler('LOGISTICS_VOUCHER').withdraw(woRequest(), 't1', { userId: 'u-mnt' });
      expect(voucherNow().status).toBe('REJECTED');
      expect(locked).not.toContain(schema.logisticsTrip);
    });

    describe('resubmit', () => {
      beforeEach(() => rows.set(schema.expenseDocument, [woVoucher({ status: 'REJECTED', remarks: 'old' })]));

      it("raises Finance again with the work order's title, corrects the work order's cost, and returns the work order", async () => {
        await expect(service.resubmit('ex-1', { amount: '380.00' }, 't1', maintenance)).resolves.toEqual({ work_order_id: 'wo-3', vouchers: [] });

        expect(orders.findOne).toHaveBeenCalledWith('wo-3', 't1');
        expect(trips.loadTrip).not.toHaveBeenCalled();
        expect(voucherNow()).toMatchObject({ amount: '-380.0000', remarks: 'old', status: 'SUBMITTED' });
        expect(approvals.submitFarmDocument).toHaveBeenCalledTimes(1);
        expect(approvals.submitFarmDocument.mock.calls[0][0]).toMatchObject({
          documentType: 'LOGISTICS_VOUCHER', documentId: 'ex-1', companyId: 'co-1', location_label: 'Porta',
          title: 'Work order WO-000003 maintenance cost, Porta: USD 380.00', costImpact: '380.00',
        });
        expect(woWrites()).toEqual([expect.objectContaining({ set: expect.objectContaining({ cost: '380.00' }) })]);
        expect(tripWrites()).toEqual([]);
        expect(locked.indexOf(schema.logisticsWorkOrder)).toBeLessThan(locked.indexOf(schema.expenseDocument));
      });

      it('needs MAINTENANCE edit: a user with only TRIP edit is refused, and writes nothing', async () => {
        await expect(service.resubmit('ex-1', { amount: '380.00' }, 't1', { userId: 'u-sub', userType: 'STANDARD_USER' }))
          .rejects.toThrow(ForbiddenException);
        nothingWritten();
      });

      it('a trip voucher needs TRIP edit: a user with only MAINTENANCE edit is refused', async () => {
        rows.set(schema.expenseDocument, [voucher({ status: 'REJECTED' })]);
        await expect(service.resubmit('ex-1', { amount: '380.00' }, 't1', maintenance)).rejects.toThrow(ForbiddenException);
        nothingWritten();
      });

      it('does not resubmit a voucher whose work order the user cannot reach', async () => {
        orders.findOne.mockRejectedValue(new BadRequestException('Work order not found.'));
        await expect(service.resubmit('ex-1', { amount: '380.00' }, 't1', maintenance)).rejects.toThrow('Work order not found.');
        nothingWritten();
      });
    });
  });
});
