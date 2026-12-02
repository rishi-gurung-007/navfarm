import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../core/database/schema';
import { farmScope, restrictedScopeConditions } from '../../common/farm-scope';
import { documentExpiryRows, type DocumentExpiryFact, type DocumentExpiryRow } from './reports/document-expiry.metrics';
import { MaintenanceChecksService } from './maintenance-checks.service';
import { maintenanceDueRows, type MaintenanceDueRow } from './reports/maintenance-due.metrics';
import type { DueQueryDto } from './reports/logistics-report.dto';
import { assertWithinDays, localToday, type ReportData } from './reports/report-common';

const DEFAULT_WITHIN_DAYS = 30;
const day = (v: unknown): string | null => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : localToday(v.getTime());
  return v ? String(v).slice(0, 10) : null;
};

/** Logistics Phase 7 reports: read-only, one method per report. */
@Injectable()
export class LogisticsReportService {
  constructor(
    private readonly cls: ClsService,
    private readonly checks: MaintenanceChecksService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const db = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!db) throw new Error('Tenant database connection context not established.');
    return db;
  }

  /** The company of a request: the workspace's when it has one (a different one is refused), else the requested. */
  protected companyFor(requested?: string): string | null {
    const scope = farmScope(this.cls);
    if (scope.companyId && requested && requested !== scope.companyId)
      throw new ForbiddenException('Report company must match the workspace.');
    return scope.companyId || requested || null;
  }

  protected emptyReport<Row>(): ReportData<Row> {
    return { generated_at: new Date().toISOString(), rows: [], totals: {}, left_out: 0, currency: null };
  }

  async documentExpiry(query: DueQueryDto, tenantId: string, today: string = localToday()): Promise<ReportData<DocumentExpiryRow>> {
    const withinDays = query.withinDays ?? DEFAULT_WITHIN_DAYS;
    assertWithinDays(withinDays);
    const out = { ...this.emptyReport<DocumentExpiryRow>(), totals: { expired: 0, within_7: 0, within_30: 0 } };
    const companyId = this.companyFor(query.companyId);
    // No company in scope or requested: nothing to show (never every company's papers).
    if (!companyId) return out;

    const V = schema.logisticsVehicle;
    const D = schema.logisticsVehicleDocument;
    const trucks = await this.db.select().from(V).where(and(
      eq(V.tenant_id, tenantId), eq(V.company_id, companyId), eq(V.is_active, true), isNull(V.deleted_at),
      ...restrictedScopeConditions(farmScope(this.cls), { companyId: V.company_id }),
      ...(query.ownership ? [eq(V.ownership, query.ownership)] : []),
    ));
    if (!trucks.length) return out;
    const byId = new Map(trucks.map((t) => [t.vehicle_id as string, t]));
    const docs = await this.db.select().from(D).where(and(
      eq(D.tenant_id, tenantId), inArray(D.vehicle_id, [...byId.keys()]), eq(D.is_active, true), isNull(D.deleted_at),
    ));
    const facts: DocumentExpiryFact[] = docs.map((d) => ({
      document_id: d.document_id, vehicle_id: d.vehicle_id,
      registration_no: String(byId.get(d.vehicle_id)?.registration_no ?? ''),
      ownership: String(byId.get(d.vehicle_id)?.ownership ?? ''),
      document_type: String(d.document_type), expiry_date: day(d.expiry_date),
    }));
    const filter = { truckId: query.truckId, documentType: query.documentType };
    // A paper of the asked truck or type with no usable date cannot be placed in time: counted as left out.
    out.left_out = facts.filter((f) => (!filter.truckId || f.vehicle_id === filter.truckId)
      && (!filter.documentType || f.document_type === filter.documentType)
      && documentExpiryRows([f], today, 36_500, {}).length === 0).length;
    out.rows = documentExpiryRows(facts, today, withinDays, filter);
    out.totals = {
      expired: out.rows.filter((r) => r.band === 'EXPIRED').length,
      within_7: out.rows.filter((r) => r.days_left >= 0 && r.days_left <= 7).length,
      within_30: out.rows.filter((r) => r.days_left >= 0 && r.days_left <= 30).length,
    };
    return out;
  }

  async maintenanceDue(query: DueQueryDto, tenantId: string, today: string = localToday()): Promise<ReportData<MaintenanceDueRow>> {
    const withinDays = query.withinDays ?? DEFAULT_WITHIN_DAYS;
    assertWithinDays(withinDays);
    const out = { ...this.emptyReport<MaintenanceDueRow>(), totals: { overdue: 0, due_soon: 0, not_recorded: 0, ok: 0 } };
    const companyId = this.companyFor(query.companyId);
    if (!companyId) return out;

    const V = schema.logisticsVehicle;
    const trucks = await this.db.select().from(V).where(and(
      eq(V.tenant_id, tenantId), eq(V.company_id, companyId), eq(V.is_active, true), isNull(V.deleted_at),
      ...restrictedScopeConditions(farmScope(this.cls), { companyId: V.company_id }),
      ...(query.ownership ? [eq(V.ownership, query.ownership)] : []),
    ));
    if (!trucks.length) return out;
    // Phase 5 states the plans, once for every truck; this report adds no state logic of its own.
    const status = await this.checks.statusOfVehicles(trucks, tenantId);
    const facts = trucks.map((t) => {
      const odometer = t.odometer_km === null || t.odometer_km === undefined || t.odometer_km === '' ? null : Number(t.odometer_km);
      return {
        vehicle_id: t.vehicle_id as string, registration_no: String(t.registration_no ?? ''), ownership: String(t.ownership ?? ''),
        odometer_km: odometer !== null && Number.isFinite(odometer) ? odometer : null,
      };
    });
    out.rows = maintenanceDueRows(facts, status, today, withinDays, {
      truckId: query.truckId, ownership: query.ownership, state: query.state,
    });
    out.totals = {
      overdue: out.rows.filter((r) => r.state === 'OVERDUE').length,
      due_soon: out.rows.filter((r) => r.state === 'DUE_SOON').length,
      not_recorded: out.rows.filter((r) => r.state === 'NOT_RECORDED').length,
      ok: out.rows.filter((r) => r.state === 'OK').length,
    };
    return out;
  }
}
