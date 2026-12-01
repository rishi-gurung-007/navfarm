# Logistics Phase 5 (vehicle maintenance) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Work orders and service due dates keep unfit trucks off trips, and repair cost reaches the ledger through the Phase 4 approval.

**Architecture:** Due and overdue are computed by pure functions from plans, completed work orders and the odometer; nothing stores them. Work orders and the trip-blocking checks live in `LogisticsModule`; completion with a voucher lives in `LogisticsCostModule`, which reuses Phase 4's two approval document types.

**Tech Stack:** NestJS, Drizzle/MySQL, Next.js, Jest, Nx.

**Spec:** `docs/superpowers/specs/2026-12-01-logistics-phase5-maintenance-design.md`

## Global Constraints

- Branch `feat/logistics-phase5`, this checkout, no worktree.
- Additive migration only: `0272_logistics_maintenance`, journal `idx 269`, `when 1795737600000`. Re-check every branch journal before creating it.
- Money is the company base currency only; no fixed `$` or `USD` in code.
- Work order statuses: `SCHEDULED IN_PROGRESS COMPLETED CANCELLED`. Numbers `WO-000001`, per company.
- Second approval when a voucher is **over** `500` (`SECOND_APPROVAL_OVER`); approval doc types stay `LOGISTICS_VOUCHER`, `LOGISTICS_VOUCHER_HOF`.
- Permissions: `LOGISTICS/MAINTENANCE` (view, create, edit); `LOGISTICS/MAINTENANCE_OVERRIDE/approve`. Neither granted to any role by the migration or seed.
- Odometer: a trip moved to `RETURNED` adds `2 × route.distance_km`, once; nothing when route, distance or odometer is missing.
- Grace: blank plan `grace_days` uses `logistics_setting.service_grace_days`; blank `grace_km` is 0.
- Due soon: within `500` km or `30` days of due.
- Dates in server messages and screens are `DD/MM/YY`. UI strings go in the `en` dictionary only. Web lint: no new errors.
- Tests: `env -u NX_WORKSPACE_ROOT_PATH pnpm nx test <api|web> --testPathPatterns='<pattern>' --maxWorkers=2`.
- Commit messages end with the session's attribution line.
- Out of scope: alerts, reports, spare parts, tyres, GPS, Business Central, `stash@{0}` (do not drop it).

## Review Focus

- Two people starting, booking or assigning the same truck at once: one wins, the other is refused (Tasks 3, 4).
- A trip moved to RETURNED twice at once: the odometer is added once (Task 4).
- A truck with no odometer value and a km plan: "Not recorded", never `NaN`, not excluded (Task 2).
- A service plan deleted after work orders used it: no due or overdue from it, history still lists (Tasks 2, 3).
- Completion with a cost refused (account unset): the work order stays In progress and the truck in maintenance, nothing written (Task 5).

---

### Task 1: Migration, schema, permissions

**Files:**
- Create: `apps/api/src/drizzle/tenant/0272_logistics_maintenance.sql`, `apps/api/src/drizzle/tenant/logistics-maintenance-migration.spec.ts`
- Modify: `apps/api/src/drizzle/tenant/meta/_journal.json`, `apps/api/src/core/database/schema.ts`, `apps/web/src/components/console/console-tabs/roles-tab.tsx`, `apps/web/src/utils/translations.ts`

**Interfaces — Produces:**
- `schema.logisticsWorkOrder` (`logistics_work_order`): `work_order_id` PK, `tenant_id`, `company_id`, `work_order_no varchar(20)`, `vehicle_id`, `plan_id` null, `title varchar(150)`, `workshop_supplier_id` null, `planned_start date` null, `planned_end date` null, `status varchar(20)` default `SCHEDULED`, `started_at datetime`, `completed_at datetime`, `completion_date date`, `odometer_km decimal(12,1)`, `cost decimal(14,2)`, `remarks varchar(500)`, `completion_remarks varchar(500)`, `cancel_reason varchar(500)`, `is_service_record boolean` default false, plus `logisticsAudit()` columns. Unique `(tenant_id, company_id, work_order_no)`; index `(tenant_id, vehicle_id, status)`. Date columns use `mode: 'string'`.
- `logisticsTrip.service_override_vehicle_id varchar(36)`, `service_override_reason varchar(500)`, `service_override_by varchar(36)`, `service_override_at datetime` (all null).
- `expenseDocument.work_order_id varchar(36)` null, index `idx_expense_document_work_order (tenant_id, work_order_id)`.

