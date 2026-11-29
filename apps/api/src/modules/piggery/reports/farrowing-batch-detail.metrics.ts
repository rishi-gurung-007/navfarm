import {
  FarrowingRow,
  MortalityRow,
  ServiceRow,
  WeanedRow,
  weekStart,
} from './farrowing-report.metrics';

/** The records behind one batch row of the R07 Farrowing Report, for its batch dialog (29 Nov). */

export interface DetailService extends ServiceRow {
  sow_animal_id: string;
  mating_date: string;
}

export interface DetailFarrowing extends FarrowingRow {
  sow_animal_id: string;
  parity_number: number;
  farrowing_date: string;
}

export interface DetailWeaned extends WeanedRow {
  avg_weaning_weight_kg: number | null;
}

export interface SowRecord {
  sow_animal_id: string;
  sow_code: string;
  parity: number | null;
  served: string[];
  farrowed: string | null;
  born_total: number | null;
  born_live: number | null;
  born_dead: number | null;
  mummified: number | null;
  weaned: string | null;
  /** A litter farrowed in the dates and weaned after them: the row's weaning weight and litter mass include it. */
  weaned_outside_dates: boolean;
  piglets_weaned: number | null;
  avg_weaning_weight_kg: number | null;
}

export interface WeeklyDeaths {
  week_start: string;
  deaths: number;
  total: number;
}

const WEEK_MS = 7 * 86_400_000;

/** Deaths by Monday-to-Sunday week, first to last, quiet weeks included, with the running total. */
export function weeklyDeaths(deaths: MortalityRow[]): WeeklyDeaths[] {
  const byWeek = new Map<string, number>();
  for (const d of deaths) {
    const week = weekStart(d.transaction_date);
    byWeek.set(week, (byWeek.get(week) ?? 0) + d.quantity);
  }
  const weeks = [...byWeek.keys()].sort();
  const out: WeeklyDeaths[] = [];
  if (!weeks.length) return out;
  const last = Date.parse(`${weeks[weeks.length - 1]}T00:00:00Z`);
  let total = 0;
  for (
    let at = Date.parse(`${weeks[0]}T00:00:00Z`);
    at <= last;
    at += WEEK_MS
  ) {
    const week = new Date(at).toISOString().slice(0, 10);
    const count = byWeek.get(week) ?? 0;
    total += count;
    out.push({ week_start: week, deaths: count, total });
  }
  return out;
}

/**
 * One line per sow and parity, from the services and farrowings dated in the report's dates and the litters weaned in
 * them. An event outside the dates is left blank, except the weaning of a litter farrowed in them.
 */
export function sowRecords(
  services: DetailService[],
  farrowings: DetailFarrowing[],
  weaned: DetailWeaned[],
  sowCodes: Map<string, string>,
  dateTo: string,
): SowRecord[] {
  const lines = new Map<string, SowRecord>();
  const line = (sowId: string, parity: number | null) => {
    const key = `${sowId}|${parity ?? ''}`;
    let found = lines.get(key);
    if (!found) {
      found = {
        sow_animal_id: sowId,
        sow_code: sowCodes.get(sowId) ?? '',
        parity,
        served: [],
        farrowed: null,
        born_total: null,
        born_live: null,
        born_dead: null,
        mummified: null,
        weaned: null,
        weaned_outside_dates: false,
        piglets_weaned: null,
        avg_weaning_weight_kg: null,
      };
      lines.set(key, found);
    }
    return found;
  };

  for (const s of services)
    line(s.sow_animal_id, s.parity_number).served.push(s.mating_date);
  for (const f of farrowings) {
    Object.assign(line(f.sow_animal_id, f.parity_number), {
      farrowed: f.farrowing_date,
      born_total: f.piglets_born_total,
      born_live: f.piglets_born_live,
      born_dead: f.piglets_stillborn,
      mummified: f.piglets_mummified,
      ...(f.weaning_date
        ? {
            weaned: f.weaning_date,
            weaned_outside_dates: f.weaning_date > dateTo,
            piglets_weaned: f.piglets_weaned,
            avg_weaning_weight_kg: f.avg_weaning_weight_kg,
          }
        : {}),
    });
  }
  for (const w of weaned) {
    Object.assign(line(w.sow_animal_id, w.parity_number), {
      weaned: w.weaning_date,
      weaned_outside_dates: false,
      piglets_weaned: w.piglets_weaned,
      avg_weaning_weight_kg: w.avg_weaning_weight_kg,
    });
  }

  return [...lines.values()]
    .map((l) => ({ ...l, served: [...l.served].sort() }))
    .sort(
      (a, b) =>
        a.sow_code.localeCompare(b.sow_code) ||
        (a.parity ?? 0) - (b.parity ?? 0),
    );
}
