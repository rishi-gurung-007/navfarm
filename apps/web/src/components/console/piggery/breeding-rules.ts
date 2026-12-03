/**
 * What the Breeding forms check before they let a mating, a farrowing or a semen collection be saved.
 *
 * Every `error` here is a rule the API also enforces (breeding.service.ts) — the form only says so earlier, in words,
 * next to the field. A `warn` is guidance the API does not enforce: an unusual figure the user should look at twice.
 * The thresholds marked "guidance" are ours, not the client's; they only colour a hint and never block a save.
 */

import { formatDate } from '@/utils/date-short';

export type Row = Record<string, any>;
export type Issue = { level: 'error' | 'warn'; field: string; text: string };

const DAY = 86_400_000;

export const todayIso = () => new Date().toISOString().slice(0, 10);

export function addDays(date: string, days: number): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to.slice(0, 10)}T00:00:00Z`) -
      Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) /
      DAY,
  );
}

const isWhole = (n: number) => Number.isInteger(n);
const num = (v: string | number | undefined | null) =>
  v === '' || v == null ? NaN : Number(v);

// ── Which animals and batches a form offers ─────────────────────────────────────────────────────────────

/** An active animal-wise batch: the only kind breeding is recorded in. */
export const isBreedingBatch = (b: Row) =>
  b.tracking_mode === 'ANIMAL_WISE' && b.status === 'ACTIVE';

export const isLiveSow = (a: Row) =>
  (a.animal_type === 'SOW' || a.animal_type === 'GILT') &&
  a.gender === 'F' &&
  a.is_active !== false;
export const isLiveBoar = (a: Row) =>
  a.animal_type === 'BOAR' && a.gender === 'M' && a.is_active !== false;

/** The service that is still open for a sow: pending or confirmed, and not yet farrowed. */
export function openMatingOf(sowId: string, matings: Row[]): Row | undefined {
  return matings
    .filter(
      (m) =>
        m.sow_id === sowId &&
        !m.farrow_id &&
        (m.conception_result ?? 'PENDING') !== 'FAILED' &&
        (m.conception_result ?? 'PENDING') !== 'REPEAT',
    )
    .sort((a, b) =>
      String(b.mating_date).localeCompare(String(a.mating_date)),
    )[0];
}

/**
 * Why a sow cannot be served now, or null when she can. Mirrors BreedingService.assertSowCanBeServed and, given the
 * stage list, assertSowReadyForInsemination's stage rule (client, 18 Nov): only an animal in the Insemination stage is
 * served. Immaturity needs the breed's maturity age, so it is left to the API, which names the date she matures.
 */
export function whyNotServed(
  sow: Row,
  matings: Row[],
  stages?: Row[],
): string | null {
  const open = openMatingOf(sow.animal_id, matings);
  if (open) return `open service ${formatDate(open.mating_date)}, not farrowed`;
  if (sow.status === 'PREGNANT') return 'pregnant';
  if (sow.status === 'LACTATING') return 'nursing, wean first';
  if (stages?.length) {
    const stage = stages.find((st) => st.stage_id === sow.current_stage_id);
    if (!stage) return 'no stage, move to Insemination first';
    if (String(stage.stage_code).toUpperCase() !== 'INSEMINATION')
      return `in ${stage.stage_name}, move to Insemination first`;
  }
  return null;
}

/**
 * A female's maturity on a date, mirroring BreedingService.assertSowReadyForInsemination (client, 18 Nov):
 * she matures on her date of birth plus her breed's Mature Age (months). Unknown (null) when either is missing,
 * and then the API does not check it either.
 */
export function maturityOf(
  sow: Row,
  breeds: Row[],
  onDate: string,
): { ageMonths: number | null; matureOn: string | null; immature: boolean } {
  const dob = sow.dob ? String(sow.dob).slice(0, 10) : '';
  const on = String(onDate || '').slice(0, 10);
  let ageMonths: number | null = null;
  if (dob && on) {
    const [by, bm, bd] = dob.split('-').map(Number);
    const [oy, om, od] = on.split('-').map(Number);
    ageMonths = (oy - by) * 12 + (om - bm) - (od < bd ? 1 : 0);
  }
  const months = Number(
    breeds.find((b) => b.breed_id === sow.breed_id)?.mature_age_months,
  );
  if (!dob || !months || months <= 0)
    return { ageMonths, matureOn: null, immature: false };
  const d = new Date(`${dob}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  const matureOn = d.toISOString().slice(0, 10);
  return { ageMonths, matureOn, immature: !!on && on < matureOn };
}

