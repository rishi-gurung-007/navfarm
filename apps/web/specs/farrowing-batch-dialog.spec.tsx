import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FarrowingReportPanel from '../src/components/console/reports/farrowing-report-panel';
import {
  figureLines,
  ratePoints,
} from '../src/components/console/reports/farrowing-batch-figures';
import {
  FARROWING_COLUMNS,
  type FarrowingReportRow,
} from '../src/components/console/reports/farrowing-report-columns';
import { api } from '../src/services/api-client';

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
}));
jest.mock('../src/services/api-client', () => ({ api: { get: jest.fn() } }));
let mayEnter = true;
jest.mock('../src/hooks/useAuth', () => ({
  getActiveCompanyId: () => 'co-1',
  getActiveFarmId: () => 'farm-1',
  getStoredUser: () => ({}),
  hasPermission: (_u: unknown, module: string, resource: string) =>
    module === 'PRODUCTION' && resource === 'BATCH_ENTRY' && mayEnter,
}));
jest.mock('../src/hooks/useLanguage', () => {
  const t = (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key;
  return { useLanguage: () => ({ t }) };
});
jest.mock('../src/components/console/reports/farrowing-report-excel', () => ({
  exportFarrowingExcel: jest.fn(),
}));

const get = api.get as jest.Mock;

const metrics = {
  sows_served: 10,
  sows_farrowed: 8,
  farrowing_rate_pct: 80,
  total_born_per_sow: 14.5,
  born_alive_per_sow: 13.25,
  born_dead: 4,
  mummified: 2,
  active_week_mortality: 1,
  pre_wean_mortality_pct: 9.4,
  avg_weaning_weight_kg: 7.2,
  litter_mass_total_kg: 690,
  litter_mass_avg_kg: 86,
  gilts_served: 3,
  second_parity_served: 2,
  sows_weaned: 8,
  wean_per_sow: 12,
  gilt_body_loss_pct: null,
};
const row: FarrowingReportRow = {
  batch_id: 'b1',
  batch_no: 'BATCH-000305',
  is_total: false,
  metrics,
  targets: {
    farrowing_rate: { average: 85, lower: 80.75, upper: 89.25 },
    pre_wean_mortality: { average: null, lower: null, upper: 10 },
  },
  prior_year: { ...metrics, sows_served: 12, born_dead: 6 },
  prior_batch_no: 'BATCH-000078',
};
const total = {
  ...row,
  batch_id: null,
  batch_no: 'Grasmere',
  is_total: true,
};
const detail = {
  batch_id: 'b1',
  sows: [
    {
      sow_animal_id: 's1',
      sow_code: 'SOW-001',
      parity: 1,
      served: ['2026-06-01', '2026-06-22'],
      farrowed: '2026-10-05',
      born_total: 14,
      born_live: 12,
      born_dead: 1,
      mummified: 1,
      weaned: '2026-11-02',
      weaned_outside_dates: true,
      piglets_weaned: 11,
      avg_weaning_weight_kg: 7.2,
    },
  ],
  weekly_deaths: [{ week_start: '2026-10-05', deaths: 3, total: 3 }],
};

let detailFails = false;
let status = 'CLOSED';
beforeEach(() => {
  mayEnter = true;
  detailFails = false;
  status = 'CLOSED';
  get.mockReset().mockImplementation(async (url: string) => {
    if (url.startsWith('/reports/farrowing/farms'))
      return {
        data: [{ farm_id: 'farm-1', farm_name: 'Grasmere', company_id: 'co-1' }],
      };
    if (url.startsWith('/reports/farrowing/filters'))
      return {
        data: {
          batches: [
            { batch_id: 'b1', batch_no: 'BATCH-000305', status },
          ],
          sows: [],
        },
      };
    if (url.startsWith('/reports/farrowing/batch-detail')) {
      if (detailFails) throw new Error('Detail broke');
      return { data: detail };
    }
    return {
      data: {
        farm: { farm_id: 'farm-1', farm_code: 'GRS', farm_name: 'Grasmere' },
        filters: {
          date_from: '2026-10-01',
          date_to: '2026-10-31',
          batch_no: null,
          batch_status: null,
          parity: null,
          sow_code: null,
        },
        generated_at: '2026-11-02T10:00:00Z',
        rows: [row, total],
      },
    };
  });
});

const t = (key: string) => key;

describe('batch figures', () => {
  const lines = figureLines(row, t as any);
  const line = (group: string) => lines.find((l) => l.group === group)!;

  it('shows every column of the row, with the same text', () => {
    const shown = lines.flatMap((l) => Object.values(l.cells).map((c) => c!.text));
    expect(shown.sort()).toEqual(
      FARROWING_COLUMNS.map((c) => c.cell(row, t as any)).sort(),
    );
  });

  it('puts Prior Year Sows on the Sows Served line', () => {
    expect(line('rptSowsServed').cells.rptActual?.text).toBe('10');
    expect(line('rptSowsServed').cells.rptPriorYear?.text).toBe('12');
    expect(lines.some((l) => l.group === 'rptPriorYearSows')).toBe(false);
  });

  it('colours a change as the table does', () => {
    expect(line('rptBornDead').cells.rptPriorChange).toEqual({
      text: '-2',
      tone: 'good',
    });
  });

  it('draws a target at its average, else its single limit, else not at all', () => {
    const value = (metric: any, key: string) =>
      ratePoints(row, metric, key)[1].value;
    expect(value('farrowing_rate_pct', 'farrowing_rate')).toBe(85);
    expect(value('pre_wean_mortality_pct', 'pre_wean_mortality')).toBe(10);
    expect(value('wean_per_sow', 'wean_per_sow')).toBeNull();
    expect(
      ratePoints(row, 'farrowing_rate_pct', 'farrowing_rate').map((p) => p.key),
    ).toEqual(['rptActual', 'rptTarget', 'rptPriorYear']);
  });
});

async function generate() {
  render(<FarrowingReportPanel />);
  fireEvent.change(screen.getByLabelText(/rptDateFrom/), {
    target: { value: '2026-10-01' },
  });
  fireEvent.change(screen.getByLabelText(/rptDateTo/), {
    target: { value: '2026-10-31' },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'rptGenerate' }));
  return screen.findByRole('button', { name: 'BATCH-000305' });
}
const detailCalls = () =>
  get.mock.calls
    .map(([url]) => String(url))
    .filter((url) => url.startsWith('/reports/farrowing/batch-detail'));

