import { daysBetween } from '../logistics-alert.rules';

export type DocumentExpiryBand = 'EXPIRED' | 'D0_7' | 'D8_30' | 'D31_PLUS';

export type DocumentExpiryRow = {
  document_id: string;
  vehicle_id: string;
  registration_no: string;
  document_type: string;
  expiry_date: string;
  days_left: number;
  band: DocumentExpiryBand;
};

export type DocumentExpiryFact = {
  document_id: string;
  vehicle_id: string;
  registration_no: string;
  ownership: string;
  document_type: string;
  expiry_date: string | null;
};

const bandOf = (left: number): DocumentExpiryBand =>
  left < 0 ? 'EXPIRED' : left <= 7 ? 'D0_7' : left <= 30 ? 'D8_30' : 'D31_PLUS';

/**
 * Papers expired or expiring within `withinDays`, soonest first. A paper with a missing or malformed date is dropped
 * (the caller counts those as left out); an expired paper is always listed.
 */
export function documentExpiryRows(
  docs: DocumentExpiryFact[],
  today: string,
  withinDays: number,
  filter: { truckId?: string; documentType?: string },
): DocumentExpiryRow[] {
  const rows: DocumentExpiryRow[] = [];
  for (const d of docs) {
    if (filter.truckId && d.vehicle_id !== filter.truckId) continue;
    if (filter.documentType && d.document_type !== filter.documentType)
      continue;
    const left = daysBetween(today, d.expiry_date);
    if (left === null || !d.expiry_date || left > withinDays) continue;
    rows.push({
      document_id: d.document_id,
      vehicle_id: d.vehicle_id,
      registration_no: d.registration_no,
      document_type: d.document_type,
      expiry_date: d.expiry_date.slice(0, 10),
      days_left: left,
      band: bandOf(left),
    });
  }
  return rows.sort(
    (a, b) =>
      a.days_left - b.days_left ||
      a.registration_no.localeCompare(b.registration_no),
  );
}
