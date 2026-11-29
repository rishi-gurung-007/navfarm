import {
  DetailFarrowing,
  DetailWeaned,
  sowRecords,
  weeklyDeaths,
} from './farrowing-batch-detail.metrics';
import { preWeanMortality } from './farrowing-report.metrics';

const litter = (over: Partial<DetailFarrowing>): DetailFarrowing => ({
  batch_id: 'B1',
  farrow_id: 'F1',
  piglet_batch_id: 'L1',
  sow_animal_id: 'S1',
  parity_number: 1,
  farrowing_date: '2026-03-05',
  piglets_born_total: 14,
  piglets_born_live: 12,
  piglets_stillborn: 1,
  piglets_mummified: 1,
  foster_received: 0,
  fostered_out: 0,
  weaning_date: null,
  piglets_weaned: 0,
  avg_weaning_weight_kg: null,
  ...over,
});

const weaned = (over: Partial<DetailWeaned>): DetailWeaned => ({
  batch_id: 'B1',
  sow_animal_id: 'S1',
  parity_number: 1,
  farrowing_date: '2026-03-05',
  weaning_date: '2026-04-02',
  piglets_weaned: 11,
  avg_weaning_weight_kg: 7.5,
  ...over,
});

const death = (date: string, quantity = 1, lot = 'L1') => ({
  piglet_batch_id: lot,
  transaction_date: date,
  quantity,
});

const codes = new Map([
  ['S1', 'SOW-002'],
  ['S2', 'SOW-001'],
]);

describe('weeklyDeaths', () => {
  it('sums Monday-to-Sunday weeks, fills a quiet week with 0 and keeps a running total', () => {
    // 2026-03-02 is a Monday.
    expect(
      weeklyDeaths([
        death('2026-03-18', 4),
        death('2026-03-08', 1),
        death('2026-03-02', 2),
      ]),
    ).toEqual([
      { week_start: '2026-03-02', deaths: 3, total: 3 },
      { week_start: '2026-03-09', deaths: 0, total: 3 },
      { week_start: '2026-03-16', deaths: 4, total: 7 },
    ]);
  });

  it('is empty with no deaths', () => {
    expect(weeklyDeaths([])).toEqual([]);
  });
});

describe('preWeanMortality', () => {
  it('counts a death up to the weaning day, every death while nursing, and no other lot', () => {
    const farrowings = [
      litter({ weaning_date: '2026-04-02' }),
      litter({ farrow_id: 'F2', piglet_batch_id: 'L2' }),
    ];
    const deaths = [
      death('2026-04-02'),
      death('2026-04-03'),
      death('2026-09-01', 2, 'L2'),
      death('2026-03-10', 5, 'OTHER'),
    ];
    expect(preWeanMortality(farrowings, deaths)).toEqual([
      deaths[0],
      deaths[2],
    ]);
  });
});

describe('sowRecords', () => {
  const none = { batch_id: 'B1', sow_animal_id: 'S1', parity_number: 1 };

  it('puts a sow’s service, farrowing and weaning of one parity on one line', () => {
    expect(
      sowRecords(
        [{ ...none, mating_date: '2025-11-10' }],
        [
          litter({
            weaning_date: '2026-04-02',
            piglets_weaned: 11,
            avg_weaning_weight_kg: 7.5,
          }),
        ],
        [weaned({})],
        codes,
        '2026-04-30',
      ),
    ).toEqual([
      {
        sow_animal_id: 'S1',
        sow_code: 'SOW-002',
        parity: 1,
        served: ['2025-11-10'],
        farrowed: '2026-03-05',
        born_total: 14,
        born_live: 12,
        born_dead: 1,
        mummified: 1,
        weaned: '2026-04-02',
        weaned_outside_dates: false,
        piglets_weaned: 11,
        avg_weaning_weight_kg: 7.5,
      },
    ]);
  });

  it('keeps every service date of a sow served twice for the same parity, oldest first', () => {
    const rows = sowRecords(
      [
        { ...none, mating_date: '2026-02-01' },
        { ...none, mating_date: '2026-01-10' },
      ],
      [],
      [],
      codes,
      '2026-04-30',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].served).toEqual(['2026-01-10', '2026-02-01']);
    expect(rows[0]).toMatchObject({
      farrowed: null,
      born_live: null,
      weaned: null,
      piglets_weaned: null,
    });
  });

  it('keeps the weaning of a litter farrowed in the dates but weaned after them, and marks it', () => {
    const [row] = sowRecords(
      [],
      [
        litter({
          weaning_date: '2026-04-02',
          piglets_weaned: 11,
          avg_weaning_weight_kg: 7.5,
        }),
      ],
      [],
      codes,
      '2026-03-31',
    );
    expect(row).toMatchObject({
      farrowed: '2026-03-05',
      weaned: '2026-04-02',
      weaned_outside_dates: true,
      piglets_weaned: 11,
      avg_weaning_weight_kg: 7.5,
    });
  });

  it('shows only the weaning of a litter farrowed before the dates, ordered by sow code then parity', () => {
    const rows = sowRecords(
      [{ ...none, parity_number: 2, mating_date: '2026-04-08' }],
      [],
      [weaned({}), weaned({ sow_animal_id: 'S2' })],
      codes,
      '2026-04-30',
    );
    expect(rows.map((r) => [r.sow_code, r.parity])).toEqual([
      ['SOW-001', 1],
      ['SOW-002', 1],
      ['SOW-002', 2],
    ]);
    expect(rows[1]).toMatchObject({
      farrowed: null,
      born_total: null,
      served: [],
      weaned: '2026-04-02',
      weaned_outside_dates: false,
      piglets_weaned: 11,
    });
  });
});
