import { LogisticsAlertSchedulerService } from './logistics-alert-scheduler.service';

const tenant = (code: string) => ({ tenant_id: `id-${code}`, tenant_code: code, is_active: true });

function harness(tenants: any[] = [tenant('a'), tenant('b')]) {
  const where = jest.fn(async () => tenants);
  const select = jest.fn(() => ({ from: () => ({ where }) }));
  const masterDb: any = { select };
  const cls: any = { set: jest.fn(), get: jest.fn(), run: (fn: () => unknown) => fn() };
  const connections: any = { getTenantConnection: jest.fn(async (t: any) => ({ db: t.tenant_code })) };
  const alerts: any = {
    companiesWithRules: jest.fn(async () => ['co-1']),
    evaluateCompany: jest.fn(async () => ({ raised: 0, resolved: 0 })),
  };
  const service = new LogisticsAlertSchedulerService(cls, masterDb, connections, alerts);
  const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
  return { service, select, where, cls, connections, alerts, warn };
}

describe('LogisticsAlertSchedulerService.tick', () => {
  const original = process.env.LOGISTICS_ALERTS_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.LOGISTICS_ALERTS_ENABLED;
    else process.env.LOGISTICS_ALERTS_ENABLED = original;
  });

  it('does nothing and reads no tenant unless LOGISTICS_ALERTS_ENABLED is exactly true', async () => {
    const h = harness();
    delete process.env.LOGISTICS_ALERTS_ENABLED;
    await h.service.tick();
    process.env.LOGISTICS_ALERTS_ENABLED = '1';
    await h.service.tick();
    expect(h.select).not.toHaveBeenCalled();
    expect(h.alerts.evaluateCompany).not.toHaveBeenCalled();
  });

  it('is read at call time: setting the flag later turns the job on', async () => {
    const h = harness();
    delete process.env.LOGISTICS_ALERTS_ENABLED;
    await h.service.tick();
    expect(h.select).not.toHaveBeenCalled();
    process.env.LOGISTICS_ALERTS_ENABLED = 'true';
    await h.service.tick(1000);
    expect(h.alerts.evaluateCompany).toHaveBeenCalledWith('co-1', 'id-a', 1000);
    expect(h.alerts.evaluateCompany).toHaveBeenCalledWith('co-1', 'id-b', 1000);
  });

  it('a failing tenant connection does not stop the next tenant', async () => {
    process.env.LOGISTICS_ALERTS_ENABLED = 'true';
    const h = harness();
    h.connections.getTenantConnection.mockImplementation(async (t: any) => {
      if (t.tenant_code === 'a') throw new Error('unknown database');
      return { db: t.tenant_code };
    });
    await h.service.tick();
    expect(h.alerts.evaluateCompany).toHaveBeenCalledTimes(1);
    expect(h.alerts.evaluateCompany).toHaveBeenCalledWith('co-1', 'id-b', expect.any(Number));
    expect(h.warn).toHaveBeenCalledTimes(1);
  });

  it('a failing company does not stop the next company', async () => {
    process.env.LOGISTICS_ALERTS_ENABLED = 'true';
    const h = harness([tenant('a')]);
    h.alerts.companiesWithRules.mockResolvedValue(['co-1', 'co-2']);
    h.alerts.evaluateCompany.mockImplementation(async (companyId: string) => {
      if (companyId === 'co-1') throw new Error('boom');
      return { raised: 1, resolved: 0 };
    });
    await h.service.tick();
    expect(h.alerts.evaluateCompany).toHaveBeenCalledTimes(2);
    expect(h.alerts.evaluateCompany).toHaveBeenLastCalledWith('co-2', 'id-a', expect.any(Number));
  });

  it('puts the tenant id and connection on the cls before evaluating', async () => {
    process.env.LOGISTICS_ALERTS_ENABLED = 'true';
    const h = harness([tenant('a')]);
    await h.service.tick();
    expect(h.cls.set).toHaveBeenCalledWith('tenantId', 'id-a');
    expect(h.cls.set).toHaveBeenCalledWith('tenantDb', { db: 'a' });
  });

  it('a tick started while another is running does nothing, and the flag resets afterwards', async () => {
    process.env.LOGISTICS_ALERTS_ENABLED = 'true';
    const h = harness([tenant('a')]);
    let release!: () => void;
    h.alerts.evaluateCompany.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ raised: 0, resolved: 0 }); }));
    const first = h.service.tick();
    await new Promise((r) => setImmediate(r));
    await h.service.tick();
    expect(h.select).toHaveBeenCalledTimes(1);
    release();
    await first;
    await h.service.tick();
    expect(h.select).toHaveBeenCalledTimes(2);
  });

  it('warns once per process for a repeating failure', async () => {
    process.env.LOGISTICS_ALERTS_ENABLED = 'true';
    const h = harness([tenant('a')]);
    h.alerts.evaluateCompany.mockRejectedValue(new Error('boom'));
    await h.service.tick();
    await h.service.tick();
    await h.service.tick();
    expect(h.warn).toHaveBeenCalledTimes(1);
  });

  it('warns once for a tenant whose rule lookup keeps failing', async () => {
    process.env.LOGISTICS_ALERTS_ENABLED = 'true';
    const h = harness([tenant('a')]);
    h.alerts.companiesWithRules.mockRejectedValue(new Error('no table'));
    await h.service.tick();
    await h.service.tick();
    expect(h.warn).toHaveBeenCalledTimes(1);
  });
});
