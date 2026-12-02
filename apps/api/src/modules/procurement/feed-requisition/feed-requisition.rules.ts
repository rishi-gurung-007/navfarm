/**
 * Feed requisition rules — pure, no database (Feed Forecast Plan B).
 *
 * Every number on a drafted feed requisition line comes from here, so the
 * workbook's own figures can be pinned in a unit test:
 * - Recommended quantity: the forecast's shortfall (Plan R, Q3) — the
 *   largest deficit below the silo's low level through the window after
 *   confirmed incoming — then `CEILING(…, 3000)`; with no low level and
 *   nothing incoming that is the Worked Example's `MAX(0, requirement −
 *   opening)` (columns G–H). Engine Step 8 "Bulk rounding defaults to 3000 KG
 *   per compartment … Bagged rounds to 50 KG". Silo free capacity is not
 *   applied (Q9 of Plan B).
 * - Delivery date (Requisition §1 row 29): the first projected shortage date,
 *   or the planning date once that has passed; `to` when nothing is short in
 *   the window. A farm that edits it away from the drafted date must give
 *   remarks (deliveryDateNeedsRemarks), the same checkpoint 18 treats a
 *   quantity deviation.
 * - Capacity warning (Engine Step 8): the order plus the day's opening
 *   compared against the silo's own `silo_capacity_kg` — always canonical KG,
 *   never converted here — flagged, never capped (checkpoint 17 is the truck
 *   target's rule, not this one's).
 * - System Balance and the low-level test (Ruling I4): the ledger as it stands
 *   now, the figure FEED_BELOW_L1 alerts on, handed in by the service as
 *   `currentBalanceKg`. The forecast's own `balanceKg` is the start of the
 *   planning day and so leaves out feed already posted today (VIL100/SILO-004
 *   read 2,700 against a ledger of 2,684) — a requisition that called a silo
 *   fine while the alert called it low would be the two disagreeing about one
 *   number.
 *
 * Plan R changes Plan B's drafts on purpose (Ruling I4): the need is the
 * shortfall to the low level with booked transfers counted, not requirement −
 * opening; the line is dated Required On, not the run-down; and because the
 * first shortage date is the first day demand cannot be met, distinct from
 * D19's earlier low-level run-down. None of
 * it moves the Worked Example: no low level and nothing incoming, so R1 still
 * drafts 6,000 kg and R2 9,000 kg.
 * - Bag count: Requisition §1 row 23, quantity ÷ bag size (default 50).
 * - Remarks: checkpoint 18, more than 20 % from the recommendation.
 * - Submission cycle: checkpoint 22 — produced on the farm's production
 *   weekday (default Sunday), due the day before (Q4).
 * - Priority: Requisition §1 row 34 — CRITICAL_FIRST_PRIORITY only for a
 *   silo at or below its single low level; otherwise from the shortage date
 *   ("Below 3 days = first priority. Below 7 days = warning", Engine §4 row
 *   55), which we map to CRITICAL and WARNING because the workbook reserves
 *   first priority for the low level ("not a second low threshold").
 *
 * Date arithmetic (ruling L12) is the engine's own `addDays`/`diffDays` —
 * re-exported here as `addDaysIso`/`diffDaysIso` rather than copied, so a
 * calendar bug can only exist in one place.
 */
import {
  addDays,
  dayShort,
  diffDays,
  todayLocal,
  type BatchPk,
  type DailyForecastRow,
  type ForecastSource,
} from '../../inventory/feed-forecast/feed-forecast.engine';

export type FeedType = 'BULK' | 'BAGGED';
export type Priority =
  'CRITICAL_FIRST_PRIORITY' | 'CRITICAL' | 'WARNING' | 'INFO';

export interface FarmFeedSettings {
  bulkMultipleKg: number;
  bagSizeKg: number;
  truckTargetKg: number;
  productionWeekday: number;
  /** TDD Engine Step 8 / Dashboard row 60: added to every silo-item shortfall. */
  safetyStockKg: number;
}

export const DEFAULT_FEED_SETTINGS: FarmFeedSettings = {
  bulkMultipleKg: 3000,
  bagSizeKg: 50,
  truckTargetKg: 30000,
  productionWeekday: 0,
  safetyStockKg: 0,
};

/** Checkpoint 18: "deviates more than 20 percent from Recommended Qty". */
export const DEVIATION_LIMIT = 0.2;

export interface DestinationInfo {
  locationId: string;
  locationType: 'SILO' | 'STORE';
  feedInBags: boolean | null;
  lowLevelKg: number | null;
  /** silo_capacity_kg — always canonical KG (the service converts TON on write); null when not set. Engine Step 8. */
  capacityKg: number | null;
}

export interface DraftLine {
  key: string;
  destinationLocationId: string;
  sourceType: 'SILO' | 'STORE';
  sourceCode: string;
  itemId: string;
  itemName: string;
  feedType: FeedType;
  isNextDiet: boolean;
  daysBeforeDietChange: number | null;
  lifecycleRefId: string | null;
  systemBalanceKg: number;
  dailyRequirementKg: number;
  daysRemaining: number | null;
  firstShortageDate: string | null;
  unroundedNeedKg: number;
  recommendedQtyKg: number;
  bagCount: number | null;
  /** Req. row 29: the first projected shortage date, clamped to the planning date; `to` when nothing is short. */
  recommendedDeliveryDate: string;
  proposedDeliveryDate: string;
  /** Engine Step 8: the order plus the day's opening would exceed the silo's capacity. A warning, never a cap. */
  exceedsSiloCapacity: boolean;
  /** What the capacity warning was computed from, kept so a rerun can re-test it against a quantity the farm kept. */
  capacityKg: number | null;
  deliveryDayOpeningKg: number;
  belowLowLevel: boolean;
  needsSiloChangeover: boolean;
}

