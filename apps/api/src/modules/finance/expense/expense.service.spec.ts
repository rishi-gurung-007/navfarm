import { BadRequestException } from '@nestjs/common';
import * as schema from '../../../core/database/schema';
import { transactionCls } from '../../../test-utils/transaction-cls';
import { ExpenseService } from './expense.service';

/** Logistics Phase 4, Task 4: the pending trip voucher. Table doubles answer by table; inserts are recorded. */
describe('ExpenseService.createPendingTripVoucher', () => {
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
    await expect(service.createPendingTripVoucher(input(), { userId: 'u-1' })).resolves.toEqual({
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
    await expect(service.createPendingTripVoucher(input({ amount: 0 }))).rejects.toThrow(BadRequestException);
    expect(inserts).toHaveLength(0);
  });

  it('refuses an account of another company', async () => {
    rows.set(schema.glAccountMaster, [{ company_id: 'co-2', is_active: true, account_code: '5100' }]);
    await expect(service.createPendingTripVoucher(input())).rejects.toThrow(/does not belong to this company/);
    expect(inserts).toHaveLength(0);
  });

  it('refuses a location that is not a farm of the company', async () => {
    rows.set(schema.locationMaster, [{ company_id: 'co-1', location_type: 'SHED' }]);
    await expect(service.createPendingTripVoucher(input())).rejects.toThrow('Location must be a farm of this company.');
    expect(inserts).toHaveLength(0);
  });
});
