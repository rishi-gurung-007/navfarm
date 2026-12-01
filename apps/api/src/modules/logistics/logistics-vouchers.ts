import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from '../../core/database/schema';

/** The approval inbox's document types for a logistics voucher (Phase 4 trips, Phase 5 work orders). */
export const VOUCHER_APPROVAL_DOC_TYPE = 'LOGISTICS_VOUCHER';
export const VOUCHER_HOF_APPROVAL_DOC_TYPE = 'LOGISTICS_VOUCHER_HOF';

export type VoucherView = {
  expense_id: string;
  document_no: string;
  farm_name: string | null;
  amount: string;
  status: string;
  waiting_for: 'FINANCE' | 'HEAD_OF_FARM' | null;
  journal_no: string | null;
  rejection_reason: string | null;
  remarks: string | null;
};

/**
 * The vouchers of each trip or work order, with where each stands in approval, keyed by the source's id (every id given
 * has an entry). A withdrawn request is soft-deleted, so deleted requests are read too. Plain reads only, so any module
 * can show them: no service is needed.
 */
export async function vouchersBySource(
  db: MySql2Database<typeof schema>, tenantId: string, source: 'trip_id' | 'work_order_id', ids: string[],
): Promise<Map<string, VoucherView[]>> {
  const out = new Map<string, VoucherView[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const E = schema.expenseDocument;
  const docs = await db.select().from(E)
    .where(and(eq(E.tenant_id, tenantId), inArray(E[source], ids), isNull(E.deleted_at)))
    .orderBy(asc(E.created_at), asc(E.document_no));
  if (!docs.length) return out;
  const farmIds = [...new Set(docs.map((d) => d.location_id).filter((x): x is string => !!x))];
  const farms = farmIds.length
    ? await db.select({ location_id: schema.locationMaster.location_id, location_name: schema.locationMaster.location_name }).from(schema.locationMaster)
      .where(and(eq(schema.locationMaster.tenant_id, tenantId), inArray(schema.locationMaster.location_id, farmIds)))
    : [];
  const journalIds = docs.map((d) => d.journal_id).filter((x): x is string => !!x);
  const journals = journalIds.length
    ? await db.select({ journal_id: schema.journalHeader.journal_id, journal_no: schema.journalHeader.journal_no }).from(schema.journalHeader)
      .where(inArray(schema.journalHeader.journal_id, journalIds))
    : [];
  const R = schema.approvalRequest;
  const requests = await db.select().from(R).where(and(
    eq(R.tenant_id, tenantId), inArray(R.doc_type, [VOUCHER_APPROVAL_DOC_TYPE, VOUCHER_HOF_APPROVAL_DOC_TYPE]),
    inArray(R.document_id, docs.map((d) => d.expense_id)),
  ));
  // Newest first; the Head of Farm's request is raised after Finance's, so it wins a tie.
  const newest = (a: typeof requests[number], b: typeof requests[number]) =>
    String(b.submitted_at).localeCompare(String(a.submitted_at)) || b.doc_type.localeCompare(a.doc_type);
  for (const d of docs) {
    const mine = requests.filter((r) => r.document_id === d.expense_id).sort(newest);
    const latest = mine[0];
    const waiting = d.status === 'SUBMITTED' && latest && !latest.deleted_at && latest.status === 'PENDING'
      ? (latest.doc_type === VOUCHER_HOF_APPROVAL_DOC_TYPE ? 'HEAD_OF_FARM' : 'FINANCE')
      : null;
    let rejection: string | null = null;
    if (d.status === 'REJECTED') {
      rejection = latest?.deleted_at
        ? 'Withdrawn'
        : (mine.find((r) => !r.deleted_at && r.status === 'REJECTED')?.rejection_reason ?? null);
    }
    const key = d[source];
    if (!key) continue;
    (out.get(key) ?? out.set(key, []).get(key)!).push({
      expense_id: d.expense_id, document_no: d.document_no,
      farm_name: farms.find((f) => f.location_id === d.location_id)?.location_name ?? null,
      amount: Math.abs(Number(d.amount)).toFixed(2), status: d.status,
      waiting_for: waiting,
      journal_no: journals.find((j) => j.journal_id === d.journal_id)?.journal_no ?? null,
      rejection_reason: rejection, remarks: d.remarks ?? null,
    });
  }
  return out;
}
