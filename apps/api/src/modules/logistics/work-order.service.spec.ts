import { getTableName } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import * as schema from '../../core/database/schema';
import { transactionCls, useFarmScope } from '../../test-utils/transaction-cls';
import { AuditLogService } from '../system/audit-log/audit-log.service';
import { MaintenanceChecksService } from './maintenance-checks.service';
import { WorkOrderService } from './work-order.service';

/**
 * Logistics Phase 5, Task 3: work orders. The db double answers by table and narrows each read by the id, company and
 * status values its where clause carries, as MySQL would; it records every insert, update and row lock.
 */
describe('WorkOrderService', () => {
  const rows = new Map<unknown, any[]>();
  const inserts: { table: unknown; values: any }[] = [];
  const updates: { table: unknown; set: any; where?: { sql: string; params: unknown[] } }[] = [];
  const lastWhere = new Map<unknown, { sql: string; params: unknown[] }>();
  const locked: unknown[] = [];
  const affected = new Map<unknown, number>();
  const audit = { log: jest.fn().mockResolvedValue({}) };
  const render = (cond: any) => new MySqlDialect().sqlToQuery(cond);

  const NARROW = ['vehicle_id', 'plan_id', 'work_order_id', 'supplier_id', 'route_id', 'company_id', 'status'];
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
          where = render(cond);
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
  const db: any = {
    select: jest.fn(() => ({ from: (t: unknown) => chain(t) })),
    insert: jest.fn((table: unknown) => ({
      values: jest.fn(async (v: any) => {
        inserts.push({ table, values: v });
        rows.get(table)?.push(...(Array.isArray(v) ? v : [v]));
      }),
    })),
    update: jest.fn((table: unknown) => ({
      set: jest.fn((set: any) => {
        const entry: (typeof updates)[number] = { table, set };
        updates.push(entry);
        return {
          where: jest.fn(async (cond: any) => {
            entry.where = render(cond);
            return [{ affectedRows: affected.get(table) ?? 1 }];
          }),
        };
      }),
    })),
  };

  const company = 'co-1';
  const route = {
    route_id: 'rt-1', tenant_id: 't1', company_id: company, distance_km: '100.0', speed_kmh: '50.0', loading_minutes: 60,
    offloading_minutes: 60, break_minutes: 0,
  };
  const truck = (over: any = {}) => ({
    vehicle_id: 'v-1', tenant_id: 't1', company_id: company, registration_no: 'ABC 123', vehicle_type: 'BULK_FEED',
    odometer_km: '52000.0', status: 'AVAILABLE', is_active: true, deleted_at: null, ...over,
  });
  const trip = (over: any = {}) => ({
    trip_id: 'trip-1', tenant_id: 't1', company_id: company, trip_no: 'TRP-000001', status: 'PLANNED', vehicle_id: 'v-1',
    route_id: 'rt-1', planned_departure: '2026-11-20 06:00:00', estimated_arrival: '2026-11-20 10:00:00', deleted_at: null, ...over,
  });
  const order = (over: any = {}) => ({
    work_order_id: 'wo-1', tenant_id: 't1', company_id: company, work_order_no: 'WO-000001', vehicle_id: 'v-1', plan_id: null,
    title: 'Brake repair', workshop_supplier_id: null, planned_start: '2026-11-25', planned_end: '2026-11-26', status: 'SCHEDULED',
    started_at: null, completed_at: null, completion_date: null, odometer_km: null, cost: null, remarks: null, cancel_reason: null,
    is_service_record: false, is_active: true, deleted_at: null, ...over,
  });
  const body = (over: any = {}) => ({ vehicle_id: 'v-1', title: 'Brake repair', planned_start: '2026-11-20', planned_end: '2026-11-21', ...over });

  let service: WorkOrderService;
  let checks: MaintenanceChecksService;
  let cls: any;

  beforeEach(() => {
    rows.clear();
    lastWhere.clear();
    affected.clear();
    locked.length = 0;
    inserts.length = 0;
    updates.length = 0;
    audit.log.mockClear();
    db.select.mockClear();
    rows.set(schema.logisticsVehicle, [truck()]);
    rows.set(schema.logisticsWorkOrder, []);
    rows.set(schema.logisticsTrip, []);
    rows.set(schema.logisticsRoute, [route]);
    rows.set(schema.logisticsServicePlan, [
      { plan_id: 'p-1', tenant_id: 't1', company_id: company, plan_name: '10,000 km service', vehicle_type: 'BULK_FEED', is_active: true, deleted_at: null },
      { plan_id: 'p-2', tenant_id: 't1', company_id: 'co-2', plan_name: 'Other company plan', vehicle_type: 'BULK_FEED', is_active: true, deleted_at: null },
    ]);
    rows.set(schema.supplierMaster, [
      { supplier_id: 's-1', tenant_id: 't1', company_id: company, supplier_name: 'Workshop One', deleted_at: null },
      { supplier_id: 's-2', tenant_id: 't1', company_id: 'co-2', supplier_name: 'Other Workshop', deleted_at: null },
    ]);
    rows.set(schema.logisticsSetting, []);
    cls = transactionCls(db);
    checks = new MaintenanceChecksService(cls);
    service = new WorkOrderService(cls, audit as unknown as AuditLogService, checks);
    jest.useFakeTimers({
      now: new Date(2026, 10, 15, 10, 0),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
  });

  afterEach(() => jest.useRealTimers());

  const woInserts = () => inserts.filter((i) => i.table === schema.logisticsWorkOrder);
  const vehicleUpdates = () => updates.filter((u) => u.table === schema.logisticsVehicle);

  describe('create', () => {
    it('books a SCHEDULED work order numbered WO-000001, and leaves the truck status alone', async () => {
      const created = await service.create(body({ plan_id: 'p-1', workshop_supplier_id: 's-1', remarks: 'Squeal' }), 't1', { userId: 'u1' });
      expect(woInserts()).toHaveLength(1);
      expect(woInserts()[0].values).toMatchObject({
        company_id: company, vehicle_id: 'v-1', work_order_no: 'WO-000001', status: 'SCHEDULED', title: 'Brake repair',
        plan_id: 'p-1', workshop_supplier_id: 's-1', planned_start: '2026-11-20', planned_end: '2026-11-21', remarks: 'Squeal',
        is_service_record: false, created_by: 'u1',
      });
      expect(created.work_order_no).toBe('WO-000001');
      expect(vehicleUpdates()).toHaveLength(0);
      // The number is taken under a lock, as trip numbers are.
      expect(locked).toContain(schema.logisticsWorkOrder);
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CREATE', entityName: 'logistics_work_order' }));
    });

    it('refuses an end before the start, a missing title and missing dates', async () => {
      await expect(service.create(body({ planned_end: '2026-11-19' }), 't1')).rejects.toThrow('Planned end cannot be before planned start.');
      await expect(service.create(body({ title: '  ' }), 't1')).rejects.toThrow('Title is required.');
      await expect(service.create(body({ planned_start: '' }), 't1')).rejects.toThrow('Planned start must be a date (YYYY-MM-DD).');
      await expect(service.create(body({ planned_end: undefined }), 't1')).rejects.toThrow('Planned end must be a date (YYYY-MM-DD).');
      await expect(service.create(body({ planned_start: '2026-02-30' }), 't1')).rejects.toThrow('Planned start must be a date (YYYY-MM-DD).');
      expect(inserts).toHaveLength(0);
    });

    it('refuses a plan or a workshop of another company', async () => {
      await expect(service.create(body({ plan_id: 'p-2' }), 't1')).rejects.toThrow('Service plan is not available in this company.');
      await expect(service.create(body({ workshop_supplier_id: 's-2' }), 't1')).rejects.toThrow('Workshop is not available in this company.');
      expect(inserts).toHaveLength(0);
    });

    it("refuses a truck outside the caller's company", async () => {
      useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-2', lobId: null });
      await expect(service.create(body(), 't1')).rejects.toThrow('Vehicle is not available in this company.');
      expect(inserts).toHaveLength(0);
    });

    it.each(['PLANNED', 'CONFIRMED', 'IN_TRANSIT', 'ARRIVED', 'POD_RECEIVED'])('refuses booking over a %s trip on that truck, naming it', async (status) => {
      rows.set(schema.logisticsTrip, [trip({ status })]);
      await expect(service.create(body(), 't1')).rejects.toThrow('ABC 123 is on trip TRP-000001 from 20/11/26 to 20/11/26.');
      expect(inserts).toHaveLength(0);
    });

    it('counts the drive back: a trip leaving the evening before and returning after midnight clashes', async () => {
      rows.set(schema.logisticsTrip, [trip({ planned_departure: '2026-11-19 20:00:00', estimated_arrival: '2026-11-20 00:00:00' })]);
      await expect(service.create(body({ planned_end: '2026-11-20' }), 't1')).rejects.toThrow('TRP-000001 from 19/11/26 to 20/11/26');
    });

    it.each(['RETURNED', 'CLOSED', 'CANCELLED'])('allows booking over a %s trip', async (status) => {
      rows.set(schema.logisticsTrip, [trip({ status })]);
      await service.create(body(), 't1');
      expect(woInserts()).toHaveLength(1);
    });

    it("allows a trip on other dates, and another truck's trip on the same dates", async () => {
      rows.set(schema.logisticsTrip, [
        trip({ planned_departure: '2026-11-25 06:00:00', estimated_arrival: '2026-11-25 10:00:00' }),
        trip({ trip_id: 'trip-2', trip_no: 'TRP-000002', vehicle_id: 'v-2' }),
      ]);
      await service.create(body(), 't1');
      expect(woInserts()).toHaveLength(1);
    });

    it('locks the truck before anything else is read (two bookings at once: one waits)', async () => {
      const lock = jest.spyOn(checks, 'lockVehicle');
      rows.set(schema.logisticsTrip, [trip({ status: 'PLANNED' })]);
      await expect(service.create(body(), 't1')).rejects.toThrow('TRP-000001');
      expect(lock).toHaveBeenCalledWith('v-1', 't1');
      const lockedAt = lock.mock.invocationCallOrder[0];
      expect(db.select.mock.invocationCallOrder.every((o: number) => o > lockedAt)).toBe(true);
      expect(locked[0]).toBe(schema.logisticsVehicle);
    });
  });

  // Final review (1 Dec): a plan of another truck would be completed and change nothing for this one.
  describe('a work order takes only a service plan of its truck', () => {
    const plans = () => [
      { plan_id: 'p-1', tenant_id: 't1', company_id: company, plan_name: 'Feed truck service', vehicle_id: null, vehicle_type: 'BULK_FEED', is_active: true, deleted_at: null },
      { plan_id: 'p-live', tenant_id: 't1', company_id: company, plan_name: 'Livestock service', vehicle_id: null, vehicle_type: 'LIVESTOCK', is_active: true, deleted_at: null },
      { plan_id: 'p-other', tenant_id: 't1', company_id: company, plan_name: 'Other truck service', vehicle_id: 'v-9', vehicle_type: 'BULK_FEED', is_active: true, deleted_at: null },
    ];
    beforeEach(() => rows.set(schema.logisticsServicePlan, plans()));

    it.each([
      ['p-live', 'Livestock service is not a service plan of ABC 123.'],
      ['p-other', 'Other truck service is not a service plan of ABC 123.'],
    ])('create refuses %s', async (planId, message) => {
      await expect(service.create(body({ plan_id: planId }), 't1')).rejects.toThrow(message);
      expect(woInserts()).toHaveLength(0);
    });

    it('update refuses changing to one, and does not re-judge the stored plan on a title edit', async () => {
      rows.set(schema.logisticsWorkOrder, [order({ plan_id: 'p-1' })]);
      await expect(service.update('wo-1', { plan_id: 'p-live' }, 't1')).rejects.toThrow('Livestock service is not a service plan of ABC 123.');
      expect(updates).toHaveLength(0);
      rows.set(schema.logisticsWorkOrder, [order({ plan_id: 'p-live' })]);
      await service.update('wo-1', { title: 'New title' }, 't1');
      expect(updates.filter((u) => u.table === schema.logisticsWorkOrder)).toHaveLength(1);
    });
  });

  describe('update', () => {
    it('reschedules a SCHEDULED work order', async () => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      await service.update('wo-1', { planned_start: '2026-11-27', planned_end: '2026-11-28', title: 'Brakes and pads' }, 't1');
      const u = updates.find((x) => x.table === schema.logisticsWorkOrder)!;
      expect(u.set).toMatchObject({ planned_start: '2026-11-27', planned_end: '2026-11-28', title: 'Brakes and pads' });
      expect(u.where!.params).toContain('SCHEDULED');
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'UPDATE', entityName: 'logistics_work_order' }));
    });

    it('refuses rescheduling over a live trip on that truck, naming it', async () => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      rows.set(schema.logisticsTrip, [trip({ status: 'CONFIRMED' })]);
      await expect(service.update('wo-1', { planned_start: '2026-11-20', planned_end: '2026-11-20' }, 't1')).rejects.toThrow('ABC 123 is on trip TRP-000001');
      expect(updates).toHaveLength(0);
    });

    it('refuses an end before the start once merged with what is stored', async () => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      await expect(service.update('wo-1', { planned_end: '2026-11-24' }, 't1')).rejects.toThrow('Planned end cannot be before planned start.');
    });

    it.each(['IN_PROGRESS', 'COMPLETED', 'CANCELLED'])('refuses to edit a %s work order', async (status) => {
      rows.set(schema.logisticsWorkOrder, [order({ status })]);
      await expect(service.update('wo-1', { title: 'x' }, 't1')).rejects.toThrow(`Only a scheduled work order can be edited; WO-000001 is ${status}.`);
      expect(updates).toHaveLength(0);
    });

    it('refuses an order that moved on between read and write', async () => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      affected.set(schema.logisticsWorkOrder, 0);
      await expect(service.update('wo-1', { title: 'x' }, 't1')).rejects.toThrow('This work order has changed since it was opened');
    });
  });

  describe('start', () => {
    it('moves the order IN_PROGRESS with its start time and puts the truck IN_MAINTENANCE', async () => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      await service.start('wo-1', 't1', { userId: 'u1' });
      const u = updates.find((x) => x.table === schema.logisticsWorkOrder)!;
      expect(u.set).toMatchObject({ status: 'IN_PROGRESS', started_at: '2026-11-15 10:00:00', updated_by: 'u1' });
      expect(u.where!.params).toContain('SCHEDULED');
      expect(vehicleUpdates()).toHaveLength(1);
      expect(vehicleUpdates()[0].set).toMatchObject({ status: 'IN_MAINTENANCE' });
      expect(vehicleUpdates()[0].where!.params).toContain('v-1');
    });

    it.each(['IN_TRANSIT', 'ARRIVED', 'POD_RECEIVED'])('is refused while the truck has a %s trip, whatever its dates', async (status) => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      rows.set(schema.logisticsTrip, [trip({ status, planned_departure: '2026-10-01 06:00:00', estimated_arrival: '2026-10-01 10:00:00' })]);
      await expect(service.start('wo-1', 't1')).rejects.toThrow(`ABC 123 is on trip TRP-000001 (${status});`);
      expect(updates).toHaveLength(0);
    });

    it('is refused while another work order on the truck is in progress', async () => {
      rows.set(schema.logisticsWorkOrder, [order(), order({ work_order_id: 'wo-2', work_order_no: 'WO-000002', status: 'IN_PROGRESS' })]);
      await expect(service.start('wo-1', 't1')).rejects.toThrow('ABC 123 is already in maintenance on WO-000002.');
      expect(updates).toHaveLength(0);
    });

    it.each(['IN_PROGRESS', 'COMPLETED', 'CANCELLED'])('refuses to start a %s work order', async (status) => {
      rows.set(schema.logisticsWorkOrder, [order({ status })]);
      await expect(service.start('wo-1', 't1')).rejects.toThrow(`Only a scheduled work order can be started; WO-000001 is ${status}.`);
    });

    it('refuses when a second start won meanwhile, and leaves the truck alone', async () => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      affected.set(schema.logisticsWorkOrder, 0);
      await expect(service.start('wo-1', 't1')).rejects.toThrow('This work order has changed since it was opened');
      expect(vehicleUpdates()).toHaveLength(0);
    });

  });

  /**
   * Review Focus 1. Under REPEATABLE READ the first plain read inside a transaction fixes its snapshot; a check read
   * on that snapshot after waiting for the truck misses what the other transaction committed. So inside the
   * transaction the truck is locked first, the order second (a locked, current read), and the checks read current rows.
   */
  describe('lock order', () => {
    const traced = async (run: () => Promise<unknown>) => {
      const reads: string[] = [];
      const name = (t: unknown) => getTableName(t as never);
      db.select.mockImplementation(() => ({
        from: (t: unknown) => {
          const c = chain(t);
          const plainThen = c.then;
          let mode = 'plain';
          const lockingFor = c.for;
          c.for = (m: string) => ((mode = m), lockingFor(m));
          c.then = (ok: any, err: any) => (reads.push(`${name(t)}:${mode}`), plainThen(ok, err));
          return c;
        },
      }));
      const transaction = db.transaction;
      db.transaction = async (work: (tx: object) => Promise<unknown>) => (reads.push('BEGIN'), work(db));
      try {
        await run().catch(() => undefined);
      } finally {
        db.select.mockImplementation(() => ({ from: (t: unknown) => chain(t) }));
        db.transaction = transaction;
      }
      return reads.slice(reads.indexOf('BEGIN') + 1);
    };

    it('start: truck first, then the order, and every check is a current read', async () => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      const inTx = await traced(() => service.start('wo-1', 't1'));
      expect(inTx.slice(0, 4)).toEqual([
        'logistics_vehicle:update', 'logistics_work_order:update', 'logistics_trip:share', 'logistics_work_order:share',
      ]);
      expect(updates.find((u) => u.table === schema.logisticsWorkOrder)!.set.status).toBe('IN_PROGRESS');
    });

    it('update: truck first, then the order, and the trip clash is a current read', async () => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      const inTx = await traced(() => service.update('wo-1', { planned_start: '2026-11-27', planned_end: '2026-11-28' }, 't1'));
      expect(inTx.slice(0, 3)).toEqual(['logistics_vehicle:update', 'logistics_work_order:update', 'logistics_trip:share']);
    });

    it('cancel: truck first, then the order', async () => {
      rows.set(schema.logisticsWorkOrder, [order({ status: 'IN_PROGRESS' })]);
      const inTx = await traced(() => service.cancel('wo-1', { reason: 'x' }, 't1'));
      expect(inTx.slice(0, 2)).toEqual(['logistics_vehicle:update', 'logistics_work_order:update']);
    });

    it('create: the truck is the first read, and the trip clash is a current read', async () => {
      const inTx = await traced(() => service.create(body(), 't1'));
      expect(inTx[0]).toBe('logistics_vehicle:update');
      expect(inTx).toContain('logistics_trip:share');
    });
  });

  describe('cancel', () => {
    it('needs a reason', async () => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      await expect(service.cancel('wo-1', { reason: ' ' }, 't1')).rejects.toThrow('A reason is required to cancel a work order.');
      expect(updates).toHaveLength(0);
    });

    it('cancels a scheduled order and leaves the truck alone', async () => {
      rows.set(schema.logisticsWorkOrder, [order()]);
      await service.cancel('wo-1', { reason: 'Parts late' }, 't1');
      const u = updates.find((x) => x.table === schema.logisticsWorkOrder)!;
      expect(u.set).toMatchObject({ status: 'CANCELLED', cancel_reason: 'Parts late' });
      expect(vehicleUpdates()).toHaveLength(0);
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CANCEL', entityName: 'logistics_work_order' }));
    });

    it('frees an in-progress truck to AVAILABLE', async () => {
      rows.set(schema.logisticsWorkOrder, [order({ status: 'IN_PROGRESS' })]);
      rows.set(schema.logisticsVehicle, [truck({ status: 'IN_MAINTENANCE' })]);
      await service.cancel('wo-1', { reason: 'Not needed' }, 't1');
      expect(updates.find((x) => x.table === schema.logisticsWorkOrder)!.where!.params).toContain('IN_PROGRESS');
      expect(vehicleUpdates()).toHaveLength(1);
      expect(vehicleUpdates()[0].set).toMatchObject({ status: 'AVAILABLE' });
    });

    it('refuses a completed or already cancelled order', async () => {
      rows.set(schema.logisticsWorkOrder, [order({ status: 'COMPLETED' })]);
      await expect(service.cancel('wo-1', { reason: 'x' }, 't1')).rejects.toThrow('A completed work order cannot be cancelled.');
      rows.set(schema.logisticsWorkOrder, [order({ status: 'CANCELLED' })]);
      await expect(service.cancel('wo-1', { reason: 'x' }, 't1')).rejects.toThrow('This work order is already cancelled.');
      expect(updates).toHaveLength(0);
    });
  });

  describe('recordService', () => {
    it('saves a COMPLETED service record with the date and km, and no cost', async () => {
      await service.recordService({ vehicle_id: 'v-1', plan_id: 'p-1', completion_date: '2026-09-01', odometer_km: 42400 }, 't1', { userId: 'u1' });
      expect(woInserts()).toHaveLength(1);
      expect(woInserts()[0].values).toMatchObject({
        vehicle_id: 'v-1', plan_id: 'p-1', company_id: company, status: 'COMPLETED', is_service_record: true, completion_date: '2026-09-01',
        odometer_km: '42400.0', cost: null, work_order_no: 'WO-000001', title: 'Service record: 10,000 km service', planned_start: null, planned_end: null,
      });
      expect(vehicleUpdates()).toHaveLength(0);
    });

    it('refuses a plan the truck is not tracked on, by type or by vehicle', async () => {
      rows.get(schema.logisticsServicePlan)!.push(
        { plan_id: 'p-3', tenant_id: 't1', company_id: company, plan_name: 'Livestock box', vehicle_id: null, vehicle_type: 'LIVESTOCK', is_active: true, deleted_at: null },
        { plan_id: 'p-4', tenant_id: 't1', company_id: company, plan_name: 'XYZ gearbox', vehicle_id: 'v-9', vehicle_type: 'BULK_FEED', is_active: true, deleted_at: null },
        { plan_id: 'p-5', tenant_id: 't1', company_id: company, plan_name: 'ABC tail lift', vehicle_id: 'v-1', vehicle_type: 'LIVESTOCK', is_active: true, deleted_at: null },
      );
      await expect(service.recordService({ vehicle_id: 'v-1', plan_id: 'p-3', completion_date: '2026-09-01' }, 't1')).rejects.toThrow(
        'Livestock box is not a service plan of ABC 123.',
      );
      await expect(service.recordService({ vehicle_id: 'v-1', plan_id: 'p-4', completion_date: '2026-09-01' }, 't1')).rejects.toThrow(
        'XYZ gearbox is not a service plan of ABC 123.',
      );
      expect(inserts).toHaveLength(0);
      // A plan naming the truck applies whatever type it carries.
      await service.recordService({ vehicle_id: 'v-1', plan_id: 'p-5', completion_date: '2026-09-01' }, 't1');
      expect(woInserts()).toHaveLength(1);
    });

    it('keeps the reading optional', async () => {
      await service.recordService({ vehicle_id: 'v-1', plan_id: 'p-1', completion_date: '2026-11-15' }, 't1');
      expect(woInserts()[0].values).toMatchObject({ odometer_km: null, completion_date: '2026-11-15' });
    });

    it('refuses a future date, a missing plan, a plan of another company and a bad reading', async () => {
      await expect(service.recordService({ vehicle_id: 'v-1', plan_id: 'p-1', completion_date: '2026-11-16' }, 't1')).rejects.toThrow(
        'The last service cannot be dated in the future.',
      );
      await expect(service.recordService({ vehicle_id: 'v-1', completion_date: '2026-09-01' }, 't1')).rejects.toThrow('Service plan is required.');
      await expect(service.recordService({ vehicle_id: 'v-1', plan_id: 'p-2', completion_date: '2026-09-01' }, 't1')).rejects.toThrow(
        'Service plan is not available in this company.',
      );
      await expect(service.recordService({ vehicle_id: 'v-1', plan_id: 'p-1', completion_date: '2026-09-01', odometer_km: -5 }, 't1')).rejects.toThrow(
        'Odometer must be a number of km, zero or more.',
      );
      expect(inserts).toHaveLength(0);
    });
  });

  // Final review (1 Dec): a user with only the Maintenance grant must still be able to fill the pickers.
  describe('form options', () => {
    it("lists the caller's company's active trucks, plans and service workshops, with the picker fields only", async () => {
      useFarmScope(cls, { companyId: company, farmId: null, lobId: null, restricted: false });
      const options = await service.formOptions('t1');
      expect(options.vehicles).toEqual([{ vehicle_id: 'v-1', registration_no: 'ABC 123', vehicle_type: 'BULK_FEED' }]);
      expect(options.plans).toEqual([
        { plan_id: 'p-1', plan_name: '10,000 km service', vehicle_id: null, vehicle_type: 'BULK_FEED', interval_km: null, interval_days: null },
      ]);
      expect(options.workshops).toEqual([{ supplier_id: 's-1', supplier_name: 'Workshop One' }]);
      expect(lastWhere.get(schema.logisticsVehicle)!.sql).toContain('`logistics_vehicle`.`is_active`');
      expect(lastWhere.get(schema.logisticsServicePlan)!.sql).toContain('`logistics_service_plan`.`is_active`');
      expect(lastWhere.get(schema.supplierMaster)!.sql).toContain('`supplier_master`.`is_active`');
      expect(lastWhere.get(schema.supplierMaster)!.params).toContain('SERVICES');
    });
  });

  describe('reads', () => {
    it("lists work orders within the caller's company only", async () => {
      useFarmScope(cls, { farmId: null, restricted: false, companyId: company, lobId: null });
      rows.set(schema.logisticsWorkOrder, [order()]);
      const page = await service.findAll({}, 't1');
      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toMatchObject({ work_order_no: 'WO-000001', vehicle_no: 'ABC 123' });
      expect(lastWhere.get(schema.logisticsWorkOrder)!.sql).toContain('`logistics_work_order`.`company_id` = ?');
    });

    it("does not find another company's work order", async () => {
      useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-2', lobId: null });
      rows.set(schema.logisticsWorkOrder, [order()]);
      await expect(service.findOne('wo-1', 't1')).rejects.toThrow('Work order not found.');
    });

    it('service status: one truck, or every active truck in scope', async () => {
      rows.set(schema.logisticsVehicle, [truck(), truck({ vehicle_id: 'v-2', registration_no: 'XYZ 999' })]);
      const one = await service.serviceStatus({ vehicle_id: 'v-2' }, 't1');
      expect(one.map((v: any) => v.vehicle_id)).toEqual(['v-2']);
      expect(one[0]).toMatchObject({ registration_no: 'XYZ 999', plans: [expect.objectContaining({ plan_id: 'p-1', state: 'NOT_RECORDED' })] });
      const all = await service.serviceStatus({}, 't1');
      expect(all.map((v: any) => v.vehicle_id)).toEqual(['v-1', 'v-2']);
      expect(lastWhere.get(schema.logisticsVehicle)!.sql).toContain('`logistics_vehicle`.`is_active` = ?');
    });
  });
});
