import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import type { ClsService } from 'nestjs-cls';
import { transactionCls } from '../../../test-utils/transaction-cls';
import { FARM_SCOPE_KEY, type FarmScope } from '../../../common/farm-scope';
import * as schema from '../../../core/database/schema';
import { AuditLogService } from '../../system/audit-log/audit-log.service';
import { ApprovalService } from '../../production/approval/approval.service';
import { FeedForecastService } from '../../inventory/feed-forecast/feed-forecast.service';
import { addDaysIso, serverToday } from './feed-requisition.rules';
import { RequestMethod } from '@nestjs/common';
import { FeedRequisitionController } from './feed-requisition.controller';
import {
  FeedRequisitionService,
  isEditableFeedRequisition,
} from './feed-requisition.service';

const FEED_SETTINGS_STUB = {
  resolveForFeedPlanning: jest.fn(async () => ({
    safetyStockKg: 0,
    bulkMultipleKg: 3000,
    bagSizeKg: 50,
  })),
} as any;

/**
 * D25 (Rishi, 27 Sep): the farm drafts, edits and submits a feed requisition;
 * the farm's own approvers approve or reject it in the Approvals inbox. Run
 * through the REAL FeedForecastService, ApprovalService and AuditLogService
 * over a recording database, like the Plan B approve spec this replaces.
 */

interface Entry {
  op: string;
  table: unknown;
  values?: any;
  set?: any;
  inTx?: boolean;
  where?: unknown;
  lock?: unknown;
}

function recordingDb(queues: Map<unknown, unknown[][]>, cls: () => ClsService) {
  const log: Entry[] = [];
  const inTx = () => cls().get('tenantPostingTransaction') === true;
  const db: any = {
    select: jest.fn(() => {
      const entry: Entry = { op: 'select', table: undefined, inTx: inTx() };
      log.push(entry);
      const self: any = {
        from: (t: unknown) => {
          entry.table = t;
          return self;
        },
        leftJoin: () => self,
        innerJoin: () => self,
        where: (c: unknown) => {
          entry.where = c;
          return self;
        },
        orderBy: () => self,
        groupBy: () => self,
        limit: () => self,
        for: (mode: unknown) => {
          entry.lock = mode;
          return self;
        },
        then: (ok: any, err: any) =>
          Promise.resolve()
            .then(() =>
              // The farm row lock (lockFarm) is not one of a test's reads: the farm is always there.
              entry.table === schema.locationMaster && entry.lock === 'update'
                ? [{ location_id: 'farm-grs' }]
                : (queues.get(entry.table)?.shift() ?? []),
            )
            .then(ok, err),
      };
      return self;
    }),
    insert: jest.fn((t: unknown) => ({
      values: jest.fn(async (v: unknown) => {
        log.push({ op: 'insert', table: t, values: v, inTx: inTx() });
      }),
    })),
    update: jest.fn((t: unknown) => ({
      set: (v: unknown) => ({
        where: async () => {
          log.push({ op: 'update', table: t, set: v, inTx: inTx() });
        },
      }),
    })),
    delete: jest.fn((t: unknown) => ({
      where: async () => {
        log.push({ op: 'delete', table: t, inTx: inTx() });
      },
    })),
  };
  return { db, log };
}

// The sending rule allows only the farm's Sunday, so the clock is pinned to one (29 Nov 2026).
jest
  .useFakeTimers({
    doNotFake: [
      'nextTick',
      'setImmediate',
      'setTimeout',
      'setInterval',
      'queueMicrotask',
    ],
  })
  .setSystemTime(new Date('2026-11-29T12:00:00'));

const TODAY = serverToday();
const REQ_ROW = {
  requisition_id: 'req-1',
  tenant_id: 'tenant-1',
  company_id: 'co-1',
  farm_id: 'farm-grs',
  req_no: 'REQ-GRS-2026-00041',
  doc_type: 'FEED',
  status: 'AUTO_DRAFT',
  priority: 'CRITICAL',
  remarks: null,
  submission_deadline: addDaysIso(TODAY, 1),
  approval_request_id: null,
};
const PENDING_ROW = {
  ...REQ_ROW,
  status: 'PENDING_APPROVAL',
  approval_request_id: 'ar-1',
};
const FARM = { code: 'GRS', name: 'Green Ridge' };
const LINE_6000 = {
  line_seq: 1,
  description: 'Weaner Diet R1',
  quantity: '6000.0000',
  recommended: '6000.0000',
};
const VIEW = [
  {
    req: {
      ...REQ_ROW,
      status: 'PENDING_APPROVAL',
      approval_request_id: 'ar-new',
    },
    farm_code: 'GRS',
    truck_target_kg: 30000,
  },
];
const REQUEST = {
  request_id: 'ar-1',
  tenant_id: 'tenant-1',
  company_id: 'co-1',
  doc_type: 'FEED_REQUISITION',
  doc_no: 'REQ-GRS-2026-00041',
  status: 'PENDING',
  batch_id: null,
  farm_id: 'farm-grs',
  document_id: 'req-1',
  deleted_at: null,
};

const COMPANY_ADMIN_SCOPE: FarmScope = {
  farmId: 'farm-x',
  companyId: 'co-1',
  restricted: false,
  lobId: null,
};
const OWN_FARM_SCOPE: FarmScope = {
  farmId: 'farm-grs',
  companyId: 'co-1',
  restricted: true,
  lobId: 'lob-pig',
};
const ADMIN = {
  userId: 'u-admin',
  userType: 'COMPANY_ADMIN',
  email: 'admin@x',
};
const FARM_USER = { userId: 'u-farm', userType: 'STANDARD_USER' };

