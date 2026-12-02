import { assertDatabaseAllowed } from './database-allowlist';
import {
  assertOverridesMatchPrefix, assertOwnDatabase, masterDatabaseName, navfarmDbPrefix, systemDatabaseName,
  tenantDatabaseName,
} from './database-names';

describe('database names', () => {
  const nf2 = { NAVFARM_DB_PREFIX: 'nf2_' };

  it('defaults to nf_', () => {
    expect([masterDatabaseName({}), systemDatabaseName({}), tenantDatabaseName('DevCo', {})])
      .toEqual(['nf_master', 'nf_system', 'nf_devco']);
    expect(navfarmDbPrefix({ NAVFARM_DB_PREFIX: '' })).toBe('nf_');
  });

  it('follows the prefix', () => {
    expect([masterDatabaseName(nf2), systemDatabaseName(nf2), tenantDatabaseName('devco', nf2)])
      .toEqual(['nf2_master', 'nf2_system', 'nf2_devco']);
  });

  it.each(['NF2_', 'nf2', 'nf2-', '_', 'nf 2_'])('refuses prefix %s', (prefix) => {
    expect(() => navfarmDbPrefix({ NAVFARM_DB_PREFIX: prefix })).toThrow('NAVFARM_DB_PREFIX');
  });

  it('refuses names outside the prefix', () => {
    expect(() => masterDatabaseName({ ...nf2, DATABASE_NAME: 'nf_master' })).toThrow('DATABASE_NAME');
    expect(() => systemDatabaseName({ ...nf2, SYSTEM_TENANT_DATABASE: 'nf_system' })).toThrow('SYSTEM_TENANT_DATABASE');
    expect(() => masterDatabaseName({ DATABASE_NAME: 'nf2_master' })).toThrow('DATABASE_NAME');
  });

  it('accepts an override inside the prefix', () => {
    expect(masterDatabaseName({ ...nf2, DATABASE_NAME: 'nf2_registry' })).toBe('nf2_registry');
  });

  it('leaves the piggery isolated mode alone', () => {
    expect(masterDatabaseName({ DATABASE_NAME: 'piggery_master' })).toBe('piggery_master');
    expect(systemDatabaseName({ SYSTEM_TENANT_DATABASE: 'piggery_tenant_system' })).toBe('piggery_tenant_system');
  });

  it('reads the environment when called, not when imported', () => {
    const before = process.env.NAVFARM_DB_PREFIX;
    process.env.NAVFARM_DB_PREFIX = 'nf2_';
    try {
      expect(tenantDatabaseName('devco')).toBe('nf2_devco');
    } finally {
      if (before === undefined) delete process.env.NAVFARM_DB_PREFIX;
      else process.env.NAVFARM_DB_PREFIX = before;
    }
  });

  // A registry row or an override can name any database; on a second instance
  // that must not be a way into the first instance's data.
  it('under another prefix, refuses a database that does not carry it', () => {
    expect(() => assertOwnDatabase('nf_ccc', 'import', nf2)).toThrow('nf_ccc');
    expect(() => assertOwnDatabase(null as unknown as string, 'import', nf2)).toThrow('NAVFARM_DB_PREFIX');
    expect(() => assertOwnDatabase('nf2_ccc', 'import', nf2)).not.toThrow();
    expect(() => assertDatabaseAllowed('nf_portatestnavfarm', 'tenant x', nf2)).toThrow('nf_portatestnavfarm');
  });

  it('with no prefix of its own, accepts whatever the registry says', () => {
    expect(() => assertOwnDatabase('tenant_legacy', 'registry', {})).not.toThrow();
    expect(() => assertOwnDatabase('tenant_legacy', 'registry', { NAVFARM_DB_PREFIX: 'nf_' })).not.toThrow();
    expect(() => assertOverridesMatchPrefix({ DEV_TENANT_DATABASE: 'piggery_tenant_x' })).not.toThrow();
  });

  it.each([
    'DEV_TENANT_DATABASE', 'DEMO_TENANT_DATABASE', 'TENANT_DB_NAME', 'TENANT_DB', 'DATABASE_NAME_TENANT',
    'RESEED_SERIES_TENANT_DB',
  ])('under another prefix, refuses %s pointing outside it', (variable) => {
    expect(() => assertOverridesMatchPrefix({ ...nf2, [variable]: 'nf_devco' })).toThrow(variable);
    expect(() => assertOverridesMatchPrefix({ ...nf2, [variable]: 'nf2_devco' })).not.toThrow();
  });
});
