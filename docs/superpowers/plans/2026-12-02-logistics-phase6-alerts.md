# Logistics Phase 6 (alerts) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Six in-app logistics alerts (vehicle paper, service due soon, service overdue, late work order, overdue proof of delivery, trip not left), raised and closed by themselves, listed on the Alerts page with the feed and batch alerts.

**Architecture:** The shared `feed_alert` table (farm made optional), the Alert Rules master and the Alerts page. A small logistics writer and evaluator (`LogisticsAlertService`) with pure rules beside it; the feed writer and evaluator are not rewritten. A timed job (off unless `LOGISTICS_ALERTS_ENABLED=true`) and a "Run now" route.

**Tech Stack:** NestJS, Drizzle/MySQL, `@nestjs/schedule`, Next.js, Jest, Nx.

**Spec:** `docs/superpowers/specs/2026-12-02-logistics-phase6-alerts-design.md`

## Global Constraints

- Branch `feat/logistics-phase6` cut from `main`, this checkout, no worktree.
- Additive migration only: `0273_logistics_alerts`, journal `idx 270`, `when 1795824000000`. Re-check every branch journal (`git branch -r`, each `_journal.json`) before creating it.
- Events: `VEHICLE_DOC_EXPIRY`, `SERVICE_DUE_SOON`, `SERVICE_OVERDUE`, `WORK_ORDER_LATE`, `POD_OVERDUE`, `TRIP_NOT_LEFT`. Trigger entities: `VEHICLE_DOCUMENT`, `SERVICE_PLAN`, `SERVICE_PLAN`, `WORK_ORDER`, `TRIP`, `TRIP`. Threshold reference `FIXED_VALUE`. Frequency `ONCE` only. Delivery `IN_APP`.
- Logistics alerts have `farm_id` NULL; `subject_type` is one of `VEHICLE_DOCUMENT`, `VEHICLE`, `WORK_ORDER`, `TRIP`; `dedup_key = ruleId|subjectId` (service alerts: `ruleId|vehicleId:planId`); `active_key = dedup_key` while ACTIVE, NULL once RESOLVED; resolved reason `RECOVERED` or `CLOSED`.
- Nothing is raised for a company with no active rule for the event (Rishi, 12 Oct). No email, SMS, WhatsApp, re-notify or escalation.
- Timestamps in `feed_alert` are UTC (`utcTimestamp` in `feed-forecast.engine.ts`); trip stamps are server-local; dates in messages are `DD/MM/YY`. UI strings in the `en` dictionary only. Web lint: no new errors.
- Tests: `env -u NX_WORKSPACE_ROOT_PATH pnpm nx test <api|web> --testPathPatterns='<pattern>' --maxWorkers=2`. Commit messages end with the session's attribution line.
- Out of scope: reports (Phase 7), `stash@{0}`, Business Central, GPS.

## Review Focus

- Two evaluations at once raise one alert, not two (Task 4).
- A truck deactivated, a trip or work order cancelled, or a paper made inactive closes its alert as `CLOSED`, not left open (Tasks 3, 4).
- A paper expiring today or already expired raises; a renewed one closes; a null threshold, null planned date or truck with no odometer raises nothing and never shows `NaN` (Task 3).
- One failing company, event or fact query does not stop the others (Task 4).
- A non-admin of another company, or with no matching recipient role, sees and acknowledges nothing (Task 4).

---

### Task 1: Migration, schema, the optional farm

**Files:**
- Create: `apps/api/src/drizzle/tenant/0273_logistics_alerts.sql`, `apps/api/src/drizzle/tenant/logistics-alerts-migration.spec.ts`
- Modify: `apps/api/src/drizzle/tenant/meta/_journal.json`, `apps/api/src/core/database/schema.ts` (`feedAlert`), and any feed code `tsc` then flags for `farm_id: string | null`

**Interfaces — Produces:** `schema.feedAlert.farm_id` nullable; index `idx_feed_alert_company_status (tenant_id, company_id, status)`.