function setup(
  queues: Map<unknown, unknown[][]>,
  settings: any = FEED_SETTINGS_STUB,
) {
  const ref = {} as { cls: ClsService };
  const { db, log } = recordingDb(queues, () => ref.cls);
  const cls = (ref.cls = transactionCls(db));
  const forecast = new FeedForecastService(
    cls,
    {} as any,
    { log: jest.fn() } as any,
    { currentItems: jest.fn(async () => new Map()) } as any,
    settings,
  );
  const approvals = new ApprovalService(
    cls,
    new AuditLogService(cls),
    {} as any,
  );
  const evaluated: Array<{ args: unknown[]; inTx: boolean }> = [];
  const alerts: any = {
    evaluateFarmSafely: jest.fn(async (...args: unknown[]) => {
      evaluated.push({
        args,
        inTx: cls.get('tenantPostingTransaction') === true,
      });
    }),
  };
  const service = new FeedRequisitionService(
    cls,
    forecast,
    approvals,
    alerts,
    {} as any,
    {} as any,
    settings,
  );
  service.onModuleInit();
  const as = <T>(scope: FarmScope, work: () => Promise<T>) =>
    cls.run(async () => {
      cls.set(FARM_SCOPE_KEY, scope);
      return work();
    });
  const writes = () => log.filter((e) => e.op !== 'select');
  /** The audit rows the decision wrote, with their JSON columns read back. */
  const audits = () =>
    log
      .filter((e) => e.op === 'insert' && e.table === schema.auditLog)
      .flatMap((e) => (Array.isArray(e.values) ? e.values : [e.values]))
      .map((v: any) => ({
        action: v.action,
        newValues: v.new_values,
        oldValues: v.old_values,
      }));
  return {
    service,
    approvals,
    forecast,
    evaluated,
    as,
    writes,
    audits,
    log,
  };
}

describe('isEditableFeedRequisition (D25)', () => {
  it('is true for drafts and for a Plan B PENDING_APPROVAL row that never got a request', () => {
    expect(
      isEditableFeedRequisition({
        status: 'AUTO_DRAFT',
        approval_request_id: null,
      }),
    ).toBe(true);
    expect(
      isEditableFeedRequisition({ status: 'DRAFT', approval_request_id: null }),
    ).toBe(true);
    expect(
      isEditableFeedRequisition({
        status: 'PENDING_APPROVAL',
        approval_request_id: null,
      }),
    ).toBe(true);
    expect(
      isEditableFeedRequisition({
        status: 'PENDING_APPROVAL',
        approval_request_id: 'ar-1',
      }),
    ).toBe(false);
    expect(
      isEditableFeedRequisition({
        status: 'APPROVED',
        approval_request_id: 'ar-1',
      }),
    ).toBe(false);
  });
});

