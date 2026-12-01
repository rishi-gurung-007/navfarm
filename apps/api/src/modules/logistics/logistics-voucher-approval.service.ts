import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../core/database/schema';
import { withTenantTransaction } from '../../common/tenant-transaction';
import { AuditLogService } from '../system/audit-log/audit-log.service';
import { ExpenseService } from '../finance/expense/expense.service';
import { ApprovalRequestRow, ApprovalService } from '../production/approval/approval.service';
import { LogisticsTripService } from './logistics-trip.service';
import { SECOND_APPROVAL_OVER } from './trip-cost.rules';
import { isAdminUserType } from '../../common/permissions';
import { assertLogisticsApprover } from './logistics-approvers';
import {
  LogisticsCostService, VOUCHER_APPROVAL_DOC_TYPE, VOUCHER_HOF_APPROVAL_DOC_TYPE, amountOf, localNow, nowTs, remarksOf,
} from './logistics-cost.service';

type Stage = 'COST_APPROVAL' | 'HOF_APPROVAL';
type Voucher = typeof schema.expenseDocument.$inferSelect;
type Trip = typeof schema.logisticsTrip.$inferSelect;

/** Above this, in the company's base currency, a voucher needs the Head of Farm after Finance. Exactly 500.00 does not. */
const HOF_THRESHOLD_CENTS = SECOND_APPROVAL_OVER * 100;

/**
 * Trip voucher approval (Logistics Phase 4): Finance approves or rejects each farm's voucher; over 500 Finance's
 * approval raises a second request for that farm's Head of Farm, who must be someone else. The final approval posts the
 * voucher, and the trip closes when its last voucher posts. A rejected voucher is corrected and resubmitted to Finance.
 *
 * Lock order for every voucher write: the trip, then the voucher. Two final approvals on one trip then queue on the
 * trip, and the second reads the first's posted voucher, so the trip closes exactly once.
 */
@Injectable()
export class LogisticsVoucherApprovalService implements OnModuleInit {
  constructor(
    private readonly cls: ClsService,
    private readonly audit: AuditLogService,
    private readonly approvals: ApprovalService,
    private readonly expenses: ExpenseService,
    private readonly trips: LogisticsTripService,
    private readonly costs: LogisticsCostService,
  ) {}

  onModuleInit(): void {
    for (const [docType, stage] of [[VOUCHER_APPROVAL_DOC_TYPE, 'COST_APPROVAL'], [VOUCHER_HOF_APPROVAL_DOC_TYPE, 'HOF_APPROVAL']] as const) {
      this.approvals.registerDocumentHandler(docType, {
        decide: (request, decision, remarks, tenantId, user) => this.decide(request, decision, remarks, stage, tenantId, user),
        withdraw: (request, tenantId, user) => this.withdraw(request, tenantId, user),
      });
    }
  }

  private get db() {
    return this.cls.get<MySql2Database<typeof schema>>('tenantDb');
  }

  /** A trip voucher; `lock` makes it a locking read, which sees the latest committed row. */
  private async voucherOf(expenseId: string, tenantId: string, companyId?: string, lock = false): Promise<Voucher> {
    const E = schema.expenseDocument;
    const q = this.db.select().from(E).where(and(
      eq(E.expense_id, expenseId), eq(E.tenant_id, tenantId), isNull(E.deleted_at), isNotNull(E.trip_id),
      ...(companyId ? [eq(E.company_id, companyId)] : []),
    ));
    const [voucher] = await (lock ? q.for('update') : q);
    if (!voucher) throw new NotFoundException('Trip voucher not found.');
    return voucher;
  }

  /** The voucher's trip, then the voucher, both locked: see the lock order above. */
  private async lockTripAndVoucher(expenseId: string, tenantId: string, companyId?: string): Promise<{ trip: Trip; voucher: Voucher }> {
    const seen = await this.voucherOf(expenseId, tenantId, companyId);
    const T = schema.logisticsTrip;
    const [trip] = await this.db.select().from(T).where(and(eq(T.trip_id, seen.trip_id!), eq(T.tenant_id, tenantId))).for('update');
    if (!trip) throw new NotFoundException('Trip not found.');
    return { trip, voucher: await this.voucherOf(expenseId, tenantId, companyId, true) };
  }

  private async setStatus(voucher: Voucher, status: 'SUBMITTED' | 'REJECTED', action: string, tenantId: string, user?: any, extra: Partial<Voucher> = {}) {
    const E = schema.expenseDocument;
    await this.db.update(E).set({ ...extra, status, updated_at: nowTs() }).where(eq(E.expense_id, voucher.expense_id));
    const changed = Object.keys(extra) as (keyof Voucher)[];
    await this.audit.log({
      tenantId, companyId: voucher.company_id, userId: user?.userId, action, entityName: 'expense_document', entityId: voucher.expense_id,
      oldValues: { status: voucher.status, ...Object.fromEntries(changed.map((k) => [k, voucher[k]])) },
      newValues: { status, ...extra },
    });
  }

  /** The Head of Farm must not be whoever gave the Finance approval this voucher now stands on, unless that is an admin. */
  private async assertNotFinanceApprover(expenseId: string, tenantId: string, user?: any) {
    if (isAdminUserType(user?.userType)) return;
    const R = schema.approvalRequest;
    const [first] = await this.db.select({ decided_by: R.decided_by }).from(R)
      .where(and(
        eq(R.tenant_id, tenantId), eq(R.doc_type, VOUCHER_APPROVAL_DOC_TYPE), eq(R.document_id, expenseId),
        eq(R.status, 'APPROVED'), isNull(R.deleted_at),
      ))
      .orderBy(desc(R.decided_at))
      .limit(1);
    if (first?.decided_by && first.decided_by === user?.userId)
      throw new ForbiddenException('You gave the Finance approval on this voucher; the Head of Farm approval must come from someone else.');
  }

