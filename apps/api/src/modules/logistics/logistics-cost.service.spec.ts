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
          for (const r of rows.get(table) ?? []) if (p.includes(r.cost_id)) Object.assign(r, set);
          return [{ affectedRows: 1 }];
        }),
      })),
    })),
    delete: jest.fn(),
  };
  const audit = { log: jest.fn().mockResolvedValue({}) };
  const trips = { loadTrip: jest.fn() };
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
    trips.loadTrip.mockResolvedValue(trip(over));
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
    service = new LogisticsCostService(transactionCls(db), audit as never, trips as never);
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
});
