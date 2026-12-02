import { BadRequestException } from '@nestjs/common';
import * as schema from '../../../core/database/schema';
import { transactionCls } from '../../../test-utils/transaction-cls';
import { ExpenseService } from './expense.service';

/** Logistics Phase 4, Task 4 (and Phase 5): the pending logistics voucher. Table doubles answer by table; inserts are recorded. */
describe('ExpenseService.createPendingLogisticsVoucher', () => {
  const rows = new Map<unknown, any[]>();
  const inserts: { table: unknown; values: any }[] = [];
  const chain = (table: unknown) => {
    const self: any = {
      from: () => self, where: () => self, limit: () => self, for: () => self,
      then: (ok: any, err: any) => Promise.resolve(rows.get(table) ?? []).then(ok, err),
    };
    return self;
  };
  const db: any = {
    select: jest.fn(() => ({ from: (t: unknown) => chain(t) })),
    insert: jest.fn((table: unknown) => ({ values: jest.fn(async (values: any) => { inserts.push({ table, values }); }) })),
  };
  const journal = { createAndPostSystemJournal: jest.fn() };
  const audit = { log: jest.fn().mockResolvedValue({}) };
  let service: ExpenseService;

  const input = (over: any = {}) => ({
    tenantId: 't1', companyId: 'co-1', tripId: 'trip-1', farmId: 'farm-1', amount: 405.98, expenseAccountId: 'gl-exp',
    paymentAccountId: 'gl-pay', description: 'Trip TRP-000001 logistics cost', postingDate: '2026-12-01', ...over,
  });

  beforeEach(() => {
    rows.clear();
    inserts.length = 0;
    jest.clearAllMocks();
    rows.set(schema.glAccountMaster, [{ company_id: 'co-1', is_active: true, account_code: '5100' }]);
    rows.set(schema.locationMaster, [{ company_id: 'co-1', location_type: 'FARM' }]);
    rows.set(schema.expenseDocument, [{ maxSeq: 7 }]);
    service = new ExpenseService(transactionCls(db), journal as never, {} as never, audit as never);
  });

  it('stores a SUBMITTED EXPENSE with a negative amount, the farm as location, the trip, and no journal', async () => {
    await expect(service.createPendingLogisticsVoucher(input(), { userId: 'u-1' })).resolves.toEqual({
      expense_id: expect.any(String), document_no: 'EXP000008',
    });
    expect(inserts).toHaveLength(1);
    expect(inserts[0].values).toMatchObject({
      doc_type: 'EXPENSE', status: 'SUBMITTED', amount: '-405.9800', journal_id: null, location_id: 'farm-1', trip_id: 'trip-1',
      expense_gl_account_id: 'gl-exp', payment_gl_account_id: 'gl-pay', posting_date: '2026-12-01', tenant_id: 't1', company_id: 'co-1',
      description: 'Trip TRP-000001 logistics cost', created_by: 'u-1',
    });
    expect(journal.createAndPostSystemJournal).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ entityName: 'expense_document', entityId: inserts[0].values.expense_id }));
  });

  it('refuses an amount that is not above zero, without writing', async () => {
    await expect(service.createPendingLogisticsVoucher(input({ amount: 0 }))).rejects.toThrow(BadRequestException);
    expect(inserts).toHaveLength(0);
  });

  it('refuses an account of another company', async () => {
    rows.set(schema.glAccountMaster, [{ company_id: 'co-2', is_active: true, account_code: '5100' }]);
    await expect(service.createPendingLogisticsVoucher(input())).rejects.toThrow(/does not belong to this company/);
    expect(inserts).toHaveLength(0);
  });

  it('refuses a location that is not a farm of the company', async () => {
    rows.set(schema.locationMaster, [{ company_id: 'co-1', location_type: 'SHED' }]);
    await expect(service.createPendingLogisticsVoucher(input())).rejects.toThrow('Location must be a farm of this company.');
    expect(inserts).toHaveLength(0);
  });

  // Logistics Phase 5, Task 5: a work order's maintenance cost uses the same pending voucher.
  it('stores a work-order voucher with work_order_id and no trip', async () => {
    await service.createPendingLogisticsVoucher(
      input({ tripId: undefined, workOrderId: 'wo-3', amount: 420, expenseAccountId: 'gl-maint', description: 'Work order WO-000003 maintenance cost' }),
      { userId: 'u-1' },
    );
    expect(inserts).toHaveLength(1);
    expect(inserts[0].values).toMatchObject({
      doc_type: 'EXPENSE', status: 'SUBMITTED', amount: '-420.0000', journal_id: null, location_id: 'farm-1', work_order_id: 'wo-3', trip_id: null,
      expense_gl_account_id: 'gl-maint', payment_gl_account_id: 'gl-pay', description: 'Work order WO-000003 maintenance cost',
    });
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ newValues: expect.objectContaining({ work_order_id: 'wo-3' }) }));
  });

  it.each([
    ['both a trip and a work order', { workOrderId: 'wo-3' }],
    ['neither', { tripId: undefined }],
  ])('refuses a voucher with %s, without writing', async (_name, over) => {
    await expect(service.createPendingLogisticsVoucher(input(over))).rejects.toThrow('A logistics voucher belongs to exactly one trip or one work order.');
    expect(inserts).toHaveLength(0);
  });
});

