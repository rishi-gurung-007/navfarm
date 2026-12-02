import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { FARM_SCOPED_KEY } from './farm-scope';
import { RolesGuard } from './guards/roles.guard';
import { BatchController } from '../modules/production/batch/batch.controller';
import { SlaughterTransferController } from '../modules/production/slaughter/slaughter-transfer.controller';
import { BatchDailyDataController } from '../modules/production/batch-daily-data/batch-daily-data.controller';
import { BatchTransferController } from '../modules/production/batch/batch-transfer.controller';
import { SchedulerHeaderController } from '../modules/production/scheduler-header/scheduler-header.controller';
import { SystemSchedulerController } from '../modules/production/scheduler-header/system-scheduler.controller';
import { ApprovalController } from '../modules/production/approval/approval.controller';
import { AnimalController } from '../modules/piggery/animal/animal.controller';
import { AnimalMedicationLogController } from '../modules/piggery/animal/animal-medication-log.controller';
import { AnimalMovementLogController } from '../modules/piggery/animal-movement-log/animal-movement-log.controller';
import { BreedingController } from '../modules/piggery/breeding/breeding.controller';
import { BoarSelectionController } from '../modules/piggery/breeding/boar-selection.controller';
import { CollectionPlanController } from '../modules/piggery/breeding/collection-plan.controller';
import { SemenDisposalController } from '../modules/piggery/breeding/semen-disposal.controller';
import { SemenRequestController } from '../modules/piggery/breeding/semen-request.controller';
import { AiStationDashboardController } from '../modules/piggery/breeding/ai-station-dashboard.controller';
import { BoarConditionController } from '../modules/piggery/boar-condition/boar-condition.controller';
import { GiltSelectionController } from '../modules/piggery/gilt-selection/gilt-selection.controller';
import { PiggeryAnalyticsController } from '../modules/piggery/analytics/piggery-analytics.controller';
import { FarrowingReportController } from '../modules/piggery/reports/farrowing-report.controller';
import { MonthlyOpsController } from '../modules/piggery/reports/monthly-ops.controller';
import { GoodsReceiptController } from '../modules/inventory/goods-receipt/goods-receipt.controller';
import { QcInspectionController } from '../modules/inventory/qc-inspection/qc-inspection.controller';
import { StockAdjustmentController } from '../modules/inventory/stock-adjustment/stock-adjustment.controller';
import { MillOutputController } from '../modules/inventory/mill-output/mill-output.controller';
import { StockTransferController } from '../modules/inventory/stock-transfer/stock-transfer.controller';
import { InventoryLedgerController } from '../modules/inventory/inventory-ledger/inventory-ledger.controller';
import { FeedForecastController } from '../modules/inventory/feed-forecast/feed-forecast.controller';
import { FeedAlertController } from '../modules/inventory/feed-alert/feed-alert.controller';
import { AlertController } from '../modules/production/alert/alert.controller';
import { MilkController } from '../modules/production/milk/milk.controller';
import { QcController } from '../modules/production/qc/qc.controller';
import { QrCodeController } from '../modules/production/qr-code/qr-code.controller';
import { BioAssetLedgerController } from '../modules/inventory/bio-asset-ledger/bio-asset-ledger.controller';
import { FinancialReportsController } from '../modules/finance/financial-reports/financial-reports.controller';
import { BreedController } from '../modules/master-data/breed/breed.controller';
import { RequisitionController } from '../modules/procurement/requisition/requisition.controller';
import { FeedRequisitionController } from '../modules/procurement/feed-requisition/feed-requisition.controller';
import { ResourceLedgerController } from '../modules/production/resource-ledger/resource-ledger.controller';
import { FeedStockCountController } from '../modules/inventory/feed-stock-count/feed-stock-count.controller';
import { FeedSettingsController } from '../modules/inventory/feed-settings/feed-settings.controller';
import { AlertRuleController } from '../modules/system/alert-rule/alert-rule.controller';
import { LocationController } from '../modules/master-data/location/location.controller';
import { ShedController } from '../modules/master-data/shed/shed.controller';
import { WarehouseController } from '../modules/master-data/warehouse/warehouse.controller';
import { BinDietAssignmentController } from '../modules/master-data/bin-diet-assignment/bin-diet-assignment.controller';
import { BreedLifecycleStageController } from '../modules/master-data/breed/breed-lifecycle-stage.controller';
import { FarmController } from '../modules/master-data/farm/farm.controller';
import { LogisticsTripController } from '../modules/logistics/logistics-trip.controller';
import { WorkOrderController } from '../modules/logistics/work-order.controller';
import { LogisticsRateApprovalController } from '../modules/logistics/logistics-rate-approval.controller';
import { LogisticsCostController, LogisticsVoucherController } from '../modules/logistics/logistics-cost.controller';
import { WorkOrderCompletionController } from '../modules/logistics/work-order-completion.controller';
import { LogisticsAlertController } from '../modules/logistics/logistics-alert.controller';
import { LogisticsReportController } from '../modules/logistics/logistics-report.controller';
import { BudgetController } from '../modules/piggery/budget/budget.controller';
import { FaConversionController } from '../modules/piggery/animal/fa-conversion/fa-conversion.controller';
import { KillSheetsController } from '../modules/production/kill-sheets/kill-sheets.controller';

