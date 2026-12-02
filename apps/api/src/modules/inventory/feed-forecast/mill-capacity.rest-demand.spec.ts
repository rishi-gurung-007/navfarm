import { transactionCls } from '../../../test-utils/transaction-cls';
import { MillCapacityService } from './mill-capacity.service';

// Plan 2026-11-26-feed-send-rest-later, Task 5: the rest the mill still owes is produced on its own day, so it counts in that
// day's Mill Capacity — in the Compare Report and in every capacity check.
describe('MillCapacityService — the rest counts on its own day', () => {
  const queue: unknown[][] = [];
  const chain = (rows: unknown[]) => {
    const self: any = {
      from: () => self,
      innerJoin: () => self,
      leftJoin: () => self,
      where: () => self,
      then: (resolve: (v: unknown[]) => unknown, reject: (r: unknown) => unknown) => Promise.resolve(rows).then(resolve, reject),
    };
    return self;
  };
  const db: any = { select: jest.fn(() => chain(queue.shift() ?? [])) };
  const service = new MillCapacityService(transactionCls(db));
  const part = {
    production_date: '2026-11-30',
    farm_id: 'farm-1',
    item_id: 'item-10',
    kg: '1000.0000',
    item_code: 'FEED000010',
    item_name: 'Drysow',
    diet_no: 1,
  };

  beforeEach(() => {
    queue.length = 0;
    jest.clearAllMocks();
  });

  it('a scheduled part counts on its own day in the approved demand', async () => {
    queue.push([], [part]);
    const { lines, diets } = await service.approvedDemand('t-1', { companyIds: ['co-1'] }, '2026-11-30', '2026-11-30');
    expect(lines).toEqual([
      { productionDate: '2026-11-30', farmId: 'farm-1', itemId: 'item-10', requestedKg: 1000, millApprovedKg: 1000 },
    ]);
    expect(diets.get('item-10')).toMatchObject({ itemCode: 'FEED000010' });
  });

  it('a scheduled part counts with the consolidated demand a capacity check reads', async () => {
    queue.push([], [part]);
    await expect(service.consolidatedDemand('t-1', ['co-1'], ['2026-11-30'])).resolves.toEqual([
      { productionDate: '2026-11-30', itemId: 'item-10', millApprovedKg: 1000 },
    ]);
  });

  it('reads no parts when no date is asked for', async () => {
    await expect(service.restDemand('t-1', ['co-1'], [])).resolves.toEqual([]);
    expect(db.select).not.toHaveBeenCalled();
  });
});
