import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { and } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { ApprovalService } from './approval.service';
import { ApprovalController } from './approval.controller';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateApprovalRequestDto } from './dto/approval.dto';
import { REQUIRE_ANY_PERMISSION_KEY } from '../../../common/decorators/require-permission.decorator';
import { AuditLogService } from '../../system/audit-log/audit-log.service';
import { BatchService } from '../batch/batch.service';
import { transactionCls, useFarmScope } from '../../../test-utils/transaction-cls';
import * as schema from '../../../core/database/schema';

/**
 * QueryApprovalDto advertises `limit` and `offset`, and the global
 * ValidationPipe accepts them — but findAll ignored both and returned every
 * matching row. A caller asking for ten got the lot, and the list grew without
 * bound as approvals accumulated.
 */
describe('ApprovalService.findAll pagination', () => {
  let service: ApprovalService;

  const chain = {
    select: jest.fn().mockReturnThis(),
    from: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    offset: jest.fn().mockResolvedValue([]),
  };

  beforeEach(async () => {
    for (const fn of Object.values(chain)) (fn as jest.Mock).mockClear();
    chain.select.mockReturnThis();
    chain.from.mockReturnThis();
    chain.leftJoin.mockReturnThis();
    chain.where.mockReturnThis();
    chain.orderBy.mockReturnThis();
    chain.limit.mockReturnThis();
    chain.offset.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApprovalService,
        { provide: BatchService, useValue: { addTransaction: jest.fn() } },
        { provide: ClsService, useValue: { get: jest.fn().mockReturnValue(chain) } },
        { provide: AuditLogService, useValue: { log: jest.fn().mockResolvedValue({}) } },
      ],
    }).compile();

    service = module.get<ApprovalService>(ApprovalService);
  });

  it('applies the requested limit and offset', async () => {
    await service.findAll({ limit: 10, offset: 20 } as never, 'tenant-1');

    expect(chain.limit).toHaveBeenCalledWith(10);
    expect(chain.offset).toHaveBeenCalledWith(20);
  });

  it('bounds the result set even when the caller asks for nothing', async () => {
    await service.findAll({} as never, 'tenant-1');

    // A default page size, not "every row that has ever existed".
    expect(chain.limit).toHaveBeenCalled();
    const [applied] = chain.limit.mock.calls[0];
    expect(typeof applied).toBe('number');
    expect(applied).toBeGreaterThan(0);
  });
});

/**
 * Phase 1 access foundation, Task 8: an approval reaches a farm only through
 * its batch (approval_request has no location of its own). findAll's own
 * .where() argument is captured and rendered back to SQL, same approach as
 * batch-transfer.service.spec.ts's findAll tests.
 */
