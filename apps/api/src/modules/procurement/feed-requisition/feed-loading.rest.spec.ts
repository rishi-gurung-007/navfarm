import { ConflictException } from '@nestjs/common';
import { transactionCls } from '../../../test-utils/transaction-cls';
import { FeedLoadingService } from './feed-loading.service';
import { FeedRequisitionService } from './feed-requisition.service';
import { activeBinAssignments } from './feed-bin-assignments.query';

jest.mock('./feed-bin-assignments.query', () => ({ activeBinAssignments: jest.fn() }));

// Plan 2026-11-26-feed-send-rest-later, Task 3: the mill sends what it still owes on its own loading sheet part.
describe('FeedLoadingService — send the rest', () => {
  const queue: unknown[][] = [];
  const chain = (rows: unknown[]) => {
    const self: any = {
      from: () => self,
      innerJoin: () => self,
      leftJoin: () => self,
      where: () => self,
      orderBy: () => self,
      limit: () => self,
      for: () => self,
      then: (resolve: (v: unknown[]) => unknown, reject: (r: unknown) => unknown) => Promise.resolve(rows).then(resolve, reject),
    };
    return self;
  };
  const inserted: any[] = [];
  const updated: any[] = [];
  const db: any = {
    select: jest.fn(() => chain(queue.shift() ?? [])),
    insert: jest.fn(() => ({ values: async (v: unknown) => void inserted.push(v) })),
    update: jest.fn(() => ({ set: (v: unknown) => (updated.push(v), { where: async () => undefined }) })),
  };
  const capacity = { assertConsolidationWithinCapacity: jest.fn().mockResolvedValue(undefined) };
  const service = new FeedLoadingService(transactionCls(db), undefined, capacity as any);

  const part1 = {
    loading_sheet_id: 'ls-1',
    loading_sheet_no: 'LOAD-REQ-MUL100-2026-00002-10000',
    part_no: 1,
    tenant_id: 't-1',
    company_id: 'co-1',
    consolidation_id: 'cons-1',
    consolidation_line_id: 'cl-1',
    requisition_id: 'req-1',
    requisition_line_id: 'rl-1',
    farm_id: 'farm-1',
    destination_silo_id: 'silo-1',
    item_id: 'item-10',
    mill_loading_bin_id: 'bin-1',
    requested_qty_kg: '3000.0000',
    mill_approved_qty_kg: '3000.0000',
    scheduled_qty_kg: '3000.0000',
    requested_delivery_date: '2026-11-27',
    production_date: '2026-11-29',
    compartment_no: 'C1',
    kg_loaded: '2000.0000',
    shipment_id: 'sh-1',
    shipment_no: 'SH-2026-0035',
    status: 'DISPATCHED',
  };
  const requisition = { req_no: 'REQ-MUL100-2026-00002', line_seq: 10000, qty_shipped: '2000.0000', document_status: 'RELEASED', short_closed_at: null };
  const item = { item_code: 'FEED000010' };
  /** scheduleRest's reads, in order: the sheet, the line's parts, the requisition and its line, the item. */
  const reads = (parts: unknown[] = [part1]) => queue.push([part1], parts, [requisition], [item]);

  beforeEach(() => {
    queue.length = 0;
    inserted.length = 0;
    updated.length = 0;
    jest.clearAllMocks();
    (activeBinAssignments as jest.Mock).mockResolvedValue([
      { assignmentId: 'a-1', itemId: 'item-10', productionDate: '2026-11-30', binLocationId: 'bin-1' },
    ]);
    jest.spyOn(service, 'findOne').mockImplementation(async (id: string) => ({ loading_sheet_id: id }) as any);
  });

  it('schedules the rest as part 2', async () => {
    reads();
    await service.scheduleRest('ls-1', { productionDate: '2026-11-30' }, 't-1', { userId: 'u-1' });
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      loading_sheet_no: 'LOAD-REQ-MUL100-2026-00002-10000-2',
      part_no: 2,
      scheduled_qty_kg: '1000',
      mill_approved_qty_kg: '1000',
      production_date: '2026-11-30',
      mill_loading_bin_id: 'bin-1',
      status: 'DRAFT',
      compartment_no: null,
      kg_loaded: null,
      shipment_id: null,
    });
    expect(capacity.assertConsolidationWithinCapacity).toHaveBeenCalledWith('t-1', 'co-1', [
      { productionDate: '2026-11-30', itemId: 'item-10', itemCode: 'FEED000010', millApprovedKg: 1000 },
    ]);
  });

  it('refuses while a part is open', async () => {
    reads([part1, { ...part1, loading_sheet_id: 'ls-2', loading_sheet_no: 'LOAD-REQ-MUL100-2026-00002-10000-2', part_no: 2, status: 'DRAFT', scheduled_qty_kg: '1000.0000', kg_loaded: null }]);
    const attempt = service.scheduleRest('ls-1', { productionDate: '2026-11-30' }, 't-1', {});
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toThrow('Part 2 (LOAD-REQ-MUL100-2026-00002-10000-2) is still open: dispatch it before scheduling more.');
    expect(inserted).toHaveLength(0);
  });

  it('refuses a date with no BIN assignment', async () => {
    reads();
    (activeBinAssignments as jest.Mock).mockResolvedValue([]);
    await expect(service.scheduleRest('ls-1', { productionDate: '2026-11-30' }, 't-1', {})).rejects.toThrow(
      'FEED000010 has no active mill BIN assignment on 2026-11-30.',
    );
    expect(inserted).toHaveLength(0);
  });

  it('refuses over capacity', async () => {
    reads();
    capacity.assertConsolidationWithinCapacity.mockRejectedValueOnce(new ConflictException('FEED000010 is above Mill Capacity Available on 2026-11-30.'));
    await expect(service.scheduleRest('ls-1', { productionDate: '2026-11-30' }, 't-1', {})).rejects.toThrow('above Mill Capacity Available');
    expect(inserted).toHaveLength(0);
  });

  it('links a shipment to each shipped line\'s open part', async () => {
    queue.push([
      { loading_sheet_id: 'ls-a2', requisition_line_id: 'rl-1', part_no: 2, status: 'DRAFT' },
      { loading_sheet_id: 'ls-b1', requisition_line_id: 'rl-2', part_no: 1, status: 'LOADED' },
    ]);
    await service.linkShipment('req-1', 'sh-2', 'SH-2026-0036', 't-1', ['rl-1', 'rl-2']);
    expect(db.select).toHaveBeenCalledTimes(1);
    expect(db.update).toHaveBeenCalledTimes(1);
    expect(updated).toEqual([{ shipment_id: 'sh-2', shipment_no: 'SH-2026-0036' }]);
  });

  it('links nothing when no part is open', async () => {
    queue.push([]);
    await service.linkShipment('req-1', 'sh-2', 'SH-2026-0036', 't-1', ['rl-1']);
    expect(updated).toEqual([]);
  });

  it('refuses a shipment when every loading sheet of a shipped line has been dispatched', async () => {
    queue.push([{ status: 'DISPATCHED', loading_sheet_no: 'LOAD-REQ-MUL100-2026-00002-10000', requisition_line_id: 'rl-1', req_no: 'REQ-MUL100-2026-00002' }]);
    await expect(service.assertCanShip('req-1', 't-1', ['rl-1'])).rejects.toThrow(
      'Every loading sheet for REQ-MUL100-2026-00002 on this line (latest LOAD-REQ-MUL100-2026-00002-10000) has been dispatched. Send the rest from the Loading screen first.',
    );
  });

  it('refuses a dispatched line even when another line of the requisition still has an open part', async () => {
    queue.push([
      { status: 'DISPATCHED', loading_sheet_no: 'LOAD-R-10000', requisition_line_id: 'rl-1', req_no: 'R' },
      { status: 'DRAFT', loading_sheet_no: 'LOAD-R-20000', requisition_line_id: 'rl-2', req_no: 'R' },
    ]);
    await expect(service.assertCanShip('req-1', 't-1', ['rl-1', 'rl-2'])).rejects.toBeInstanceOf(ConflictException);
  });

  it('allows a shipment while each shipped line has an open part, or before any loading sheet exists', async () => {
    queue.push([
      { status: 'DISPATCHED', loading_sheet_no: 'LOAD-R-10000', requisition_line_id: 'rl-1', req_no: 'R' },
      { status: 'DRAFT', loading_sheet_no: 'LOAD-R-10000-2', requisition_line_id: 'rl-1', req_no: 'R' },
      { status: 'DRAFT', loading_sheet_no: 'LOAD-R-20000', requisition_line_id: 'rl-2', req_no: 'R' },
    ]);
    await expect(service.assertCanShip('req-1', 't-1', ['rl-1', 'rl-2'])).resolves.toBeUndefined();
    queue.push([]);
    await expect(service.assertCanShip('req-1', 't-1', ['rl-1'])).resolves.toBeUndefined();
  });
});