export const addDaysIso = addDays;
export const diffDaysIso = diffDays;

/** Kilograms to three decimals — the precision the ledger stores quantities in. */
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** A requisition line is one destination and one item ("lines per silo and item", spec Plan B). */
export function lineKey(destinationLocationId: string, itemId: string): string {
  return `${destinationLocationId}|${itemId}`;
}

/** One saved-run line as the requisition reads it: one batch, one day, one silo and item. */
export interface RunEvidenceRow {
  forecast_date: string;
  opening_stock_kg: string | number | null;
  daily_demand_kg: string | number | null;
  shortage_date: string | null;
  /** The run line's provenance: its lifecycleId is the breed lifecycle row that set the day's feed. */
  provenance_snapshot?: unknown;
}

/**
 * Rishi, 30 Oct: a requisition drafted from a saved calculation carries the
 * forecast figures that run held for each silo and item, read the way the
 * forecast's own draft reads them (draftLines above). Balance and use are those
 * of the line's first day in the run — the planning date, or the day a next
 * diet starts; the use is every batch on that silo and item that day.
 */
export function runLineEvidence(rows: RunEvidenceRow[], planningDate: string) {
  const dates = [...new Set(rows.map((r) => r.forecast_date))].sort();
  const firstDate = dates[0] ?? planningDate;
  const firstDay = rows.filter((r) => r.forecast_date === firstDate);
  const systemBalanceKg = Math.max(
    0,
    round3(Number(firstDay[0]?.opening_stock_kg ?? 0)),
  );
  const dailyRequirementKg = round3(
    firstDay.reduce((sum, r) => sum + Number(r.daily_demand_kg ?? 0), 0),
  );
  const isNextDiet = firstDate > planningDate;
  // As draftLines: the lifecycle row of the first day's demand.
  const lifecycleOf = (r: RunEvidenceRow) => {
    const p = r.provenance_snapshot as
      { lifecycleId?: unknown } | null | undefined;
    return typeof p?.lifecycleId === 'string' && p.lifecycleId
      ? p.lifecycleId
      : null;
  };
  return {
    lifecycleRefId:
      firstDay.map(lifecycleOf).find((id): id is string => !!id) ?? null,
    systemBalanceKg,
    dailyRequirementKg,
    // D1: one decimal; nothing to divide by when the line uses nothing that day.
    daysRemaining:
      dailyRequirementKg > 0
        ? Math.round((systemBalanceKg / dailyRequirementKg) * 10) / 10
        : null,
    firstShortageDate:
      rows
        .map((r) => r.shortage_date)
        .filter((d): d is string => !!d)
        .sort()[0] ?? null,
    isNextDiet,
    daysBeforeDietChange: isNextDiet
      ? diffDaysIso(planningDate, firstDate)
      : null,
  };
}

/** Requisition §1 row 15: Feed Type from Location Master. Nothing is recorded today, so a silo is bulk, a store bags (Q10). */
export function feedTypeOf(
  dest: Pick<DestinationInfo, 'locationType' | 'feedInBags'>,
  itemForm?: FeedType | null,
): FeedType {
  // Rishi 12 Oct: the item's own Bulk/Bagged (item_master.feed_form, else its type code) is what is rounded and counted.
  if (itemForm) return itemForm;
  if (dest.feedInBags === true) return 'BAGGED';
  if (dest.feedInBags === false) return 'BULK';
  return dest.locationType === 'STORE' ? 'BAGGED' : 'BULK';
}

export function roundOrderKg(
  needKg: number,
  feedType: FeedType,
  s: FarmFeedSettings,
): number {
  if (needKg <= 0) return 0;
  const multiple = feedType === 'BULK' ? s.bulkMultipleKg : s.bagSizeKg;
  // Rounded to 1e-6 before the ceiling so 3000.0000000004 kg does not become two compartments.
  return Math.ceil(Math.round((needKg / multiple) * 1e6) / 1e6) * multiple;
}

export function bagCountFor(
  kg: number,
  feedType: FeedType,
  s: FarmFeedSettings,
): number | null {
  if (feedType !== 'BAGGED') return null;
  return Math.ceil(Math.round((kg / s.bagSizeKg) * 1e6) / 1e6);
}

export function deviationNeedsRemarks(
  recommendedKg: number | null,
  requestedKg: number,
): boolean {
  if (recommendedKg === null) return false; // a manual line has nothing to deviate from
  if (recommendedKg <= 0) return requestedKg > 0;
  return (
    Math.abs(requestedKg - recommendedKg) / recommendedKg >
    DEVIATION_LIMIT + 1e-9
  );
}

export function productionCycle(
  planningDate: string,
  productionWeekday: number,
): { productionDate: string; submissionDeadline: string } {
  const weekday = new Date(`${planningDate}T00:00:00Z`).getUTCDay();
  // Strictly after the planning date: a request made on production day itself is for the next cycle.
  const ahead = (productionWeekday - weekday + 7) % 7 || 7;
  const productionDate = addDaysIso(planningDate, ahead);
  return { productionDate, submissionDeadline: addDaysIso(productionDate, -1) };
}

/** Engine Step 8 free-capacity warning: a direct KG comparison — silo_capacity_kg is always canonical KG. */
export function exceedsCapacity(
  quantityKg: number,
  deliveryDayOpeningKg: number,
  capacityKg: number | null,
): boolean {
  return (
    capacityKg !== null && quantityKg + deliveryDayOpeningKg > capacityKg + 1e-6
  );
}

