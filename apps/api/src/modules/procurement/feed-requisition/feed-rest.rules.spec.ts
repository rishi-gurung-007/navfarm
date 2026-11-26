import { closeShortProblem, loadingSheetNo, openPartPerLine, settledShortfallKg, outstandingKg, restProblem, type LoadingPart } from './feed-rest.rules';

const part = (p: Partial<LoadingPart>): LoadingPart => ({
  part_no: 1,
  loading_sheet_no: 'LOAD-REQ-1-10000',
  status: 'DISPATCHED',
  scheduled_qty_kg: 3000,
  kg_loaded: 2000,
  ...p,
});

describe('outstandingKg', () => {
  it('takes what was sent from the shipped quantity, not what was typed as loaded', () => {
    // Part 1 says 2,000 loaded but the shipment carried 1,950: 1,050 is still owed.
    expect(outstandingKg(3000, [part({ kg_loaded: 2000, shipment_id: 'sh-1' })], 1950)).toBe(1050);
  });

  it('never schedules more than approved', () => {
    expect(outstandingKg(3000, [part({ shipment_id: 'sh-1' })], 2000)).toBe(1000);
    expect(
      outstandingKg(3000, [part({ shipment_id: 'sh-1' }), part({ part_no: 2, status: 'DRAFT', scheduled_qty_kg: 1000, kg_loaded: null })], 2000),
    ).toBe(0);
  });

  it('does not count an open part twice once its shipment is posted', () => {
    const open = part({ part_no: 2, status: 'LOADED', scheduled_qty_kg: 1000, kg_loaded: 1000, shipment_id: 'sh-2' });
    expect(outstandingKg(3000, [part({ shipment_id: 'sh-1' }), open], 3000)).toBe(0);
    expect(outstandingKg(3000, [part({ shipment_id: 'sh-1' }), { ...open, shipment_id: null }], 2000)).toBe(0);
  });

  it('leaves out a cancelled part', () => {
    expect(
      outstandingKg(3000, [part({ shipment_id: 'sh-1' }), part({ part_no: 2, status: 'CANCELLED', scheduled_qty_kg: 1000, kg_loaded: null })], 2000),
    ).toBe(1000);
  });

  it('is never below zero', () => {
    expect(outstandingKg(3000, [part({})], 3000.00001)).toBe(0);
  });
});

describe('restProblem', () => {
  const ok = { documentStatus: 'RELEASED', shortClosed: false, outstandingKg: 1000, productionDate: '2026-11-30', latestPartDate: '2026-11-29' };

  it('allows the rest when something is owed and nothing is open', () => {
    expect(restProblem({ ...ok, parts: [part({})] })).toBeNull();
  });

  it('refuses while a part is open', () => {
    const open = part({ part_no: 2, loading_sheet_no: 'LOAD-REQ-1-10000-2', status: 'LOADED', scheduled_qty_kg: 1000, kg_loaded: 1000 });
    expect(restProblem({ ...ok, outstandingKg: 0, parts: [part({}), open] })).toBe(
      'Part 2 (LOAD-REQ-1-10000-2) is still open: dispatch it before scheduling more.',
    );
  });

  it('refuses when nothing is left', () => {
    expect(restProblem({ ...ok, outstandingKg: 0, parts: [part({ kg_loaded: 3000 })] })).toBe(
      'Everything the mill approved has been sent.',
    );
  });

  it('refuses a closed requisition', () => {
    expect(restProblem({ ...ok, documentStatus: 'RECEIVED', parts: [part({})] })).toBe('This requisition is closed.');
    expect(restProblem({ ...ok, shortClosed: true, parts: [part({})] })).toBe('This requisition is closed.');
  });

  it('refuses a date on or before the last part\'s production day', () => {
    for (const productionDate of ['2026-11-28', '2026-11-29'])
      expect(restProblem({ ...ok, productionDate, parts: [part({})] })).toBe(
        'The rest is produced after 2026-11-29, the day the last part was produced.',
      );
  });
});