/** Why a sow cannot farrow now (no open service to farrow from, or she is already nursing), or null. */
export function whyNotFarrowing(sow: Row, matings: Row[]): string | null {
  if (sow.status === 'LACTATING')
    return 'already nursing a litter, wean it first';
  if (!openMatingOf(sow.animal_id, matings)) return 'no open mating recorded';
  return null;
}

/**
 * The semen lots a service on `matingDate` can draw from: doses left, collected on or before it, in stock by it, not expired by it.
 * "In stock" is `stocked_on`, the day the doses first reached a store: for a QC lot that is the day QC accepted it, which can be months
 * after the collection date, and the inventory refuses a mating dated before it.
 */
export function lotState(
  lot: Row,
  matingDate: string,
): { left: number; usable: boolean; why: string | null } {
  const left =
    Number(lot.doses_collected) -
    Number(lot.doses_used_internal || 0) -
    Number(lot.doses_sold || 0);
  if (left <= 0) return { left, usable: false, why: 'no doses left' };
  if (lot.expiry_date && String(lot.expiry_date).slice(0, 10) < matingDate)
    return {
      left,
      usable: false,
      why: `expired ${formatDate(lot.expiry_date)}`,
    };
  if (
    lot.collection_date &&
    String(lot.collection_date).slice(0, 10) > matingDate
  )
    return { left, usable: false, why: 'collected after the mating' };
  if (lot.stocked_on && String(lot.stocked_on).slice(0, 10) > matingDate)
    return {
      left,
      usable: false,
      why: `in stock only from ${formatDate(lot.stocked_on)}`,
    };
  return { left, usable: true, why: null };
}

/** Days since a boar's latest collection (as the main boar or pooled), or null when he has none on record. */
export function daysSinceCollection(
  boarId: string,
  lots: Row[],
  onDate: string,
): number | null {
  const dates = lots
    // a boar tapped counts whether or not his ejaculate was used: his results are on the lot as well as its boars
    .filter(
      (l) =>
        l.boar_id === boarId ||
        (l.boars || []).some((b: Row) => b.boar_id === boarId) ||
        (l.results || []).some((b: Row) => b.boar_id === boarId),
    )
    .map((l) => String(l.collection_date).slice(0, 10))
    .filter((d) => d <= onDate)
    .sort();
  return dates.length ? daysBetween(dates[dates.length - 1], onDate) : null;
}

// ── Mating ──────────────────────────────────────────────────────────────────────────────────────────────

export interface MatingCheck {
  form: Row;
  sow?: Row;
  boar?: Row;
  lot?: Row;
  matings: Row[];
  gestationDays: number | null;
}

