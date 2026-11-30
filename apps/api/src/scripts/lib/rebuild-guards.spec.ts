import { assertSafeRebuildTarget, parseRebuildArgs } from './rebuild-guards';

describe('rebuild guards', () => {
  const local = { DATABASE_HOST: '127.0.0.1' };

  it('allows the local NAVFarm databases', () => {
    expect(() => assertSafeRebuildTarget(local, ['nf_master', 'nf_system', 'nf_devco'])).not.toThrow();
  });

  it('under nf2_, drops only nf2_ databases', () => {
    const env = { ...local, NAVFARM_DB_PREFIX: 'nf2_' };
    expect(() => assertSafeRebuildTarget(env, ['nf2_master', 'nf2_devco'])).not.toThrow();
    expect(() => assertSafeRebuildTarget(env, ['nf_devco'])).toThrow('Refusing to drop nf_devco');
  });

  it('refuses a remote host', () => {
    expect(() => assertSafeRebuildTarget({ DATABASE_HOST: 'gateway01.tidbcloud.com' }, ['nf_devco']))
      .toThrow('Demo rebuild only runs against a local MySQL');
  });

  it('refuses any NavCRM database', () => {
    expect(() => assertSafeRebuildTarget(local, ['nf_devco', 'navcrm_tenant_dev']))
      .toThrow('Refusing to drop navcrm_tenant_dev');
  });

  it('refuses a database outside the NAVFarm naming', () => {
    expect(() => assertSafeRebuildTarget(local, ['mysql'])).toThrow('Refusing to drop mysql');
  });

  // The pre-nf_ names are exactly what another app on a shared MySQL might
  // use, so they must no longer pass as NAVFarm's.
  it('refuses the old unprefixed NAVFarm names', () => {
    expect(() => assertSafeRebuildTarget(local, ['tenant_devco'])).toThrow('Refusing to drop tenant_devco');
    expect(() => assertSafeRebuildTarget(local, ['navfarm_master'])).toThrow('Refusing to drop navfarm_master');
  });

  it('is read-only unless --apply is passed', () => {
    expect(parseRebuildArgs([])).toEqual({ apply: false, chaptersOnly: false, skipReset: false });
    expect(parseRebuildArgs(['--apply', '--skip-reset'])).toEqual({ apply: true, chaptersOnly: false, skipReset: true });
  });

  it('accepts a volume for the chapters and refuses an unknown one', () => {
    expect(parseRebuildArgs(['--apply', '--volume=light']).volume).toBe('light');
    expect(() => parseRebuildArgs(['--volume=huge'])).toThrow("Unknown volume 'huge'");
  });

  it('accepts the small preset and refuses an unknown one', () => {
    expect(parseRebuildArgs(['--apply', '--preset=small']).preset).toBe('small');
    expect(parseRebuildArgs(['--apply', '--preset=full']).preset).toBe('full');
    expect(parseRebuildArgs(['--apply', '--preset=lean']).preset).toBe('lean');
    expect(parseRebuildArgs(['--apply', '--preset=costing']).preset).toBe('costing');
    expect(() => parseRebuildArgs(['--preset=huge'])).toThrow("Unknown preset 'huge'");
  });

  // Added in fix round 1: a name that matches the NAVFarm regex (nf_[a-z0-9_]+)
  // AND contains "navcrm" isolates the `.includes('navcrm')` branch from the
  // regex-mismatch branch above it — "refuses a database outside the NAVFarm
  // naming" only proves a name failing BOTH checks is rejected; this proves the
  // navcrm substring check still fires even when the regex alone would have let
  // the name through.
  it('refuses a NavCRM database even if it happens to match the NAVFarm naming shape', () => {
    expect(() => assertSafeRebuildTarget(local, ['nf_navcrm_x'])).toThrow('Refusing to drop nf_navcrm_x');
  });

  it('refuses the protected PortaTestNavFarm tenant database', () => {
    expect(() => assertSafeRebuildTarget(local, ['nf_portatestnavfarm']))
      .toThrow('Refusing to drop protected database nf_portatestnavfarm');
  });
});
