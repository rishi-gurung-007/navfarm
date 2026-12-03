import { drizzle } from 'drizzle-orm/mysql2';
import type { FarmScope } from '../../../common/farm-scope';
import {
  healthOpeningHeadQuery,
  healthRecordsQuery,
} from './batch-health-records';

/**
 * The Mortality & Health page read the first 10 batches of the list and showed only their deaths: Highveld (236
 * batches, 389 deaths in 169 of them) showed 0. The register is now one query over the user's scope. Rendered through
 * a mock driver so the assertions are on the SQL MySQL runs.
 */
describe('Mortality & Health register — every batch in scope', () => {
  const db = drizzle.mock();
  const allFarms: FarmScope = {
    farmId: null,
    restricted: false,
    companyId: null,
    lobId: null,
  };
  const hillside: FarmScope = {
    farmId: 'farm-hillside',
    restricted: true,
    farmBound: true,
    companyId: 'co-1',
    lobId: null,
  };

  const render = (scope: FarmScope) =>
    healthRecordsQuery(db, 'co-1', 'tenant-1', scope).toSQL();

  it('has no row limit and no batch list: every batch of the company is read', () => {
    const { sql } = render(allFarms);
    expect(sql).not.toMatch(/\blimit\b/i);
    expect(sql).toContain('`batch_header`.`company_id` = ?');
    expect(render(allFarms).params).toEqual(
      expect.arrayContaining(['co-1', 'tenant-1']),
    );
  });

  it('keeps litter lots in: a piglet death before weaning is in the register', () => {
    expect(render(allFarms).sql).not.toContain('is_litter_lot');
  });

  it('bounds a farm-bound user by their own farm', () => {
    const { sql, params } = render(hillside);
    expect(sql).toContain('`batch_header`.`farm_id` = ?');
    expect(params).toContain('farm-hillside');
    expect(render(allFarms).sql).not.toContain('`batch_header`.`farm_id` = ?');
  });

  it('reads deaths and treatments only, never the feed consumption rows', () => {
    const { sql, params } = render(allFarms);
    expect(sql).toContain('`batch_transaction`.`transaction_type` = ?');
    expect(params).toEqual(
      expect.arrayContaining([
        'MORTALITY',
        'CONSUMPTION',
        'MEDICINE',
        'VACCINE',
        'ML',
        'DOSES',
      ]),
    );
    expect(sql).toContain('`batch_transaction`.`reversed_at` is null');
  });

  it('takes the mortality rate denominator from the same batches', () => {
    const { sql, params } = healthOpeningHeadQuery(
      db,
      'co-1',
      'tenant-1',
      hillside,
    ).toSQL();
    expect(sql).toMatch(/SUM\((`batch_header`\.)?`opening_quantity`\)/);
    expect(sql).toMatch(/(`batch_header`\.)?`farm_id` = \?/);
    expect(params).toEqual(
      expect.arrayContaining(['co-1', 'tenant-1', 'farm-hillside']),
    );
  });
});