export function checkMating({
  form,
  sow,
  boar,
  lot,
  matings,
  gestationDays,
}: MatingCheck): Issue[] {
  const out: Issue[] = [];
  const err = (field: string, text: string) =>
    out.push({ level: 'error', field, text });
  const warn = (field: string, text: string) =>
    out.push({ level: 'warn', field, text });
  const today = todayIso();

  if (!form.batch_id) err('batch_id', 'Choose the batch first.');
  if (!form.sow_animal_id) err('sow_animal_id', 'Choose the sow or gilt.');
  else if (sow) {
    const why = whyNotServed(sow, matings);
    if (why)
      err('sow_animal_id', `${sow.animal_code} cannot be served: ${why}.`);
  }
  if (!form.mating_date) err('mating_date', 'Enter the mating date.');
  else if (form.mating_date > today)
    err('mating_date', 'The mating date cannot be in the future.');

  const isAi = form.mating_type === 'AI';
  if (!isAi && !form.boar_animal_id)
    err('boar_animal_id', 'A natural mating needs the boar.');
  if (isAi && !form.semen_lot_id)
    err(
      'semen_lot_id',
      'Choose the semen lot. Its doses leave stock and it names the sire.',
    );
  if (boar && boar.is_active === false)
    err('boar_animal_id', `${boar.animal_code} is no longer active.`);

  if (isAi) {
    const qty = num(form.semen_dose_qty);
    if (!(qty >= 1) || !isWhole(qty))
      err('semen_dose_qty', 'Doses used must be a whole number, at least 1.');
    if (lot && form.mating_date) {
      const st = lotState(lot, form.mating_date);
      if (!st.usable)
        err(
          'semen_lot_id',
          `Lot ${lot.lot_no ?? ''} cannot be used: ${st.why}.`,
        );
      else if (qty > st.left)
        err(
          'semen_dose_qty',
          `Lot ${lot.lot_no ?? ''} has ${st.left} dose${st.left === 1 ? '' : 's'} left.`,
        );
    }
  }

  if (form.second_mating_date && form.mating_date) {
    if (form.second_mating_date < form.mating_date)
      err(
        'second_mating_date',
        'The second insemination cannot be before the first.',
      );
    else if (form.second_mating_date > addDays(form.mating_date, 7))
      err(
        'second_mating_date',
        'The second insemination is within a week of the first.',
      );
    else if (form.second_mating_date > today)
      err(
        'second_mating_date',
        'The second insemination cannot be in the future.',
      );
  }

  if (form.mating_date && form.expected_farrowing_date) {
    if (form.expected_farrowing_date <= form.mating_date)
      err(
        'expected_farrowing_date',
        'Expected farrowing must be after the mating date.',
      );
    else if (
      gestationDays != null &&
      Math.abs(
        daysBetween(form.mating_date, form.expected_farrowing_date) -
          gestationDays,
      ) > 3
    ) {
      warn(
        'expected_farrowing_date',
        `That is ${daysBetween(form.mating_date, form.expected_farrowing_date)} days of gestation; the breed's is ${gestationDays}.`,
      );
    }
  }
  if (
    form.mating_date &&
    form.preg_check_date &&
    form.preg_check_date < form.mating_date
  ) {
    err(
      'preg_check_date',
      'The pregnancy check cannot be before the mating date.',
    );
  }
  return out;
}

// ── Farrowing ───────────────────────────────────────────────────────────────────────────────────────────

export interface FarrowingCheck {
  form: Row;
  sow?: Row;
  mating?: Row;
}