export function recommendLines(args: {
  planningDate: string;
  to: string;
  sources: ForecastSource[];
  destinations: Map<string, DestinationInfo>;
  settings: FarmFeedSettings;
  /**
   * Ruling I4: each (destination, item)'s ledger balance now, keyed by `lineKey`
   * — an item missing from a given map has none on the ledger. Without a map
   * (pure callers, tests) the forecast's start-of-day balance stands in.
   */
  currentBalanceKg?: Map<string, number>;
  /** Manual lines retain forecast evidence even when no system order is needed. */
  includeZeroNeed?: boolean;
  /** item id -> the item's own Bulk/Bagged (resolveItemFeedForm); it wins over the destination's Feed Type. */
  itemForms?: Map<string, FeedType>;
}): DraftLine[] {
  const {
    planningDate,
    to,
    sources,
    destinations,
    settings,
    currentBalanceKg,
    includeZeroNeed = false,
    itemForms,
  } = args;
  const lines: DraftLine[] = [];
  for (const s of sources) {
    // Q3 (Plan R): what an order must bring so the silo stays above its low level through `to`, incoming counted.
    // "Never offset next diet with stock of current diet" still holds because each source is one container and one item.
    const unroundedNeedKg = Math.max(0, round3(s.shortfallKg));
    if (unroundedNeedKg <= 0 && !includeZeroNeed) continue; // Engine Step 8: automatic drafts contain shortage lines only.
    const dest = destinations.get(s.locationId) ?? {
      locationId: s.locationId,
      locationType: s.sourceType,
      feedInBags: null,
      lowLevelKg: null,
      capacityKg: null,
    };
    const feedType = feedTypeOf(dest, itemForms?.get(s.itemId));
    const recommendedQtyKg = roundOrderKg(unroundedNeedKg, feedType, settings);
    const key = lineKey(s.locationId, s.itemId);
    const systemBalanceKg = currentBalanceKg
      ? Math.max(0, round3(currentBalanceKg.get(key) ?? 0))
      : s.balanceKg; // never below zero (Rishi, 12 Oct)
    // Req. row 29: derived from the earliest projected shortage; nothing short in the window → the window's end.
    // 9d D1: the shortage is looked for over the forecast's standard horizon, so it can fall past `to`; that is
    // "nothing short in the window" too — the order window stays `to`.
    const shortage =
      s.shortageDate && s.shortageDate <= to ? s.shortageDate : null;
    const recommendedDeliveryDate = shortage
      ? shortage < planningDate
        ? planningDate
        : shortage
      : to;
    // Engine Step 8 free-capacity warning: a direct KG comparison — silo_capacity_kg is always canonical KG.
    const capacityKg = dest.locationType === 'SILO' ? dest.capacityKg : null;
    const exceedsSiloCapacity = exceedsCapacity(
      recommendedQtyKg,
      s.deliveryDayOpeningKg,
      capacityKg,
    );
    lines.push({
      key,
      destinationLocationId: s.locationId,
      sourceType: s.sourceType,
      sourceCode: s.sourceCode,
      itemId: s.itemId,
      itemName: s.itemName,
      feedType,
      isNextDiet: s.isNextDiet,
      daysBeforeDietChange:
        s.isNextDiet && s.firstDemandDate
          ? diffDaysIso(planningDate, s.firstDemandDate)
          : null,
      lifecycleRefId: s.lifecycleIds[0] ?? null,
      systemBalanceKg,
      // Requisition §2 row 50 "Daily consumption for this silo": today's, or for a next diet its first day's.
      dailyRequirementKg:
        s.planningDayDemandKg > 0 ? s.planningDayDemandKg : s.firstDayDemandKg,
      daysRemaining: s.daysLeft,
      firstShortageDate: s.shortageDate ?? null,
      unroundedNeedKg,
      recommendedQtyKg,
      bagCount: bagCountFor(recommendedQtyKg, feedType, settings),
      recommendedDeliveryDate,
      proposedDeliveryDate: recommendedDeliveryDate,
      exceedsSiloCapacity,
      capacityKg,
      deliveryDayOpeningKg: s.deliveryDayOpeningKg,
      belowLowLevel:
        dest.locationType === 'SILO' &&
        dest.lowLevelKg !== null &&
        systemBalanceKg <= dest.lowLevelKg,
      needsSiloChangeover: s.noSiloHoldsItem,
    });
  }
  return lines;
}

/** Req. row 29: "Farm Manager can edit with reason" — remarks only when the farm moved the date off the forecast's. */
export function deliveryDateNeedsRemarks(line: {
  recommendedDeliveryDate: string | null;
  proposedDeliveryDate: string;
}): boolean {
  return (
    line.recommendedDeliveryDate !== null &&
    line.proposedDeliveryDate !== line.recommendedDeliveryDate
  );
}

export function requisitionPriority(
  planningDate: string,
  lines: Pick<DraftLine, 'belowLowLevel' | 'firstShortageDate'>[],
): Priority {
  if (lines.some((l) => l.belowLowLevel)) return 'CRITICAL_FIRST_PRIORITY';
  const shortages = lines
    .map((l) => l.firstShortageDate)
    .filter((d): d is string => !!d)
    .sort();
  if (!shortages.length) return 'INFO';
  const days = diffDaysIso(planningDate, shortages[0]);
  if (days < 3) return 'CRITICAL';
  if (days < 7) return 'WARNING';
  return 'INFO';
}

export interface ExistingDraftLine {
  lineId: string;
  key: string;
  quantityKg: number;
  recommendedQtyKg: number | null;
  /** requisition_line.quantity_edited (Ruling M9): the farm changed this quantity by hand. */
  quantityEdited?: boolean;
  /** requisition_line.recommended_delivery_date / proposed_delivery_date: a proposed date that differs from the drafted one was moved by the farm (Req. row 29). */
  recommendedDeliveryDate?: string | null;
  proposedDeliveryDate?: string | null;
}