describe('Feed requisition approval authority (Task 7)', () => {
  const FARM_MANAGER = { userId: 'u-manager', userType: 'FARM_MANAGER' };
  const MANAGER_GRANT = {
    moduleCode: 'PROCUREMENT',
    resource: 'REQUISITION',
    canView: true,
    canCreate: true,
    canEdit: true,
    canDelete: false,
    canApprove: true,
    canExport: false,
    canPrint: false,
  };
  const REQUESTED_BY_MANAGER = { ...REQUEST, requested_by: 'u-manager' };

  it('refuses a Farm Manager approving the manual requisition they submitted', async () => {
    const { approvals, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.approvalRequest,
          [
            [REQUESTED_BY_MANAGER],
            [{ ...REQUESTED_BY_MANAGER, status: 'APPROVED' }],
          ],
        ],
        [
          schema.requisition,
          [
            [
              {
                ...PENDING_ROW,
                source: 'MANUAL_ENTRY',
                created_by: 'u-manager',
              },
            ],
          ],
        ],
        [schema.requisitionLine, [[LINE_6000]]],
        [schema.userRoleAssignment, [[MANAGER_GRANT]]],
      ]),
    );
    await expect(
      as(COMPANY_ADMIN_SCOPE, () =>
        approvals.approve('ar-1', 'tenant-1', FARM_MANAGER),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes()).toEqual([]);
  });

  /**
   * decisions.md 2026-10-04: "Tenant and Company admins may approve their own
   * requisitions" supersedes the refusal above for exactly these two types,
   * common and feed requisitions alike. The point under test is
   * feed-requisition.service.ts's own inline check (enforcement point 3 of
   * three — it is not the shared requisition.rules.ts isSelfApproval, because
   * it also keys on the approval request's requested_by, which the common
   * row does not carry) — this proves it agrees with the common path's rule
   * on exactly which user types are exempt.
   */
  it.each(['TENANT_ADMIN', 'COMPANY_ADMIN', 'OPERATIONAL_ADMIN'] as const)(
    'lets a %s approve the manual feed requisition they submitted themselves, and still records them as the approver',
    async (userType) => {
      const admin = { userId: 'u-manager', userType };
      const { approvals, as, writes } = setup(
        new Map<unknown, unknown[][]>([
          [
            schema.approvalRequest,
            [
              [REQUESTED_BY_MANAGER],
              [{ ...REQUESTED_BY_MANAGER, status: 'APPROVED' }],
            ],
          ],
          [
            schema.requisition,
            [
              [
                {
                  ...PENDING_ROW,
                  source: 'MANUAL_ENTRY',
                  created_by: 'u-manager',
                },
              ],
            ],
          ],
          [schema.requisitionLine, [[LINE_6000]]],
          // Read by the approval engine, then by the requisition's own decide.
          [schema.userRoleAssignment, [[MANAGER_GRANT], [MANAGER_GRANT]]],
        ]),
      );
      await expect(
        as(COMPANY_ADMIN_SCOPE, () =>
          approvals.approve('ar-1', 'tenant-1', admin),
        ),
      ).resolves.toMatchObject({ status: 'APPROVED' });
      const requisitionWrite = writes().find(
        (e) => e.table === schema.requisition,
      )!;
      expect(requisitionWrite.set).toMatchObject({
        status: 'APPROVED',
        approved_by: 'u-manager',
      });
    },
  );

  it.each(['STANDARD_USER'] as const)(
    'still refuses a %s approving the manual feed requisition they submitted',
    async (userType) => {
      const nonExempt = { userId: 'u-manager', userType };
      const { approvals, as, writes } = setup(
        new Map<unknown, unknown[][]>([
          [
            schema.approvalRequest,
            [
              [REQUESTED_BY_MANAGER],
              [{ ...REQUESTED_BY_MANAGER, status: 'APPROVED' }],
            ],
          ],
          [
            schema.requisition,
            [
              [
                {
                  ...PENDING_ROW,
                  source: 'MANUAL_ENTRY',
                  created_by: 'u-manager',
                },
              ],
            ],
          ],
          [schema.requisitionLine, [[LINE_6000]]],
          [schema.userRoleAssignment, [[MANAGER_GRANT]]],
        ]),
      );
      await expect(
        as(COMPANY_ADMIN_SCOPE, () =>
          approvals.approve('ar-1', 'tenant-1', nonExempt),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(writes()).toEqual([]);
    },
  );

  it('still refuses a SYSTEM_ADMIN approving their own manual feed requisition — not decided; follows the old rule until Rishi confirms it', async () => {
    const systemAdmin = { userId: 'u-manager', userType: 'SYSTEM_ADMIN' };
    const { approvals, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.approvalRequest,
          [
            [REQUESTED_BY_MANAGER],
            [{ ...REQUESTED_BY_MANAGER, status: 'APPROVED' }],
          ],
        ],
        [
          schema.requisition,
          [
            [
              {
                ...PENDING_ROW,
                source: 'MANUAL_ENTRY',
                created_by: 'u-manager',
              },
            ],
          ],
        ],
        [schema.requisitionLine, [[LINE_6000]]],
      ]),
    );
    await expect(
      as(COMPANY_ADMIN_SCOPE, () =>
        approvals.approve('ar-1', 'tenant-1', systemAdmin),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes()).toEqual([]);
  });

  it('lets a Farm Manager approve their own farm system forecast draft (D25)', async () => {
    const { approvals, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.approvalRequest,
          [
            [REQUESTED_BY_MANAGER],
            [{ ...REQUESTED_BY_MANAGER, status: 'APPROVED' }],
          ],
        ],
        [
          schema.requisition,
          [
            [
              {
                ...PENDING_ROW,
                source: 'AUTO_FORECAST',
                created_by: 'u-manager',
              },
            ],
          ],
        ],
        [schema.requisitionLine, [[LINE_6000]]],
        // Read by the approval engine, then by the requisition's own decide.
        [schema.userRoleAssignment, [[MANAGER_GRANT], [MANAGER_GRANT]]],
      ]),
    );
    await expect(
      as(COMPANY_ADMIN_SCOPE, () =>
        approvals.approve('ar-1', 'tenant-1', FARM_MANAGER),
      ),
    ).resolves.toMatchObject({ status: 'APPROVED' });
    expect(
      writes().find((e) => e.table === schema.requisition)!.set,
    ).toMatchObject({ status: 'APPROVED' });
  });

  it('treats a stock-take or diet-change trigger as a system document too', async () => {
    const { approvals, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.approvalRequest,
          [
            [REQUESTED_BY_MANAGER],
            [{ ...REQUESTED_BY_MANAGER, status: 'APPROVED' }],
          ],
        ],
        [
          schema.requisition,
          [
            [
              {
                ...PENDING_ROW,
                source: 'STOCK_TAKE_TRIGGERED',
                created_by: 'u-manager',
              },
            ],
          ],
        ],
        [schema.requisitionLine, [[LINE_6000]]],
        // Read by the approval engine, then by the requisition's own decide.
        [schema.userRoleAssignment, [[MANAGER_GRANT], [MANAGER_GRANT]]],
      ]),
    );
    await expect(
      as(COMPANY_ADMIN_SCOPE, () =>
        approvals.approve('ar-1', 'tenant-1', FARM_MANAGER),
      ),
    ).resolves.toMatchObject({ status: 'APPROVED' });
    expect(writes().some((e) => e.table === schema.requisition)).toBe(true);
  });

  it('keeps an approved requisition immutable: neither an edit nor a resubmit writes anything', async () => {
    const approved = {
      ...PENDING_ROW,
      status: 'APPROVED',
      source: 'MANUAL_ENTRY',
    };
    const editor = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [approved]],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }]]],
      ]),
    );
    await expect(
      editor.as(COMPANY_ADMIN_SCOPE, () =>
        editor.service.update(
          'req-1',
          { remarks: 'changed' },
          'tenant-1',
          ADMIN,
        ),
      ),
    ).rejects.toThrow(/can no longer be changed/);
    expect(editor.writes()).toEqual([]);

    const resubmit = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [approved]],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }]]],
        [schema.requisitionLine, [[LINE_6000]]],
      ]),
    );
    await expect(
      resubmit.as(COMPANY_ADMIN_SCOPE, () =>
        resubmit.service.submit('req-1', {}, 'tenant-1', ADMIN),
      ),
    ).rejects.toThrow(/can no longer be changed/);
    expect(resubmit.writes()).toEqual([]);
  });
});

