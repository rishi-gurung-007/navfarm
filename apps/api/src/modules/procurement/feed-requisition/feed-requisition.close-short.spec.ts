import { NotFoundException } from '@nestjs/common';
import { transactionCls } from '../../../test-utils/transaction-cls';
import { FeedRequisitionService } from './feed-requisition.service';

// Plan 2026-11-26-feed-send-rest-later, Task 4: the requestor closes a partly received feed requisition short.
function harness(
  state: { fulfilment_status: string | null; short_closed_at?: string | null; qty_shipped: string; qty_received: string },
  transfers: Array<{ transfer_id: string; status: string }> = [{ transfer_id: 'tr-1', status: 'PARTIALLY_RECEIVED' }],
  receiptReads: unknown[][] = [],
) {
  const queue: unknown[][] = [];
  const chain = (rows: unknown[]) => {
    const self: any = {
      from: () => self,
      innerJoin: () => self,
      leftJoin: () => self,
      where: () => self,
      orderBy: () => self,
      groupBy: () => self,
      limit: () => self,
      for: () => self,
      then: (resolve: (v: unknown[]) => unknown, reject: (r: unknown) => unknown) => Promise.resolve(rows).then(resolve, reject),
    };
    return self;
  };
  const updates: Array<{ table: unknown; values: any }> = [];
  const db: any = {
    transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db),
    select: jest.fn(() => chain(queue.shift() ?? [])),
    update: jest.fn((table: unknown) => ({ set: (values: unknown) => (updates.push({ table, values }), { where: async () => undefined }) })),
  };
  // closeShort's reads, in order: the requisition and its line totals, the linked transfers.
  // Then, for settled shortfalls: the transfer lines with their requisition line totals, and their receipt lines.
  queue.push([{ req_no: 'REQ-1', short_closed_at: null, ...state }], transfers, ...receiptReads);
  const stockTransfers = { close: jest.fn().mockResolvedValue({}) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const service = new FeedRequisitionService(
    transactionCls(db),
    { withFarmScope: (_f: string, _c: string, work: () => unknown) => work() } as any,
    { registerDocumentHandler: jest.fn() } as any,
    {} as any, {} as any, {} as any, {} as any,
    stockTransfers as any,
    undefined,
    audit as any,
  );
  const resolveOwnFarm = jest.spyOn(service as any, 'resolveOwnFarm').mockResolvedValue({ farmId: 'farm-1', companyId: 'co-1' });
  jest.spyOn(service as any, 'readView').mockResolvedValue({ requisition_id: 'req-1' });
  return { service, stockTransfers, audit, updates, resolveOwnFarm };
}

