import { Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, SQL } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../core/database/schema';
import { farmScope, restrictedScopeConditions } from '../../common/farm-scope';
import {
  lastServiceOf, plansFor, serviceReasons, serviceStatus, workOrderReasons, type PlanFacts, type WorkOrderFacts,
} from './maintenance.rules';

type Row = Record<string, any>;

/** The server's local date ('YYYY-MM-DD'), as the trip service's localNow reads the clock: not the UTC date. */
export const localToday = () => {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** MySQL decimals arrive as strings; the rules need numbers (or null), never a string that `+` would concatenate. */
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

/** Work orders that count: booked, running, or done (the last service). A cancelled one counts for nothing. */
const COUNTED = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED'];

export type VehicleServiceStatus = Array<{ plan_id: string; plan_name: string } & ReturnType<typeof serviceStatus>>;

/**
 * Vehicle maintenance as the trip planner and the work-order screen need it (NAVFarm TDD: Logistics Module): why
 * booked, running or overdue maintenance keeps a truck off a trip, and where each of a truck's service plans stands.
 * Gathers the inputs of the pure rules in maintenance.rules.ts, one truck's work orders at a time; nothing is stored.
 * Trucks are company masters: the caller's company is the only boundary, as findVehicle and the masters apply it.
 */
@Injectable()
export class MaintenanceChecksService {
  constructor(private readonly cls: ClsService) {}

  private get db() {
    const db = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!db) throw new Error('Tenant database connection context not established.');
    return db;
  }

  private vehicleScope(): SQL[] {
    return restrictedScopeConditions(farmScope(this.cls), { companyId: schema.logisticsVehicle.company_id });
  }

  /**
   * The truck, row-locked for the rest of the caller's transaction, so that two people booking, starting or assigning
   * one truck at once go one after the other. Outside the caller's company it is not found.
   *
   * Callers must lock before their transaction's first plain read. Under REPEATABLE READ that first plain SELECT fixes
   * the snapshot every later plain SELECT sees; taken before this lock waits, it hides whatever the transaction holding
   * the truck commits meanwhile (two starts would both find no work order in progress). Read what you need to find the
   * truck outside the transaction, or with a locking read; the truck comes first in the lock order, then its rows.
   */
  async lockVehicle(vehicleId: string, tenantId: string): Promise<Row> {
    const V = schema.logisticsVehicle;
    const [vehicle] = await this.db.select().from(V)
      .where(and(eq(V.vehicle_id, vehicleId), eq(V.tenant_id, tenantId), isNull(V.deleted_at), ...this.vehicleScope()))
      .for('update');
    if (!vehicle) throw new NotFoundException('Vehicle is not available in this company.');
    return vehicle;
  }

  /**
   * The work order this truck is in the workshop on, or null: the departure check. A locking read, so it sees a work
   * order started after the caller's snapshot; the caller holds the truck's lock, which a start also takes.
   */
  async runningWorkOrderOf(vehicleId: string, tenantId: string): Promise<{ work_order_no: string } | null> {
    const W = schema.logisticsWorkOrder;
    const rows = await this.db.select().from(W)
      .where(and(eq(W.tenant_id, tenantId), eq(W.vehicle_id, vehicleId), eq(W.status, 'IN_PROGRESS'), isNull(W.deleted_at)))
      .for('share');
    return (rows as Row[]).find((o) => o.vehicle_id === vehicleId && o.status === 'IN_PROGRESS') as { work_order_no: string } ?? null;
  }

  /** Live plans of these companies, with their decimals as numbers. */
  private async plansOf(companyIds: (string | null)[], tenantId: string, current = false): Promise<(PlanFacts & { company_id: string | null })[]> {
    const P = schema.logisticsServicePlan;
    const ids = [...new Set(companyIds.filter((c): c is string => !!c))];
    if (!ids.length) return [];
    const query = this.db.select().from(P)
      .where(and(eq(P.tenant_id, tenantId), inArray(P.company_id, ids), eq(P.is_active, true), isNull(P.deleted_at)))
      .orderBy(asc(P.plan_name));
    const rows = await (current ? query.for('share') : query);
    return rows.map((p: Row) => ({
      plan_id: p.plan_id, plan_name: p.plan_name, company_id: p.company_id ?? null, vehicle_id: p.vehicle_id ?? null,
      vehicle_type: p.vehicle_type ?? null, interval_km: num(p.interval_km), interval_days: num(p.interval_days),
      grace_km: num(p.grace_km), grace_days: num(p.grace_days),
    }));
  }

  /** Each truck's own work orders: the rules take one truck's at a time. */
  private async ordersOf(vehicleIds: string[], tenantId: string, current = false): Promise<Map<string, WorkOrderFacts[]>> {
    const out = new Map<string, WorkOrderFacts[]>(vehicleIds.map((id) => [id, []]));
    if (!vehicleIds.length) return out;
    const W = schema.logisticsWorkOrder;
    const query = this.db.select().from(W)
      .where(and(eq(W.tenant_id, tenantId), inArray(W.vehicle_id, vehicleIds), inArray(W.status, COUNTED), isNull(W.deleted_at)));
    const rows = await (current ? query.for('share') : query);
    for (const o of rows as Row[]) {
      out.get(o.vehicle_id)?.push({
        work_order_no: o.work_order_no, status: o.status, plan_id: o.plan_id ?? null, planned_start: day(o.planned_start),
        planned_end: day(o.planned_end), completion_date: day(o.completion_date), odometer_km: num(o.odometer_km),
      });
    }
    return out;
  }

  /** Logistics Settings' Service Grace Days per company; 0 for a company with no settings row. */
  private async graceDaysOf(companyIds: (string | null)[], tenantId: string, current = false): Promise<Map<string | null, number>> {
    const S = schema.logisticsSetting;
    const ids = [...new Set(companyIds.filter((c): c is string => !!c))];
    const out = new Map<string | null, number>();
    if (!ids.length) return out;
    const query = this.db.select().from(S)
      .where(and(eq(S.tenant_id, tenantId), inArray(S.company_id, ids), isNull(S.deleted_at)));
    const rows = await (current ? query.for('share') : query);
    for (const s of rows as Row[]) out.set(s.company_id ?? null, num(s.service_grace_days) ?? 0);
    return out;
  }

  /**
   * Why each of these trucks cannot take a trip running from `departureDate` to `returnDate` ('YYYY-MM-DD'): booked or
   * running work orders, and service plans beyond their grace by the return date. Every truck given has an entry.
   *
   * `current` reads plans, work orders and settings with locking (FOR SHARE) reads, which see the latest committed rows
   * whatever the transaction's snapshot: for a caller whose transaction made plain reads before it locked the truck
   * (a shipment confirming its trip). The vehicle rows are the caller's, so a caller wanting a current odometer passes
   * the row it locked.
   */
  async reasonsFor(
    vehicles: Row[], trip: { departureDate: string; returnDate: string }, tenantId: string, companyId: string | null,
    opts: { current?: boolean } = {},
  ): Promise<Map<string, { workOrder: string[]; service: string[] }>> {
    const ids = vehicles.map((v) => v.vehicle_id as string);
    const current = Boolean(opts.current);
    const plans = await this.plansOf([companyId], tenantId, current);
    const orders = await this.ordersOf(ids, tenantId, current);
    const grace = (await this.graceDaysOf([companyId], tenantId, current)).get(companyId) ?? 0;
    const departureDate = trip.departureDate.slice(0, 10);
    const returnDate = trip.returnDate.slice(0, 10);
    const today = localToday();
    const out = new Map<string, { workOrder: string[]; service: string[] }>();
    for (const v of vehicles) {
      const own = orders.get(v.vehicle_id) ?? [];
      out.set(v.vehicle_id, {
        workOrder: workOrderReasons(own, { departureDate, returnDate, today }),
        service: serviceReasons(
          { vehicle_id: v.vehicle_id, vehicle_type: v.vehicle_type, odometer_km: num(v.odometer_km) }, plans, own,
          { returnDate, defaultGraceDays: grace },
        ),
      });
    }
    return out;
  }

  /** Where every service plan of each truck stands today, keyed by vehicle id. */
  async statusOfVehicles(vehicles: Row[], tenantId: string): Promise<Map<string, VehicleServiceStatus>> {
    const companies = vehicles.map((v) => v.company_id ?? null);
    const plans = await this.plansOf(companies, tenantId);
    const orders = await this.ordersOf(vehicles.map((v) => v.vehicle_id), tenantId);
    const grace = await this.graceDaysOf(companies, tenantId);
    const on = localToday();
    const out = new Map<string, VehicleServiceStatus>();
    for (const v of vehicles) {
      const own = orders.get(v.vehicle_id) ?? [];
      const ofCompany = plans.filter((p) => p.company_id === (v.company_id ?? null));
      out.set(v.vehicle_id, plansFor({ vehicle_id: v.vehicle_id, vehicle_type: v.vehicle_type }, ofCompany).map((p) => ({
        plan_id: p.plan_id,
        plan_name: p.plan_name,
        ...serviceStatus(p, lastServiceOf(p.plan_id, own), {
          odometerKm: num(v.odometer_km), on, defaultGraceDays: grace.get(v.company_id ?? null) ?? 0,
        }),
      })));
    }
    return out;
  }

  /** Where each service plan of one truck stands today. Outside the caller's company the truck is not found. */
  async statusOf(vehicleId: string, tenantId: string): Promise<VehicleServiceStatus> {
    const V = schema.logisticsVehicle;
    const [vehicle] = await this.db.select().from(V)
      .where(and(eq(V.vehicle_id, vehicleId), eq(V.tenant_id, tenantId), isNull(V.deleted_at), ...this.vehicleScope()))
      .limit(1);
    if (!vehicle) throw new NotFoundException('Vehicle is not available in this company.');
    return (await this.statusOfVehicles([vehicle], tenantId)).get(vehicle.vehicle_id) ?? [];
  }
}