describe('FeedRequisitionService.submit (D25)', () => {
  it('raises a PENDING request for the farm and sets the requisition waiting, in one transaction, then re-evaluates alerts', async () => {
    const { service, as, writes, evaluated } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [REQ_ROW], VIEW],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }], [FARM]]],
        // linesForCheck, the sending rule's lines, then the stored balance and shortage the urgency is worked out from.
        [
          schema.requisitionLine,
          [
            [LINE_6000],
            [],
            [
              {
                location_type: 'SILO',
                low_level_kg: '1500.00',
                system_balance_kg: '1200.0000',
                first_shortage_date: null,
              },
            ],
            [],
          ],
        ],
        [schema.approvalRequest, [[]]],
      ]),
    );
    const view = await as(COMPANY_ADMIN_SCOPE, () =>
      service.submit('req-1', {}, 'tenant-1', ADMIN),
    );
    expect(view).toMatchObject({ status: 'PENDING_APPROVAL' });
    const request = writes().find(
      (e) => e.op === 'insert' && e.table === schema.approvalRequest,
    )!;
    expect(request.values).toMatchObject({
      doc_type: 'FEED_REQUISITION',
      doc_no: 'REQ-GRS-2026-00041',
      status: 'PENDING',
      farm_id: 'farm-grs',
      document_id: 'req-1',
      company_id: 'co-1',
      urgency: 'HIGH',
      requested_qty: '6,000',
      uom: 'KG',
      location_label: 'GRS — Green Ridge',
      justification: null,
    });
    const header = writes().find(
      (e) => e.op === 'update' && e.table === schema.requisition,
    )!;
    expect(header.set).toMatchObject({
      status: 'PENDING_APPROVAL',
      approval_request_id: request.values.request_id,
      remarks: null,
    });
    expect(writes().every((e) => e.inTx)).toBe(true);
    expect(evaluated).toEqual([
      { args: ['farm-grs', 'co-1', 'tenant-1'], inTx: false },
    ]);
  });

  it('refuses more than 20 % from the recommendation without remarks, writing nothing', async () => {
    const { service, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [REQ_ROW]],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }]]],
        [schema.requisitionLine, [[{ ...LINE_6000, quantity: '9000.0000' }]]],
      ]),
    );
    await expect(
      as(COMPANY_ADMIN_SCOPE, () =>
        service.submit('req-1', {}, 'tenant-1', ADMIN),
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Line 1 (Weaner Diet R1): 9,000 kg is more than 20% off the recommended 6,000 kg. Add remarks to explain.',
      ),
    );
    expect(writes()).toEqual([]);
  });

  it('refuses a late submission without remarks, and takes the remarks sent with it', async () => {
    const late = { ...REQ_ROW, submission_deadline: addDaysIso(TODAY, -1) };
    const refused = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [late]],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }]]],
        [schema.requisitionLine, [[LINE_6000]]],
      ]),
    );
    await expect(
      refused.as(COMPANY_ADMIN_SCOPE, () =>
        refused.service.submit('req-1', {}, 'tenant-1', ADMIN),
      ),
    ).rejects.toThrow(/has passed/);
    const ok = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [late], VIEW],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }], [FARM]]],
        [schema.requisitionLine, [[LINE_6000], [], []]],
        [schema.approvalRequest, [[]]],
      ]),
    );
    await ok.as(COMPANY_ADMIN_SCOPE, () =>
      ok.service.submit(
        'req-1',
        { remarks: 'Mill closed Friday' },
        'tenant-1',
        ADMIN,
      ),
    );
    expect(
      ok.writes().find((e) => e.table === schema.requisition)!.set,
    ).toMatchObject({ remarks: 'Mill closed Friday' });
  });

  it('names the exception reason, not blank parens, when an item-exception line has no joined item name (M7)', async () => {
    // linesForCheck's item_master LEFT JOIN can fail to resolve a name (the item was later removed);
    // before M7 that fell back to '' specifically for an exception line, so this read "Line 1 ()".
    const exceptionLine = {
      line_seq: 1,
      description: 'Exception: Vet instruction',
      quantity: '6000.0000',
      recommended: '6000.0000',
    };
    const { service, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [REQ_ROW]],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }]]],
        [schema.requisitionLine, [[exceptionLine]]],
      ]),
    );
    await expect(
      as(COMPANY_ADMIN_SCOPE, () =>
        service.submit('req-1', {}, 'tenant-1', ADMIN),
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Line 1 (Exception: Vet instruction): feed item differs from the lifecycle requirement (exception). Remarks are required (Requisition row 36).',
      ),
    );
    expect(writes()).toEqual([]);
  });

  it('answers not found to a farm user of another farm, before anything is written', async () => {
    const { service, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [schema.requisition, [[{ farm_id: 'farm-other', company_id: 'co-1' }]]],
      ]),
    );
    await expect(
      as(OWN_FARM_SCOPE, () =>
        service.submit('req-1', {}, 'tenant-1', FARM_USER),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(writes()).toEqual([]);
  });

  it('will not edit a requisition that is waiting for approval', async () => {
    const { service, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [PENDING_ROW]],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }]]],
      ]),
    );
    await expect(
      as(COMPANY_ADMIN_SCOPE, () =>
        service.update('req-1', { remarks: 'x' }, 'tenant-1', ADMIN),
      ),
    ).rejects.toThrow(
      'Requisition REQ-GRS-2026-00041 is waiting for approval and can no longer be changed.',
    );
    expect(writes()).toEqual([]);
  });
});

