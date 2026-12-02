import { BadRequestException } from '@nestjs/common';

/** The one shape every Logistics report returns (Phase 7). Missing facts are null, never 0. */
export type ReportData<Row> = {
  generated_at: string;
  rows: Row[];
  totals: Record<string, number | null>;
  left_out: number;
  currency: string | null;
};

export const envelope = <Row>(message: string, data: ReportData<Row>) => ({
  success: true as const,
  message,
  data,
});

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
/** The longest date range a report accepts, both ends counted: one leap year. */
export const MAX_RANGE_DAYS = 366;

/** A real calendar date `YYYY-MM-DD` as UTC milliseconds, else null (so 2026-02-30 is malformed). */
const utcDay = (value: unknown): number | null => {
  if (typeof value !== 'string' || !DATE.test(value)) return null;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value
    ? t
    : null;
};

export function assertRange(from: string, to: string): void {
  if (utcDay(from) === null)
    throw new BadRequestException('"from" must be a date as YYYY-MM-DD.');
  if (utcDay(to) === null)
    throw new BadRequestException('"to" must be a date as YYYY-MM-DD.');
  if (from > to)
    throw new BadRequestException('"from" must not be after "to".');
  // Both days count, so a year is 365 or 366 days; anything longer reads the whole history into memory.
  if (
    Math.round(((utcDay(to) as number) - (utcDay(from) as number)) / DAY_MS) +
      1 >
    MAX_RANGE_DAYS
  )
    throw new BadRequestException(
      `The date range can span at most ${MAX_RANGE_DAYS} days.`,
    );
}

export function assertWithinDays(n: number): void {
  if (!Number.isInteger(n) || n < 0 || n > 365)
    throw new BadRequestException(
      '"withinDays" must be a whole number from 0 to 365.',
    );
}

/** Inclusive days of [start,end] that fall inside [from,to]; null when either end is missing or malformed; 0 when disjoint. */
export function clipDays(
  start: string | null,
  end: string | null,
  from: string,
  to: string,
): number | null {
  const s = utcDay(start?.slice(0, 10));
  const e = utcDay(end?.slice(0, 10));
  const f = utcDay(from);
  const t = utcDay(to);
  if (s === null || e === null || f === null || t === null) return null;
  const lo = Math.max(s, f);
  const hi = Math.min(e, t);
  return hi < lo ? 0 : Math.round((hi - lo) / DAY_MS) + 1;
}

/** Today as the server's local `YYYY-MM-DD`, as the trip and alert services read it. */
export function localToday(ms: number = Date.now()): string {
  const d = new Date(ms);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