describe('FeedRequisitionService.shipment — the loading sheet guard', () => {
  it('refuses a shipment with no open loading sheet', async () => {
    const db: any = { transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db) };
    const stockTransfers = { postShipment: jest.fn() };
    const loading = {
      assertCanShip: jest.fn().mockRejectedValue(new ConflictException('Every loading sheet for REQ-1 has been dispatched. Send the rest from the Loading screen first.')),
      linkShipment: jest.fn(),
    };
    const service = new FeedRequisitionService(
      transactionCls(db),
      { withFarmScope: (_f: string, _c: string, work: () => unknown) => work() } as any,
      { registerDocumentHandler: jest.fn() } as any,
      {} as any, {} as any, {} as any, {} as any,
      stockTransfers as any,
      loading as any,
    );
    jest.spyOn(service as any, 'resolveOwnFarm').mockResolvedValue({ farmId: 'farm-1', companyId: 'co-1' });
    jest.spyOn(service as any, 'assertMayShip').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'linkedTransferForExecution').mockResolvedValue({ transfer: {}, lines: [{ transfer_line_id: 'tl-1', requisition_line_id: 'rl-1' }] });
    await expect(
      service.shipment('req-1', { transfer_id: 'tr-1', posting_date: '2026-11-30', lines: [{ requisition_line_id: 'rl-1', quantity: 1000 }] }, 't-1', { userId: 'u-1' }),
    ).rejects.toThrow('Send the rest from the Loading screen first.');
    expect(loading.assertCanShip).toHaveBeenCalledWith('req-1', 't-1', ['rl-1']);
    expect(stockTransfers.postShipment).not.toHaveBeenCalled();
  });
});
