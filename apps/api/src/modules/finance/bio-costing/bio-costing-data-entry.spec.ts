import { assertDayNotCosted, dataEntryPendingMessage, describePending, pendingDataEntry } from './bio-costing-data-entry';
import { nextPendingEntryDate } from '../../production/batch/next-pending-entry-date';

// How far a batch's data is entered and locked is the data-entry screen's own rule (next-pending-entry-date.ts); here it is given.
jest.mock('../../production/batch/next-pending-entry-date', () => ({ nextPendingEntryDate: jest.fn() }));

describe('costing and daily data entry kept in step', () => {
  const queue: unknown[][] = [];
  const chain = (result: unknown[]) => {
    const self: any = { from: () => self, where: () => self, orderBy: () => self, limit: () => self, innerJoin: () => self, then: (ok: any, err: any) => Promise.resolve(result).then(ok, err) };
    return self;
  };
  const db: any = { select: jest.fn(() => chain(queue.shift() ?? [])), selectDistinct: jest.fn(() => chain(queue.shift() ?? [])) };
  const august = { key: '2026-08', start: '2026-08-01', end: '2026-08-31' };
  const batch = (o: object = {}) => ({ batch_id: 'b4', batch_no: 'BATCH-000004', start_date: '2026-01-01', tracking_mode: 'ANIMAL_WISE', actual_end_date: null, ...o });

  beforeEach(() => { queue.length = 0; jest.clearAllMocks(); });

  describe('pendingDataEntry (rule 1: a month waits for its data)', () => {
    it('names a batch whose data is locked only part way through the month', async () => {
      queue.push([{ batch_id: 'b4' }], [batch()]);
      (nextPendingEntryDate as jest.Mock).mockResolvedValueOnce('2026-08-07');
      const p = await pendingDataEntry(db, { itemId: 'i1', companyId: 'c', period: august, today: '2026-11-26' });
      expect(p).toEqual([{ batch_id: 'b4', batch_no: 'BATCH-000004', start_date: '2026-01-01', next_pending: '2026-08-07', needed_through: '2026-08-31' }]);
      expect(nextPendingEntryDate).toHaveBeenCalledWith(db, { batch_id: 'b4', start_date: '2026-01-01', tracking_mode: 'ANIMAL_WISE' }, '2026-11-26');
    });

    it('is satisfied once the batch is locked through the last day of the month', async () => {
      queue.push([{ batch_id: 'b4' }], [batch()]);
      (nextPendingEntryDate as jest.Mock).mockResolvedValueOnce('2026-09-01');
      expect(await pendingDataEntry(db, { itemId: 'i1', companyId: 'c', period: august })).toEqual([]);
    });

    it('asks a batch that closed during the month only for its days up to its end', async () => {
      queue.push([{ batch_id: 'b4' }], [batch({ actual_end_date: '2026-08-10' })]);
      (nextPendingEntryDate as jest.Mock).mockResolvedValueOnce('2026-08-11');
      expect(await pendingDataEntry(db, { itemId: 'i1', companyId: 'c', period: august })).toEqual([]);
    });

    it('waits for nothing when no animal the run would cost stands in a batch', async () => {
      queue.push([]);
      expect(await pendingDataEntry(db, { itemId: 'i1', companyId: 'c', period: august })).toEqual([]);
      expect(db.select).not.toHaveBeenCalled();
      expect(nextPendingEntryDate).not.toHaveBeenCalled();
    });

    it('does not wait for a batch that starts after the month', async () => {
      queue.push([{ batch_id: 'b4' }], [batch({ start_date: '2026-09-05' })]);
      expect(await pendingDataEntry(db, { itemId: 'i1', companyId: 'c', period: august })).toEqual([]);
      expect(nextPendingEntryDate).not.toHaveBeenCalled();
    });
  });

  it('says how far each batch has got, or that it has no day locked yet', () => {
    const text = describePending([
      { batch_id: 'b4', batch_no: 'BATCH-000004', start_date: '2026-01-01', next_pending: '2026-08-07', needed_through: '2026-08-31' },
      { batch_id: 'b5', batch_no: 'BATCH-000005', start_date: '2026-08-01', next_pending: '2026-08-01', needed_through: '2026-08-31' },
    ]);
    expect(text).toBe('BATCH-000004 is entered and locked only up to 2026-08-06 (needed through 2026-08-31); BATCH-000005 has no day entered and locked yet (needed through 2026-08-31)');
    expect(dataEntryPendingMessage('GGP-IMP-M', '2026-08', [])).toMatch(/^GGP-IMP-M cannot be costed for 2026-08 yet: daily data entry is not complete\./);
  });

  describe('assertDayNotCosted (rule 2: a costed day is closed)', () => {
    it('lets a day through when no posted charge of the batch reaches it', async () => {
      queue.push([]);
      await expect(assertDayNotCosted(db, 'b4', '2026-08-07', 'post')).resolves.toBeUndefined();
    });

    it('refuses to post a day that posted charges were made from, naming the runs to reverse', async () => {
      queue.push([{ run_no: 'BCR-2026-00037', period_key: '2026-07', period_end: '2026-07-31' }, { run_no: 'BCR-2026-00044', period_key: '2026-08', period_end: '2026-08-31' }], [{ no: 'BATCH-000004' }]);
      await expect(assertDayNotCosted(db, 'b4', '2026-05-20', 'post')).rejects.toThrow(
        "BATCH-000004's data for 2026-05-20 cannot be posted: its animals' book values have already been costed and posted for 2026-07 to 2026-08 (BCR-2026-00037 (2026-07), BCR-2026-00044 (2026-08)). Reverse those costing runs first, newest first, then change the data and run the months again.",
      );
    });

    it('refuses to reopen such a day', async () => {
      queue.push([{ run_no: 'BCR-2026-00037', period_key: '2026-07', period_end: '2026-07-31' }], [{ no: 'BATCH-000004' }]);
      await expect(assertDayNotCosted(db, 'b4', '2026-07-31', 'reopen')).rejects.toThrow(/2026-07-31 cannot be reopened: .* for 2026-07 \(BCR-2026-00037 \(2026-07\)\)/);
    });
  });
});
