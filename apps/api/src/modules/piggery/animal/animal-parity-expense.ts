/**
 * A sow's parities, and her cost parity by parity: what was spent on her in each parity, split by kind and by whether it went into her book value or
 * straight to the period's expense. Pure: the queries live in AnimalActivityService and animal-posting-context.ts, so the rule can be proved on its own.
 *
 * The rule (decided 2 Dec 2026, see docs/decisions.md; ours, awaiting Rishi / Finance):
 * - P0 is the gilt: from her registration to the day before her first service. A gilt who is never served stays P0.
 * - P1 starts on her first mating date, whether that service takes or not, and ends on the day its litter is weaned.
 * - Every later parity starts the day after the previous weaning and ends on its own weaning day, so the days from a weaning to the next service
 *   belong to the next parity. A failed service or an abortion does not change the number: she stays in the parity until it weans.
 * - A weaning counts only once its date has come; until then the parity runs on.
 * - A sow who arrived with litters behind her and has no service here yet is in her next parity (litters + 1), not P0.
 * The windows leave no gap, so every cost is in exactly one parity and the rows add up to her whole cost.
 */

export type ExpenseKind =
  'FEED' | 'OTHER_CONSUMPTION' | 'OVERHEAD' | 'AMORTISATION';

/** One cost on one day. `amount` is what it cost, positive. */
export interface ExpenseEvent {
  date: string;
  kind: ExpenseKind;
  amount: number;
}

/** One service on the sow, taken or not, with the farrowing it led to (if any). `parity_number` is the farrowing's, else the service's. */
export interface ParityFacts {
  parity_number: number;
  mating_date: string;
  farrowing_date: string | null;
  weaning_date: string | null;
  piglets_born_live: number | null;
  piglets_weaned: number | null;
}

export interface ParityHistory {
  /** Every service on her, taken or not. */
  services: ParityFacts[];
  /** Litters she had before her records here (animal_register.parity_count); read only when she has no service. */
  priorParities: number;
  /** The day she was registered: where her first parity starts. */
  registeredOn: string | null;
}

export interface ParityWindow {
  /** 0 is the gilt. */
  parity_number: number;
  /** Null only when she has no registration date. */
  start: string | null;
  /** Her weaning day; null while the parity is still running. */
  end: string | null;
  farrowing_date: string | null;
  piglets_born_live: number | null;
  piglets_weaned: number | null;
}

export interface ParityExpenseRow {
  /** 'PARITY' for a parity; 'TOTAL' for the sum of them all. */
  row_type: 'PARITY' | 'TOTAL';
  parity_number: number | null;
  window_start: string | null;
  window_end: string | null;
  /** A parity with no weaning yet is still running; its window ends on `as_of`. */
  status: 'COMPLETE' | 'IN_PROGRESS' | null;
  days: number | null;
  feed: number;
  other_consumption: number;
  overhead: number;
  amortisation: number;
  total: number;
  /** Feed and overhead before her costing start date went into her book value (TDD rows 7 and 9). */
  capitalised: number;
  /** Everything else: feed and overhead from her costing start date, and every amortisation charge. It never reached her book value. */
  expensed: number;
  per_day: number | null;
  piglets_born_live: number | null;
  piglets_weaned: number | null;
  cost_per_piglet_weaned: number | null;
}

export interface ParityExpense {
  as_of: string;
  costing_start_date: string | null;
  rows: ParityExpenseRow[];
  total: ParityExpenseRow;
}

const DAY_MS = 86_400_000;
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const day = (v: string) => String(v).slice(0, 10);
const addDays = (iso: string, n: number) =>
  new Date(utc(iso).getTime() + n * DAY_MS).toISOString().slice(0, 10);
const daysInclusive = (a: string, b: string) =>
  Math.round((utc(b).getTime() - utc(a).getTime()) / DAY_MS) + 1;
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** How a parity reads on screen and in the files: P0, P1, ... */
export const parityLabel = (n: number | null | undefined): string | null =>
  n === null || n === undefined ? null : `P${n}`;

/** Her parities in order, each from its first day to its weaning day, with no gap between them. */
export function parityWindows(
  history: ParityHistory,
  asOf: string,
): ParityWindow[] {
  const registered = history.registeredOn ? day(history.registeredOn) : null;
  const services = [...history.services]
    .filter((s) => s.mating_date)
    .sort(
      (a, b) =>
        day(a.mating_date).localeCompare(day(b.mating_date)) ||
        Number(a.parity_number) - Number(b.parity_number),
    );
  const window = (
    parity_number: number,
    start: string | null,
    end: string | null,
    litter?: ParityFacts,
  ): ParityWindow => ({
    parity_number,
    start,
    end,
    farrowing_date: litter?.farrowing_date ? day(litter.farrowing_date) : null,
    piglets_born_live: litter?.farrowing_date
      ? Number(litter.piglets_born_live ?? 0)
      : null,
    piglets_weaned:
      litter?.farrowing_date && end ? Number(litter.piglets_weaned ?? 0) : null,
  });

  if (services.length === 0) {
    const prior = Math.max(0, Number(history.priorParities) || 0);
    return [window(prior > 0 ? prior + 1 : 0, registered, null)];
  }

  const firstService = day(services[0].mating_date);
  const firstNumber = Math.max(1, Number(services[0].parity_number) || 1);
  const windows: ParityWindow[] = [];
  let start: string | null;
  if (firstNumber === 1) {
    // The gilt's days, unless she was registered on or after her first service (bought in pig): then there are none.
    const giltEnd = addDays(firstService, -1);
    if (!registered || registered <= giltEnd)
      windows.push(window(0, registered, giltEnd));
    start = firstService;
  } else {
    // A sow who came with litters: the days before her first service here are already her next parity.
    start = registered && registered < firstService ? registered : firstService;
  }

  const asOfDay = day(asOf);
  const weanings = services
    .filter(
      (s) =>
        s.weaning_date &&
        day(s.weaning_date) <= asOfDay &&
        day(s.weaning_date) >= firstService,
    )
    .sort((a, b) => day(a.weaning_date!).localeCompare(day(b.weaning_date!)));
  let number = firstNumber;
  for (const w of weanings) {
    const end = day(w.weaning_date!);
    if (start && end < start) continue; // a second weaning on or before the last one: nothing left to close
    windows.push(window(Number(w.parity_number), start, end, w));
    start = addDays(end, 1);
    number = Number(w.parity_number) + 1;
  }
  const litter = services.find(
    (s) => Number(s.parity_number) === number && s.farrowing_date,
  );
  windows.push(window(number, start, null, litter));
  return windows;
}

