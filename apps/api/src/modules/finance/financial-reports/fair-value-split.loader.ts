import { MySql2Database } from 'drizzle-orm/mysql2';
import { and, eq, inArray, lte, or } from 'drizzle-orm';
import * as schema from '../../../core/database/schema';
import { bioEventCondition } from '../../inventory/bio-asset-ledger/bio-asset-ledger.types';
import { birthDate, daysBetween, pickRate } from '../bio-costing/bio-costing.engine';
import { measureOf, splitFairValue, sumSplits, type FairValueMeasure, type FairValueSplit } from '../bio-costing/fair-value-split.rules';

export interface FairValueSplitLine extends FairValueSplit {
  entry_id: string;
  /** The animal's code or the lot's batch number. */
  subject: string;
  kind: 'ANIMAL' | 'LOT';
  posting_date: string;
  adjustment: number;
}

export interface FairValueSplitReport {
  total: FairValueSplit;
  lines: FairValueSplitLine[];
}

const day = (v: unknown) => String(v ?? '').slice(0, 10);
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

type Db = MySql2Database<typeof schema>;
type RateRow = typeof schema.itemFairValueRate.$inferSelect;

/**
 * The weight / price / cost split of the period's fair value postings (gap D), for the roll-forward. `entryIds` are the period's FAIR_VALUE_ADJMT ledger rows the
 * report already selected, so the split adds up to the report's own fair value line. For each one it reads the subject's previous valuation and the rates in force
 * on both dates (rates are never edited, only added with a later date, so a past date's rate is what it was), and lets `splitFairValue` decide.
 *
 * A reversed posting and its reversal cancel; each is reported as "not split", so the total still ties.
 */