describe('Feed requisition decided in the Approvals inbox (D25)', () => {
  // Mill Planning replaced Feed Plan (spec 2026-11-03): an approval no longer writes an Actual plan version.
  it('does not write a feed plan after an approved run-linked requisition commits', async () => {
    const { approvals, forecast, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.approvalRequest,
          [[REQUEST], [{ ...REQUEST, status: 'APPROVED' }]],
        ],
        [
          schema.requisition,
          [
            [
              {
                ...PENDING_ROW,
                production_date: '2026-10-08',
                feed_forecast_run_id: 'run-1',
              },
            ],
            [{ productionDate: '2026-10-08', feedForecastRunId: 'run-1' }],
          ],
        ],
        [schema.requisitionLine, [[LINE_6000]]],
      ]),
    );
    await as(COMPANY_ADMIN_SCOPE, () =>
      approvals.approve('ar-1', 'tenant-1', ADMIN),
    );
    expect('generateFeedPlanVersion' in forecast).toBe(false);
    expect(writes().some((e) => e.table === schema.feedPlan || e.table === schema.feedPlanLine)).toBe(false);
  });

  it('approving updates the requisition and the request together, then re-evaluates alerts after commit', async () => {
    const { approvals, as, writes, evaluated } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.approvalRequest,
          [[REQUEST], [{ ...REQUEST, status: 'APPROVED' }]],
        ],
        [schema.requisition, [[PENDING_ROW]]],
        [schema.requisitionLine, [[LINE_6000]]],
      ]),
    );
    await as(COMPANY_ADMIN_SCOPE, () =>
      approvals.approve('ar-1', 'tenant-1', ADMIN),
    );
    expect(
      writes().find((e) => e.op === 'update' && e.table === schema.requisition)!
        .set,
    ).toMatchObject({
      status: 'APPROVED',
      approved_by: 'u-admin',
      remarks: null,
    });
    expect(
      writes().find(
        (e) => e.op === 'update' && e.table === schema.approvalRequest,
      )!.set,
    ).toMatchObject({ status: 'APPROVED' });
    expect(writes().every((e) => e.inTx)).toBe(true);
    expect(evaluated).toEqual([
      { args: ['farm-grs', 'co-1', 'tenant-1'], inTx: false },
    ]);
  });

  it('refuses without remarks and leaves both documents pending (Review Focus 4)', async () => {
    const { approvals, as, writes, evaluated } = setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST]]],
        [schema.requisition, [[PENDING_ROW]]],
        [schema.requisitionLine, [[{ ...LINE_6000, quantity: '9000.0000' }]]],
      ]),
    );
    await expect(
      as(COMPANY_ADMIN_SCOPE, () =>
        approvals.approve('ar-1', 'tenant-1', ADMIN),
      ),
    ).rejects.toThrow(/more than 20% off/);
    expect(writes()).toEqual([]);
    expect(evaluated).toEqual([]);
  });

  it("accepts the approver's remarks for a deviating line", async () => {
    const { approvals, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST], [REQUEST]]],
        [schema.requisition, [[PENDING_ROW]]],
        [schema.requisitionLine, [[{ ...LINE_6000, quantity: '9000.0000' }]]],
      ]),
    );
    await as(COMPANY_ADMIN_SCOPE, () =>
      approvals.approve('ar-1', 'tenant-1', ADMIN, 'Extra pigs arriving'),
    );
    expect(
      writes().find((e) => e.table === schema.requisition)!.set,
    ).toMatchObject({
      status: 'APPROVED',
      remarks: 'Approved: Extra pigs arriving',
    });
  });

  /**
   * F6 (final review M3). The approval replaced the requisition's remarks
   * with the approver's, so the farm's justification — the thing checkpoints
   * 18 and 22 asked for — vanished from the document that carries it. A
   * rejection already appends; an approval does now too.
   */
  it("appends the approver's remarks and keeps the farm's (F6)", async () => {
    const withFarmRemarks = {
      ...PENDING_ROW,
      remarks: 'Extra pigs arriving Tuesday',
    };
    const { approvals, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST], [REQUEST]]],
        [schema.requisition, [[withFarmRemarks]]],
        [schema.requisitionLine, [[{ ...LINE_6000, quantity: '9000.0000' }]]],
      ]),
    );
    await as(COMPANY_ADMIN_SCOPE, () =>
      approvals.approve('ar-1', 'tenant-1', ADMIN, 'Checked with the mill'),
    );
    expect(
      writes().find((e) => e.table === schema.requisition)!.set,
    ).toMatchObject({
      status: 'APPROVED',
      remarks: 'Extra pigs arriving Tuesday\nApproved: Checked with the mill',
    });
  });

  it("leaves the farm's remarks alone when the approver adds none (F6)", async () => {
    const withFarmRemarks = {
      ...PENDING_ROW,
      remarks: 'Extra pigs arriving Tuesday',
    };
    const { approvals, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST], [REQUEST]]],
        [schema.requisition, [[withFarmRemarks]]],
        [schema.requisitionLine, [[LINE_6000]]],
      ]),
    );
    await as(COMPANY_ADMIN_SCOPE, () =>
      approvals.approve('ar-1', 'tenant-1', ADMIN),
    );
    expect(
      writes().find((e) => e.table === schema.requisition)!.set,
    ).toMatchObject({
      status: 'APPROVED',
      remarks: 'Extra pigs arriving Tuesday',
    });
  });

  it("files an approval's remarks as remarks in the audit, not as a rejection reason (F6)", async () => {
    const { approvals, as, audits } = setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST], [REQUEST]]],
        [schema.requisition, [[PENDING_ROW]]],
        [schema.requisitionLine, [[LINE_6000]]],
      ]),
    );
    await as(COMPANY_ADMIN_SCOPE, () =>
      approvals.approve('ar-1', 'tenant-1', ADMIN, 'Checked with the mill'),
    );
    const entry = audits().find((a: any) => a.action === 'APPROVE')!;
    expect(entry.newValues).toEqual({
      status: 'APPROVED',
      remarks: 'Checked with the mill',
    });
    expect((entry.newValues as any).rejection_reason).toBeUndefined();
  });

  it('rejecting needs a reason and records it on the requisition', async () => {
    const none = setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST]]],
        [schema.requisition, [[PENDING_ROW]]],
      ]),
    );
    await expect(
      none.as(COMPANY_ADMIN_SCOPE, () =>
        none.approvals.reject('ar-1', {}, 'tenant-1', ADMIN),
      ),
    ).rejects.toThrow('A rejection reason is required.');
    expect(none.writes()).toEqual([]);
    const withReason = setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST], [REQUEST]]],
        [schema.requisition, [[PENDING_ROW]]],
      ]),
    );
    await withReason.as(COMPANY_ADMIN_SCOPE, () =>
      withReason.approvals.reject(
        'ar-1',
        { rejection_reason: 'Silo being cleaned' },
        'tenant-1',
        ADMIN,
      ),
    );
    expect(
      withReason.writes().find((e) => e.table === schema.requisition)!.set,
    ).toMatchObject({
      status: 'REJECTED',
      remarks: 'Rejected: Silo being cleaned',
    });
  });

  it('a withdrawal puts the requisition back to draft (S9)', async () => {
    const { approvals, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST]]],
        [schema.requisition, [[PENDING_ROW]]],
      ]),
    );
    await as(COMPANY_ADMIN_SCOPE, () =>
      approvals.remove('ar-1', 'tenant-1', ADMIN),
    );
    expect(
      writes().find((e) => e.table === schema.requisition)!.set,
    ).toMatchObject({ status: 'DRAFT', approval_request_id: null });
  });

  it('refuses a farm approver without the requisition approve grant (S5), writing nothing', async () => {
    const { approvals, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST]]],
        [schema.userRoleAssignment, [[]]],
      ]),
    );
    await expect(
      as(OWN_FARM_SCOPE, () =>
        approvals.approve('ar-1', 'tenant-1', FARM_USER),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes()).toEqual([]);
  });

  it('will not decide a request whose requisition moved on', async () => {
    const { approvals, as } = setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST]]],
        [schema.requisition, [[{ ...PENDING_ROW, status: 'APPROVED' }]]],
      ]),
    );
    await expect(
      as(COMPANY_ADMIN_SCOPE, () =>
        approvals.approve('ar-1', 'tenant-1', ADMIN),
      ),
    ).rejects.toThrow(
      'Requisition REQ-GRS-2026-00041 is not waiting for this approval.',
    );
  });
});

