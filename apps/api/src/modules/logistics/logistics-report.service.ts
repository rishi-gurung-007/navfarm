import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
  sum,
  type SQL,
} from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../core/database/schema';
import { companyCondition } from '../../common/master-data-scope';
import {
  farmOfLocationLookup,
  farmScope,
  restrictedScopeConditions,
} from '../../common/farm-scope';
import {
  documentExpiryRows,
  undatedDocuments,
  type DocumentExpiryFact,
  type DocumentExpiryRow,
} from './reports/document-expiry.metrics';
import { DEFAULT_VARIANCE_PCT } from './logistics-cost.service';
import { MaintenanceChecksService } from './maintenance-checks.service';
import {
  maintenanceDueRows,
  type MaintenanceDueRow,
} from './reports/maintenance-due.metrics';
import {
  estimateVsActualRows,
  estimateVsActualTotals,
  type EstimateVsActualRow,
  type EstimateVsActualTotals,
} from './reports/estimate-vs-actual.metrics';
import {
  costPerFarmRows,
  type CostPerFarmReportRow,
} from './reports/cost-per-farm.metrics';
import {
  vehicleUtilisationRows,
  vehicleUtilisationTotals,
  type VehicleUtilisationRow,
} from './reports/vehicle-utilisation.metrics';
import {
  tripRegisterRows,
  tripRegisterTotals,
  type TripFact,
  type TripRegisterRow,
} from './reports/trip-register.metrics';
import type {
  DueQueryDto,
  RangeQueryDto,
} from './reports/logistics-report.dto';
import {
  assertRange,
  assertWithinDays,
  localToday,
  type ReportData,
} from './reports/report-common';

