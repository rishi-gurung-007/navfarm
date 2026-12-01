import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import { randomUUID } from 'node:crypto';
import * as schema from '../../core/database/schema';
import { companyCondition } from '../../common/master-data-scope';
import { withTenantTransaction } from '../../common/tenant-transaction';
import { AuditLogService } from '../system/audit-log/audit-log.service';
import { ExpenseService } from '../finance/expense/expense.service';
import { ApprovalService } from '../production/approval/approval.service';
import { LogisticsTripService } from './logistics-trip.service';
import { shareByWeight } from './trip.rules';
import { COST_TYPES, needsVarianceReason, variancePct } from './trip-cost.rules';

export const VOUCHER_APPROVAL_DOC_TYPE = 'LOGISTICS_VOUCHER';
export const VOUCHER_HOF_APPROVAL_DOC_TYPE = 'LOGISTICS_VOUCHER_HOF';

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
export const nowTs = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
/** The server's local wall-clock, as the trip service stamps a status time. */
export const localNow = () => {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/** An amount above zero with at most two decimals, as the columns take it, or the reason it cannot be saved. */
export function amountOf(raw: unknown): string {
  // Taken as written or refused, never rounded: 1.005, '1e3' and '0x10' are not amounts.
  const amount = (typeof raw === 'number' || typeof raw === 'string') && PLAIN_AMOUNT.test(String(raw)) ? Number(raw) : NaN;
  if (!(amount > 0 && amount <= MAX_AMOUNT)) throw new BadRequestException('Amount must be a number above zero, with at most two decimal places.');
  return amount.toFixed(2);
}

/** Remarks as text (blank is none), or the reason they cannot be kept. */
export function remarksOf(raw: unknown): string | null {
  if (raw != null && typeof raw !== 'string') throw new BadRequestException('Remarks must be text.');
  const remarks = raw?.trim() || null;
  if (remarks && remarks.length > 500) throw new BadRequestException('Remarks must be 500 characters or fewer.');
  return remarks;
}

/** The line as the columns take it, or the reason it cannot be saved. */
function values(dto: TripCostInput) {
  const type = String(dto?.cost_type ?? '');
  if (!(COST_TYPES as readonly string[]).includes(type)) throw new BadRequestException(`Cost type must be one of ${COST_TYPES.join(', ')}.`);
  const amount = amountOf(dto?.amount);
  return { cost_type: type, amount, remarks: remarksOf(dto.remarks) };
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
    private readonly expenses: ExpenseService,
    private readonly approvals: ApprovalService,
  ) {}

  private get db() {
    return this.cls.get<MySql2Database<typeof schema>>('tenantDb');
  }

  /** `lock` makes it a locking read, which sees the latest committed lines, not the transaction's older snapshot. */
  private linesOf(tripId: string, tenantId: string, lock = false): Promise<CostLine[]> {
    const C = schema.logisticsTripCost;
    const q = this.db.select().from(C)
      .where(and(eq(C.tenant_id, tenantId), eq(C.trip_id, tripId), isNull(C.deleted_at)))
      .orderBy(asc(C.created_at), asc(C.cost_id));
    return lock ? q.for('update') : q;
  }

  private async settingOf(companyId: string, tenantId: string) {
    const S = schema.logisticsSetting;
    const [setting] = await this.db.select({
      cost_variance_pct: S.cost_variance_pct, freight_expense_account_id: S.freight_expense_account_id, paid_from_account_id: S.paid_from_account_id,
    }).from(S)
      .where(and(eq(S.tenant_id, tenantId), companyCondition(S.company_id, companyId), isNull(S.deleted_at)))
      .limit(1);
    return setting;
  }

  private async varianceLimit(companyId: string, tenantId: string): Promise<number> {
    return Number((await this.settingOf(companyId, tenantId))?.cost_variance_pct ?? DEFAULT_VARIANCE_PCT);
  }

  /** The trip's vouchers with where each stands in approval. A withdrawn request is soft-deleted, so deleted ones are read too. */
  private async vouchersOf(tripId: string, tenantId: string) {
    const E = schema.expenseDocument;
    const docs = await this.db.select().from(E)
      .where(and(eq(E.tenant_id, tenantId), eq(E.trip_id, tripId), isNull(E.deleted_at)))
      .orderBy(asc(E.created_at), asc(E.document_no));
    if (!docs.length) return [];
    const farmIds = [...new Set(docs.map((d) => d.location_id).filter((x): x is string => !!x))];
    const farms = farmIds.length
      ? await this.db.select({ location_id: schema.locationMaster.location_id, location_name: schema.locationMaster.location_name }).from(schema.locationMaster)
        .where(and(eq(schema.locationMaster.tenant_id, tenantId), inArray(schema.locationMaster.location_id, farmIds)))
      : [];
    const journalIds = docs.map((d) => d.journal_id).filter((x): x is string => !!x);
    const journals = journalIds.length
      ? await this.db.select({ journal_id: schema.journalHeader.journal_id, journal_no: schema.journalHeader.journal_no }).from(schema.journalHeader)
        .where(inArray(schema.journalHeader.journal_id, journalIds))
      : [];
    const R = schema.approvalRequest;
    const requests = await this.db.select().from(R).where(and(
      eq(R.tenant_id, tenantId), inArray(R.doc_type, [VOUCHER_APPROVAL_DOC_TYPE, VOUCHER_HOF_APPROVAL_DOC_TYPE]),
      inArray(R.document_id, docs.map((d) => d.expense_id)),
    ));
    // Newest first; the Head of Farm's request is raised after Finance's, so it wins a tie.
    const newest = (a: typeof requests[number], b: typeof requests[number]) =>
      String(b.submitted_at).localeCompare(String(a.submitted_at)) || b.doc_type.localeCompare(a.doc_type);
    return docs.map((d) => {
      const mine = requests.filter((r) => r.document_id === d.expense_id).sort(newest);
      const latest = mine[0];
      const waiting = d.status === 'SUBMITTED' && latest && !latest.deleted_at && latest.status === 'PENDING'
        ? (latest.doc_type === VOUCHER_HOF_APPROVAL_DOC_TYPE ? 'HEAD_OF_FARM' : 'FINANCE')
        : null;
      let rejection: string | null = null;
      if (d.status === 'REJECTED') {
        rejection = latest?.deleted_at
          ? 'Withdrawn'
          : (mine.find((r) => !r.deleted_at && r.status === 'REJECTED')?.rejection_reason ?? null);
      }
      return {
        expense_id: d.expense_id, document_no: d.document_no,
        farm_name: (farms.find((f) => f.location_id === d.location_id)?.location_name ?? null) as string | null,
        amount: Math.abs(Number(d.amount)).toFixed(2), status: d.status,
        waiting_for: waiting as 'FINANCE' | 'HEAD_OF_FARM' | null,
        journal_no: (journals.find((j) => j.journal_id === d.journal_id)?.journal_no ?? null) as string | null,
        rejection_reason: rejection, remarks: d.remarks ?? null,
      };
    });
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
      vouchers: await this.vouchersOf(tripId, tenantId),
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

  /** The reason as text, or the reason it cannot be kept. */
  private reasonOf(dto: { variance_reason?: unknown }): string | null {
    const raw = dto?.variance_reason;
    if (raw == null) return null;
    if (typeof raw !== 'string') throw new BadRequestException('The variance reason must be text.');
    const reason = raw.trim() || null;
    if (reason && reason.length > 500) throw new BadRequestException('The variance reason must be 500 characters or fewer.');
    return reason;
  }

  /** Money is the company's base currency only, so there must be one. */
  async baseCurrency(companyId: string, tenantId: string) {
    const C = schema.companyMaster;
    const [company] = await this.db.select({ base_currency_id: C.base_currency_id }).from(C)
      .where(and(eq(C.company_id, companyId), eq(C.tenant_id, tenantId))).limit(1);
    const M = schema.currencyMaster;
    const [currency] = company
      ? await this.db.select({ iso_code: M.iso_code }).from(M).where(eq(M.currency_id, company.base_currency_id)).limit(1)
      : [];
    if (!currency) throw new BadRequestException("Set the company's base currency before submitting a trip's costs.");
    return currency;
  }

  /**
   * Submits the costs for close. With cost lines: one pending voucher per destination farm (the actual split by weight),
   * each sent for Finance approval; the trip stays RETURNED until Task 5 closes it. With none, the trip closes at once.
   * The trip is claimed first, by a conditional update, so a double press or two users make one set of vouchers.
   */
  async submitCosts(tripId: string, dto: { variance_reason?: unknown }, tenantId: string, user?: any) {
    const reason = this.reasonOf(dto);
    await withTenantTransaction(this.cls, async () => {
      const seen: Trip = await this.trips.loadTrip(tripId, tenantId);
      if (seen.status !== 'RETURNED')
        throw new BadRequestException(`Costs can be submitted only once the trip has RETURNED; this trip is ${seen.status}.`);
      if (seen.costs_submitted_at) throw new BadRequestException(SUBMITTED);
      const T = schema.logisticsTrip;
      const [claim] = await this.db.update(T)
        .set({ costs_submitted_at: localNow(), updated_by: user?.userId, updated_at: nowTs() })
        .where(and(eq(T.trip_id, tripId), eq(T.tenant_id, tenantId), eq(T.status, 'RETURNED'), isNull(T.costs_submitted_at)));
      if ((claim as { affectedRows?: number } | undefined)?.affectedRows === 0) throw new BadRequestException(SUBMITTED);

      const [locked] = await this.db.select().from(T).where(and(eq(T.trip_id, tripId), eq(T.tenant_id, tenantId))).for('update');
      // Locking reads: the claim waited for any in-flight edit, and a plain read would still use the older snapshot.
      const lines = (await this.linesOf(tripId, tenantId, true)).filter((l) => !l.is_estimate);
      if (!lines.length) {
        // Nothing was spent, so there is nothing to approve or post.
        const closed = { status: 'CLOSED', closed_at: localNow(), updated_by: user?.userId, updated_at: nowTs() };
        await this.db.update(T).set(closed).where(eq(T.trip_id, tripId));
        await this.audit.log({
          tenantId, companyId: seen.company_id || undefined, userId: user?.userId, action: 'STATUS_CHANGE', entityName: 'logistics_trip',
          entityId: tripId, oldValues: { status: seen.status }, newValues: { ...closed, costs_submitted: true },
        });
        return;
      }
      const cents = lines.reduce((c, l) => c + Math.round(Number(l.amount) * 100), 0);
      const actual = cents / 100;
      const setting = await this.settingOf(seen.company_id, tenantId);
      const limit = Number(setting?.cost_variance_pct ?? DEFAULT_VARIANCE_PCT);
      const pct = variancePct(locked.estimated_cost == null ? null : Number(locked.estimated_cost), actual);
      if (needsVarianceReason(pct, limit) && !reason)
        throw new BadRequestException(
          `The actual cost is ${Math.abs(pct as number)}% ${(pct as number) > 0 ? 'over' : 'under'} the estimate, past the ${limit}% limit; give the reason.`,
        );
      if (!setting?.freight_expense_account_id || !setting.paid_from_account_id)
        throw new BadRequestException('Set the freight expense account and the paid-from account in Logistics Settings before submitting costs.');
      const currency = await this.baseCurrency(seen.company_id, tenantId);
      const shares = ((await this.trips.findOne(tripId, tenantId)).farm_shares as unknown) as { farm_id: string | null; farm_name: string | null; share_pct: string | number }[];
      if (!shares.length) throw new BadRequestException('This trip has no destination farm to post its costs to.');
      if (shares.some((s) => !s.farm_id)) throw new BadRequestException('A part of this trip goes to a place that is no farm, so its costs cannot be posted to one.');

      const parts = shareByWeight(actual, shares.map((s) => Number(s.share_pct)));
      const postingDate = localNow().slice(0, 10);
      const made: { expense_id: string; document_no: string; farm_id: string; amount: string }[] = [];
      for (const [i, share] of shares.entries()) {
        if (!(parts[i] > 0)) continue;
        const voucher = await this.expenses.createPendingTripVoucher({
          tenantId, companyId: seen.company_id, tripId, farmId: share.farm_id!, amount: parts[i],
          expenseAccountId: setting.freight_expense_account_id, paymentAccountId: setting.paid_from_account_id,
          description: `Trip ${seen.trip_no} logistics cost`, postingDate,
        }, user);
        // Company-level on purpose: no farmId, so Finance sees it whatever the farm (the voucher carries the farm).
        await this.approvals.submitFarmDocument({
          documentType: VOUCHER_APPROVAL_DOC_TYPE, documentId: voucher.expense_id, documentNo: voucher.document_no,
          companyId: seen.company_id, location_label: share.farm_name,
          title: `Trip ${seen.trip_no} logistics cost, ${share.farm_name ?? 'farm'}: ${currency.iso_code} ${parts[i].toFixed(2)}`,
          justification: reason, costImpact: parts[i].toFixed(2),
        }, tenantId, user);
        made.push({ ...voucher, farm_id: share.farm_id!, amount: parts[i].toFixed(2) });
      }
      if (reason) await this.db.update(T).set({ cost_variance_reason: reason }).where(eq(T.trip_id, tripId));
      await this.audit.log({
        tenantId, companyId: seen.company_id || undefined, userId: user?.userId, action: 'UPDATE', entityName: 'logistics_trip',
        entityId: tripId, oldValues: { costs_submitted_at: null },
        newValues: { costs_submitted: true, actual: actual.toFixed(2), cost_variance_reason: reason, vouchers: made },
      });
    });
    return this.view(tripId, tenantId);
  }
}