/**
 * Farm scope is opt-in per controller, and a controller that forgets it reads
 * every farm's records — the failure the 14 September audit found in all of
 * these. Every controller under apps/api/src/modules must be either marked
 * or named here as exempt with the reason, so a new one cannot slip in
 * unscoped.
 *
 * C3 (2026-09-15): the walk used to cover only production/piggery/inventory,
 * so finance/*, system/*, core/* and most of master-data/* were never
 * classified — that is how /financial-reports/herd-analytics shipped
 * unscoped and undetected. The walk now covers every controller under
 * modules/.
 *
 * M9 (2026-09-15): a controller could carry @FarmScoped() metadata without
 * actually mounting RolesGuard (e.g. a copy-pasted decorator with the guard
 * accidentally dropped), and the old spec only checked the metadata flag.
 * Every SCOPED controller is now also asserted to have RolesGuard in its
 * @UseGuards list via Nest's own GUARDS_METADATA.
 */
const SCOPED = {
  BatchController,
  SlaughterTransferController,
  BatchDailyDataController,
  BatchTransferController,
  SchedulerHeaderController,
  SystemSchedulerController,
  ApprovalController,
  AnimalController,
  AnimalMedicationLogController,
  AnimalMovementLogController,
  BreedingController,
  BoarSelectionController,
  CollectionPlanController,
  SemenDisposalController,
  SemenRequestController,
  AiStationDashboardController,
  BoarConditionController,
  GiltSelectionController,
  PiggeryAnalyticsController,
  FarrowingReportController,
  MonthlyOpsController,
  GoodsReceiptController,
  QcInspectionController,
  StockAdjustmentController,
  StockTransferController,
  MillOutputController,
  InventoryLedgerController,
  FeedForecastController,
  FeedAlertController,
  AlertController,
  MilkController,
  QcController,
  QrCodeController,
  BioAssetLedgerController,
  FinancialReportsController,
  BreedController,
  RequisitionController,
  FeedRequisitionController,
  ResourceLedgerController,
  FeedStockCountController,
  FeedSettingsController,
  AlertRuleController,
  LocationController,
  ShedController,
  WarehouseController,
  BinDietAssignmentController,
  BreedLifecycleStageController,
  FarmController,
  LogisticsTripController,
  WorkOrderController,
  LogisticsRateApprovalController,
  LogisticsCostController,
  LogisticsVoucherController,
  WorkOrderCompletionController,
  LogisticsAlertController,
  LogisticsReportController,
  BudgetController,
  FaConversionController,
  KillSheetsController,
};

