import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, SQL } from 'drizzle-orm';
import { MySql2Database } from 'drizzle-orm/mysql2';
import { ClsService } from 'nestjs-cls';
import { randomUUID } from 'node:crypto';
import * as schema from '../../core/database/schema';
import { farmScope } from '../../common/farm-scope';
import { isDuplicateEntry } from '../../common/filters/http-exception.filter';
import { utcTimestamp } from '../inventory/feed-forecast/feed-forecast.engine';
import {
  alertRoleCodesOf, SEES_ALL, visibleTo, type AlertUser,
} from '../inventory/feed-alert/feed-alert.service';
import { normalizeFeedRecipientRole } from '../system/alert-rule/alert-rule.service';
import { MaintenanceChecksService } from './maintenance-checks.service';
import type { WORK_ORDER_STATUSES } from './maintenance.rules';
import type { TripStatus } from './trip.rules';
import {
  LOGISTICS_ALERT_EVENTS, planLogisticsAlerts, type ActiveFact, type LogisticsAlertEvent, type LogisticsFacts,
  type RuleFact,
} from './logistics-alert.rules';

type Row = Record<string, any>;
type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];
type AlertRow = typeof schema.feedAlert.$inferSelect;

const EVENTS = [...LOGISTICS_ALERT_EVENTS] as string[];
const DEFAULT_POD_REMINDER_HOURS = 24;

/** MySQL decimals arrive as strings; the rules need numbers (or null). */
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const p2 = (x: number) => String(x).padStart(2, '0');
/** A date as `YYYY-MM-DD`, whether the driver gave a string or a Date (the rules read only strings). */
const day = (v: unknown): string | null => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : localStamp(v.getTime()).slice(0, 10);
  return v ? String(v).slice(0, 10) : null;
};
/** A trip stamp as server-local `YYYY-MM-DD HH:mm:ss`, as the trip service writes them. */
const stamp = (v: unknown): string | null => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : localStamp(v.getTime());
  return v ? String(v).replace('T', ' ').slice(0, 19) : null;
};
/** The server's local wall clock at `ms`, as `YYYY-MM-DD HH:mm:ss` (the trip service's localNow). */
const localStamp = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
};

/** The fact groups, and the events each one feeds: a group that cannot be read silences its events for this run. */
type Group = 'vehicles' | 'documents' | 'services' | 'workOrders' | 'trips' | 'settings';
const GROUPS_OF: Record<LogisticsAlertEvent, Group[]> = {
  VEHICLE_DOC_EXPIRY: ['vehicles', 'documents'],
  SERVICE_DUE_SOON: ['vehicles', 'services'],
  SERVICE_OVERDUE: ['vehicles', 'services'],
  WORK_ORDER_LATE: ['vehicles', 'workOrders'],
  POD_OVERDUE: ['trips', 'settings'],
  TRIP_NOT_LEFT: ['trips'],
};

/**
 * Logistics Phase 6: the six logistics alerts, written to the shared `feed_alert` table with no farm (they belong to
 * the company). Per company: read the facts once, let `planLogisticsAlerts` decide, write. Raising and resolving are
 * idempotent (the unique active_key keeps one open alert per rule and subject), so the timed job and "Run now" may
 * overlap. Facts are read as system work for the company, never through the caller's farm scope: an alert belongs to
 * the company, not to whoever triggered the evaluation. Visibility (list, acknowledge) is the feed alerts' rule.
 */
@Injectable()
export class LogisticsAlertService {
  private readonly logger = new Logger(LogisticsAlertService.name);

  constructor(
    private readonly cls: ClsService,
    private readonly checks: MaintenanceChecksService,
  ) {}

  private get db(): MySql2Database<typeof schema> {
    const db = this.cls.get<MySql2Database<typeof schema>>('tenantDb');
    if (!db) throw new Error('Tenant database connection context not established.');
    return db;
  }

  /** Companies with an active rule of the six events, or with a logistics alert still open (to be closed). */
  async companiesWithRules(tenantId: string): Promise<string[]> {
    const R = schema.alertRule;
    const A = schema.feedAlert;
    const rules = await this.db.select({ company_id: R.company_id }).from(R)
      .where(and(eq(R.tenant_id, tenantId), inArray(R.event_type, EVENTS), eq(R.is_active, true), isNull(R.deleted_at)));
    const open = await this.db.select({ company_id: A.company_id }).from(A)
      .where(and(eq(A.tenant_id, tenantId), inArray(A.event_type, EVENTS), eq(A.status, 'ACTIVE')));
    return [...new Set([...rules, ...open].map((r) => r.company_id).filter((c): c is string => !!c))];
  }

