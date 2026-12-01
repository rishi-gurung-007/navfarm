import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import { randomUUID } from 'node:crypto';
import * as schema from '../../core/database/schema';
import { companyCondition } from '../../common/master-data-scope';
import { withTenantTransaction } from '../../common/tenant-transaction';
import { AuditLogService } from '../system/audit-log/audit-log.service';
import { LogisticsTripService } from './logistics-trip.service';
import { COST_TYPES, variancePct } from './trip-cost.rules';

export type TripCostInput = { cost_type: string; amount: number | string; remarks?: string | null };

type Trip = Record<string, any>;
type CostLine = typeof schema.logisticsTripCost.$inferSelect;

/** From leaving the farm until the costs are submitted for close. */
const COST_STATUSES = ['IN_TRANSIT', 'ARRIVED', 'POD_RECEIVED', 'RETURNED'];
const SUBMITTED = "This trip's costs are submitted and locked.";
/** The company default, used when it has no Logistics Settings row. */
const DEFAULT_VARIANCE_PCT = 10;
/** The largest amount decimal(14,2) holds. */
const MAX_AMOUNT = 999999999999.99;
const PLAIN_AMOUNT = /^\d+(\.\d{1,2})?$/;
const nowTs = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/** The line as the columns take it, or the reason it cannot be saved. */
function values(dto: TripCostInput) {
  const type = String(dto?.cost_type ?? '');
  if (!(COST_TYPES as readonly string[]).includes(type)) throw new BadRequestException(`Cost type must be one of ${COST_TYPES.join(', ')}.`);
  const raw: unknown = dto?.amount;
  // Taken as written or refused, never rounded: 1.005, '1e3' and '0x10' are not amounts.
  const amount = (typeof raw === 'number' || typeof raw === 'string') && PLAIN_AMOUNT.test(String(raw)) ? Number(raw) : NaN;
  if (!(amount > 0 && amount <= MAX_AMOUNT)) throw new BadRequestException('Amount must be a number above zero, with at most two decimal places.');
  if (dto.remarks != null && typeof dto.remarks !== 'string') throw new BadRequestException('Remarks must be text.');
  const remarks = dto.remarks?.trim() || null;
  if (remarks && remarks.length > 500) throw new BadRequestException('Remarks must be 500 characters or fewer.');
  return { cost_type: type, amount: amount.toFixed(2), remarks };
}

/**
 * Actual costs on a trip (Logistics Phase 4): lines of logistics_trip_cost with is_estimate false, added while the trip
 * runs and locked once submitted for close. The trip is loaded through LogisticsTripService, so company and farm scope
 * are the trip screen's.
 */
@Injectable()
export class LogisticsCostService {
  constructor(
    private readonly cls: ClsService,
    private readonly audit: AuditLogService,
    private readonly trips: LogisticsTripService,
  ) {}

  private get db() {
    return this.cls.get<MySql2Database<typeof schema>>('tenantDb');
  }

  private linesOf(tripId: string, tenantId: string): Promise<CostLine[]> {
    const C = schema.logisticsTripCost;
    return this.db.select().from(C)
      .where(and(eq(C.tenant_id, tenantId), eq(C.trip_id, tripId), isNull(C.deleted_at)))
      .orderBy(asc(C.created_at), asc(C.cost_id));
  }

  private async varianceLimit(companyId: string, tenantId: string): Promise<number> {
    const S = schema.logisticsSetting;
    const [setting] = await this.db.select({ cost_variance_pct: S.cost_variance_pct }).from(S)
      .where(and(eq(S.tenant_id, tenantId), companyCondition(S.company_id, companyId), isNull(S.deleted_at)))
      .limit(1);
    return Number(setting?.cost_variance_pct ?? DEFAULT_VARIANCE_PCT);
  }

