import {
  buildParityExpense,
  parityLabel,
  parityOn,
  parityWindows,
  type ExpenseEvent,
  type ParityFacts,
  type ParityHistory,
} from './animal-parity-expense';
import { sharedLabel, stageOn, type StageMove } from './animal-posting-context';

const service = (
  n: number,
  mating: string,
  weaning: string | null = null,
  farrowing: string | null = null,
  weaned: number | null = null,
): ParityFacts => ({
  parity_number: n,
  mating_date: mating,
  farrowing_date: farrowing,
  weaning_date: weaning,
  piglets_born_live: farrowing ? 10 : null,
  piglets_weaned: weaned,
});
const history = (
  services: ParityFacts[],
  registeredOn: string | null = '2026-01-01',
  priorParities = 0,
): ParityHistory => ({ services, priorParities, registeredOn });
const ev = (
  date: string,
  kind: ExpenseEvent['kind'],
  amount: number,
): ExpenseEvent => ({ date, kind, amount });
const spans = (h: ParityHistory, asOf: string) =>
  parityWindows(h, asOf).map((w) => [w.parity_number, w.start, w.end]);

describe('parity windows (rule of 2 Dec 2026)', () => {
  it('keeps a gilt in P0 from her registration to the day before her first service', () => {
    expect(spans(history([service(1, '2026-07-10')]), '2026-12-02')).toEqual([
      [0, '2026-01-01', '2026-07-09'],
      [1, '2026-07-10', null],
    ]);
  });

  it('leaves a gilt who was never served in P0', () => {
    expect(spans(history([]), '2026-12-02')).toEqual([[0, '2026-01-01', null]]);
  });

  it('ends a parity on its weaning day and starts the next the day after, so the days to the next service are the next parity', () => {
    const h = history([
      service(1, '2026-02-01', '2026-06-20', '2026-05-26'),
      service(2, '2026-07-05', '2026-11-20', '2026-10-28'),
    ]);
    expect(spans(h, '2026-12-31')).toEqual([
      [0, '2026-01-01', '2026-01-31'],
      [1, '2026-02-01', '2026-06-20'],
      [2, '2026-06-21', '2026-11-20'],
      [3, '2026-11-21', null],
    ]);
    expect(parityOn(parityWindows(h, '2026-12-31'), '2026-06-20')).toBe(1);
    expect(parityOn(parityWindows(h, '2026-12-31'), '2026-06-21')).toBe(2);
    expect(parityOn(parityWindows(h, '2026-12-31'), '2026-07-04')).toBe(2);
  });

  it('starts P1 on her first service even when it fails, and a re-service does not change the number', () => {
    const h = history([
      service(1, '2026-03-01'),
      service(1, '2026-03-25', '2026-08-10', '2026-07-17'),
    ]);
    expect(spans(h, '2026-12-31')).toEqual([
      [0, '2026-01-01', '2026-02-28'],
      [1, '2026-03-01', '2026-08-10'],
      [2, '2026-08-11', null],
    ]);
  });

  it('does not count a weaning before its date has come', () => {
    const h = history([service(1, '2026-07-10', '2026-12-05', '2026-11-07')]);
    const w = parityWindows(h, '2026-12-02');
    expect(w.map((x) => [x.parity_number, x.end])).toEqual([
      [0, '2026-07-09'],
      [1, null],
    ]);
    expect(w[1]).toMatchObject({
      farrowing_date: '2026-11-07',
      piglets_born_live: 10,
      piglets_weaned: null,
    });
  });

  it('puts a sow who came with litters in her next parity, not P0', () => {
    expect(spans(history([], '2026-03-01', 3), '2026-12-02')).toEqual([
      [4, '2026-03-01', null],
    ]);
    expect(
      spans(history([service(4, '2026-05-01')], '2026-03-01', 3), '2026-12-02'),
    ).toEqual([[4, '2026-03-01', null]]);
  });

  it('gives no P0 to a gilt registered on or after her first service (bought in pig)', () => {
    expect(
      spans(history([service(1, '2026-04-01')], '2026-05-01'), '2026-12-02'),
    ).toEqual([[1, '2026-04-01', null]]);
  });

  it('puts a posting dated before her registration in her first parity', () => {
    expect(
      parityOn(
        parityWindows(
          history([service(1, '2026-07-10')], '2026-03-01'),
          '2026-12-02',
        ),
        '2026-01-15',
      ),
    ).toBe(0);
  });

  it('labels a parity P0, P1, ...', () => {
    expect([parityLabel(0), parityLabel(3), parityLabel(null)]).toEqual([
      'P0',
      'P3',
      null,
    ]);
  });
});