describe('A1 (10 Oct) — checkpoint 16 and Requisition row 34 on submit and edit', () => {
  // Rishi, 30 Oct: no longer an exception remarks can answer (checkpoint 16 overruled) — a refusal either way.
  it.each([[undefined], ['Half compartment']])(
    'refuses a bulk quantity off the 3,000 kg multiple (remarks: %s), writing nothing',
    async (remarks) => {
      const { service, as, writes } = setup(
        new Map<unknown, unknown[][]>([
          [
            schema.requisition,
            [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [REQ_ROW]],
          ],
          [
            schema.locationMaster,
            [
              [{ location_id: 'farm-grs' }],
              [
                {
                  location_id: 'silo-1',
                  location_code: 'GRS/SILO-001',
                  location_type: 'SILO',
                  silo_capacity_kg: null,
                },
              ],
            ],
          ],
          [
            schema.requisitionLine,
            [
              [
                {
                  ...LINE_6000,
                  quantity: '4500.0000',
                  recommended: '4500.0000',
                  feed_type: 'BULK',
                  destination_location_id: 'silo-1',
                  proposed_delivery_date: '2026-11-07',
                },
              ],
            ],
          ],
        ]),
      );
      await expect(
        as(COMPANY_ADMIN_SCOPE, () =>
          service.submit(
            'req-1',
            remarks ? { remarks } : {},
            'tenant-1',
            ADMIN,
          ),
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'Line 1 (Weaner Diet R1): 4,500 kg is not a multiple of the 3,000 kg bulk order multiple.',
        ),
      );
      expect(writes()).toEqual([]);
    },
  );

  // Rishi, 2 Nov: a feed line has no priority level; the approval's urgency is worked out at submit from what the lines stored.
  const urgencyRow = (over: Record<string, unknown>) => ({
    location_type: 'SILO',
    low_level_kg: '1500.00',
    system_balance_kg: '5000.0000',
    first_shortage_date: null,
    ...over,
  });
  const submitWith = async (urgencyRows: unknown[]) => {
    const { service, as, writes } = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [REQ_ROW], VIEW],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }], [FARM]]],
        [schema.requisitionLine, [[LINE_6000], [], urgencyRows, []]],
        [schema.approvalRequest, [[]]],
      ]),
    );
    await as(COMPANY_ADMIN_SCOPE, () =>
      service.submit('req-1', {}, 'tenant-1', ADMIN),
    );
    return writes().find(
      (e) => e.op === 'insert' && e.table === schema.approvalRequest,
    )!.values.urgency;
  };

  it("sends HIGH when a line's first shortage is under 3 days from submit", async () => {
    expect(
      await submitWith([
        urgencyRow({ first_shortage_date: addDaysIso(TODAY, 2) }),
        urgencyRow({ first_shortage_date: addDaysIso(TODAY, 20) }),
      ]),
    ).toBe('HIGH');
  });

  it('sends MEDIUM when every silo is above its low level and the first shortage is 3 days or more away', async () => {
    expect(
      await submitWith([
        urgencyRow({ first_shortage_date: addDaysIso(TODAY, 3) }),
        urgencyRow({ location_type: 'STORE', system_balance_kg: '0.0000' }),
      ]),
    ).toBe('MEDIUM');
  });
});

// Rishi, 25 Nov: checked on send only — the farm's Sunday, with that day's posted stock count.
describe('send rule: Sunday + posted count', () => {
  const at = (iso: string) => jest.setSystemTime(new Date(iso));
  const epoch = (iso: string) => Date.parse(iso) / 1000;
  const SUNDAY_NOON = '2026-11-29T12:00:00';
  afterEach(() => at(SUNDAY_NOON));

  const gateRow = (over: Record<string, unknown> = {}) => ({
    line_seq: 10000,
    item_id: 'item-1',
    destination_location_id: 'silo-1',
    item_name: 'Weaner Diet R1',
    location_code: 'GRS/SILO-001',
    location_type: 'SILO',
    ...over,
  });
  const counted = (iso: string) => ({
    silo_id: 'silo-1',
    item_id: 'item-1',
    epoch: epoch(iso),
  });
  const HISTORY = [{ warehouse_id: 'silo-1', item_id: 'item-1' }];
  const NOT_COUNTED =
    'Line 10000: Weaner Diet R1 in GRS/SILO-001 has no posted stock count dated today.';

  const sending = ({
    countRows = [] as unknown[],
    history = HISTORY as unknown[],
    zone = null as string | null,
  } = {}) =>
    setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [REQ_ROW], VIEW],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }], [FARM]]],
        [schema.requisitionLine, [[LINE_6000], [gateRow()], [], []]],
        [schema.companyMaster, [[{ zone }], [{ zone }]]],
        [schema.feedStockCountLine, [countRows]],
        [schema.inventoryLedger, [history]],
        [schema.approvalRequest, [[]]],
      ]),
    );
  const send = (s: ReturnType<typeof setup>) =>
    s.as(COMPANY_ADMIN_SCOPE, () =>
      s.service.submit('req-1', {}, 'tenant-1', ADMIN),
    );

  it('refuses on a Monday, writing nothing', async () => {
    at('2026-11-30T12:00:00');
    const s = sending({ countRows: [counted('2026-11-30T08:00:00')] });
    await expect(send(s)).rejects.toThrow(/only on Sunday/);
    expect(s.writes()).toEqual([]);
  });

  it('refuses an uncounted silo on Sunday, writing nothing', async () => {
    const s = sending();
    await expect(send(s)).rejects.toThrow(new BadRequestException(NOT_COUNTED));
    expect(s.writes()).toEqual([]);
  });

  it('sends with a posted count dated today', async () => {
    const s = sending({ countRows: [counted('2026-11-29T08:00:00')] });
    await expect(send(s)).resolves.toMatchObject({
      status: 'PENDING_APPROVAL',
    });
  });

  it("refuses last Sunday's count, whenever it was posted", async () => {
    const s = sending({ countRows: [counted('2026-11-22T08:00:00')] });
    await expect(send(s)).rejects.toThrow(NOT_COUNTED);
  });

  it("dates a count by the farm's zone: Saturday 23:30 UTC is Sunday in Harare", async () => {
    at('2026-11-29T09:00:00Z');
    const s = sending({
      zone: 'Africa/Harare',
      countRows: [counted('2026-11-28T23:30:00Z')],
    });
    await expect(send(s)).resolves.toMatchObject({
      status: 'PENDING_APPROVAL',
    });
  });

  it('asks only for POSTED counts of this farm', async () => {
    const s = sending({ countRows: [counted('2026-11-29T08:00:00')] });
    await send(s);
    const query = s.log.find((e) => e.table === schema.feedStockCountLine)!;
    const rendered = new MySqlDialect().sqlToQuery(query.where as any);
    expect(rendered.sql).toContain('`feed_stock_count`.`status` = ?');
    expect(rendered.params).toEqual(
      expect.arrayContaining(['POSTED', 'farm-grs', 'co-1', 'tenant-1']),
    );
  });

  it('checks the item a line edit changes to, and refuses before submitting', async () => {
    const s = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [REQ_ROW]],
        ],
        [
          schema.locationMaster,
          [
            [{ location_id: 'farm-grs' }],
            [{ location_code: 'GRS' }],
            [
              {
                location_id: 'silo-1',
                location_code: 'GRS/SILO-001',
                location_type: 'SILO',
                farm_id: 'farm-grs',
                is_active: true,
              },
            ],
          ],
        ],
        [
          schema.requisitionLine,
          [
            [
              {
                line_id: 'line-1',
                line_seq: 10000,
                feed_type: 'BULK',
                quantity: '6000.0000',
                item_id: 'item-1',
                destination_location_id: 'silo-1',
                lifecycle_ref_id: null,
                description: 'Weaner Diet R1',
              },
            ],
            [],
            [LINE_6000],
            [gateRow({ item_id: 'item-2', item_name: 'Grower Diet' })],
          ],
        ],
        [
          schema.itemMaster,
          [[{ item_id: 'item-2', item_name: 'Grower Diet' }]],
        ],
        [schema.inventoryLedger, [HISTORY]],
      ]),
    );
    (s.service as any).siloFeed = { currentItems: async () => new Map() };
    await expect(
      s.as(COMPANY_ADMIN_SCOPE, () =>
        s.service.submit(
          'req-1',
          { lines: [{ line_id: 'line-1', item_id: 'item-2' }] },
          'tenant-1',
          ADMIN,
        ),
      ),
    ).rejects.toThrow(/Grower Diet in GRS\/SILO-001 has no posted stock count/);
    // The edit itself was written inside the rejected transaction; MySQL proves the rollback.
    expect(s.writes().filter((e) => e.table === schema.approvalRequest)).toEqual(
      [],
    );
    expect(s.writes().filter((e) => e.table === schema.requisition)).toEqual([]);
    expect(s.writes().every((e) => e.inTx)).toBe(true);
  });

  const gate = (user: any = ADMIN, scope: FarmScope = COMPANY_ADMIN_SCOPE) => {
    const s = sending();
    return s.as(scope, () => s.service.submitGate('req-1', 'tenant-1', user));
  };

  it('tells the open requisition why it cannot be sent', async () => {
    at('2026-11-30T12:00:00');
    await expect(gate()).resolves.toEqual({
      allowed: false,
      today: '2026-11-30',
      problems: [
        'Feed requisitions can be sent only on Sunday. It is Monday on this farm.',
      ],
    });
  });

  it('answers the check as not found for a farm user of another farm', async () => {
    await expect(
      gate(FARM_USER, { ...OWN_FARM_SCOPE, farmId: 'farm-other' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('still saves a draft on a Monday', async () => {
    at('2026-11-30T12:00:00');
    // A remarks-only save reads lines once, for the view.
    const s = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [REQ_ROW], VIEW],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }], [FARM]]],
        [schema.requisitionLine, [[]]],
      ]),
    );
    await s.as(COMPANY_ADMIN_SCOPE, () =>
      s.service.update('req-1', { remarks: 'x' }, 'tenant-1', ADMIN),
    );
    expect(
      s.writes().find((e) => e.table === schema.requisition)!.set,
    ).toMatchObject({ remarks: 'x' });
  });
});

