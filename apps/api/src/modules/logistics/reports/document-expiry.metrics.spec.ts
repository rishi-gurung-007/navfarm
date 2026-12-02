import { documentExpiryRows } from './document-expiry.metrics';
import {
  assertRange,
  assertWithinDays,
  clipDays,
  envelope,
} from './report-common';

const doc = (
  id: string,
  expiry: string | null,
  over: Record<string, unknown> = {},
) => ({
  document_id: id,
  vehicle_id: 'v1',
  registration_no: 'AB-1',
  ownership: 'OWN',
  document_type: 'INSURANCE',
  expiry_date: expiry,
  ...over,
});
const TODAY = '2026-12-02';

describe('documentExpiryRows', () => {
  it('gives days left and a band for each paper', () => {
    const rows = documentExpiryRows(
      [doc('a', '2026-12-20'), doc('b', '2026-12-02'), doc('c', '2026-11-30')],
      TODAY,
      30,
      {},
    );
    expect(rows.find((r) => r.document_id === 'a')).toMatchObject({
      days_left: 18,
      band: 'D8_30',
    });
    expect(rows.find((r) => r.document_id === 'b')).toMatchObject({
      days_left: 0,
      band: 'D0_7',
    });
    expect(rows.find((r) => r.document_id === 'c')).toMatchObject({
      days_left: -2,
      band: 'EXPIRED',
    });
  });

  it('always lists expired papers and excludes those beyond the window', () => {
    const rows = documentExpiryRows(
      [doc('far', '2027-02-01'), doc('old', '2020-01-01')],
      TODAY,
      30,
      {},
    );
    expect(rows.map((r) => r.document_id)).toEqual(['old']);
  });

  it('drops a missing or malformed date', () => {
    expect(
      documentExpiryRows([doc('n', null), doc('g', 'garbage')], TODAY, 30, {}),
    ).toEqual([]);
  });

  it('filters by truck and by document type', () => {
    const docs = [
      doc('a', '2026-12-05'),
      doc('b', '2026-12-05', { vehicle_id: 'v2' }),
      doc('c', '2026-12-05', { document_type: 'ROADWORTHY' }),
    ];
    expect(
      documentExpiryRows(docs, TODAY, 30, { truckId: 'v2' }).map(
        (r) => r.document_id,
      ),
    ).toEqual(['b']);
    expect(
      documentExpiryRows(docs, TODAY, 30, { documentType: 'ROADWORTHY' }).map(
        (r) => r.document_id,
      ),
    ).toEqual(['c']);
  });

  it('orders by days left, soonest first', () => {
    const rows = documentExpiryRows(
      [doc('x', '2026-12-20'), doc('y', '2026-11-01'), doc('z', '2026-12-03')],
      TODAY,
      30,
      {},
    );
    expect(rows.map((r) => r.document_id)).toEqual(['y', 'z', 'x']);
  });

  it('bands 7 days as D0_7 and 8 as D8_30, and 31 as D31_PLUS with a wide window', () => {
    const rows = documentExpiryRows(
      [doc('a', '2026-12-09'), doc('b', '2026-12-10'), doc('c', '2027-01-02')],
      TODAY,
      60,
      {},
    );
    expect(rows.map((r) => r.band)).toEqual(['D0_7', 'D8_30', 'D31_PLUS']);
  });
});

describe('report-common', () => {
  it('assertRange rejects reversed and malformed dates', () => {
    expect(() => assertRange('2026-12-05', '2026-12-01')).toThrow();
    expect(() => assertRange('x', '2026-12-01')).toThrow();
    expect(() => assertRange('2026-02-30', '2026-12-01')).toThrow();
    expect(() => assertRange('2026-12-01', '2026-12-01')).not.toThrow();
  });

  it('assertWithinDays accepts 0-365 integers only', () => {
    expect(() => assertWithinDays(-1)).toThrow();
    expect(() => assertWithinDays(400)).toThrow();
    expect(() => assertWithinDays(1.5)).toThrow();
    expect(() => assertWithinDays(0)).not.toThrow();
    expect(() => assertWithinDays(365)).not.toThrow();
  });

  it('clipDays counts inclusive days inside the range', () => {
    expect(
      clipDays('2026-11-28', '2026-12-03', '2026-12-01', '2026-12-31'),
    ).toBe(3);
    expect(
      clipDays('2026-10-01', '2026-10-05', '2026-12-01', '2026-12-31'),
    ).toBe(0);
    expect(clipDays(null, '2026-12-03', '2026-12-01', '2026-12-31')).toBeNull();
    expect(
      clipDays('2026-12-03', 'bad', '2026-12-01', '2026-12-31'),
    ).toBeNull();
  });

  it('envelope wraps the data', () => {
    const data = {
      generated_at: 'x',
      rows: [],
      totals: {},
      left_out: 0,
      currency: null,
    };
    expect(envelope('ok', data)).toEqual({
      success: true,
      message: 'ok',
      data,
    });
  });
});