/** Logistics Phase 4, Task 5: an approved trip voucher posts. */
describe('ExpenseService.postPendingVoucher', () => {
  const rows = new Map<unknown, any[]>();
  const updates: { table: unknown; set: any }[] = [];
  const chain = (table: unknown) => {
    const self: any = {
      from: () => self, where: () => self, limit: () => self, for: () => self,
      then: (ok: any, err: any) => Promise.resolve(rows.get(table) ?? []).then(ok, err),
    };
    return self;
  };
  const db: any = {
    select: jest.fn(() => ({ from: (t: unknown) => chain(t) })),
    update: jest.fn((table: unknown) => ({ set: jest.fn((set: any) => ({ where: jest.fn(async () => { updates.push({ table, set }); }) })) })),
  };
  const journal = { createAndPostSystemJournal: jest.fn() };
  const glPosting = { resolveFarmCostCentre: jest.fn() };
  const audit = { log: jest.fn().mockResolvedValue({}) };
  let service: ExpenseService;
  const voucher = (over: any = {}) => ({
    expense_id: 'ex-1', tenant_id: 't1', company_id: 'co-1', doc_type: 'EXPENSE', document_no: 'EXP000031', amount: '-405.9800',
    description: 'Trip TRP-000012 logistics cost', remarks: null, expense_gl_account_id: 'gl-freight', payment_gl_account_id: 'gl-bank',
    location_id: 'farm-porta', status: 'SUBMITTED', journal_id: null, trip_id: 'trip-1', posting_date: '2026-11-30', ...over,
  });

  beforeEach(() => {
    rows.clear();
    updates.length = 0;
    jest.clearAllMocks();
    rows.set(schema.expenseDocument, [voucher()]);
    rows.set(schema.glAccountMaster, [{ company_id: 'co-1', is_active: true, account_code: '5100' }]);
    journal.createAndPostSystemJournal.mockResolvedValue({ journal_id: 'jn-1' });
    glPosting.resolveFarmCostCentre.mockResolvedValue('cc-porta');
    service = new ExpenseService(transactionCls(db), journal as never, glPosting as never, audit as never);
  });

  it("posts Dr the freight account, Cr the paid-from account for the positive amount, with the farm's cost centre", async () => {
    await service.postPendingVoucher('ex-1', 't1', '2026-12-01', { userId: 'u-fin' });

    expect(glPosting.resolveFarmCostCentre).toHaveBeenCalledWith('farm-porta');
    expect(journal.createAndPostSystemJournal).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 't1', companyId: 'co-1', postingDate: '2026-12-01', sourceDocumentType: 'EXPENSE', sourceDocumentNo: 'EXP000031', userId: 'u-fin',
      lines: [
        expect.objectContaining({ glAccountId: 'gl-freight', costCenterId: 'cc-porta', debitAmount: 405.98, creditAmount: 0 }),
        expect.objectContaining({ glAccountId: 'gl-bank', costCenterId: 'cc-porta', debitAmount: 0, creditAmount: 405.98 }),
      ],
    }));
    expect(updates).toEqual([{
      table: schema.expenseDocument,
      set: expect.objectContaining({ status: 'POSTED', journal_id: 'jn-1', posting_date: '2026-12-01', cost_center_id: 'cc-porta' }),
    }]);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'POST', entityName: 'expense_document', entityId: 'ex-1' }));
  });

  it.each(['POSTED', 'REJECTED'])('refuses a voucher that is %s, without posting', async (status) => {
    rows.set(schema.expenseDocument, [voucher({ status })]);
    await expect(service.postPendingVoucher('ex-1', 't1', '2026-12-01')).rejects.toThrow(BadRequestException);
    expect(journal.createAndPostSystemJournal).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it('re-asserts the accounts: an inactive one refuses the posting before any write', async () => {
    rows.set(schema.glAccountMaster, [{ company_id: 'co-1', is_active: false, account_code: '6100' }]);
    await expect(service.postPendingVoucher('ex-1', 't1', '2026-12-01')).rejects.toThrow(/inactive and cannot be posted to/);
    expect(journal.createAndPostSystemJournal).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it('refuses a voucher that is not there', async () => {
    rows.set(schema.expenseDocument, []);
    await expect(service.postPendingVoucher('ex-1', 't1', '2026-12-01')).rejects.toThrow('Document not found.');
  });
});