export function checkFarrowing({ form, sow, mating }: FarrowingCheck): Issue[] {
  const out: Issue[] = [];
  const err = (field: string, text: string) =>
    out.push({ level: 'error', field, text });
  const warn = (field: string, text: string) =>
    out.push({ level: 'warn', field, text });
  const today = todayIso();

  if (!form.batch_id) err('batch_id', 'Choose the batch first.');
  if (!form.sow_animal_id) err('sow_animal_id', 'Choose the sow.');
  else if (sow && sow.status === 'LACTATING')
    err(
      'sow_animal_id',
      `${sow.animal_code} is already nursing a litter. Wean it first.`,
    );
  if (form.sow_animal_id && sow && !mating)
    err(
      'breeding_id',
      `${sow.animal_code} has no open mating. Record her mating before her farrowing.`,
    );

  if (!form.farrowing_date) err('farrowing_date', 'Enter the farrowing date.');
  else {
    if (form.farrowing_date > today)
      err('farrowing_date', 'The farrowing date cannot be in the future.');
    if (mating) {
      const served = String(mating.mating_date).slice(0, 10);
      if (form.farrowing_date <= served)
        err(
          'farrowing_date',
          `The mating was on ${served}; the farrowing must be after it.`,
        );
      else {
        // Guidance: a sow normally farrows at 114–116 days; well outside 105–122 deserves a second look.
        const gestation = daysBetween(served, form.farrowing_date);
        if (gestation < 105 || gestation > 122)
          warn(
            'farrowing_date',
            `${gestation} days after the mating. A sow normally farrows about 114–116 days after service. Check the date and the mating chosen.`,
          );
      }
    }
  }

  const live = num(form.piglets_born_live);
  const still = form.piglets_stillborn === '' ? 0 : num(form.piglets_stillborn);
  const mummy = form.piglets_mummified === '' ? 0 : num(form.piglets_mummified);
  const fin = form.foster_received === '' ? 0 : num(form.foster_received);
  const fout = form.fostered_out === '' ? 0 : num(form.fostered_out);

  if (Number.isNaN(live))
    err('piglets_born_live', 'Enter the piglets born alive (0 if none).');
  else if (live < 0 || !isWhole(live))
    err('piglets_born_live', 'Born alive must be a whole number.');
  if (Number.isNaN(still) || still < 0 || !isWhole(still))
    err('piglets_stillborn', 'Stillborn must be a whole number.');
  if (Number.isNaN(mummy) || mummy < 0 || !isWhole(mummy))
    err('piglets_mummified', 'Mummified must be a whole number.');
  if (Number.isNaN(fin) || fin < 0 || !isWhole(fin))
    err('foster_received', 'Fostered in must be a whole number.');
  if (Number.isNaN(fout) || fout < 0 || !isWhole(fout))
    err('fostered_out', 'Fostered out must be a whole number.');

  // TDD row 12: when the farm enters Total Born it must equal born alive + born dead + mummified.
  if (
    form.piglets_total_born !== '' &&
    form.piglets_total_born != null &&
    !Number.isNaN(live) &&
    num(form.piglets_total_born) !== live + still + mummy
  ) {
    err(
      'piglets_total_born',
      `Total born must equal born alive + born dead + mummified (${live + still + mummy}).`,
    );
  }
  if (!Number.isNaN(live) && live + still + mummy === 0)
    err(
      'piglets_born_live',
      'A farrowing needs at least one piglet born: live, stillborn or mummified.',
    );
  if (!Number.isNaN(live) && fout > live + fin)
    err(
      'fostered_out',
      `Only ${live + fin} piglets are there to foster out (${live} born alive + ${fin} received).`,
    );
  if (live + still + mummy > 0) {
    const total = live + still + mummy;
    if (total > 25)
      warn(
        'piglets_total_born',
        `${total} piglets in total (${live} alive + ${still} stillborn + ${mummy} mummified) is an unusually large litter. Check the counts.`,
      );
    if (still + mummy > total * 0.3)
      warn(
        'piglets_stillborn',
        `${still + mummy} of ${total} piglets (${Math.round(((still + mummy) / total) * 100)}%) were born dead (${still} stillborn + ${mummy} mummified). Check the counts.`,
      );
  }

  const netLitter = Math.max(
    0,
    (Number.isNaN(live) ? 0 : live) + (fin || 0) - (fout || 0),
  );
  if (netLitter > 0 && !form.piglet_item_id) {
    err(
      'piglet_item_id',
      'Choose the piglet item. The litter is held as a lot of it. Without it the piglets exist nowhere and cannot be weaned or moved.',
    );
  }

  const avg = num(form.avg_birth_weight_kg);
  const total = num(form.total_litter_weight_kg);
  if (!Number.isNaN(avg) && avg <= 0)
    err('avg_birth_weight_kg', 'Average birth weight must be above 0.');
  else if (!Number.isNaN(avg) && (avg < 0.8 || avg > 2.5))
    warn(
      'avg_birth_weight_kg',
      'Newborn piglets are usually about 1.0–1.8 kg. Check the weight.',
    );
  if (!Number.isNaN(total) && total <= 0)
    err('total_litter_weight_kg', 'Total litter weight must be above 0.');
  if (
    !Number.isNaN(avg) &&
    !Number.isNaN(total) &&
    live > 0 &&
    Math.abs(avg * live - total) > Math.max(0.5, total * 0.1)
  ) {
    warn(
      'total_litter_weight_kg',
      `${live} × ${avg} kg is ${(avg * live).toFixed(1)} kg, not ${total} kg.`,
    );
  }
  return out;
}