// A route decorator lost in an edit passes every service test: the URL just stops existing.
describe('feed requisition sending routes', () => {
  const route = (name: 'submit' | 'submitGate') => {
    const handler = FeedRequisitionController.prototype[name];
    return [
      Reflect.getMetadata('method', handler),
      Reflect.getMetadata('path', handler),
    ];
  };

  it('serves POST :id/submit and GET :id/submit-gate', () => {
    expect(route('submit')).toEqual([RequestMethod.POST, ':id/submit']);
    expect(route('submitGate')).toEqual([RequestMethod.GET, ':id/submit-gate']);
  });
});

// Client rule (29 Nov), spec 2026-11-29-feed-daily-order-limit: checked at submit and approval only.
describe('daily order limit per farm', () => {
  const LIMITED = {
    resolveForFeedPlanning: jest.fn(async () => ({
      safetyStockKg: 0,
      bulkMultipleKg: 3000,
      bagSizeKg: 50,
      dailyOrderLimitKg: 12000,
    })),
  } as any;
  const own = { deliveryDate: '2026-12-01', quantity: '6000.0000' };
  // MySQL decimals arrive as strings; two of them must add to a number.
  const others = (...kg: string[]) =>
    kg.map((quantity) => ({ deliveryDate: '2026-12-01', quantity }));

  const submitting = (ordered: unknown[]) =>
    setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [REQ_ROW], VIEW],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }], [FARM]]],
        // linesForCheck, the limit's own lines and others, the sending rule's lines, then the urgency lines.
        [schema.requisitionLine, [[LINE_6000], [own], ordered, [], [], []]],
        [schema.approvalRequest, [[]]],
      ]),
      LIMITED,
    );
  const send = (s: ReturnType<typeof setup>) =>
    s.as(COMPANY_ADMIN_SCOPE, () =>
      s.service.submit('req-1', {}, 'tenant-1', ADMIN),
    );
  const deciding = () =>
    setup(
      new Map<unknown, unknown[][]>([
        [schema.approvalRequest, [[REQUEST], [REQUEST]]],
        [schema.requisition, [[PENDING_ROW]]],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }]]],
        [
          schema.requisitionLine,
          [[LINE_6000], [own], others('4000.0000', '5000.0000')],
        ],
      ]),
      LIMITED,
    );
  const farmLockedFirst = (s: ReturnType<typeof setup>) => {
    const locks = s.log.filter((e) => e.op === 'select' && e.inTx && e.lock);
    expect(locks[0]?.table).not.toBe(schema.requisition);
    const farm = locks.findIndex((e) => e.table === schema.locationMaster);
    const requisition = locks.findIndex((e) => e.table === schema.requisition);
    expect(farm).toBeGreaterThanOrEqual(0);
    expect(requisition).toBeGreaterThan(farm);
  };

  it('refuses to send over the limit, writing neither document', async () => {
    const s = submitting(others('4000.0000', '5000.0000'));
    await expect(send(s)).rejects.toThrow(
      'Daily order limit: 2026-12-01 has 9,000 KG already ordered and 6,000 KG on this requisition. That is 3,000 KG over the farm limit of 12,000 KG.',
    );
    expect(
      s.writes().filter(
        (e) => e.table === schema.approvalRequest || e.table === schema.requisition,
      ),
    ).toEqual([]);
    expect(s.writes().every((e) => e.inTx)).toBe(true);
  });

  it('sends an order that lands exactly on the limit, locking the farm before the requisition', async () => {
    const s = submitting(others('6000.0000'));
    await expect(send(s)).resolves.toMatchObject({ status: 'PENDING_APPROVAL' });
    farmLockedFirst(s);
  });

  // No lock on the sum: locking it takes requisition then line, the reverse of shipment and receipt posting
  // (syncRequisitionFulfilment), and the two deadlock. The farm lock serialises submit and approve instead.
  it("sums the farm's other sent feed orders without locking their rows", async () => {
    const s = submitting(others('6000.0000'));
    await send(s);
    const read = s.log.filter(
      (e) =>
        e.op === 'select' &&
        e.table === schema.requisitionLine &&
        new MySqlDialect()
          .sqlToQuery(e.where as any)
          .params.includes('AUTO_DRAFT'),
    );
    expect(read).toHaveLength(1);
    expect(read[0].lock).toBeUndefined();
    const q = new MySqlDialect().sqlToQuery(read[0].where as any);
    expect(q.params).toEqual(
      expect.arrayContaining([
        'tenant-1', 'co-1', 'farm-grs', 'FEED', 'req-1',
        'DRAFT', 'AUTO_DRAFT', 'REJECTED', 'CANCELLED', '2026-12-01',
      ]),
    );
    expect(q.sql).toContain('`requisition`.`deleted_at` is null');
    expect(q.sql).toContain('`requisition`.`status` not in');
    expect(q.sql).toContain('`requisition`.`requisition_id` <> ?');
  });

  it('refuses an approval once the order is over, leaving both documents pending', async () => {
    const s = deciding();
    await expect(
      s.as(COMPANY_ADMIN_SCOPE, () =>
        s.approvals.approve('ar-1', 'tenant-1', ADMIN),
      ),
    ).rejects.toThrow(/Daily order limit/);
    expect(s.writes()).toEqual([]);
    farmLockedFirst(s);
  });

  // In REPEATABLE READ the first plain read fixes what every later one sees: taken before the farm lock, the sum
  // could miss an order committed while this transaction waited for it.
  it.each([
    ['submit', () => submitting(others('6000.0000')), send],
    [
      'approval',
      deciding,
      (s: ReturnType<typeof setup>) =>
        s
          .as(COMPANY_ADMIN_SCOPE, () =>
            s.approvals.approve('ar-1', 'tenant-1', ADMIN),
          )
          .catch(() => undefined),
    ],
    [
      "approval's permission check",
      () =>
        setup(
          new Map<unknown, unknown[][]>([
            [schema.approvalRequest, [[REQUEST]]],
            [schema.userRoleAssignment, [[]]],
          ]),
          LIMITED,
        ),
      (s: ReturnType<typeof setup>) =>
        s
          .as(OWN_FARM_SCOPE, () =>
            s.approvals.approve('ar-1', 'tenant-1', FARM_USER),
          )
          .catch(() => undefined),
    ],
  ] as const)(
    'reads nothing unlocked before the farm lock on %s',
    async (_, build, run) => {
      const s = build();
      await run(s);
      const inTx = s.log.filter((e) => e.op === 'select' && e.inTx);
      const farm = inTx.findIndex(
        (e) => e.table === schema.locationMaster && e.lock === 'update',
      );
      expect(farm).toBeGreaterThanOrEqual(0);
      expect(inTx.slice(0, farm).filter((e) => !e.lock)).toEqual([]);
    },
  );

  it('lets an over-limit requisition be rejected', async () => {
    const s = deciding();
    await s.as(COMPANY_ADMIN_SCOPE, () =>
      s.approvals.reject('ar-1', { rejection_reason: 'Over the limit' }, 'tenant-1', ADMIN),
    );
    expect(
      s.writes().find((e) => e.table === schema.requisition)!.set,
    ).toMatchObject({ status: 'REJECTED' });
  });

  it('tells the open requisition both the weekday and the limit reason', async () => {
    jest.setSystemTime(new Date('2026-11-30T12:00:00'));
    try {
      const s = setup(
        new Map<unknown, unknown[][]>([
          [schema.requisition, [[{ farm_id: 'farm-grs', company_id: 'co-1' }]]],
          [schema.requisitionLine, [[own], others('9000.0000')]],
          // resolveFarm, before the check.
          [schema.locationMaster, [[{ location_id: 'farm-grs' }]]],
          [schema.companyMaster, [[{ zone: null }]]],
        ]),
        LIMITED,
      );
      const gate = await s.as(COMPANY_ADMIN_SCOPE, () =>
        s.service.submitGate('req-1', 'tenant-1', ADMIN),
      );
      expect(gate.allowed).toBe(false);
      expect(gate.problems).toEqual([
        expect.stringMatching(/only on Sunday/),
        expect.stringMatching(/^Daily order limit: 2026-12-01/),
      ]);
    } finally {
      jest.setSystemTime(new Date('2026-11-29T12:00:00'));
    }
  });

  it('saves a draft raised over the limit', async () => {
    const s = setup(
      new Map<unknown, unknown[][]>([
        [
          schema.requisition,
          [[{ farm_id: 'farm-grs', company_id: 'co-1' }], [REQ_ROW], VIEW],
        ],
        [schema.locationMaster, [[{ location_id: 'farm-grs' }], [FARM]]],
        [schema.requisitionLine, [[], []]],
      ]),
      LIMITED,
    );
    await expect(
      s.as(COMPANY_ADMIN_SCOPE, () =>
        s.service.update('req-1', { remarks: 'Over, to be moved' }, 'tenant-1', ADMIN),
      ),
    ).resolves.toBeDefined();
    expect(
      s.log.filter((e) => e.table === schema.requisitionLine && e.lock),
    ).toEqual([]);
  });
});