- [ ] **Step 1:** Failing spec in the style of `logistics-maintenance-migration.spec.ts`: entry `0273_logistics_alerts` has `when === 1795824000000`, every earlier `when` lower, `idx` contiguous; the SQL has `MODIFY \`farm_id\` varchar(36) NULL` and the new index, and no `DROP`, `DELETE`, `UPDATE`, `INSERT`.
- [ ] **Step 2:** Run pattern `logistics-alerts-migration`; expect FAIL.
- [ ] **Step 3:** Write the SQL (`--> statement-breakpoint` between statements), the journal entry, and drop `.notNull()` on `farm_id` plus the new `index(...)` in `schema.ts`. Fix every compile error `pnpm nx run-many -t typecheck -p api` reports with a null guard that keeps feed behaviour unchanged (feed rows always have a farm).
- [ ] **Step 4:** Run API patterns `logistics-alerts-migration|feed-alert|feed-scheduler|schema-migration-drift` and the typecheck; expect PASS. Commit.

### Task 2: Alert Rules master knows the six events

**Files:** Modify `apps/api/src/modules/system/alert-rule/alert-rule.rules.ts` and `alert-rule.rules.spec.ts`; `apps/web/src/modules/master-data/configs.ts` (event options near line 4222, `ALERT_TRIGGER_ENTITIES` near 4231, the two help texts near 4322 and 4343); `apps/web/src/utils/translations.ts` only if the form uses keys.

**Interfaces — Produces:** `EVENT_TYPES` and `TRIGGER_FOR_EVENT` include the six events; `alertRuleProblems` refuses any frequency but `ONCE` for them.

- [ ] **Step 1:** Failing tests: each of the six passes `alertRuleProblems` with its entity, `FIXED_VALUE`, threshold `0`, a role, `IN_APP`, `ONCE`; a wrong entity names the right one (`VEHICLE_DOC_EXPIRY is triggered by VEHICLE_DOCUMENT, not TRIP.`); `frequency: 'DAILY'` gives `Logistics alerts are raised once; ${event} takes frequency ONCE.`; the existing feed events keep their results.
- [ ] **Step 2:** Run pattern `alert-rule.rules`; expect FAIL.
- [ ] **Step 3:** Add the six to `EVENT_TYPES`, `TRIGGER_FOR_EVENT`, `REFERENCES_FOR_EVENT`, and the frequency check. Mirror the options and help text in the web config (days before expiry for `VEHICLE_DOC_EXPIRY`; hours past planned departure for `TRIP_NOT_LEFT`; 0 for the others).
- [ ] **Step 4:** Run API pattern `alert-rule` and web pattern `configs|master-data`; expect PASS. Commit.

### Task 3: The pure rules

**Files:** Create `apps/api/src/modules/logistics/logistics-alert.rules.ts`, `logistics-alert.rules.spec.ts`

**Interfaces — Produces:**
- `LOGISTICS_ALERT_EVENTS` (the six, `as const`), `type LogisticsAlertEvent`
- `type LogisticsFacts = { today: string; now: string; podReminderHours: number; documents: { document_id; vehicle_id; registration_no; document_type; expiry_date }[]; services: { vehicle_id; registration_no; plan_id; plan_name; state: 'NOT_RECORDED'|'OK'|'DUE_SOON'|'OVERDUE'; dueKm: number|null; dueDate: string|null }[]; workOrders: { work_order_id; work_order_no; registration_no; status; planned_end: string|null; is_service_record: boolean }[]; trips: { trip_id; trip_no; status; planned_departure: string|null; actual_arrival: string|null }[] }` (`today` is `YYYY-MM-DD`, `now` and trip stamps `YYYY-MM-DD HH:mm:ss`, all server-local)
- `type Condition = { subjectType: 'VEHICLE_DOCUMENT'|'VEHICLE'|'WORK_ORDER'|'TRIP'; subjectId: string; suffix: string; title: string; message: string; observedValue: number | null }` (`suffix` is the dedup tail: the subject id, or `vehicleId:planId`)
- `conditionsFor(event: LogisticsAlertEvent, threshold: number | null, facts: LogisticsFacts): Condition[]`
- `type RuleFact = { ruleId: string; event: LogisticsAlertEvent; thresholdValue: number | null }`; `type ActiveFact = { alertId: string; ruleId: string; dedupKey: string; subjectId: string }`
- `planLogisticsAlerts(rules: RuleFact[], facts: LogisticsFacts, active: ActiveFact[], gone: Set<string>): { raise: { ruleId: string; condition: Condition }[]; resolve: { alertId: string; reason: 'RECOVERED' | 'CLOSED' }[] }` — raise a condition with no active alert of that rule and suffix; resolve an active alert whose condition no longer holds (`CLOSED` when its `subjectId` is in `gone`, else `RECOVERED`); a rule with a null threshold on an event that needs one raises nothing.

