import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../core/database/schema';
import { withTenantTransaction } from '../../common/tenant-transaction';
import { AuditLogService } from '../system/audit-log/audit-log.service';
import { ApprovalRequestRow, ApprovalService } from '../production/approval/approval.service';
import { LogisticsMasterService } from './logistics-master.service';
import { masterByPath } from './logistics-masters';
import { assertLogisticsApprover } from './logistics-approvers';

export const FREIGHT_RATE_APPROVAL_DOC_TYPE = 'LOGISTICS_FREIGHT_RATE';

type RateStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';
type Rate = typeof schema.logisticsFreightRate.$inferSelect;
const nowTs = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/**
 * Freight rate approval (Logistics Phase 4): DRAFT is submitted (PENDING), then approved or rejected in Approvals.
 * Only an APPROVED rate prices an estimate (trip.rules.ts pickRate). The request is company-level, with no farm.
 */
@Injectable()
export class LogisticsRateApprovalService implements OnModuleInit {
  constructor(
    private readonly cls: ClsService,
    private readonly audit: AuditLogService,
    private readonly approvals: ApprovalService,
    private readonly masters: LogisticsMasterService,
  ) {}

  onModuleInit(): void {
    this.approvals.registerDocumentHandler(FREIGHT_RATE_APPROVAL_DOC_TYPE, {
      decide: (request, decision, _remarks, tenantId, user) => this.decide(request, decision, tenantId, user),
      withdraw: (request, tenantId, user) => this.withdraw(request, tenantId, user),
    });
  }

  private get db() {
    return this.cls.get<MySql2Database<typeof schema>>('tenantDb');
  }

  /** Locked until the caller's transaction ends, so two submits or a submit and an edit cannot cross. */
  private async lockRate(rateId: string, tenantId: string, companyId?: string): Promise<Rate> {
    const R = schema.logisticsFreightRate;
    const [rate] = await this.db.select().from(R)
      .where(and(eq(R.rate_id, rateId), eq(R.tenant_id, tenantId), isNull(R.deleted_at), ...(companyId ? [eq(R.company_id, companyId)] : [])))
      .for('update');
    if (!rate) throw new NotFoundException('Freight Rate is not available in this workspace.');
    return rate;
  }

  /** Money is the company's base currency only, so there must be one. */
  private async baseCurrency(companyId: string | null, tenantId: string) {
    const C = schema.companyMaster;
    const [company] = companyId
      ? await this.db.select({ base_currency_id: C.base_currency_id }).from(C).where(and(eq(C.company_id, companyId), eq(C.tenant_id, tenantId))).limit(1)
      : [];
    const M = schema.currencyMaster;
    const [currency] = company
      ? await this.db.select({ iso_code: M.iso_code }).from(M).where(eq(M.currency_id, company.base_currency_id)).limit(1)
      : [];
    if (!currency) throw new BadRequestException("Set the company's base currency before submitting a freight rate for approval.");
    return currency;
  }

  private async setStatus(rate: Rate, status: RateStatus, action: string, tenantId: string, user?: any) {
    await this.db.update(schema.logisticsFreightRate)
      .set({ approval_status: status, updated_by: user?.userId, updated_at: nowTs() })
      .where(eq(schema.logisticsFreightRate.rate_id, rate.rate_id));
    await this.audit.log({
      tenantId, companyId: rate.company_id ?? undefined, userId: user?.userId, action, entityName: 'logistics_freight_rate',
      entityId: rate.rate_id, oldValues: { approval_status: rate.approval_status }, newValues: { approval_status: status },
    });
  }

  async submit(rateId: string, tenantId: string, user?: any) {
    const master = masterByPath.get('freight-rate')!;
    await withTenantTransaction(this.cls, async () => {
      const rate = await this.lockRate(rateId, tenantId);
      if (rate.approval_status !== 'DRAFT')
        throw new BadRequestException(`Only a draft freight rate can be submitted for approval; this one is ${rate.approval_status.toLowerCase()}.`);
      const currency = await this.baseCurrency(rate.company_id, tenantId);
      const names = await this.masters.findOne(master, rateId, tenantId);
      await this.approvals.submitFarmDocument({
        documentType: FREIGHT_RATE_APPROVAL_DOC_TYPE,
        documentId: rate.rate_id,
        // A rate has no number of its own; the start of its id tells two requests apart in the inbox.
        documentNo: `RATE-${rate.rate_id.slice(0, 8).toUpperCase()}`,
        companyId: rate.company_id!,
        title: `Freight rate, ${names.carrier_name ?? 'carrier'}, ${names.route_code ?? 'any route'}: ${currency.iso_code} ${rate.rate} per ${rate.rate_basis}`,
        justification: `Valid from ${rate.valid_from}${rate.valid_to ? ` to ${rate.valid_to}` : ''}.`,
      }, tenantId, user);
      await this.setStatus(rate, 'PENDING', 'STATUS_CHANGE', tenantId, user);
    });
    return this.masters.findOne(master, rateId, tenantId);
  }

  /** Runs inside the decision's transaction (approval.service.ts); throwing leaves the request PENDING. */
  private async decide(request: ApprovalRequestRow, decision: 'APPROVED' | 'REJECTED', tenantId: string, user?: any) {
    await assertLogisticsApprover(this.db, user, 'COST_APPROVAL');
    const rate = await this.lockRate(request.document_id!, tenantId, request.company_id);
    if (rate.approval_status !== 'PENDING') throw new BadRequestException('This freight rate is no longer waiting for approval.');
    await this.setStatus(rate, decision, decision === 'APPROVED' ? 'APPROVE' : 'REJECT', tenantId, user);
  }

  /** A withdrawn request puts a waiting rate back to DRAFT. */
  private async withdraw(request: ApprovalRequestRow, tenantId: string, user?: any) {
    const rate = await this.lockRate(request.document_id!, tenantId, request.company_id);
    if (rate.approval_status === 'PENDING') await this.setStatus(rate, 'DRAFT', 'STATUS_CHANGE', tenantId, user);
  }
}