const DEFAULT_WITHIN_DAYS = 30;
/** The voucher statuses Finance counts for Cost per Farm: waiting for approval or posted (not REJECTED/withdrawn). */
const FINANCE_VOUCHER_STATUSES = ['SUBMITTED', 'POSTED'] as const;
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const day = (v: unknown): string | null => {
  if (v instanceof Date)
    return Number.isNaN(v.getTime()) ? null : localToday(v.getTime());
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
    if (!db)
      throw new Error('Tenant database connection context not established.');
    return db;
  }

  /**
   * The company of a request: the workspace's when it has one (a different one is refused), else the requested. With
   * neither, the report is refused and says why (never every company's rows, and never a silent empty report).
   */
  protected companyFor(requested?: string): string {
    const scope = farmScope(this.cls);
    if (scope.companyId && requested && requested !== scope.companyId)
      throw new ForbiddenException('Report company must match the workspace.');
    const companyId = scope.companyId || requested;
    if (!companyId)
      throw new BadRequestException('Select a company workspace first.');
    return companyId;
  }

  protected emptyReport<Row>(): ReportData<Row> {
    return {
      generated_at: new Date().toISOString(),
      rows: [],
      totals: {},
      left_out: 0,
      currency: null,
    };
  }

  async documentExpiry(
    query: DueQueryDto,
    tenantId: string,
    today: string = localToday(),
  ): Promise<ReportData<DocumentExpiryRow>> {
    const withinDays = query.withinDays ?? DEFAULT_WITHIN_DAYS;
    assertWithinDays(withinDays);
    const out = {
      ...this.emptyReport<DocumentExpiryRow>(),
      totals: { expired: 0, within_7: 0, within_30: 0 },
    };
    const companyId = this.companyFor(query.companyId);

    const V = schema.logisticsVehicle;
    const D = schema.logisticsVehicleDocument;
    const trucks = await this.db
      .select()
      .from(V)
      .where(
        and(
          eq(V.tenant_id, tenantId),
          eq(V.company_id, companyId),
          eq(V.is_active, true),
          isNull(V.deleted_at),
          ...restrictedScopeConditions(farmScope(this.cls), {
            companyId: V.company_id,
          }),
          ...(query.ownership ? [eq(V.ownership, query.ownership)] : []),
        ),
      );
    if (!trucks.length) return out;
    const byId = new Map(trucks.map((t) => [t.vehicle_id as string, t]));
    const docs = await this.db
      .select()
      .from(D)
      .where(
        and(
          eq(D.tenant_id, tenantId),
          inArray(D.vehicle_id, [...byId.keys()]),
          eq(D.is_active, true),
          isNull(D.deleted_at),
        ),
      );
    const facts: DocumentExpiryFact[] = docs.map((d) => ({
      document_id: d.document_id,
      vehicle_id: d.vehicle_id,
      registration_no: String(byId.get(d.vehicle_id)?.registration_no ?? ''),
      ownership: String(byId.get(d.vehicle_id)?.ownership ?? ''),
      document_type: String(d.document_type),
      expiry_date: day(d.expiry_date),
    }));
    const filter = { truckId: query.truckId, documentType: query.documentType };
    // A paper of the asked truck or type with no usable date cannot be placed in time: counted as left out.
    out.left_out = undatedDocuments(facts, filter);
    out.rows = documentExpiryRows(facts, today, withinDays, filter);
    out.totals = {
      expired: out.rows.filter((r) => r.band === 'EXPIRED').length,
      within_7: out.rows.filter((r) => r.days_left >= 0 && r.days_left <= 7)
        .length,
      within_30: out.rows.filter((r) => r.days_left >= 0 && r.days_left <= 30)
        .length,
    };
    return out;
  }

  async maintenanceDue(
    query: DueQueryDto,
    tenantId: string,
    today: string = localToday(),
  ): Promise<ReportData<MaintenanceDueRow>> {
    const withinDays = query.withinDays ?? DEFAULT_WITHIN_DAYS;
    assertWithinDays(withinDays);
    const out = {
      ...this.emptyReport<MaintenanceDueRow>(),
      totals: { overdue: 0, due_soon: 0, not_recorded: 0, ok: 0 },
    };
    const companyId = this.companyFor(query.companyId);

    const V = schema.logisticsVehicle;
    const trucks = await this.db
      .select()
      .from(V)
      .where(
        and(
          eq(V.tenant_id, tenantId),
          eq(V.company_id, companyId),
          eq(V.is_active, true),
          isNull(V.deleted_at),
          ...restrictedScopeConditions(farmScope(this.cls), {
            companyId: V.company_id,
          }),
          ...(query.ownership ? [eq(V.ownership, query.ownership)] : []),
        ),
      );
    if (!trucks.length) return out;
    // Phase 5 states the plans, once for every truck; this report adds no state logic of its own.
    const status = await this.checks.statusOfVehicles(trucks, tenantId);
    const facts = trucks.map((t) => {
      const odometer =
        t.odometer_km === null ||
        t.odometer_km === undefined ||
        t.odometer_km === ''
          ? null
          : Number(t.odometer_km);
      return {
        vehicle_id: t.vehicle_id as string,
        registration_no: String(t.registration_no ?? ''),
        ownership: String(t.ownership ?? ''),
        odometer_km:
          odometer !== null && Number.isFinite(odometer) ? odometer : null,
      };
    });
    out.rows = maintenanceDueRows(facts, status, today, withinDays, {
      truckId: query.truckId,
      ownership: query.ownership,
      state: query.state,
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
  protected async baseCurrencyCode(
    companyId: string,
    tenantId: string,
  ): Promise<string | null> {
    const C = schema.companyMaster;
    const [company] = await this.db
      .select({ base_currency_id: C.base_currency_id })
      .from(C)
      .where(and(eq(C.company_id, companyId), eq(C.tenant_id, tenantId)))
      .limit(1);
    if (!company?.base_currency_id) return null;
    const M = schema.currencyMaster;
    const [currency] = await this.db
      .select({ iso_code: M.iso_code })
      .from(M)
      .where(eq(M.currency_id, company.base_currency_id))
      .limit(1);
    return currency?.iso_code ? String(currency.iso_code) : null;
  }

  /**
   * The actual cost of each trip: the sum of its non-estimate cost lines, active and not deleted, grouped by trip.
   * A trip with no such line is absent from the map (no actual yet, which is not 0). Shared by the cost reports.
   */
  protected async actualCostByTrip(
    tripIds: string[],
    tenantId: string,
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const K = schema.logisticsTripCost;
    for (let i = 0; i < tripIds.length; i += 500) {
      const lines = await this.db
        .select({ trip_id: K.trip_id, total: sum(K.amount) })
        .from(K)
        .where(this.actualCostConditions(tripIds.slice(i, i + 500), tenantId))
        .groupBy(K.trip_id);
      for (const l of lines) {
        const total = num(l.total);
        if (total !== null) out.set(l.trip_id, total);
      }
    }
    return out;
  }

  /** The cost lines that make a trip's actual cost: non-estimate, active, not deleted, of these trips in this tenant. */
  private actualCostConditions(tripIds: string[], tenantId: string) {
    const K = schema.logisticsTripCost;
    return and(
      eq(K.tenant_id, tenantId),
      inArray(K.trip_id, tripIds),
      eq(K.is_estimate, false),
      eq(K.is_active, true),
      isNull(K.deleted_at),
    );
  }

  /** The same actual cost as `actualCostByTrip`, per trip and cost type; a trip with no such line has no entry. */
  protected async actualCostByTripAndType(
    tripIds: string[],
    tenantId: string,
  ): Promise<Map<string, { cost_type: string; amount: number }[]>> {
    const out = new Map<string, { cost_type: string; amount: number }[]>();
    const K = schema.logisticsTripCost;
    for (let i = 0; i < tripIds.length; i += 500) {
      const lines = await this.db
        .select({
          trip_id: K.trip_id,
          cost_type: K.cost_type,
          total: sum(K.amount),
        })
        .from(K)
        .where(this.actualCostConditions(tripIds.slice(i, i + 500), tenantId))
        .groupBy(K.trip_id, K.cost_type);
      for (const l of lines) {
        const total = num(l.total);
        if (total === null) continue;
        (out.get(l.trip_id) ?? out.set(l.trip_id, []).get(l.trip_id)!).push({
          cost_type: String(l.cost_type),
          amount: total,
        });
      }
    }
    return out;
  }

  /**
   * The trip filters every range report shares: tenant, company, not deleted, the user's farm scope, the range (a trip is in
   * it by its actual departure day, else its planned departure day) and the truck and route filters.
   */
  protected tripRangeConditions(
    query: RangeQueryDto,
    companyId: string,
    tenantId: string,
    // Another report may place trips in time differently (Vehicle Utilisation reads the trips on the road in the range).
    inRange: SQL = sql`date(coalesce(${schema.logisticsTrip.actual_departure}, ${schema.logisticsTrip.planned_departure})) between ${query.from} and ${query.to}`,
  ) {
    const T = schema.logisticsTrip;
    return [
      eq(T.tenant_id, tenantId),
      eq(T.company_id, companyId),
      isNull(T.deleted_at),
      ...restrictedScopeConditions(farmScope(this.cls), {
        companyId: T.company_id,
      }),
      inRange,
      ...(query.truckId ? [eq(T.vehicle_id, query.truckId)] : []),
      ...(query.routeId ? [eq(T.route_id, query.routeId)] : []),
    ];
  }

  async tripRegister(
    query: RangeQueryDto,
    tenantId: string,
  ): Promise<ReportData<TripRegisterRow>> {
    assertRange(query.from, query.to);
    const out = {
      ...this.emptyReport<TripRegisterRow>(),
      totals: tripRegisterTotals([]),
    };
    const companyId = this.companyFor(query.companyId);

    const T = schema.logisticsTrip;
    const V = schema.logisticsVehicle;
    const D = schema.logisticsDriver;
    const R = schema.logisticsRoute;
    // The names are left-joined and not filtered: a deleted truck or route, or none at all, must not hide the trip.
    const found = await this.db
      .select({
        trip_id: T.trip_id,
        trip_no: T.trip_no,
        status: T.status,
        vehicle_id: T.vehicle_id,
        driver_id: T.driver_id,
        route_id: T.route_id,
        registration_no: V.registration_no,
        driver_name: D.driver_name,
        route_code: R.route_code,
        planned_departure: T.planned_departure,
        actual_departure: T.actual_departure,
        actual_arrival: T.actual_arrival,
        load_value: T.load_value,
        load_unit: T.load_unit,
        capacity_pct: T.capacity_pct,
        estimated_cost: T.estimated_cost,
      })
      .from(T)
      .leftJoin(V, eq(V.vehicle_id, T.vehicle_id))
      .leftJoin(D, eq(D.driver_id, T.driver_id))
      .leftJoin(R, eq(R.route_id, T.route_id))
      .where(
        and(
          ...this.tripRangeConditions(query, companyId, tenantId),
          ...(query.driverId ? [eq(T.driver_id, query.driverId)] : []),
          ...(query.status ? [eq(T.status, query.status)] : []),
        ),
      );
    if (!found.length) return out;

    const currency = await this.baseCurrencyCode(companyId, tenantId);
    const actual = currency
      ? await this.actualCostByTrip(
          found.map((t) => t.trip_id),
          tenantId,
        )
      : new Map<string, number>();
    const facts: TripFact[] = found.map((t) => ({
      trip_id: t.trip_id,
      trip_no: String(t.trip_no),
      status: String(t.status),
      vehicle_id: t.vehicle_id,
      driver_id: t.driver_id,
      route_id: t.route_id,
      registration_no: t.registration_no ?? null,
      driver_name: t.driver_name ?? null,
      route_code: t.route_code ?? null,
      planned_departure: t.planned_departure ?? null,
      actual_departure: t.actual_departure ?? null,
      actual_arrival: t.actual_arrival ?? null,
      load_value: num(t.load_value),
      load_unit: t.load_unit ?? null,
      capacity_pct: num(t.capacity_pct),
      // Money is the company's base currency only: with none known the columns stay null.
      estimated_cost: currency ? num(t.estimated_cost) : null,
      actual_cost: currency ? (actual.get(t.trip_id) ?? null) : null,
    }));
    out.rows = tripRegisterRows(
      facts,
      { from: query.from, to: query.to },
      {
        truckId: query.truckId,
        routeId: query.routeId,
        status: query.status,
        driverId: query.driverId,
      },
    );
    out.totals = tripRegisterTotals(out.rows);
    out.currency = currency;
    return out;
  }

  /** The company's cost variance limit (Logistics Settings); the cost screen's default when it has no row or no value. */
  protected async varianceThreshold(
    companyId: string,
    tenantId: string,
  ): Promise<number> {
    const S = schema.logisticsSetting;
    const [setting] = await this.db
      .select({ cost_variance_pct: S.cost_variance_pct })
      .from(S)
      .where(
        and(
          eq(S.tenant_id, tenantId),
          companyCondition(S.company_id, companyId),
          isNull(S.deleted_at),
        ),
      )
      .limit(1);
    return num(setting?.cost_variance_pct) ?? DEFAULT_VARIANCE_PCT;
  }

  async estimateVsActual(
    query: RangeQueryDto,
    tenantId: string,
  ): Promise<ReportData<EstimateVsActualRow>> {
    assertRange(query.from, query.to);
    const out = {
      ...this.emptyReport<EstimateVsActualRow>(),
      totals: estimateVsActualTotals([], null),
    };
    const companyId = this.companyFor(query.companyId);

    const T = schema.logisticsTrip;
    const V = schema.logisticsVehicle;
    const R = schema.logisticsRoute;
    // Cancelled trips are not read; the names are left-joined so a deleted truck or route does not hide the trip.
    const found = await this.db
      .select({
        trip_id: T.trip_id,
        trip_no: T.trip_no,
        status: T.status,
        registration_no: V.registration_no,
        route_code: R.route_code,
        estimated_cost: T.estimated_cost,
        costs_submitted_at: T.costs_submitted_at,
      })
      .from(T)
      .leftJoin(V, eq(V.vehicle_id, T.vehicle_id))
      .leftJoin(R, eq(R.route_id, T.route_id))
      .where(
        and(
          ...this.tripRangeConditions(query, companyId, tenantId),
          ne(T.status, 'CANCELLED'),
        ),
      )
      .orderBy(
        sql`date(coalesce(${T.actual_departure}, ${T.planned_departure}))`,
        T.trip_no,
      );

    const threshold = await this.varianceThreshold(companyId, tenantId);
    out.totals = { ...estimateVsActualTotals([], threshold) };
    if (!found.length) return out;

    const currency = await this.baseCurrencyCode(companyId, tenantId);
    const actual = currency
      ? await this.actualCostByTrip(
          found.map((t) => t.trip_id),
          tenantId,
        )
      : new Map<string, number>();
    const rows = estimateVsActualRows(
      found.map((t) => ({
        trip_id: t.trip_id,
        trip_no: String(t.trip_no),
        status: String(t.status),
        registration_no: t.registration_no ?? null,
        route_code: t.route_code ?? null,
        // Money is the company's base currency only: with none known the columns stay null.
        estimated_cost: currency ? num(t.estimated_cost) : null,
        actual_cost: currency ? (actual.get(t.trip_id) ?? null) : null,
        costs_submitted_at: t.costs_submitted_at ?? null,
      })),
      threshold,
    );
    const totals = estimateVsActualTotals(rows, threshold);
    out.rows = rows;
    out.left_out = totals.left_out;
    out.totals = { ...totals };
    out.currency = currency;
    return out;
  }

  /**
   * Each trip's farm shares, as the trip screen builds them (`LogisticsTripService.findOne`): its non-deleted lines grouped
   * by the farm of their Transfer Order (the farm of the TO's destination location) or batch transfer (the destination
   * batch's farm), summing `share_pct` and `weight_kg`. A line with no weight leaves its farm's weight unknown (null).
   */
  protected async farmSharesByTrip(tripIds: string[], tenantId: string) {
    type Share = {
      farm_id: string | null;
      farm_name: string | null;
      share_pct: number;
      weight_kg: number | null;
    };
    const out = new Map<string, Share[]>();
    const L = schema.logisticsTripLine;
    const lines: {
      trip_id: string;
      transfer_id: string | null;
      batch_transfer_id: string | null;
      share_pct: unknown;
      weight_kg: unknown;
    }[] = [];
    for (let i = 0; i < tripIds.length; i += 500) {
      lines.push(
        ...(await this.db
          .select({
            trip_id: L.trip_id,
            transfer_id: L.transfer_id,
            batch_transfer_id: L.batch_transfer_id,
            share_pct: L.share_pct,
            weight_kg: L.weight_kg,
          })
          .from(L)
          .where(
            and(
              eq(L.tenant_id, tenantId),
              inArray(L.trip_id, tripIds.slice(i, i + 500)),
              isNull(L.deleted_at),
            ),
          )),
      );
    }
    if (!lines.length) return out;

    const farmOf = new Map<string, string | null>();
    const transferIds = [
      ...new Set(
        lines.map((l) => l.transfer_id).filter((x): x is string => !!x),
      ),
    ];
    if (transferIds.length) {
      const S = schema.stockTransfer;
      const transfers = await this.db
        .select({
          transfer_id: S.transfer_id,
          to_warehouse_id: S.to_warehouse_id,
        })
        .from(S)
        .where(
          and(eq(S.tenant_id, tenantId), inArray(S.transfer_id, transferIds)),
        );
      // The one rule of which farm a location is on (farm-scope.ts), each location read once.
      const lookup = farmOfLocationLookup(this.db);
      for (const t of transfers)
        farmOf.set(t.transfer_id, await lookup(t.to_warehouse_id));
    }
    const batchIds = [
      ...new Set(
        lines.map((l) => l.batch_transfer_id).filter((x): x is string => !!x),
      ),
    ];
    if (batchIds.length) {
      const B = schema.batchTransfer;
      const H = schema.batchHeader;
      const moves = await this.db
        .select({ transfer_id: B.transfer_id, to_batch_id: B.to_batch_id })
        .from(B)
        .where(
          and(eq(B.tenant_id, tenantId), inArray(B.transfer_id, batchIds)),
        );
      const toBatch = [
        ...new Set(
          moves.map((m) => m.to_batch_id).filter((x): x is string => !!x),
        ),
      ];
      const batches = toBatch.length
        ? await this.db
            .select({ batch_id: H.batch_id, farm_id: H.farm_id })
            .from(H)
            .where(and(eq(H.tenant_id, tenantId), inArray(H.batch_id, toBatch)))
        : [];
      for (const m of moves)
        farmOf.set(
          m.transfer_id,
          batches.find((b) => b.batch_id === m.to_batch_id)?.farm_id ?? null,
        );
    }
    const names = await this.farmNames(
      [...farmOf.values()].filter((x): x is string => !!x),
      tenantId,
    );

    for (const l of lines) {
      const farmId =
        farmOf.get((l.transfer_id ?? l.batch_transfer_id) as string) ?? null;
      const list = out.get(l.trip_id) ?? out.set(l.trip_id, []).get(l.trip_id)!;
      let share = list.find((s) => s.farm_id === farmId);
      if (!share)
        list.push(
          (share = {
            farm_id: farmId,
            farm_name: farmId ? (names.get(farmId) ?? null) : null,
            share_pct: 0,
            weight_kg: 0,
          }),
        );
      share.share_pct += num(l.share_pct) ?? 0;
      const w = num(l.weight_kg);
      share.weight_kg =
        share.weight_kg === null || w === null ? null : share.weight_kg + w;
    }
    return out;
  }

  /** The names of these farms (locations) of the tenant. */
  private async farmNames(
    farmIds: string[],
    tenantId: string,
  ): Promise<Map<string, string>> {
    const ids = [...new Set(farmIds)];
    if (!ids.length) return new Map();
    const M = schema.locationMaster;
    const rows = await this.db
      .select({ location_id: M.location_id, location_name: M.location_name })
      .from(M)
      .where(and(eq(M.tenant_id, tenantId), inArray(M.location_id, ids)));
    return new Map(
      rows.map((r) => [r.location_id, String(r.location_name ?? '')]),
    );
  }

  /**
   * The vouchers Finance has for these trips, by trip: SUBMITTED (waiting for approval) or POSTED, not deleted, of the
   * company. A REJECTED voucher (rejected, or its request withdrawn) is not counted: it is back with the submitter.
   * The voucher's location is the farm it was raised for (`submitCosts`); the amount is stored negative (a payment).
   */
  protected async financeVouchersByTrip(
    tripIds: string[],
    companyId: string,
    tenantId: string,
  ) {
    const out = new Map<string, { farm_id: string | null; amount: number }[]>();
    const E = schema.expenseDocument;
    for (let i = 0; i < tripIds.length; i += 500) {
      const docs = await this.db
        .select({
          trip_id: E.trip_id,
          location_id: E.location_id,
          amount: E.amount,
        })
        .from(E)
        .where(
          and(
            eq(E.tenant_id, tenantId),
            eq(E.company_id, companyId),
            inArray(E.trip_id, tripIds.slice(i, i + 500)),
            isNull(E.deleted_at),
            inArray(E.status, [...FINANCE_VOUCHER_STATUSES]),
          ),
        );
      for (const d of docs) {
        const amount = num(d.amount);
        if (!d.trip_id || amount === null) continue;
        (out.get(d.trip_id) ?? out.set(d.trip_id, []).get(d.trip_id)!).push({
          farm_id: d.location_id ?? null,
          amount: Math.round(Math.abs(amount) * 100) / 100,
        });
      }
    }
    return out;
  }

  async costPerFarm(
    query: RangeQueryDto,
    tenantId: string,
  ): Promise<ReportData<CostPerFarmReportRow>> {
    assertRange(query.from, query.to);
    const out = {
      ...this.emptyReport<CostPerFarmReportRow>(),
      totals: { amount: null, trips: 0, weight_kg: null } as Record<
        string,
        number | null
      >,
    };
    const companyId = this.companyFor(query.companyId);

    const T = schema.logisticsTrip;
    const found = await this.db
      .select({
        trip_id: T.trip_id,
        status: T.status,
        costs_submitted_at: T.costs_submitted_at,
      })
      .from(T)
      .where(
        and(
          ...this.tripRangeConditions(query, companyId, tenantId),
          ne(T.status, 'CANCELLED'),
        ),
      );
    if (!found.length) return out;

    const ids = found.map((t) => t.trip_id);
    const currency = await this.baseCurrencyCode(companyId, tenantId);
    const costs = await this.actualCostByTripAndType(ids, tenantId);
    const shares = await this.farmSharesByTrip(ids, tenantId);
    const submitted = found
      .filter((t) => t.costs_submitted_at)
      .map((t) => t.trip_id);
    const vouchers = submitted.length
      ? await this.financeVouchersByTrip(submitted, companyId, tenantId)
      : new Map();
    const shareNames = new Set(
      [...shares.values()].flat().map((s) => s.farm_id),
    );
    const voucherFarms = [...vouchers.values()]
      .flat()
      .map((v) => v.farm_id)
      .filter((x): x is string => !!x && !shareNames.has(x));
    const names = await this.farmNames(voucherFarms, tenantId);

    const result = costPerFarmRows(
      found.map((t) => ({
        trip_id: t.trip_id,
        status: String(t.status),
        costs_submitted_at: t.costs_submitted_at ?? null,
        actual_by_type: costs.get(t.trip_id) ?? [],
        shares: shares.get(t.trip_id) ?? [],
        vouchers: (vouchers.get(t.trip_id) ?? []).map(
          (v: { farm_id: string | null; amount: number }) => ({
            ...v,
            farm_name: v.farm_id
              ? (names.get(v.farm_id) ??
                shares.get(t.trip_id)?.find((s) => s.farm_id === v.farm_id)
                  ?.farm_name ??
                null)
              : null,
          }),
        ),
      })),
      { farmId: query.farmId, costType: query.costType },
    );

    // Money is the company's base currency only: with none known the amounts stay null (trips and weight still show).
    const money = (n: number | null) => (currency ? n : null);
    for (const f of result.farms) {
      for (const r of result.rows.filter((x) => x.farm_id === f.farm_id)) {
        out.rows.push({
          kind: 'TYPE',
          ...r,
          amount: money(r.amount),
          trips: null,
          weight_kg: null,
        });
      }
      out.rows.push({
        kind: 'FARM',
        farm_id: f.farm_id,
        farm_name: f.farm_name,
        cost_type: null,
        amount: money(f.amount),
        draft: f.draft,
        trips: f.trips,
        weight_kg: f.weight_kg,
      });
    }
    out.totals = { ...result.totals, amount: money(result.totals.amount) };
    out.left_out = result.left_out;
    out.currency = currency;
    return out;
  }

  /**
   * Vehicle Utilisation: one row per active truck of the company, and per truck that has a trip in the range even if it has
   * been deactivated since (the truck, ownership and type filters narrow them), from the
   * trips on the road at some time in the range (cancelled left out) and the truck's Phase 5 work orders
   * (not cancelled). The metrics clip both to the range.
   */
  async vehicleUtilisation(
    query: RangeQueryDto,
    tenantId: string,
  ): Promise<ReportData<VehicleUtilisationRow>> {
    assertRange(query.from, query.to);
    const out = {
      ...this.emptyReport<VehicleUtilisationRow>(),
      totals: { ...vehicleUtilisationTotals([]) } as Record<
        string,
        number | null
      >,
    };
    const companyId = this.companyFor(query.companyId);

    // The trips on the road at some time in the range come first: they say which trucks to read besides the active ones.
    // A trip is on the road if it left on or before the last day and was back (else arrived, else still counted from the
    // day it left) on or after the first. The metrics clip the days and count only the trips and km that left inside it.
    const T = schema.logisticsTrip;
    const R = schema.logisticsRoute;
    const trips = await this.db
      .select({
        vehicle_id: T.vehicle_id,
        status: T.status,
        actual_departure: T.actual_departure,
        planned_departure: T.planned_departure,
        returned_at: T.returned_at,
        actual_arrival: T.actual_arrival,
        distance_km: R.distance_km,
      })
      .from(T)
      .leftJoin(R, eq(R.route_id, T.route_id))
      .where(
        and(
          ...this.tripRangeConditions(
            query,
            companyId,
            tenantId,
            sql`date(${T.actual_departure}) <= ${query.to}
          and date(greatest(coalesce(${T.returned_at}, ${T.actual_arrival}, ${T.actual_departure}), ${T.actual_departure})) >= ${query.from}`,
          ),
          ne(T.status, 'CANCELLED'),
          isNotNull(T.actual_departure),
        ),
      );
    const onTheRoad = [
      ...new Set(
        trips.map((t) => t.vehicle_id).filter((id): id is string => !!id),
      ),
    ];

    // Every active truck of the company, and any truck (active or not, but not deleted) that has such a trip: a truck
    // deactivated since still did the work, and its trips would otherwise vanish from the report.
    const V = schema.logisticsVehicle;
    const trucks = await this.db
      .select()
      .from(V)
      .where(
        and(
          eq(V.tenant_id, tenantId),
          eq(V.company_id, companyId),
          or(
            eq(V.is_active, true),
            onTheRoad.length ? inArray(V.vehicle_id, onTheRoad) : undefined,
          ),
          isNull(V.deleted_at),
          ...restrictedScopeConditions(farmScope(this.cls), {
            companyId: V.company_id,
          }),
          ...(query.truckId ? [eq(V.vehicle_id, query.truckId)] : []),
          ...(query.ownership ? [eq(V.ownership, query.ownership)] : []),
          ...(query.vehicleType ? [eq(V.vehicle_type, query.vehicleType)] : []),
        ),
      );
    if (!trucks.length) return out;
    const ids = trucks.map((t) => t.vehicle_id as string);

    const W = schema.logisticsWorkOrder;
    const orders = await this.db
      .select()
      .from(W)
      .where(
        and(
          eq(W.tenant_id, tenantId),
          eq(W.company_id, companyId),
          inArray(W.vehicle_id, ids),
          ne(W.status, 'CANCELLED'),
          isNull(W.deleted_at),
        ),
      );

    out.rows = vehicleUtilisationRows(
      trucks.map((t) => ({
        vehicle_id: t.vehicle_id as string,
        registration_no: String(t.registration_no ?? ''),
        ownership: String(t.ownership ?? ''),
        vehicle_type: String(t.vehicle_type ?? ''),
      })),
      trips.map((t) => ({
        vehicle_id: t.vehicle_id ?? null,
        status: String(t.status),
        actual_departure: t.actual_departure ?? null,
        planned_departure: t.planned_departure ?? null,
        returned_at: t.returned_at ?? null,
        actual_arrival: t.actual_arrival ?? null,
        distance_km: num(t.distance_km),
      })),
      orders.map((w) => ({
        vehicle_id: w.vehicle_id as string,
        status: String(w.status),
        started_at: w.started_at ?? null,
        planned_start: day(w.planned_start),
        completion_date: day(w.completion_date),
        planned_end: day(w.planned_end),
      })),
      { from: query.from, to: query.to },
      {
        truckId: query.truckId,
        ownership: query.ownership,
        vehicleType: query.vehicleType,
      },
    );
    const totals = vehicleUtilisationTotals(out.rows);
    out.left_out = totals.left_out;
    out.totals = {
      trips: totals.trips,
      km: totals.km,
      days_on_road: totals.days_on_road,
      days_in_maintenance: totals.days_in_maintenance,
    };
    return out;
  }
}