- [ ] **Step 1:** Failing tests (today `2026-12-02`, now `2026-12-02 10:00:00`):
  - paper expiring `2026-12-20` with threshold 30 raises, observed 18; `2027-02-01` does not; expiring `2026-12-02` and `2026-11-30` raise (observed 0 and -2); threshold null raises nothing.
  - service: `DUE_SOON` state raises `SERVICE_DUE_SOON` only, `OVERDUE` raises `SERVICE_OVERDUE` only, `OK` and `NOT_RECORDED` neither; suffix is `vehicleId:planId`; the message names the plan, the truck and the due km or date (`DD/MM/YY`), never `NaN` or `null`.
  - work order: Scheduled or In progress with `planned_end` `2026-12-01` raises; `2026-12-02` does not; a service record, a null `planned_end`, Completed and Cancelled do not.
  - POD: `ARRIVED` with `actual_arrival` `2026-12-01 09:00:00` and 24 hours raises, `2026-12-01 11:00:00` does not, `POD_RECEIVED` and a null arrival do not.
  - trip not left: `PLANNED` and `CONFIRMED` with `planned_departure` `2026-12-02 07:00:00` and threshold 2 raise, `09:00:00` does not, `DRAFT`, `IN_TRANSIT` and a null departure do not.
  - plan: a second run with the first run's alerts active raises nothing; a cleared condition resolves `RECOVERED`; a cleared condition whose subject is in `gone` resolves `CLOSED`; a rule for another event never resolves this event's alert.
- [ ] **Step 2:** Run pattern `logistics-alert.rules`; expect FAIL.
- [ ] **Step 3:** Implement. Pure: no database, no `Date.now()`. Dates compared as strings; hours added to the naive stamp in UTC arithmetic so the server zone cannot shift them (as `tripWindowEnd` does). Titles read like `VER-T01: Insurance expires 20/12/26`.
- [ ] **Step 4:** Run again; expect PASS. Commit.

### Task 4: The writer, evaluator, routes and module

**Files:** Create `logistics-alert.service.ts`, `logistics-alert.service.spec.ts`, `logistics-alert.controller.ts`, `logistics-alert.module.ts` in `apps/api/src/modules/logistics/`; Modify `apps/api/src/app.module.ts` (import the module), `apps/api/src/common/farm-scope-coverage.spec.ts` (list the controller).

