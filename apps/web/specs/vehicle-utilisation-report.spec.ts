import {
  VEHICLE_UTILISATION_REPORT,
  type VehicleUtilisationRow,
} from '../src/components/console/reports/logistics/vehicle-utilisation.report';
import { NA } from '../src/utils/na';

jest.mock('../src/services/api-client', () => ({ api: { get: jest.fn() } }));

const row = (over: Partial<VehicleUtilisationRow>): VehicleUtilisationRow => ({
  vehicle_id: 'v1',
  registration_no: 'ABC 123',
  trips: 4,
  km: 1250.5,
  days_on_road: 12,
  days_in_maintenance: 3,
  utilisation_pct: 38.71,
  ...over,
});
const D = VEHICLE_UTILISATION_REPORT;
const column = (key: string) => {
  const c = D.columns.find((x) => x.key === key);
  if (!c) throw new Error(`no column ${key}`);
  return c;
};
const chart = (key: string) => {
  const c = D.charts.find((x) => x.key === key);
  if (!c) throw new Error(`no chart ${key}`);
  return c;
};

describe('Vehicle Utilisation report definition', () => {
  it('reads the API route and the report permission key', () => {
    expect(D.endpoint).toBe('/reports/logistics/vehicle-utilisation');
    expect(D.reportKey).toBe('LOGISTICS_VEHICLE_UTILISATION');
  });

  it('filters: required From and To, then truck, vehicle type and ownership (all by default)', () => {
    expect(
      D.filters.map((f) => [f.name, f.kind, !!f.required, f.default]),
    ).toEqual([
      ['from', 'date', true, undefined],
      ['to', 'date', true, undefined],
      ['truckId', 'select', false, undefined],
      ['vehicleType', 'select', false, undefined],
      ['ownership', 'select', false, undefined],
    ]);
  });

  it('offers the three vehicle types and the three ownerships', async () => {
    const opts = async (name: string) =>
      (
        await D.filters.find((f) => f.name === name)!.options!({ company: '' })
      ).map((o) => o.value);
    expect(await opts('vehicleType')).toEqual([
      'LIVESTOCK',
      'BULK_FEED',
      'BAGGED_FEED',
    ]);
    expect(await opts('ownership')).toEqual(['OWN', 'HIRED', 'COLCOM_POOL']);
  });

  it('declares the totals', () => {
    expect(D.totals!.map((t) => t.key)).toEqual([
      'trips',
      'km',
      'days_on_road',
      'days_in_maintenance',
    ]);
    expect(D.leftOutNoteKey).toBe('lgrVuLeftOutNote');
  });

  it('has no money column', () => {
    expect(D.columns.some((c) => c.money)).toBe(false);
  });

  it('shows N/A, not 0 or NaN, where the km is unknown, and zeros for a truck with no activity', () => {
    expect(column('km').cell(row({ km: null }))).toBe(NA);
    expect(column('km').excel(row({ km: null }))).toBeNull();
    expect(column('utilisation_pct').cell(row({ utilisation_pct: null }))).toBe(
      NA,
    );
    const idle = row({
      trips: 0,
      km: 0,
      days_on_road: 0,
      days_in_maintenance: 0,
      utilisation_pct: 0,
    });
    expect(D.columns.map((c) => c.cell(idle))).toEqual([
      'ABC 123',
      '0',
      '0',
      '0',
      '0',
      '0%',
    ]);
  });

  it('formats the cells and keeps numbers numeric for Excel', () => {
    expect(column('km').cell(row({}))).toBe('1,250.5');
    expect(column('utilisation_pct').cell(row({}))).toBe('38.71%');
    expect(column('km').excel(row({}))).toBe(1250.5);
    expect(column('days_on_road').excel(row({}))).toBe(12);
    expect(column('utilisation_pct').excel(row({}))).toBe(38.71);
  });

  it('charts km per truck, utilisation per truck, and days on the road beside days in maintenance', () => {
    const rows = [
      row({}),
      row({
        vehicle_id: 'v2',
        registration_no: 'XYZ 9',
        km: null,
        utilisation_pct: 50,
        days_on_road: 5,
        days_in_maintenance: 0,
      }),
    ];
    expect(chart('km').series(rows)).toEqual([
      { label: 'ABC 123', value: 1250.5 },
      { label: 'XYZ 9', value: null },
    ]);
    expect(chart('utilisation').unit).toBe('%');
    expect(
      chart('utilisation')
        .series(rows)
        .map((p) => p.value),
    ).toEqual([38.71, 50]);
    const days = chart('days');
    expect(days.series(rows).map((p) => p.value)).toEqual([12, 5]);
    expect(days.second!.series(rows).map((p) => p.value)).toEqual([3, 0]);
  });

  it('explains that a trip counts by its departure day while its days on the road count wherever they fall in the dates', async () => {
    const { translations } = await import('../src/utils/translations');
    const note = (translations.en as Record<string, string>)[D.totalsNoteKey!];
    expect(note).toMatch(/left earlier|before the dates/i);
    expect(note).toMatch(/cancelled/i);
  });
});