- [ ] **Step 1: Failing spec** in the style of `logistics-costs-migration.spec.ts`: entry `0272_logistics_maintenance` has `when === 1795737600000`, every earlier entry lower, `idx` contiguous; SQL creates `logistics_work_order`, adds the five columns above, and has no `DROP`, `DELETE`, `UPDATE` or `INSERT`.
- [ ] **Step 2:** Run pattern `logistics-maintenance-migration`; expect FAIL.
- [ ] **Step 3:** Write the SQL (statements separated by `--> statement-breakpoint`) and mirror it in `schema.ts`. Add `LOGISTICS/MAINTENANCE` ("Maintenance work orders") and `LOGISTICS/MAINTENANCE_OVERRIDE` ("Override overdue service (Fleet Manager)") to `roles-tab.tsx`.
- [ ] **Step 4:** Run API pattern `logistics|schema-migration-drift` and web pattern `roles`; expect PASS (web `role-permissions-coverage` may fail until Task 3 uses the permissions; if so, say so). Commit.

### Task 2: Maintenance rules (pure)

**Files:** Create `apps/api/src/modules/logistics/maintenance.rules.ts`, `maintenance.rules.spec.ts`

**Interfaces — Produces:**
- `WORK_ORDER_STATUSES`; `DUE_SOON_KM = 500`; `DUE_SOON_DAYS = 30`
- `type PlanFacts = { plan_id, plan_name, vehicle_id: string|null, vehicle_type: string|null, interval_km: number|null, interval_days: number|null, grace_km: number|null, grace_days: number|null }`
- `type LastService = { date: string; odometer_km: number|null } | null`
- `type ServiceState = 'NOT_RECORDED'|'OK'|'DUE_SOON'|'OVERDUE'`
- `plansFor(vehicle: { vehicle_id, vehicle_type }, plans: PlanFacts[]): PlanFacts[]` — by vehicle id, or by type when the plan names no vehicle.
- `lastServiceOf(planId: string, orders: WorkOrderFacts[]): LastService` — latest `completion_date` among COMPLETED orders of that plan.
- `serviceStatus(plan, last, opts: { odometerKm: number|null; on: string; defaultGraceDays: number }): { state: ServiceState; dueKm: number|null; dueDate: string|null; overKm: number|null; overDays: number|null; beyondGrace: boolean }`
- `type WorkOrderFacts = { work_order_no, status, plan_id, planned_start: string|null, planned_end: string|null, completion_date: string|null, odometer_km: number|null }`
- `workOrderReasons(orders: WorkOrderFacts[], trip: { departureDate: string; returnDate: string; today: string }): string[]`
- `serviceReasons(vehicle, plans, orders, opts: { returnDate: string; defaultGraceDays: number }): string[]` — only `beyondGrace` plans.

- [ ] **Step 1: Failing tests** (`plan` = 10 000 km, grace 500 km; last service 2026-09-01 at 42 400 km):
  - `due at 52400`; odometer 52 000 → `DUE_SOON`; 52 950 → `OVERDUE`, `overKm 550`, `beyondGrace true`; 52 900 → `beyondGrace false`.
  - days plan 90: due `2026-11-30`; on `2026-11-30` not overdue; `2026-12-01` overdue 1 day; blank `grace_days` with `defaultGraceDays 7` → beyond grace from `2026-12-08`.
  - either side overdue makes the plan overdue; `no last service → NOT_RECORDED, beyondGrace false`; `odometer null → km side not recorded, no NaN`; a deleted plan is simply absent from `plans` and yields nothing.
  - `workOrderReasons`: SCHEDULED 08–09/12 vs trip 09–10/12 → `['Maintenance WO-000004 booked 08/12/26 - 09/12/26.']`; trip 03–04/12 → `[]`; IN_PROGRESS → `['In maintenance (WO-000003).']` for any dates; SCHEDULED with `planned_end` before `today` → `['Maintenance WO-000004 was due to end 09/12/26 and is still open.']`; COMPLETED and CANCELLED give nothing.
  - `serviceReasons` → `'10,000 km service overdue by 550 km.'` / `'Annual service overdue by 12 days.'`
- [ ] **Step 2:** Run pattern `maintenance.rules`; expect FAIL.
- [ ] **Step 3:** Implement. Dates are `YYYY-MM-DD` strings compared as strings; add days in UTC.
- [ ] **Step 4:** Run again; expect PASS. Commit.

### Task 3: Work orders and service status (API)

**Files:**
- Create: `apps/api/src/modules/logistics/work-order.service.ts` (+ spec), `work-order.controller.ts`, `maintenance-checks.service.ts` (+ spec)
- Modify: `logistics.module.ts` (export `MaintenanceChecksService`)

