import { transactionCls } from '../../../test-utils/transaction-cls';
import { FeedConsolidationService } from './feed-consolidation.service';

// Plan 2026-11-26-feed-send-rest-later, Task 5: the Consolidation screen lists what the mill still owes, oldest first.
describe('FeedConsolidationService.outstanding', () => {
  const queue: unknown[][] = [];
  const chain = (rows: unknown[]) => {
    const self: any = {
      from: () => self,
      innerJoin: () => self,
      leftJoin: () => self,
      where: () => self,
      orderBy: () => self,
      then: (resolve: (v: unknown[]) => unknown, reject: (r: unknown) => unknown) => Promise.resolve(rows).then(resolve, reject),
    };
    return self;
  };
  const db: any = { select: jest.fn(() => chain(queue.shift() ?? [])) };
  const service = new FeedConsolidationService(transactionCls(db), {} as any, {} as any);
  const sheet = (over: Record<string, unknown>) => ({
    consolidation_line_id: 'cl-1',
    loading_sheet_id: 'ls-1',
    loading_sheet_no: 'LOAD-REQ-A-10000',
    part_no: 1,
    status: 'RECEIVED',
    scheduled_qty_kg: '3000.0000',
    kg_loaded: '2000.0000',
    mill_approved_qty_kg: '3000.0000',
    shipment_id: 'sh-1',
    qty_shipped: '2000.0000',
    production_date: '2026-11-29',
    requisition_id: 'req-a',
    req_no: 'REQ-A',
    farm_code: 'MUL100',
    silo_code: 'MDS-DS1',
    item_code: 'FEED000010',
    ...over,
  });

  beforeEach(() => {
    queue.length = 0;
    db.select.mockClear();
    jest.spyOn(service as any, 'allowedFarmIds').mockResolvedValue(['farm-1']);
  });

  it('lists the oldest owed first, with what was sent and the open part', async () => {
    queue.push([
      sheet({}),
      sheet({ loading_sheet_id: 'ls-2', loading_sheet_no: 'LOAD-REQ-A-10000-2', part_no: 2, status: 'DRAFT', scheduled_qty_kg: '1000.0000', kg_loaded: null, shipment_id: null, production_date: '2026-11-30' }),
      sheet({ consolidation_line_id: 'cl-2', loading_sheet_id: 'ls-3', loading_sheet_no: 'LOAD-REQ-B-10000', requisition_id: 'req-b', req_no: 'REQ-B', production_date: '2026-11-28', kg_loaded: '1000.0000', qty_shipped: '1000.0000' }),
    ]);
    const rows = await service.outstanding('t-1', { userId: 'u-1' } as any);
    expect(rows.map((r) => r.req_no)).toEqual(['REQ-B', 'REQ-A']);
    expect(rows[1]).toMatchObject({
      requisition_id: 'req-a',
      farm_code: 'MUL100',
      silo_code: 'MDS-DS1',
      item_code: 'FEED000010',
      mill_approved_kg: 3000,
      sent_kg: 2000,
      outstanding_kg: 1000,
      first_production_date: '2026-11-29',
      open_part: { loading_sheet_id: 'ls-2', loading_sheet_no: 'LOAD-REQ-A-10000-2', production_date: '2026-11-30', status: 'DRAFT' },
    });
    expect(rows[0]).toMatchObject({ sent_kg: 1000, outstanding_kg: 2000, open_part: null });
  });

  it('leaves out a line with nothing owed and nothing open', async () => {
    queue.push([sheet({ kg_loaded: '3000.0000', qty_shipped: '3000.0000' })]);
    await expect(service.outstanding('t-1', {} as any)).resolves.toEqual([]);
  });

  it('counts what was sent from the shipments, not the kg typed as loaded', async () => {
    // Loaded says 2,000; the shipment carried 1,950.
    queue.push([sheet({ status: 'DISPATCHED', qty_shipped: '1950.0000' })]);
    const [row] = await service.outstanding('t-1', {} as any);
    expect(row).toMatchObject({ sent_kg: 1950, outstanding_kg: 1050 });
  });

  it('closed requisitions drop off: none is read for a user who sees no farm', async () => {
    (service as any).allowedFarmIds.mockResolvedValueOnce([]);
    await expect(service.outstanding('t-1', {} as any)).resolves.toEqual([]);
    expect(db.select).not.toHaveBeenCalled();
  });
});
