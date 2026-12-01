import { BadRequestException } from '@nestjs/common';
import { getTableName } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import * as schema from '../../core/database/schema';
import { transactionCls } from '../../test-utils/transaction-cls';
import { AuditLogService } from '../system/audit-log/audit-log.service';
import { ExpenseService } from '../finance/expense/expense.service';
import { LogisticsCostService } from './logistics-cost.service';
import { MaintenanceChecksService } from './maintenance-checks.service';
import { WorkOrderService } from './work-order.service';
import { WorkOrderCompletionService } from './work-order-completion.service';

/**
 * Logistics Phase 5, Task 5: completing a work order, and its maintenance voucher. The real work-order, checks, expense
 * and cost services run over a db double that answers by table, narrows each read and update by the ids, company and
 * status its where clause carries, as MySQL would, and applies inserts and updates so later reads see them. Only the
 * approval inbox, journal and cost-centre services are doubles.
 */
describe('WorkOrderCompletionService', () => {
  const rows = new Map<unknown, any[]>();
  const inserts: { table: unknown; values: any }[] = [];
  const updates: { table: unknown; set: any }[] = [];
  const locked: unknown[] = [];
  const affected = new Map<unknown, number>();
  const audit = { log: jest.fn().mockResolvedValue({}) };
  const approvals = { submitFarmDocument: jest.fn() };
  const journal = { createAndPostSystemJournal: jest.fn() };
  const glPosting = { resolveFarmCostCentre: jest.fn() };
  const render = (cond: any) => new MySqlDialect().sqlToQuery(cond);

  const NARROW = [
    'vehicle_id', 'work_order_id', 'company_id', 'status', 'location_id', 'gl_account_id', 'currency_id', 'expense_id', 'plan_id', 'supplier_id',
  ];
  const matches = (table: any, where: { sql: string; params: unknown[] } | undefined, r: any) => {
    if (!where) return true;
    const name = getTableName(table);
    const on = (c: string) => where.sql.includes(`\`${name}\`.\`${c}\``);
    return NARROW.every((c) => !on(c) || !(c in r) || where.params.includes(r[c]));
  };
  const chain = (table: unknown) => {
    let where: { sql: string; params: unknown[] } | undefined;
    const self: any = {
      from: () => self, innerJoin: () => self, leftJoin: () => self, orderBy: () => self, limit: () => self, offset: () => self,
      where: (cond: any) => {
        if (cond) where = render(cond);
        return self;
      },
      for: () => {
        locked.push(table);
        return self;
      },
      then: (ok: any, err: any) =>
        Promise.resolve((rows.get(table) ?? []).filter((r) => matches(table, where, r)).map((r) => ({ ...r }))).then(ok, err),
    };
    return self;
  };
  const db: any = {
    select: jest.fn(() => ({ from: (t: unknown) => chain(t) })),
    insert: jest.fn((table: unknown) => ({
      values: jest.fn(async (v: any) => {
        inserts.push({ table, values: v });
        rows.get(table)?.push(...(Array.isArray(v) ? v : [v]).map((x) => ({ deleted_at: null, ...x })));
      }),
    })),
    update: jest.fn((table: unknown) => ({
      set: jest.fn((set: any) => ({
        where: jest.fn(async (cond: any) => {
          updates.push({ table, set });
          if (affected.has(table)) return [{ affectedRows: affected.get(table) }];
          const hit = (rows.get(table) ?? []).filter((r) => matches(table, render(cond), r));
          for (const r of hit) Object.assign(r, set);
          return [{ affectedRows: hit.length }];
        }),
      })),
    })),
  };

  const company = 'co-1';
  const truck = (over: any = {}) => ({
    vehicle_id: 'v-1', tenant_id: 't1', company_id: company, registration_no: 'VER-T02', vehicle_type: 'BULK_FEED', home_farm_id: 'farm-1',
    odometer_km: '52000.0', status: 'IN_MAINTENANCE', is_active: true, deleted_at: null, ...over,
  });
  const order = (over: any = {}) => ({
    work_order_id: 'wo-3', tenant_id: 't1', company_id: company, work_order_no: 'WO-000003', vehicle_id: 'v-1', plan_id: null,
    title: '10,000 km service', workshop_supplier_id: null, planned_start: '2026-12-01', planned_end: '2026-12-02', status: 'IN_PROGRESS',
    started_at: '2026-12-01 08:00:00', completed_at: null, completion_date: null, odometer_km: null, cost: null, remarks: null,
    completion_remarks: null, cancel_reason: null, is_service_record: false, deleted_at: null, ...over,
  });
  const setting = (over: any = {}) => ({
    company_id: company, tenant_id: 't1', maintenance_expense_account_id: 'gl-maint', paid_from_account_id: 'gl-pay', deleted_at: null, ...over,
  });
  const body = (over: any = {}) => ({ completion_date: '2026-12-02', cost: '420.00', ...over });
  const user = { userId: 'u-1' };

  let service: WorkOrderCompletionService;
  let orders: WorkOrderService;

  const orderNow = () => rows.get(schema.logisticsWorkOrder)!.find((o) => o.work_order_id === 'wo-3')!;
  const truckNow = () => rows.get(schema.logisticsVehicle)![0];
  const vouchers = () => inserts.filter((i) => i.table === schema.expenseDocument);
  const nothingWritten = () => {
    expect(inserts).toEqual([]);
    expect(updates).toEqual([]);
    expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
    expect(orderNow().status).toBe('IN_PROGRESS');
    expect(truckNow().status).toBe('IN_MAINTENANCE');
  };

  beforeEach(() => {
    rows.clear();
    inserts.length = 0;
    updates.length = 0;
    locked.length = 0;
    affected.clear();
    jest.clearAllMocks();
    rows.set(schema.logisticsVehicle, [truck()]);
    rows.set(schema.logisticsWorkOrder, [order()]);
    rows.set(schema.logisticsSetting, [setting()]);
    rows.set(schema.companyMaster, [{ company_id: company, tenant_id: 't1', base_currency_id: 'cur-1' }]);
    rows.set(schema.currencyMaster, [{ currency_id: 'cur-1', iso_code: 'USD' }]);
    rows.set(schema.locationMaster, [{ location_id: 'farm-1', tenant_id: 't1', company_id: company, location_type: 'FARM', location_name: 'Porta' }]);
    rows.set(schema.glAccountMaster, [
      { gl_account_id: 'gl-maint', company_id: company, is_active: true, account_code: '6200' },
      { gl_account_id: 'gl-pay', company_id: company, is_active: true, account_code: '1100' },
    ]);
    rows.set(schema.expenseDocument, []);
    rows.set(schema.approvalRequest, []);
    approvals.submitFarmDocument.mockResolvedValue('req-1');
    const cls = transactionCls(db);
    const checks = new MaintenanceChecksService(cls);
    orders = new WorkOrderService(cls, audit as unknown as AuditLogService, checks);
    const expenses = new ExpenseService(cls, journal as never, glPosting as never, audit as never);
    const costs = new LogisticsCostService(cls, audit as never, {} as never, expenses, approvals as never);
    service = new WorkOrderCompletionService(cls, audit as never, orders, expenses, approvals as never, costs);
    jest.useFakeTimers({
      now: new Date(2026, 11, 2, 15, 30),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
  });

  afterEach(() => jest.useRealTimers());

  describe('status', () => {
    it.each([
      ['SCHEDULED', {}],
      ['COMPLETED', { cost: '100.00' }],
      ['CANCELLED', { cancel_reason: 'x' }],
      ['COMPLETED', { is_service_record: true, cost: null, title: 'Service record: 10,000 km service' }],
    ])('completes only from IN_PROGRESS (%s %p), writing nothing', async (status, over) => {
      rows.set(schema.logisticsWorkOrder, [order({ status, ...over })]);
      const before = { ...orderNow() };
      await expect(service.complete('wo-3', body(), 't1', user)).rejects.toThrow(
        `Only a work order in progress can be completed; WO-000003 is ${status}.`,
      );
      expect(inserts).toEqual([]);
      expect(updates).toEqual([]);
      expect(orderNow()).toEqual(before);
      expect(truckNow().status).toBe('IN_MAINTENANCE');
    });

    it('locks the truck first, then the work order', async () => {
      await service.complete('wo-3', body({ cost: 0 }), 't1', user);
      expect(locked.slice(0, 2)).toEqual([schema.logisticsVehicle, schema.logisticsWorkOrder]);
    });

    it('a second complete is refused and makes no second voucher', async () => {
      await service.complete('wo-3', body(), 't1', user);
      approvals.submitFarmDocument.mockClear();
      await expect(service.complete('wo-3', body(), 't1', user)).rejects.toThrow('WO-000003 is COMPLETED.');
      expect(vouchers()).toHaveLength(1);
      expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
    });

    it('a complete that lost the race on the claim is refused before the truck or a voucher is touched', async () => {
      affected.set(schema.logisticsWorkOrder, 0);
      await expect(service.complete('wo-3', body(), 't1', user)).rejects.toThrow(/changed since it was opened/);
      expect(updates.filter((u) => u.table === schema.logisticsVehicle)).toEqual([]);
      expect(vouchers()).toEqual([]);
      expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
    });
  });

  describe('completing', () => {
    it('claims the order with a status-guarded update, stamps the end and frees the truck', async () => {
      const done = await service.complete('wo-3', body({ cost: 0, remarks: ' Filters changed ' }), 't1', user);
      const claim = updates.find((u) => u.table === schema.logisticsWorkOrder)!;
      expect(claim.set).toMatchObject({ status: 'COMPLETED', completion_date: '2026-12-02', cost: '0.00', completion_remarks: 'Filters changed' });
      expect(orderNow()).toMatchObject({ status: 'COMPLETED', completed_at: '2026-12-02 15:30:00', updated_by: 'u-1' });
      expect(truckNow().status).toBe('AVAILABLE');
      expect(done).toMatchObject({ work_order_id: 'wo-3', status: 'COMPLETED', vehicle_no: 'VER-T02', vouchers: [] });
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'STATUS_CHANGE', entityName: 'logistics_work_order', entityId: 'wo-3',
        newValues: expect.objectContaining({ status: 'COMPLETED', vehicle_status: 'AVAILABLE' }),
      }));
    });

    it('cost 0 completes with no voucher and needs no accounts, home farm or currency', async () => {
      rows.set(schema.logisticsSetting, []);
      rows.set(schema.companyMaster, []);
      rows.set(schema.logisticsVehicle, [truck({ home_farm_id: null })]);
      await service.complete('wo-3', body({ cost: '0' }), 't1', user);
      expect(orderNow()).toMatchObject({ status: 'COMPLETED', cost: '0.00' });
      expect(vouchers()).toEqual([]);
      expect(approvals.submitFarmDocument).not.toHaveBeenCalled();
      expect(truckNow().status).toBe('AVAILABLE');
    });

    it("with no reading, keeps the truck's odometer on the work order and leaves the truck's alone", async () => {
      await service.complete('wo-3', body({ cost: 0 }), 't1', user);
      expect(orderNow().odometer_km).toBe('52000.0');
      expect(truckNow().odometer_km).toBe('52000.0');
    });

    it("a given reading replaces the truck's odometer, even when lower, and is stored on the work order", async () => {
      await service.complete('wo-3', body({ cost: 0, odometer_km: 51000 }), 't1', user);
      expect(orderNow().odometer_km).toBe('51000.0');
      expect(truckNow()).toMatchObject({ odometer_km: '51000.0', status: 'AVAILABLE' });
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'UPDATE', entityName: 'logistics_vehicle', entityId: 'v-1',
        oldValues: { odometer_km: '52000.0' }, newValues: expect.objectContaining({ odometer_km: '51000.0' }),
      }));
    });

    it('with no reading and a truck with no odometer, the work order has none either', async () => {
      rows.set(schema.logisticsVehicle, [truck({ odometer_km: null })]);
      await service.complete('wo-3', body({ cost: 0, odometer_km: '' }), 't1', user);
      expect(orderNow().odometer_km).toBeNull();
    });
  });

  describe('the voucher', () => {
    it('420.00 raises one SUBMITTED voucher on the home farm, linked to the work order, and one Finance request', async () => {
      const done = await service.complete('wo-3', body({ remarks: 'Brake pads and filters' }), 't1', user);

      expect(vouchers()).toHaveLength(1);
      expect(vouchers()[0].values).toMatchObject({
        doc_type: 'EXPENSE', status: 'SUBMITTED', location_id: 'farm-1', work_order_id: 'wo-3', trip_id: null, amount: '-420.0000',
        expense_gl_account_id: 'gl-maint', payment_gl_account_id: 'gl-pay', journal_id: null, document_no: 'EXP000001',
        description: 'Work order WO-000003 maintenance cost', posting_date: '2026-12-02', company_id: company,
      });
      expect(approvals.submitFarmDocument).toHaveBeenCalledTimes(1);
      const [doc, tenant, who] = approvals.submitFarmDocument.mock.calls[0];
      expect(doc).toEqual({
        documentType: 'LOGISTICS_VOUCHER', documentId: vouchers()[0].values.expense_id, documentNo: 'EXP000001', companyId: company,
        location_label: 'Porta', title: 'Work order WO-000003 maintenance cost, Porta: USD 420.00',
        justification: 'Brake pads and filters', costImpact: '420.00',
      });
      expect([tenant, who]).toEqual(['t1', user]);
      expect(orderNow()).toMatchObject({ status: 'COMPLETED', cost: '420.00' });
      expect(truckNow().status).toBe('AVAILABLE');
      expect(done.vouchers).toEqual([{
        expense_id: vouchers()[0].values.expense_id, document_no: 'EXP000001', farm_name: 'Porta', amount: '420.00', status: 'SUBMITTED',
        waiting_for: null, journal_no: null, rejection_reason: null, remarks: null,
      }]);
    });

    it('shows the vouchers on the work-order list and detail too', async () => {
      rows.get(schema.logisticsWorkOrder)!.push(order({ work_order_id: 'wo-4', work_order_no: 'WO-000004', status: 'SCHEDULED' }));
      await service.complete('wo-3', body(), 't1', user);
      const list = await orders.findAll({}, 't1');
      expect(list.data.find((o) => o.work_order_id === 'wo-3')!.vouchers).toEqual([expect.objectContaining({ document_no: 'EXP000001', amount: '420.00' })]);
      expect(list.data.find((o) => o.work_order_id === 'wo-4')!.vouchers).toEqual([]);
      expect((await orders.findOne('wo-3', 't1')).vouchers).toHaveLength(1);
    });

    it.each([
      ['no home farm', () => rows.set(schema.logisticsVehicle, [truck({ home_farm_id: null })]), 'VER-T02 has no home farm to charge the maintenance cost to; set its home farm first.'],
      ['no maintenance expense account', () => rows.set(schema.logisticsSetting, [setting({ maintenance_expense_account_id: null })]), /maintenance expense account and the paid-from account/],
      ['no paid-from account', () => rows.set(schema.logisticsSetting, [setting({ paid_from_account_id: null })]), /maintenance expense account and the paid-from account/],
      ['no Logistics Settings', () => rows.set(schema.logisticsSetting, []), /maintenance expense account and the paid-from account/],
      ['no base currency', () => rows.set(schema.currencyMaster, []), "Set the company's base currency before completing a work order with a cost."],
      ['no company row', () => rows.set(schema.companyMaster, []), /base currency/],
    ])('with a cost, refused with %s: nothing written, still IN_PROGRESS, truck still in maintenance', async (_name, arrange, message) => {
      arrange();
      await expect(service.complete('wo-3', body(), 't1', user)).rejects.toThrow(message as any);
      nothingWritten();
    });
  });

  describe('input', () => {
    it.each([
      [{ cost: undefined }, 'Cost must be a number, zero or more, with at most two decimal places.'],
      [{ cost: -1 }, /Cost must be/],
      [{ cost: '1.005' }, /Cost must be/],
      [{ cost: 'abc' }, /Cost must be/],
      [{ completion_date: undefined }, 'Completion date must be a date (YYYY-MM-DD).'],
      [{ completion_date: '2026-02-30' }, /Completion date/],
      [{ odometer_km: -5 }, 'Odometer must be a number of km, zero or more.'],
      [{ odometer_km: 'x' }, /Odometer/],
      [{ remarks: 'x'.repeat(501) }, 'Remarks must be 500 characters or fewer.'],
    ])('refuses %p, writing nothing', async (over, message) => {
      await expect(service.complete('wo-3', body(over), 't1', user)).rejects.toThrow(message as any);
      await expect(service.complete('wo-3', body(over), 't1', user)).rejects.toThrow(BadRequestException);
      nothingWritten();
    });

    it('refuses a completion date after today (server local date), writing nothing', async () => {
      await expect(service.complete('wo-3', body({ completion_date: '2026-12-03' }), 't1', user))
        .rejects.toThrow('The completion cannot be dated in the future.');
      await expect(service.complete('wo-3', body({ completion_date: '2026-12-03' }), 't1', user)).rejects.toThrow(BadRequestException);
      nothingWritten();
    });

    it('takes today, and a date before the work started', async () => {
      await service.complete('wo-3', body({ completion_date: '2026-11-20', cost: '0' }), 't1', user);
      expect(orderNow()).toMatchObject({ status: 'COMPLETED', completion_date: '2026-11-20' });
    });
  });
});
