/** Logistics Phase 4 actual-cost rules, on plain values. Money is the company's base currency. */

export const COST_TYPES = ['FREIGHT', 'FUEL', 'TOLL', 'WAITING', 'LOADING', 'OTHER'] as const;
export type CostType = (typeof COST_TYPES)[number];

/** A voucher over this amount needs a second approval, from the Head of Farm. */
export const SECOND_APPROVAL_OVER = 500;

/** How far the actual cost is over (+) or under (-) the estimate, in percent; null when there is no estimate. */
export function variancePct(estimate: number | null, actual: number): number | null {
  if (!estimate) return null;
  return Math.round(((actual - estimate) / estimate) * 10000) / 100;
}

export function needsVarianceReason(pct: number | null, limitPct: number): boolean {
  return pct !== null && Math.abs(pct) > limitPct;
}
