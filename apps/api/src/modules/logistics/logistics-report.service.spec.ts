import { ForbiddenException } from '@nestjs/common';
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