describe('closeShortProblem', () => {
  const ok = { fulfilmentStatus: 'PARTIALLY_RECEIVED', shortClosed: false, qtyShipped: 2000, qtyReceived: 2000, reason: 'Diet changed' };

  it('allows a partly received requisition with nothing on the road', () => {
    expect(closeShortProblem(ok)).toBeNull();
  });

  it('refuses one that is not partly received', () => {
    expect(closeShortProblem({ ...ok, fulfilmentStatus: 'RECEIVED' })).toBe(
      'Only a partly received requisition can be closed short.',
    );
  });

  it('refuses while feed is in transit', () => {
    expect(closeShortProblem({ ...ok, qtyShipped: 3000 })).toBe('1,000 KG is still on the way: receive it before closing.');
  });

  it('refuses without a reason', () => {
    expect(closeShortProblem({ ...ok, reason: '   ' })).toBe('Give a reason for closing short.');
  });

  it('refuses one already closed', () => {
    expect(closeShortProblem({ ...ok, shortClosed: true })).toBe('This requisition is already closed.');
  });
});

describe('loadingSheetNo', () => {
  it('keeps part 1 as it was and numbers later parts', () => {
    expect(loadingSheetNo('REQ-1', 10000)).toBe('LOAD-REQ-1-10000');
    expect(loadingSheetNo('REQ-1', 10000, 2)).toBe('LOAD-REQ-1-10000-2');
  });
});

describe('openPartPerLine', () => {
  it('picks the lowest open part on each line and skips lines with none open', () => {
    const chosen = openPartPerLine([
      { loading_sheet_id: 'a1', requisition_line_id: 'rl-1', part_no: 1, status: 'DISPATCHED' },
      { loading_sheet_id: 'a3', requisition_line_id: 'rl-1', part_no: 3, status: 'DRAFT' },
      { loading_sheet_id: 'a2', requisition_line_id: 'rl-1', part_no: 2, status: 'LOADED' },
      { loading_sheet_id: 'b1', requisition_line_id: 'rl-2', part_no: 1, status: 'DRAFT' },
      { loading_sheet_id: 'c1', requisition_line_id: 'rl-3', part_no: 1, status: 'RECEIVED' },
    ]);
    expect([...chosen]).toEqual([
      ['rl-1', 'a2'],
      ['rl-2', 'b1'],
    ]);
  });
});

describe('settledShortfallKg', () => {
  it('settles what the latest receipt explained, never more than is in transit, and nothing without a reason', () => {
    expect(settledShortfallKg([{ inTransitKg: 50, latestReceipt: { varianceKg: 50, varianceReason: 'Spillage' } }])).toBe(50);
    // Shipped 1,000 more after that receipt: only the explained 50 settles.
    expect(settledShortfallKg([{ inTransitKg: 1050, latestReceipt: { varianceKg: 50, varianceReason: 'Spillage' } }])).toBe(50);
    expect(settledShortfallKg([{ inTransitKg: 20, latestReceipt: { varianceKg: 50, varianceReason: 'Spillage' } }])).toBe(20);
    expect(settledShortfallKg([{ inTransitKg: 50, latestReceipt: { varianceKg: 50, varianceReason: '  ' } }])).toBe(0);
    expect(settledShortfallKg([{ inTransitKg: 50, latestReceipt: null }])).toBe(0);
  });

  it('lets a close through once the only shortfall is explained', () => {
    const ok = { fulfilmentStatus: 'PARTIALLY_RECEIVED', shortClosed: false, reason: 'Diet changed' };
    expect(closeShortProblem({ ...ok, qtyShipped: 2000, qtyReceived: 1950, settledKg: 50 })).toBeNull();
    expect(closeShortProblem({ ...ok, qtyShipped: 2000, qtyReceived: 1950 })).toBe('50 KG is still on the way: receive it before closing.');
  });
});
