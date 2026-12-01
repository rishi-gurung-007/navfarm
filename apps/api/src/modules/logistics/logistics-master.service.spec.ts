import { transactionCls } from '../../test-utils/transaction-cls';
import { LogisticsMasterService } from './logistics-master.service';
import { masterByPath } from './logistics-masters';

/** Freight rate approval (Logistics Phase 4): what an edit does to a rate in each approval state. */
describe('LogisticsMasterService freight rate edits', () => {
  const master = masterByPath.get('freight-rate')!;
  const updates: any[] = [];
  let affectedRows = 1;
  const db: any = {
    update: jest.fn(() => ({
      set: jest.fn((set: any) => {
        updates.push(set);
        return { where: jest.fn().mockResolvedValue([{ affectedRows }]) };
      }),
    })),
  };
  const audit = { log: jest.fn().mockResolvedValue({}) };
  const service = new LogisticsMasterService(transactionCls(db), audit as never);

  const rate = (approval_status: string) => ({
    rate_id: 'r-1', tenant_id: 't1', company_id: 'co-1', carrier_supplier_id: 'sup-1', route_id: null, rate_basis: 'KM',
    rate: '10.0000', minimum_charge: null, fuel_surcharge_pct: null, waiting_rate_per_hour: null,
    valid_from: '2026-01-01', valid_to: null, approval_status, is_active: true,
  });

  const stored = (status: string) => {
    jest.spyOn(service, 'findOne').mockResolvedValue(rate(status));
    // References and overlap are other rules with their own queries; not what is under test here.
    jest.spyOn(service as any, 'assertReferences').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'assertNoRateOverlap').mockResolvedValue(undefined);
  };

  beforeEach(() => {
    updates.length = 0;
    affectedRows = 1;
    audit.log.mockClear();
    jest.restoreAllMocks();
  });

  it('refuses editing a PENDING rate', async () => {
    stored('PENDING');

    await expect(service.update(master, 'r-1', { rate: 12 }, 't1')).rejects.toThrow('waiting for approval');
    expect(updates).toEqual([]);
  });

  it.each(['APPROVED', 'REJECTED'])('editing an %s rate returns it to DRAFT', async (status) => {
    stored(status);

    await service.update(master, 'r-1', { rate: 12 }, 't1');

    expect(updates).toEqual([expect.objectContaining({ rate: '12', approval_status: 'DRAFT' })]);
  });

  it('saving an APPROVED rate with nothing changed keeps it APPROVED', async () => {
    stored('APPROVED');

    await service.update(master, 'r-1', {
      carrier_supplier_id: 'sup-1', route_id: '', rate_basis: 'KM', rate: '10', minimum_charge: null,
      valid_from: '2026-01-01', valid_to: '',
    }, 't1');

    expect(updates[0]).not.toHaveProperty('approval_status');
  });

  it('saving a REJECTED rate with nothing changed still returns it to DRAFT', async () => {
    stored('REJECTED');

    await service.update(master, 'r-1', { carrier_supplier_id: 'sup-1', rate_basis: 'KM', rate: '10', valid_from: '2026-01-01' }, 't1');

    expect(updates[0]).toMatchObject({ approval_status: 'DRAFT' });
  });

  it('editing a DRAFT rate leaves its status alone', async () => {
    stored('DRAFT');

    await service.update(master, 'r-1', { rate: 12 }, 't1');

    expect(updates[0]).not.toHaveProperty('approval_status');
  });

  it('refuses the edit when the rate changed state after it was read', async () => {
    stored('DRAFT');
    affectedRows = 0;

    await expect(service.update(master, 'r-1', { rate: 12 }, 't1')).rejects.toThrow('changed while');
    expect(audit.log).not.toHaveBeenCalled();
  });
});