export interface DraftUpsertPlan {
  insert: DraftLine[];
  update: {
    lineId: string;
    line: DraftLine;
    keepQuantity: boolean;
    priorQuantityKg: number;
    keepDeliveryDate: boolean;
    priorProposedDeliveryDate: string | null;
  }[];
  remove: string[];
  keep: string[];
}

/**
 * Req. row 29, "Farm Manager can edit with reason": a delivery date that no
 * longer matches the recommendation it was drafted with was moved by the farm,
 * and a rerun leaves it alone — the same rule wasEdited applies to a quantity.
 * A line drafted with no recommended date (written before the column existed,
 * or manual) has nothing to differ from.
 */
export function deliveryDateWasMoved(
  line: Pick<
    ExistingDraftLine,
    'recommendedDeliveryDate' | 'proposedDeliveryDate'
  >,
): boolean {
  return (
    !!line.recommendedDeliveryDate &&
    !!line.proposedDeliveryDate &&
    line.proposedDeliveryDate !== line.recommendedDeliveryDate
  );
}

/**
 * A line the farm changed. Ruling M9's flag is the record of it — a farm that
 * edits 6,000 kg to 9,000 and back to 6,000 has still made the quantity its
 * own — and a quantity that no longer matches the recommendation it was
 * drafted with (or a line drafted with none) counts as changed too, so a line
 * written before the flag existed is never overwritten either.
 */
export function wasEdited(
  line: Pick<
    ExistingDraftLine,
    'quantityKg' | 'recommendedQtyKg' | 'quantityEdited'
  >,
): boolean {
  return (
    line.quantityEdited === true ||
    line.recommendedQtyKg === null ||
    Math.abs(line.quantityKg - line.recommendedQtyKg) > 1e-6
  );
}

/**
 * Engine Step 9 on rerun: update the cycle's one AUTO_DRAFT in place. A farm's
 * own quantity is never overwritten (Requisition §1 row 24: Requested Qty is
 * "Farm Manager final … qty"), and a (destination, item) already on another
 * requisition of the cycle is not drafted twice (row 9).
 */
export function planDraftUpsert(
  existing: ExistingDraftLine[],
  covered: Set<string>,
  wanted: DraftLine[],
): DraftUpsertPlan {
  const plan: DraftUpsertPlan = {
    insert: [],
    update: [],
    remove: [],
    keep: [],
  };
  const byKey = new Map(existing.map((e) => [e.key, e]));
  const wantedKeys = new Set<string>();
  for (const line of wanted) {
    if (covered.has(line.key)) continue;
    wantedKeys.add(line.key);
    const prior = byKey.get(line.key);
    if (!prior) plan.insert.push(line);
    else
      plan.update.push({
        lineId: prior.lineId,
        line,
        keepQuantity: wasEdited(prior),
        priorQuantityKg: prior.quantityKg,
        keepDeliveryDate: deliveryDateWasMoved(prior),
        priorProposedDeliveryDate: prior.proposedDeliveryDate ?? null,
      });
  }
  for (const prior of existing) {
    if (wantedKeys.has(prior.key)) continue;
    (wasEdited(prior) ? plan.keep : plan.remove).push(prior.lineId);
  }
  return plan;
}

/** The server's calendar day — the forecast's planning-date rule itself (todayLocal), not a copy of it (L12). */
export function serverToday(now: Date = new Date()): string {
  return todayLocal(now.getTime());
}

/** Engine Step 9 "Preserve run ID". Format ours (the workbook's example RUN-GRS-20260923-001 uses a daily sequence). */
export function runKeyFor(farmCode: string, now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `RUN-${farmCode}-${serverToday(now).replace(/-/g, '')}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

export interface ApprovalLine {
  lineSeq: number;
  itemName: string;
  quantityKg: number;
  recommendedQtyKg: number | null;
  /** null on a manual line (nothing to differ from) — deliveryDateNeedsRemarks, Req. row 29. */
  recommendedDeliveryDate: string | null;
  proposedDeliveryDate: string;
  /**
   * Review finding (Important 4, Task 9): the header table (row 36) requires
   * Remarks on an item exception too, not only a 20% deviation or a moved
   * delivery date. True when the line's own exception reason (row 13,
   * description = "Exception: …") is on record — the per-line reason itself
   * is already enforced at PUT (lineChangeProblems); this is the separate
   * header-level rule the brief asks for.
   */
  itemException?: boolean;
  /** A1 (10 Oct), checkpoint 16: the line's Feed Type — a BULK line orders in the bulk multiple, a BAGGED one in bags. */
  feedType?: FeedType | null;
  /** The silo or store the line delivers to — what quantityProblems checks the capacity of. */
  destinationLocationId?: string | null;
}

const kg = (n: number) =>
  n.toLocaleString('en-US', { maximumFractionDigits: 3 });

/**
 * What stops an approval (Requisition §4 step 4). Remarks answer both the 20 %
 * deviation (checkpoint 18) and a late approval (checkpoint 22, Q5); they are
 * one field on the header (row 36), so one set of remarks covers every line.
 * The deadline day itself is still on time — only a later day is the exception.
 */
export function approvalProblems(args: {
  lines: ApprovalLine[];
  remarks: string | null | undefined;
  today: string;
  submissionDeadline: string | null;
}): string[] {
  if (!args.lines.length)
    return ['A requisition needs at least one line to be approved.'];
  if (args.remarks?.trim()) return [];
  const problems: string[] = [];
  for (const l of args.lines) {
    if (deviationNeedsRemarks(l.recommendedQtyKg, l.quantityKg)) {
      problems.push(
        `Line ${l.lineSeq} (${l.itemName}): ${kg(l.quantityKg)} kg is more than 20% off the recommended ${kg(l.recommendedQtyKg ?? 0)} kg. Add remarks to explain.`,
      );
    }
    if (deliveryDateNeedsRemarks(l)) {
      problems.push(
        `Line ${l.lineSeq} (${l.itemName}): the delivery date differs from the forecast's. Remarks are required (Requisition row 29).`,
      );
    }
    if (l.itemException) {
      problems.push(
        `Line ${l.lineSeq} (${l.itemName}): feed item differs from the lifecycle requirement (exception). Remarks are required (Requisition row 36).`,
      );
    }
  }
  if (args.submissionDeadline && args.today > args.submissionDeadline) {
    problems.push(
      `The submission deadline (${dayShort(args.submissionDeadline)}) has passed. Add remarks to explain.`,
    );
  }
  return problems;
}