/** The index of the window a date falls in. A date before her first window (posted before her registration) is in the first; none is after the last. */
export function windowIndexOn(windows: ParityWindow[], date: string): number {
  if (windows.length === 0) return -1;
  const d = day(date);
  for (let i = windows.length - 1; i >= 0; i--) {
    const start = windows[i].start;
    if (start === null || d >= start) return i;
  }
  return 0;
}

/** Her parity on a date. */
export function parityOn(windows: ParityWindow[], date: string): number | null {
  const i = windowIndexOn(windows, date);
  return i < 0 ? null : windows[i].parity_number;
}

const blank = (row_type: ParityExpenseRow['row_type']): ParityExpenseRow => ({
  row_type,
  parity_number: null,
  window_start: null,
  window_end: null,
  status: null,
  days: null,
  feed: 0,
  other_consumption: 0,
  overhead: 0,
  amortisation: 0,
  total: 0,
  capitalised: 0,
  expensed: 0,
  per_day: null,
  piglets_born_live: null,
  piglets_weaned: null,
  cost_per_piglet_weaned: null,
});

/**
 * Where the rule puts a cost: feed and overhead dated before her costing start date are capitalised, from it they are expensed; with no start date
 * they are capitalised, as the batch posts them. Amortisation is an expense whatever its date.
 */
function isCapitalised(e: ExpenseEvent, costingStart: string | null): boolean {
  if (e.kind === 'AMORTISATION') return false;
  return !costingStart || day(e.date) < day(costingStart);
}

function add(
  row: ParityExpenseRow,
  e: ExpenseEvent,
  costingStart: string | null,
) {
  if (e.kind === 'FEED') row.feed += e.amount;
  else if (e.kind === 'OTHER_CONSUMPTION') row.other_consumption += e.amount;
  else if (e.kind === 'OVERHEAD') row.overhead += e.amount;
  else row.amortisation += e.amount;
  if (isCapitalised(e, costingStart)) row.capitalised += e.amount;
  else row.expensed += e.amount;
}

function settle(row: ParityExpenseRow): ParityExpenseRow {
  row.feed = r4(row.feed);
  row.other_consumption = r4(row.other_consumption);
  row.overhead = r4(row.overhead);
  row.amortisation = r4(row.amortisation);
  row.total = r4(
    row.feed + row.other_consumption + row.overhead + row.amortisation,
  );
  row.capitalised = r4(row.capitalised);
  row.expensed = r4(row.expensed);
  row.per_day = row.days && row.days > 0 ? r4(row.total / row.days) : null;
  row.cost_per_piglet_weaned =
    row.piglets_weaned && row.piglets_weaned > 0
      ? r4(row.total / row.piglets_weaned)
      : null;
  return row;
}

export function buildParityExpense(input: {
  history: ParityHistory;
  events: ExpenseEvent[];
  costingStartDate: string | null;
  asOf: string;
}): ParityExpense {
  const costingStart = input.costingStartDate
    ? day(input.costingStartDate)
    : null;
  const asOf = day(input.asOf);
  const windows = parityWindows(input.history, asOf);
  const events = input.events.filter(
    (e) => e.amount !== 0 && Number.isFinite(e.amount),
  );
  const at = events.map((e) => windowIndexOn(windows, e.date));

  const rows = windows.map((w, i) => {
    const r = blank('PARITY');
    // A cost posted before her registration date still belongs to her first parity, so the window opens on it.
    const earliest = events
      .filter((_, j) => at[j] === i)
      .reduce<string | null>(
        (min, e) => (min === null || day(e.date) < min ? day(e.date) : min),
        null,
      );
    const start =
      w.start && earliest && earliest < w.start
        ? earliest
        : (w.start ?? earliest);
    r.parity_number = w.parity_number;
    r.window_start = start;
    r.window_end = w.end ?? asOf;
    r.status = w.end ? 'COMPLETE' : 'IN_PROGRESS';
    r.days =
      start && r.window_end >= start
        ? daysInclusive(start, r.window_end)
        : null;
    r.piglets_born_live = w.piglets_born_live;
    r.piglets_weaned = w.piglets_weaned;
    return r;
  });
  const total = blank('TOTAL');
  events.forEach((e, j) => {
    add(rows[at[j]], e, costingStart);
    add(total, e, costingStart);
  });
  rows.forEach(settle);
  settle(total);
  return { as_of: asOf, costing_start_date: costingStart, rows, total };
}