  async view(tripId: string, tenantId: string) {
    const trip: Trip = await this.trips.loadTrip(tripId, tenantId);
    const lines = (await this.linesOf(tripId, tenantId)).filter((l) => !l.is_estimate);
    // Summed in cents, so the total is exactly the sum of the lines.
    const actual = lines.reduce((cents, l) => cents + Math.round(Number(l.amount) * 100), 0) / 100;
    const estimate: string | null = trip.estimated_cost ?? null;
    return {
      trip_id: trip.trip_id as string,
      status: trip.status as string,
      locked: Boolean(trip.costs_submitted_at) || !COST_STATUSES.includes(trip.status),
      estimate,
      actual: actual.toFixed(2),
      // Nothing recorded yet is not a saving of the whole estimate.
      variance_pct: lines.length ? variancePct(estimate === null ? null : Number(estimate), actual) : null,
      variance_limit_pct: await this.varianceLimit(trip.company_id, tenantId),
      variance_reason: (trip.cost_variance_reason ?? null) as string | null,
      lines: lines.map((l) => ({ cost_id: l.cost_id, cost_type: l.cost_type, amount: l.amount, remarks: l.remarks })),
      vouchers: [] as never[],
    };
  }

  /**
   * The trip, if its costs may still change. Its row stays locked until the caller's transaction ends, and is judged as
   * locked, so a line cannot slip in beside a submit for close.
   */
  private async openTrip(tripId: string, tenantId: string): Promise<Trip> {
    await this.trips.loadTrip(tripId, tenantId);
    const T = schema.logisticsTrip;
    const [trip] = await this.db.select().from(T).where(and(eq(T.trip_id, tripId), eq(T.tenant_id, tenantId))).for('update');
    if (!trip) throw new NotFoundException('Trip not found.');
    if (!COST_STATUSES.includes(trip.status))
      throw new BadRequestException(`Costs can be recorded only from IN_TRANSIT to RETURNED; this trip is ${trip.status}.`);
    if (trip.costs_submitted_at) throw new BadRequestException(SUBMITTED);
    return trip;
  }

  /** An actual line of this trip. */
  private async actualLine(tripId: string, costId: string, tenantId: string): Promise<CostLine> {
    const C = schema.logisticsTripCost;
    const [line] = await this.db.select().from(C)
      .where(and(eq(C.cost_id, costId), eq(C.tenant_id, tenantId), eq(C.trip_id, tripId), isNull(C.deleted_at)))
      .for('update');
    if (!line) throw new NotFoundException('Cost line not found.');
    if (line.is_estimate) throw new BadRequestException('The freight estimate cannot be changed.');
    return line;
  }

  private async log(action: string, trip: Trip, costId: string, user: any, oldValues?: unknown, newValues?: unknown) {
    await this.audit.log({
      tenantId: trip.tenant_id, companyId: trip.company_id || undefined, userId: user?.userId, action,
      entityName: 'logistics_trip_cost', entityId: costId, oldValues, newValues,
    });
  }

  async add(tripId: string, dto: TripCostInput, tenantId: string, user?: any) {
    await withTenantTransaction(this.cls, async () => {
      const trip = await this.openTrip(tripId, tenantId);
      const row = {
        cost_id: randomUUID(), tenant_id: tenantId, company_id: trip.company_id, trip_id: tripId, ...values(dto),
        is_estimate: false, created_by: user?.userId, updated_by: user?.userId,
      };
      await this.db.insert(schema.logisticsTripCost).values(row);
      await this.log('CREATE', trip, row.cost_id, user, undefined, row);
    });
    return this.view(tripId, tenantId);
  }

  async update(tripId: string, costId: string, dto: TripCostInput, tenantId: string, user?: any) {
    await this.change(tripId, costId, 'UPDATE', values, dto, tenantId, user);
    return this.view(tripId, tenantId);
  }

  async remove(tripId: string, costId: string, tenantId: string, user?: any) {
    await this.change(tripId, costId, 'DELETE', () => ({ deleted_at: nowTs() }), undefined, tenantId, user);
    return this.view(tripId, tenantId);
  }

  private async change(
    tripId: string, costId: string, action: 'UPDATE' | 'DELETE', setOf: (dto: TripCostInput) => Partial<CostLine>,
    dto: TripCostInput | undefined, tenantId: string, user?: any,
  ) {
    await withTenantTransaction(this.cls, async () => {
      const trip = await this.openTrip(tripId, tenantId);
      const line = await this.actualLine(tripId, costId, tenantId);
      const set = { ...setOf(dto as TripCostInput), updated_by: user?.userId, updated_at: nowTs() };
      // Copied before the write, so the audit keeps what the line said.
      const before = { ...line };
      await this.db.update(schema.logisticsTripCost).set(set).where(eq(schema.logisticsTripCost.cost_id, costId));
      await this.log(action, trip, costId, user, before, { ...before, ...set });
    });
  }
}
