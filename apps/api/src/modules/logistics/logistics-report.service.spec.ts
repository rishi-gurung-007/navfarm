import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import * as schema from '../../core/database/schema';
import { FARM_SCOPE_KEY } from '../../common/farm-scope';
import { LogisticsReportService } from './logistics-report.service';

/** Logistics Phase 7: the Document Expiry read. The db double records each select's table and rendered where clause. */
describe('LogisticsReportService.documentExpiry', () => {
  const TENANT = 'tenant-1';
  const CO = 'co-1';
  const TODAY = '2026-12-02';
  let trucks: any[];
  let docs: any[];
  let statuses: Map<string, any[]>;
  let reads: { table: unknown; sql: string; params: unknown[] }[];

  const makeService = (scope: { companyId: string | null } | null) => {
    const db: any = {
      select: jest.fn(() => ({
        from: (table: unknown) => ({
          where: (cond: any) => {
            const q = new MySqlDialect().sqlToQuery(cond);
            reads.push({ table, sql: q.sql, params: q.params });
            return Promise.resolve((table === schema.logisticsVehicle ? trucks : docs).map((r) => ({ ...r })));
          },
        }),
      })),
    };
    const cls: any = {
      get: (key: string) => (key === 'tenantDb' ? db : key === FARM_SCOPE_KEY ? scope : undefined),
    };
    const checks: any = { statusOfVehicles: jest.fn(async () => statuses) };
    return { service: new LogisticsReportService(cls, checks), db, checks };
  };
  const truck = (id: string, over: Record<string, unknown> = {}) => ({ vehicle_id: id, registration_no: `REG-${id}`, ownership: 'OWN', ...over });
  const doc = (id: string, expiry: unknown, over: Record<string, unknown> = {}) => ({
    document_id: id, vehicle_id: 'v1', document_type: 'INSURANCE', expiry_date: expiry, ...over,
  });

  beforeEach(() => {
    trucks = [truck('v1')];
    docs = [];
    statuses = new Map();
    reads = [];
  });

  it('refuses a company other than the workspace company', async () => {
    const { service, db } = makeService({ companyId: CO });
    await expect(service.documentExpiry({ companyId: 'other' }, TENANT, TODAY)).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('returns an empty report without reading when no company is in scope or requested', async () => {
    const { service, db } = makeService({ companyId: null });
    const out = await service.documentExpiry({}, TENANT, TODAY);
    expect(out).toMatchObject({ rows: [], left_out: 0, totals: { expired: 0, within_7: 0, within_30: 0 }, currency: null });
    expect(db.select).not.toHaveBeenCalled();
  });

  it('drops a paper with a malformed expiry and counts it as left out', async () => {
    docs = [doc('ok', '2026-12-10'), doc('bad', 'garbage'), doc('none', null)];
    const out = await makeService({ companyId: CO }).service.documentExpiry({}, TENANT, TODAY);
    expect(out.rows.map((r) => r.document_id)).toEqual(['ok']);
    expect(out.left_out).toBe(2);
  });

  it('turns a Date expiry from the driver into its calendar day', async () => {
    docs = [doc('d', new Date(2026, 11, 20))]; // server-local 20 Dec 2026
    const out = await makeService({ companyId: CO }).service.documentExpiry({}, TENANT, TODAY);
    expect(out.rows[0]).toMatchObject({ document_id: 'd', expiry_date: '2026-12-20', days_left: 18, band: 'D8_30' });
    expect(out.left_out).toBe(0);
  });

  it('totals expired, within 7 and within 30', async () => {
    docs = [doc('a', '2026-11-30'), doc('b', '2026-12-05'), doc('c', '2026-12-25'), doc('d', '2027-03-01')];
    const out = await makeService({ companyId: CO }).service.documentExpiry({}, TENANT, TODAY);
    expect(out.totals).toEqual({ expired: 1, within_7: 1, within_30: 2 });
  });

  it('reads only active, non-deleted trucks of the company and active, non-deleted papers', async () => {
    docs = [doc('a', '2026-12-05')];
    await makeService({ companyId: CO }).service.documentExpiry({ companyId: CO }, TENANT, TODAY);
    const truckRead = reads.find((r) => r.table === schema.logisticsVehicle)!;
    const docRead = reads.find((r) => r.table === schema.logisticsVehicleDocument)!;
    for (const r of [truckRead, docRead]) {
      expect(r.sql).toContain('`is_active`');
      expect(r.sql).toContain('`deleted_at` is null');
      expect(r.sql).toContain('`tenant_id`');
      expect(r.params).toContain(TENANT);
    }
    expect(truckRead.sql).toContain('`company_id`');
    expect(truckRead.params).toContain(CO);
    expect(docRead.params).toContain('v1');
  });

  it('applies the ownership filter to the truck read', async () => {
    await makeService({ companyId: CO }).service.documentExpiry({ ownership: 'HIRED' }, TENANT, TODAY);
    const truckRead = reads.find((r) => r.table === schema.logisticsVehicle)!;
    expect(truckRead.sql).toContain('`ownership`');
    expect(truckRead.params).toContain('HIRED');
  });

  it('rejects a withinDays out of range', async () => {
    await expect(makeService({ companyId: CO }).service.documentExpiry({ withinDays: 400 }, TENANT, TODAY)).rejects.toThrow();
  });
});

/** Logistics Phase 7: the Maintenance Due read. State comes from Phase 5's statusOfVehicles, called once. */
describe('LogisticsReportService.maintenanceDue', () => {
  const TENANT = 'tenant-1';
  const CO = 'co-1';
  const TODAY = '2026-12-02';
  let trucks: any[];
  let statuses: Map<string, any[]>;
  let reads: { table: unknown; sql: string; params: unknown[] }[];

  const makeService = (scope: { companyId: string | null } | null) => {
    const db: any = {
      select: jest.fn(() => ({
        from: (table: unknown) => ({
          where: (cond: any) => {
            const q = new MySqlDialect().sqlToQuery(cond);
            reads.push({ table, sql: q.sql, params: q.params });
            return Promise.resolve(trucks.map((r) => ({ ...r })));
          },
        }),
      })),
    };
    const cls: any = { get: (key: string) => (key === 'tenantDb' ? db : key === FARM_SCOPE_KEY ? scope : undefined) };
    const checks: any = { statusOfVehicles: jest.fn(async () => statuses) };
    return { service: new LogisticsReportService(cls, checks), db, checks };
  };
  const truck = (id: string, over: Record<string, unknown> = {}) => ({
    vehicle_id: id, registration_no: `REG-${id}`, ownership: 'OWN', odometer_km: '10000.0', company_id: CO, ...over,
  });
  const plan = (id: string, over: Record<string, unknown> = {}) => ({
    plan_id: id, plan_name: `Plan ${id}`, state: 'OVERDUE', dueKm: 9500, dueDate: '2026-11-20',
    overKm: 500, overDays: 12, beyondGrace: false, ...over,
  });

  beforeEach(() => {
    trucks = [truck('v1'), truck('v2')];
    statuses = new Map();
    reads = [];
  });

  it('refuses a company other than the workspace company', async () => {
    const { service, db } = makeService({ companyId: CO });
    await expect(service.maintenanceDue({ companyId: 'other' }, TENANT, TODAY)).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('returns an empty report without reading when no company is in scope or requested', async () => {
    const { service, db, checks } = makeService({ companyId: null });
    const out = await service.maintenanceDue({}, TENANT, TODAY);
    expect(out).toMatchObject({ rows: [], left_out: 0, currency: null });
    expect(db.select).not.toHaveBeenCalled();
    expect(checks.statusOfVehicles).not.toHaveBeenCalled();
  });

  it('reads only active, non-deleted trucks of the company in this tenant, with the ownership filter', async () => {
    await makeService({ companyId: CO }).service.maintenanceDue({ companyId: CO, ownership: 'HIRED' }, TENANT, TODAY);
    const r = reads.find((x) => x.table === schema.logisticsVehicle)!;
    expect(r.sql).toContain('`is_active`');
    expect(r.sql).toContain('`deleted_at` is null');
    expect(r.sql).toContain('`tenant_id`');
    expect(r.sql).toContain('`company_id`');
    expect(r.sql).toContain('`ownership`');
    expect(r.params).toEqual(expect.arrayContaining([TENANT, CO, 'HIRED']));
  });

  it('asks Phase 5 for the state of every truck once and lists the plans it reports', async () => {
    statuses = new Map([['v1', [plan('a')]], ['v2', [plan('b', { state: 'DUE_SOON', dueKm: 10_400, dueDate: null })]]]);
    const { service, checks } = makeService({ companyId: CO });
    const out = await service.maintenanceDue({}, TENANT, TODAY);
    expect(checks.statusOfVehicles).toHaveBeenCalledTimes(1);
    expect(checks.statusOfVehicles).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ vehicle_id: 'v1' }), expect.objectContaining({ vehicle_id: 'v2' })]), TENANT);
    expect(out.rows.map((r) => [r.plan_id, r.state, r.km_left])).toEqual([['a', 'OVERDUE', -500], ['b', 'DUE_SOON', 400]]);
  });

  it('reads a decimal-string odometer as a number, and a missing one as null', async () => {
    trucks = [truck('v1', { odometer_km: '10000.0' }), truck('v2', { odometer_km: null })];
    statuses = new Map([['v1', [plan('a')]], ['v2', [plan('b')]]]);
    const out = await makeService({ companyId: CO }).service.maintenanceDue({}, TENANT, TODAY);
    expect(out.rows.map((r) => r.km_left)).toEqual([-500, null]);
  });

  it('totals the plans by state and lists an OK plan only within N days', async () => {
    statuses = new Map([['v1', [plan('a'), plan('b', { state: 'OK', dueDate: '2027-01-16' })]]]);
    const s = makeService({ companyId: CO }).service;
    const at30 = await s.maintenanceDue({ withinDays: 30 }, TENANT, TODAY);
    expect(at30.rows).toHaveLength(1);
    expect(at30.totals).toMatchObject({ overdue: 1, due_soon: 0 });
    const at60 = await s.maintenanceDue({ withinDays: 60 }, TENANT, TODAY);
    expect(at60.rows.map((r) => r.state)).toEqual(['OVERDUE', 'OK']);
  });

  it('applies the truck and state filters', async () => {
    statuses = new Map([['v1', [plan('a')]], ['v2', [plan('b', { state: 'DUE_SOON' })]]]);
    const s = makeService({ companyId: CO }).service;
    expect((await s.maintenanceDue({ truckId: 'v2' }, TENANT, TODAY)).rows.map((r) => r.plan_id)).toEqual(['b']);
    expect((await s.maintenanceDue({ state: 'OVERDUE' }, TENANT, TODAY)).rows.map((r) => r.plan_id)).toEqual(['a']);
  });

  it('rejects a withinDays out of range', async () => {
    await expect(makeService({ companyId: CO }).service.maintenanceDue({ withinDays: -1 }, TENANT, TODAY)).rejects.toThrow();
  });
});

