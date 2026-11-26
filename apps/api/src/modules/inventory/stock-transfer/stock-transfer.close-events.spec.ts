/**
 * Closing a transfer whose shipments and receipts were posted as events (Part E Task 4). Their ledger rows are filed under the
 * SH-/RC- nos., not the transfer no., so close() used to count nothing In Transit: it never refused and never wrote anything off,
 * and a receipt shortfall's value stayed in GL Inventory in Transit (1040). Found closing a feed requisition short, 26 Nov.
 */
import { transactionCls } from '../../../test-utils/transaction-cls';
import { StockTransferService } from './stock-transfer.service';

const line = { line_id: 'ln-1', item_id: 'item-1', uom: 'KG', quantity: '3000', lot_no: null, serial_no: null };
const transfer = {
  transfer_id: 'tr-1',
  transfer_no: 'TR-000035',
  company_id: 'co-1',
  status: 'PARTIALLY_RECEIVED',
  from_warehouse_id: 'bin-1',
  to_warehouse_id: 'silo-1',
  remarks: null,
  lines: [line],
};

function harness(shipmentLines: unknown[]) {
  const queue: unknown[][] = [shipmentLines];
  const chain = (rows: unknown[]) => {
    const self: any = {};
    for (const m of ['from', 'innerJoin', 'leftJoin', 'where', 'orderBy', 'limit', 'for']) self[m] = () => self;
    self.then = (ok: any, err: any) => Promise.resolve(rows).then(ok, err);
    return self;
  };
  const db: any = {
    select: jest.fn(() => chain(queue.shift() ?? [])),
    update: jest.fn(() => ({ set: () => ({ where: async () => undefined }) })),
  };
  const ledger = {
    transferShipmentRemainingValue: jest.fn().mockResolvedValue(17.62),
    writePositiveEntry: jest.fn().mockResolvedValue({ ledger_id: 'led-r' }),
    writeNegativeEntry: jest.fn().mockResolvedValue({ ledger_id: 'led-n' }),
  };
  const gl = { postInventoryLedgerEntry: jest.fn().mockResolvedValue(undefined) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const service = new StockTransferService(transactionCls(db), audit as any, ledger as any, gl as any, {} as any, {} as any, {} as any);
  jest.spyOn(service as any, 'loadForClose').mockResolvedValue(transfer);
  jest.spyOn(service as any, 'getLedgerHistory').mockResolvedValue([]);
  jest.spyOn(service as any, 'pendingQcReceipts').mockResolvedValue([]);
  jest.spyOn(service as any, 'receivedAgainstShipment').mockResolvedValue(new Map([['sl-1', { qty: 1950, receiptNos: ['RC-2026-0035'] }]]));
  jest.spyOn(service, 'findOne').mockResolvedValue({ transfer_id: 'tr-1' } as any);
  return { service, ledger, gl };
}

const shipped = [{ shipment_line_id: 'sl-1', line_id: 'ln-1', quantity: '2000', lot_no: null, serial_no: null, shipment_id: 'sh-1', shipment_no: 'SH-2026-0035' }];

describe('StockTransferService.close — event shipments', () => {
  it('refuses while an event shipment still has stock In Transit', async () => {
    const { service, ledger } = harness(shipped);
    await expect(service.close('tr-1', 't-1', { userId: 'u-1' })).rejects.toThrow(
      'Cannot close Transfer Order while 50 units are still In Transit.',
    );
    expect(ledger.writePositiveEntry).not.toHaveBeenCalled();
  });

  it('writes the shortfall off at the destination at the value it holds In Transit, under the shipment no.', async () => {
    const { service, ledger, gl } = harness(shipped);
    await service.close('tr-1', 't-1', { userId: 'u-1' }, { writeOffInTransit: true, reason: 'Spillage' });
    expect(ledger.transferShipmentRemainingValue).toHaveBeenCalledWith({
      tenantId: 't-1',
      shipmentNo: 'SH-2026-0035',
      lineId: 'ln-1',
      receiptNos: ['RC-2026-0035'],
    });
    expect(ledger.writePositiveEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        documentNo: 'SH-2026-0035',
        transactionType: 'TRANSFER_RECEIPT',
        quantity: 50,
        amount: 17.62,
        warehouseId: 'silo-1',
      }),
    );
    expect(ledger.writeNegativeEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        documentNo: 'SH-2026-0035',
        transactionType: 'VARIANCE_NEGATIVE',
        quantity: 50,
        warehouseId: 'silo-1',
        sourceLedgerId: 'led-r',
      }),
    );
    expect(gl.postInventoryLedgerEntry).toHaveBeenCalledTimes(2);
  });

  it('returns the shortfall into the source when asked, with no loss', async () => {
    const { service, ledger } = harness(shipped);
    await service.close('tr-1', 't-1', { userId: 'u-1' }, { returnToSource: true });
    expect(ledger.writePositiveEntry).toHaveBeenCalledWith(expect.objectContaining({ quantity: 50, amount: 17.62, warehouseId: 'bin-1' }));
    expect(ledger.writeNegativeEntry).not.toHaveBeenCalled();
  });

  it('closes with nothing to clear when every event shipment was received', async () => {
    const { service, ledger } = harness([{ ...shipped[0], quantity: '1950' }]);
    await service.close('tr-1', 't-1', { userId: 'u-1' });
    expect(ledger.writePositiveEntry).not.toHaveBeenCalled();
  });
});
