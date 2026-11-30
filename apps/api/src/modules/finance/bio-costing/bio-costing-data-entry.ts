import { BadRequestException } from '@nestjs/common';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { and, asc, eq, gt, gte, inArray, isNotNull, lte, or } from 'drizzle-orm';
import * as schema from '../../../core/database/schema';
import { nextPendingEntryDate } from '../../production/batch/next-pending-entry-date';
import { addDays, type Period } from './bio-costing.engine';

type Db = MySql2Database<typeof schema>;

/**
 * Costing and daily data entry are kept in step, both ways.
 *
 *  1. A month is costed only once the daily data of every batch holding an animal it would cost is entered and locked through the
 *     month's end. Feed and overhead before an animal's costing start build her book value, and the first charge spreads that value
 *     over her life: costed early, the missing days land later and are spread only over the months that remain. A death not yet
 *     entered would be charged a full month too. So the month waits for the data.
 *  2. Once a month is costed and posted, a batch's days up to that month's end are closed to new posting and to reopening: a back-dated
 *     entry would change a book value that a posted charge was already made from. Reverse the runs first.
 */

export interface PendingBatch {
  batch_id: string;
  batch_no: string;
  start_date: string;
  /** The first day of the batch not yet entered and locked. */
  next_pending: string;
  /** The day the month needs the batch locked through: the month's end, or the batch's own end if it closed earlier. */
  needed_through: string;
}

/**
 * The batches whose data entry has not reached the end of `period` for the animals a run of the item would cost in it: animals of the item
 * that had arrived and whose costing had started by the period's end. An animal not yet started is skipped by the run, so her batch is
 * not waited for; an animal in no batch has no daily data to wait for.
 */
export async function pendingDataEntry(
  db: Db,
  args: { itemId: string; companyId: string; period: Period; batchId?: string | null; today?: string },
): Promise<PendingBatch[]> {
  const A = schema.animalRegister;
  const rows = await db.selectDistinct({ batch_id: A.current_batch_id }).from(A).where(and(
    eq(A.item_id, args.itemId), eq(A.company_id, args.companyId), isNotNull(A.current_batch_id),
    isNotNull(A.costing_start_date), lte(A.costing_start_date, args.period.end), lte(A.entry_date, args.period.end),
    or(eq(A.is_active, true), gt(A.disposal_date, args.period.start)),
    ...(args.batchId ? [eq(A.current_batch_id, args.batchId)] : []),
  ));
  const batchIds = rows.map((r) => r.batch_id).filter((id): id is string => !!id);
  if (!batchIds.length) return [];
  const B = schema.batchHeader;
  const batches = await db.select({
    batch_id: B.batch_id, batch_no: B.batch_no, start_date: B.start_date, tracking_mode: B.tracking_mode, actual_end_date: B.actual_end_date,
  }).from(B).where(inArray(B.batch_id, batchIds)).orderBy(asc(B.batch_no));
  const out: PendingBatch[] = [];
  for (const b of batches) {
    const start = b.start_date ? String(b.start_date).slice(0, 10) : null;
    const ended = b.actual_end_date ? String(b.actual_end_date).slice(0, 10) : null;
    const needed = ended && ended < args.period.end ? ended : args.period.end;
    if (!start || start > needed) continue;
    const next = await nextPendingEntryDate(db, { batch_id: b.batch_id, start_date: start, tracking_mode: b.tracking_mode }, args.today);
    if (next <= needed) out.push({ batch_id: b.batch_id, batch_no: b.batch_no, start_date: start, next_pending: next, needed_through: needed });
  }
  return out;
}

/** "BATCH-000004 is entered and locked up to 2026-08-06; BATCH-000007 has no day locked yet", for the message. */
export function describePending(pending: PendingBatch[]): string {
  return pending.map((p) => p.next_pending <= p.start_date
    ? `${p.batch_no} has no day entered and locked yet (needed through ${p.needed_through})`
    : `${p.batch_no} is entered and locked only up to ${addDays(p.next_pending, -1)} (needed through ${p.needed_through})`).join('; ');
}

export function dataEntryPendingMessage(itemCode: string, periodKey: string, pending: PendingBatch[]): string {
  return `${itemCode} cannot be costed for ${periodKey} yet: daily data entry is not complete. ${describePending(pending)}. ` +
    'Enter and post the daily data through the end of the month, then run it.';
}

/**
 * Rule 2: refuses to post or reopen a batch's day that a posted costing charge already depends on, naming the runs to reverse.
 * Only charged lines count: a run that skipped the batch's animals (not yet started) charged nothing from her book value.
 */
export async function assertDayNotCosted(db: Db, batchId: string, date: string, action: 'post' | 'reopen'): Promise<void> {
  const L = schema.bioCostingRunLine;
  const R = schema.bioCostingRun;
  const day = String(date).slice(0, 10);
  const runs = await db.selectDistinct({ run_no: R.run_no, period_key: R.period_key, period_end: R.period_end }).from(L)
    .innerJoin(R, eq(R.run_id, L.run_id))
    .where(and(eq(L.batch_id, batchId), eq(L.status, 'CHARGED'), eq(R.status, 'POSTED'), gte(R.period_end, day)))
    .orderBy(asc(R.period_end));
  if (!runs.length) return;
  const [b] = await db.select({ no: schema.batchHeader.batch_no }).from(schema.batchHeader).where(eq(schema.batchHeader.batch_id, batchId)).limit(1);
  const list = runs.map((r) => `${r.run_no} (${r.period_key})`).join(', ');
  throw new BadRequestException(
    `${b?.no ?? 'This batch'}'s data for ${day} cannot be ${action === 'post' ? 'posted' : 'reopened'}: its animals' book values have already been costed ` +
    `and posted for ${runs[0].period_key}${runs.length > 1 ? ` to ${runs[runs.length - 1].period_key}` : ''} (${list}). ` +
    'Reverse those costing runs first, newest first, then change the data and run the months again.',
  );
}
