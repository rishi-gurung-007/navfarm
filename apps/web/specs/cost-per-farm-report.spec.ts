import {
  COST_PER_FARM_REPORT,
  type CostPerFarmRow,
} from '../src/components/console/reports/logistics/cost-per-farm.report';
import { REPORT_SECTIONS } from '../src/components/console/reports/reports-shell';
import { NA } from '../src/utils/na';

jest.mock('../src/services/api-client', () => ({ api: { get: jest.fn() } }));
jest.mock('../src/hooks/useAuth', () => ({
  getStoredUser: jest.fn(),
  hasPermission: jest.fn(),
  getActiveCompanyId: jest.fn(() => 'co-1'),
  getActiveWorkspaceScope: jest.fn(() => 'COMPANY'),
}));

const typeRow = (over: Partial<CostPerFarmRow> = {}): CostPerFarmRow => ({
  kind: 'TYPE',
  farm_id: 'f1',
  farm_name: 'Farm A',
  cost_type: 'FREIGHT',
  amount: 1250.5,
  draft: false,
  trips: null,
  weight_kg: null,
  ...over,
});
const farmRow = (over: Partial<CostPerFarmRow> = {}): CostPerFarmRow => ({
  kind: 'FARM',
  farm_id: 'f1',
  farm_name: 'Farm A',
  cost_type: null,
  amount: 1500,
  draft: false,
  trips: 3,
  weight_kg: 12500.5,
  ...over,
});
const D = COST_PER_FARM_REPORT;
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

describe('Cost per Farm report definition', () => {
  it('reads the API route and the report permission key', () => {
    expect(D.endpoint).toBe('/reports/logistics/cost-per-farm');
    expect(D.reportKey).toBe('LOGISTICS_COST_PER_FARM');
    expect(D.titleKey).toBe('lgrCostPerFarm');
  });

  it('is listed in the Reports menu after Estimate vs Actual', () => {
    const keys = REPORT_SECTIONS.map((s) => s.key);
    const i = keys.indexOf('LOGISTICS_COST_PER_FARM' as never);
    expect(i).toBe(keys.indexOf('LOGISTICS_ESTIMATE_VS_ACTUAL') + 1);
    expect(REPORT_SECTIONS[i].href).toBe('/reports/logistics-cost-per-farm');
  });

  it('filters: required From and To, then farm and cost type', () => {
    expect(D.filters.map((f) => [f.name, f.kind, !!f.required])).toEqual([
      ['from', 'date', true],
      ['to', 'date', true],
      ['farmId', 'select', false],
      ['costType', 'select', false],
    ]);
  });

  it('offers the six cost types of the cost screen', async () => {
    const f = D.filters.find((x) => x.name === 'costType')!;
    const opts = await f.options!({ company: 'co-1' });
    expect(opts.map((o) => o.value)).toEqual([
      'FREIGHT',
      'FUEL',
      'TOLL',
      'WAITING',
      'LOADING',
      'OTHER',
    ]);
    expect(opts[0].label).toBe('Freight');
  });

  it('declares the totals: the amount as money, trips, and weight in kg', () => {
    expect(D.totals).toEqual([
      { key: 'amount', labelKey: 'lgrActualCost', money: true },
      { key: 'trips', labelKey: 'lgrTotalTrips' },
      { key: 'weight_kg', labelKey: 'lgrWeightShipped', unit: 'kg' },
    ]);
    expect(D.totalsNoteKey).toBe('lgrCpfTotalsNote');
    expect(D.leftOutNoteKey).toBe('lgrCpfLeftOutNote');
  });

  it('tells the reader that submitted trips use the vouchers Finance has, so the total can differ from the Trip Register', async () => {
    const { translations } = await import('../src/utils/translations');
    const note = (translations.en as Record<string, string>)[D.totalsNoteKey!];
    expect(note).toMatch(/voucher/i);
    expect(note).toMatch(/Trip Register/);
    expect(note).toMatch(/draft/i);
  });

  it('marks only the amount column as money', () => {
    expect(D.columns.filter((c) => c.money).map((c) => c.key)).toEqual([
      'amount',
    ]);
  });

  it('shows the farm subtotal rows in bold, not the cost-type rows', () => {
    expect(D.strongRow!(farmRow())).toBe(true);
    expect(D.strongRow!(typeRow())).toBe(false);
  });

  it('a cost-type row names its type; a subtotal row reads "Farm total" and carries trips and weight', () => {
    expect(column('cost_type').cell(typeRow({ cost_type: 'WAITING' }))).toBe(
      'Waiting',
    );
    expect(column('cost_type').cell(farmRow())).toBe('Farm total');
    expect(column('trips').cell(farmRow())).toBe('3');
    expect(column('weight_kg').cell(farmRow())).toBe('12,500.5');
    expect(column('weight_kg').excel(farmRow())).toBe(12500.5);
    // Trips and weight are on the subtotal only, so a sum in Excel never counts them twice.
    expect(column('trips').cell(typeRow())).toBe('');
    expect(column('trips').excel(typeRow())).toBeNull();
    expect(column('weight_kg').excel(typeRow())).toBeNull();
  });

  it('shows "No farm" for the part of a trip that goes to no farm, and N/A for an unreadable farm name', () => {
    expect(
      column('farm_name').cell(
        typeRow({ farm_id: null, farm_name: 'No farm' }),
      ),
    ).toBe('No farm');
    expect(column('farm_name').cell(typeRow({ farm_name: '' }))).toBe(NA);
  });

  it('shows amounts with two decimals, N/A when missing, and a Draft hint from unsubmitted costs', () => {
    expect(column('amount').cell(typeRow())).toBe('1,250.50');
    expect(column('amount').excel(typeRow())).toBe(1250.5);
    expect(column('amount').cell(typeRow({ amount: null }))).toBe(NA);
    expect(column('amount').excel(typeRow({ amount: null }))).toBeNull();
    expect(column('amount').hint!(typeRow({ draft: true }))).toBe('Draft');
    expect(column('amount').hint!(typeRow({ draft: false }))).toBeNull();
    expect(
      column('amount').hint!(typeRow({ draft: true, amount: null })),
    ).toBeNull();
    expect(column('weight_kg').cell(farmRow({ weight_kg: null }))).toBe(NA);
    expect(column('costs').cell(typeRow({ draft: true }))).toBe('Draft');
    expect(column('costs').cell(typeRow({ draft: false }))).toBe('Submitted');
  });

  it('charts cost per farm from the subtotal rows', () => {
    const rows = [
      typeRow(),
      farmRow({ farm_name: 'Farm A', amount: 1500 }),
      typeRow({ farm_id: null, farm_name: 'No farm', amount: 20 }),
      farmRow({ farm_id: null, farm_name: 'No farm', amount: 20 }),
    ];
    expect(chart('per_farm').series(rows)).toEqual([
      { label: 'Farm A', value: 1500 },
      { label: 'No farm', value: 20 },
    ]);
  });

  it('charts cost by type, summed over the farms, in the cost screen order', () => {
    const rows = [
      typeRow({ cost_type: 'FUEL', amount: 10 }),
      typeRow({ cost_type: 'FREIGHT', amount: 100 }),
      farmRow(),
      typeRow({ farm_id: 'f2', cost_type: 'FUEL', amount: 5.25 }),
      typeRow({ farm_id: 'f2', cost_type: 'TOLL', amount: null }),
    ];
    expect(chart('by_type').series(rows)).toEqual([
      { label: 'Freight', value: 100 },
      { label: 'Fuel', value: 15.25 },
      { label: 'Toll', value: null },
    ]);
  });
});