**Interfaces — Consumes:** Task 3's `conditionsFor`/`planLogisticsAlerts`/types; `MaintenanceChecksService.statusOfVehicles(vehicles, tenantId)`; `utcTimestamp`, `isDuplicateEntry`, `localToday`; the `visibleTo` and `SEES_ALL` logic of `feed-alert.service.ts` (export `visibleTo` if it is not; do not duplicate it).
**Produces:** `LogisticsAlertService` with
- `evaluateCompany(companyId: string, tenantId: string, nowMs?: number): Promise<{ raised: number; resolved: number }>` — reads the company's active rules of the six events (none: return zeros), reads the facts (active trucks and papers; `statusOfVehicles`; work orders Scheduled/In progress; trips Planned/Confirmed/Arrived; `pod_reminder_hours` of the company's `logistics_setting`, default 24), the company's ACTIVE logistics alerts, and `gone` (subject ids among those alerts whose truck or paper is inactive or deleted, work order Cancelled or deleted, trip Cancelled, Closed or deleted); runs `planLogisticsAlerts`; inserts raises (duplicate-key errors ignored) and resolves with `status RESOLVED, active_key NULL, resolved_at, resolved_reason`.
- `evaluateScope(tenantId: string, user: AlertUser): Promise<{ companies: number; failed: { companyId: string; reason: string }[] }>` — every company in the caller's scope with such a rule; one company's failure is reported and the rest still run.
- `list(query: { status?: 'ACTIVE'|'RESOLVED'|'ALL' }, tenantId: string, user: AlertUser)` — the six events only, company and role visibility as the design says, newest first, limit 200.
- `acknowledge(alertId: string, tenantId: string, user: AlertUser)` — stamps `acknowledged_by/at`; an alert the caller cannot see is `NotFoundException('Alert not found.')`.
Routes under `logistics/alert`: `GET /`, `POST /evaluate` (HTTP 200), `POST /:id/acknowledge`; guard `RequireAnyPermission` LOGISTICS `TRIP`, `MAINTENANCE`, `VEHICLE` view; `@FarmScoped()`.

- [ ] **Step 1:** Failing tests with a db double (pattern of `work-order.service.spec.ts`): no rule → nothing inserted; a rule and an expiring paper → one insert with `farm_id` null, `subject_type 'VEHICLE_DOCUMENT'`, `dedup_key` `ruleId|documentId`, `active_key` equal, recipient roles and priority from the rule, UTC stamps; a duplicate-key error on insert is swallowed and counted as not raised; a second run with the alert active inserts nothing and a renewed paper resolves it `RECOVERED`; an inactive truck resolves its alert `CLOSED`; one company throwing in `evaluateScope` lands in `failed` while the next still runs; list shows an admin everything, a role-holder their roles' alerts only, another company's user nothing; acknowledge of an invisible alert is not found.
- [ ] **Step 2:** Run pattern `logistics-alert.service`; expect FAIL.
- [ ] **Step 3:** Implement the service, controller and module (`imports: [LogisticsModule]`, exports the service); register the module in `app.module.ts` only (as `LogisticsCostModule`, to avoid the stock-transfer module cycle).
- [ ] **Step 4:** Run API patterns `logistics-alert|farm-scope-coverage` and the typecheck; expect PASS. Commit.

### Task 5: The timed job

**Files:** Create `logistics-alert-scheduler.service.ts`, `logistics-alert-scheduler.service.spec.ts` in `apps/api/src/modules/logistics/`; Modify `logistics-alert.module.ts`.

**Interfaces — Consumes:** `LogisticsAlertService.evaluateScope`-style per-company evaluation (`evaluateCompany`); the tenant loop of `feed-scheduler.service.ts` (`MASTER_CONNECTION`, `ConnectionManagerService`, `cls.run` with `tenantId` and `tenantDb`).
**Produces:** `LogisticsAlertSchedulerService.tick(nowMs?: number): Promise<void>` decorated `@Cron('0 */15 * * * *', { name: 'logistics-alert-scheduler' })` (every 15 minutes); returns at once unless `process.env.LOGISTICS_ALERTS_ENABLED === 'true'` (read at call time); skips a tick while one is running; for each active tenant, every company with an active logistics rule; one company's or tenant's failure is warned once and never stops the rest.