  /**
   * Evaluates one company's six logistics alerts. A fact group that cannot be read is logged and its events are left
   * exactly as they are (neither raised nor resolved); the rules and the open alerts must be readable, or it throws.
   */
  async evaluateCompany(companyId: string, tenantId: string, nowMs: number = Date.now()): Promise<{ raised: number; resolved: number }> {
    const rules = await this.loadRules(companyId, tenantId);
    const active = await this.loadActive(companyId, tenantId);
    if (!rules.length && !active.length) return { raised: 0, resolved: 0 };

    const now = localStamp(nowMs);
    const facts: LogisticsFacts = {
      today: now.slice(0, 10), now, podReminderHours: DEFAULT_POD_REMINDER_HOURS,
      documents: [], services: [], workOrders: [], trips: [],
    };
    const failed = new Set<Group>();
    const read = async (group: Group, work: () => Promise<void>) => {
      try {
        await work();
      } catch (error) {
        failed.add(group);
        this.logger.warn(`Logistics alerts of company ${companyId}: ${group} not read: ${(error as Error).message}`);
      }
    };
    const needed = new Set(rules.flatMap((r) => GROUPS_OF[r.event]));
    const T = schema.feedAlert;

    // Trucks first: papers, services and work orders hang off the active trucks.
    let trucks: Row[] = [];
    if (needed.has('vehicles')) await read('vehicles', async () => {
      const V = schema.logisticsVehicle;
      trucks = await this.db.select().from(V)
        .where(and(eq(V.tenant_id, tenantId), eq(V.company_id, companyId), eq(V.is_active, true), isNull(V.deleted_at)));
    });
    const reg = new Map(trucks.map((v) => [v.vehicle_id as string, String(v.registration_no)]));
    const truckIds = [...reg.keys()];

    if (needed.has('documents') && !failed.has('vehicles')) await read('documents', async () => {
      if (!truckIds.length) return;
      const D = schema.logisticsVehicleDocument;
      const docs: Row[] = await this.db.select().from(D)
        .where(and(eq(D.tenant_id, tenantId), inArray(D.vehicle_id, truckIds), eq(D.is_active, true), isNull(D.deleted_at)));
      facts.documents = docs.flatMap((d) => {
        const expiry = day(d.expiry_date);
        return expiry ? [{
          document_id: d.document_id, vehicle_id: d.vehicle_id, registration_no: reg.get(d.vehicle_id) ?? '',
          document_type: String(d.document_type), expiry_date: expiry,
        }] : [];
      });
    });

    if (needed.has('services') && !failed.has('vehicles')) await read('services', async () => {
      if (!trucks.length) return;
      const status = await this.checks.statusOfVehicles(trucks, tenantId);
      facts.services = trucks.flatMap((v) => (status.get(v.vehicle_id) ?? []).map((s) => ({
        vehicle_id: v.vehicle_id, registration_no: reg.get(v.vehicle_id) ?? '', plan_id: s.plan_id, plan_name: s.plan_name,
        state: s.state, dueKm: num(s.dueKm), dueDate: day(s.dueDate),
      })));
    });

    if (needed.has('workOrders') && !failed.has('vehicles')) await read('workOrders', async () => {
      const W = schema.logisticsWorkOrder;
      const orders: Row[] = await this.db.select().from(W)
        .where(and(eq(W.tenant_id, tenantId), eq(W.company_id, companyId), inArray(W.status, ['SCHEDULED', 'IN_PROGRESS']), isNull(W.deleted_at)));
      // A work order of an inactive truck raises nothing, as the truck's papers do not.
      facts.workOrders = orders.filter((w) => reg.has(w.vehicle_id)).map((w) => ({
        work_order_id: w.work_order_id, work_order_no: String(w.work_order_no), registration_no: reg.get(w.vehicle_id) ?? '',
        status: String(w.status) as WorkOrderStatus, planned_end: day(w.planned_end), is_service_record: Boolean(w.is_service_record),
      }));
    });

    if (needed.has('trips')) await read('trips', async () => {
      const P = schema.logisticsTrip;
      const trips: Row[] = await this.db.select().from(P)
        .where(and(eq(P.tenant_id, tenantId), eq(P.company_id, companyId), inArray(P.status, ['PLANNED', 'CONFIRMED', 'ARRIVED']), isNull(P.deleted_at)));
      facts.trips = trips.map((t) => ({
        trip_id: t.trip_id, trip_no: String(t.trip_no), status: String(t.status) as TripStatus,
        planned_departure: stamp(t.planned_departure), actual_arrival: stamp(t.actual_arrival),
      }));
    });

    if (needed.has('settings')) await read('settings', async () => {
      const S = schema.logisticsSetting;
      const [setting] = await this.db.select().from(S)
        .where(and(eq(S.tenant_id, tenantId), eq(S.company_id, companyId), isNull(S.deleted_at))).limit(1);
      facts.podReminderHours = num(setting?.pod_reminder_hours) ?? DEFAULT_POD_REMINDER_HOURS;
    });

    // Only alerts whose rule is still on need telling apart; the planner closes the others CLOSED whatever their subject.
    const ruleIds = new Set(rules.map((r) => r.ruleId));
    const gone = await this.goneSubjects(active.filter((a) => ruleIds.has(a.ruleId)), tenantId, companyId, failed);

    // A failed group's events sit this run out: drop their rules and their open alerts, so nothing is raised from a
    // missing fact and no open alert is closed because a read failed.
    const silenced = (event: string) => (GROUPS_OF[event as LogisticsAlertEvent] ?? []).some((g) => failed.has(g));
    const plan = planLogisticsAlerts(
      rules.filter((r) => !silenced(r.event)),
      facts,
      active.filter((a) => !silenced(a.event)),
      gone,
    );

    const stampNow = utcTimestamp(nowMs);
    const ruleOf = new Map(rules.map((r) => [r.ruleId, r]));
    let raised = 0;
    for (const { ruleId, condition } of plan.raise) {
      const r = ruleOf.get(ruleId)!;
      const dedupKey = `${ruleId}|${condition.suffix}`;
      try {
        await this.db.insert(T).values({
          alert_id: randomUUID(), tenant_id: tenantId, company_id: companyId, farm_id: null, rule_id: ruleId,
          notification_code: r.notificationCode, event_type: r.event, priority_level: r.priorityLevel,
          subject_type: condition.subjectType, subject_id: condition.subjectId, item_id: null,
          dedup_key: dedupKey, active_key: dedupKey, status: 'ACTIVE', title: condition.title.slice(0, 200),
          message: condition.message,
          observed_value: condition.observedValue == null ? null : String(condition.observedValue),
          threshold_value: r.thresholdValue == null ? null : String(r.thresholdValue),
          recipient_roles: r.recipientRoles, raised_at: stampNow, last_notified_at: stampNow, notify_count: 1,
        });
        raised += 1;
      } catch (error) {
        // Two evaluations at once both see "no open alert"; the unique active_key lets only one in.
        if (isDuplicateEntry(error)) continue;
        this.logger.warn(`Logistics alert ${dedupKey} not raised: ${(error as Error).message}`);
      }
    }
    let resolved = 0;
    for (const r of plan.resolve) {
      await this.db.update(T)
        .set({ status: 'RESOLVED', active_key: null, resolved_at: stampNow, resolved_reason: r.reason })
        .where(and(eq(T.tenant_id, tenantId), eq(T.alert_id, r.alertId), eq(T.status, 'ACTIVE')));
      resolved += 1;
    }
    return { raised, resolved };
  }

