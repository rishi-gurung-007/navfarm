import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, ne, sql, sum } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../core/database/schema';
import { companyCondition } from '../../common/master-data-scope';
import { farmScope, restrictedScopeConditions } from '../../common/farm-scope';
import { documentExpiryRows, type DocumentExpiryFact, type DocumentExpiryRow } from './reports/document-expiry.metrics';
import { DEFAULT_VARIANCE_PCT } from './logistics-cost.service';
import { MaintenanceChecksService } from './maintenance-checks.service';
import { maintenanceDueRows, type MaintenanceDueRow } from './reports/maintenance-due.metrics';
import { estimateVsActualRows, estimateVsActualTotals, type EstimateVsActualRow, type EstimateVsActualTotals } from './reports/estimate-vs-actual.metrics';
import { tripRegisterRows, tripRegisterTotals, type TripFact, type TripRegisterRow } from './reports/trip-register.metrics';
import type { DueQueryDto, RangeQueryDto } from './reports/logistics-report.dto';
import { assertRange, assertWithinDays, localToday, type ReportData } from './reports/report-common';

const DEFAULT_WITHIN_DAYS = 30;
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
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

  /** The company's base currency code, or null when it has none (money columns are then null, never 0). */
  protected async baseCurrencyCode(companyId: string, tenantId: string): Promise<string | null> {
    const C = schema.companyMaster;
    const [company] = await this.db.select({ base_currency_id: C.base_currency_id }).from(C)
      .where(and(eq(C.company_id, companyId), eq(C.tenant_id, tenantId))).limit(1);
    if (!company?.base_currency_id) return null;
    const M = schema.currencyMaster;
    const [currency] = await this.db.select({ iso_code: M.iso_code }).from(M)
      .where(eq(M.currency_id, company.base_currency_id)).limit(1);
    return currency?.iso_code ? String(currency.iso_code) : null;
  }

  /**
   * The actual cost of each trip: the sum of its non-estimate cost lines, active and not deleted, grouped by trip.
   * A trip with no such line is absent from the map (no actual yet, which is not 0). Shared by the cost reports.
   */
  protected async actualCostByTrip(tripIds: string[], tenantId: string): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const K = schema.logisticsTripCost;
    for (let i = 0; i < tripIds.length; i += 500) {
      const lines = await this.db.select({ trip_id: K.trip_id, total: sum(K.amount) }).from(K).where(and(
        eq(K.tenant_id, tenantId), inArray(K.trip_id, tripIds.slice(i, i + 500)),
        eq(K.is_estimate, false), eq(K.is_active, true), isNull(K.deleted_at),
      )).groupBy(K.trip_id);
      for (const l of lines) {
        const total = num(l.total);
        if (total !== null) out.set(l.trip_id, total);
      }
    }
    return out;
  }

  /**
   * The trip filters every range report shares: tenant, company, not deleted, the user's farm scope, the range (a trip is in
   * it by its actual departure day, else its planned departure day) and the truck and route filters.
   */
  protected tripRangeConditions(query: RangeQueryDto, companyId: string, tenantId: string) {
    const T = schema.logisticsTrip;
    return [
      eq(T.tenant_id, tenantId), eq(T.company_id, companyId), isNull(T.deleted_at),
      ...restrictedScopeConditions(farmScope(this.cls), { companyId: T.company_id }),
      sql`date(coalesce(${T.actual_departure}, ${T.planned_departure})) between ${query.from} and ${query.to}`,
      ...(query.truckId ? [eq(T.vehicle_id, query.truckId)] : []),
      ...(query.routeId ? [eq(T.route_id, query.routeId)] : []),
    ];
  }

  async tripRegister(query: RangeQueryDto, tenantId: string): Promise<ReportData<TripRegisterRow>> {
    assertRange(query.from, query.to);
    const out = { ...this.emptyReport<TripRegisterRow>(), totals: tripRegisterTotals([]) };
    const companyId = this.companyFor(query.companyId);
    if (!companyId) return out;

    const T = schema.logisticsTrip;
    const V = schema.logisticsVehicle;
    const D = schema.logisticsDriver;
    const R = schema.logisticsRoute;
    // The names are left-joined and not filtered: a deleted truck or route, or none at all, must not hide the trip.
    const found = await this.db.select({
      trip_id: T.trip_id, trip_no: T.trip_no, status: T.status,
      vehicle_id: T.vehicle_id, driver_id: T.driver_id, route_id: T.route_id,
      registration_no: V.registration_no, driver_name: D.driver_name, route_code: R.route_code,
      planned_departure: T.planned_departure, actual_departure: T.actual_departure, actual_arrival: T.actual_arrival,
      load_value: T.load_value, load_unit: T.load_unit, capacity_pct: T.capacity_pct, estimated_cost: T.estimated_cost,
    }).from(T)
      .leftJoin(V, eq(V.vehicle_id, T.vehicle_id))
      .leftJoin(D, eq(D.driver_id, T.driver_id))
      .leftJoin(R, eq(R.route_id, T.route_id))
      .where(and(
        ...this.tripRangeConditions(query, companyId, tenantId),
        ...(query.driverId ? [eq(T.driver_id, query.driverId)] : []),
        ...(query.status ? [eq(T.status, query.status)] : []),
      ));
    if (!found.length) return out;

    const currency = await this.baseCurrencyCode(companyId, tenantId);
    const actual = currency ? await this.actualCostByTrip(found.map((t) => t.trip_id), tenantId) : new Map<string, number>();
    const facts: TripFact[] = found.map((t) => ({
      trip_id: t.trip_id, trip_no: String(t.trip_no), status: String(t.status),
      vehicle_id: t.vehicle_id, driver_id: t.driver_id, route_id: t.route_id,
      registration_no: t.registration_no ?? null, driver_name: t.driver_name ?? null, route_code: t.route_code ?? null,
      planned_departure: t.planned_departure ?? null, actual_departure: t.actual_departure ?? null,
      actual_arrival: t.actual_arrival ?? null,
      load_value: num(t.load_value), load_unit: t.load_unit ?? null, capacity_pct: num(t.capacity_pct),
      // Money is the company's base currency only: with none known the columns stay null.
      estimated_cost: currency ? num(t.estimated_cost) : null,
      actual_cost: currency ? (actual.get(t.trip_id) ?? null) : null,
    }));
    out.rows = tripRegisterRows(facts, { from: query.from, to: query.to }, {
      truckId: query.truckId, routeId: query.routeId, status: query.status, driverId: query.driverId,
    });
    out.totals = tripRegisterTotals(out.rows);
    out.currency = currency;
    return out;
  }

  /** The company's cost variance limit (Logistics Settings); the cost screen's default when it has no row or no value. */
  protected async varianceThreshold(companyId: string, tenantId: string): Promise<number> {
    const S = schema.logisticsSetting;
    const [setting] = await this.db.select({ cost_variance_pct: S.cost_variance_pct }).from(S)
      .where(and(eq(S.tenant_id, tenantId), companyCondition(S.company_id, companyId), isNull(S.deleted_at))).limit(1);
    return num(setting?.cost_variance_pct) ?? DEFAULT_VARIANCE_PCT;
  }

  async estimateVsActual(query: RangeQueryDto, tenantId: string): Promise<ReportData<EstimateVsActualRow>> {
    assertRange(query.from, query.to);
    const out = { ...this.emptyReport<EstimateVsActualRow>(), totals: estimateVsActualTotals([], null) };
    const companyId = this.companyFor(query.companyId);
    if (!companyId) return out;

    const T = schema.logisticsTrip;
    const V = schema.logisticsVehicle;
    const R = schema.logisticsRoute;
    // Cancelled trips are not read; the names are left-joined so a deleted truck or route does not hide the trip.
    const found = await this.db.select({
      trip_id: T.trip_id, trip_no: T.trip_no, status: T.status,
      registration_no: V.registration_no, route_code: R.route_code,
      estimated_cost: T.estimated_cost, costs_submitted_at: T.costs_submitted_at,
    }).from(T)
      .leftJoin(V, eq(V.vehicle_id, T.vehicle_id))
      .leftJoin(R, eq(R.route_id, T.route_id))
      .where(and(...this.tripRangeConditions(query, companyId, tenantId), ne(T.status, 'CANCELLED')))
      .orderBy(sql`date(coalesce(${T.actual_departure}, ${T.planned_departure}))`, T.trip_no);

    const threshold = await this.varianceThreshold(companyId, tenantId);
    out.totals = { ...estimateVsActualTotals([], threshold) };
    if (!found.length) return out;

    const currency = await this.baseCurrencyCode(companyId, tenantId);
    const actual = currency ? await this.actualCostByTrip(found.map((t) => t.trip_id), tenantId) : new Map<string, number>();
    const rows = estimateVsActualRows(found.map((t) => ({
      trip_id: t.trip_id, trip_no: String(t.trip_no), status: String(t.status),
      registration_no: t.registration_no ?? null, route_code: t.route_code ?? null,
      // Money is the company's base currency only: with none known the columns stay null.
      estimated_cost: currency ? num(t.estimated_cost) : null,
      actual_cost: currency ? (actual.get(t.trip_id) ?? null) : null,
      costs_submitted_at: t.costs_submitted_at ?? null,
    })), threshold);
    const totals = estimateVsActualTotals(rows, threshold);
    out.rows = rows;
    out.left_out = totals.left_out;
    out.totals = { ...totals };
    out.currency = currency;
    return out;
  }
}