- [ ] **Step 1:** Failing tests: flag off → no tenant read; flag on, two tenants, the first throws → the second still evaluated; a tick during a running tick does nothing.
- [ ] **Step 2:** Run pattern `logistics-alert-scheduler`; expect FAIL.
- [ ] **Step 3:** Implement, mirroring the feed scheduler's structure.
- [ ] **Step 4:** Run API pattern `logistics-alert`; expect PASS. Commit.

### Task 6: The Alerts page

**Files:** Modify `apps/web/src/components/console/production/alerts-list.ts`, `alert-panel.tsx`, `apps/web/src/utils/translations.ts` (`en` only); Test: the specs beside them (`alerts-list.spec.ts`, `alert-panel.spec.tsx`, or the nearest existing ones).

**Interfaces — Consumes:** `GET /logistics/alert?status=ACTIVE|ALL`, `POST /logistics/alert/evaluate`, `POST /logistics/alert/:id/acknowledge` (Task 4); rows are `feed_alert` rows (`farm_id` null).
**Produces:** `AlertKind` gains `"LOGISTICS"`; `fromLogisticsAlert(a: Record<string, any>): AlertRow` (state, UTC flag and subject as `fromFeedAlert`; subject types `VEHICLE`, `VEHICLE_DOCUMENT`, `WORK_ORDER`, `TRIP`, each opening `/logistics/work-orders` (truck, paper, work order) or `/logistics/trips`); `TypeFilter` gains `"LOGISTICS"` with label keys `alrtTypeLogistics`, `alrtLogisticsCheckFailed`, subject labels `alrtSubjectVehicle`, `alrtSubjectVehicleDocument`, `alrtSubjectWorkOrder`, `alrtSubjectTrip`.

- [ ] **Step 1:** Failing tests: `fromLogisticsAlert` maps priority, title, message, UTC stamp, state (RESOLVED, ACKNOWLEDGED, OPEN) and subject; the panel merges logistics rows with feed and batch rows newest first; the Logistics type filter shows only them; choosing a farm hides the logistics list (they are company-level); a refused logistics list does not throw away the others and shows the check-failed notice; Acknowledge on a logistics row posts to `/logistics/alert/:id/acknowledge`; opening the page posts `/logistics/alert/evaluate` once.
- [ ] **Step 2:** Run web pattern `alerts-list|alert-panel`; expect FAIL.
- [ ] **Step 3:** Implement with `Promise.allSettled` as the page already does for its two sources; keep a user who may read only logistics from being told the load failed.
- [ ] **Step 4:** Run web pattern `alert` and the web typecheck and lint (no new errors); expect PASS. Commit.

### Task 7: Prove it live

**Files:** Create `docs/VERIFICATION-<date>-logistics-phase6.md`

- [ ] **Step 1:** Full API and web tests (`--maxWorkers=2`, one after the other), the CI typecheck (4 projects); record counts.
- [ ] **Step 2:** Back up `nf_ccc`; read-only `pnpm nx run api:db-reconcile-tenant-migrations -- --tenant ccc` (only 0273 missing), then the same with `--apply` on its own. Only `nf_ccc` first. **Ask Rishi before writing any test data in step 4**, and before applying to other tenants.
- [ ] **Step 3:** `pnpm nx build api`, run `node --env-file-if-exists=.env dist/main.js` from `apps/api`, check `dist/main.js` contains `logistics-alert`; health 200; the log maps `logistics/alert`.
- [ ] **Step 4:** In the running app on `nf_ccc`: create the six rules through the Alert Rules API (30 days, 2 hours, 0 for the rest, a role code and `IN_APP`); with none configured nothing is raised; bring a paper, a service, a work order and two trips into each state; evaluate; read `feed_alert`; evaluate again (no new rows); clear each cause and evaluate (each closes, `RECOVERED`; a cancelled trip `CLOSED`); a user with and without the recipient role lists and acknowledges; a feed alert still raises, lists and acknowledges; open the Alerts page in the browser.
- [ ] **Step 5:** Put the `feed_alert` rows into the evidence file; list what is not proven. Commit. Ask Rishi before merging or pushing.