  /** Runs inside the decision's transaction (approval.service.ts); throwing leaves the request PENDING and writes nothing. */
  private async decide(request: ApprovalRequestRow, decision: 'APPROVED' | 'REJECTED', reason: string | null, stage: Stage, tenantId: string, user?: any) {
    await assertLogisticsApprover(this.db, user, stage);
    if (decision === 'REJECTED' && !reason) throw new BadRequestException('A rejection reason is required.');
    const { trip, voucher } = await this.lockTripAndVoucher(request.document_id!, tenantId, request.company_id);
    if (voucher.status !== 'SUBMITTED') throw new BadRequestException(`${voucher.document_no} is no longer waiting for approval.`);
    if (stage === 'HOF_APPROVAL') await this.assertNotFinanceApprover(voucher.expense_id, tenantId, user);

    if (decision === 'REJECTED') {
      await this.setStatus(voucher, 'REJECTED', 'REJECT', tenantId, user);
      return;
    }
    if (stage === 'COST_APPROVAL' && Math.round(Math.abs(Number(voucher.amount)) * 100) > HOF_THRESHOLD_CENTS) {
      // The voucher stays SUBMITTED, now waiting for its farm's Head of Farm.
      await this.approvals.submitFarmDocument({
        documentType: VOUCHER_HOF_APPROVAL_DOC_TYPE, documentId: voucher.expense_id, documentNo: voucher.document_no,
        farmId: voucher.location_id!, companyId: voucher.company_id, title: request.title,
        justification: request.justification, costImpact: request.cost_impact,
      }, tenantId, user);
      return;
    }
    await this.expenses.postPendingVoucher(voucher.expense_id, tenantId, localNow().slice(0, 10), user);
    await this.closeIfAllPosted(trip, tenantId, user);
  }

  /** The trip closes when every one of its vouchers is posted. The trip row is already locked by the caller. */
  private async closeIfAllPosted(trip: Trip, tenantId: string, user?: any) {
    if (trip.status !== 'RETURNED' || !trip.costs_submitted_at) return;
    const E = schema.expenseDocument;
    const vouchers = await this.db.select({ status: E.status }).from(E)
      .where(and(eq(E.tenant_id, tenantId), eq(E.trip_id, trip.trip_id), isNull(E.deleted_at)))
      .for('update');
    if (!vouchers.length || vouchers.some((v) => v.status !== 'POSTED')) return;
    const T = schema.logisticsTrip;
    const closed = { status: 'CLOSED', closed_at: localNow(), updated_by: user?.userId, updated_at: nowTs() };
    await this.db.update(T).set(closed).where(eq(T.trip_id, trip.trip_id));
    await this.audit.log({
      tenantId, companyId: trip.company_id || undefined, userId: user?.userId, action: 'STATUS_CHANGE', entityName: 'logistics_trip',
      entityId: trip.trip_id, oldValues: { status: trip.status }, newValues: { ...closed, vouchers_posted: vouchers.length },
    });
  }

  /** A withdrawn request returns the voucher to its submitter as REJECTED; the view reads its reason as "Withdrawn". */
  private async withdraw(request: ApprovalRequestRow, tenantId: string, user?: any) {
    const { voucher } = await this.lockTripAndVoucher(request.document_id!, tenantId, request.company_id);
    if (voucher.status === 'SUBMITTED') await this.setStatus(voucher, 'REJECTED', 'STATUS_CHANGE', tenantId, user);
  }

  /**
   * A rejected voucher, corrected and sent to Finance again. Reached through its trip, so the trip screen's company and
   * farm scope applies. Remarks left out keep the voucher's own.
   */
  async resubmit(expenseId: string, dto: { amount?: unknown; remarks?: unknown }, tenantId: string, user?: any) {
    const amount = amountOf(dto?.amount);
    const remarks = dto && 'remarks' in dto ? remarksOf(dto.remarks) : undefined;
    let tripId = '';
    await withTenantTransaction(this.cls, async () => {
      const seen = await this.voucherOf(expenseId, tenantId);
      await this.trips.loadTrip(seen.trip_id!, tenantId);
      const { trip, voucher } = await this.lockTripAndVoucher(expenseId, tenantId);
      tripId = trip.trip_id;
      if (voucher.status !== 'REJECTED')
        throw new BadRequestException(`Only a rejected voucher can be corrected and submitted again; ${voucher.document_no} is ${voucher.status.toLowerCase()}.`);
      const currency = await this.costs.baseCurrency(voucher.company_id, tenantId);
      const L = schema.locationMaster;
      const [farm] = voucher.location_id
        ? await this.db.select({ location_name: L.location_name }).from(L).where(and(eq(L.location_id, voucher.location_id), eq(L.tenant_id, tenantId))).limit(1)
        : [];
      const farmName = farm?.location_name ?? null;
      const correction: Partial<Voucher> = { amount: (-Number(amount)).toFixed(4), ...(remarks === undefined ? {} : { remarks }) };
      await this.setStatus(voucher, 'SUBMITTED', 'UPDATE', tenantId, user, correction);
      await this.approvals.submitFarmDocument({
        documentType: VOUCHER_APPROVAL_DOC_TYPE, documentId: voucher.expense_id, documentNo: voucher.document_no,
        companyId: voucher.company_id, location_label: farmName,
        title: `Trip ${trip.trip_no} logistics cost, ${farmName ?? 'farm'}: ${currency.iso_code} ${amount}`,
        justification: remarks === undefined ? voucher.remarks : remarks, costImpact: amount,
      }, tenantId, user);
    });
    return this.costs.view(tripId, tenantId);
  }
}
