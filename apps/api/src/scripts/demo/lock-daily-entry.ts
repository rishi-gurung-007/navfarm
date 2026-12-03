/**
 * Enters and locks an animal-wise batch's daily data, day by day, up to a date: what the costing gate asks for before a month is run
 * (bio-costing-data-entry.ts: "a month is costed only once the daily data of every batch holding an animal it would cost is entered and
 * locked through the month's end").
 *
 * For the costing scenarios, whose feed, medicine and overhead are posted as their own batch transactions (each one costed by its chapter's
 * arithmetic), the batch is set up and its days recorded as a person would for a herd fed that way:
 *  - the batch scheduler's feed (CONSUMPTION) lines are made not mandatory, on the scheduler screen's own path (SchedulerHeaderService.updateLine):
 *    POST Day issues a feed line's quantity, refuses a zero one ("A consumption entry needs a quantity"), and the feed is already issued by the
 *    chapter's own transactions, so a mandatory feed line would either refuse the day or issue the feed twice and change every costed figure;
 *  - each day: a genuine zero on every remaining MANDATORY line due that day (the mortality and other checks), for every animal the stage held
 *    that day, then POST Day (`postStageDay`), which checks the mandatory entries and locks the stage. A zero on such a line issues nothing.
 *
 * Through the app's own services only (BatchService.loadScheduleLinesForHeader for the due lines, BatchDailyDataService.postEntry,
 * BatchService.postStageDay). Resume-safe: it starts from the batch's first pending day (the rule the data-entry screen and the costing gate
 * share), skips a stage already locked on a day, and does not enter a line an animal already has a row for.
 */
import { and, eq } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from '../../core/database/schema';
import type { BatchService } from '../../modules/production/batch/batch.service';
import type { BatchDailyDataService } from '../../modules/production/batch-daily-data/batch-daily-data.service';
import type { SchedulerHeaderService } from '../../modules/production/scheduler-header/scheduler-header.service';
import { animalsInBatchOn } from '../../modules/production/batch-daily-data/animal-membership';
import { nextPendingEntryDate } from '../../modules/production/batch/next-pending-entry-date';

const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

export interface LockDeps {
  db: MySql2Database<typeof schema>;
  batches: BatchService;
  daily: BatchDailyDataService;
  schedulers: SchedulerHeaderService;
  tenantId: string;
  actor: { userId?: string; userType?: string; email?: string };
}

/** Enters (zeros on mandatory lines) and posts every pending day of the batch up to `through`; returns how many stage-days were locked. */
export async function lockDailyEntryThrough(
  deps: LockDeps,
  batchId: string,
  through: string,
): Promise<number> {
  const { db, batches, daily, tenantId, actor } = deps;
  const [batch] = await db
    .select({
      batch_id: schema.batchHeader.batch_id,
      start_date: schema.batchHeader.start_date,
      tracking_mode: schema.batchHeader.tracking_mode,
    })
    .from(schema.batchHeader)
    .where(eq(schema.batchHeader.batch_id, batchId))
    .limit(1);
  if (!batch?.start_date) return 0;
  if (batch.tracking_mode !== 'ANIMAL_WISE')
    throw new Error(
      `lockDailyEntryThrough: ${batchId} is not an animal-wise batch.`,
    );
  const headers = await db
    .select()
    .from(schema.schedulerHeader)
    .where(eq(schema.schedulerHeader.batch_id, batchId));
  // The feed lines are not mandatory on a batch whose feed is the chapter's own transactions (see above).
  for (const header of headers) {
    const feedLines = await db
      .select({ id: schema.schedulerLine.line_id })
      .from(schema.schedulerLine)
      .where(
        and(
          eq(schema.schedulerLine.scheduler_id, header.scheduler_id),
          eq(schema.schedulerLine.line_type, 'CONSUMPTION'),
          eq(schema.schedulerLine.is_mandatory, true),
        ),
      );
    for (const l of feedLines)
      await deps.schedulers.updateLine(
        header.scheduler_id,
        l.id,
        { is_mandatory: false } as any,
        tenantId,
        actor,
      );
  }
  let locked = 0;
  // `through` as "today" for the pending rule: a batch complete to it returns the day after.
  for (
    let day = await nextPendingEntryDate(
      db,
      { ...batch, start_date: String(batch.start_date).slice(0, 10) },
      through,
    );
    day <= through;
    day = addDays(day, 1)
  ) {
    const members = await animalsInBatchOn(db, batchId, day);
    for (const header of headers) {
      const inStage = members
        .filter((m) => m.stage_id === header.stage_id)
        .map((m) => m.animal_id);
      if (!inStage.length) continue;
      const [lock] = await db
        .select({ id: schema.batchDataEntryLock.lock_id })
        .from(schema.batchDataEntryLock)
        .where(
          and(
            eq(schema.batchDataEntryLock.batch_id, batchId),
            eq(schema.batchDataEntryLock.stage_id, header.stage_id),
            eq(schema.batchDataEntryLock.entry_date, day),
            eq(schema.batchDataEntryLock.status, 'LOCKED'),
          ),
        )
        .limit(1);
      if (lock) continue;
      const due: Array<{ line: typeof schema.schedulerLine.$inferSelect }> =
        await (batches as any).loadScheduleLinesForHeader(header, day);
      for (const { line } of due.filter((x) => x.line.is_mandatory)) {
        for (const animalId of inStage) {
          const [entered] = await db
            .select({ id: schema.batchDailyData.entry_id })
            .from(schema.batchDailyData)
            .where(
              and(
                eq(schema.batchDailyData.line_id, line.line_id),
                eq(schema.batchDailyData.animal_id, animalId),
                eq(schema.batchDailyData.entry_date, day),
              ),
            )
            .limit(1);
          if (entered) continue;
          await daily.postEntry(
            batchId,
            {
              line_id: line.line_id,
              animal_id: animalId,
              entry_date: day,
              entered_value: 0,
            } as any,
            tenantId,
            actor as any,
          );
        }
      }
      await batches.postStageDay(
        batchId,
        header.stage_id,
        day,
        tenantId,
        actor as any,
      );
      locked++;
    }
  }
  return locked;
}
