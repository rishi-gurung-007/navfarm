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
}

const OPEN = new Set(['DRAFT', 'LOADED']);
const SENT = new Set(['DISPATCHED', 'RECEIVED']);
const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10_000) / 10_000;
const kg = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });

/** Row 60: LOAD-<Req No>-<Line No>; a later part adds -<Part No>. */
export function loadingSheetNo(reqNo: string, lineSeq: number, partNo = 1): string {
  return partNo > 1 ? `LOAD-${reqNo}-${lineSeq}-${partNo}` : `LOAD-${reqNo}-${lineSeq}`;
}

/**
 * What the mill still owes on a line: approved, less what sent parts loaded and what open parts are scheduled to carry.
 * A cancelled part carries nothing.
 */
export function outstandingKg(millApprovedKg: number, parts: LoadingPart[]): number {
  const taken = parts.reduce((sum, p) => {
    if (SENT.has(p.status)) return sum + Number(p.kg_loaded ?? 0);
    if (OPEN.has(p.status)) return sum + Number(p.scheduled_qty_kg ?? 0);
    return sum;
  }, 0);
  return Math.max(0, round4(Number(millApprovedKg) - taken));
}

/** Why the mill cannot schedule the rest now, or null. One open part at a time, so the same kilograms are never scheduled twice. */
export function restProblem(a: {
  documentStatus: string | null;
  shortClosed: boolean;
  outstandingKg: number;
  parts: LoadingPart[];
  productionDate: string;
  earliestDate: string;
}): string | null {
  if (a.shortClosed || a.documentStatus === 'RECEIVED') return 'This requisition is closed.';
  const open = [...a.parts].sort((x, y) => x.part_no - y.part_no).find((p) => OPEN.has(p.status));
  if (open) return `Part ${open.part_no} (${open.loading_sheet_no}) is still open: dispatch it before scheduling more.`;
  if (!(a.outstandingKg > 0)) return 'Everything the mill approved has been sent.';
  if (a.productionDate < a.earliestDate) return `The rest cannot be produced before ${a.earliestDate}.`;
  return null;
}

/** Why the requestor cannot close the requisition short, or null. Feed still on the road is received first, never written off here. */
export function closeShortProblem(a: {
  fulfilmentStatus: string | null;
  shortClosed: boolean;
  qtyShipped: number;
  qtyReceived: number;
  reason: string;
}): string | null {
  if (a.shortClosed) return 'This requisition is already closed.';
  if (a.fulfilmentStatus !== 'PARTIALLY_RECEIVED') return 'Only a partly received requisition can be closed short.';
  const onTheWay = round4(Number(a.qtyShipped) - Number(a.qtyReceived));
  if (onTheWay > 0) return `${kg(onTheWay)} KG is still on the way: receive it before closing.`;
  if (!a.reason?.trim()) return 'Give a reason for closing short.';
  return null;
}
