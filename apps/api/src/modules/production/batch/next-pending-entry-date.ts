import { and, eq, inArray } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from '../../../core/database/schema';
import { loadBatchMembership } from '../batch-daily-data/animal-membership';

/**
 * The first day of a batch whose data entry is not complete, walking from its start date (daily entry cannot skip a day).
 * BATCH_WISE: a day is complete when it has a LOCKED row. ANIMAL_WISE: when every stage owed that day (a stage with a
 * scheduler that held one of the batch's animals then) is LOCKED. A complete run up to today returns tomorrow.
 * Shared by the data-entry screen (BatchService.getNextPendingDate) and bio-asset costing, which will not cost a month
 * whose data entry is still pending.
 */
export async function nextPendingEntryDate(
  db: MySql2Database<typeof schema>,
  batch: { batch_id: string; start_date?: string | null; tracking_mode?: string | null },
  todayStr: string = new Date().toISOString().slice(0, 10),
): Promise<string> {
  const today = todayStr;
  const startDate = String(batch.start_date || today).slice(0, 10);
  const maxDays = Math.max(365, Math.ceil((Date.parse(today) - Date.parse(startDate)) / 86400000) + 2);
    const locks =
      (await db
        .select({
          entry_date: schema.batchDataEntryLock.entry_date,
          stage_id: schema.batchDataEntryLock.stage_id,
          status: schema.batchDataEntryLock.status,
        })
        .from(schema.batchDataEntryLock)
        .where(
          and(
            eq(schema.batchDataEntryLock.batch_id, batch.batch_id),
            eq(schema.batchDataEntryLock.status, 'LOCKED'),
          ),
        )) || [];

    const addOneDay = (dStr: string) => {
      const [y, m, d] = dStr.split('-').map(Number);
      const next = new Date(Date.UTC(y, m - 1, d + 1));
      return next.toISOString().slice(0, 10);
    };

    if (batch.tracking_mode === 'ANIMAL_WISE') {
      // A day is owed only for the animals the batch HAD that day, at the stage each was at then (Rishi, 21 Oct):
      // a day with none is not owed, and a stage nobody was in that day is not asked for. Reading today's animals
      // instead made days pending that nobody could enter, and asked for animals that had not yet arrived.
      const membership = await loadBatchMembership(db, batch.batch_id);
      // A stage is only owed where the batch has a scheduler for it: without one the screen offers no entry, so a
      // day could never be completed. Stages are compared by code, as the entry screen groups them.
      const schedulerStages = await db
        .select({ stage_id: schema.schedulerHeader.stage_id })
        .from(schema.schedulerHeader)
        .where(eq(schema.schedulerHeader.batch_id, batch.batch_id));
      const stageIds = [
        ...new Set([
          ...schedulerStages.map((r) => r.stage_id),
          ...locks.map((l: any) => l.stage_id),
        ]),
      ];
      const stageRows = stageIds.length
        ? await db
            .select({
              stage_id: schema.stageMaster.stage_id,
              stage_code: schema.stageMaster.stage_code,
            })
            .from(schema.stageMaster)
            .where(inArray(schema.stageMaster.stage_id, stageIds))
        : [];
      const codeOf = new Map(
        stageRows.map((r) => [r.stage_id, r.stage_code]),
      );
      const stageKey = (id: string) => codeOf.get(id) || id;
      const scheduledKeys = new Set(
        schedulerStages.map((r) => stageKey(r.stage_id)),
      );

      let cursor = startDate;
      let count = 0;
      while (count < maxDays) {
        const owedStages = new Set<string>();
        for (const m of membership.on(cursor)) {
          if (!m.stage_id) continue;
          const key = stageKey(m.stage_id);
          if (scheduledKeys.has(key)) owedStages.add(key);
        }
        const lockedStages = new Set(
          locks
            .filter((l: any) => l.entry_date === cursor)
            .map((l: any) => stageKey(l.stage_id)),
        );
        const isComplete = Array.from(owedStages).every((key) =>
          lockedStages.has(key),
        );

        if (!isComplete) {
          return cursor;
        }
        if (cursor >= today) {
          return addOneDay(cursor);
        }
        cursor = addOneDay(cursor);
        count++;
      }
      return cursor;
    } else {
      const lockedDates = new Set(locks.map((l: any) => l.entry_date));
      let cursor = startDate;
      let count = 0;
      while (count < maxDays) {
        if (!lockedDates.has(cursor)) {
          return cursor;
        }
        if (cursor >= today) {
          return addOneDay(cursor);
        }
        cursor = addOneDay(cursor);
        count++;
      }
      return cursor;
    }
}