/**
 * A1 (10 Oct), checkpoint 16: "Any exception requires approved reason" — a
 * bulk quantity that is not a whole number of compartments (Req. row 28, the
 * bulk order multiple). Same 1e-6 tolerance roundOrderKg uses.
 */
export function isOffBulkMultiple(
  quantityKg: number,
  bulkMultipleKg: number,
): boolean {
  if (!(bulkMultipleKg > 0)) return false;
  const compartments = Math.round((quantityKg / bulkMultipleKg) * 1e6) / 1e6;
  return Math.abs(compartments - Math.round(compartments)) > 1e-6;
}

/** One line as approvalUrgency reads it: the figures the requisition stored and its silo's low level. */
export interface UrgencyLine {
  isSilo: boolean;
  systemBalanceKg: number | null;
  lowLevelKg: number | null;
  firstShortageDate: string | null;
}

/**
 * Rishi, 2 Nov: a feed line has no priority level (only the farm's Priority No.), so the approval's urgency is
 * worked out when the requisition is submitted, by requisitionPriority's rule against that day: HIGH when a silo
 * is at or below its low level or the first shortage is under 3 days away, otherwise MEDIUM.
 */
export function approvalUrgency(
  today: string,
  lines: UrgencyLine[],
): 'HIGH' | 'MEDIUM' {
  const level = requisitionPriority(
    today,
    lines.map((l) => ({
      belowLowLevel:
        l.isSilo &&
        l.lowLevelKg !== null &&
        l.systemBalanceKg !== null &&
        l.systemBalanceKg <= l.lowLevelKg,
      firstShortageDate: l.firstShortageDate,
    })),
  );
  return level === 'CRITICAL_FIRST_PRIORITY' || level === 'CRITICAL'
    ? 'HIGH'
    : 'MEDIUM';
}

/**
 * A1 (10 Oct): the list's status filter. RELEASED lives in document_status and
 * the transfer states in fulfilment_status; everything else (the approval
 * workflow, IN_CONSOLIDATION) in requisition.status.
 */
const FULFILMENT_FILTERS = new Set([
  'TRANSFER_OPEN',
  'PARTIALLY_SHIPPED',
  'SHIPPED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
]);
export function feedListStatusFilter(status: string): {
  column: 'status' | 'document_status' | 'fulfilment_status';
  value: string;
} {
  if (status === 'RELEASED')
    return { column: 'document_status', value: status };
  if (FULFILMENT_FILTERS.has(status))
    return { column: 'fulfilment_status', value: status };
  return { column: 'status', value: status };
}

/**
 * Requisition row 13 and checkpoint 4, when the farm changes a line's feed
 * item or destination silo. An item the line's lifecycle row does not require
 * is an exception and needs a reason; a silo still holding another feed with
 * stock cannot take this one (one feed per silo — choose a silo holding this
 * item or an empty one). A store holds many items, so only a silo is tested.
 * A line with no lifecycle requirement (a manual line) has nothing to differ from.
 */
export const ITEM_EXCEPTION_PROBLEM =
  'Feed item differs from the lifecycle requirement: record an exception reason (Requisition row 13).';
export const SILO_HOLDS_OTHER_PROBLEM =
  'Silo holds another feed with stock: choose a silo holding this item or an empty one (checkpoint 4).';

export function lineChangeProblems(line: {
  requiredItemId: string | null;
  itemId: string;
  exceptionReason: string | null;
  destination: {
    locationType: 'SILO' | 'STORE';
    heldItemId: string | null;
    heldBalanceKg: number;
  };
}): string[] {
  const problems: string[] = [];
  if (
    line.requiredItemId !== null &&
    line.itemId !== line.requiredItemId &&
    !line.exceptionReason?.trim()
  ) {
    problems.push(ITEM_EXCEPTION_PROBLEM);
  }
  const d = line.destination;
  if (
    d.locationType === 'SILO' &&
    d.heldItemId !== null &&
    d.heldItemId !== line.itemId &&
    d.heldBalanceKg > 1e-6
  ) {
    problems.push(SILO_HOLDS_OTHER_PROBLEM);
  }
  return problems;
}

/**
 * The exception reason lives in the line's own `description` column (Task 9:
 * no new column), prefixed so it is never mistaken for an item name.
 */
export const EXCEPTION_PREFIX = 'Exception: ';
export function exceptionReasonOf(
  description: string | null | undefined,
): string | null {
  return description?.startsWith(EXCEPTION_PREFIX)
    ? description.slice(EXCEPTION_PREFIX.length)
    : null;
}