describe('Farrowing Report — batch dialog', () => {
  it('opens from the batch code with the filters the report was generated with', async () => {
    const code = await generate();
    fireEvent.change(screen.getByLabelText(/rptDateTo/), {
      target: { value: '2026-10-20' },
    });
    fireEvent.click(code);
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('SOW-001');
    const sent = new URLSearchParams(detailCalls()[0].split('?')[1]);
    expect(Object.fromEntries(sent)).toEqual({
      farmId: 'farm-1',
      companyId: 'co-1',
      dateFrom: '2026-10-01',
      dateTo: '2026-10-31',
      batchId: 'b1',
    });
    expect(dialog.textContent).toContain('01/06/26, 22/06/26');
    expect(dialog.textContent).toContain('rptOutsideDates');
    expect(dialog.textContent).toContain('rptBatchTypeClosed');
    expect(dialog.textContent).not.toContain('BATCH-000078');
  });

  it('leaves the farm total as plain text', async () => {
    await generate();
    expect(screen.getByText('rptFarmTotal').closest('button')).toBeNull();
  });

  it('keeps the figures and says why when the records do not load', async () => {
    detailFails = true;
    fireEvent.click(await generate());
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Detail broke');
    expect(within(dialog).getByText('rptAllFigures')).toBeTruthy();
    expect(within(dialog).getByText('rptRatesChart')).toBeTruthy();
    expect(within(dialog).queryByText('rptSowRecords')).toBeNull();
  });

  it('says there are no records instead of drawing empty charts', async () => {
    get.mockImplementation(
      (
        (previous) => async (url: string) =>
          url.startsWith('/reports/farrowing/batch-detail')
            ? { data: { batch_id: 'b1', sows: [], weekly_deaths: [] } }
            : previous(url)
      )(get.getMockImplementation()!),
    );
    fireEvent.click(await generate());
    await waitFor(() =>
      expect(
        within(screen.getByRole('dialog')).getAllByText('rptNoChartRecords'),
      ).toHaveLength(3),
    );
  });

  // The Data Entry page opens only an active batch from a link; for a closed one it shows another batch.
  it.each([
    ['ACTIVE', true, '/batches/entry?batchId=b1'],
    ['ACTIVE', false, null],
    ['CLOSED', true, null],
  ])(
    'offers data entry for an active batch with the permission (%s, %s)',
    async (batchStatus, allowed, href) => {
      status = batchStatus;
      mayEnter = allowed;
      const code = await generate();
      fireEvent.click(code);
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('SOW-001');
      const link = within(dialog).queryByRole('link', {
        name: /rptOpenDataEntry/,
      });
      expect(link?.getAttribute('href') ?? null).toBe(href);
    },
  );
});