  /** "Run now": every company in the caller's scope that has a logistics rule or open alert. One failure does not stop the rest. */
  async evaluateScope(tenantId: string, user: AlertUser): Promise<{ companies: number; failed: { companyId: string; reason: string }[] }> {
    const companies = this.inScope(await this.companiesWithRules(tenantId), user);
    const failed: { companyId: string; reason: string }[] = [];
    for (const companyId of companies) {
      try {
        await this.evaluateCompany(companyId, tenantId);
      } catch (error) {
        this.logger.warn(`Logistics alerts not evaluated for company ${companyId}: ${(error as Error).message}`);
        failed.push({ companyId, reason: (error as Error).message });
      }
    }
    return { companies: companies.length, failed };
  }

  /** The logistics alerts the caller may see, newest first: the six events only, never a feed alert. */
  async list(query: { status?: 'ACTIVE' | 'RESOLVED' | 'ALL' }, tenantId: string, user: AlertUser): Promise<AlertRow[]> {
    const companyCond = this.companyCondition(user);
    if (!companyCond) return [];
    const A = schema.feedAlert;
    const status = query?.status ?? 'ACTIVE';
    const rows = await this.db.select().from(A)
      .where(and(
        eq(A.tenant_id, tenantId), inArray(A.event_type, EVENTS), ...companyCond,
        ...(status === 'ALL' ? [] : [eq(A.status, status)]),
      ))
      .orderBy(desc(A.raised_at))
      .limit(200);
    const roles = new Map<string, string[]>();
    const out: AlertRow[] = [];
    for (const row of rows) if (await this.canSee(row, user, roles)) out.push(row);
    return out;
  }