/**
 * Spec §6a (Rishi, 3 Oct): "A manual feed line's item is checked against the
 * lifecycle-required item for that silo's sheds; a different item needs a
 * recorded exception reason (Req. row 13)." The required items at a
 * destination are those the forecast demands there in the draft window (the
 * engine's sources). Returns the line's own item when it is one of them, a
 * demanded item when it is not (so lineChangeProblems reports the exception),
 * and null when nothing is demanded there.
 */
export function requiredItemForManualLine(
  sources: Array<{ locationId: string; itemId: string }>,
  destinationId: string,
  itemId: string,
): string | null {
  const here = [
    ...new Set(
      sources
        .filter((s) => s.locationId === destinationId)
        .map((s) => s.itemId),
    ),
  ].sort();
  if (!here.length) return null;
  return here.includes(itemId) ? itemId : here[0];
}

/** Requisition §1 row 17 "Breed Lifecycle Row Reference": e.g. `L-LINE WEANER days 25–27`. */
const CALC_UNIT_WORD: Record<string, string> = {
  DAY: 'days',
  WEEK: 'weeks',
  MONTH: 'months',
};
export function lifecycleRefLabel(r: {
  breed_code?: string | null;
  stage_code?: string | null;
  period_from?: number | null;
  period_to?: number | null;
  calc_unit?: string | null;
}): string | null {
  if (!r.breed_code && !r.stage_code) return null;
  const unit = r.calc_unit
    ? (CALC_UNIT_WORD[r.calc_unit] ?? r.calc_unit.toLowerCase())
    : 'days';
  const range =
    r.period_from != null && r.period_to != null
      ? ` ${unit} ${r.period_from}–${r.period_to}`
      : '';
  return `${[r.breed_code, r.stage_code].filter(Boolean).join(' ')}${range}`;
}

export interface LineBreakdownRow {
  /** The genuine batch_header PK — never the engine's composite aggregation key (D1, 3 Oct). */
  batchId: BatchPk;
  /**
   * The stage group's identity stage (DailyForecastRow.groupStageId) — NOT the
   * stage of the first day with demand, which a group projected into another
   * group's stage would share with it, duplicating (line, batch, stage, shed)
   * on uq_requisition_line_batch (Task 9b fix round 1).
   */
  stageId: string | null;
  batchNo: string;
  shedId: string | null;
  shedCode: string;
  heads: number;
  feedRateKg: number;
  lifecycleRefId: string | null;
  demandKg: number;
  firstDemandDate: string;
}

/**
 * B1 (Rishi, 3 Oct): which batches in which houses each silo/item order line
 * is for — Engine Step 9 "draft lines per farm, batch, house, destination
 * silo, item and required date"; MOM Feed and Logistic 21 Aug 2026 "Per
 * Batch, Per House, and Per Silo". Grouped from the forecast's daily rows by
 * lineKey(destination, item), then by (batch, house), demand summed over the
 * planning window. Heads, rate and lifecycle row are the first day with
 * demand's — the figures the order was raised on. A row with no destination
 * (nothing feeds it), outside the window, or with no demand adds nothing.
 */
export function buildLineBreakdown(
  daily: Pick<
    DailyForecastRow,
    | 'date'
    | 'batchId'
    | 'realBatchId'
    | 'groupStageId'
    | 'batchNo'
    | 'shedId'
    | 'shedCode'
    | 'itemId'
    | 'destinationLocationId'
    | 'heads'
    | 'feedRateKg'
    | 'demandKg'
    | 'lifecycleId'
  >[],
  from: string,
  to: string,
): Map<string, LineBreakdownRow[]> {
  const byLine = new Map<string, Map<string, LineBreakdownRow>>();
  const ordered = [...daily].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
  for (const d of ordered) {
    if (
      !d.destinationLocationId ||
      d.date < from ||
      d.date > to ||
      !(d.demandKg > 0)
    )
      continue;
    const key = lineKey(d.destinationLocationId, d.itemId);
    const rows = byLine.get(key) ?? new Map<string, LineBreakdownRow>();
    byLine.set(key, rows);
    const shedId = d.shedId ?? null;
    // Grouped on the engine's own composite key (d.batchId): it already keeps an ANIMAL_WISE/REGISTERED
    // batch's stage groups apart (buildInputBatches), so two stages of the same batch in the same shed
    // produce two breakdown rows here. What gets PERSISTED below is `d.realBatchId`/`d.groupStageId` — the
    // genuine PK and the group's identity stage, one-to-one with this key — never the key itself (D1, 3 Oct).
    // Not the day's own stage: a group projected into another group's stage would then share its
    // (batch, stage, shed) and the insert would fail on uq_requisition_line_batch (9b fix round 1).
    const rowKey = `${d.batchId}|${shedId ?? ''}`;
    const prior = rows.get(rowKey);
    if (prior) {
      prior.demandKg = round3(prior.demandKg + d.demandKg);
      continue;
    }
    rows.set(rowKey, {
      batchId: d.realBatchId,
      stageId: d.groupStageId || null,
      batchNo: d.batchNo,
      shedId,
      shedCode: d.shedCode,
      heads: d.heads,
      feedRateKg: d.feedRateKg,
      lifecycleRefId: d.lifecycleId || null,
      demandKg: round3(d.demandKg),
      firstDemandDate: d.date,
    });
  }
  const out = new Map<string, LineBreakdownRow[]>();
  for (const [key, rows] of byLine) {
    out.set(
      key,
      [...rows.values()].sort(
        (a, b) =>
          a.batchNo.localeCompare(b.batchNo) ||
          a.shedCode.localeCompare(b.shedCode),
      ),
    );
  }
  return out;
}

/** A silo's projected stock on one day, per item, as the forecast's source balances give it. */
export interface SiloBalancePoint {
  date: string;
  locationId: string;
  itemId: string;
  openingSystemBalanceKg: number;
  projectedClosingBalanceKg: number;
}

