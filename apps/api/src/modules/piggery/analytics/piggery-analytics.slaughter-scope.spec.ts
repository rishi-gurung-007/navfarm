import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { FARM_SCOPE_KEY, FarmScope } from '../../../common/farm-scope';
import * as schema from '../../../core/database/schema';
import { PiggeryAnalyticsService } from './piggery-analytics.service';

/** The GM Dashboard's slaughter panel is bounded by the caller's own farm, like the kill-sheet list. */
describe('PiggeryAnalyticsService slaughter panel farm scope', () => {
  const render = (cond: any) => new MySqlDialect().sqlToQuery(cond);
  let tables: unknown[];
  let wheres: { sql: string; params: unknown[] }[];
  let scope: FarmScope | undefined;
  const db: any = {
    select: jest.fn(() => ({
      from: (t: unknown) => {
        tables.push(t);
        const self: any = {
          where: (cond: unknown) => {
            wheres.push(render(cond));
            return self;
          },
          // No kill sheet in the window: the header query answers zero and the panel stops there.
          then: (ok: any, err: any) =>
            Promise.resolve([{ total_animals: 0 }]).then(ok, err),
        };
        return self;
      },
    })),
  };
  const cls: any = {
    get: (key: string) => (key === FARM_SCOPE_KEY ? scope : db),
  };
  const service = new PiggeryAnalyticsService(cls, {} as any);
  const slaughter = (farmId?: string) =>
    (service as any).slaughterMetrics('t1', 'c1', farmId, {
      start_date: '2026-11-01',
      to: '2026-11-30',
    });
  const farmCondition = '`kill_sheet_import`.`farm_id` = ?';

  beforeEach(() => {
    tables = [];
    wheres = [];
    scope = undefined;
    db.select.mockClear();
  });

  it("a farm-bound caller asking for all farms reads only their own farm's kill sheets", async () => {
    scope = {
      farmId: 'hillside',
      restricted: true,
      farmBound: true,
      companyId: 'c1',
      lobId: 'pig',
    };
    const result = await slaughter();
    expect(tables).toEqual([schema.killSheetImport]);
    expect(wheres[0].sql).toContain(farmCondition);
    expect(wheres[0].params).toContain('hillside');
    expect(result.total_animals).toBe(0);
    expect(result.by_farm).toEqual([]);
  });

  it('a farm-bound caller naming their own farm is still bounded by it', async () => {
    scope = {
      farmId: 'hillside',
      restricted: true,
      farmBound: true,
      companyId: 'c1',
      lobId: 'pig',
    };
    await slaughter('hillside');
    expect(wheres[0].params.filter((p) => p === 'hillside')).toHaveLength(2);
  });

  it('an unrestricted caller asking for all farms is not narrowed to a farm', async () => {
    scope = {
      farmId: null,
      restricted: false,
      farmBound: false,
      companyId: 'c1',
      lobId: 'pig',
    };
    await slaughter();
    expect(wheres[0].sql).not.toContain(farmCondition);
    expect(wheres[0].params).toEqual(
      expect.arrayContaining(['t1', 'IMPORTED', 'c1']),
    );
  });

  it('an unrestricted caller choosing a farm reads that farm only', async () => {
    await slaughter('riverside');
    expect(wheres[0].sql).toContain(farmCondition);
    expect(wheres[0].params).toContain('riverside');
  });
});