describe('FeedRequisitionService.closeShort', () => {
  const user = { userId: 'u-1' };

  it('closes every open transfer of a requisition released as one per line, and skips one already posted', async () => {
    const { service, stockTransfers } = harness(
      { fulfilment_status: 'PARTIALLY_RECEIVED', qty_shipped: '5000', qty_received: '5000' },
      [
        { transfer_id: 'tr-1', status: 'POSTED' },
        { transfer_id: 'tr-2', status: 'PARTIALLY_RECEIVED' },
        { transfer_id: 'tr-3', status: 'CANCELLED' },
      ],
    );
    await service.closeShort('req-1', { reason: 'Diet changed' }, 't-1', user);
    expect(stockTransfers.close).toHaveBeenCalledTimes(1);
    expect(stockTransfers.close).toHaveBeenCalledWith('tr-2', 't-1', user, { reason: 'Diet changed' });
  });

  it('closes a partly received requisition', async () => {
    const { service, stockTransfers, audit, updates } = harness({ fulfilment_status: 'PARTIALLY_RECEIVED', qty_shipped: '2000', qty_received: '2000' });
    await service.closeShort('req-1', { reason: 'Diet changed' }, 't-1', user);
    expect(stockTransfers.close).toHaveBeenCalledWith('tr-1', 't-1', user, { reason: 'Diet changed' });
    const requisitionUpdate = updates.find((u) => 'short_close_reason' in u.values)!;
    expect(requisitionUpdate.values).toMatchObject({
      fulfilment_status: 'RECEIVED',
      document_status: 'RECEIVED',
      short_close_reason: 'Diet changed',
      short_closed_by: 'u-1',
    });
    expect(requisitionUpdate.values.short_closed_at).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/));
    // Its open loading sheet parts are cancelled, so the mill does not send them.
    expect(updates.some((u) => u.values.status === 'CANCELLED')).toBe(true);
    // Dispatched parts arrived (nothing is in transit), so they are received, and the loading screen offers nothing more.
    expect(updates.some((u) => u.values.status === 'RECEIVED')).toBe(true);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'FEED_REQUISITION_CLOSED_SHORT', entityId: 'req-1' }));
  });

  it('counts a shortfall its receipt explained as settled, and writes it off on the transfer under that reason', async () => {
    const { service, stockTransfers, updates } = harness(
      { fulfilment_status: 'PARTIALLY_RECEIVED', qty_shipped: '2000', qty_received: '1950' },
      [{ transfer_id: 'tr-1', status: 'PARTIALLY_RECEIVED' }],
      [
        [{ line_id: 'tl-1', transfer_id: 'tr-1', qty_shipped: '2000', qty_received: '1950' }],
        [{ line_id: 'tl-1', variance_qty: '50.0000', variance_reason: 'Spillage', created_at: '2026-11-26 10:00:00', receipt_no: 'RC-1' }],
      ],
    );
    await service.closeShort('req-1', { reason: 'Diet changed' }, 't-1', user);
    expect(stockTransfers.close).toHaveBeenCalledWith('tr-1', 't-1', user, {
      reason: 'Diet changed (receipt shortfall: Spillage)',
      writeOffInTransit: true,
    });
    expect(updates.find((u) => 'short_close_reason' in u.values)!.values).toMatchObject({ fulfilment_status: 'RECEIVED' });
  });

  it('still refuses what was shipped after the receipt that explained a shortfall', async () => {
    const { service, stockTransfers } = harness(
      { fulfilment_status: 'PARTIALLY_RECEIVED', qty_shipped: '3000', qty_received: '1950' },
      [{ transfer_id: 'tr-1', status: 'PARTIALLY_RECEIVED' }],
      [
        [{ line_id: 'tl-1', transfer_id: 'tr-1', qty_shipped: '3000', qty_received: '1950' }],
        [{ line_id: 'tl-1', variance_qty: '50.0000', variance_reason: 'Spillage', created_at: '2026-11-26 10:00:00', receipt_no: 'RC-1' }],
      ],
    );
    await expect(service.closeShort('req-1', { reason: 'Diet changed' }, 't-1', user)).rejects.toThrow(
      '1,000 KG is still on the way: receive it before closing.',
    );
    expect(stockTransfers.close).not.toHaveBeenCalled();
  });

  it('refuses while feed is in transit', async () => {
    const { service, stockTransfers, updates } = harness({ fulfilment_status: 'PARTIALLY_RECEIVED', qty_shipped: '3000', qty_received: '2000' });
    await expect(service.closeShort('req-1', { reason: 'Diet changed' }, 't-1', user)).rejects.toThrow(
      '1,000 KG is still on the way: receive it before closing.',
    );
    expect(stockTransfers.close).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it('refuses without a reason', async () => {
    const { service } = harness({ fulfilment_status: 'PARTIALLY_RECEIVED', qty_shipped: '2000', qty_received: '2000' });
    await expect(service.closeShort('req-1', { reason: ' ' }, 't-1', user)).rejects.toThrow('Give a reason for closing short.');
  });

  it('refuses a fully received requisition', async () => {
    const { service } = harness({ fulfilment_status: 'RECEIVED', qty_shipped: '3000', qty_received: '3000' });
    await expect(service.closeShort('req-1', { reason: 'x' }, 't-1', user)).rejects.toThrow(
      'Only a partly received requisition can be closed short.',
    );
  });

  it("refuses another farm's requisition", async () => {
    const { service, resolveOwnFarm, stockTransfers } = harness({ fulfilment_status: 'PARTIALLY_RECEIVED', qty_shipped: '2000', qty_received: '2000' });
    resolveOwnFarm.mockRejectedValueOnce(new NotFoundException("Requisition 'req-1' not found."));
    await expect(service.closeShort('req-1', { reason: 'x' }, 't-1', user)).rejects.toBeInstanceOf(NotFoundException);
    expect(stockTransfers.close).not.toHaveBeenCalled();
  });
});
