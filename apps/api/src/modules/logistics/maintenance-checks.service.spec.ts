import { NotFoundException } from '@nestjs/common';
import { getTableName } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import * as schema from '../../core/database/schema';
import { transactionCls, useFarmScope } from '../../test-utils/transaction-cls';
import { MaintenanceChecksService, localToday } from './maintenance-checks.service';

/**
 * Logistics Phase 5, Task 3. The db double answers by table and narrows each read by the id, company and status
 * values its where clause carries, as MySQL would. Rows hold decimals as strings, the way mysql2 returns them.
 */
describe('MaintenanceChecksService', () => {
  const rows = new Map<unknown, any[]>();
  const lastWhere = new Map<unknown, { sql: string; params: unknown[] }>();
  const locked: unknown[] = [];
  const NARROW = ['vehicle_id', 'plan_id', 'work_order_id', 'company_id', 'status'];
  const narrow = (table: any, where: { sql: string; params: unknown[] } | undefined, all: any[]) => {
    if (!where) return all;
    const name = getTableName(table);
    const on = (c: string) => where.sql.includes(`\`${name}\`.\`${c}\``);
    return all.filter((r) => NARROW.every((c) => !on(c) || !(c in r) || where.params.includes(r[c])));
  };
  const chain = (table: unknown) => {
    let where: { sql: string; params: unknown[] } | undefined;
    const self: any = {
      from: () => self, innerJoin: () => self, leftJoin: () => self, orderBy: () => self, limit: () => self, offset: () => self,
      where: (cond: any) => {
        if (cond) {
          where = new MySqlDialect().sqlToQuery(cond);
          lastWhere.set(table, where);
        }
        return self;
      },
      for: () => {
        locked.push(table);
        return self;
      },
      then: (ok: any, err: any) => Promise.resolve(narrow(table, where, rows.get(table) ?? [])).then(ok, err),
    };
    return self;
  };
  const db: any = { select: jest.fn(() => ({ from: (t: unknown) => chain(t) })) };

  const company = 'co-1';
  const truck = (over: any = {}) => ({
    vehicle_id: 'v-1', tenant_id: 't1', company_id: company, registration_no: 'ABC 123', vehicle_type: 'BULK_FEED',
    odometer_km: '52950.0', status: 'AVAILABLE', is_active: true, deleted_at: null, ...over,
  });
  const kmPlan = {
    plan_id: 'p-km', tenant_id: 't1', company_id: company, plan_name: '10,000 km service', vehicle_id: null, vehicle_type: 'BULK_FEED',
    interval_km: '10000.0', interval_days: null, grace_km: '500.0', grace_days: null, is_active: true, deleted_at: null,
  };
  const dayPlan = {
    plan_id: 'p-day', tenant_id: 't1', company_id: company, plan_name: 'Annual service', vehicle_id: null, vehicle_type: 'BULK_FEED',
    interval_km: null, interval_days: 90, grace_km: null, grace_days: null, is_active: true, deleted_at: null,
  };
  const order = (over: any = {}) => ({
    work_order_id: 'wo-1', tenant_id: 't1', company_id: company, work_order_no: 'WO-000001', vehicle_id: 'v-1', plan_id: 'p-km',
    status: 'COMPLETED', planned_start: null, planned_end: null, completion_date: '2026-09-01', odometer_km: '42400.0',
    is_active: true, deleted_at: null, ...over,
  });

  let service: MaintenanceChecksService;
  let cls: any;

  beforeEach(() => {
    rows.clear();
    lastWhere.clear();
    locked.length = 0;
    rows.set(schema.logisticsVehicle, [truck()]);
    rows.set(schema.logisticsServicePlan, [kmPlan]);
    rows.set(schema.logisticsWorkOrder, [order()]);
    rows.set(schema.logisticsSetting, [{ tenant_id: 't1', company_id: company, service_grace_days: 7, deleted_at: null }]);
    cls = transactionCls(db);
    service = new MaintenanceChecksService(cls);
  });

  afterEach(() => jest.useRealTimers());

  const fakeNow = (d: Date) =>
    jest.useFakeTimers({
      now: d,
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });

  describe('localToday', () => {
    it("is the server's local date, not the UTC one, at either end of the day", () => {
      fakeNow(new Date(2026, 11, 10, 0, 30));
      expect(localToday()).toBe('2026-12-10');
      fakeNow(new Date(2026, 11, 10, 23, 30));
      expect(localToday()).toBe('2026-12-10');
    });
  });

  describe('reasonsFor', () => {
    const trip = { departureDate: '2026-12-09', returnDate: '2026-12-10' };

    it('reads decimals given as strings as numbers: the km plan excludes, never NaN', async () => {
      fakeNow(new Date(2026, 11, 1, 10));
      const out = await service.reasonsFor([truck()], trip, 't1', company);
      expect(out.get('v-1')).toEqual({ workOrder: [], service: ['10,000 km service overdue by 550 km.'] });
    });

    it('within the grace km the truck is not excluded', async () => {
      fakeNow(new Date(2026, 11, 1, 10));
      const out = await service.reasonsFor([truck({ odometer_km: '52900.0' })], trip, 't1', company);
      expect(out.get('v-1')).toEqual({ workOrder: [], service: [] });
    });

    it("judges each truck on its own work orders only", async () => {
      fakeNow(new Date(2026, 11, 1, 10));
      rows.set(schema.logisticsVehicle, [truck(), truck({ vehicle_id: 'v-2', registration_no: 'XYZ 999', odometer_km: '90000.0' })]);
      rows.set(schema.logisticsWorkOrder, [
        order({ odometer_km: '52000.0' }),
        order({ work_order_id: 'wo-4', work_order_no: 'WO-000004', plan_id: null, status: 'SCHEDULED', planned_start: '2026-12-08', planned_end: '2026-12-09', completion_date: null, odometer_km: null }),
      ]);
      const out = await service.reasonsFor(rows.get(schema.logisticsVehicle)!, trip, 't1', company);
      expect(out.get('v-1')).toEqual({ workOrder: ['Maintenance WO-000004 booked 08/12/26 - 09/12/26.'], service: [] });
      // v-2 has no service recorded: its plan is "Not recorded", not overdue from v-1's last service.
      expect(out.get('v-2')).toEqual({ workOrder: [], service: [] });
    });

    it("takes today as the server's local date for a work order still open after its end", async () => {
      rows.set(schema.logisticsWorkOrder, [
        order({ work_order_no: 'WO-000004', plan_id: null, status: 'SCHEDULED', planned_start: '2026-12-08', planned_end: '2026-12-09', completion_date: null, odometer_km: null }),
      ]);
      const later = { departureDate: '2026-12-20', returnDate: '2026-12-21' };
      fakeNow(new Date(2026, 11, 10, 0, 30));
      expect((await service.reasonsFor([truck({ odometer_km: null })], later, 't1', company)).get('v-1')!.workOrder).toEqual([
        'Maintenance WO-000004 was due to end 09/12/26 and is still open.',
      ]);
      fakeNow(new Date(2026, 11, 9, 23, 30));
      expect((await service.reasonsFor([truck({ odometer_km: null })], later, 't1', company)).get('v-1')!.workOrder).toEqual([]);
    });

    it("uses the company's Service Grace Days for a plan with none", async () => {
      fakeNow(new Date(2026, 11, 1, 10));
      rows.set(schema.logisticsServicePlan, [dayPlan]);
      rows.set(schema.logisticsWorkOrder, [order({ plan_id: 'p-day', odometer_km: null })]);
      const v = truck({ odometer_km: null });
      expect((await service.reasonsFor([v], { departureDate: '2026-12-07', returnDate: '2026-12-08' }, 't1', company)).get('v-1')!.service).toEqual([
        'Annual service overdue by 8 days.',
      ]);
      expect((await service.reasonsFor([v], { departureDate: '2026-12-06', returnDate: '2026-12-07' }, 't1', company)).get('v-1')!.service).toEqual([]);
    });

    it('reads only live plans of the trip company, and no cancelled work order', async () => {
      fakeNow(new Date(2026, 11, 1, 10));
      await service.reasonsFor([truck()], trip, 't1', company);
      const plans = lastWhere.get(schema.logisticsServicePlan)!;
      expect(plans.sql).toContain('`logistics_service_plan`.`deleted_at` is null');
      expect(plans.sql).toContain('`logistics_service_plan`.`is_active` = ?');
      expect(plans.params).toContain(company);
      const orders = lastWhere.get(schema.logisticsWorkOrder)!;
      expect(orders.sql).toContain('`logistics_work_order`.`deleted_at` is null');
      expect(orders.params).not.toContain('CANCELLED');
    });

    it('answers for every truck given, with empty lists when nothing applies', async () => {
      rows.set(schema.logisticsServicePlan, []);
      rows.set(schema.logisticsWorkOrder, []);
      const out = await service.reasonsFor([truck(), truck({ vehicle_id: 'v-2' })], trip, 't1', company);
      expect([...out.keys()]).toEqual(['v-1', 'v-2']);
      expect(out.get('v-2')).toEqual({ workOrder: [], service: [] });
    });

    it('reads plainly by default, and with locking (current) reads when asked, for a transaction whose snapshot is old', async () => {
      fakeNow(new Date(2026, 11, 1, 10));
      await service.reasonsFor([truck()], trip, 't1', company);
      expect(locked).toEqual([]);
      const out = await service.reasonsFor([truck()], trip, 't1', company, { current: true });
      expect(locked).toEqual(expect.arrayContaining([schema.logisticsServicePlan, schema.logisticsWorkOrder, schema.logisticsSetting]));
      expect(out.get('v-1')).toEqual({ workOrder: [], service: ['10,000 km service overdue by 550 km.'] });
    });
  });

  describe('statusOf', () => {
    it("lists every plan that applies to the truck with its state, from string decimals", async () => {
      fakeNow(new Date(2026, 11, 1, 10));
      rows.set(schema.logisticsServicePlan, [
        kmPlan, dayPlan,
        { ...kmPlan, plan_id: 'p-other', plan_name: 'Livestock box', vehicle_type: 'LIVESTOCK' },
      ]);
      const out = await service.statusOf('v-1', 't1');
      expect(out).toEqual([
        { plan_id: 'p-km', plan_name: '10,000 km service', state: 'OVERDUE', dueKm: 52400, dueDate: null, overKm: 550, overDays: null, beyondGrace: true },
        { plan_id: 'p-day', plan_name: 'Annual service', state: 'NOT_RECORDED', dueKm: null, dueDate: null, overKm: null, overDays: null, beyondGrace: false },
      ]);
    });

    it('a truck with no odometer reading shows the km side not recorded, never NaN', async () => {
      fakeNow(new Date(2026, 11, 1, 10));
      const [s] = await service.statusOf('v-1', 't1');
      rows.set(schema.logisticsVehicle, [truck({ odometer_km: null })]);
      const [n] = await service.statusOf('v-1', 't1');
      expect(s.state).toBe('OVERDUE');
      expect(n).toMatchObject({ state: 'NOT_RECORDED', dueKm: 52400, overKm: null, beyondGrace: false });
    });

    it("refuses a truck outside the caller's company", async () => {
      useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-2', lobId: null });
      await expect(service.statusOf('v-1', 't1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('lockVehicle', () => {
    it('reads the truck for update, within the caller company', async () => {
      useFarmScope(cls, { farmId: null, restricted: false, companyId: company, lobId: null });
      const v = await service.lockVehicle('v-1', 't1');
      expect(v.registration_no).toBe('ABC 123');
      expect(locked).toEqual([schema.logisticsVehicle]);
      expect(lastWhere.get(schema.logisticsVehicle)!.sql).toContain('`logistics_vehicle`.`company_id` = ?');
    });

    it('refuses a truck of another company, or none', async () => {
      useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-2', lobId: null });
      await expect(service.lockVehicle('v-1', 't1')).rejects.toThrow('Vehicle is not available in this company.');
      await expect(service.lockVehicle('v-9', 't1')).rejects.toThrow(NotFoundException);
    });
  });
});