// ── Semen collection ────────────────────────────────────────────────────────────────────────────────────

/**
 * The rules of the boar's breeding line (a breeding_line_setup row, read from /breeding-line-setup/effective). Null when
 * neither the line nor the company has one: then no pooling rule is checked, and none is made up here.
 */
export interface LineRules {
  pooling_allowed: boolean;
  min_boars_per_lot: number | null;
  max_boars_per_lot: number | null;
  // What the line puts on a lot it posts (Phase 5): shown on the form so the technician knows before saving.
  label_template?: string | null;
  colorant_name?: string | null;
  // The line's collection rules (Breeding Line Setup), checked on the form as well as by the API.
  collection_mode?: string;
  collection_weekdays?: string[] | null;
  boars_per_collection_day?: number | null;
  reference_required?: boolean;
  reference_label?: string | null;
  destination_rule?: string;
  destination_farm_ids?: string[] | null;
  restrict_to_destination?: string;
}

const WEEKDAY_CODES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const WEEKDAY_NAMES: Record<string, string> = {
  SUN: 'Sunday',
  MON: 'Monday',
  TUE: 'Tuesday',
  WED: 'Wednesday',
  THU: 'Thursday',
  FRI: 'Friday',
  SAT: 'Saturday',
};

/** MON..SUN for a stored date. */
export const weekdayOf = (date: string): string =>
  WEEKDAY_CODES[new Date(`${String(date).slice(0, 10)}T00:00:00Z`).getUTCDay()];

/** "Sunday and Wednesday" / "Monday, Tuesday and Friday". */
export function weekdayList(codes: string[]): string {
  const names = codes.map((c) => WEEKDAY_NAMES[c] ?? c);
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    : (names[0] ?? '');
}

/** What one boar gave at a collection, as the form holds it (every figure typed, so every one a string). */
export interface SemenBoarResultForm {
  collector_id: string;
  volume_ml: string;
  doses: string;
  morphology_pct: string;
  motility_pct: string;
  concentration_m_per_ml: string;
  accepted: boolean;
  reject_reason: string;
}

export const emptyBoarResult = (): SemenBoarResultForm => ({
  collector_id: '',
  volume_ml: '',
  doses: '',
  morphology_pct: '',
  motility_pct: '',
  concentration_m_per_ml: '',
  accepted: true,
  reject_reason: '',
});

/** The result the form holds for a boar; an untouched boar is accepted with nothing entered. */
export const boarResultOf = (
  form: Row,
  boarId: string,
): SemenBoarResultForm => ({
  ...emptyBoarResult(),
  ...(form.results?.[boarId] ?? {}),
});

/** The boars whose ejaculate goes into the lot, in the order chosen. */
export const acceptedBoarIds = (form: Row): string[] =>
  form.boar_animal_ids.filter((id: string) => boarResultOf(form, id).accepted);

/** The lot's doses: what its accepted boars gave, added up. */
export const lotDosesOf = (form: Row): number =>
  acceptedBoarIds(form).reduce((t: number, id: string) => {
    const d = num(boarResultOf(form, id).doses);
    return t + (Number.isNaN(d) ? 0 : d);
  }, 0);

export interface SemenCheck {
  form: Row;
  boars: Row[];
  lots: Row[];
  rules?: LineRules | null;
  /** Every boar of the line the form is for, so the boars it has already tapped on the day can be counted. */
  lineBoarIds?: string[];
}

