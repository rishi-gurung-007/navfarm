import {
  DOCUMENT_EXPIRY_REPORT,
  type DocumentExpiryRow,
} from '../src/components/console/reports/logistics/document-expiry.report';
import { en } from '../src/components/console/reports/logistics/report-types';

jest.mock('../src/services/api-client', () => ({ api: { get: jest.fn() } }));

const row = (over: Partial<DocumentExpiryRow>): DocumentExpiryRow => ({
  document_id: 'd1',
  vehicle_id: 'v1',
  registration_no: 'ABC 123',
  document_type: 'INSURANCE',
  expiry_date: '2026-12-20',
  days_left: 18,
  band: 'D8_30',
  ...over,
});

const column = (key: string) => {
  const c = DOCUMENT_EXPIRY_REPORT.columns.find((x) => x.key === key);
  if (!c) throw new Error(`no column ${key}`);
  return c;
};
const chart = (key: string) => {
  const c = DOCUMENT_EXPIRY_REPORT.charts.find((x) => x.key === key);
  if (!c) throw new Error(`no chart ${key}`);
  return c;
};

describe('Document Expiry report definition', () => {
  it('reads the API route and the report permission key', () => {
    expect(DOCUMENT_EXPIRY_REPORT.endpoint).toBe(
      '/reports/logistics/document-expiry',
    );
    expect(DOCUMENT_EXPIRY_REPORT.reportKey).toBe('LOGISTICS_DOCUMENT_EXPIRY');
  });

  it('filters: due within N days (default 30), truck, document type', () => {
    expect(DOCUMENT_EXPIRY_REPORT.filters.map((f) => f.name)).toEqual([
      'withinDays',
      'truckId',
      'documentType',
    ]);
    const within = DOCUMENT_EXPIRY_REPORT.filters[0];
    expect(within.kind).toBe('number');
    expect(within.default).toBe('30');
    expect(DOCUMENT_EXPIRY_REPORT.filters.some((f) => f.required)).toBe(false);
  });

  it('days left reads Expired N days ago, Today, or the days to go', () => {
    const days = column('days_left');
    expect(days.cell(row({ days_left: -2, band: 'EXPIRED' }))).toBe(
      'Expired 2 days ago',
    );
    expect(days.cell(row({ days_left: -1, band: 'EXPIRED' }))).toBe(
      'Expired 1 day ago',
    );
    expect(days.cell(row({ days_left: 0, band: 'D0_7' }))).toBe('Today');
    expect(days.cell(row({ days_left: 1, band: 'D0_7' }))).toBe('1 day');
    expect(days.cell(row({ days_left: 18 }))).toBe('18 days');
    expect(days.excel(row({ days_left: -2 }))).toBe(-2);
  });

  it('shows the expiry date as DD/MM/YY and the document type in words', () => {
    expect(column('expiry_date').cell(row({}))).toBe('20/12/26');
    expect(column('document_type').cell(row({}))).toBe('Insurance');
    expect(column('registration_no').cell(row({}))).toBe('ABC 123');
  });

  it('the band chart gives four buckets in order, zero where none', () => {
    const series = chart('by_band').series([
      row({ days_left: -2, band: 'EXPIRED' }),
      row({ days_left: 3, band: 'D0_7' }),
      row({ days_left: 5, band: 'D0_7' }),
      row({ days_left: 40, band: 'D31_PLUS' }),
    ]);
    expect(series).toEqual([
      { label: 'Expired', value: 1 },
      { label: '0–7 days', value: 2 },
      { label: '8–30 days', value: 0 },
      { label: '31+ days', value: 1 },
    ]);
  });

  it('counts papers per document type', () => {
    const series = chart('by_type').series([
      row({ document_type: 'INSURANCE' }),
      row({ document_type: 'FITNESS' }),
      row({ document_type: 'INSURANCE' }),
    ]);
    expect(series).toEqual([
      { label: 'Insurance', value: 2 },
      { label: 'Licence', value: 0 },
      { label: 'Fitness', value: 1 },
      { label: 'Other', value: 0 },
    ]);
  });

  it('keeps the document-type order fixed whatever order the rows come in', () => {
    const labels = (types: string[]) =>
      chart('by_type')
        .series(types.map((document_type) => row({ document_type })))
        .map((p) => p.label);
    expect(labels(['OTHER', 'FITNESS', 'INSURANCE'])).toEqual(
      labels(['INSURANCE', 'FITNESS', 'OTHER']),
    );
    expect(labels(['OTHER'])).toEqual([
      'Insurance',
      'Licence',
      'Fitness',
      'Other',
    ]);
  });

  it('caps Due within at 365 days, as the API does', () => {
    expect(DOCUMENT_EXPIRY_REPORT.filters[0].max).toBe(365);
  });

  it('the left-out notes read correctly for one', () => {
    for (const key of ['lgrLeftOutNote', 'lgrDocLeftOutNote'] as const) {
      const one = en(key, { count: 1 });
      expect(one).toContain('1');
      expect(one).not.toMatch(/\b1 (rows|papers)\b/);
      expect(en(key, { count: 3 })).toContain('3');
    }
  });
});