/**
 * The feed in a silo on the morning of `date`: every item it holds that day.
 * After the forecast's last day for the silo the last closing carries; before
 * its first (or with no forecast for the silo at all) the stock on hand now.
 */
export function projectedSiloStockKg(
  points: SiloBalancePoint[],
  siloId: string,
  date: string,
  onHandKg: number,
): number {
  const mine = points.filter((p) => p.locationId === siloId);
  const onDay = mine.filter((p) => p.date === date);
  if (onDay.length)
    return round3(
      onDay.reduce((sum, p) => sum + Math.max(0, p.openingSystemBalanceKg), 0),
    );
  const lastByItem = new Map<string, SiloBalancePoint>();
  for (const p of mine)
    if (
      p.date < date &&
      (!lastByItem.get(p.itemId) || lastByItem.get(p.itemId)!.date < p.date)
    )
      lastByItem.set(p.itemId, p);
  if (lastByItem.size)
    return round3(
      [...lastByItem.values()].reduce(
        (sum, p) => sum + Math.max(0, p.projectedClosingBalanceKg),
        0,
      ),
    );
  return Math.max(0, onHandKg);
}

export interface QuantityCheckLine {
  label: string;
  itemName: string;
  quantityKg: number;
  feedType: FeedType | null;
  destinationLocationId: string;
  destinationCode: string;
  /** null for a store, or a silo whose capacity is not set — nothing to check against. */
  capacityKg: number | null;
  deliveryDate: string;
}

/**
 * Rishi, 30 Oct — refusals, not remarks or warnings (overrides checkpoint 16
 * and Requisition r52 / Engine r62, docs/decisions.md):
 *  - a BULK line orders whole compartments of the Bulk Order Multiple, a
 *    BAGGED line whole bags;
 *  - what a silo holds on the Proposed Delivery Date plus what this
 *    requisition delivers to it by then may not be more than its capacity.
 */
export function quantityProblems(args: {
  lines: QuantityCheckLine[];
  bulkMultipleKg: number;
  bagSizeKg: number;
  stockOn: (siloId: string, date: string) => number;
}): string[] {
  const problems: string[] = [];
  for (const l of args.lines) {
    const multiple =
      l.feedType === 'BAGGED'
        ? args.bagSizeKg
        : l.feedType === 'BULK'
          ? args.bulkMultipleKg
          : 0;
    if (multiple > 0 && isOffBulkMultiple(l.quantityKg, multiple)) {
      problems.push(
        l.feedType === 'BAGGED'
          ? `${l.label} (${l.itemName}): ${kg(l.quantityKg)} kg is not a whole number of ${kg(multiple)} kg bags.`
          : `${l.label} (${l.itemName}): ${kg(l.quantityKg)} kg is not a multiple of the ${kg(multiple)} kg bulk order multiple.`,
      );
    }
    if (l.capacityKg === null) continue;
    const delivered = args.lines
      .filter(
        (o) =>
          o.destinationLocationId === l.destinationLocationId &&
          o.deliveryDate <= l.deliveryDate,
      )
      .reduce((sum, o) => sum + o.quantityKg, 0);
    const stockKg = args.stockOn(l.destinationLocationId, l.deliveryDate);
    if (delivered + stockKg > l.capacityKg + 1e-6) {
      // What fits, in whole compartments or bags like the quantity itself.
      const freeKg = Math.max(
        0,
        round3(l.capacityKg - stockKg - (delivered - l.quantityKg)),
      );
      const fitsKg =
        multiple > 0 ? Math.floor(freeKg / multiple + 1e-9) * multiple : freeKg;
      problems.push(
        `${l.label} (${l.itemName}): ${kg(delivered)} kg into ${l.destinationCode}, which is projected to hold ${kg(stockKg)} kg on ${dayShort(l.deliveryDate)}, comes to ${kg(round3(delivered + stockKg))} kg — more than its ${kg(l.capacityKg)} kg capacity. At most ${kg(fitsKg)} kg fits.`,
      );
    }
  }
  return problems;
}

/** One day of a silo-and-feed in the forecast, as the mill sheet reads it. */
export interface FeedDayPoint {
  openingSystemBalanceKg: number;
  confirmedReceiptKg?: number;
  openTransferMovementKg?: number;
  plannedIncomingKg?: number;
  otherOutflowKg?: number;
  dailyUseKg: number;
}

/**
 * Rishi, 31 Oct: whether a line's feed is needed that day and whether its silo covers it. No forecast point, or no
 * use, is "not required" (null). Otherwise the day is covered when the morning stock of that feed and what arrives
 * that day, less any other outflow, meet the day's use.
 */
export function dayCover(
  point: FeedDayPoint | undefined,
): { requiredKg: number; covered: boolean } | null {
  if (!point || !(point.dailyUseKg > 0)) return null;
  const availableKg =
    Math.max(0, point.openingSystemBalanceKg) +
    (point.confirmedReceiptKg ?? 0) +
    (point.openTransferMovementKg ?? 0) +
    (point.plannedIncomingKg ?? 0) -
    (point.otherOutflowKg ?? 0);
  return {
    requiredKg: round3(point.dailyUseKg),
    covered: availableKg + 1e-6 >= point.dailyUseKg,
  };
}

/** An open feed requisition line: not rejected, cancelled or received yet. */
export interface OpenRequisitionLine {
  requisition_id: string;
  req_no: string;
  destination_location_id: string | null;
  item_id: string | null;
  quantity: number;
  proposed_delivery_date: string | null;
}

/**
 * What a forecast already counted: the requisitions it took as planned feed, and those whose transfer it took as
 * an open transfer (incomingReferences on its source balances). Their feed is in its projection already.
 */
