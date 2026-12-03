import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from '../../../core/database/schema';
import {
  parityLabel,
  parityOn,
  parityWindows,
  type ParityFacts,
  type ParityHistory,
  type ParityWindow,
} from './animal-parity-expense';

/**
 * What a posting on an animal says about her on its date: her parity (see animal-parity-expense.ts for the rule) and the stage she was in. Read
 * once for a set of animals, then asked per posting, so a ledger of hundreds of rows costs three queries.
 */

/** A move into a stage, from her stage history (animal_movement_log). */
export interface StageMove {
  event_date: string;
  stage_code: string | null;
  stage_name: string | null;
}

export interface PostingTag {
  /** Null for a male: parity is a sow's. */
  parity_number: number | null;
  stage_code: string | null;
  stage_name: string | null;
}

const day = (v: unknown) => String(v ?? '').slice(0, 10);
const CHUNK = 500;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK)
    out.push(items.slice(i, i + CHUNK));
  return out;
}

/** The stage she was in on a date: the last stage she was moved into on or before it. Before her first recorded move, none. `moves` in date order. */
export function stageOn(moves: StageMove[], date: string): StageMove | null {
  const d = day(date);
  let found: StageMove | null = null;
  for (const m of moves) {
    if (day(m.event_date) <= d) found = m;
    else break;
  }
  return found;
}

/**
 * One label for a group of animals on one entry (a feed issue can feed several): the value when they all share it, 'Mixed' when they differ,
 * null when none has one.
 */
export function sharedLabel(values: Array<string | null>): string | null {
  const present = [...new Set(values.filter((v): v is string => !!v))];
  if (present.length === 0) return null;
  return present.length === 1 ? present[0] : 'Mixed';
}

export class PostingContext {
  constructor(
    private readonly windows: Map<string, ParityWindow[]>,
    private readonly moves: Map<string, StageMove[]>,
  ) {}

  tag(animalId: string | null | undefined, date: unknown): PostingTag {
    if (!animalId)
      return { parity_number: null, stage_code: null, stage_name: null };
    const w = this.windows.get(animalId);
    const stage = stageOn(this.moves.get(animalId) ?? [], day(date));
    return {
      parity_number: w ? parityOn(w, day(date)) : null,
      stage_code: stage?.stage_code ?? null,
      stage_name: stage?.stage_name ?? null,
    };
  }

  /** The parity and stage shared by every animal of an entry on its date (see sharedLabel). */
  shared(
    animalIds: string[],
    date: unknown,
  ): { parity: string | null; stage: string | null } {
    const tags = animalIds.map((id) => this.tag(id, date));
    return {
      parity: sharedLabel(tags.map((t) => parityLabel(t.parity_number))),
      stage: sharedLabel(tags.map((t) => t.stage_name)),
    };
  }
}

/**
 * Each female's parity history: every service on her (taken or not) with the farrowing it led to, the litters she came with and her registration
 * date. A farrowing with no service record has no mating date to start a parity from and is not read (none exist on 2 Dec 2026).
 */
export async function loadParityHistories(
  db: MySql2Database<typeof schema>,
  animalIds: string[],
): Promise<Map<string, ParityHistory>> {
  const out = new Map<string, ParityHistory>();
  const ids = [...new Set(animalIds.filter(Boolean))];
  for (const part of chunks(ids)) {
    const females = await db
      .select({
        animal_id: schema.animalRegister.animal_id,
        parity_count: schema.animalRegister.parity_count,
        entry_date: schema.animalRegister.entry_date,
      })
      .from(schema.animalRegister)
      .where(
        and(
          inArray(schema.animalRegister.animal_id, part),
          eq(schema.animalRegister.gender, 'F'),
        ),
      );
    if (females.length === 0) continue;
    for (const f of females)
      out.set(f.animal_id, {
        services: [],
        priorParities: Number(f.parity_count ?? 0),
        registeredOn: f.entry_date ? day(f.entry_date) : null,
      });

    const services = await db
      .select({
        sow_animal_id: schema.breedingRecord.sow_animal_id,
        breeding_parity: schema.breedingRecord.parity_number,
        mating_date: schema.breedingRecord.mating_date,
        farrowing_date: schema.farrowingRecord.farrowing_date,
        farrowing_parity: schema.farrowingRecord.parity_number,
        weaning_date: schema.farrowingRecord.weaning_date,
        piglets_born_live: schema.farrowingRecord.piglets_born_live,
        piglets_weaned: schema.farrowingRecord.piglets_weaned,
      })
      .from(schema.breedingRecord)
      .leftJoin(
        schema.farrowingRecord,
        eq(
          schema.farrowingRecord.breeding_id,
          schema.breedingRecord.breeding_id,
        ),
      )
      .where(
        inArray(
          schema.breedingRecord.sow_animal_id,
          females.map((f) => f.animal_id),
        ),
      )
      .orderBy(asc(schema.breedingRecord.mating_date));
    for (const s of services) {
      const fact: ParityFacts = {
        parity_number: Number(s.farrowing_parity ?? s.breeding_parity),
        mating_date: day(s.mating_date),
        farrowing_date: s.farrowing_date ? day(s.farrowing_date) : null,
        weaning_date: s.weaning_date ? day(s.weaning_date) : null,
        piglets_born_live: s.farrowing_date
          ? Number(s.piglets_born_live ?? 0)
          : null,
        piglets_weaned: s.weaning_date ? Number(s.piglets_weaned ?? 0) : null,
      };
      out.get(s.sow_animal_id)?.services.push(fact);
    }
  }
  return out;
}

/** Each animal's moves into a stage, in date order (and the order they were recorded on one day). */
export async function loadStageMoves(
  db: MySql2Database<typeof schema>,
  animalIds: string[],
): Promise<Map<string, StageMove[]>> {
  const out = new Map<string, StageMove[]>();
  const ids = [...new Set(animalIds.filter(Boolean))];
  for (const part of chunks(ids)) {
    const rows = await db
      .select({
        animal_id: schema.animalMovementLog.animal_id,
        event_date: schema.animalMovementLog.event_date,
        stage_code: schema.stageMaster.stage_code,
        stage_name: schema.stageMaster.stage_name,
      })
      .from(schema.animalMovementLog)
      .innerJoin(
        schema.stageMaster,
        eq(schema.stageMaster.stage_id, schema.animalMovementLog.to_stage_id),
      )
      .where(
        and(
          inArray(schema.animalMovementLog.animal_id, part),
          isNotNull(schema.animalMovementLog.to_stage_id),
        ),
      )
      .orderBy(
        asc(schema.animalMovementLog.event_date),
        asc(schema.animalMovementLog.created_at),
      );
    for (const r of rows) {
      const list = out.get(r.animal_id) ?? [];
      list.push({
        event_date: day(r.event_date),
        stage_code: r.stage_code,
        stage_name: r.stage_name,
      });
      out.set(r.animal_id, list);
    }
  }
  return out;
}

/** Parity windows and stage history for a set of animals, as of a day (a weaning after it has not happened yet). */
export async function loadPostingContext(
  db: MySql2Database<typeof schema>,
  animalIds: string[],
  asOf: string,
): Promise<PostingContext> {
  const [histories, moves] = await Promise.all([
    loadParityHistories(db, animalIds),
    loadStageMoves(db, animalIds),
  ]);
  const windows = new Map<string, ParityWindow[]>();
  for (const [id, history] of histories)
    windows.set(id, parityWindows(history, asOf));
  return new PostingContext(windows, moves);
}
