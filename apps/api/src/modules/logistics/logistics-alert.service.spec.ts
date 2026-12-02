import { NotFoundException } from '@nestjs/common';
import { getTableName } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import * as schema from '../../core/database/schema';
import { transactionCls, useFarmScope } from '../../test-utils/transaction-cls';
import { LogisticsAlertService } from './logistics-alert.service';
import { MaintenanceChecksService } from './maintenance-checks.service';

/**
 * Logistics Phase 6, Task 4: the writer and evaluator of the six logistics alerts. The db double answers by table and
 * narrows each read by the id, company, event and status values its where clause carries (and by deleted_at IS NULL),
 * as MySQL would; inserts and updates change the rows it holds, and the unique active_key is enforced, so a second
 * evaluation reads what the first one wrote.
 */
describe('LogisticsAlertService', () => {
  const rows = new Map<unknown, any[]>();
  const inserts: { table: unknown; values: any }[] = [];
  const updates: { table: unknown; set: any; ids: string[] }[] = [];
  const reads: unknown[] = [];
  const failing = new Set<unknown>();
  let insertError: unknown = null;
  const render = (cond: any) => new MySqlDialect().sqlToQuery(cond);

  const NARROW = [
    'alert_id', 'rule_id', 'vehicle_id', 'document_id', 'work_order_id', 'trip_id', 'company_id', 'user_id', 'status',
    'event_type', 'is_active',
  ];
  const narrow = (where: { sql: string; params: unknown[] } | undefined, all: any[]) => {
    if (!where) return all;
    const on = (c: string) => where.sql.includes(`.\`${c}\` `) || where.sql.includes(`.\`${c}\`)`);
    const notDeleted = where.sql.includes('`deleted_at` is null');
    return all.filter(
      (r) => NARROW.every((c) => !on(c) || !(c in r) || where.params.includes(r[c])) && (!notDeleted || !r.deleted_at),
    );
  };
  const chain = (table: unknown) => {
    let where: { sql: string; params: unknown[] } | undefined;
    reads.push(table);
    const self: any = {
      from: () => self, innerJoin: () => self, leftJoin: () => self, orderBy: () => self, limit: () => self,
      where: (cond: any) => {
        if (cond) where = render(cond);
        return self;
      },
      for: () => self,
      then: (ok: any, err: any) => {
        if (failing.has(table)) return Promise.reject(new Error(`${getTableName(table as any)} unreadable`)).then(ok, err);
        return Promise.resolve(narrow(where, rows.get(table) ?? []).map((r) => ({ ...r }))).then(ok, err);
      },
    };
    return self;
  };
  const db: any = {
    select: jest.fn(() => ({ from: (t: unknown) => chain(t) })),
    insert: jest.fn((table: unknown) => ({
      values: jest.fn(async (v: any) => {
        if (insertError) {
          const e = insertError;
          insertError = null;
          throw e;
        }
        const all = rows.get(table) ?? [];
        if (v.active_key && all.some((r) => r.active_key === v.active_key))
          throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
        inserts.push({ table, values: v });
        rows.set(table, [...all, { ...v }]);
      }),
    })),
    update: jest.fn((table: unknown) => ({
      set: jest.fn((set: any) => ({
        where: jest.fn(async (cond: any) => {
          const hit = narrow(render(cond), rows.get(table) ?? []);
          const ids = hit.map((h) => h.alert_id);
          for (const r of rows.get(table) ?? []) if (ids.includes(r.alert_id)) Object.assign(r, set);
          updates.push({ table, set, ids });
          return [{ affectedRows: hit.length }];
        }),
      })),
    })),
  };

  const company = 'co-1';
  const NOW = Date.UTC(2026, 11, 2, 8, 0, 0); // stamps are UTC: '2026-12-02 08:00:00'
  const rule = (over: any = {}) => ({
    rule_id: 'r-doc', tenant_id: 't1', company_id: company, notification_code: 'LG-DOC', notification_name: 'Papers',
    event_type: 'VEHICLE_DOC_EXPIRY', trigger_entity: 'VEHICLE_DOCUMENT', threshold_reference: 'FIXED_VALUE',
    threshold_value: '30.0000', priority_level: 'HIGH', recipient_roles: ['FLEET_MGR'], frequency: 'ONCE', farm_id: null,
    is_active: true, deleted_at: null, ...over,
  });
  const truck = (over: any = {}) => ({
    vehicle_id: 'v-1', tenant_id: 't1', company_id: company, registration_no: 'ABC 123', vehicle_type: 'BULK_FEED',
    odometer_km: '52000.0', is_active: true, deleted_at: null, ...over,
  });
  const paper = (over: any = {}) => ({
    document_id: 'd-1', tenant_id: 't1', company_id: company, vehicle_id: 'v-1', document_type: 'INSURANCE',
    expiry_date: '2026-12-20', is_active: true, deleted_at: null, ...over,
  });
  const trip = (over: any = {}) => ({
    trip_id: 'trip-1', tenant_id: 't1', company_id: company, trip_no: 'TRP-000001', status: 'PLANNED',
    planned_departure: '2026-11-30 06:00:00', actual_arrival: null, deleted_at: null, ...over,
  });
  const alertRow = (over: any = {}) => ({
    alert_id: 'a-1', tenant_id: 't1', company_id: company, farm_id: null, rule_id: 'r-doc', notification_code: 'LG-DOC',
    event_type: 'VEHICLE_DOC_EXPIRY', priority_level: 'HIGH', subject_type: 'VEHICLE_DOCUMENT', subject_id: 'd-1',
    dedup_key: 'r-doc|d-1', active_key: 'r-doc|d-1', status: 'ACTIVE', title: 't', message: 'm',
    recipient_roles: ['FLEET_MGR'], escalation_role: null, escalated_at: null, acknowledged_by: null,
    acknowledged_at: null, raised_at: '2026-12-01 08:00:00', ...over,
  });

  let service: LogisticsAlertService;
  let cls: any;

  beforeEach(() => {
    rows.clear();
    inserts.length = 0;
    updates.length = 0;
    reads.length = 0;
    failing.clear();
    insertError = null;
    rows.set(schema.alertRule, []);
    rows.set(schema.feedAlert, []);
    rows.set(schema.logisticsVehicle, [truck()]);
    rows.set(schema.logisticsVehicleDocument, [paper()]);
    rows.set(schema.logisticsServicePlan, []);
    rows.set(schema.logisticsWorkOrder, []);
    rows.set(schema.logisticsTrip, []);
    rows.set(schema.logisticsSetting, []);
    rows.set(schema.userRoleAssignment, []);
    cls = transactionCls(db);
    service = new LogisticsAlertService(cls, new MaintenanceChecksService(cls));
    jest.useFakeTimers({
      now: new Date(2026, 11, 2, 10, 0),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
  });

  afterEach(() => jest.useRealTimers());

  const alertInserts = () => inserts.filter((i) => i.table === schema.feedAlert);
  const alerts = () => rows.get(schema.feedAlert) ?? [];

  describe('evaluateCompany', () => {
    it('raises nothing and reads no facts for a company with no rule and no open alert', async () => {
      const out = await service.evaluateCompany(company, 't1', NOW);
      expect(out).toEqual({ raised: 0, resolved: 0 });
      expect(alertInserts()).toHaveLength(0);
      expect(reads).not.toContain(schema.logisticsVehicle);
      expect(reads).not.toContain(schema.logisticsVehicleDocument);
    });

    it("raises one company-level alert for a paper expiring within the rule's days, keyed rule|paper, in UTC", async () => {
      rows.set(schema.alertRule, [rule()]);
      const out = await service.evaluateCompany(company, 't1', NOW);
      expect(out).toEqual({ raised: 1, resolved: 0 });
      expect(alertInserts()).toHaveLength(1);
      expect(alertInserts()[0].values).toMatchObject({
        tenant_id: 't1', company_id: company, farm_id: null, rule_id: 'r-doc', notification_code: 'LG-DOC',
        event_type: 'VEHICLE_DOC_EXPIRY', priority_level: 'HIGH', subject_type: 'VEHICLE_DOCUMENT', subject_id: 'd-1',
        dedup_key: 'r-doc|d-1', active_key: 'r-doc|d-1', status: 'ACTIVE', recipient_roles: ['FLEET_MGR'],
        threshold_value: '30', raised_at: '2026-12-02 08:00:00', last_notified_at: '2026-12-02 08:00:00', notify_count: 1,
      });
      expect(alertInserts()[0].values.title).toContain('ABC 123');
      expect(alertInserts()[0].values.title).toContain('20/12/26');
    });

    it("ignores a farm on the rule: a rule with a farm_id still raises for the company's truck", async () => {
      rows.set(schema.alertRule, [rule({ farm_id: 'farm-9' })]);
      await service.evaluateCompany(company, 't1', NOW);
      expect(alertInserts()).toHaveLength(1);
      expect(alertInserts()[0].values.farm_id).toBeNull();
    });

    it('raises nothing for an inactive or soft-deleted rule, or another company\'s rule', async () => {
      rows.set(schema.alertRule, [
        rule({ is_active: false }), rule({ rule_id: 'r-2', deleted_at: '2026-11-01 00:00:00' }),
        rule({ rule_id: 'r-3', company_id: 'co-2' }),
      ]);
      await service.evaluateCompany(company, 't1', NOW);
      expect(alertInserts()).toHaveLength(0);
    });

    it('swallows a duplicate-key error on insert (another run got there first) and does not count it raised', async () => {
      rows.set(schema.alertRule, [rule()]);
      insertError = Object.assign(new Error("Duplicate entry 'r-doc|d-1'"), { code: 'ER_DUP_ENTRY' });
      const out = await service.evaluateCompany(company, 't1', NOW);
      expect(out).toEqual({ raised: 0, resolved: 0 });
      expect(alertInserts()).toHaveLength(0);
    });

    it('warns of any other insert failure and still raises the next alert', async () => {
      rows.set(schema.alertRule, [rule()]);
      rows.set(schema.logisticsVehicleDocument, [paper(), paper({ document_id: 'd-2', document_type: 'LICENCE' })]);
      insertError = new Error('Data too long');
      const out = await service.evaluateCompany(company, 't1', NOW);
      expect(out.raised).toBe(1);
      expect(alertInserts().map((i) => i.values.subject_id)).toEqual(['d-2']);
    });

    it('a second run with the alert open inserts nothing; a renewed paper then resolves it RECOVERED', async () => {
      rows.set(schema.alertRule, [rule()]);
      await service.evaluateCompany(company, 't1', NOW);
      expect(await service.evaluateCompany(company, 't1', NOW)).toEqual({ raised: 0, resolved: 0 });
      expect(alertInserts()).toHaveLength(1);

      rows.get(schema.logisticsVehicleDocument)![0].expiry_date = '2027-12-20';
      expect(await service.evaluateCompany(company, 't1', NOW + 3_600_000)).toEqual({ raised: 0, resolved: 1 });
      expect(alerts()[0]).toMatchObject({
        status: 'RESOLVED', active_key: null, resolved_at: '2026-12-02 09:00:00', resolved_reason: 'RECOVERED',
      });
    });

    it('an inactive truck closes its paper alert CLOSED', async () => {
      rows.set(schema.alertRule, [rule()]);
      await service.evaluateCompany(company, 't1', NOW);
      rows.get(schema.logisticsVehicle)![0].is_active = false;
      expect(await service.evaluateCompany(company, 't1', NOW)).toEqual({ raised: 0, resolved: 1 });
      expect(alerts()[0]).toMatchObject({ status: 'RESOLVED', active_key: null, resolved_reason: 'CLOSED' });
    });

    it('closes the open alerts of a company whose rule was switched off (no rule left), CLOSED', async () => {
      rows.set(schema.feedAlert, [alertRow()]);
      expect(await service.evaluateCompany(company, 't1', NOW)).toEqual({ raised: 0, resolved: 1 });
      expect(alerts()[0]).toMatchObject({ status: 'RESOLVED', active_key: null, resolved_reason: 'CLOSED' });
    });

    it('leaves feed alerts and other companies\' alerts alone', async () => {
      rows.set(schema.feedAlert, [
        alertRow({ alert_id: 'feed-1', event_type: 'FEED_BELOW_L1', farm_id: 'farm-1', rule_id: 'r-feed' }),
        alertRow({ alert_id: 'other-1', company_id: 'co-2' }),
      ]);
      expect(await service.evaluateCompany(company, 't1', NOW)).toEqual({ raised: 0, resolved: 0 });
      expect(alerts().every((a) => a.status === 'ACTIVE')).toBe(true);
    });

    it('a trip not left N hours after its planned departure raises TRIP_NOT_LEFT; a departed trip resolves it', async () => {
      rows.set(schema.alertRule, [
        rule({ rule_id: 'r-trip', event_type: 'TRIP_NOT_LEFT', trigger_entity: 'TRIP', threshold_value: '2.0000' }),
      ]);
      rows.set(schema.logisticsTrip, [trip()]);
      await service.evaluateCompany(company, 't1', NOW);
      expect(alertInserts()).toHaveLength(1);
      expect(alertInserts()[0].values).toMatchObject({ subject_type: 'TRIP', subject_id: 'trip-1', dedup_key: 'r-trip|trip-1' });

      rows.get(schema.logisticsTrip)![0].status = 'IN_TRANSIT';
      expect(await service.evaluateCompany(company, 't1', NOW)).toEqual({ raised: 0, resolved: 1 });
      expect(alerts()[0].resolved_reason).toBe('RECOVERED');
    });

    it('a cancelled trip closes its alert CLOSED', async () => {
      rows.set(schema.alertRule, [
        rule({ rule_id: 'r-trip', event_type: 'TRIP_NOT_LEFT', trigger_entity: 'TRIP', threshold_value: '2.0000' }),
      ]);
      rows.set(schema.logisticsTrip, [trip()]);
      await service.evaluateCompany(company, 't1', NOW);
      rows.get(schema.logisticsTrip)![0].status = 'CANCELLED';
      await service.evaluateCompany(company, 't1', NOW);
      expect(alerts()[0]).toMatchObject({ status: 'RESOLVED', resolved_reason: 'CLOSED' });
    });

    it("POD_OVERDUE reads the company's POD Reminder Hours (default 24)", async () => {
      rows.set(schema.alertRule, [
        rule({ rule_id: 'r-pod', event_type: 'POD_OVERDUE', trigger_entity: 'TRIP', threshold_value: '0.0000' }),
      ]);
      const arrivedAt = new Date(2026, 11, 1, 20, 0); // 14 h before the local clock's 10:00 on 2 Dec
      const p = (x: number) => String(x).padStart(2, '0');
      const stamp = `${arrivedAt.getFullYear()}-${p(arrivedAt.getMonth() + 1)}-${p(arrivedAt.getDate())} ${p(arrivedAt.getHours())}:00:00`;
      rows.set(schema.logisticsTrip, [trip({ status: 'ARRIVED', actual_arrival: stamp })]);
      const localNow = new Date(2026, 11, 2, 10, 0).getTime();
      await service.evaluateCompany(company, 't1', localNow);
      expect(alertInserts()).toHaveLength(0);

      rows.set(schema.logisticsSetting, [{ setting_id: 's-1', tenant_id: 't1', company_id: company, pod_reminder_hours: 12, deleted_at: null }]);
      await service.evaluateCompany(company, 't1', localNow);
      expect(alertInserts()).toHaveLength(1);
      expect(alertInserts()[0].values).toMatchObject({ event_type: 'POD_OVERDUE', subject_id: 'trip-1', observed_value: '14' });
    });

    it('WORK_ORDER_LATE raises for an open work order past its planned end; a cancelled one closes it', async () => {
      rows.set(schema.alertRule, [
        rule({ rule_id: 'r-wo', event_type: 'WORK_ORDER_LATE', trigger_entity: 'WORK_ORDER', threshold_value: '0.0000' }),
      ]);
      rows.set(schema.logisticsWorkOrder, [{
        work_order_id: 'wo-1', tenant_id: 't1', company_id: company, work_order_no: 'WO-000001', vehicle_id: 'v-1',
        plan_id: null, planned_start: '2026-11-25', planned_end: '2026-11-26', status: 'IN_PROGRESS',
        is_service_record: false, is_active: true, deleted_at: null,
      }]);
      await service.evaluateCompany(company, 't1', NOW);
      expect(alertInserts()).toHaveLength(1);
      expect(alertInserts()[0].values).toMatchObject({ subject_type: 'WORK_ORDER', subject_id: 'wo-1' });

      rows.get(schema.logisticsWorkOrder)![0].status = 'CANCELLED';
      await service.evaluateCompany(company, 't1', NOW);
      expect(alerts()[0]).toMatchObject({ status: 'RESOLVED', resolved_reason: 'CLOSED' });
    });

    it('SERVICE_OVERDUE raises per truck and plan from the service status', async () => {
      rows.set(schema.alertRule, [
        rule({ rule_id: 'r-svc', event_type: 'SERVICE_OVERDUE', trigger_entity: 'SERVICE_PLAN', threshold_value: '0.0000' }),
      ]);
      rows.set(schema.logisticsServicePlan, [{
        plan_id: 'p-1', tenant_id: 't1', company_id: company, plan_name: '10,000 km service', vehicle_id: null,
        vehicle_type: 'BULK_FEED', interval_km: '10000.0', interval_days: null, grace_km: null, grace_days: null,
        is_active: true, deleted_at: null,
      }]);
      rows.set(schema.logisticsWorkOrder, [{
        work_order_id: 'wo-s', tenant_id: 't1', company_id: company, work_order_no: 'WO-000009', vehicle_id: 'v-1',
        plan_id: 'p-1', planned_start: '2026-01-10', planned_end: '2026-01-10', completion_date: '2026-01-10',
        odometer_km: '40000.0', status: 'COMPLETED', is_service_record: true, is_active: true, deleted_at: null,
      }]);
      await service.evaluateCompany(company, 't1', NOW);
      expect(alertInserts()).toHaveLength(1);
      expect(alertInserts()[0].values).toMatchObject({
        subject_type: 'VEHICLE', subject_id: 'v-1', dedup_key: 'r-svc|v-1:p-1', event_type: 'SERVICE_OVERDUE',
      });
    });

    it('a failing fact group raises and resolves nothing for its events; the other events still evaluate', async () => {
      const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
      rows.set(schema.alertRule, [
        rule(),
        rule({ rule_id: 'r-trip', event_type: 'TRIP_NOT_LEFT', trigger_entity: 'TRIP', threshold_value: '2.0000' }),
      ]);
      rows.set(schema.feedAlert, [alertRow({ alert_id: 'a-old', subject_id: 'd-9', dedup_key: 'r-doc|d-9', active_key: 'r-doc|d-9' })]);
      rows.set(schema.logisticsTrip, [trip()]);
      failing.add(schema.logisticsVehicleDocument);
      const out = await service.evaluateCompany(company, 't1', NOW);
      expect(out).toEqual({ raised: 1, resolved: 0 });
      expect(alertInserts().map((i) => i.values.event_type)).toEqual(['TRIP_NOT_LEFT']);
      expect(alerts().find((a) => a.alert_id === 'a-old')).toMatchObject({ status: 'ACTIVE' });
      expect(warn).toHaveBeenCalled();
    });

    it('throws when the rules cannot be read', async () => {
      failing.add(schema.alertRule);
      await expect(service.evaluateCompany(company, 't1', NOW)).rejects.toThrow('alert_rule unreadable');
    });
  });

  describe('companiesWithRules', () => {
    it('lists companies with an active logistics rule or an open logistics alert, once each', async () => {
      rows.set(schema.alertRule, [
        rule(), rule({ rule_id: 'r-2', event_type: 'TRIP_NOT_LEFT' }), rule({ rule_id: 'r-3', company_id: 'co-off', is_active: false }),
        rule({ rule_id: 'r-4', company_id: 'co-feed', event_type: 'FEED_BELOW_L1' }),
      ]);
      rows.set(schema.feedAlert, [alertRow({ alert_id: 'a-2', company_id: 'co-2' }), alertRow({ alert_id: 'a-3', company_id: 'co-3', status: 'RESOLVED' })]);
      expect((await service.companiesWithRules('t1')).sort()).toEqual(['co-1', 'co-2']);
    });
  });

  describe('evaluateScope', () => {
    it("one company's failure lands in failed and the next company still runs", async () => {
      jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
      rows.set(schema.alertRule, [rule({ company_id: 'co-0' }), rule({ rule_id: 'r-b' })]);
      const real = service.evaluateCompany.bind(service);
      jest.spyOn(service, 'evaluateCompany').mockImplementation(async (c, t, n) => {
        if (c === 'co-0') throw new Error('boom');
        return real(c, t, n);
      });
      const out = await service.evaluateScope('t1', { userId: 'u1', userType: 'TENANT_ADMIN' });
      expect(out).toEqual({ companies: 2, failed: [{ companyId: 'co-0', reason: 'boom' }] });
      expect(alertInserts()).toHaveLength(1);
      expect(alertInserts()[0].values.company_id).toBe(company);
    });

    it("narrows to the caller's company", async () => {
      rows.set(schema.alertRule, [rule({ company_id: 'co-0' }), rule({ rule_id: 'r-b' })]);
      useFarmScope(cls, { farmId: null, restricted: true, companyId: company, lobId: null });
      const out = await service.evaluateScope('t1', { userId: 'u1', userType: 'STANDARD_USER' });
      expect(out).toEqual({ companies: 1, failed: [] });
      expect(alertInserts().map((i) => i.values.company_id)).toEqual([company]);
    });

    it('evaluates nothing for a non-admin with no company', async () => {
      rows.set(schema.alertRule, [rule()]);
      const out = await service.evaluateScope('t1', { userId: 'u1', userType: 'STANDARD_USER' });
      expect(out).toEqual({ companies: 0, failed: [] });
      expect(alertInserts()).toHaveLength(0);
    });
  });

  describe('list and acknowledge', () => {
    beforeEach(() => {
      rows.set(schema.feedAlert, [
        alertRow({ alert_id: 'a-fleet', recipient_roles: ['FLEET_MGR'] }),
        alertRow({ alert_id: 'a-ops', recipient_roles: ['OPS_MGR'], dedup_key: 'r-doc|d-2', active_key: 'r-doc|d-2' }),
        alertRow({ alert_id: 'a-other', company_id: 'co-2', recipient_roles: ['FLEET_MGR'], dedup_key: 'r-x|d-3', active_key: 'r-x|d-3' }),
        alertRow({ alert_id: 'a-feed', event_type: 'FEED_BELOW_L1', farm_id: 'farm-1', recipient_roles: ['FLEET_MGR'] }),
      ]);
      rows.set(schema.userRoleAssignment, [
        { user_id: 'u-fleet', company_id: company, code: 'FLEET_MGR', is_active: true },
        { user_id: 'u-other', company_id: 'co-2', code: 'OPS_MGR', is_active: true },
      ]);
    });
    const ids = (xs: any[]) => xs.map((x) => x.alert_id).sort();

    it('an admin sees every logistics alert of every company in scope, and no feed alert', async () => {
      expect(ids(await service.list({}, 't1', { userId: 'u-admin', userType: 'TENANT_ADMIN' }))).toEqual(['a-fleet', 'a-ops', 'a-other']);
      useFarmScope(cls, { farmId: null, restricted: false, companyId: company, lobId: null });
      expect(ids(await service.list({}, 't1', { userId: 'u-admin', userType: 'COMPANY_ADMIN' }))).toEqual(['a-fleet', 'a-ops']);
    });

    it("a role-holder sees only their own company's alerts addressed to their roles", async () => {
      useFarmScope(cls, { farmId: null, restricted: true, companyId: company, lobId: null });
      expect(ids(await service.list({}, 't1', { userId: 'u-fleet', userType: 'STANDARD_USER' }))).toEqual(['a-fleet']);
    });

    it("another company's user sees none of this company's alerts", async () => {
      useFarmScope(cls, { farmId: null, restricted: true, companyId: 'co-2', lobId: null });
      expect(ids(await service.list({}, 't1', { userId: 'u-other', userType: 'STANDARD_USER' }))).toEqual([]);
    });

    it('filters by status: RESOLVED, ALL', async () => {
      rows.get(schema.feedAlert)![0].status = 'RESOLVED';
      expect(ids(await service.list({ status: 'RESOLVED' }, 't1', { userType: 'TENANT_ADMIN' }))).toEqual(['a-fleet']);
      expect(ids(await service.list({ status: 'ALL' }, 't1', { userType: 'TENANT_ADMIN' }))).toEqual(['a-fleet', 'a-ops', 'a-other']);
    });

    it('acknowledge stamps who and when (UTC) on a visible alert', async () => {
      useFarmScope(cls, { farmId: null, restricted: true, companyId: company, lobId: null });
      const out = await service.acknowledge('a-fleet', 't1', { userId: 'u-fleet', userType: 'STANDARD_USER' });
      expect(out).toMatchObject({ alert_id: 'a-fleet', acknowledged_by: 'u-fleet' });
      const row = alerts().find((a) => a.alert_id === 'a-fleet');
      expect(row.acknowledged_by).toBe('u-fleet');
      expect(row.acknowledged_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    });

    it('acknowledge of an alert the caller cannot see is not found, and stamps nothing', async () => {
      useFarmScope(cls, { farmId: null, restricted: true, companyId: company, lobId: null });
      const user = { userId: 'u-fleet', userType: 'STANDARD_USER' };
      await expect(service.acknowledge('a-ops', 't1', user)).rejects.toThrow(new NotFoundException('Alert not found.'));
      await expect(service.acknowledge('a-other', 't1', user)).rejects.toThrow('Alert not found.');
      await expect(service.acknowledge('a-feed', 't1', user)).rejects.toThrow('Alert not found.');
      await expect(service.acknowledge('nope', 't1', user)).rejects.toThrow('Alert not found.');
      expect(alerts().every((a) => !a.acknowledged_by)).toBe(true);
    });
  });
});