export function checkSemen({
  form,
  boars,
  lots,
  rules,
  lineBoarIds,
}: SemenCheck): Issue[] {
  const out: Issue[] = [];
  const err = (field: string, text: string) =>
    out.push({ level: 'error', field, text });
  const warn = (field: string, text: string) =>
    out.push({ level: 'warn', field, text });
  const today = todayIso();

  if (!form.batch_id) err('batch_id', 'Choose the batch first.');
  // The form starts with the breed empty ("") and a batch of one line fills it in; older callers without the field are not asked.
  if (form.batch_id && form.breed_id === '')
    err('breed_id', 'Choose the breed (line) of the boars.');
  if (!form.boar_animal_ids.length)
    err('boar_animal_ids', 'Choose at least one boar.');
  if (!form.collection_date)
    err('collection_date', 'Enter the collection date.');
  else if (form.collection_date > today)
    err('collection_date', 'The collection date cannot be in the future.');

  // A rejected ejaculate is in no lot, so only the accepted boars count towards the line's pooling limits.
  const count = acceptedBoarIds(form).length;
  if (rules && count > 1 && !rules.pooling_allowed)
    err(
      'boar_animal_ids',
      'This line is never pooled: choose one boar per lot.',
    );
  if (rules?.max_boars_per_lot != null && count > rules.max_boars_per_lot)
    err(
      'boar_animal_ids',
      `This line allows at most ${rules.max_boars_per_lot} boar${rules.max_boars_per_lot === 1 ? '' : 's'} in a lot.`,
    );
  if (
    rules?.min_boars_per_lot != null &&
    count > 0 &&
    count < rules.min_boars_per_lot
  )
    err(
      'boar_animal_ids',
      `This line needs at least ${rules.min_boars_per_lot} boars in a lot.`,
    );

  // ── The line's own collection rules, as its Breeding Line Setup sets them ──
  if (rules?.reference_required && !form.plan_id) {
    const what = rules.reference_label?.trim() || 'reference';
    err(
      'plan_id',
      `A ${what} is required for this line: plan the collection in Boar Selection with it, then record it from the plan.`,
    );
  }
  const plannedForThisDay =
    !!form.plan_id &&
    !!form.plan_info &&
    String(form.plan_info.collection_date).slice(0, 10) ===
      form.collection_date;
  if (
    form.plan_id &&
    form.plan_info &&
    form.collection_date &&
    !plannedForThisDay
  ) {
    warn(
      'collection_date',
      `Plan ${form.plan_info.plan_no ?? ''} was for ${formatDate(form.plan_info.collection_date)}; this collection is dated ${formatDate(form.collection_date)}.`,
    );
  }
  if (
    rules?.collection_mode === 'SCHEDULED' &&
    rules.collection_weekdays?.length &&
    form.collection_date &&
    !plannedForThisDay
  ) {
    const day = weekdayOf(form.collection_date);
    if (!rules.collection_weekdays.includes(day)) {
      err(
        'collection_date',
        `This line is collected on ${weekdayList(rules.collection_weekdays)}; ${formatDate(form.collection_date)} is a ${WEEKDAY_NAMES[day]}.`,
      );
    }
  }
  if (
    rules?.boars_per_collection_day != null &&
    form.collection_date &&
    lineBoarIds &&
    form.boar_animal_ids.length
  ) {
    const n = rules.boars_per_collection_day;
    const tappedToday = new Set<string>();
    for (const l of lots) {
      if (String(l.collection_date).slice(0, 10) !== form.collection_date)
        continue;
      for (const id of [
        l.boar_id,
        ...(l.boars || []).map((b: Row) => b.boar_id),
        ...(l.results || []).map((b: Row) => b.boar_id),
      ]) {
        if (
          id &&
          lineBoarIds.includes(id) &&
          !form.boar_animal_ids.includes(id)
        )
          tappedToday.add(id);
      }
    }
    const total = tappedToday.size + form.boar_animal_ids.length;
    const plural = (k: number) => `boar${k === 1 ? '' : 's'}`;
    if (total > n) {
      err(
        'boar_animal_ids',
        `This line taps ${n} ${plural(n)} a day; ${tappedToday.size} already ${tappedToday.size === 1 ? 'has' : 'have'} been collected on ${formatDate(form.collection_date)}, so at most ${Math.max(0, n - tappedToday.size)} more.`,
      );
    } else if (total < n) {
      warn(
        'boar_animal_ids',
        `This line taps ${n} ${plural(n)} a day; ${total} so far on ${formatDate(form.collection_date)}.`,
      );
    }
  }
  if (rules?.destination_rule === 'LIST' && !form.plan_id) {
    warn(
      'plan_id',
      "This line's semen goes to a list of farms: record the collection from a plan that names the farm, or the lot has no destination.",
    );
  }

  for (const b of boars) {
    if (
      b.entry_date &&
      form.collection_date &&
      form.collection_date < String(b.entry_date).slice(0, 10)
    ) {
      err(
        'collection_date',
        `${b.animal_code} entered on ${formatDate(b.entry_date)}.`,
      );
    }
  }

  // What each boar gave. Fields are `results.<animal id>.<figure>`, so a message sits beside the figure it is about.
  if (form.boar_animal_ids.length && count === 0)
    err(
      'boar_animal_ids',
      "At least one boar's ejaculate must be accepted into the lot.",
    );
  for (const b of boars) {
    const r = boarResultOf(form, b.animal_id);
    const at = (k: string) => `results.${b.animal_id}.${k}`;
    if (!r.accepted) {
      if (!r.reject_reason.trim())
        err(at('reject_reason'), 'Say why it was rejected.');
      continue;
    }
    const doses = num(r.doses);
    if (Number.isNaN(doses) || doses < 1 || !isWhole(doses))
      err(at('doses'), 'Doses must be a whole number, at least 1.');
    const volume = num(r.volume_ml);
    if (!Number.isNaN(volume) && volume <= 0)
      err(at('volume_ml'), 'Volume must be above 0.');
    const morphology = num(r.morphology_pct);
    if (!Number.isNaN(morphology) && (morphology < 0 || morphology > 100))
      err(at('morphology_pct'), 'Morphology is a percentage, 0–100.');
    const conc = num(r.concentration_m_per_ml);
    if (!Number.isNaN(conc) && conc <= 0)
      err(at('concentration_m_per_ml'), 'Concentration must be above 0.');
    const motility = num(r.motility_pct);
    if (!Number.isNaN(motility) && (motility < 0 || motility > 100))
      err(at('motility_pct'), 'Motility is a percentage, 0–100.');
  }
  if (!form.output_item_id) {
    err(
      'output_item_id',
      'Choose the semen item. It is what puts the doses into inventory and makes them usable for AI. Without it the collection is only a note.',
    );
  }

  for (const k of [
    'amortisation_period',
    'feed_cost_period',
    'drug_cost_period',
    'overhead_cost_period',
  ]) {
    const v = num(form[k]);
    if (!Number.isNaN(v) && v < 0) err(k, 'A cost cannot be negative.');
  }
  return out;
}

export const errorsOf = (issues: Issue[]) =>
  issues.filter((i) => i.level === 'error');
export const issueFor = (issues: Issue[], field: string) =>
  issues.find((i) => i.field === field);

/** How a collector reads in a list: his name, with his Employee ID in front when it differs (CM — Chris Moore). */
export const collectorLabel = (c: {
  collector_code?: string | null;
  collector_name?: string | null;
}) =>
  c.collector_code && c.collector_name && c.collector_code !== c.collector_name
    ? `${c.collector_code} — ${c.collector_name}`
    : (c.collector_name ?? c.collector_code ?? '');
