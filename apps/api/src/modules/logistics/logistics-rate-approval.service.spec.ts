import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { transactionCls } from '../../test-utils/transaction-cls';
import * as schema from '../../core/database/schema';
import { LogisticsRateApprovalService } from './logistics-rate-approval.service';
import type { ApprovalDocumentHandler } from '../production/approval/approval.service';

/** Logistics Phase 4, Task 2. The db double answers by table and records every update. */
describe('LogisticsRateApprovalService', () => {
  const rows = new Map<unknown, any[]>();
  const updates: { table: unknown; set: any }[] = [];
  const chain = (table: unknown) => {
    const self: any = {
      from: () => self, innerJoin: () => self, where: () => self, limit: () => self, for: () => self,
      then: (ok: any, err: any) => Promise.resolve(rows.get(table) ?? []).then(ok, err),
    };
    return self;
  };
  const db: any = {
    select: jest.fn(() => ({ from: (t: unknown) => chain(t) })),
    update: jest.fn((table: unknown) => ({
      set: jest.fn((set: any) => {
        updates.push({ table, set });
        return { where: jest.fn().mockResolvedValue([{ affectedRows: 1 }]) };
      }),
    })),
  };
  const audit = { log: jest.fn().mockResolvedValue({}) };
  const approvals = { registerDocumentHandler: jest.fn(), submitFarmDocument: jest.fn().mockResolvedValue('req-1') };
  const masters = { findOne: jest.fn() };

  const rate = (over: any = {}) => ({
    rate_id: 'rate-0001-aaaa', tenant_id: 't1', company_id: 'co-1', carrier_supplier_id: 'sup-1', route_id: 'rt-1',
    rate_basis: 'KM', rate: '10.0000', valid_from: '2026-01-01', valid_to: null, approval_status: 'DRAFT', ...over,
  });
  const user = { userId: 'u-1', userType: 'STANDARD_USER' };
  const request: any = { request_id: 'req-1', company_id: 'co-1', document_id: 'rate-0001-aaaa', doc_type: 'LOGISTICS_FREIGHT_RATE' };
  /** The grants the decider's roles give, as loadUserPermissions reads them. */
  const financeGrant = { moduleCode: 'LOGISTICS', resource: 'COST_APPROVAL', canView: true, canApprove: true };

  let service: LogisticsRateApprovalService;
  const handler = (): ApprovalDocumentHandler => {
    service.onModuleInit();
    expect(approvals.registerDocumentHandler).toHaveBeenCalledWith('LOGISTICS_FREIGHT_RATE', expect.anything());
    return approvals.registerDocumentHandler.mock.calls[0][1];
  };

  beforeEach(() => {
    rows.clear();
    updates.length = 0;
    jest.clearAllMocks();
    rows.set(schema.logisticsFreightRate, [rate()]);
    rows.set(schema.companyMaster, [{ company_id: 'co-1', base_currency_id: 'cur-1' }]);
    rows.set(schema.currencyMaster, [{ currency_id: 'cur-1', iso_code: 'ZAR' }]);
    rows.set(schema.userRoleAssignment, [financeGrant]);
    masters.findOne.mockResolvedValue({ ...rate(), carrier_name: 'Swift Haulage', route_code: 'MILL-F1' });
    service = new LogisticsRateApprovalService(transactionCls(db), audit as never, approvals as never, masters as never);
  });

  it('submits a DRAFT rate', async () => {
    await service.submit('rate-0001-aaaa', 't1', user);

    expect(updates).toEqual([{ table: schema.logisticsFreightRate, set: expect.objectContaining({ approval_status: 'PENDING' }) }]);
    expect(approvals.submitFarmDocument).toHaveBeenCalledWith(
      expect.objectContaining({ documentType: 'LOGISTICS_FREIGHT_RATE', documentId: 'rate-0001-aaaa', companyId: 'co-1' }),
      't1',
      user,
    );
    const doc = approvals.submitFarmDocument.mock.calls[0][0];
    expect(doc.farmId).toBeUndefined();
    // The approver reads what is being approved, in the company's own base currency.
    expect(doc.title).toContain('Swift Haulage');
    expect(doc.title).toContain('ZAR 10.0000 per KM');
  });

  it('refuses a rate that is not DRAFT', async () => {
    rows.set(schema.logisticsFreightRate, [rate({ approval_status: 'APPROVED' })]);

    await expect(service.submit('rate-0001-aaaa', 't1', user)).rejects.toThrow(BadRequestException);
    expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it('refuses when the company has no base currency', async () => {
    rows.set(schema.currencyMaster, []);

    await expect(service.submit('rate-0001-aaaa', 't1', user)).rejects.toThrow('base currency');
    expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it.each(['APPROVED', 'REJECTED'] as const)('a %s decision sets the rate to it', async (decision) => {
    rows.set(schema.logisticsFreightRate, [rate({ approval_status: 'PENDING' })]);

    await handler().decide(request, decision, null, 't1', user);

    expect(updates).toEqual([{ table: schema.logisticsFreightRate, set: expect.objectContaining({ approval_status: decision }) }]);
  });

  it('withdraw sets DRAFT', async () => {
    rows.set(schema.logisticsFreightRate, [rate({ approval_status: 'PENDING' })]);

    await handler().withdraw(request, 't1', user);

    expect(updates).toEqual([{ table: schema.logisticsFreightRate, set: expect.objectContaining({ approval_status: 'DRAFT' }) }]);
  });

  it('refuses a decider without COST_APPROVAL and writes nothing', async () => {
    rows.set(schema.logisticsFreightRate, [rate({ approval_status: 'PENDING' })]);
    rows.set(schema.userRoleAssignment, [{ moduleCode: 'PRODUCTION', resource: 'APPROVAL', canApprove: true }]);

    await expect(handler().decide(request, 'APPROVED', null, 't1', user)).rejects.toThrow(
      new ForbiddenException('You do not have permission to approve this logistics request.'),
    );
    expect(updates).toEqual([]);
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('refuses to decide a rate that is no longer pending', async () => {
    await expect(handler().decide(request, 'APPROVED', null, 't1', user)).rejects.toThrow(BadRequestException);
    expect(updates).toEqual([]);
  });
});