  /** Stamps who acknowledged and when. An alert the caller cannot see is not found. */
  async acknowledge(alertId: string, tenantId: string, user: AlertUser): Promise<AlertRow> {
    const A = schema.feedAlert;
    const [row] = await this.db.select().from(A)
      .where(and(eq(A.alert_id, alertId), eq(A.tenant_id, tenantId), inArray(A.event_type, EVENTS))).limit(1);
    const companyCond = this.companyCondition(user);
    const inCompany = !!row && !!companyCond && (!this.scopeCompany() || row.company_id === this.scopeCompany());
    if (!row || !inCompany || !(await this.canSee(row, user, new Map()))) throw new NotFoundException('Alert not found.');
    const now = utcTimestamp(Date.now());
    await this.db.update(A)
      .set({ acknowledged_by: user?.userId ?? null, acknowledged_at: now })
      .where(and(eq(A.alert_id, alertId), eq(A.tenant_id, tenantId)));
    return { ...row, acknowledged_by: user?.userId ?? null, acknowledged_at: now };
  }

  private scopeCompany(): string | null {
    return farmScope(this.cls).companyId ?? null;
  }

  private seesAll(user: AlertUser): boolean {
    return SEES_ALL.includes(user?.userType ?? '');
  }

  /** The caller's company boundary; an admin with no company selected sees every company; anyone else with none sees nothing (null). */
  private companyCondition(user: AlertUser): SQL[] | null {
    const companyId = this.scopeCompany();
    if (companyId) return [eq(schema.feedAlert.company_id, companyId)];
    return this.seesAll(user) ? [] : null;
  }

  private inScope(companies: string[], user: AlertUser): string[] {
    const companyId = this.scopeCompany();
    if (companyId) return companies.filter((c) => c === companyId);
    return this.seesAll(user) ? companies : [];
  }

  /** The feed alerts' role rule: admins see all; others by their role codes in the alert's company, and their user type. */
  private async canSee(row: AlertRow, user: AlertUser, cache: Map<string, string[]>): Promise<boolean> {
    if (this.seesAll(user)) return visibleTo(row, [], true);
    if (!cache.has(row.company_id)) {
      cache.set(row.company_id, [
        ...(await alertRoleCodesOf(this.db, user?.userId, row.company_id)),
        normalizeFeedRecipientRole(user?.userType ?? ''),
      ]);
    }
    return visibleTo(row, cache.get(row.company_id) ?? [], false);
  }

  /** Every active rule of the six events of the company. A farm on such a rule is ignored. */
  private async loadRules(companyId: string, tenantId: string): Promise<(RuleFact & {
    notificationCode: string; priorityLevel: string; recipientRoles: string[];
  })[]> {
    const R = schema.alertRule;
    const rows = await this.db.select().from(R)
      .where(and(
        eq(R.tenant_id, tenantId), eq(R.company_id, companyId), inArray(R.event_type, EVENTS), eq(R.is_active, true),
        isNull(R.deleted_at),
      ));
    return rows.filter((r) => EVENTS.includes(r.event_type) && r.is_active && !r.deleted_at).map((r) => ({
      ruleId: r.rule_id, event: r.event_type as LogisticsAlertEvent, thresholdValue: num(r.threshold_value),
      notificationCode: r.notification_code, priorityLevel: r.priority_level,
      recipientRoles: Array.isArray(r.recipient_roles) ? (r.recipient_roles as string[]) : [],
    }));
  }

