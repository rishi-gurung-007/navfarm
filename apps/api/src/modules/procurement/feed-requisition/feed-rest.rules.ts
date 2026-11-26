/**
 * Sending the rest of a feed requisition later (plan 2026-11-26-feed-send-rest-later). A consolidation line's loading sheet is
 * part 1; when the mill sends less than it approved, each later send of what is still owed is the next part, on the same transfer.
 * The requisition closes when everything approved has arrived, or when the requestor closes it short. Pure rules; the services
 * read and write.
 */

export interface LoadingPart {
  part_no: number;
  loading_sheet_no: string;
  status: string;
  scheduled_qty_kg: number;
  kg_loaded: number | null;
  /** Set once a shipment is posted on the part (linkShipment). */
  shipment_id?: string | null;
}

const OPEN = new Set(['DRAFT', 'LOADED']);
const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10_000) / 10_000;
const kg = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });

/** Row 60: LOAD-<Req No>-<Line No>; a later part adds -<Part No>. */
export function loadingSheetNo(reqNo: string, lineSeq: number, partNo = 1): string {
  return partNo > 1 ? `LOAD-${reqNo}-${lineSeq}-${partNo}` : `LOAD-${reqNo}-${lineSeq}`;
}

/**
 * What the mill still owes on a line (Rishi, 26 Nov, review issue 7: from what was shipped, not what was typed as loaded):
 * approved, less what the line's shipments carried (the requisition line's qty_shipped), less what open parts with no shipment
 * yet are scheduled to carry. An open part that already carries a shipment is in the shipped quantity. A cancelled part carries
 * nothing.
 */
export function outstandingKg(millApprovedKg: number, parts: LoadingPart[], shippedKg: number): number {
  const scheduled = parts.reduce(
    (sum, p) => (OPEN.has(p.status) && !p.shipment_id ? sum + Number(p.scheduled_qty_kg ?? 0) : sum),
    0,
  );
  return Math.max(0, round4(Number(millApprovedKg) - Number(shippedKg || 0) - scheduled));
}

/** Why the mill cannot schedule the rest now, or null. One open part at a time, so the same kilograms are never scheduled twice. */
export function restProblem(a: {
  documentStatus: string | null;
  shortClosed: boolean;
  outstandingKg: number;
  parts: LoadingPart[];
  productionDate: string;
  /** The latest production date of the line's parts that were not cancelled. */
  latestPartDate: string;
}): string | null {
  if (a.shortClosed || a.documentStatus === 'RECEIVED') return 'This requisition is closed.';
  const open = [...a.parts].sort((x, y) => x.part_no - y.part_no).find((p) => OPEN.has(p.status));
  if (open) return `Part ${open.part_no} (${open.loading_sheet_no}) is still open: dispatch it before scheduling more.`;
  if (!(a.outstandingKg > 0)) return 'Everything the mill approved has been sent.';
  // After the latest part's own production day: that day's demand already counts the line's approved quantity (or that part's
  // schedule), so a rest part on the same day would count the same kilograms twice in Mill Capacity.
  if (a.productionDate <= a.latestPartDate)
    return `The rest is produced after ${a.latestPartDate}, the day the last part was produced.`;
  return null;
}

/** Why the requestor cannot close the requisition short, or null. Feed still on the road is received first, never written off here. */
export function closeShortProblem(a: {
  fulfilmentStatus: string | null;
  shortClosed: boolean;
  qtyShipped: number;
  qtyReceived: number;
  /** Shipped but never received, and explained by its receipt's variance reason (settledShortfallKg): not on the way. */
  settledKg?: number;
  reason: string;
}): string | null {
  if (a.shortClosed) return 'This requisition is already closed.';
  if (a.fulfilmentStatus !== 'PARTIALLY_RECEIVED') return 'Only a partly received requisition can be closed short.';
  const onTheWay = round4(Number(a.qtyShipped) - Number(a.qtyReceived) - Number(a.settledKg ?? 0));
  if (onTheWay > 0) return `${kg(onTheWay)} KG is still on the way: receive it before closing.`;
  if (!a.reason?.trim()) return 'Give a reason for closing short.';
  return null;
}

/**
 * Which loading sheet each shipped line's shipment goes on: per requisition line, its lowest-numbered open (DRAFT/LOADED) part.
 * A line with no open part gets none.
 */
export function openPartPerLine(
  sheets: Array<{ loading_sheet_id: string; requisition_line_id: string; part_no: number; status: string }>,
): Map<string, string> {
  const chosen = new Map<string, { id: string; part: number }>();
  for (const sheet of sheets) {
    if (!OPEN.has(sheet.status)) continue;
    const current = chosen.get(sheet.requisition_line_id);
    if (!current || sheet.part_no < current.part)
      chosen.set(sheet.requisition_line_id, { id: sheet.loading_sheet_id, part: sheet.part_no });
  }
  return new Map([...chosen].map(([line, v]) => [line, v.id]));
}

/**
 * What a Close (short) counts as settled rather than still on the way (Rishi, 26 Nov): per transfer line, the shortfall its latest
 * receipt recorded with a variance reason. That receipt's variance is what was still unreceived on the line when it was posted, so
 * anything shipped after it is not covered and stays on the way. Never more than the line's own in-transit.
 */
export function settledShortfallKg(
  lines: Array<{ inTransitKg: number; latestReceipt: { varianceKg: number | null; varianceReason: string | null } | null }>,
): number {
  let settled = 0;
  for (const line of lines) {
    const receipt = line.latestReceipt;
    if (!receipt?.varianceReason?.trim()) continue;
    settled += Math.max(0, Math.min(Number(line.inTransitKg) || 0, Number(receipt.varianceKg) || 0));
  }
  return round4(settled);
}
