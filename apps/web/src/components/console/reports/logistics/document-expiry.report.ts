import { api } from '@/services/api-client';
import { formatDate } from '@/utils/date-short';
import { en, words, type ReportDef } from './report-types';

/** One paper as GET /reports/logistics/document-expiry returns it (document-expiry.metrics.ts). */
export type DocumentExpiryRow = {
  document_id: string;
  vehicle_id: string;
  registration_no: string;
  document_type: string;
  expiry_date: string;
  /** Negative once expired (the alerts' daysBetween). */
  days_left: number;
  band: 'EXPIRED' | 'D0_7' | 'D8_30' | 'D31_PLUS';
};

/** The papers a truck carries (Vehicle Document master, logistics-configs.ts). */
const DOCUMENT_TYPES = ['INSURANCE', 'LICENCE', 'FITNESS', 'OTHER'];

const BANDS: Array<[DocumentExpiryRow['band'], Parameters<typeof en>[0]]> = [
  ['EXPIRED', 'lgrBandExpired'],
  ['D0_7', 'lgrBand0to7'],
  ['D8_30', 'lgrBand8to30'],
  ['D31_PLUS', 'lgrBand31Plus'],
];

function daysLeft(n: number): string {
  if (n === 0) return en('lgrToday');
  if (n === -1) return en('lgrExpiredDayAgo');
  if (n < 0) return en('lgrExpiredDaysAgo', { n: -n });
  if (n === 1) return en('lgrDayLeft');
  return en('lgrDaysLeftN', { n });
}

/** The company's active trucks, for the Truck filter (shared by the due-date reports); none when the master cannot be read. */
export async function trucks({ company }: { company: string }) {
  const qs = new URLSearchParams({ isActive: 'true', limit: '500' });
  if (company) qs.set('companyId', company);
  const res: any = await api.get(`/logistics/vehicle?${qs.toString()}`);
  const list: any[] = Array.isArray(res) ? res : (res?.data ?? []);
  return list.map((v) => ({
    value: String(v.vehicle_id),
    label: String(v.registration_no ?? ''),
  }));
}

/** Logistics report 6 (spec): the trucks' papers, expired always included, inactive trucks and papers left out. */
export const DOCUMENT_EXPIRY_REPORT: ReportDef<DocumentExpiryRow> = {
  reportKey: 'LOGISTICS_DOCUMENT_EXPIRY',
  endpoint: '/reports/logistics/document-expiry',
  titleKey: 'lgrDocumentExpiry',
  fileName: 'document-expiry',
  leftOutNoteKey: 'lgrDocLeftOutNote',
  filters: [
    {
      name: 'withinDays',
      labelKey: 'lgrWithinDays',
      kind: 'number',
      default: '30',
      max: 365,
    },
    { name: 'truckId', labelKey: 'lgrTruck', kind: 'select', options: trucks },
    {
      name: 'documentType',
      labelKey: 'lgrDocumentType',
      kind: 'select',
      options: () => DOCUMENT_TYPES.map((d) => ({ value: d, label: words(d) })),
    },
  ],
  columns: [
    {
      key: 'registration_no',
      labelKey: 'lgrTruck',
      cell: (r) => r.registration_no,
      excel: (r) => r.registration_no,
    },
    {
      key: 'document_type',
      labelKey: 'lgrDocumentType',
      cell: (r) => words(r.document_type),
      excel: (r) => words(r.document_type),
    },
    {
      key: 'expiry_date',
      labelKey: 'lgrExpiryDate',
      cell: (r) => formatDate(r.expiry_date),
      excel: (r) => formatDate(r.expiry_date),
    },
    {
      key: 'days_left',
      labelKey: 'lgrDaysLeft',
      num: true,
      cell: (r) => daysLeft(r.days_left),
      excel: (r) => r.days_left,
    },
  ],
  charts: [
    {
      key: 'by_band',
      titleKey: 'lgrChartByBand',
      kind: 'bar',
      series: (rows) =>
        BANDS.map(([band, key]) => ({
          label: en(key),
          value: rows.filter((r) => r.band === band).length,
        })),
    },
    {
      key: 'by_type',
      titleKey: 'lgrChartByType',
      kind: 'bar',
      // The master's order, every type shown (0 where none), as the band chart; a type the list lacks goes last.
      series: (rows) => {
        const types = [
          ...DOCUMENT_TYPES,
          ...new Set(
            rows
              .map((r) => r.document_type)
              .filter((d) => !DOCUMENT_TYPES.includes(d)),
          ),
        ];
        return types.map((type) => ({
          label: words(type),
          value: rows.filter((r) => r.document_type === type).length,
        }));
      },
    },
  ],
};
