import { BadRequestException, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import * as schema from '../../core/database/schema';
import { companyCondition } from '../../common/master-data-scope';
import { AuditLogService } from '../system/audit-log/audit-log.service';
import { ExpenseService } from '../finance/expense/expense.service';
import { ApprovalService } from '../production/approval/approval.service';
import { LogisticsCostService, VOUCHER_APPROVAL_DOC_TYPE, localNow, nowTs, remarksOf } from './logistics-cost.service';
import { WorkOrderService } from './work-order.service';
import { localToday } from './maintenance-checks.service';

export type CompleteWorkOrderInput = { completion_date?: unknown; cost?: unknown; odometer_km?: unknown; remarks?: unknown };

type Row = Record<string, any>;

/** The largest amount decimal(14,2) holds. */
const MAX_COST = 999999999999.99;
const PLAIN_AMOUNT = /^\d+(\.\d{1,2})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CHANGED = 'This work order has changed since it was opened; reload it and try again.';

/** A real calendar day: 2026-02-30 is not one. */
const isDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DATE.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
};

/** Zero or more, with at most two decimals, taken as written (never rounded), as the column holds it. */
function costOf(raw: unknown): string {
  const cost = (typeof raw === 'number' || typeof raw === 'string') && PLAIN_AMOUNT.test(String(raw)) ? Number(raw) : NaN;
  if (!(cost >= 0 && cost <= MAX_COST)) throw new BadRequestException('Cost must be a number, zero or more, with at most two decimal places.');
  return cost.toFixed(2);
}

/** A reading in km (blank is none), stored to one decimal. */
function odometerOf(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const km = typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : NaN;
  if (!(Number.isFinite(km) && km >= 0)) throw new BadRequestException('Odometer must be a number of km, zero or more.');
  return km.toFixed(1);
}

/**
 * Completing a work order (Logistics Phase 5): the truck is usable again, a reading replaces its odometer, and a cost
 * above zero raises one Expense Voucher for the truck's home farm, sent to Finance like a trip voucher
 * (logistics-voucher-approval.service.ts approves and posts it). In its own service because the voucher needs the
 * expense and approval services, which LogisticsModule cannot import (module cycle; see logistics-cost.module.ts).
 */
@Injectable()
export class WorkOrderCompletionService {
  constructor(
    private readonly cls: ClsService,
    private readonly audit: AuditLogService,
    private readonly orders: WorkOrderService,
    private readonly expenses: ExpenseService,
    private readonly approvals: ApprovalService,
    private readonly costs: LogisticsCostService,
  ) {}

  private get db() {
    return this.cls.get<MySql2Database<typeof schema>>('tenantDb');
  }

