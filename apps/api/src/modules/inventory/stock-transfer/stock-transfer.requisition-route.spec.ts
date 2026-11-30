import { StockTransferController } from './stock-transfer.controller';

/**
 * A requisition's transfer shipped or received on the Transfer Order screen goes through the requisition, so the requisition shows the shipment
 * and receipt too (27 Nov: TR-000001 was shipped here, left no shipment record, and the requisition then had nothing to receive against).
 */
describe('StockTransferController - a requisition transfer on the Transfer Order screen', () => {
  const service = { ship: jest.fn(), receive: jest.fn(), findOne: jest.fn().mockResolvedValue({ transfer_id: 't1', status: 'IN_TRANSIT' }), assertNotRequisitionTransfer: jest.fn() };
  const requisitions = { shipFromTransfer: jest.fn(), receiveFromTransfer: jest.fn() };
  const moduleRef = { get: jest.fn(() => requisitions) };
  const controller = new StockTransferController(service as any, moduleRef as any);
  const req = { user: { tenantId: 'ten', userId: 'u1' } };

  beforeEach(() => jest.clearAllMocks());

  it('ships it as the requisition\'s shipment, not the bare transfer', async () => {
    requisitions.shipFromTransfer.mockResolvedValueOnce({ requisition_id: 'r1' });
    const res = await controller.ship('t1', { posting_date: '2026-11-27' } as any, req);
    expect(requisitions.shipFromTransfer).toHaveBeenCalledWith('t1', { posting_date: '2026-11-27' }, 'ten', req.user);
    expect(service.ship).not.toHaveBeenCalled();
    expect(res.data).toEqual({ transfer_id: 't1', status: 'IN_TRANSIT' });
  });

  it('receives it as the requisition\'s receipt', async () => {
    requisitions.receiveFromTransfer.mockResolvedValueOnce({ requisition_id: 'r1' });
    const dto = { lines: [{ line_id: 'l1', received_quantity: 10 }] };
    await controller.receive('t1', dto as any, req);
    expect(requisitions.receiveFromTransfer).toHaveBeenCalledWith('t1', dto, 'ten', req.user);
    expect(service.receive).not.toHaveBeenCalled();
  });

  it('leaves a transfer no requisition owns to the transfer service, as before', async () => {
    requisitions.shipFromTransfer.mockResolvedValueOnce(null);
    requisitions.receiveFromTransfer.mockResolvedValueOnce(null);
    service.ship.mockResolvedValueOnce({ transfer_id: 't2' });
    service.receive.mockResolvedValueOnce({ transfer_id: 't2' });
    await controller.ship('t2', {} as any, req);
    await controller.receive('t2', {} as any, req);
    expect(service.ship).toHaveBeenCalledWith('t2', {}, 'ten', req.user);
    expect(service.receive).toHaveBeenCalledWith('t2', {}, 'ten', req.user);
  });
});