**Interfaces — Produces:**
- `MaintenanceChecksService.reasonsFor(vehicles: Row[], trip: { departureDate, returnDate }, tenantId, companyId): Promise<Map<string /* vehicle_id */, { workOrder: string[]; service: string[] }>>`
- `MaintenanceChecksService.statusOf(vehicleId, tenantId): Promise<Array<{ plan_id, plan_name } & ReturnType<typeof serviceStatus>>>`
- `MaintenanceChecksService.lockVehicle(vehicleId, tenantId): Promise<Row>` (`for('update')`, company scoped)
- `GET /logistics/work-order`, `GET /logistics/work-order/:id`, `GET /logistics/work-order/service-status?vehicle_id=` (omitted = every active truck of the company) (`MAINTENANCE/view`; declare before `:id`)
- `POST /logistics/work-order` (`create`) body `{ vehicle_id, title, planned_start, planned_end, plan_id?, workshop_supplier_id?, remarks? }`; `PUT :id` (`edit`)
- `POST :id/start`, `POST :id/cancel { reason }` (`edit`)
- `POST /logistics/work-order/record-service` (`create`) body `{ vehicle_id, plan_id, completion_date, odometer_km? }` → a COMPLETED order, `is_service_record true`, no cost.

- [ ] **Step 1: Failing tests:** creates `SCHEDULED` with next number `WO-000001`, vehicle status untouched; refuses end before start, missing title, a plan or workshop of another company; refuses booking or rescheduling over a trip in `PLANNED|CONFIRMED|IN_TRANSIT|ARRIVED|POD_RECEIVED` on that truck (message names the trip), allows over a `RETURNED` or closed one; edit refused unless `SCHEDULED`; start → `IN_PROGRESS`, `started_at`, vehicle `IN_MAINTENANCE`; start refused with a trip `IN_TRANSIT|ARRIVED|POD_RECEIVED`, or another order `IN_PROGRESS`; cancel needs a reason, frees an in-progress truck to `AVAILABLE`; cancel and edit refused on `COMPLETED`; record-service refuses a future date; booking and start call `lockVehicle` first (Review Focus 1).
- [ ] **Step 2:** Run pattern `work-order|maintenance-checks`; expect FAIL.
- [ ] **Step 3:** Implement. Number like `generateTripNo`. Each write in `withTenantTransaction`, audited as `logistics_work_order`. Trip windows for the clash use departure date to the return date computed as `LogisticsTripService.windowEnd` does; move that function to `trip.rules.ts` and use it from both. Controller follows `logistics-trip.controller.ts` guards; satisfy `common/farm-scope-coverage.spec.ts`.
- [ ] **Step 4:** Run patterns `work-order|maintenance-checks|logistics|farm-scope`; expect PASS. Commit.

### Task 4: Trips: blocking, confirm re-check, override, odometer (API)

**Files:** Modify `logistics-trip.service.ts` (+ spec), `logistics-trip.controller.ts`

**Interfaces:**
- Consumes: Task 3 `reasonsFor`, `lockVehicle`.
- Produces: `findVehicle().excluded[]` gains `overridable: boolean` (true only when every reason is a service reason); trip detail gains `service_override: { vehicle_id, reason, by_name, at } | null`; `POST /logistics/trip/:id/override-service { vehicle_id, reason }` (`MAINTENANCE_OVERRIDE/approve`), allowed while `DRAFT|PLANNED|CONFIRMED`.

- [ ] **Step 1: Failing tests:** find-vehicle and assign refuse for a work-order reason and for a service reason; with `IN_PROGRESS` the reasons show `In maintenance (WO-000003).` and not also `Vehicle is In maintenance.`; an override for that truck removes service reasons only, never work-order ones; override needs a reason; assigning another truck clears the override fields; move to `CONFIRMED` is refused when a work order was booked after assign, or service passed its grace; `onShipped` on a `PLANNED` trip is refused the same way and the shipment's transaction rolls back; a `CONFIRMED` trip ships without re-check; move to `RETURNED` adds `2 × distance_km` to a non-null odometer, nothing when null or no distance; a second concurrent `RETURNED` (affectedRows 0) adds nothing (Review Focus 2); assign locks the vehicle (Review Focus 1).
- [ ] **Step 2:** Run pattern `logistics-trip|transfer-trip`; expect FAIL.
- [ ] **Step 3:** Implement. Put the confirm check inside `applyMove` for `to === 'CONFIRMED'` so both paths pass it; re-check maintenance only. For `RETURNED` call `applyMove` with `onlyFrom: trip.status` and add km only if the update took.
- [ ] **Step 4:** Run patterns `logistics|stock-transfer|requisition`; expect PASS. Commit.

### Task 5: Completion, voucher and approval (API)

**Files:**
- Create: `apps/api/src/modules/logistics/work-order-completion.service.ts` (+ spec), `work-order-completion.controller.ts`
- Modify: `apps/api/src/modules/finance/expense/expense.service.ts` (+ spec), `logistics-cost.service.ts` (+ spec), `logistics-voucher-approval.service.ts` (+ spec), `logistics-cost.controller.ts`, `logistics-cost.module.ts`