  /**
   * In one transaction, holding the truck and then the order (WorkOrderService.withTruckAndOrder): every refusal is
   * decided before the first write, and the order is claimed by an update guarded on IN_PROGRESS, so a second complete
   * of the same order is refused and makes no second voucher. A completed work order is never reopened.
   */
  async complete(id: string, dto: CompleteWorkOrderInput, tenantId: string, user?: any) {
    if (!isDate(dto?.completion_date)) throw new BadRequestException('Completion date must be a date (YYYY-MM-DD).');
    // Not after today (Rishi, 1 Dec); a date before the start is allowed.
    if (dto.completion_date > localToday()) throw new BadRequestException('The completion cannot be dated in the future.');
    const completionDate = dto.completion_date;
    const cost = costOf(dto?.cost);
    const reading = odometerOf(dto?.odometer_km);
    const remarks = remarksOf(dto?.remarks);

    return this.orders.withTruckAndOrder(id, tenantId, async (vehicle: Row, before: Row) => {
      if (before.status !== 'IN_PROGRESS')
        throw new BadRequestException(`Only a work order in progress can be completed; ${before.work_order_no} is ${before.status}.`);
      const companyId = before.company_id as string;
      const charge = Number(cost) > 0 ? await this.chargeTo(vehicle, companyId, tenantId) : null;

      // Claim: from here on this call owns the completion.
      const odometer = reading ?? vehicle.odometer_km ?? null;
      const W = schema.logisticsWorkOrder;
      const set = {
        status: 'COMPLETED', completed_at: localNow(), completion_date: completionDate, cost, odometer_km: odometer,
        completion_remarks: remarks, updated_by: user?.userId, updated_at: nowTs(),
      };
      const [res] = await this.db.update(W).set(set as never)
        .where(and(eq(W.work_order_id, id), eq(W.tenant_id, tenantId), eq(W.status, 'IN_PROGRESS')));
      if ((res as { affectedRows?: number } | undefined)?.affectedRows === 0) throw new BadRequestException(CHANGED);

      // The truck is usable again whatever becomes of the voucher; a reading replaces its odometer, even a lower one.
      const V = schema.logisticsVehicle;
      await this.db.update(V)
        .set({ status: 'AVAILABLE', ...(reading === null ? {} : { odometer_km: reading }), updated_by: user?.userId, updated_at: nowTs() } as never)
        .where(and(eq(V.vehicle_id, vehicle.vehicle_id), eq(V.tenant_id, tenantId)));
      if (reading !== null)
        await this.audit.log({
          tenantId, companyId: vehicle.company_id || undefined, userId: user?.userId, action: 'UPDATE', entityName: 'logistics_vehicle',
          entityId: vehicle.vehicle_id, oldValues: { odometer_km: vehicle.odometer_km ?? null },
          newValues: { odometer_km: reading, work_order_id: id },
        });

      let voucher: { expense_id: string; document_no: string } | null = null;
      if (charge) {
        voucher = await this.expenses.createPendingLogisticsVoucher({
          tenantId, companyId, workOrderId: id, farmId: vehicle.home_farm_id, amount: Number(cost),
          expenseAccountId: charge.expenseAccountId, paymentAccountId: charge.paymentAccountId,
          description: `Work order ${before.work_order_no} maintenance cost`, postingDate: localNow().slice(0, 10),
        }, user);
        // Company-level, as a trip voucher's: Finance sees it whatever the farm (the voucher carries the farm).
        await this.approvals.submitFarmDocument({
          documentType: VOUCHER_APPROVAL_DOC_TYPE, documentId: voucher.expense_id, documentNo: voucher.document_no,
          companyId, location_label: charge.farmName,
          title: `Work order ${before.work_order_no} maintenance cost, ${charge.farmName ?? 'farm'}: ${charge.isoCode} ${cost}`,
          justification: remarks, costImpact: cost,
        }, tenantId, user);
      }

      const after = await this.orders.findOne(id, tenantId);
      await this.audit.log({
        tenantId, companyId: companyId || undefined, userId: user?.userId, action: 'STATUS_CHANGE', entityName: 'logistics_work_order',
        entityId: id, oldValues: before,
        newValues: { ...after, vehicle_status: 'AVAILABLE', voucher: voucher ? { ...voucher, amount: cost } : null },
      });
      return after;
    });
  }

  /**
   * Where a cost above zero is charged: the truck's home farm, the maintenance expense and paid-from accounts of
   * Logistics Settings, in the company's base currency. Refused, before anything is written, when any is missing.
   */
  private async chargeTo(vehicle: Row, companyId: string, tenantId: string) {
    if (!vehicle.home_farm_id)
      throw new BadRequestException(`${vehicle.registration_no} has no home farm to charge the maintenance cost to; set its home farm first.`);
    const S = schema.logisticsSetting;
    const [setting] = await this.db.select({
      maintenance_expense_account_id: S.maintenance_expense_account_id, paid_from_account_id: S.paid_from_account_id,
    }).from(S)
      .where(and(eq(S.tenant_id, tenantId), companyCondition(S.company_id, companyId), isNull(S.deleted_at)))
      .limit(1);
    if (!setting?.maintenance_expense_account_id || !setting.paid_from_account_id)
      throw new BadRequestException(
        'Set the maintenance expense account and the paid-from account in Logistics Settings before completing a work order with a cost.',
      );
    const currency = await this.costs.baseCurrency(companyId, tenantId, "Set the company's base currency before completing a work order with a cost.");
    const L = schema.locationMaster;
    const [farm] = await this.db.select({ location_name: L.location_name }).from(L)
      .where(and(eq(L.location_id, vehicle.home_farm_id), eq(L.tenant_id, tenantId))).limit(1);
    return {
      expenseAccountId: setting.maintenance_expense_account_id, paymentAccountId: setting.paid_from_account_id,
      isoCode: currency.iso_code, farmName: (farm?.location_name ?? null) as string | null,
    };
  }
}
