import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, sql, SQL } from 'drizzle-orm';
import type { AnyMySqlColumn } from 'drizzle-orm/mysql-core';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import { randomUUID } from 'node:crypto';
import * as schema from '../../core/database/schema';
import { withTenantTransaction } from '../../common/tenant-transaction';
import { farmScope, restrictedScopeConditions } from '../../common/farm-scope';
import { companyCondition } from '../../common/master-data-scope';
import { AuditLogService } from '../system/audit-log/audit-log.service';
import { localToday, MaintenanceChecksService } from './maintenance-checks.service';
import { tripWindowEnd } from './trip.rules';
import { vouchersBySource } from './logistics-vouchers';

type Row = Record<string, any>;

export type WorkOrderInput = {
  vehicle_id?: string;
  title?: string;
  planned_start?: string;
  planned_end?: string;
  plan_id?: string | null;
  workshop_supplier_id?: string | null;
  remarks?: string | null;
};
export type RecordServiceInput = { vehicle_id?: string; plan_id?: string; completion_date?: string; odometer_km?: number | string | null };
export type WorkOrderListQuery = { status?: string; vehicle_id?: string; limit?: number | string; offset?: number | string };

/** Trips that hold a truck: booked or on the road. A returned, closed or cancelled trip does not. */
const LIVE_TRIP = ['PLANNED', 'CONFIRMED', 'IN_TRANSIT', 'ARRIVED', 'POD_RECEIVED'];
/** Trips the truck is out on: it cannot go into the workshop until they are back. */
const ON_ROAD = ['IN_TRANSIT', 'ARRIVED', 'POD_RECEIVED'];
const CHANGED = 'This work order has changed since it was opened; reload it and try again.';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day: 2026-02-30 is not one. */
const isDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DATE.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
};
const ddmmyy = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(2, 4)}`;
const day = (v: unknown) => String(v ?? '').slice(0, 10);
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const optionalId = (v: unknown) => text(v) || null;
const nowTs = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
/** The server's local wall-clock, as the trip service stamps its status times. */
const localNow = () => {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  return `${localToday()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/**
 * Logistics Phase 5 work orders (NAVFarm TDD: Logistics Module): a truck booked for the workshop, its start and
 * cancellation, and the "record last service" starting point of a service plan. A company document like a trip:
 * tenant- and company-scoped, numbered WO-000001 per company, never deleted (cancelled, with a reason), every write
 * audited. Booking leaves the truck's status alone; starting puts it IN_MAINTENANCE; cancelling a started order frees
 * it. Completion (with its cost and voucher) is in work-order-completion.service.ts.
 */
@Injectable()
export class WorkOrderService {
  constructor(
    private readonly cls: ClsService,
    private readonly audit: AuditLogService,
    private readonly checks: MaintenanceChecksService,
  ) {}

  private get db() {
    const db = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!db) throw new Error('Tenant database connection context not established.');
    return db;
  }

  /** Work orders are seen within the caller's company, as trips and the logistics masters are. */
  private scope(): SQL[] {
    return restrictedScopeConditions(farmScope(this.cls), { companyId: schema.logisticsWorkOrder.company_id });
  }

  // ── Reads ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** `lock`: a current read, row-locked for the rest of the transaction (inside one, after the truck is locked). */
  private async loadOrder(id: string, tenantId: string, lock = false): Promise<Row> {
    const W = schema.logisticsWorkOrder;
    const read = this.db.select().from(W)
      .where(and(eq(W.work_order_id, id), eq(W.tenant_id, tenantId), isNull(W.deleted_at), ...this.scope()))
      .limit(1);
    const [order] = lock ? await read.for('update') : await read;
    if (!order) throw new NotFoundException('Work order not found.');
    return order;
  }

  /**
   * Runs `work` in one transaction holding the truck and then the order, in that order: the lock order every write here
   * shares (create locks the truck alone; trip assign, Task 4, locks the truck too). Under REPEATABLE READ the first
   * plain read of a transaction fixes its snapshot, so the order is first read *outside* the transaction, only to learn
   * its truck (which never changes); inside, the truck lock comes first and the order is re-read as a locked, current
   * read. Everything `work` decides on is read after both locks. Completion (work-order-completion.service.ts) runs
   * through here too.
   */
  async withTruckAndOrder<T>(id: string, tenantId: string, work: (vehicle: Row, order: Row) => Promise<T>): Promise<T> {
    const { vehicle_id } = await this.loadOrder(id, tenantId);
    return withTenantTransaction(this.cls, async () => {
      const vehicle = await this.checks.lockVehicle(vehicle_id, tenantId);
      const order = await this.loadOrder(id, tenantId, true);
      return work(vehicle, order);
    });
  }

  /**
   * The truck, plan and workshop each order names, by name, and its maintenance vouchers with where each stands in
   * approval (the Phase 4 voucher shape). One place, so later fields join the same rows.
   */
  private async describe(orders: Row[], tenantId: string): Promise<Row[]> {
    if (!orders.length) return [];
    const ids = (k: string) => [...new Set(orders.map((o) => o[k]).filter(Boolean))] as string[];
    const V = schema.logisticsVehicle;
    const P = schema.logisticsServicePlan;
    const S = schema.supplierMaster;
    const vehicleIds = ids('vehicle_id');
    const planIds = ids('plan_id');
    const supplierIds = ids('workshop_supplier_id');
    const vehicles = vehicleIds.length
      ? await this.db.select().from(V).where(and(eq(V.tenant_id, tenantId), inArray(V.vehicle_id, vehicleIds)))
      : [];
    const plans = planIds.length
      ? await this.db.select().from(P).where(and(eq(P.tenant_id, tenantId), inArray(P.plan_id, planIds)))
      : [];
    const suppliers = supplierIds.length
      ? await this.db.select().from(S).where(and(eq(S.tenant_id, tenantId), inArray(S.supplier_id, supplierIds)))
      : [];
    const vouchers = await vouchersBySource(this.db, tenantId, 'work_order_id', orders.map((o) => o.work_order_id));
    return orders.map((o) => ({
      ...o,
      vehicle_no: (vehicles as Row[]).find((v) => v.vehicle_id === o.vehicle_id)?.registration_no ?? null,
      plan_name: (plans as Row[]).find((p) => p.plan_id === o.plan_id)?.plan_name ?? null,
      workshop_name: (suppliers as Row[]).find((s) => s.supplier_id === o.workshop_supplier_id)?.supplier_name ?? null,
      vouchers: vouchers.get(o.work_order_id) ?? [],
    }));
  }

  async findAll(query: WorkOrderListQuery, tenantId: string) {
    const W = schema.logisticsWorkOrder;
    const conditions: SQL[] = [eq(W.tenant_id, tenantId), isNull(W.deleted_at), ...this.scope()];
    if (query.status) conditions.push(eq(W.status, String(query.status)));
    if (query.vehicle_id) conditions.push(eq(W.vehicle_id, String(query.vehicle_id)));
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const offset = Math.max(Number(query.offset) || 0, 0);
    const where = and(...conditions);
    const rows = await this.db.select().from(W).where(where).orderBy(desc(W.created_at)).limit(limit).offset(offset);
    const [{ total }] = await this.db.select({ total: count() }).from(W).where(where);
    return { data: await this.describe(rows, tenantId), total: Number(total), limit, offset };
  }

  async findOne(id: string, tenantId: string) {
    const [order] = await this.describe([await this.loadOrder(id, tenantId)], tenantId);
    return order;
  }

  /**
   * Where each service plan stands, for one truck or (no vehicle_id) every active truck in the caller's company, as
   * `[{ vehicle_id, registration_no, vehicle_type, odometer_km, plans }]`.
   */
  async serviceStatus(query: { vehicle_id?: string }, tenantId: string) {
    const V = schema.logisticsVehicle;
    const conditions: SQL[] = [
      eq(V.tenant_id, tenantId), isNull(V.deleted_at),
      ...restrictedScopeConditions(farmScope(this.cls), { companyId: V.company_id }),
    ];
    if (query.vehicle_id) conditions.push(eq(V.vehicle_id, String(query.vehicle_id)));
    else conditions.push(eq(V.is_active, true));
    const vehicles = await this.db.select().from(V).where(and(...conditions)).orderBy(asc(V.registration_no));
    if (query.vehicle_id && !vehicles.length) throw new NotFoundException('Vehicle is not available in this company.');
    const status = await this.checks.statusOfVehicles(vehicles, tenantId);
    return vehicles.map((v) => ({
      vehicle_id: v.vehicle_id, registration_no: v.registration_no, vehicle_type: v.vehicle_type, odometer_km: v.odometer_km ?? null,
      plans: status.get(v.vehicle_id) ?? [],
    }));
  }

  /**
   * What the work-order forms pick from: the caller's company's active trucks, service plans and service workshops, with
   * the picker fields only. Served here so the MAINTENANCE grant is enough; the masters need their own grants.
   */
  async formOptions(tenantId: string) {
    const V = schema.logisticsVehicle;
    const P = schema.logisticsServicePlan;
    const S = schema.supplierMaster;
    const own = (companyId: AnyMySqlColumn) => restrictedScopeConditions(farmScope(this.cls), { companyId });
    const vehicles: Row[] = await this.db.select().from(V)
      .where(and(eq(V.tenant_id, tenantId), eq(V.is_active, true), isNull(V.deleted_at), ...own(V.company_id)))
      .orderBy(asc(V.registration_no));
    const plans: Row[] = await this.db.select().from(P)
      .where(and(eq(P.tenant_id, tenantId), eq(P.is_active, true), isNull(P.deleted_at), ...own(P.company_id)))
      .orderBy(asc(P.plan_name));
    const workshops: Row[] = await this.db.select().from(S)
      .where(and(eq(S.tenant_id, tenantId), eq(S.is_active, true), eq(S.vendor_type, 'SERVICES'), isNull(S.deleted_at), ...own(S.company_id)))
      .orderBy(asc(S.supplier_name));
    return {
      vehicles: vehicles.map((v) => ({ vehicle_id: v.vehicle_id, registration_no: v.registration_no, vehicle_type: v.vehicle_type })),
      plans: plans.map((p) => ({
        plan_id: p.plan_id, plan_name: p.plan_name, vehicle_id: p.vehicle_id ?? null, vehicle_type: p.vehicle_type ?? null,
        interval_km: p.interval_km ?? null, interval_days: p.interval_days ?? null,
      })),
      workshops: workshops.map((s) => ({ supplier_id: s.supplier_id, supplier_name: s.supplier_name })),
    };
  }

  // ── Checks ────────────────────────────────────────────────────────────────────────────────────────────────────────

  private async assertPlan(planId: string, companyId: string | null, tenantId: string): Promise<Row> {
    const P = schema.logisticsServicePlan;
    const [plan] = await this.db.select().from(P)
      .where(and(eq(P.plan_id, planId), eq(P.tenant_id, tenantId), companyCondition(P.company_id, companyId), eq(P.is_active, true), isNull(P.deleted_at)))
      .limit(1);
    if (!plan) throw new BadRequestException('Service plan is not available in this company.');
    return plan;
  }

  /** A truck is tracked on its own plans, or its type's: any other would be completed and change nothing for it. */
  private assertPlanOfTruck(plan: Row, vehicle: Row) {
    const applies = plan.vehicle_id ? plan.vehicle_id === vehicle.vehicle_id : plan.vehicle_type === vehicle.vehicle_type;
    if (!applies) throw new BadRequestException(`${plan.plan_name} is not a service plan of ${vehicle.registration_no}.`);
  }

  private async assertWorkshop(supplierId: string, companyId: string | null, tenantId: string) {
    const S = schema.supplierMaster;
    const [found] = await this.db.select({ id: S.supplier_id }).from(S)
      .where(and(eq(S.supplier_id, supplierId), eq(S.tenant_id, tenantId), isNull(S.deleted_at), companyCondition(S.company_id, companyId)))
      .limit(1);
    if (!found) throw new BadRequestException('Workshop is not available in this company.');
  }

  /**
   * The truck's trips in these statuses (filtered again here, so a looser read can never widen the answer). A current
   * (locking) read: it sees a trip committed after this transaction's snapshot was taken.
   */
  private async tripsOf(vehicleId: string, statuses: string[], tenantId: string): Promise<Row[]> {
    const T = schema.logisticsTrip;
    return (await this.db.select().from(T)
      .where(and(eq(T.tenant_id, tenantId), eq(T.vehicle_id, vehicleId), inArray(T.status, statuses), isNull(T.deleted_at)))
      .for('share'))
      .filter((t: Row) => t.vehicle_id === vehicleId && statuses.includes(t.status));
  }

  /** A booking may not overlap a live trip on the truck: departure day to the day the truck is back (tripWindowEnd). */
  private async assertNoTripClash(vehicle: Row, start: string, end: string, tenantId: string) {
    const trips = await this.tripsOf(vehicle.vehicle_id, LIVE_TRIP, tenantId);
    if (!trips.length) return;
    const routeIds = [...new Set(trips.map((t) => t.route_id).filter(Boolean))] as string[];
    const R = schema.logisticsRoute;
    const routes = routeIds.length
      ? await this.db.select().from(R).where(and(eq(R.tenant_id, tenantId), inArray(R.route_id, routeIds)))
      : [];
    for (const t of trips) {
      const from = day(t.planned_departure);
      const back = tripWindowEnd(t, routes.find((r) => r.route_id === t.route_id));
      if (!back || !from) continue;
      const to = back.slice(0, 10);
      if (start <= to && end >= from)
        throw new BadRequestException(
          `${vehicle.registration_no} is on trip ${t.trip_no} from ${ddmmyy(from)} to ${ddmmyy(to)}. Book the work order on other dates, or move the trip first.`,
        );
    }
  }

  /** Row-locked like generateTripNo: called inside the transaction that inserts. */
  private async generateWorkOrderNo(tenantId: string, companyId: string | null): Promise<string> {
    const W = schema.logisticsWorkOrder;
    const [row] = await this.db
      .select({ maxSeq: sql<number>`COALESCE(MAX(CAST(SUBSTRING(${W.work_order_no}, 4) AS UNSIGNED)), 0)` })
      .from(W)
      .where(and(eq(W.tenant_id, tenantId), companyCondition(W.company_id, companyId)))
      .for('update');
    return `WO-${String(Number(row?.maxSeq || 0) + 1).padStart(6, '0')}`;
  }

  /** The booking's own fields, checked; every problem named at once. */
  private booking(dto: WorkOrderInput): { title: string; planned_start: string; planned_end: string; remarks: string | null } {
    const title = text(dto.title);
    const problems: string[] = [];
    if (!title) problems.push('Title is required.');
    else if (title.length > 150) problems.push('Title must be at most 150 characters.');
    if (!isDate(dto.planned_start)) problems.push('Planned start must be a date (YYYY-MM-DD).');
    if (!isDate(dto.planned_end)) problems.push('Planned end must be a date (YYYY-MM-DD).');
    if (isDate(dto.planned_start) && isDate(dto.planned_end) && dto.planned_end < dto.planned_start)
      problems.push('Planned end cannot be before planned start.');
    const remarks = text(dto.remarks);
    if (remarks.length > 500) problems.push('Remarks must be at most 500 characters.');
    if (problems.length) throw new BadRequestException(problems.join(' '));
    return { title, planned_start: dto.planned_start!, planned_end: dto.planned_end!, remarks: remarks || null };
  }

  // ── Writes ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Book a truck for the workshop. Its status does not change until the work starts. */
  async create(dto: WorkOrderInput, tenantId: string, user?: any) {
    const vehicleId = text(dto?.vehicle_id);
    if (!vehicleId) throw new BadRequestException('Choose a vehicle.');
    const fields = this.booking(dto ?? {});
    const planId = optionalId(dto.plan_id);
    const workshopId = optionalId(dto.workshop_supplier_id);

    return withTenantTransaction(this.cls, async () => {
      // First, before anything is read: a second booking or a trip assign of this truck waits here.
      const vehicle = await this.checks.lockVehicle(vehicleId, tenantId);
      const companyId = vehicle.company_id ?? null;
      if (planId) this.assertPlanOfTruck(await this.assertPlan(planId, companyId, tenantId), vehicle);
      if (workshopId) await this.assertWorkshop(workshopId, companyId, tenantId);
      await this.assertNoTripClash(vehicle, fields.planned_start, fields.planned_end, tenantId);

      const id = randomUUID();
      const values = {
        work_order_id: id, tenant_id: tenantId, company_id: companyId, work_order_no: await this.generateWorkOrderNo(tenantId, companyId),
        vehicle_id: vehicle.vehicle_id, plan_id: planId, workshop_supplier_id: workshopId, ...fields, status: 'SCHEDULED',
        is_service_record: false, created_by: user?.userId, updated_by: user?.userId,
      };
      await this.db.insert(schema.logisticsWorkOrder).values(values as never);
      const created = await this.findOne(id, tenantId);
      await this.log('CREATE', created, user);
      return created;
    });
  }

  /** Edit or reschedule a work order that has not started. The truck stays as it is. */
  async update(id: string, dto: WorkOrderInput, tenantId: string, user?: any) {
    return this.withTruckAndOrder(id, tenantId, async (vehicle, before) => {
      if (before.status !== 'SCHEDULED')
        throw new BadRequestException(`Only a scheduled work order can be edited; ${before.work_order_no} is ${before.status}.`);
      const has = (k: keyof WorkOrderInput) => dto && k in dto;
      const fields = this.booking({
        title: has('title') ? dto.title : before.title,
        planned_start: has('planned_start') ? dto.planned_start : day(before.planned_start),
        planned_end: has('planned_end') ? dto.planned_end : day(before.planned_end),
        remarks: has('remarks') ? dto.remarks : before.remarks,
      });
      const planId = has('plan_id') ? optionalId(dto.plan_id) : before.plan_id ?? null;
      const workshopId = has('workshop_supplier_id') ? optionalId(dto.workshop_supplier_id) : before.workshop_supplier_id ?? null;
      if (planId && planId !== before.plan_id)
        this.assertPlanOfTruck(await this.assertPlan(planId, before.company_id ?? null, tenantId), vehicle);
      if (workshopId && workshopId !== before.workshop_supplier_id) await this.assertWorkshop(workshopId, before.company_id ?? null, tenantId);
      // Only a move of the dates is a new booking: a title edit is not refused for a trip planned around it since.
      if (fields.planned_start !== day(before.planned_start) || fields.planned_end !== day(before.planned_end))
        await this.assertNoTripClash(vehicle, fields.planned_start, fields.planned_end, tenantId);

      const set = { ...fields, plan_id: planId, workshop_supplier_id: workshopId, updated_by: user?.userId, updated_at: nowTs() };
      const W = schema.logisticsWorkOrder;
      const [res] = await this.db.update(W).set(set as never).where(and(eq(W.work_order_id, id), eq(W.status, 'SCHEDULED')));
      if ((res as { affectedRows?: number } | undefined)?.affectedRows === 0) throw new BadRequestException(CHANGED);
      const after = await this.findOne(id, tenantId);
      await this.log('UPDATE', after, user, before);
      return after;
    });
  }

  /** The work starts: the truck goes IN_MAINTENANCE. Not while it is out on a trip or already in the workshop. */
  async start(id: string, tenantId: string, user?: any) {
    // The truck is locked before anything is decided, so a trip assign or another start on it waits for this one.
    return this.withTruckAndOrder(id, tenantId, async (vehicle, before) => {
      if (before.status !== 'SCHEDULED')
        throw new BadRequestException(`Only a scheduled work order can be started; ${before.work_order_no} is ${before.status}.`);
      const [out] = await this.tripsOf(vehicle.vehicle_id, ON_ROAD, tenantId);
      if (out)
        throw new BadRequestException(`${vehicle.registration_no} is on trip ${out.trip_no} (${out.status}); start the work once the truck is back.`);
      const W = schema.logisticsWorkOrder;
      const running = (await this.db.select().from(W)
        .where(and(eq(W.tenant_id, tenantId), eq(W.vehicle_id, vehicle.vehicle_id), eq(W.status, 'IN_PROGRESS'), isNull(W.deleted_at)))
        .for('share'))
        .find((o: Row) => o.work_order_id !== id && o.vehicle_id === vehicle.vehicle_id && o.status === 'IN_PROGRESS');
      if (running) throw new BadRequestException(`${vehicle.registration_no} is already in maintenance on ${running.work_order_no}.`);

      const set = { status: 'IN_PROGRESS', started_at: localNow(), updated_by: user?.userId, updated_at: nowTs() };
      const [res] = await this.db.update(W).set(set as never).where(and(eq(W.work_order_id, id), eq(W.status, 'SCHEDULED')));
      if ((res as { affectedRows?: number } | undefined)?.affectedRows === 0) throw new BadRequestException(CHANGED);
      await this.setVehicleStatus(vehicle, 'IN_MAINTENANCE', user);
      const after = await this.findOne(id, tenantId);
      await this.log('STATUS_CHANGE', after, user, before, { vehicle_status: 'IN_MAINTENANCE' });
      return after;
    });
  }

  /** Cancel a scheduled or running work order, with a reason. A running one frees its truck. */
  async cancel(id: string, dto: { reason?: string }, tenantId: string, user?: any) {
    const reason = text(dto?.reason);
    if (!reason) throw new BadRequestException('A reason is required to cancel a work order.');
    return this.withTruckAndOrder(id, tenantId, async (vehicle, before) => {
      if (before.status === 'COMPLETED') throw new BadRequestException('A completed work order cannot be cancelled.');
      if (before.status === 'CANCELLED') throw new BadRequestException('This work order is already cancelled.');
      const set = { status: 'CANCELLED', cancel_reason: reason.slice(0, 500), updated_by: user?.userId, updated_at: nowTs() };
      const W = schema.logisticsWorkOrder;
      const [res] = await this.db.update(W).set(set as never).where(and(eq(W.work_order_id, id), eq(W.status, before.status)));
      if ((res as { affectedRows?: number } | undefined)?.affectedRows === 0) throw new BadRequestException(CHANGED);
      if (before.status === 'IN_PROGRESS') await this.setVehicleStatus(vehicle, 'AVAILABLE', user);
      const after = await this.findOne(id, tenantId);
      await this.log('CANCEL', after, user, before, before.status === 'IN_PROGRESS' ? { vehicle_status: 'AVAILABLE' } : undefined);
      return after;
    });
  }

  /**
   * "Record last service": the starting point of a service plan on a truck, saved as a completed work order with its
   * date and (optional) km and no cost. Not in the future, and only for a plan of that truck (by vehicle or by type).
   * The truck's odometer is not changed.
   */
  async recordService(dto: RecordServiceInput, tenantId: string, user?: any) {
    const vehicleId = text(dto?.vehicle_id);
    const planId = text(dto?.plan_id);
    const problems: string[] = [];
    if (!vehicleId) problems.push('Choose a vehicle.');
    if (!planId) problems.push('Service plan is required.');
    if (!isDate(dto?.completion_date)) problems.push('Service date must be a date (YYYY-MM-DD).');
    else if (dto.completion_date > localToday()) problems.push('The last service cannot be dated in the future.');
    const rawKm = dto?.odometer_km;
    const km = rawKm === null || rawKm === undefined || rawKm === '' ? null : Number(rawKm);
    if (km !== null && !(Number.isFinite(km) && km >= 0)) problems.push('Odometer must be a number of km, zero or more.');
    if (problems.length) throw new BadRequestException(problems.join(' '));

    return withTenantTransaction(this.cls, async () => {
      const V = schema.logisticsVehicle;
      const [vehicle] = await this.db.select().from(V)
        .where(and(
          eq(V.vehicle_id, vehicleId), eq(V.tenant_id, tenantId), isNull(V.deleted_at),
          ...restrictedScopeConditions(farmScope(this.cls), { companyId: V.company_id }),
        ))
        .limit(1);
      if (!vehicle) throw new NotFoundException('Vehicle is not available in this company.');
      const companyId = vehicle.company_id ?? null;
      const plan = await this.assertPlan(planId, companyId, tenantId);
      // A starting point only for a plan the truck is tracked on.
      this.assertPlanOfTruck(plan, vehicle);

      const id = randomUUID();
      const values = {
        work_order_id: id, tenant_id: tenantId, company_id: companyId, work_order_no: await this.generateWorkOrderNo(tenantId, companyId),
        vehicle_id: vehicle.vehicle_id, plan_id: plan.plan_id, title: `Service record: ${plan.plan_name}`.slice(0, 150),
        workshop_supplier_id: null, planned_start: null, planned_end: null, status: 'COMPLETED', completed_at: localNow(),
        completion_date: dto.completion_date, odometer_km: km === null ? null : km.toFixed(1), cost: null, is_service_record: true,
        created_by: user?.userId, updated_by: user?.userId,
      };
      await this.db.insert(schema.logisticsWorkOrder).values(values as never);
      const created = await this.findOne(id, tenantId);
      await this.log('CREATE', created, user);
      return created;
    });
  }

  // ── Helpers ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** The system moves a truck's status (never a request); the truck is already locked by the caller. */
  private async setVehicleStatus(vehicle: Row, status: string, user: any) {
    const V = schema.logisticsVehicle;
    await this.db.update(V).set({ status, updated_by: user?.userId, updated_at: nowTs() } as never)
      .where(and(eq(V.vehicle_id, vehicle.vehicle_id), eq(V.tenant_id, vehicle.tenant_id)));
  }

  private async log(action: string, row: Row, user: any, oldValues?: unknown, extra?: Row) {
    await this.audit.log({
      tenantId: row.tenant_id, companyId: row.company_id || undefined, userId: user?.userId, action,
      entityName: 'logistics_work_order', entityId: row.work_order_id, oldValues, newValues: extra ? { ...row, ...extra } : row,
    });
  }
}
