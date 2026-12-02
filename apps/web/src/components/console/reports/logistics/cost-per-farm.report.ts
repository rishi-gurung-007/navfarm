import { api } from '@/services/api-client';
import { NA } from '@/utils/na';
import type { TranslationKeys } from '@/utils/translations';
import { COST_TYPES } from '@/modules/logistics/trip-shared';
import { en, type FilterOption, type ReportDef, words } from './report-types';
import { money } from './trip-register.report';

/**
 * One row as GET /reports/logistics/cost-per-farm returns it (cost-per-farm.metrics.ts): each farm's cost-type rows
 * (`TYPE`, cost only) followed by its subtotal (`FARM`), which alone carries the farm's trips and weight.
 */
export type CostPerFarmRow = {
  kind: 'TYPE' | 'FARM';
  farm_id: string | null;
  /** "No farm" for the part of a trip that goes to a place that is no farm. */
  farm_name: string;
  /** Null on a subtotal row. */
  cost_type: string | null;
  amount: number | null;
  /** From costs not yet submitted (split by farm share), so it may still change. */
  draft: boolean;
  trips: number | null;
  weight_kg: number | null;
};

/** The cost screen's order and names of the cost types (trip-costs-panel.tsx). */
const typeOrder = (t: string) => {
  const i = (COST_TYPES as readonly string[]).indexOf(t);
  return i < 0 ? COST_TYPES.length : i;
};
const typeName = (t: string) =>
  (COST_TYPES as readonly string[]).includes(t)
    ? en(`tcType_${t}` as TranslationKeys)
    : words(t);
const kg = (n: number | null) =>
  n === null ? NA : n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const isFarm = (r: CostPerFarmRow) => r.kind === 'FARM';

/** The farms of the active company, for the Farm filter; none when the list cannot be read. */
async function farms({
  company,
}: {
  company: string;
}): Promise<FilterOption[]> {
  try {
    const res: any = await api.get(
      '/location?locationType=FARM&rootOnly=true&isActive=true&limit=100',
    );
    const list: any[] = Array.isArray(res) ? res : (res?.data ?? []);
    return list
      .filter((f) => !company || !f.company_id || f.company_id === company)
      .map((f) => ({
        value: String(f.location_id),
        label: String(f.location_name ?? ''),
      }));
  } catch {
    return [];
  }
}

/**
 * Logistics report 4 (spec): each trip's actual cost per destination farm and cost type. Submitted trips show the
 * vouchers Finance has; the rest are split by farm share and marked Draft. Trips and weight are on the farm's subtotal
 * row only, so neither the totals nor a sum in Excel counts them twice.
 */
export const COST_PER_FARM_REPORT: ReportDef<CostPerFarmRow> = {
  reportKey: 'LOGISTICS_COST_PER_FARM',
  endpoint: '/reports/logistics/cost-per-farm',
  titleKey: 'lgrCostPerFarm',
  fileName: 'cost-per-farm',
  filters: [
    { name: 'from', labelKey: 'rptDateFrom', kind: 'date', required: true },
    { name: 'to', labelKey: 'rptDateTo', kind: 'date', required: true },
    { name: 'farmId', labelKey: 'lgrFarm', kind: 'select', options: farms },
    {
      name: 'costType',
      labelKey: 'lgrCostType',
      kind: 'select',
      options: () => COST_TYPES.map((c) => ({ value: c, label: typeName(c) })),
    },
  ],
  totals: [
    { key: 'amount', labelKey: 'lgrActualCost', money: true },
    { key: 'trips', labelKey: 'lgrTotalTrips' },
    { key: 'weight_kg', labelKey: 'lgrWeightShipped', unit: 'kg' },
  ],
  totalsNoteKey: 'lgrCpfTotalsNote',
  leftOutNoteKey: 'lgrCpfLeftOutNote',
  strongRow: isFarm,
  columns: [
    {
      key: 'farm_name',
      labelKey: 'lgrFarm',
      cell: (r) => r.farm_name || NA,
      excel: (r) => r.farm_name || null,
    },
    {
      key: 'cost_type',
      labelKey: 'lgrCostType',
      cell: (r) =>
        isFarm(r)
          ? en('lgrFarmTotal')
          : r.cost_type
            ? typeName(r.cost_type)
            : NA,
      excel: (r) =>
        isFarm(r)
          ? en('lgrFarmTotal')
          : r.cost_type
            ? typeName(r.cost_type)
            : null,
    },
    {
      key: 'amount',
      labelKey: 'lgrActualCost',
      num: true,
      money: true,
      cell: (r) => money(r.amount),
      hint: (r) => (r.draft && r.amount !== null ? 'Draft' : null),
      excel: (r) => r.amount,
    },
    {
      key: 'trips',
      labelKey: 'lgrTotalTrips',
      num: true,
      // A cost-type row has no trips of its own: they are on the farm's subtotal.
      cell: (r) => (isFarm(r) ? String(r.trips ?? NA) : ''),
      excel: (r) => (isFarm(r) ? r.trips : null),
    },
    {
      key: 'weight_kg',
      labelKey: 'lgrWeightShipped',
      num: true,
      cell: (r) => (isFarm(r) ? kg(r.weight_kg) : ''),
      excel: (r) => (isFarm(r) ? r.weight_kg : null),
    },
    {
      key: 'costs',
      labelKey: 'lgrCosts',
      cell: (r) => (r.draft ? 'Draft' : 'Submitted'),
      excel: (r) => (r.draft ? 'Draft' : 'Submitted'),
    },
  ],
  charts: [
    {
      key: 'per_farm',
      titleKey: 'lgrChartCostPerFarm',
      kind: 'bar',
      series: (rows) =>
        rows
          .filter(isFarm)
          .map((r) => ({ label: r.farm_name || NA, value: r.amount })),
    },
    {
      key: 'by_type',
      titleKey: 'lgrChartCostByType',
      kind: 'bar',
      series: (rows) => {
        const byType = new Map<string, number | null>();
        for (const r of rows) {
          if (isFarm(r) || !r.cost_type) continue;
          const seen = byType.get(r.cost_type) ?? null;
          byType.set(
            r.cost_type,
            r.amount === null
              ? seen
              : Math.round(((seen ?? 0) + r.amount) * 100) / 100,
          );
        }
        return [...byType.entries()]
          .sort(([a], [b]) => typeOrder(a) - typeOrder(b) || a.localeCompare(b))
          .map(([type, value]) => ({ label: typeName(type), value }));
      },
    },
  ],
};
