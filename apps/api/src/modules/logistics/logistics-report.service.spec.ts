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
    return { service: new LogisticsReportService(cls), db };
  };
  const truck = (id: string, over: Record<string, unknown> = {}) => ({ vehicle_id: id, registration_no: `REG-${id}`, ownership: 'OWN', ...over });
  const doc = (id: string, expiry: unknown, over: Record<string, unknown> = {}) => ({
    document_id: id, vehicle_id: 'v1', document_type: 'INSURANCE', expiry_date: expiry, ...over,
  });

  beforeEach(() => {
    trucks = [truck('v1')];
    docs = [];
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