describe('ApprovalService farm scope', () => {
  let service: ApprovalService;
  let cls: ReturnType<typeof transactionCls>;
  const dialect = new MySqlDialect();

  let capturedWhere: unknown;
  const renderedWhere = () => dialect.sqlToQuery(capturedWhere as any).sql;

  const chain: any = {
    from: () => chain,
    leftJoin: () => chain,
    where: (cond: unknown) => { capturedWhere = cond; return chain; },
    orderBy: () => chain,
    limit: () => chain,
    offset: () => Promise.resolve([]),
  };
  const mockDb = { select: jest.fn(() => chain) };

  beforeEach(async () => {
    capturedWhere = undefined;
    cls = transactionCls(mockDb);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApprovalService,
        { provide: ClsService, useValue: cls },
        { provide: AuditLogService, useValue: { log: jest.fn().mockResolvedValue({}) } },
        { provide: BatchService, useValue: { addTransaction: jest.fn() } },
      ],
    }).compile();

    service = module.get<ApprovalService>(ApprovalService);
  });

  it('hides approvals with no batch from a restricted user', async () => {
    useFarmScope(cls, { farmId: 'farm-g', restricted: true, companyId: 'co-1', lobId: 'lob-pig' });

    await service.findAll({} as any, 'tenant-1');

    expect(renderedWhere()).toContain('batch_header bf');
  });

  it('shows every approval to an admin with no farm selected', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-1', lobId: null });

    await service.findAll({} as any, 'tenant-1');

    expect(renderedWhere()).not.toContain('batch_header bf');
  });

  it('limits a restricted user with no farm selected to approvals with a batch in their own LOB', async () => {
    useFarmScope(cls, { farmId: null, restricted: true, companyId: 'co-1', lobId: 'lob-pig' });

    await service.findAll({} as any, 'tenant-1');

    const where = renderedWhere();
    expect(where).toMatch(/batch_id` IS NOT NULL/);
    expect(where).toContain('batch_header br');
  });

  it('also limits that queue to the active company', async () => {
    useFarmScope(cls, { farmId: null, restricted: true, companyId: 'co-1', lobId: 'lob-pig' });

    await service.findAll({} as any, 'tenant-1');

    const where = renderedWhere();
    expect(where).toContain('`approval_request`.`company_id` = ?');
    expect(where).toContain('br.company_id = ?');
  });

  it('shows a farm user their own farm\'s documents that have no batch (D25)', async () => {
    useFarmScope(cls, { farmId: 'farm-g', restricted: true, companyId: 'co-1', lobId: 'lob-pig' });

    await service.findAll({} as any, 'tenant-1');

    const where = dialect.sqlToQuery(capturedWhere as any);
    expect(where.sql).toContain('`approval_request`.`farm_id` IN (SELECT lf.location_id FROM location_master lf WHERE lf.location_id = ? OR lf.farm_id = ?)');
    expect(where.params).toContain('farm-g');
    // The batch path is unchanged.
    expect(where.sql).toContain('batch_header bf');
  });

  it('shows a company admin the company\'s farm documents', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-1', lobId: null });

    await service.findAll({} as any, 'tenant-1');

    const where = renderedWhere();
    expect(where).toContain('`approval_request`.`farm_id` IN (SELECT ls.location_id FROM location_master ls WHERE ls.company_id = ?)');
  });

  it('shows a tenant admin with nothing selected every row, farmless ones included', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: null, lobId: null });

    await service.findAll({} as any, 'tenant-1');

    expect(renderedWhere()).toContain('`approval_request`.`farm_id` is null');
  });

  /**
   * D1 (Part E live verification): a common requisition (Item/FA/Service) can
   * have neither a batch nor a farm. Before this fix the batchless-and-farmless
   * OR branch only ever matched for a tenant-wide caller (no company, not
   * restricted), so a company-scoped admin — not restricted, no farm, but with
   * a selected/assigned company — got 0 rows and a 404 on open, even for a
   * request raised in their own company. GET /approval?doc_type=REQUISITION
   * returned 5 rows for the tenant admin and 0 for the company admin on the
   * same data (RQ-00009).
   */
  describe('D1: common requisitions with no farm and no batch', () => {
    it('shows a company admin their own company\'s farmless, batchless request', async () => {
      useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-1', lobId: null });

      await service.findAll({} as any, 'tenant-1');

      const where = renderedWhere();
      // The OR now has a branch for batchless+farmless rows reachable by this
      // scope, AND (outside the OR) the row's company must equal the scope's —
      // together these are what let the company admin see their own
      // company's rows and nothing of another company's.
      expect(where).toContain('`approval_request`.`batch_id` is null');
      expect(where).toContain('`approval_request`.`farm_id` is null');
      expect(where).toContain('`approval_request`.`company_id` = ?');
    });

    it('does not show a farm-bound user any farmless, batchless request', async () => {
      // FARM_MANAGER / STANDARD_USER: restricted and farm-bound. They must
      // keep seeing only their farm's documents (the existing D25 branch) —
      // the batchless+farmless branch must not be in the OR at all for them.
      useFarmScope(cls, { farmId: 'farm-g', restricted: true, companyId: 'co-1', lobId: 'lob-pig' });

      await service.findAll({} as any, 'tenant-1');

      const where = renderedWhere();
      expect(where).not.toContain('`approval_request`.`farm_id` is null');
      // Their farm-bound branches are untouched by this fix.
      expect(where).toContain('`approval_request`.`farm_id` IN (SELECT lf.location_id FROM location_master lf WHERE lf.location_id = ? OR lf.farm_id = ?)');
      expect(where).toContain('batch_header bf');
    });

    it('shows a non-restricted user who has an active farm selected the company\'s farmless, batchless requests too (Rishi, 4 Oct, Option A)', async () => {
      // A COMPANY_ADMIN or TENANT_ADMIN who has selected an active farm (via
      // x-active-farm-id) gets exactly this scope shape per resolveFarmScope's
      // else-branch — restricted: false, farmId set. Rishi ruled (4 Oct,
      // Option A) that this user must still see company-wide requisitions
      // belonging to no farm, so the guard no longer gates on farmId at all —
      // only `restricted` decides this branch. The farm-bound test below
      // (restricted: true, same farmId) is what makes that one remaining
      // condition load-bearing: the two cases differ only in `restricted`,
      // so a guard that lost that check would fail one of them.
      useFarmScope(cls, { farmId: 'farm-g', restricted: false, companyId: 'co-1', lobId: null });

      await service.findAll({} as any, 'tenant-1');

      const where = renderedWhere();
      expect(where).toContain('`approval_request`.`batch_id` is null');
      expect(where).toContain('`approval_request`.`farm_id` is null');
      expect(where).toContain('`approval_request`.`company_id` = ?');
      // Their farm-bound branch (D25) is still in the OR too — this scope can
      // see both a farm's documents and the company's farmless ones.
      expect(where).toContain('`approval_request`.`farm_id` IN (SELECT ls.location_id FROM location_master ls WHERE ls.company_id = ?)');
    });

    it('still requires the row\'s company to equal the scope\'s, so one company admin cannot read another company\'s row', async () => {
      useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-1', lobId: null });

      await service.findAll({} as any, 'tenant-1');

      const q = dialect.sqlToQuery(capturedWhere as any);
      // The company equality sits outside the OR (AND'd with it), so it bounds
      // every branch including the new batchless+farmless one — a row whose
      // company_id is 'co-2' can never satisfy `company_id = 'co-1'`.
      expect(q.sql).toContain('`approval_request`.`company_id` = ?');
      expect(q.params).toContain('co-1');
      expect(q.params).not.toContain('co-2');
    });
  });

  /**
   * decisions.md 2026-10-04 (second entry): "the tenant and company admin
   * should be able to approve all requisitions, theirs and others" — a
   * TENANT_ADMIN or COMPANY_ADMIN must see (and, in decide(), reach) a
   * requisition raised by/for a farm other than whichever farm happens to be
   * active in their session. Before this, an active farm narrowed the
   * farm-bound OR branch to exactly that farm for every doc type, including
   * REQUISITION/FEED_REQUISITION — a company admin with farm-g active could
   * not even see farm-h's pending requisition, let alone decide it. The fix
   * is scoped to requisition doc types only (an extra OR branch bounded by
   * doc_type, company boundary still enforced outside the OR) — every other
   * approval kind (health, stage, GRN, stock count…) keeps the existing
   * active-farm narrowing untouched.
   */
  describe('decisions.md 2026-10-04: admins decide every requisition in scope, not just their own', () => {
    it('drops the active-farm narrowing for requisition doc types when the caller is a COMPANY_ADMIN', async () => {
      useFarmScope(cls, { farmId: 'farm-g', restricted: false, companyId: 'co-1', lobId: null });

      await service.findAll({} as any, 'tenant-1', 'COMPANY_ADMIN');

      const q = dialect.sqlToQuery(capturedWhere as any);
      expect(q.sql).toContain('`approval_request`.`doc_type`');
      expect(q.params).toContain('REQUISITION');
      expect(q.params).toContain('FEED_REQUISITION');
      // The company boundary (outside the OR) still applies to every branch, this one included.
      expect(q.sql).toContain('`approval_request`.`company_id` = ?');
      expect(q.params).toContain('co-1');
      // The ordinary farm-bound branch (D25) is still present too — this scope can decide both.
      expect(q.sql).toContain('`approval_request`.`farm_id` IN (SELECT lf.location_id FROM location_master lf WHERE lf.location_id = ? OR lf.farm_id = ?)');
    });

    it('does the same for a TENANT_ADMIN, tenant-wide when no company is selected', async () => {
      useFarmScope(cls, { farmId: 'farm-g', restricted: false, companyId: null, lobId: null });

      await service.findAll({} as any, 'tenant-1', 'TENANT_ADMIN');

      const q = dialect.sqlToQuery(capturedWhere as any);
      expect(q.sql).toContain('`approval_request`.`doc_type`');
      expect(q.params).toContain('REQUISITION');
      // No company filter at all — unbounded, same as the pre-existing tenant-admin rule.
      expect(q.sql).not.toContain('`approval_request`.`company_id` = ?');
    });

    it('adds nothing for a non-exempt type (FARM_MANAGER) — the active-farm narrowing stays exactly as before', async () => {
      useFarmScope(cls, { farmId: 'farm-g', restricted: true, companyId: 'co-1', lobId: 'lob-pig' });

      await service.findAll({} as any, 'tenant-1', 'FARM_MANAGER');

      const q = dialect.sqlToQuery(capturedWhere as any);
      // WP1b: the inbox now excludes requisitions for every caller, so the
      // distinguishing assertion is the ABSENCE of the admin-exemption OR
      // branch — the kinds appear only inside the exclusion's NOT IN, never
      // as a standalone `or …doc_type in` widening path.
      expect(q.sql).not.toMatch(/or `approval_request`\.`doc_type` in/);
      expect(q.sql).toContain('`approval_request`.`doc_type` not in');
    });

    it('adds nothing when no user type is given at all (existing callers that have not threaded it through)', async () => {
      useFarmScope(cls, { farmId: 'farm-g', restricted: false, companyId: 'co-1', lobId: null });

      await service.findAll({} as any, 'tenant-1');

      const q = dialect.sqlToQuery(capturedWhere as any);
      expect(q.sql).not.toMatch(/or `approval_request`\.`doc_type` in/);
    });

    it('still refuses a SYSTEM_ADMIN the bypass — not decided; follows the old (farm-bound) rule', async () => {
      useFarmScope(cls, { farmId: 'farm-g', restricted: false, companyId: 'co-1', lobId: null });

      await service.findAll({} as any, 'tenant-1', 'SYSTEM_ADMIN');

      const q = dialect.sqlToQuery(capturedWhere as any);
      expect(q.sql).not.toMatch(/or `approval_request`\.`doc_type` in/);
    });
  });

  it('lists rows of the active area AND rows that carry no area yet (Plan S follow-up)', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-1', lobId: null });

    await service.findAll({ operational_area_id: 'area-pig' } as any, 'tenant-1');

    const q = dialect.sqlToQuery(capturedWhere as any);
    // Every approval_request row in nf_devco has a NULL area, so a strict
    // equality emptied the inbox in an operational-area workspace.
    expect(q.sql).toContain('`approval_request`.`operational_area_id` = ?');
    expect(q.sql).toContain('`approval_request`.`operational_area_id` is null');
    expect(q.params).toContain('area-pig');
  });

  it('refuses a batchless approval from a restricted user because it has no operational scope', async () => {
    useFarmScope(cls, { farmId: null, restricted: true, companyId: 'co-1', lobId: 'lob-pig' });
    mockDb.select.mockClear();

    await expect(service.create({ company_id: 'co-1', doc_type: 'FEED_RATION' } as any, 'tenant-1')).rejects.toThrow(ForbiddenException);
    expect(mockDb.select).not.toHaveBeenCalled();
  });
});

/**
 * Recovery review I5: create() checked the body's company only for restricted
 * users, so a COMPANY_ADMIN (or a tenant admin with a company selected) could
 * raise a batchless request into another company's approval queue.
 */
describe('ApprovalService.create company boundary', () => {
  let service: ApprovalService;
  let cls: ReturnType<typeof transactionCls>;
  const rows = new Map<unknown, unknown[]>();
  const queried: unknown[] = [];
  const insert = jest.fn(() => ({ values: jest.fn().mockResolvedValue({}) }));

  const chain = (table: unknown) => {
    const result = rows.get(table) ?? [];
    const self: any = {
      from: () => self, where: () => self, limit: () => self, leftJoin: () => self,
      then: (ok: any, err: any) => Promise.resolve(result).then(ok, err),
    };
    return self;
  };
  const mockDb = {
    select: jest.fn(() => ({ from: (table: unknown) => { queried.push(table); return chain(table); } })),
    insert,
  };

  const companyAdmin = { userId: 'u-admin', companyId: 'co-a', userType: 'COMPANY_ADMIN' };

  beforeEach(async () => {
    rows.clear();
    queried.length = 0;
    insert.mockClear();
    cls = transactionCls(mockDb);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApprovalService,
        { provide: ClsService, useValue: cls },
        { provide: AuditLogService, useValue: { log: jest.fn().mockResolvedValue({}) } },
        { provide: BatchService, useValue: { addTransaction: jest.fn() } },
      ],
    }).compile();
    service = module.get<ApprovalService>(ApprovalService);
    // Stop after the guards: read-back and numbering are not under test here.
    jest.spyOn(service as any, 'generateDocNo').mockResolvedValue('REQ-2026-0001');
    jest.spyOn(service, 'findOne').mockResolvedValue({} as any);
  });

  it('refuses a company admin raising for a company other than the selected one, before any insert', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-a', lobId: null });

    await expect(service.create({ company_id: 'co-b', doc_type: 'FEED_RATION', title: 't' } as any, 'tenant-1', companyAdmin))
      .rejects.toThrow('Not authorized for this company.');
    expect(insert).not.toHaveBeenCalled();
  });

  it('refuses a company admin raising for a company they are not assigned to, even with no company in scope', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: null, lobId: null });
    rows.set(schema.userCompanyAssignments, []);

    await expect(service.create({ company_id: 'co-b', doc_type: 'FEED_RATION', title: 't' } as any, 'tenant-1', companyAdmin))
      .rejects.toThrow(ForbiddenException);
    expect(queried).toContain(schema.userCompanyAssignments);
    expect(insert).not.toHaveBeenCalled();
  });

  it('lets a company admin raise for a company they hold an active assignment to', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: null, lobId: null });
    rows.set(schema.userCompanyAssignments, [{ id: 'assign-1' }]);

    await service.create({ company_id: 'co-b', doc_type: 'FEED_RATION', title: 't' } as any, 'tenant-1', companyAdmin);
    expect(insert).toHaveBeenCalledWith(schema.approvalRequest);
  });

  it('refuses a tenant admin raising for a company outside their tenant', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: null, lobId: null });
    rows.set(schema.companyMaster, []);

    await expect(service.create({ company_id: 'co-elsewhere', doc_type: 'FEED_RATION', title: 't' } as any, 'tenant-1',
      { userId: 'u-t', companyId: null, userType: 'TENANT_ADMIN' })).rejects.toThrow(ForbiddenException);
    expect(insert).not.toHaveBeenCalled();
  });
});

/**
 * D25: a farm-level document (a feed requisition) is submitted into this
 * engine and decided in the inbox; the document's own module decides what
 * approval, rejection and withdrawal mean for it (ApprovalDocumentHandler).
 */
describe('ApprovalService farm documents (D25)', () => {
  interface Entry { op: string; table: unknown; values?: any; set?: any; inTx: boolean }
  function setup(queues: Map<unknown, unknown[][]>) {
    const log: Entry[] = [];
    const ref = {} as { cls: ReturnType<typeof transactionCls> };
    const inTx = () => ref.cls.get('tenantPostingTransaction') === true;
    const db: any = {
      select: jest.fn(() => {
        const entry = { table: undefined as unknown };
        const self: any = {
          from: (t: unknown) => { entry.table = t; return self; },
          leftJoin: () => self, innerJoin: () => self, where: () => self, orderBy: () => self, limit: () => self, for: () => self,
          then: (ok: any, err: any) => Promise.resolve().then(() => queues.get(entry.table)?.shift() ?? []).then(ok, err),
        };
        return self;
      }),
      insert: jest.fn((t: unknown) => ({ values: jest.fn(async (v: unknown) => { log.push({ op: 'insert', table: t, values: v, inTx: inTx() }); }) })),
      update: jest.fn((t: unknown) => ({ set: (v: unknown) => ({ where: async () => { log.push({ op: 'update', table: t, set: v, inTx: inTx() }); } }) })),
    };
    const cls = (ref.cls = transactionCls(db));
    const service = new ApprovalService(cls, new AuditLogService(cls), {} as any);
    return { service, log, cls };
  }
  const PENDING = {
    request_id: 'ar-1', tenant_id: 'tenant-1', company_id: 'co-1', doc_type: 'FEED_REQUISITION', doc_no: 'REQ-VIL100-2026-00004',
    status: 'PENDING', batch_id: null, farm_id: 'farm-vil', document_id: 'req-4', deleted_at: null,
  };

  it('submits a farm document as a PENDING request carrying its farm and document', async () => {
    const { service, log } = setup(new Map<unknown, unknown[][]>([
      [schema.locationMaster, [[{ code: 'VIL100', name: 'Villa Franca' }]]],
      [schema.approvalRequest, [[]]],
    ]));
    const id = await service.submitFarmDocument({
      documentType: 'FEED_REQUISITION', documentId: 'req-4', documentNo: 'REQ-VIL100-2026-00004', farmId: 'farm-vil', companyId: 'co-1',
      title: 'Feed requisition REQ-VIL100-2026-00004', urgency: 'HIGH', itemOrStage: 'Feed', requestedQty: '9,000', uom: 'KG', justification: null,
    }, 'tenant-1', { userId: 'u-farm', userType: 'STANDARD_USER', email: 'farm@x' });
    const insert = log.find((e) => e.op === 'insert' && e.table === schema.approvalRequest)!;
    expect(insert.values).toMatchObject({
      request_id: id, company_id: 'co-1', doc_type: 'FEED_REQUISITION', doc_no: 'REQ-VIL100-2026-00004', status: 'PENDING',
      farm_id: 'farm-vil', document_id: 'req-4', location_label: 'VIL100 — Villa Franca', requested_qty: '9,000', uom: 'KG', urgency: 'HIGH',
    });
    expect(insert.values.batch_id).toBeUndefined();
    expect(log.filter((e) => e.op === 'insert' && e.table === schema.auditLog).map((e) => e.values.action)).toEqual(['CREATE']);
    expect(log.every((e) => e.inTx)).toBe(true);
  });

  it('stores the cost impact a document names (Logistics Phase 4 vouchers)', async () => {
    const { service, log } = setup(new Map<unknown, unknown[][]>([[schema.approvalRequest, [[]]]]));
    await service.submitFarmDocument({
      documentType: 'LOGISTICS_VOUCHER', documentId: 'exp-1', documentNo: 'EXP000031', companyId: 'co-1', title: 't', costImpact: '406.00',
    }, 'tenant-1');
    expect(log.find((e) => e.op === 'insert' && e.table === schema.approvalRequest)!.values.cost_impact).toBe('406.00');
  });

  it('stamps the active operational area on the request (Plan S follow-up)', async () => {
    const { service, log, cls } = setup(new Map<unknown, unknown[][]>([
      [schema.locationMaster, [[{ code: 'VIL100', name: 'Villa Franca' }]]],
      [schema.approvalRequest, [[]]],
    ]));
    // Mirrors useFarmScope: the guard's context is supplied by patching get,
    // since these specs run without a CLS run context.
    const get = cls.get.bind(cls);
    (cls as any).get = (key?: string) => (key === 'activeOperationalArea' ? { area_id: 'area-pig', company_id: 'co-1' } : get(key as any));
    await service.submitFarmDocument({
      documentType: 'FEED_REQUISITION', documentId: 'req-4', documentNo: 'REQ-1', farmId: 'farm-vil', companyId: 'co-1', title: 't',
    }, 'tenant-1');
    expect(log.find((e) => e.op === 'insert' && e.table === schema.approvalRequest)!.values.operational_area_id).toBe('area-pig');
  });

  it('a Head of Farm voucher request carries its farm but no operational area (Logistics Phase 4)', async () => {
    const { service, log, cls } = setup(new Map<unknown, unknown[][]>([
      [schema.locationMaster, [[{ code: 'POR100', name: 'Porta' }]]],
      [schema.approvalRequest, [[]]],
      [schema.operationalAreaMaster, [[{ area_id: 'area-pig' }]]],
    ]));
    const get = cls.get.bind(cls);
    (cls as any).get = (key?: string) => (key === 'activeOperationalArea' ? { area_id: 'area-pig', company_id: 'co-1' } : get(key as any));
    await service.submitFarmDocument({
      documentType: 'LOGISTICS_VOUCHER_HOF', documentId: 'exp-1', documentNo: 'EXP000031', farmId: 'farm-por', companyId: 'co-1', title: 't',
    }, 'tenant-1');
    const insert = log.find((e) => e.op === 'insert' && e.table === schema.approvalRequest)!;
    expect(insert.values).toMatchObject({ farm_id: 'farm-por', operational_area_id: null });
  });

  it("falls back to the company's one operational area when none is active, and to null when there are several", async () => {
    const one = setup(new Map<unknown, unknown[][]>([
      [schema.locationMaster, [[{ code: 'VIL100', name: 'Villa Franca' }]]],
      [schema.approvalRequest, [[]]],
      [schema.operationalAreaMaster, [[{ area_id: 'area-pig' }]]],
    ]));
    await one.service.submitFarmDocument({
      documentType: 'FEED_REQUISITION', documentId: 'req-4', documentNo: 'REQ-1', farmId: 'farm-vil', companyId: 'co-1', title: 't',
    }, 'tenant-1');
    expect(one.log.find((e) => e.op === 'insert' && e.table === schema.approvalRequest)!.values.operational_area_id).toBe('area-pig');

    const many = setup(new Map<unknown, unknown[][]>([
      [schema.locationMaster, [[{ code: 'VIL100', name: 'Villa Franca' }]]],
      [schema.approvalRequest, [[]]],
      [schema.operationalAreaMaster, [[{ area_id: 'area-pig' }, { area_id: 'area-dairy' }]]],
    ]));
    await many.service.submitFarmDocument({
      documentType: 'FEED_REQUISITION', documentId: 'req-5', documentNo: 'REQ-2', farmId: 'farm-vil', companyId: 'co-1', title: 't',
    }, 'tenant-1');
    expect(many.log.find((e) => e.op === 'insert' && e.table === schema.approvalRequest)!.values.operational_area_id).toBeNull();
  });

  it('refuses a second open request for the same document', async () => {
    const { service, log } = setup(new Map<unknown, unknown[][]>([
      [schema.locationMaster, [[{ code: 'VIL100', name: 'Villa Franca' }]]],
      [schema.approvalRequest, [[{ request_id: 'ar-1' }]]],
    ]));
    await expect(service.submitFarmDocument({
      documentType: 'FEED_REQUISITION', documentId: 'req-4', documentNo: 'REQ-VIL100-2026-00004', farmId: 'farm-vil', companyId: 'co-1', title: 't',
    }, 'tenant-1')).rejects.toThrow('REQ-VIL100-2026-00004 is already waiting for approval.');
    expect(log).toEqual([]);
  });

  it('lets the document\'s handler decide inside the transaction, then runs afterDecide once committed', async () => {
    const { service, log, cls } = setup(new Map<unknown, unknown[][]>([[schema.approvalRequest, [[PENDING], [{ ...PENDING, status: 'APPROVED' }]]]]));
    const seen: Array<{ step: string; inTx: boolean; args?: unknown[] }> = [];
    service.registerDocumentHandler('FEED_REQUISITION', {
      decide: async (...args) => { seen.push({ step: 'decide', inTx: cls.get('tenantPostingTransaction') === true, args }); },
      withdraw: async () => undefined,
      afterDecide: async () => { seen.push({ step: 'after', inTx: cls.get('tenantPostingTransaction') === true }); },
    });
    await service.approve('ar-1', 'tenant-1', { userId: 'u-mgr' }, 'Extra pigs arriving');
    expect(seen.map((s) => [s.step, s.inTx])).toEqual([['decide', true], ['after', false]]);
    expect(seen[0].args!.slice(1, 4)).toEqual(['APPROVED', 'Extra pigs arriving', 'tenant-1']);
    expect(log.find((e) => e.op === 'update' && e.table === schema.approvalRequest)!.set).toMatchObject({ status: 'APPROVED', rejection_reason: null });
  });

  it('writes nothing when the handler refuses the decision', async () => {
    const { service, log } = setup(new Map<unknown, unknown[][]>([[schema.approvalRequest, [[PENDING]]]]));
    const after = jest.fn();
    service.registerDocumentHandler('FEED_REQUISITION', {
      decide: async () => { throw new BadRequestException('Add remarks to explain.'); },
      withdraw: async () => undefined,
      afterDecide: after,
    });
    await expect(service.approve('ar-1', 'tenant-1', { userId: 'u-mgr' })).rejects.toThrow('Add remarks to explain.');
    expect(log.filter((e) => e.table === schema.approvalRequest)).toEqual([]);
    expect(after).not.toHaveBeenCalled();
  });

  it('passes the rejection reason, and a withdrawal, to the handler', async () => {
    const { service } = setup(new Map<unknown, unknown[][]>([[schema.approvalRequest, [[PENDING], [PENDING], [PENDING]]]]));
    const handler = { decide: jest.fn(async () => undefined), withdraw: jest.fn(async () => undefined) };
    service.registerDocumentHandler('FEED_REQUISITION', handler);
    await service.reject('ar-1', { rejection_reason: 'Silo being cleaned' }, 'tenant-1', { userId: 'u-mgr' });
    expect(handler.decide).toHaveBeenCalledWith(expect.objectContaining({ request_id: 'ar-1' }), 'REJECTED', 'Silo being cleaned', 'tenant-1', { userId: 'u-mgr' });
    await service.remove('ar-1', 'tenant-1', { userId: 'u-farm' });
    expect(handler.withdraw).toHaveBeenCalledWith(expect.objectContaining({ request_id: 'ar-1' }), 'tenant-1', { userId: 'u-farm' });
  });

  it('refuses to decide a document request no module handles', async () => {
    const { service, log } = setup(new Map<unknown, unknown[][]>([[schema.approvalRequest, [[PENDING]]]]));
    await expect(service.approve('ar-1', 'tenant-1')).rejects.toThrow('No handler is registered for FEED_REQUISITION documents.');
    expect(log).toEqual([]);
  });

  /**
   * Bug found live (WP1 check, 4 Oct): decide()'s own read-back of the row it
   * just decided (`return this.findOne(requestId, tenantId)`, no third
   * argument) did not carry the caller's userType — so a COMPANY_ADMIN who
   * reached another farm's request through the new admin-exemption branch in
   * farmConditions() had their *decision* committed-then-rolled-back,
   * because the read-back right after used the farm-only visibility and threw
   * "Approval request not found.", aborting the whole transaction. Proven
   * here by asserting farmConditions() receives the same userType on both of
   * decide()'s calls — the lock and the read-back — not by SQL filtering
   * (this suite's db double doesn't evaluate WHERE clauses; the live check,
   * recorded in wp1-report.md, is what caught this against a real database).
   */
  it("decide()'s read-back after committing passes the same userType as its lock — the admin-exemption fix must survive it", async () => {
    const { service, log } = setup(new Map<unknown, unknown[][]>([[schema.approvalRequest, [[PENDING], [{ ...PENDING, status: 'APPROVED' }]]]]));
    service.registerDocumentHandler('FEED_REQUISITION', {
      decide: async () => undefined,
      withdraw: async () => undefined,
    });
    const farmConditionsSpy = jest.spyOn(service as any, 'farmConditions');
    await service.approve('ar-1', 'tenant-1', { userId: 'u-admin', userType: 'COMPANY_ADMIN' });
    expect(farmConditionsSpy.mock.calls.map((c) => c[0])).toEqual(['COMPANY_ADMIN', 'COMPANY_ADMIN']);
    expect(log.filter((e) => e.table === schema.approvalRequest && e.op === 'update')).toHaveLength(1);
  });
});

/**
 * Rishi, 7 Oct: common requisitions appear in Approvals as well as the
 * Requisition hub. Feed requisitions remain on Feed Forecast. The hub's
 * waiting filter still reuses the inbox visibility predicate so scope cannot
 * drift between the two decision surfaces.
 */
describe('common requisitions in Approvals and the shared waiting predicate', () => {
  let service: ApprovalService;
  let cls: ReturnType<typeof transactionCls>;
  const dialect = new MySqlDialect();
  let capturedWhere: unknown;
  const renderedWhere = () => dialect.sqlToQuery(capturedWhere as any).sql;

  const chain: any = {
    from: () => chain,
    leftJoin: () => chain,
    where: (cond: unknown) => { capturedWhere = cond; return chain; },
    orderBy: () => chain,
    groupBy: () => chain,
    limit: () => chain,
    offset: () => chain,
  };
  // findOne awaits the chain directly (no offset), and counts* destructures
  // its single-row result — a thenable chain answers both with one row-less list.
  chain.then = (resolve: (v: unknown[]) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve([]).then(resolve, reject);
  const mockDb = { select: jest.fn(() => chain) };

  beforeEach(async () => {
    capturedWhere = undefined;
    cls = transactionCls(mockDb);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApprovalService,
        { provide: ClsService, useValue: cls },
        { provide: AuditLogService, useValue: { log: jest.fn().mockResolvedValue({}) } },
        { provide: BatchService, useValue: { addTransaction: jest.fn() } },
      ],
    }).compile();
    service = module.get<ApprovalService>(ApprovalService);
  });

  it.each(['COMPANY_ADMIN', 'FARM_MANAGER', undefined] as const)(
    'EQUIVALENCE: the hub waiting predicate carries farmConditions(%s) verbatim plus the requisition kinds',
    async (userType) => {
      useFarmScope(cls, { farmId: 'farm-g', restricted: userType === 'FARM_MANAGER', companyId: 'co-1', lobId: userType === 'FARM_MANAGER' ? 'lob-pig' : null });
      // One copy, literally: requisitionRequestConditions must SPREAD the
      // inbox predicate's own conditions (the same objects the inbox call
      // returns), extended with the kinds narrowing — not a re-implementation.
      const farmConditionsSpy = jest.spyOn(service as any, 'farmConditions');
      const conditions = service.requisitionRequestConditions(userType);
      expect(farmConditionsSpy).toHaveBeenCalledWith(userType);
      const inboxConditions = farmConditionsSpy.mock.results[0].value as unknown[];
      expect(conditions.length).toBe(inboxConditions.length + 1);
      for (let i = 0; i < inboxConditions.length; i++) expect(conditions[i]).toBe(inboxConditions[i]);
      // …and the narrowing is the requisition kinds.
      const hub = dialect.sqlToQuery(and(...conditions)!);
      expect(hub.sql).toContain('`approval_request`.`doc_type` in');
      expect(hub.params).toContain('REQUISITION');
      expect(hub.params).toContain('FEED_REQUISITION');
    },
  );

  it('the inbox list includes common requisitions and excludes only feed requisitions', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-1', lobId: null });
    await service.findAll({} as any, 'tenant-1', 'COMPANY_ADMIN');
    const sql = renderedWhere();
    expect(sql).toContain('`approval_request`.`doc_type` not in');
    expect(sql).toMatch(/not in \(\?\)/);
    const params = dialect.sqlToQuery(capturedWhere as any).params;
    expect(params).toContain('FEED_REQUISITION');
    expect(params.at(-1)).toBe('FEED_REQUISITION');
  });

  it('the inbox counts include common requisitions and exclude only feed requisitions', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-1', lobId: null });
    await service.counts({} as any, 'tenant-1', 'COMPANY_ADMIN');
    const q = dialect.sqlToQuery(capturedWhere as any);
    expect(q.sql).toMatch(/`approval_request`.`doc_type` not in \(\?\)/);
    expect(q.params).toContain('FEED_REQUISITION');
    expect(q.params.at(-1)).toBe('FEED_REQUISITION');
  });

  // A per-table queue double (same shape as the D25 suite's setup) for the
  // two calls below, whose result shape the chain mock above cannot answer.
  const queueDb = (rows: unknown[][]) => {
    const db: any = {
      select: jest.fn(() => {
        let table: unknown;
        const self: any = {
          from: (t: unknown) => { table = t; return self; },
          leftJoin: () => self, where: () => self, orderBy: () => self, limit: () => self,
          then: (ok: any, err: any) => Promise.resolve().then(() => rows.shift() ?? []).then(ok, err),
        };
        void table;
        return self;
      }),
    };
    return db;
  };

  it('findOne still reaches requisition kinds — the hub decides through /approval/:id/approve', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-1', lobId: null });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApprovalService,
        { provide: ClsService, useValue: transactionCls(queueDb([[{ request_id: 'ar-1', doc_type: 'REQUISITION' }]])) },
        { provide: AuditLogService, useValue: { log: jest.fn().mockResolvedValue({}) } },
        { provide: BatchService, useValue: { addTransaction: jest.fn() } },
      ],
    }).compile();
    const row = await module.get<ApprovalService>(ApprovalService).findOne('ar-1', 'tenant-1', 'COMPANY_ADMIN');
    expect(row.doc_type).toBe('REQUISITION');
  });

  it("the hub's pending-requisition count renders the same waiting predicate with PENDING and the company boundary", async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-1', lobId: null });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApprovalService,
        { provide: ClsService, useValue: transactionCls(queueDb([[{ n: 7 }]])) },
        { provide: AuditLogService, useValue: { log: jest.fn().mockResolvedValue({}) } },
        { provide: BatchService, useValue: { addTransaction: jest.fn() } },
      ],
    }).compile();
    const result = await module.get<ApprovalService>(ApprovalService).countsRequisitions({} as any, 'tenant-1', 'COMPANY_ADMIN');
    expect(result).toEqual({ PENDING: 7 });
  });

  // WP1g: the Requisition page lists common kinds only, so the inbox card's
  // count must count the same set — a pending FEED_REQUISITION is decided on
  // Feed Forecast -> Requisition and would make the card disagree with the page.
  it('the card count is bounded to the common REQUISITION request type, never FEED_REQUISITION', async () => {
    useFarmScope(cls, { farmId: null, restricted: false, companyId: 'co-1', lobId: null });
    const wheres: unknown[] = [];
    const db: any = {
      select: jest.fn(() => {
        const self: any = {
          from: () => self,
          where: (w: unknown) => { wheres.push(w); return self; },
          then: (ok: any, err: any) => Promise.resolve([{ n: 2 }]).then(ok, err),
        };
        return self;
      }),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApprovalService,
        { provide: ClsService, useValue: transactionCls(db) },
        { provide: AuditLogService, useValue: { log: jest.fn().mockResolvedValue({}) } },
        { provide: BatchService, useValue: { addTransaction: jest.fn() } },
      ],
    }).compile();
    await module.get<ApprovalService>(ApprovalService).countsRequisitions({} as any, 'tenant-1', 'COMPANY_ADMIN');
    const { MySqlDialect } = require('drizzle-orm/mysql-core');
    const q = new MySqlDialect().sqlToQuery(wheres[0] as any);
    // the helper's own kind list, narrowed: the admin branch of farmConditions
    // still names both kinds, the final kind filter names only the common one.
    expect(q.sql.match(/`doc_type` in \(\?\)/g)).toHaveLength(1);
    expect(q.params.slice(-1)).toEqual(['REQUISITION']);
  });
});

/**
 * Logistics Phase 4: a logistics approval permission lets its holder into the approvals routes, so the service must
 * keep a holder of nothing else to the logistics document types — to decide, and to see.
 */
describe('ApprovalService and logistics-only approvers', () => {
  const dialect = new MySqlDialect();
  const grant = (moduleCode: string, resource: string) => ({ moduleCode, resource, canView: true, canApprove: true });
  const LOGISTICS = [grant('LOGISTICS', 'COST_APPROVAL')];
  const HOF = [{ moduleCode: 'LOGISTICS', resource: 'HOF_APPROVAL', canView: false, canApprove: true }];
  const PRODUCTION = [grant('PRODUCTION', 'APPROVAL')];
  const user = { userId: 'u-1', userType: 'STANDARD_USER' };

  function setup(grants: unknown[], docType = 'STAGE_CLOSE') {
    const writes: { table: unknown; values: any }[] = [];
    const wheres: unknown[] = [];
    const request = {
      request_id: 'ar-1', tenant_id: 't1', company_id: 'co-1', doc_type: docType, status: 'PENDING', batch_id: null,
      farm_id: null, document_id: docType.startsWith('LOGISTICS') ? 'doc-1' : null,
    };
    const db: any = {
      select: jest.fn(() => {
        let table: unknown;
        const self: any = {
          from: (t: unknown) => { table = t; return self; },
          where: (c: unknown) => { if (table === schema.approvalRequest) wheres.push(c); return self; },
          innerJoin: () => self, leftJoin: () => self, orderBy: () => self, limit: () => self, offset: () => self,
          for: () => self, groupBy: () => self,
          then: (ok: any, err: any) =>
            Promise.resolve(table === schema.userRoleAssignment ? grants : table === schema.approvalRequest ? [request] : []).then(ok, err),
        };
        return self;
      }),
      insert: jest.fn((table: unknown) => ({ values: jest.fn(async (values: unknown) => { writes.push({ table, values }); }) })),
      update: jest.fn((table: unknown) => ({ set: (values: unknown) => ({ where: async () => { writes.push({ table, values }); } }) })),
    };
    const cls = transactionCls(db);
    const service = new ApprovalService(cls, new AuditLogService(cls), {} as any);
    const handler = { decide: jest.fn(), withdraw: jest.fn() };
    service.registerDocumentHandler('LOGISTICS_FREIGHT_RATE', handler);
    const params = () => wheres.map((w) => dialect.sqlToQuery(w as any).params);
    const sqls = () => wheres.map((w) => dialect.sqlToQuery(w as any));
    return { service, writes, handler, params, cls, sqls };
  }

  it.each(['UNSCHEDULED_HEALTH', 'STAGE_CLOSE', 'REQUISITION'])('refuses a logistics-only user on %s and writes nothing', async (docType) => {
    for (const grants of [LOGISTICS, HOF]) {
      const { service, writes } = setup(grants, docType);

      await expect(service.approve('ar-1', 't1', user)).rejects.toThrow(ForbiddenException);
      await expect(service.reject('ar-1', { rejection_reason: 'no' }, 't1', user)).rejects.toThrow(ForbiddenException);
      expect(writes).toEqual([]);
    }
  });

  it('lets a logistics-only user decide a freight rate request', async () => {
    const { service, writes, handler } = setup(LOGISTICS, 'LOGISTICS_FREIGHT_RATE');

    await service.approve('ar-1', 't1', user);

    expect(handler.decide).toHaveBeenCalled();
    expect(writes.find((w) => w.table === schema.approvalRequest)!.values.status).toBe('APPROVED');
  });

  it.each([
    ['a production approver', PRODUCTION, user],
    ['a requisition approver who also approves logistics costs', [grant('PROCUREMENT', 'REQUISITION'), ...LOGISTICS], user],
    ['a company admin', [], { userId: 'u-admin', userType: 'COMPANY_ADMIN' }],
  ])('leaves %s able to decide a stage close', async (_who, grants, actor) => {
    const { service, writes } = setup(grants as unknown[]);

    await service.approve('ar-1', 't1', actor);

    expect(writes.find((w) => w.table === schema.approvalRequest)!.values.status).toBe('APPROVED');
  });

  const reads: [string, (s: ApprovalService, type: string, id: string) => Promise<unknown>][] = [
    ['list', (s, type, id) => s.findAll({} as any, 't1', type, id)],
    ['counts', (s, type, id) => s.counts({} as any, 't1', type, id)],
    ['requisition counts', (s, type, id) => s.countsRequisitions({} as any, 't1', type, id)],
    ['get by id', (s, type, id) => s.findOne('ar-1', 't1', type, id)],
  ];
  const TYPES = ['LOGISTICS_FREIGHT_RATE', 'LOGISTICS_VOUCHER', 'LOGISTICS_VOUCHER_HOF'];

  it.each(reads)('narrows the %s of a logistics-only user to logistics documents', async (_name, read) => {
    const { service, params } = setup(HOF);

    await read(service, 'STANDARD_USER', 'u-1');

    expect(params()[0]).toEqual(expect.arrayContaining(TYPES));
  });

  it.each(reads)('leaves the %s of other users as it was', async (_name, read) => {
    for (const [grants, type] of [[[...PRODUCTION, ...LOGISTICS], 'STANDARD_USER'], [[], 'COMPANY_ADMIN']] as const) {
      const { service, params } = setup([...grants]);
      await read(service, type, 'u-1');

      expect(params()[0]).not.toContain('LOGISTICS_VOUCHER');
    }
  });

  /**
   * Finance is company wide: a farm-restricted holder of COST_APPROVAL also reaches their own company's no-farm freight
   * rate and voucher requests. The double cannot filter rows, so these read the predicate each query was given.
   */
  describe('a farm-restricted Finance approver', () => {
    const restricted = { farmId: 'farm-g', restricted: true, farmBound: true, companyId: 'co-1', lobId: 'lob-pig' };
    /** The extra branch, inside the OR; the company condition follows it, ANDed to every branch. */
    const FINANCE_BRANCH =
      /`batch_id` is null and `approval_request`\.`farm_id` is null and `approval_request`\.`doc_type` in \(\?, \?\)\)\) and `approval_request`\.`company_id` = \?/;
    const withScope = (grants: unknown[], scope = restricted) => {
      const made = setup(grants, 'LOGISTICS_FREIGHT_RATE');
      useFarmScope(made.cls, scope);
      return made;
    };

    it.each(reads.filter(([name]) => name !== 'requisition counts'))('sees company-level finance requests in the %s', async (_name, read) => {
      const { service, sqls } = withScope(LOGISTICS);

      await read(service, 'STANDARD_USER', 'u-1');

      const where = sqls()[0];
      expect(where.sql).toMatch(FINANCE_BRANCH);
      expect(where.params).toEqual(expect.arrayContaining(['LOGISTICS_FREIGHT_RATE', 'LOGISTICS_VOUCHER', 'co-1']));
    });

    it('keeps the finance branch to rates and vouchers: never the Head of Farm step or another company', async () => {
      const { service, sqls } = withScope([...LOGISTICS, ...PRODUCTION]);

      await service.findAll({} as any, 't1', 'STANDARD_USER', 'u-1');

      // A production approver too, so nothing narrows: the only logistics types named are the finance branch's.
      expect(sqls()[0].params.filter((p) => String(p).startsWith('LOGISTICS'))).toEqual(['LOGISTICS_FREIGHT_RATE', 'LOGISTICS_VOUCHER']);
      expect(sqls()[0].params).toContain('co-1');
    });

    it('decides one, and the read-back after deciding reaches it too', async () => {
      const { service, sqls, writes } = withScope(LOGISTICS);

      await service.approve('ar-1', 't1', user);

      expect(writes.find((w) => w.table === schema.approvalRequest)!.values.status).toBe('APPROVED');
      expect(sqls()).toHaveLength(2);
      for (const where of sqls()) expect(where.sql).toMatch(FINANCE_BRANCH);
    });

    it.each([
      ['without COST_APPROVAL', PRODUCTION, restricted],
      ['holding only HOF_APPROVAL', HOF, restricted],
      ['with no company to bound it', LOGISTICS, { ...restricted, companyId: null }],
    ])('adds nothing for a restricted user %s', async (_who, grants, scope) => {
      const { service, sqls } = withScope(grants as unknown[], scope as typeof restricted);

      await service.findAll({} as any, 't1', 'STANDARD_USER', 'u-1');
      await service.findOne('ar-1', 't1', 'STANDARD_USER', 'u-1');
      await service.approve('ar-1', 't1', user);

      expect(sqls().length).toBeGreaterThanOrEqual(4);
      for (const where of sqls()) expect(where.sql).not.toMatch(/`farm_id` is null and `approval_request`\.`doc_type` in/);
    });
  });

  it.each(['LOGISTICS_FREIGHT_RATE', 'LOGISTICS_VOUCHER', 'LOGISTICS_VOUCHER_HOF', 'logistics_voucher'])(
    'refuses a hand-raised %s request and writes nothing',
    async (docType) => {
      const { service, writes } = setup(PRODUCTION);

      await expect(service.create({ company_id: 'co-1', doc_type: docType, title: 'x' } as any, 't1'))
        .rejects.toThrow('raised by Logistics');
      expect(writes).toEqual([]);
    },
  );

  // The column's collation ignores accents and width, so these would match the real types in SQL.
  const LOOKALIKES = ['LOGISTICS_VOUCH\u00c9R', '\uff2c\uff2f\uff27\uff29\uff33\uff34\uff29\uff23\uff33\uff3f\uff36\uff2f\uff35\uff23\uff28\uff25\uff32', 'LOGISTICS\uff3fVOUCHER'];

  it.each(LOOKALIKES)('refuses the look-alike type %s in create() and writes nothing', async (docType) => {
    const { service, writes } = setup(PRODUCTION);

    await expect(service.create({ company_id: 'co-1', doc_type: docType, title: 'x' } as any, 't1'))
      .rejects.toThrow('letters, digits and underscores');
    expect(writes).toEqual([]);
  });

  const docTypeErrors = async (doc_type: string) =>
    (await validate(plainToInstance(CreateApprovalRequestDto, { company_id: '7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f60', doc_type, title: 'x' })))
      .filter((e) => e.property === 'doc_type');

  it.each(LOOKALIKES)('the request body refuses the type %s', async (docType) => {
    expect(await docTypeErrors(docType)).toHaveLength(1);
  });

  it.each([
    'FEED_RATION', 'GRN_RECEIPT', 'STOCK_TRANSFER', 'STAGE_CLOSE', 'VET_DISPOSAL', 'UNSCHEDULED_HEALTH',
    'MORTALITY_WRITE_OFF', 'FEED_CHANGE', 'STOCK_ADJUSTMENT', 'MEDICINE_REQUISITION',
  ])('still accepts %s', async (docType) => {
    expect(await docTypeErrors(docType)).toEqual([]);
    const { service, writes } = setup(PRODUCTION, docType);

    await service.create({ company_id: 'co-1', doc_type: docType, title: 'x' } as any, 't1');

    expect(writes.find((w) => w.table === schema.approvalRequest)!.values.doc_type).toBe(docType);
  });

  it.each([
    ['LOGISTICS_FREIGHT_RATE', null],
    ['LOGISTICS_VOUCHER', null],
    ['STOCK_TRANSFER', 'area-pig'],
  ])('a company-level %s request is stamped with area %s', async (documentType, area) => {
    const { service, writes, cls } = setup([]);
    const get = cls.get.bind(cls);
    (cls as any).get = (key?: string) => (key === 'activeOperationalArea' ? { area_id: 'area-pig' } : get(key as any));
    // The double answers every approval_request read with a row; here there is no open request.
    jest.spyOn(cls.get('tenantDb') as any, 'select').mockImplementation(() => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }));

    await service.submitFarmDocument({ documentType, documentId: 'doc-1', documentNo: 'N-1', companyId: 'co-1', title: 't' }, 't1');

    expect(writes.find((w) => w.table === schema.approvalRequest)!.values.operational_area_id).toBe(area);
  });
});

describe('ApprovalController admits logistics approvers', () => {
  const logistics = ['COST_APPROVAL', 'HOF_APPROVAL'].map((resource) => ({ moduleCode: 'LOGISTICS', resource, action: 'approve' }));

  it.each(['findAll', 'counts', 'countsRequisitions', 'findOne', 'approve', 'reject'] as const)('%s', (method) => {
    expect(Reflect.getMetadata(REQUIRE_ANY_PERMISSION_KEY, ApprovalController.prototype[method])).toEqual(expect.arrayContaining(logistics));
  });

  it('tells the service who is reading, so it can narrow', async () => {
    const service = { findAll: jest.fn(), counts: jest.fn(), countsRequisitions: jest.fn(), findOne: jest.fn() };
    const controller = new ApprovalController(service as any);
    const req = { user: { tenantId: 't1', userId: 'u-1', userType: 'STANDARD_USER' } };

    await controller.findAll({} as any, req);
    await controller.counts({} as any, req);
    await controller.countsRequisitions({} as any, req);
    await controller.findOne('ar-1', req);

    expect(service.findAll).toHaveBeenCalledWith({}, 't1', 'STANDARD_USER', 'u-1');
    expect(service.counts).toHaveBeenCalledWith({}, 't1', 'STANDARD_USER', 'u-1');
    expect(service.countsRequisitions).toHaveBeenCalledWith({}, 't1', 'STANDARD_USER', 'u-1');
    expect(service.findOne).toHaveBeenCalledWith('ar-1', 't1', 'STANDARD_USER', 'u-1');
  });
});
