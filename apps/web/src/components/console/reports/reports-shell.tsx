'use client';

import { useState } from 'react';
import { getStoredUser, hasPermission } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { PageHeader } from '@/components/ui/PageHeader';
import { ConsolePage } from '@/components/ui/console-page';
import { ShieldAlert } from 'lucide-react';
import FarrowingReportPanel from './farrowing-report-panel';
import MonthlyOpsPanel from './monthly-ops-panel';
import LogisticsReportPanel from './logistics/logistics-report-panel';
import { DOCUMENT_EXPIRY_REPORT } from './logistics/document-expiry.report';
import { TRIP_REGISTER_REPORT } from './logistics/trip-register.report';
import { ESTIMATE_VS_ACTUAL_REPORT } from './logistics/estimate-vs-actual.report';
import { COST_PER_FARM_REPORT } from './logistics/cost-per-farm.report';
import { VEHICLE_UTILISATION_REPORT } from './logistics/vehicle-utilisation.report';
import { MAINTENANCE_DUE_REPORT } from './logistics/maintenance-due.report';
import type { ReportDef } from './logistics/report-types';

/**
 * The operational reports (Triple-C_reports COMMENTS.xlsx), one entry per report, each with its own view
 * permission (REPORTS / <key>). Exported so the sidebar builds its flyout from the same list, as Voucher does.
 */
export const REPORT_SECTIONS = [
  {
    key: 'FARROWING',
    href: '/reports/farrowing',
    labelKey: 'rptFarrowingReport',
    descriptionKey: 'rptFarrowingDescription',
  },
  {
    key: 'MONTHLY_OPS',
    href: '/reports/monthly-ops',
    labelKey: 'rptMonthlyOps',
    descriptionKey: 'rptMonthlyOpsDescription',
  },
  // Logistics Phase 7: one entry per logistics report, each drawn by LogisticsReportPanel from its definition.
  {
    key: 'LOGISTICS_TRIP_REGISTER',
    href: '/reports/logistics-trip-register',
    labelKey: 'lgrTripRegister',
    descriptionKey: 'lgrTripRegisterDescription',
  },
  {
    key: 'LOGISTICS_ESTIMATE_VS_ACTUAL',
    href: '/reports/logistics-estimate-vs-actual',
    labelKey: 'lgrEstimateVsActual',
    descriptionKey: 'lgrEstimateVsActualDescription',
  },
  {
    key: 'LOGISTICS_COST_PER_FARM',
    href: '/reports/logistics-cost-per-farm',
    labelKey: 'lgrCostPerFarm',
    descriptionKey: 'lgrCostPerFarmDescription',
  },
  {
    key: 'LOGISTICS_VEHICLE_UTILISATION',
    href: '/reports/logistics-vehicle-utilisation',
    labelKey: 'lgrVehicleUtilisation',
    descriptionKey: 'lgrVehicleUtilisationDescription',
  },
  {
    key: 'LOGISTICS_MAINTENANCE_DUE',
    href: '/reports/logistics-maintenance-due',
    labelKey: 'lgrMaintenanceDue',
    descriptionKey: 'lgrMaintenanceDueDescription',
  },
  {
    key: 'LOGISTICS_DOCUMENT_EXPIRY',
    href: '/reports/logistics-document-expiry',
    labelKey: 'lgrDocumentExpiry',
    descriptionKey: 'lgrDocumentExpiryDescription',
  },
] as const;

export type ReportKey = (typeof REPORT_SECTIONS)[number]['key'];

/** The logistics reports' definitions by key; a key listed here is drawn by the shared panel. */
const LOGISTICS_REPORTS: Partial<Record<ReportKey, ReportDef<any>>> = {
  LOGISTICS_TRIP_REGISTER: TRIP_REGISTER_REPORT,
  LOGISTICS_ESTIMATE_VS_ACTUAL: ESTIMATE_VS_ACTUAL_REPORT,
  LOGISTICS_COST_PER_FARM: COST_PER_FARM_REPORT,
  LOGISTICS_VEHICLE_UTILISATION: VEHICLE_UTILISATION_REPORT,
  LOGISTICS_MAINTENANCE_DUE: MAINTENANCE_DUE_REPORT,
  LOGISTICS_DOCUMENT_EXPIRY: DOCUMENT_EXPIRY_REPORT,
};

export function ReportPage({ reportKey }: { reportKey: ReportKey }) {
  const { t } = useLanguage();
  const [user] = useState(() => getStoredUser());
  const section =
    REPORT_SECTIONS.find((s) => s.key === reportKey) || REPORT_SECTIONS[0];

  const mayView = Boolean(
    user && hasPermission(user, 'REPORTS', section.key, 'can_view'),
  );

  if (!user) return null;
  if (!mayView) {
    return (
      <ConsolePage size="narrow">
        <PageHeader title={t(section.labelKey)} sticky={false} />
        <div
          className="flex items-center gap-3 rounded-[var(--radius-lg)] border p-5"
          style={{
            borderColor: 'var(--warning)',
            backgroundColor: 'var(--warning-muted)',
            color: 'var(--warning)',
          }}
        >
          <ShieldAlert className="h-5 w-5 shrink-0" />
          <p className="text-sm font-semibold">
            {t('accessDeniedContactAdmin')}
          </p>
        </div>
      </ConsolePage>
    );
  }
  return (
    <ConsolePage>
      <PageHeader
        title={t(section.labelKey)}
        description={t(section.descriptionKey)}
      />
      {LOGISTICS_REPORTS[section.key] ? (
        <LogisticsReportPanel def={LOGISTICS_REPORTS[section.key]!} />
      ) : section.key === 'MONTHLY_OPS' ? (
        <MonthlyOpsPanel />
      ) : (
        <FarrowingReportPanel />
      )}
    </ConsolePage>
  );
}