/** Logistics Phase 7: the Trip Register read. The db double records each select's table and rendered where clause. */
describe('LogisticsReportService.tripRegister', () => {
  const TENANT = 'tenant-1';
  const CO = 'co-1';
  let trips: any[];
  let costs: any[];
  let company: any[];
  let currency: any[];
  let reads: { table: unknown; sql: string; params: unknown[] }[];

  const makeService = (scope: { companyId: string | null } | null) => {
    const rowsFor = (table: unknown) =>
      table === schema.logisticsTrip ? trips : table === schema.logisticsTripCost ? costs
        : table === schema.companyMaster ? company : table === schema.currencyMaster ? currency : [];
    const db: any = {
      select: jest.fn(() => {
        const state: { table?: unknown } = {};
        const chain: any = {
          from: (table: unknown) => { state.table = table; return chain; },
          leftJoin: () => chain,
          where: (cond: any) => {
            const q = new MySqlDialect().sqlToQuery(cond);
            reads.push({ table: state.table, sql: q.sql, params: q.params });
            const result = Promise.resolve(rowsFor(state.table).map((r) => ({ ...r })));
            return Object.assign(result, { groupBy: () => result, orderBy: () => result, limit: () => result });
          },
        };
        return chain;
      }),
    };
    const cls: any = { get: (key: string) => (key === 'tenantDb' ? db : key === FARM_SCOPE_KEY ? scope : undefined) };
    return { service: new LogisticsReportService(cls, {} as any), db };
  };
  const trip = (id: string, over: Record<string, unknown> = {}) => ({
    trip_id: id, trip_no: `TRP-${id}`, status: 'CLOSED', vehicle_id: 'v1', driver_id: 'd1', route_id: 'r1',
    registration_no: 'ABC 123', driver_name: 'Sam', route_code: 'R-1',
    planned_departure: '2026-12-05 08:00:00', actual_departure: null, actual_arrival: null,
    load_value: '10.00', load_unit: 'HEAD', capacity_pct: '80.00', estimated_cost: '100.00', ...over,
  });
  const Q = { from: '2026-12-01', to: '2026-12-31' };

  beforeEach(() => {
    trips = [];
    costs = [];
    company = [{ base_currency_id: 'cur-1' }];
    currency = [{ iso_code: 'USD' }];
    reads = [];
  });

  it('refuses a company other than the workspace company', async () => {
    const { service, db } = makeService({ companyId: CO });
    await expect(service.tripRegister({ ...Q, companyId: 'other' }, TENANT)).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('refuses a reversed or malformed range before reading', async () => {
    const { service, db } = makeService({ companyId: CO });
    await expect(service.tripRegister({ from: '2026-12-31', to: '2026-12-01' }, TENANT)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.tripRegister({ from: 'x', to: '2026-12-01' }, TENANT)).rejects.toBeInstanceOf(BadRequestException);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('returns an empty report without reading when no company is in scope or requested', async () => {
    const { service, db } = makeService({ companyId: null });
    const out = await service.tripRegister(Q, TENANT);
    expect(out).toMatchObject({ rows: [], left_out: 0, currency: null, totals: { trips: 0, estimated_cost: null, actual_cost: null } });
    expect(db.select).not.toHaveBeenCalled();
  });

  it('an empty range is an empty report, not an error', async () => {
    const out = await makeService({ companyId: CO }).service.tripRegister(Q, TENANT);
    expect(out.rows).toEqual([]);
    expect(out.totals).toEqual({ trips: 0, estimated_cost: null, actual_cost: null });
  });

  it('reads the company\'s own, non-deleted trips of this tenant in the range, and renders the filters', async () => {
    trips = [trip('a')];
    await makeService({ companyId: CO }).service.tripRegister(
      { ...Q, companyId: CO, truckId: 'v9', routeId: 'r9', driverId: 'd9', status: 'PLANNED' }, TENANT,
    );
    const r = reads.find((x) => x.table === schema.logisticsTrip)!;
    expect(r.sql).toContain('`deleted_at` is null');
    expect(r.sql).toContain('`tenant_id`');
    expect(r.sql).toContain('`company_id`');
    expect(r.sql).toContain('coalesce');
    expect(r.sql).toContain('`vehicle_id`');
    expect(r.sql).toContain('`route_id`');
    expect(r.sql).toContain('`driver_id`');
    expect(r.sql).toContain('`status`');
    expect(r.params).toEqual(expect.arrayContaining([TENANT, CO, '2026-12-01', '2026-12-31', 'v9', 'r9', 'd9', 'PLANNED']));
  });

  it('turns decimal strings into numbers and sums only active, non-estimate, non-deleted cost lines per trip', async () => {
    trips = [trip('a'), trip('b')];
    costs = [{ trip_id: 'a', total: '120.50' }];
    const out = await makeService({ companyId: CO }).service.tripRegister(Q, TENANT);
    const costRead = reads.find((x) => x.table === schema.logisticsTripCost)!;
    expect(costRead.sql).toContain('`is_estimate`');
    expect(costRead.sql).toContain('`is_active`');
    expect(costRead.sql).toContain('`deleted_at` is null');
    expect(costRead.sql).toContain('`tenant_id`');
    expect(costRead.params).toEqual(expect.arrayContaining([TENANT, 'a', 'b', false]));
    expect(out.rows.map((r) => [r.trip_id, r.load_value, r.capacity_pct, r.estimated_cost, r.actual_cost])).toEqual([
      ['a', 10, 80, 100, 120.5], ['b', 10, 80, 100, null],
    ]);
    expect(out.totals).toEqual({ trips: 2, estimated_cost: 200, actual_cost: 120.5 });
    expect(out.currency).toBe('USD');
  });

  it('keeps a trip whose truck, driver or route is gone, with null names', async () => {
    trips = [trip('a', { registration_no: null, driver_name: null, route_code: null, vehicle_id: null, driver_id: null, route_id: null })];
    const out = await makeService({ companyId: CO }).service.tripRegister(Q, TENANT);
    expect(out.rows[0]).toMatchObject({ registration_no: null, driver_name: null, route_code: null });
  });

  it('lists a cancelled trip but leaves it out of the totals', async () => {
    trips = [trip('a'), trip('x', { status: 'CANCELLED', estimated_cost: '50.00' })];
    const out = await makeService({ companyId: CO }).service.tripRegister(Q, TENANT);
    expect(out.rows).toHaveLength(2);
    expect(out.totals).toMatchObject({ trips: 1, estimated_cost: 100 });
  });

  it('gives null money columns and totals, never 0 or an error, when no base currency is known', async () => {
    trips = [trip('a')];
    costs = [{ trip_id: 'a', total: '120.00' }];
    company = [];
    const out = await makeService({ companyId: CO }).service.tripRegister(Q, TENANT);
    expect(out.currency).toBeNull();
    expect(out.rows[0]).toMatchObject({ estimated_cost: null, actual_cost: null });
    expect(out.totals).toEqual({ trips: 1, estimated_cost: null, actual_cost: null });
  });

  it('treats a company whose currency row is missing the same way', async () => {
    trips = [trip('a')];
    currency = [];
    const out = await makeService({ companyId: CO }).service.tripRegister(Q, TENANT);
    expect(out.currency).toBeNull();
    expect(out.rows[0].estimated_cost).toBeNull();
  });
});

/** Logistics Phase 7: the Estimate vs Actual read: trips of the range, their cost lines, the company's variance limit. */
describe('LogisticsReportService.estimateVsActual', () => {
  const TENANT = 'tenant-1';
  const CO = 'co-1';
  let trips: any[];
  let costs: any[];
  let company: any[];
  let currency: any[];
  let settings: any[];
  let reads: { table: unknown; sql: string; params: unknown[] }[];

  const makeService = (scope: { companyId: string | null } | null) => {
    const rowsFor = (table: unknown) =>
      table === schema.logisticsTrip ? trips : table === schema.logisticsTripCost ? costs
        : table === schema.companyMaster ? company : table === schema.currencyMaster ? currency
          : table === schema.logisticsSetting ? settings : [];
    const db: any = {
      select: jest.fn(() => {
        const state: { table?: unknown } = {};
        const chain: any = {
          from: (table: unknown) => { state.table = table; return chain; },
          leftJoin: () => chain,
          where: (cond: any) => {
            const q = new MySqlDialect().sqlToQuery(cond);
            reads.push({ table: state.table, sql: q.sql, params: q.params });
            const result = Promise.resolve(rowsFor(state.table).map((r) => ({ ...r })));
            return Object.assign(result, { groupBy: () => result, orderBy: () => result, limit: () => result });
          },
        };
        return chain;
      }),
    };
    const cls: any = { get: (key: string) => (key === 'tenantDb' ? db : key === FARM_SCOPE_KEY ? scope : undefined) };
    return { service: new LogisticsReportService(cls, {} as any), db };
  };
  const trip = (id: string, over: Record<string, unknown> = {}) => ({
    trip_id: id, trip_no: `TRP-${id}`, status: 'CLOSED', registration_no: 'ABC 123', route_code: 'R-1',
    estimated_cost: '100.00', costs_submitted_at: '2026-12-06 10:00:00', ...over,
  });
  const Q = { from: '2026-12-01', to: '2026-12-31' };

  beforeEach(() => {
    trips = [];
    costs = [];
    company = [{ base_currency_id: 'cur-1' }];
    currency = [{ iso_code: 'USD' }];
    settings = [{ cost_variance_pct: '10.00' }];
    reads = [];
  });

  it('refuses a company other than the workspace company, and a reversed range, before reading', async () => {
    const { service, db } = makeService({ companyId: CO });
    await expect(service.estimateVsActual({ ...Q, companyId: 'other' }, TENANT)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.estimateVsActual({ from: '2026-12-31', to: '2026-12-01' }, TENANT)).rejects.toBeInstanceOf(BadRequestException);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('returns an empty report without reading when no company is in scope or requested', async () => {
    const { service, db } = makeService({ companyId: null });
    const out = await service.estimateVsActual(Q, TENANT);
    expect(out).toMatchObject({ rows: [], left_out: 0, currency: null });
    expect(out.totals).toMatchObject({ estimated: null, threshold_pct: null });
    expect(db.select).not.toHaveBeenCalled();
  });

  it('reads the company\'s own non-deleted trips of this tenant in the range and renders the truck and route filters', async () => {
    trips = [trip('a')];
    await makeService({ companyId: CO }).service.estimateVsActual({ ...Q, companyId: CO, truckId: 'v9', routeId: 'r9' }, TENANT);
    const r = reads.find((x) => x.table === schema.logisticsTrip)!;
    expect(r.sql).toContain('`deleted_at` is null');
    expect(r.sql).toContain('`tenant_id`');
    expect(r.sql).toContain('`company_id`');
    expect(r.sql).toContain('coalesce');
    expect(r.sql).toContain('`vehicle_id`');
    expect(r.sql).toContain('`route_id`');
    expect(r.sql).toContain('`status`');
    expect(r.params).toEqual(expect.arrayContaining([TENANT, CO, '2026-12-01', '2026-12-31', 'v9', 'r9', 'CANCELLED']));
  });

  it('reads the company\'s variance limit from its settings row, scoped to tenant and company, not deleted', async () => {
    trips = [trip('a')];
    await makeService({ companyId: CO }).service.estimateVsActual(Q, TENANT);
    const s = reads.find((x) => x.table === schema.logisticsSetting)!;
    expect(s.sql).toContain('`deleted_at` is null');
    expect(s.sql).toContain('`tenant_id`');
    expect(s.sql).toContain('`company_id`');
    expect(s.params).toEqual(expect.arrayContaining([TENANT, CO]));
  });

  it('sums only active, non-estimate, non-deleted cost lines, and works out variance, flag and totals', async () => {
    trips = [trip('a'), trip('b', { costs_submitted_at: null }), trip('c')];
    costs = [{ trip_id: 'a', total: '120.50' }, { trip_id: 'b', total: '105.00' }];
    const out = await makeService({ companyId: CO }).service.estimateVsActual(Q, TENANT);
    const costRead = reads.find((x) => x.table === schema.logisticsTripCost)!;
    expect(costRead.sql).toContain('`is_estimate`');
    expect(costRead.sql).toContain('`is_active`');
    expect(costRead.sql).toContain('`deleted_at` is null');
    expect(out.rows.map((r) => [r.trip_id, r.estimated_cost, r.actual_cost, r.variance, r.variance_pct, r.over_threshold, r.draft])).toEqual([
      ['a', 100, 120.5, 20.5, 20.5, true, false],
      ['b', 100, 105, 5, 5, false, true],
      ['c', 100, null, null, null, false, false],
    ]);
    expect(out.totals).toEqual({ estimated: 200, actual: 225.5, variance: 25.5, variance_pct: 12.75, threshold_pct: 10, left_out: 1 });
    expect(out.left_out).toBe(1);
    expect(out.currency).toBe('USD');
  });

  it('a company with a null limit column uses the cost screen default of 10', async () => {
    trips = [trip('a')];
    costs = [{ trip_id: 'a', total: '120.00' }];
    settings = [{ cost_variance_pct: null }];
    const out = await makeService({ companyId: CO }).service.estimateVsActual(Q, TENANT);
    expect(out.totals.threshold_pct).toBe(10);
    expect(out.rows[0]).toMatchObject({ variance_pct: 20, over_threshold: true });
  });

  it('a company with no settings row uses the cost screen default of 10, and still returns its rows', async () => {
    trips = [trip('a')];
    costs = [{ trip_id: 'a', total: '500.00' }];
    settings = [];
    const out = await makeService({ companyId: CO }).service.estimateVsActual(Q, TENANT);
    expect(out.totals.threshold_pct).toBe(10);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ variance_pct: 400, over_threshold: true });
    expect(out.currency).toBe('USD');
  });

  it('a company with no base currency gives null currency and null money, and still returns its rows', async () => {
    trips = [trip('a')];
    costs = [{ trip_id: 'a', total: '500.00' }];
    company = [];
    const out = await makeService({ companyId: CO }).service.estimateVsActual(Q, TENANT);
    expect(out.currency).toBeNull();
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ estimated_cost: null, actual_cost: null, variance: null, variance_pct: null, over_threshold: false });
    expect(out.totals).toMatchObject({ estimated: null, actual: null, variance: null, variance_pct: null });
    expect(out.left_out).toBe(1);
  });

  it('a company with neither settings nor currency gives a null currency, the default limit, and does not fail', async () => {
    trips = [trip('a')];
    company = [];
    settings = [];
    const out = await makeService({ companyId: CO }).service.estimateVsActual(Q, TENANT);
    expect(out.currency).toBeNull();
    expect(out.totals.threshold_pct).toBe(10);
    expect(out.rows).toHaveLength(1);
  });

  it('leaves cancelled trips out', async () => {
    trips = [trip('a'), trip('x', { status: 'CANCELLED' })];
    const out = await makeService({ companyId: CO }).service.estimateVsActual(Q, TENANT);
    expect(out.rows.map((r) => r.trip_id)).toEqual(['a']);
  });
});