const EXEMPT: Record<string, string> = {
  // production
  'production/parameter/parameter.controller.ts':
    'Master data, not farm-specific.',
  'production/qc-parameter/qc-parameter.controller.ts':
    'Master data, not farm-specific.',
  'production/stage/stage.controller.ts': 'Master data, not farm-specific.',

  // piggery / master-data breed family
  'master-data/breed/species.controller.ts': 'Master data, not farm-specific.',

  // master-data — not farm-scoped by decision (records are shared across a company's farms)
  'master-data/activity/activity.controller.ts':
    'Master data, not farm-specific.',
  'master-data/customer/customer.controller.ts':
    'Master data, not farm-specific.',
  'master-data/disease/disease.controller.ts':
    'Master data, not farm-specific.',
  'master-data/feed-formula/feed-formula.controller.ts':
    'Master data, not farm-specific.',
  'master-data/item-attribute/item-attribute.controller.ts':
    'Master data, not farm-specific.',
  'master-data/item-qc-spec/item-qc-spec.controller.ts':
    'Master data (the checks on an item), not farm-specific.',
  'master-data/item-category/item-category.controller.ts':
    'Master data, not farm-specific.',
  'master-data/item-template/item-template.controller.ts':
    'Master data, not farm-specific.',
  'master-data/item-type/item-type.controller.ts':
    'Master data, not farm-specific.',
  'master-data/item/item.controller.ts': 'Master data, not farm-specific.',
  'inventory/inventory-setup/inventory-setup.controller.ts':
    'Company-level inventory setup, not farm-specific.',
  'master-data/kpi-metric/kpi-metric.controller.ts':
    'Master data, not farm-specific.',
  'master-data/location-type/location-type.controller.ts':
    'Master data, not farm-specific.',
  'logistics/logistics-master.controller.ts':
    "Company masters (Logistics: vehicles, drivers, zones, routes, rates, service plans, settings); not a farm's.",
  'logistics/road-distance.controller.ts':
    'Measures the distance between two points on a company route, and lists the route\'s own marks; reads no farm data and writes nothing.',
  'master-data/accounting-period/accounting-period.controller.ts':
    "Company master (Accounting Period Master); periods are company-wide, not a farm's.",
  'master-data/no-series/no-series.controller.ts':
    'Master data, not farm-specific.',
  'master-data/reason/reason.controller.ts': 'Master data, not farm-specific.',
  'master-data/breeding-line/breeding-line-setup.controller.ts':
    "Company-level AI Station master (the rules of a breeding line), like the reason and breed masters; not a farm's.",
  'master-data/breeding-line/bcs-scale.controller.ts':
    "Company-level AI Station master (the body condition scale of a breeding line, SOP 21); not a farm's.",
  'master-data/breeding-line/genetic-level-band.controller.ts':
    "Company-level AI Station master (the genetic levels of a breeding line, as bands of TSI); not a farm's.",
  'master-data/breeding-line/gilt-class-rule.controller.ts':
    "Company-level master (the class a gilt takes from her dam's and sire's lines, BBP-2); not a farm's.",
  'master-data/reporting-period/reporting-period.controller.ts':
    "Company master (Reporting Period Master, D20); periods are company-wide, not a farm's.",
  'master-data/resource/resource.controller.ts':
    'Master data, not farm-specific.',
  'master-data/supplier/supplier.controller.ts':
    'Master data, not farm-specific.',
  'master-data/uom/uom.controller.ts': 'Master data, not farm-specific.',

  // core — identity and tenant administration
  'core/auth/auth.controller.ts':
    'Authentication flows (login, tokens), not farm records.',
  'core/company/company.controller.ts':
    'Tenant/company administration, not farm records.',
  'core/operational-area/operational-area.controller.ts':
    "Operational area master — a line of business across all of a company's farms, never a farm (operational_area_master.farm_id is never read for access).",
  'core/role/role.controller.ts':
    'Identity and tenant administration, not farm records.',
  'core/tenant/tenant.controller.ts':
    'Tenant administration, system-admin only, not farm records.',
  'core/user-company/user-company.controller.ts':
    'Identity and tenant administration (user-company assignment), not farm records.',
  'core/user/user.controller.ts':
    'Identity and tenant administration, not farm records.',

  // finance — company-level by decision (2026-09-14): finance is not farm-scoped.
  // financial-reports is the one exception, because it aggregates farm-specific
  // animal/batch data alongside company-level ledgers — it is SCOPED above.
  'finance/cost-center/cost-center.controller.ts':
    'Company-level finance master; finance is not farm-scoped (decided 2026-09-14).',
  'finance/gl-account/gl-account.controller.ts':
    'Company-level finance master; finance is not farm-scoped (decided 2026-09-14).',
  'finance/bio-costing/bio-costing-run.controller.ts':
    "Company-level finance posting (bio-asset costing runs), like journals; not a farm's.",
  'finance/bio-costing/bio-costing-animal.controller.ts':
    "Company-level finance setup (an animal's residual, and dating animals' costing start), like the GL mappings it sits beside; not a farm's.",
  'finance/bio-costing/bio-costing-item.controller.ts':
    "Company-level finance setup (a biological item's fair-value rates, the item-level home of a costing profile's), like the GL mappings; not a farm's.",
  'finance/gl-posting-group/gl-posting-group.controller.ts':
    'Company-level finance master; finance is not farm-scoped (decided 2026-09-14).',
  'finance/gl-mapping/gl-mapping.controller.ts':
    'Company-level finance master; finance is not farm-scoped (decided 2026-09-14).',
  'finance/journal/journal.controller.ts':
    'Company-level finance ledger; finance is not farm-scoped (decided 2026-09-14).',
  'finance/expense/expense.controller.ts':
    'Company-level finance expense documents; finance is not farm-scoped (decided 2026-09-14).',

  // system — tenant/system administration and reference data
  'inventory/feed-scheduler/feed-scheduler.controller.ts':
    'Admin-only test trigger and run log for the feed scheduler; jobs run each farm as system work, like the timer.',
  'system/audit-log/audit-log.controller.ts':
    'Tenant-wide audit trail across every module, not a farm record.',
  'system/costing-method/costing-method.controller.ts':
    'System-admin-only reference master data, not farm records.',
  'system/country/country.controller.ts':
    'System-admin-only reference master data, not farm records.',
  'system/currency/currency.controller.ts':
    'System reference master data, not farm records.',
  'system/language/language.controller.ts':
    'System-admin-only reference master data, not farm records.',
  'system/notification/notification.controller.ts':
    'Per-user notifications, not farm records.',
  'system/number-series/number-series.controller.ts':
    'Tenant-level document numbering configuration, not farm records.',
  'system/plan/plan.controller.ts':
    'System-admin-only subscription plan master data, not farm records.',
  'system/setup-wizard/setup-wizard.controller.ts':
    'Tenant setup/onboarding flow, not farm records.',
  'system/timezone/timezone.controller.ts':
    'System-admin-only reference master data, not farm records.',
};

