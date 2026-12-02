import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { toast } from 'react-toastify';
import LogisticsReportPanel from '../src/components/console/reports/logistics/logistics-report-panel';
import type { ReportDef } from '../src/components/console/reports/logistics/report-types';
import { api } from '../src/services/api-client';
import { downloadExcel } from '../src/utils/excel-export';
import { getActiveCompanyId } from '../src/hooks/useAuth';

jest.mock('../src/services/api-client', () => ({ api: { get: jest.fn() } }));
jest.mock('../src/utils/excel-export', () => ({
  downloadExcel: jest.fn(async () => undefined),
}));
jest.mock('../src/hooks/useAuth', () => ({
  getActiveCompanyId: jest.fn(() => 'co-1'),
}));
jest.mock('../src/hooks/useLanguage', () => {
  const t = (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key;
  return { useLanguage: () => ({ t }) };
});

const get = api.get as jest.Mock;
const excel = downloadExcel as jest.Mock;
const activeCompany = getActiveCompanyId as jest.Mock;

type Row = { id: string; truck: string; cost: number | null };

/** A made-up report: one required pick, one number with a default, two columns and two charts. */
const def: ReportDef<Row> = {
  reportKey: 'TEST_REPORT',
  endpoint: '/reports/logistics/test',
  titleKey: 'lgrDocumentExpiry',
  fileName: 'test-report',
  filters: [
    {
      name: 'site',
      labelKey: 'lgrTruck',
      kind: 'select',
      required: true,
      options: () => [
        { value: 'S1', label: 'Site One' },
        { value: 'S2', label: 'Site Two' },
      ],
    },
    {
      name: 'withinDays',
      labelKey: 'lgrWithinDays',
      kind: 'number',
      default: '30',
      max: 365,
    },
  ],
  columns: [
    {
      key: 'truck',
      labelKey: 'lgrTruck',
      cell: (r) => r.truck,
      excel: (r) => r.truck,
    },
    {
      key: 'cost',
      labelKey: 'lgrDaysLeft',
      num: true,
      cell: (r) => (r.cost == null ? 'N/A' : String(r.cost)),
      hint: (r) => (r.cost == null ? null : `hint ${r.id}`),
      excel: (r) => r.cost,
    },
  ],
  charts: [
    {
      key: 'cost',
      titleKey: 'lgrChartByBand',
      kind: 'bar',
      series: (rows) => rows.map((r) => ({ label: r.truck, value: r.cost })),
    },
    {
      key: 'nothing',
      titleKey: 'lgrChartByType',
      kind: 'line',
      series: (rows) => rows.map((r) => ({ label: r.truck, value: null })),
    },
  ],
};

const report = (rows: Row[], left_out = 0) => ({
  success: true,
  message: 'ok',
  data: {
    generated_at: '2026-12-02T10:00:00Z',
    rows,
    totals: {},
    left_out,
    currency: null,
  },
});

const ROWS: Row[] = [
  { id: 'a', truck: 'ABC 123', cost: 40 },
  { id: 'b', truck: 'XYZ 789', cost: null },
];

beforeEach(() => {
  get.mockReset().mockResolvedValue(report(ROWS));
  excel.mockClear();
  activeCompany.mockReset().mockReturnValue('co-1');
});

async function pick(label: string, option: string) {
  fireEvent.click(await screen.findByRole('button', { name: label }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

async function generated() {
  await pick('lgrTruck', 'Site One');
  fireEvent.click(screen.getByRole('button', { name: 'rptGenerate' }));
  await screen.findByRole('button', { name: 'rptGenerated' });
}

describe('LogisticsReportPanel — Generate', () => {
  it('keeps Generate disabled until the required filters are set', async () => {
    render(<LogisticsReportPanel def={def} />);
    const generate = screen.getByRole('button', { name: 'rptGenerate' });
    expect((generate as HTMLButtonElement).disabled).toBe(true);
    await pick('lgrTruck', 'Site One');
    expect((generate as HTMLButtonElement).disabled).toBe(false);
  });

  it('calls the endpoint with the filters and companyId, then reads Generated', async () => {
    render(<LogisticsReportPanel def={def} />);
    await generated();
    expect(get).toHaveBeenCalledTimes(1);
    const url: string = get.mock.calls[0][0];
    expect(url.startsWith('/reports/logistics/test?')).toBe(true);
    const qs = new URLSearchParams(url.split('?')[1]);
    expect(qs.get('site')).toBe('S1');
    expect(qs.get('withinDays')).toBe('30');
    expect(qs.get('companyId')).toBe('co-1');
    expect(
      (
        screen.getByRole('button', {
          name: 'rptGenerated',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('offers Regenerate after a filter changes and keeps the rows on screen', async () => {
    render(<LogisticsReportPanel def={def} />);
    await generated();
    fireEvent.change(
      screen.getByRole('spinbutton', { name: 'lgrWithinDays' }),
      {
        target: { value: '60' },
      },
    );
    expect(screen.getByRole('button', { name: 'rptRegenerate' })).toBeTruthy();
    expect(within(screen.getByRole('table')).getByText('ABC 123')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'rptRegenerate' }));
    await screen.findByRole('button', { name: 'rptGenerated' });
    expect(get).toHaveBeenLastCalledWith(
      expect.stringContaining('withinDays=60'),
    );
  });
});

describe('LogisticsReportPanel — table and charts', () => {
  it('shows the Table | Charts tabs only once rows exist', async () => {
    get.mockResolvedValue(report([]));
    render(<LogisticsReportPanel def={def} />);
    expect(screen.queryByRole('tab')).toBeNull();
    await generated();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByText('lgrNoRows')).toBeTruthy();
  });

  it('draws the rows: cells, hints, and N/A for a missing value', async () => {
    render(<LogisticsReportPanel def={def} />);
    await generated();
    const table = screen.getByRole('table');
    expect(within(table).getByText('ABC 123')).toBeTruthy();
    expect(within(table).getByText('hint a')).toBeTruthy();
    expect(within(table).getByText('N/A')).toBeTruthy();
    expect(within(table).queryByText('hint b')).toBeNull();
  });

  it('switches to a card per chart without another request; an all-null chart shows no data', async () => {
    render(<LogisticsReportPanel def={def} />);
    await generated();
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    fireEvent.click(screen.getByRole('tab', { name: 'mopViewCharts' }));
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('img', { name: 'lgrChartByBand' })).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'lgrChartByType' })).toBeNull();
    expect(screen.getByText('lgrChartByType')).toBeTruthy();
    expect(screen.getByText('lgrChartNoData')).toBeTruthy();
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe('LogisticsReportPanel — export, errors, left out', () => {
  it('exports the excel values of the rows on screen', async () => {
    render(<LogisticsReportPanel def={def} />);
    await generated();
    fireEvent.click(screen.getByRole('button', { name: 'rptExportExcel' }));
    await waitFor(() => expect(excel).toHaveBeenCalledTimes(1));
    const [fileName, sheet] = excel.mock.calls[0];
    expect(fileName).toMatch(/^test-report.*\.xlsx$/);
    expect(sheet.headers).toEqual(['lgrTruck', 'lgrDaysLeft']);
    expect(sheet.rows).toEqual([
      ['ABC 123', 40],
      ['XYZ 789', null],
    ]);
  });

  it('shows the error toast and no table when the request is refused', async () => {
    const toastError = jest
      .spyOn(toast, 'error')
      .mockImplementation((() => 'id') as any);
    get.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { status: 403 }),
    );
    render(<LogisticsReportPanel def={def} />);
    await pick('lgrTruck', 'Site One');
    fireEvent.click(screen.getByRole('button', { name: 'rptGenerate' }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('Forbidden', expect.anything()),
    );
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('button', { name: 'rptGenerate' })).toBeTruthy();
    toastError.mockRestore();
  });

  it('notes how many rows were left out', async () => {
    get.mockResolvedValue(report(ROWS, 3));
    render(
      <LogisticsReportPanel
        def={{ ...def, leftOutNoteKey: 'lgrDocLeftOutNote' }}
      />,
    );
    await generated();
    expect(screen.getByText('lgrDocLeftOutNote:{"count":3}')).toBeTruthy();
  });

  it('says nothing about left-out rows when there are none', async () => {
    render(<LogisticsReportPanel def={def} />);
    await generated();
    expect(screen.queryByText(/LeftOutNote/)).toBeNull();
  });
});

describe('LogisticsReportPanel — fix round 1', () => {
  const exportedInfo = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'rptExportExcel' }));
    await waitFor(() => expect(excel).toHaveBeenCalledTimes(1));
    return excel.mock.calls[0][1].info[0] as string;
  };

  it('the Excel info line states the filters the report was generated with, not the ones typed since', async () => {
    render(<LogisticsReportPanel def={def} />);
    await generated();
    fireEvent.change(
      screen.getByRole('spinbutton', { name: 'lgrWithinDays' }),
      {
        target: { value: '60' },
      },
    );
    await pick('lgrTruck', 'Site Two');
    expect(screen.getByRole('button', { name: 'rptRegenerate' })).toBeTruthy();
    const info = await exportedInfo();
    expect(info).toContain('lgrWithinDays: 30');
    expect(info).toContain('lgrTruck: Site One');
    expect(info).not.toContain('60');
    expect(info).not.toContain('Site Two');
  });

  it('an emptied number filter sends its default, and the info line says so', async () => {
    render(<LogisticsReportPanel def={def} />);
    fireEvent.change(
      screen.getByRole('spinbutton', { name: 'lgrWithinDays' }),
      {
        target: { value: '' },
      },
    );
    await generated();
    const qs = new URLSearchParams(get.mock.calls[0][0].split('?')[1]);
    expect(qs.get('withinDays')).toBe('30');
    expect(await exportedInfo()).toContain('lgrWithinDays: 30');
  });

  it('a number above its max keeps Generate disabled and names the limit, without a request', async () => {
    render(<LogisticsReportPanel def={def} />);
    await pick('lgrTruck', 'Site One');
    const box = screen.getByRole('spinbutton', { name: 'lgrWithinDays' });
    expect(box.getAttribute('max')).toBe('365');
    fireEvent.change(box, { target: { value: '400' } });
    const generate = screen.getByRole('button', { name: 'rptGenerate' });
    expect((generate as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('lgrNumberRange:{"min":0,"max":365}')).toBeTruthy();
    fireEvent.click(generate);
    expect(get).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '365' } });
    expect((generate as HTMLButtonElement).disabled).toBe(false);
  });

  it('clears a picked option when the active company changes', async () => {
    const { rerender } = render(<LogisticsReportPanel def={def} />);
    await pick('lgrTruck', 'Site One');
    expect(
      (screen.getByRole('button', { name: 'rptGenerate' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    activeCompany.mockReturnValue('co-2');
    rerender(<LogisticsReportPanel def={{ ...def }} />);
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: 'rptGenerate',
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true),
    );
    await pick('lgrTruck', 'Site Two');
    fireEvent.click(screen.getByRole('button', { name: 'rptGenerate' }));
    await screen.findByRole('button', { name: 'rptGenerated' });
    const qs = new URLSearchParams(get.mock.calls[0][0].split('?')[1]);
    expect(qs.get('site')).toBe('S2');
    expect(qs.get('companyId')).toBe('co-2');
  });
});

describe('LogisticsReportPanel — totals and currency (Task 4b)', () => {
  const withTotals: ReportDef<Row> = {
    ...def,
    columns: [def.columns[0], { ...def.columns[1], money: true }],
    totals: [
      { key: 'trips', labelKey: 'lgrTripRegister' },
      { key: 'cost', labelKey: 'lgrCostPerFarm', money: true },
      { key: 'missing', labelKey: 'lgrVehicleUtilisation', money: true },
    ],
    totalsNoteKey: 'lgrEstimateVsActual',
  };
  const reply = (
    totals: Record<string, number | null>,
    currency: string | null,
  ) => ({
    success: true,
    message: 'ok',
    data: {
      generated_at: '2026-12-02T10:00:00Z',
      rows: ROWS,
      totals,
      left_out: 0,
      currency,
    },
  });
  const exportOnce = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'rptExportExcel' }));
    await waitFor(() => expect(excel).toHaveBeenCalledTimes(1));
    return excel.mock.calls[0][1];
  };

  it('shows a totals strip with grouped values, the currency on money, N/A for null, and the note', async () => {
    get.mockResolvedValue(
      reply({ trips: 1234, cost: 5678.5, missing: null }, 'USD'),
    );
    render(<LogisticsReportPanel def={withTotals} />);
    await generated();
    expect(screen.getByTestId('lgr-total-trips').textContent).toBe('1,234');
    expect(screen.getByTestId('lgr-total-cost').textContent).toBe(
      '5,678.50 USD',
    );
    expect(screen.getByTestId('lgr-total-missing').textContent).toBe('N/A');
    expect(screen.getByText('lgrEstimateVsActual')).toBeTruthy();
  });

  it('puts the currency code in the money column header, on screen and in Excel', async () => {
    get.mockResolvedValue(reply({ trips: 1, cost: 2, missing: null }, 'USD'));
    render(<LogisticsReportPanel def={withTotals} />);
    await generated();
    expect(
      screen.getByRole('columnheader', { name: 'lgrDaysLeft (USD)' }),
    ).toBeTruthy();
    expect((await exportOnce()).headers).toEqual([
      'lgrTruck',
      'lgrDaysLeft (USD)',
    ]);
  });

  it('shows no suffix when the currency is not known', async () => {
    get.mockResolvedValue(reply({ trips: 1, cost: null, missing: null }, null));
    render(<LogisticsReportPanel def={withTotals} />);
    await generated();
    expect(
      screen.getByRole('columnheader', { name: 'lgrDaysLeft' }),
    ).toBeTruthy();
    expect(screen.getByTestId('lgr-total-cost').textContent).toBe('N/A');
    expect((await exportOnce()).headers).toEqual(['lgrTruck', 'lgrDaysLeft']);
  });

  it('shows no strip when the definition declares no totals', async () => {
    get.mockResolvedValue(reply({ trips: 1 }, 'USD'));
    render(<LogisticsReportPanel def={def} />);
    await generated();
    expect(screen.queryByTestId('lgr-total-trips')).toBeNull();
    expect(
      screen.getByRole('columnheader', { name: 'lgrDaysLeft' }),
    ).toBeTruthy();
  });

  it('writes the totals of the generated report to Excel, not of a later request', async () => {
    get.mockResolvedValue(reply({ trips: 7, cost: 10, missing: null }, 'USD'));
    render(<LogisticsReportPanel def={withTotals} />);
    await generated();
    await pick('lgrTruck', 'Site Two');
    const sheet = await exportOnce();
    const lines = (sheet.info as string[]).join('\n');
    expect(lines).toContain('lgrTripRegister: 7');
    expect(lines).toContain('lgrCostPerFarm: 10.00 USD');
    expect(lines).toContain('lgrVehicleUtilisation: N/A');
    expect(lines).toContain('lgrEstimateVsActual');
    expect(sheet.info[0]).toContain('lgrTruck: Site One');
  });
});

describe('LogisticsReportPanel — strong rows (Task 6)', () => {
  it('draws a row the definition marks strong in bold, the others plain', async () => {
    render(
      <LogisticsReportPanel
        def={{ ...def, strongRow: (r: Row) => r.id === 'b' }}
      />,
    );
    await generated();
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows[1].getAttribute('data-strong')).toBeNull();
    expect(rows[2].getAttribute('data-strong')).toBe('true');
    expect(rows[2].className).toContain('font-semibold');
    expect(rows[1].className).not.toContain('font-semibold');
  });
});