export async function loadFairValueSplit(db: Db, entryIds: string[], dateTo: string): Promise<FairValueSplitReport> {
  const empty: FairValueSplitReport = { total: sumSplits([]), lines: [] };
  if (!entryIds.length) return empty;
  const L = schema.bioAssetLedger;
  const cols = {
    entry_id: L.entry_id, animal_id: L.animal_id, batch_id: L.batch_id, posting_date: L.posting_date, cost_amount: L.cost_amount,
    each_unit: L.cost_amount_each_unit, quantity: L.quantity, run_id: L.run_id, source_entry_id: L.source_entry_id,
  };
  const period = await db.select(cols).from(L).where(inArray(L.entry_id, entryIds));
  const animalIds = [...new Set(period.map((r) => r.animal_id).filter((x): x is string => !!x))];
  const batchIds = [...new Set(period.filter((r) => !r.animal_id).map((r) => r.batch_id).filter((x): x is string => !!x))];

  // Every fair value row of these subjects to the period end: the previous valuation of each posting is among them.
  const history = await db.select(cols).from(L).where(and(
    bioEventCondition(L, 'FAIR_VALUE_ADJMT'), lte(L.posting_date, dateTo),
    or(...(animalIds.length ? [inArray(L.animal_id, animalIds)] : []), ...(batchIds.length ? [inArray(L.batch_id, batchIds)] : []))!,
  ));
  const reversed = new Set(history.map((h) => h.source_entry_id).filter((x): x is string => !!x));
  const valid = (r: { entry_id: string; source_entry_id: string | null }) => !r.source_entry_id && !reversed.has(r.entry_id);

  // What each valuation set the subject at: a run line's value after (an animal), or head x fair value per head (a lot's row).
  const runIds = [...new Set(history.map((h) => h.run_id).filter((x): x is string => !!x))];
  const runLines = runIds.length && animalIds.length
    ? await db.select({ run_id: schema.bioCostingRunLine.run_id, animal_id: schema.bioCostingRunLine.animal_id, after: schema.bioCostingRunLine.book_value_after })
        .from(schema.bioCostingRunLine).where(and(inArray(schema.bioCostingRunLine.run_id, runIds), inArray(schema.bioCostingRunLine.animal_id, animalIds)))
    : [];
  const afterOf = new Map(runLines.map((l) => [`${l.run_id}|${l.animal_id}`, Number(l.after)]));
  const fairValueOf = (r: (typeof history)[number]): number | null =>
    r.animal_id ? (r.run_id ? afterOf.get(`${r.run_id}|${r.animal_id}`) ?? null : null) : (num(r.quantity) ?? 0) * (num(r.each_unit) ?? 0);

  // What measured each subject: its item's rates, its farm, its birth (an animal) or start (a lot).
  const animals = animalIds.length
    ? await db.select({ a: schema.animalRegister, farm_id: schema.locationMaster.farm_id }).from(schema.animalRegister)
        .leftJoin(schema.locationMaster, eq(schema.locationMaster.location_id, schema.animalRegister.current_location_id))
        .where(inArray(schema.animalRegister.animal_id, animalIds))
    : [];
  const batches = batchIds.length ? await db.select().from(schema.batchHeader).where(inArray(schema.batchHeader.batch_id, batchIds)) : [];
  const batchItems = batchIds.length
    ? await db.select({ batch_id: schema.batchInputLine.batch_id, item_id: schema.batchInputLine.item_id }).from(schema.batchInputLine).where(inArray(schema.batchInputLine.batch_id, batchIds))
    : [];
  const itemOfBatch = new Map<string, string>();
  for (const b of batchItems) if (!itemOfBatch.has(b.batch_id)) itemOfBatch.set(b.batch_id, b.item_id); // the lot run reads the first input line
  const itemIds = [...new Set([...animals.map((x) => x.a.item_id), ...itemOfBatch.values()].filter((x): x is string => !!x))];
  const rates = itemIds.length ? await db.select().from(schema.itemFairValueRate).where(inArray(schema.itemFairValueRate.item_id, itemIds)) : [];
  const ratesOf = new Map<string, RateRow[]>();
  for (const r of rates) ratesOf.set(r.item_id, [...(ratesOf.get(r.item_id) ?? []), r]);
  const animalById = new Map(animals.map((x) => [x.a.animal_id, x]));
  const batchById = new Map(batches.map((b) => [b.batch_id, b]));

  const measure = (r: (typeof history)[number]): FairValueMeasure | null => {
    const date = day(r.posting_date);
    let itemId: string | null | undefined, farmId: string | null, ageWeeks: number, head: number;
    if (r.animal_id) {
      const x = animalById.get(r.animal_id);
      if (!x) return null;
      const birth = birthDate({ dob: x.a.dob, entry_date: x.a.entry_date, age_at_entry_weeks: x.a.age_at_entry_weeks });
      itemId = x.a.item_id; farmId = x.farm_id ?? null; ageWeeks = birth ? Math.floor(daysBetween(birth, date) / 7) : 0; head = 1;
    } else {
      const b = r.batch_id ? batchById.get(r.batch_id) : undefined;
      if (!b) return null;
      itemId = itemOfBatch.get(b.batch_id); farmId = b.farm_id ?? null; ageWeeks = Math.max(0, Math.floor(daysBetween(day(b.start_date), date) / 7)); head = num(r.quantity) ?? 0;
    }
    const picked = pickRate((ratesOf.get(itemId ?? '') ?? []).map((x) => ({ ...x, effective_from: day(x.effective_from) })), farmId, ageWeeks, date);
    if (!picked) return null;
    return measureOf({
      expected_weight_kg: Number(picked.expected_weight_kg), price_per_kg: Number(picked.price_per_kg),
      costs_to_sell_pct: num(picked.costs_to_sell_pct), cdm_based: !!picked.cdm_based, dressing_pct: num(picked.dressing_pct),
    }, head);
  };

  const subjectKey = (r: { animal_id: string | null; batch_id: string | null }) => (r.animal_id ? `A|${r.animal_id}` : `B|${r.batch_id}`);
  const validBySubject = new Map<string, typeof history>();
  for (const h of history.filter(valid)) validBySubject.set(subjectKey(h), [...(validBySubject.get(subjectKey(h)) ?? []), h]);

  const lines: FairValueSplitLine[] = period.map((r) => {
    const adjustment = Number(r.cost_amount) || 0;
    const label = r.animal_id ? animalById.get(r.animal_id)?.a.animal_code ?? r.animal_id : batchById.get(r.batch_id ?? '')?.batch_no ?? r.batch_id ?? '';
    const base = { entry_id: r.entry_id, subject: label, kind: (r.animal_id ? 'ANIMAL' : 'LOT') as 'ANIMAL' | 'LOT', posting_date: day(r.posting_date), adjustment };
    const now = fairValueOf(r);
    // A reversed posting, its reversal, or one whose value cannot be read: kept whole, so the total still ties.
    if (!valid(r) || now === null) return { ...base, weight_and_head: 0, price: 0, cost_and_exits: 0, first_valuation: 0, not_split: adjustment };
    const earlier = (validBySubject.get(subjectKey(r)) ?? [])
      .filter((h) => h.entry_id !== r.entry_id && day(h.posting_date) < day(r.posting_date))
      .sort((a, b) => (day(a.posting_date) < day(b.posting_date) ? 1 : -1))[0];
    const beforeValue = earlier ? fairValueOf(earlier) : null;
    const split = splitFairValue({
      adjustment, fair_value_now: now, now: measure(r),
      before: earlier ? (beforeValue === null ? { fair_value: now - adjustment, measure: null } : { fair_value: beforeValue, measure: measure(earlier) }) : null,
    });
    return { ...base, ...split };
  });
  return { total: sumSplits(lines), lines };
}