describe('parity expense', () => {
  const h = history([
    service(1, '2026-02-01', '2026-06-20', '2026-05-26', 10),
    service(2, '2026-07-05'),
  ]);

  it('puts every cost in the parity its date falls in, with no outside row', () => {
    const r = buildParityExpense({
      history: h,
      costingStartDate: null,
      asOf: '2026-08-01',
      events: [
        ev('2026-01-09', 'FEED', 5),
        ev('2026-02-01', 'FEED', 10),
        ev('2026-03-01', 'OVERHEAD', 4),
        ev('2026-06-25', 'FEED', 7),
        ev('2026-07-06', 'OTHER_CONSUMPTION', 3),
      ],
    });
    expect(r.rows.map((x) => [x.row_type, x.parity_number, x.total])).toEqual([
      ['PARITY', 0, 5],
      ['PARITY', 1, 14],
      ['PARITY', 2, 10],
    ]);
    expect(r.total).toMatchObject({ row_type: 'TOTAL', total: 29 });
  });

  it('adds the rows up to the whole cost', () => {
    const r = buildParityExpense({
      history: h,
      costingStartDate: '2026-03-01',
      asOf: '2026-08-01',
      events: [
        ev('2026-01-01', 'FEED', 1.1111),
        ev('2026-02-02', 'FEED', 2.2222),
        ev('2026-05-05', 'AMORTISATION', 3.3333),
        ev('2026-06-30', 'OVERHEAD', 4.4444),
      ],
    });
    const sum = r.rows.reduce((n, x) => n + x.total, 0);
    expect(Math.round(sum * 1e4) / 1e4).toBe(r.total.total);
  });

  it('splits capitalised from expensed at the costing start date; amortisation is always expensed', () => {
    const r = buildParityExpense({
      history: history(
        [service(1, '2026-01-01', '2026-12-31', '2026-12-01', 10)],
        '2026-01-01',
      ),
      costingStartDate: '2026-03-01',
      asOf: '2026-12-31',
      events: [
        ev('2026-02-28', 'FEED', 100),
        ev('2026-03-01', 'FEED', 50),
        ev('2026-04-01', 'OVERHEAD', 20),
        ev('2026-02-01', 'AMORTISATION', 8),
      ],
    });
    expect(r.rows[0]).toMatchObject({
      parity_number: 1,
      feed: 150,
      overhead: 20,
      amortisation: 8,
      total: 178,
      capitalised: 100,
      expensed: 78,
    });
  });

  it('gives each parity its window, days, weaned piglets and cost per piglet weaned', () => {
    const r = buildParityExpense({
      history: h,
      costingStartDate: null,
      asOf: '2026-08-01',
      events: [ev('2026-03-01', 'FEED', 120), ev('2026-07-10', 'FEED', 30)],
    });
    const [p0, p1, p2] = r.rows;
    expect(p0).toMatchObject({
      window_start: '2026-01-01',
      window_end: '2026-01-31',
      days: 31,
      status: 'COMPLETE',
      piglets_weaned: null,
    });
    expect(p1).toMatchObject({
      window_start: '2026-02-01',
      window_end: '2026-06-20',
      days: 140,
      piglets_weaned: 10,
      cost_per_piglet_weaned: 12,
    });
    expect(p2).toMatchObject({
      window_start: '2026-06-21',
      window_end: '2026-08-01',
      status: 'IN_PROGRESS',
      cost_per_piglet_weaned: null,
    });
  });

  it('opens the first window on a cost posted before her registration', () => {
    const r = buildParityExpense({
      history: history([], '2026-06-01'),
      costingStartDate: null,
      asOf: '2026-07-01',
      events: [ev('2026-03-01', 'FEED', 9)],
    });
    expect(r.rows[0]).toMatchObject({
      parity_number: 0,
      window_start: '2026-03-01',
      total: 9,
    });
  });

  it('capitalises everything when she has no costing start date, and ignores a zero or invalid amount', () => {
    const r = buildParityExpense({
      history: history([]),
      costingStartDate: null,
      asOf: '2026-07-01',
      events: [
        ev('2026-06-01', 'FEED', 9),
        ev('2026-06-02', 'FEED', 0),
        ev('2026-06-03', 'FEED', NaN),
      ],
    });
    expect(r.total).toMatchObject({ total: 9, capitalised: 9, expensed: 0 });
  });
});

describe('stage on a date', () => {
  const moves: StageMove[] = [
    {
      event_date: '2026-01-01',
      stage_code: 'QUARANTINE',
      stage_name: 'Quarantine',
    },
    {
      event_date: '2026-07-10',
      stage_code: 'INSEMINATION',
      stage_name: 'Insemination',
    },
    {
      event_date: '2026-11-07',
      stage_code: 'FARROWING',
      stage_name: 'Farrowing',
    },
  ];

  it('is the last stage she was moved into on or before the date', () => {
    expect(stageOn(moves, '2026-07-09')?.stage_code).toBe('QUARANTINE');
    expect(stageOn(moves, '2026-07-10')?.stage_code).toBe('INSEMINATION');
    expect(stageOn(moves, '2026-12-01')?.stage_code).toBe('FARROWING');
  });

  it('is none before her first recorded move', () => {
    expect(stageOn(moves, '2025-12-31')).toBeNull();
    expect(stageOn([], '2026-05-01')).toBeNull();
  });
});

describe('one label for the animals of an entry', () => {
  it('is the value they share, Mixed when they differ, and none when no animal has one', () => {
    expect(sharedLabel(['P1', 'P1', null])).toBe('P1');
    expect(sharedLabel(['P1', 'P2'])).toBe('Mixed');
    expect(sharedLabel([null, null])).toBeNull();
  });
});