  /** The company's open logistics alerts. */
  private async loadActive(companyId: string, tenantId: string): Promise<(ActiveFact & { event: string; subjectType: string })[]> {
    const A = schema.feedAlert;
    const rows = await this.db.select().from(A)
      .where(and(eq(A.tenant_id, tenantId), eq(A.company_id, companyId), inArray(A.event_type, EVENTS), eq(A.status, 'ACTIVE')));
    return rows.map((r) => ({
      alertId: r.alert_id, ruleId: r.rule_id, dedupKey: r.dedup_key, subjectId: r.subject_id, event: r.event_type,
      subjectType: r.subject_type,
    }));
  }

  /**
   * Subjects of open alerts that went away: a truck or paper inactive or deleted (or a paper whose truck is), a work
   * order cancelled or deleted (or whose truck is), a trip cancelled, closed or deleted. Their alerts close CLOSED, not
   * RECOVERED. A subject type whose rows cannot be read marks its events' group failed, so they sit this run out.
   */
  private async goneSubjects(
    active: (ActiveFact & { event: string; subjectType: string })[], tenantId: string, companyId: string, failed: Set<Group>,
  ): Promise<Set<string>> {
    const gone = new Set<string>();
    const idsOf = (type: string) => [...new Set(active.filter((a) => a.subjectType === type).map((a) => a.subjectId))];
    const deadTrucks = async (ids: string[]) => {
      const V = schema.logisticsVehicle;
      const live = new Set<string>();
      if (!ids.length) return live;
      const rows: Row[] = await this.db.select().from(V).where(and(eq(V.tenant_id, tenantId), inArray(V.vehicle_id, ids)));
      for (const v of rows) if (v.is_active && !v.deleted_at && v.company_id === companyId) live.add(v.vehicle_id);
      return new Set(ids.filter((id) => !live.has(id)));
    };
    const guard = async (group: Group, work: () => Promise<void>) => {
      try {
        await work();
      } catch (error) {
        failed.add(group);
        this.logger.warn(`Logistics alerts of company ${companyId}: ${group} (closed subjects) not read: ${(error as Error).message}`);
      }
    };

    const vehicleIds = idsOf('VEHICLE');
    if (vehicleIds.length) await guard('services', async () => {
      for (const id of await deadTrucks(vehicleIds)) gone.add(id);
    });

    const docIds = idsOf('VEHICLE_DOCUMENT');
    if (docIds.length) await guard('documents', async () => {
      const D = schema.logisticsVehicleDocument;
      const docs: Row[] = await this.db.select().from(D).where(and(eq(D.tenant_id, tenantId), inArray(D.document_id, docIds)));
      const dead = await deadTrucks([...new Set(docs.map((d) => d.vehicle_id as string))]);
      const live = new Set(docs.filter((d) => d.is_active && !d.deleted_at && !dead.has(d.vehicle_id)).map((d) => d.document_id));
      for (const id of docIds) if (!live.has(id)) gone.add(id);
    });

    const orderIds = idsOf('WORK_ORDER');
    if (orderIds.length) await guard('workOrders', async () => {
      const W = schema.logisticsWorkOrder;
      const orders: Row[] = await this.db.select().from(W).where(and(eq(W.tenant_id, tenantId), inArray(W.work_order_id, orderIds)));
      const dead = await deadTrucks([...new Set(orders.map((w) => w.vehicle_id as string))]);
      const live = new Set(orders.filter((w) => w.status !== 'CANCELLED' && !w.deleted_at && !dead.has(w.vehicle_id)).map((w) => w.work_order_id));
      for (const id of orderIds) if (!live.has(id)) gone.add(id);
    });

    const tripIds = idsOf('TRIP');
    if (tripIds.length) await guard('trips', async () => {
      const P = schema.logisticsTrip;
      const trips: Row[] = await this.db.select().from(P).where(and(eq(P.tenant_id, tenantId), inArray(P.trip_id, tripIds)));
      const live = new Set(trips.filter((t) => !['CANCELLED', 'CLOSED'].includes(t.status) && !t.deleted_at).map((t) => t.trip_id));
      for (const id of tripIds) if (!live.has(id)) gone.add(id);
    });
    return gone;
  }
}