**Interfaces — Produces:**
- Rename `createPendingTripVoucher` to `createPendingLogisticsVoucher(input: {…same, tripId?: string, workOrderId?: string}, user)`; exactly one of the two.
- `POST /logistics/work-order/:id/complete { completion_date, cost, odometer_km?, remarks? }` (`MAINTENANCE/edit`) → the work order with `vouchers[]` in the Phase 4 voucher shape.
- `PUT /logistics/voucher/:expenseId/resubmit` accepts either source; trip vouchers need `TRIP/edit`, work-order vouchers `MAINTENANCE/edit`.

- [ ] **Step 1: Failing tests:** complete from `IN_PROGRESS` only; cost `0` completes with no voucher and no accounts needed; a given odometer replaces the truck's, even lower; vehicle → `AVAILABLE`; cost `420.00` creates one `SUBMITTED` voucher on the home farm with `work_order_id`, stored `-420.0000`, expense account `maintenance_expense_account_id`, paid-from, and one `LOGISTICS_VOUCHER` request with `costImpact '420.00'`; refused with no home farm, either account unset or no base currency, **nothing written** and still `IN_PROGRESS` (Review Focus 5); a second concurrent complete is refused; Finance approval posts a work-order voucher without touching any trip; `500.01` raises the HOF request; reject needs a reason; resubmit raises Finance again with title `Work order WO-000003 maintenance cost, <farm>: <ISO> <amount>`; trip vouchers behave exactly as before (existing specs unchanged apart from the rename).
- [ ] **Step 2:** Run pattern `work-order-completion|voucher-approval|expense|logistics-cost`; expect FAIL.
- [ ] **Step 3:** Implement. Claim with `update … where status='IN_PROGRESS'`. In the approval service the voucher's source is its trip or its work order; lock the source, then the voucher; `closeIfAllPosted` runs for trips only.
- [ ] **Step 4:** Run the same patterns plus `approval`; expect PASS. Commit.

### Task 6: Web

**Files:**
- Create: `apps/web/src/app/(app)/logistics/work-orders/page.tsx`, `apps/web/src/modules/logistics/work-orders-screen.tsx` (+ spec)
- Modify: `app/(app)/layout.tsx`, `utils/nav-permissions.ts`, `find-vehicle-dialog.tsx` (+ spec), `trips-screen.tsx` (+ spec), `utils/translations.ts`

**Interfaces:** Consumes the Task 3–5 routes and shapes. Dates through `<DateInput>` and `formatDate`; money through `useCompanyCurrency` + `formatMoney`; confirmations through `confirmAction`.

- [ ] **Step 1: Failing specs:** the screen lists number, truck, title, status, dates, downtime (actual start to actual end), cost and voucher state; New posts the body of Task 3; Start, Cancel (reason required), Complete (cost, date, odometer) and Record last service call their routes; a REJECTED voucher shows its reason and Resubmit; a "Service status" tab shows per truck the plan, due km/date and `OK | Due soon | Overdue | Not recorded`; find-vehicle shows Override with a required reason only when `overridable` and the user holds the permission; a trip shows its recorded override; the approvals badges read "Logistics cost (Finance)" and "Logistics cost (Head of Farm)".
- [ ] **Step 2:** Run web pattern `work-orders|find-vehicle|trips-screen|approvals`; expect FAIL.
- [ ] **Step 3:** Implement. Nav item "Work Orders" beside Trips, grant `['LOGISTICS','MAINTENANCE']`. Rename the two `apDocType_LOGISTICS_VOUCHER*` strings.
- [ ] **Step 4:** Run web pattern `logistics|work-orders|trip|approvals|find-vehicle|role-permissions|nav`; expect PASS. Run web lint and compare the error count with the commit before this task. Commit.

### Task 7: Prove it live

**Files:** Create `docs/VERIFICATION-2026-12-01-logistics-phase5.md`

- [ ] **Step 1:** Full API and web tests (`--maxWorkers=2`, one after the other) and the clean typecheck CI runs; record counts.
- [ ] **Step 2:** `pnpm nx run api:db-reconcile-tenant-migrations -- --tenant ccc` (read-only), check it lists only 0272, then the same with `--apply` **on its own**. Only `nf_ccc`.
- [ ] **Step 3:** `pnpm nx build api`, run `dist/main.js`, confirm it contains `record-service`.
- [ ] **Step 4:** In the running app: set the maintenance account; record a last service that makes a truck overdue; see it excluded, override it, plan and confirm; book a work order after planning another trip and see Confirm refused; start and complete one under 500 and one over, approving both; return a trip and see the odometer rise.
- [ ] **Step 5:** Read `logistics_work_order`, `logistics_vehicle`, `logistics_trip`, `expense_document`, `approval_request`, `journal_header`, `journal_line` into the evidence file; list what is not proven. Commit. Ask Rishi before merging or pushing.