const MODULES = join(__dirname, '../modules');

function controllerFiles(): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith('.controller.ts'))
        found.push(relative(MODULES, full));
    }
  };
  walk(MODULES);
  return found.sort();
}

describe('Farm scope coverage', () => {
  it.each(Object.entries(SCOPED))('%s is farm-scoped', (_name, controller) => {
    expect(Reflect.getMetadata(FARM_SCOPED_KEY, controller)).toBe(true);
  });

  // M9: metadata alone proves nothing if the guard that enforces the scope
  // isn't mounted. A @FarmScoped() controller without RolesGuard would still
  // pass the metadata check while reading every farm's records.
  it.each(Object.entries(SCOPED))(
    '%s mounts RolesGuard',
    (_name, controller) => {
      const guards: unknown[] =
        Reflect.getMetadata(GUARDS_METADATA, controller) || [];
      expect(guards).toContain(RolesGuard);
    },
  );

  it('classifies every controller under modules/ as scoped or exempt', () => {
    const scopedClassNames = new Set(Object.keys(SCOPED));
    const unclassified = controllerFiles().filter((file) => {
      if (EXEMPT[file]) return false;
      const source = readFileSync(join(MODULES, file), 'utf8');
      const className = /export class (\w+)/.exec(source)?.[1];
      return !className || !scopedClassNames.has(className);
    });
    expect(unclassified).toEqual([]);
  });
});