export function countedRequisitions(sourceBalances: unknown[] | undefined): {
  ids: Set<string>;
  nos: Set<string>;
} {
  const ids = new Set<string>();
  const nos = new Set<string>();
  for (const point of sourceBalances ?? []) {
    for (const ref of ((point as { incomingReferences?: unknown[] })
      .incomingReferences ?? []) as Array<{
      kind?: string;
      referenceId?: string;
      referenceNo?: string;
      relatedReferenceNo?: string;
    }>) {
      if (ref.kind === 'PLANNED_REQUISITION') {
        if (ref.referenceId) ids.add(ref.referenceId);
        if (ref.referenceNo) nos.add(ref.referenceNo);
      }
      if (ref.kind === 'OPEN_TRANSFER' && ref.relatedReferenceNo)
        nos.add(ref.relatedReferenceNo);
    }
  }
  return { ids, nos };
}

/**
 * Rishi, 31 Oct: whether open requisitions the forecast did not count would already solve one of its run-downs —
 * for the same silo and feed, arriving by the first shortage date, together bringing at least the need. Then a
 * requisition for that line is not offered again. A requisition the forecast counted is left out: its feed already
 * lowered the need, so counting it here would hide what is still short.
 */
export function requisitionCover(
  line: {
    destinationLocationId: string;
    itemId: string;
    needKg: number;
    shortageDate: string | null;
  },
  open: OpenRequisitionLine[],
  counted: { ids: Set<string>; nos: Set<string> },
): { covered: boolean; by: string[] } {
  const by = open.filter(
    (r) =>
      r.destination_location_id === line.destinationLocationId &&
      r.item_id === line.itemId &&
      !counted.ids.has(r.requisition_id) &&
      !counted.nos.has(r.req_no) &&
      !!r.proposed_delivery_date &&
      (!line.shortageDate ||
        r.proposed_delivery_date.slice(0, 10) <= line.shortageDate),
  );
  const kgBy = by.reduce((sum, r) => sum + Number(r.quantity), 0);
  return {
    covered: line.needKg > 0 && kgBy + 1e-6 >= line.needKg,
    by: [...new Set(by.map((r) => r.req_no))],
  };
}

/** One saved line as the sending rule reads it. */
export interface SendGateLine {
  lineSeq: number;
  itemName: string;
  itemId: string | null;
  destinationId: string | null;
  destinationCode: string;
  isStore: boolean;
}

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** `day` is the farm's calendar day, 'YYYY-MM-DD'. */
export function isSundayDay(day: string): boolean {
  return weekdayOf(day) === 0;
}

/**
 * Rishi, 25 Nov: a feed requisition is sent only on the farm's Sunday, after that day's posted stock
 * count. Sunday is fixed. A store needs no count (nothing counts one). A count only has lines for silo and
 * item pairs with ledger history, so: a pair with history must itself be counted; a new item in a silo
 * with other history (a diet change) needs the silo counted; a silo that never held feed needs none —
 * otherwise the first order of a diet could never be sent.
 */
export function sendGateProblems(args: {
  today: string;
  lines: SendGateLine[];
  /** lineKey(silo, item) in a POSTED count dated today, and the silos of those counts. */
  countedPairs: ReadonlySet<string>;
  countedSilos: ReadonlySet<string>;
  /** lineKey(silo, item) with ledger history, and the silos with any. */
  countablePairs: ReadonlySet<string>;
  countableSilos: ReadonlySet<string>;
}): string[] {
  if (!isSundayDay(args.today))
    return [
      `Feed requisitions can be sent only on Sunday. It is ${WEEKDAYS[weekdayOf(args.today)]} on this farm.`,
    ];
  const problems: string[] = [];
  for (const line of args.lines) {
    if (!line.destinationId || !line.itemId) {
      problems.push(`Line ${line.lineSeq} has no destination or feed item.`);
      continue;
    }
    if (line.isStore) continue;
    const key = lineKey(line.destinationId, line.itemId);
    if (args.countedPairs.has(key)) continue;
    if (!args.countablePairs.has(key)) {
      if (!args.countableSilos.has(line.destinationId)) continue;
      if (args.countedSilos.has(line.destinationId)) continue;
    }
    problems.push(
      `Line ${line.lineSeq}: ${line.itemName} in ${line.destinationCode} has no posted stock count dated today.`,
    );
  }
  return problems;
}

export interface DatedQuantity {
  deliveryDate: string | null;
  quantityKg: number;
}

/**
 * Client rule (29 Nov): a farm orders at most its daily limit for one proposed delivery date — this requisition's
 * lines plus the farm's other sent orders for that date. Exactly the limit is allowed; no limit configured allows
 * anything. Only the dates on this requisition are judged.
 */
export function dailyLimitProblems(args: {
  limitKg: number | null | undefined;
  lines: DatedQuantity[];
  ordered: DatedQuantity[];
}): string[] {
  const { limitKg } = args;
  if (limitKg == null) return [];
  const byDate = (rows: DatedQuantity[]) => {
    const sums = new Map<string, number>();
    for (const r of rows)
      if (r.deliveryDate)
        sums.set(r.deliveryDate, (sums.get(r.deliveryDate) ?? 0) + r.quantityKg);
    return sums;
  };
  const ordered = byDate(args.ordered);
  return [...byDate(args.lines)]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([date, own]) => {
      const already = ordered.get(date) ?? 0;
      const excess = already + own - limitKg;
      return excess > 1e-6
        ? [
            `Daily order limit: ${date} has ${kg(already)} KG already ordered and ${kg(own)} KG on this requisition. That is ${kg(excess)} KG over the farm limit of ${kg(limitKg)} KG.`,
          ]
        : [];
    });
}
