# Logistics Phase 7 (reports) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Six read-only logistics reports (Document Expiry, Maintenance Due, Trip Register, Estimate vs Actual, Cost per Farm, Vehicle Utilisation) in the Reports menu, each a table with a Charts view and an Excel export, each with its own `REPORTS` permission.

**Architecture:** One API controller, `GET /reports/logistics/<name>`, six routes, each a pure metrics function plus a loader in one service; the response is rows (charts are derived on the web from the same rows, as Monthly Ops does from one request). One web panel component renders any report from a definition (filters, columns, chart builders); the six definitions are small files. Built as vertical slices: Document Expiry first end to end, then one report per task.

**Tech Stack:** NestJS, Drizzle/MySQL, Next.js, recharts, ExcelJS (`downloadExcel`), Jest, Nx.

**Spec:** `docs/superpowers/specs/2026-12-02-logistics-phase7-reports-design.md` (binding; its "Our calls" section is approved).

## Global Constraints

- Branch `feat/logistics-phase7` cut from `main` after this plan is committed; this checkout, no worktree.
- Read-only: no migration, no table, no insert/update. Nothing is pushed or merged without Rishi's word.
- Routes (API) `GET /reports/logistics/{trip-register,vehicle-utilisation,estimate-vs-actual,cost-per-farm,maintenance-due,document-expiry}`; web `/reports/logistics-<same name>`.
- Permission keys (module `REPORTS`): `LOGISTICS_TRIP_REGISTER`, `LOGISTICS_VEHICLE_UTILISATION`, `LOGISTICS_ESTIMATE_VS_ACTUAL`, `LOGISTICS_COST_PER_FARM`, `LOGISTICS_MAINTENANCE_DUE`, `LOGISTICS_DOCUMENT_EXPIRY`; guard `@RequirePermission('REPORTS', '<KEY>', 'view')`; controller `@FarmScoped()`, listed in `apps/api/src/common/farm-scope-coverage.spec.ts`.
- Scope: the active company, sent as `companyId` (as Monthly Ops); rows read under `restrictedScopeConditions(farmScope(cls), …)` like the logistics screens; always `tenant_id` and `deleted_at IS NULL`.
- Range reports (`trip-register`, `vehicle-utilisation`, `estimate-vs-actual`, `cost-per-farm`) take required `from`, `to` (`YYYY-MM-DD`, `from <= to`, else 400). A trip is in the range by `actual_departure` date, else `planned_departure` date. Cancelled trips appear only in Trip Register.
- `maintenance-due` and `document-expiry` take `withinDays` (integer 0–365, default 30), no dates. Overdue and expired are always included; inactive and deleted trucks and papers excluded.
- Money in the company's base currency; missing facts (distance, estimate, odometer, cost) give `null` in the API and "—" (`NA` from `@/utils/na`) on screen, never 0, never `NaN`/`null` text; rows left out of a total are counted in `left_out`.
- Maintenance state is always Phase 5's (`MaintenanceChecksService.statusOfVehicles`); "days left" is the one shared `daysBetween` (export it from `logistics-alert.rules.ts`).
- Response: `{ success: true, message, data: { generated_at: string; rows: Row[]; totals: Record<string, number | null>; left_out: number; currency: string | null } }`.
- UI strings in the `en` dictionary only (key prefix `lgr`). Web lint: no new errors (baseline: measure before Task 2). Dates `DD/MM/YY`.
- Tests: `env -u NX_WORKSPACE_ROOT_PATH pnpm nx test <api|web> --testPathPatterns='<pattern>' --maxWorkers=2`; one run at a time (8 GB machine). Commit messages end with the session's attribution line.
- Out of scope: PDF, email, scheduling, new alerts, Phase 8, `stash@{0}`.

## Review Focus

- A company with no `logistics_setting` row or no base currency: money columns come back `null` and the report still loads (no 500). Pinned in Tasks 5 and 6.
- `from > to`, a malformed date, or `withinDays` of -1 or 400: 400 with a message; an empty range: an empty report, not an error. Task 1 (shared validation), used by all.
- A cancelled trip, or a trip whose truck or route was deleted: excluded from totals (cancelled) or shown with "—" and counted in `left_out` (deleted route). Tasks 4–7.
- A trip split over two farms, and a part going to a place that is no farm: Cost per Farm adds up to the trip's cost and shows "no farm" for the part. Task 6.
- A user of another company, or without the report's key: 403 / nothing. Task 1 (controller spec) and Task 8 (live).

---

### Task 1: API foundation and Document Expiry

**Files:**
- Create: `apps/api/src/modules/logistics/reports/logistics-report.dto.ts`, `.../reports/report-common.ts`, `.../reports/document-expiry.metrics.ts`, `.../reports/document-expiry.metrics.spec.ts`, `apps/api/src/modules/logistics/logistics-report.service.ts`, `logistics-report.controller.ts`, `logistics-report.module.ts`, `logistics-report.controller.spec.ts`
- Modify: `apps/api/src/modules/logistics/logistics-alert.rules.ts` (export `daysBetween`), `apps/api/src/app.module.ts` (import the module, as `LogisticsAlertModule`), `apps/api/src/common/farm-scope-coverage.spec.ts`

**Interfaces — Produces:**
- `report-common.ts`: `type ReportData<Row> = { generated_at: string; rows: Row[]; totals: Record<string, number | null>; left_out: number; currency: string | null }`; `envelope<Row>(message: string, data: ReportData<Row>)` returning `{ success: true, message, data }`; `assertRange(from: string, to: string): void` (throws `BadRequestException` for a malformed date or `from > to`); `assertWithinDays(n: number): void`; `clipDays(start: string | null, end: string | null, from: string, to: string): number | null` (inclusive days of `[start,end]` inside `[from,to]`, `null` if either end is missing or malformed, 0 if disjoint).
- DTO classes `RangeQueryDto { companyId?; from; to; truckId?; routeId?; status?; driverId?; ownership?; vehicleType?; farmId?; costType? }` and `DueQueryDto { companyId?; withinDays?; truckId?; ownership?; state?; documentType? }`, `class-validator` decorated like `monthly-ops.dto.ts`.
- `document-expiry.metrics.ts`: `documentExpiryRows(docs: { document_id; vehicle_id; registration_no; ownership; document_type; expiry_date: string | null }[], today: string, withinDays: number, filter: { truckId?: string; documentType?: string }): DocumentExpiryRow[]` with `DocumentExpiryRow = { document_id; vehicle_id; registration_no; document_type; expiry_date: string; days_left: number; band: 'EXPIRED' | 'D0_7' | 'D8_30' | 'D31_PLUS' }`, sorted by `days_left` ascending; rows with a missing or malformed date are dropped and counted by the caller as `left_out`.
- `LogisticsReportService.documentExpiry(query: DueQueryDto, tenantId: string, today?: string)`; controller route `GET /reports/logistics/document-expiry`.

- [ ] **Step 1:** Failing specs. `document-expiry.metrics.spec.ts`, with today `2026-12-02` and within 30: expiring `2026-12-20` → `days_left 18`, band `D8_30`; `2026-12-02` → 0, `D0_7`; `2026-11-30` → -2, `EXPIRED` (always listed); `2027-02-01` (61) excluded; null or `'garbage'` date dropped; truck and document-type filters; ordering. `report-common` cases: `assertRange('2026-12-05','2026-12-01')` throws, `assertRange('x','2026-12-01')` throws, `assertRange(a, a)` ok; `assertWithinDays(-1)` and `(400)` throw; `clipDays('2026-11-28','2026-12-03','2026-12-01','2026-12-31')` is 3, disjoint is 0, a null end is `null`. `logistics-report.controller.spec.ts`: `document-expiry` carries `REPORTS`/`LOGISTICS_DOCUMENT_EXPIRY`/`view` metadata and the controller is `@FarmScoped()`.
- [ ] **Step 2:** Run patterns `document-expiry.metrics|logistics-report`; expect FAIL.
- [ ] **Step 3:** Implement the helpers, DTOs and metrics; export `daysBetween` from `logistics-alert.rules.ts`; the service loads active papers of active trucks of the company (mirror `LogisticsAlertService`'s document read, dates as strings), calls the metrics with `localToday()`, sets `left_out`, `totals { expired, within_7, within_30 }` and `currency: null`; controller and module (`imports: [LogisticsModule]`), registered in `app.module.ts` only; add the controller to `farm-scope-coverage.spec.ts`.
- [ ] **Step 4:** Run API patterns `document-expiry|logistics-report|logistics-alert|farm-scope-coverage` and `pnpm nx run-many -t typecheck -p api`; expect PASS. Commit.

### Task 2: The shared web panel, the menu, and the Document Expiry page

**Files:**
- Create: `apps/web/src/components/console/reports/logistics/logistics-report-panel.tsx`, `.../logistics/report-types.ts`, `.../logistics/document-expiry.report.ts`, six `page.tsx` under `apps/web/src/app/(app)/reports/logistics-<name>/` (only `logistics-document-expiry` renders until its task; the others are added in their own tasks), `apps/web/specs/logistics-report-panel.spec.tsx`, `apps/web/specs/document-expiry-report.spec.ts`
- Modify: `apps/web/src/components/console/reports/reports-shell.tsx` (six `REPORT_SECTIONS` entries, `ReportKey`, `ReportPage` rendering `LogisticsReportPanel` for the six keys), `apps/web/src/components/console/console-tabs/roles-tab.tsx` (six `REPORTS` resources with `nameKey`s), `apps/web/src/utils/nav-permissions.ts` (six `/reports/logistics-…` routes), `apps/web/src/utils/translations.ts` (`en` only)

**Interfaces — Produces (`report-types.ts`):**
- `type FilterDef = { name: string; labelKey: TranslationKeys; kind: 'date' | 'select' | 'number'; required?: boolean; options?: (ctx: { company: string }) => Promise<{ value: string; label: string }[]> | { value: string; label: string }[]; default?: string }`
- `type ColumnDef<Row> = { key: string; labelKey: TranslationKeys; num?: boolean; cell: (r: Row) => string; hint?: (r: Row) => string | null; excel: (r: Row) => string | number | null }`
- `type ChartDef<Row> = { key: string; titleKey: TranslationKeys; kind: 'bar' | 'line'; unit?: string; series: (rows: Row[]) => { label: string; value: number | null }[] }`
- `type ReportDef<Row> = { reportKey: string; endpoint: string; titleKey: TranslationKeys; filters: FilterDef[]; columns: ColumnDef<Row>[]; charts: ChartDef<Row>[]; fileName: string; leftOutNoteKey?: TranslationKeys }`
- `LogisticsReportPanel({ def }: { def: ReportDef<any> })`.

- [ ] **Step 1:** Failing specs. Panel (mock `api`, `useAuth`, `useLanguage` as `alerts-page-grants.spec.tsx` does): Generate is disabled until required filters are set; pressing it calls `def.endpoint` with the filters and `companyId` as query; after it, the button reads Generated; changing a filter makes it Regenerate and keeps the rows; the Table | Charts tabs appear only when rows exist; switching shows a card per `charts` entry and does not call the API again; a chart whose series is all null shows the "no data" card while the others draw; Export calls `downloadExcel` (mocked) with the `excel` values; a refused request (status 403) shows the error toast and no table; `left_out > 0` shows the note with the count. `document-expiry-report.spec.ts`: `cell` of a row with `days_left -2` reads "Expired 2 days ago"; `0` reads "Today"; the band chart gives four buckets in order.
- [ ] **Step 2:** Run web pattern `logistics-report-panel|document-expiry-report`; expect FAIL.
- [ ] **Step 3:** Implement the panel on the Monthly Ops pieces (`Field`, `SearchableSelect`, `ScrollTable`, `Tabs`, `Toast`, `EmptyState`, `recharts`, the `ChartCard` look; copy its Generate/Generated/Regenerate rule); `document-expiry.report.ts` (filters: Due within N days (default 30), Truck, Document type); wire the menu, roles, permissions, translations. Measure web lint before and after.
- [ ] **Step 4:** Run web patterns `logistics-report|document-expiry-report|reports|nav-permissions|roles`, web typecheck and lint (no new errors); expect PASS. Commit.

### Task 3: Maintenance Due

**Files:** Create `apps/api/src/modules/logistics/reports/maintenance-due.metrics.ts` + `.spec.ts`; `apps/web/src/components/console/reports/logistics/maintenance-due.report.ts`, `apps/web/specs/maintenance-due-report.spec.ts`, its `page.tsx`. Modify the service, controller, `reports-shell.tsx` (render), translations.

**Interfaces — Consumes:** `MaintenanceChecksService.statusOfVehicles(vehicles, tenantId): Promise<Map<string, VehicleServiceStatus>>` (per plan: `plan_id`, `plan_name`, `state`, `dueKm`, `dueDate`; read its exact fields in `maintenance-checks.service.ts`), `DUE_SOON_KM`, `DUE_SOON_DAYS`.
**Produces:** `maintenanceDueRows(vehicles: { vehicle_id; registration_no; ownership; odometer_km: number | null }[], status: Map<string, PlanStatus[]>, today: string, withinDays: number, filter: { truckId?; ownership?; state? }): MaintenanceDueRow[]` with `MaintenanceDueRow = { vehicle_id; registration_no; plan_id; plan_name; state: ServiceState; due_km: number | null; km_left: number | null; due_date: string | null; days_left: number | null }`; route `GET /reports/logistics/maintenance-due`.

- [ ] **Step 1:** Failing tests: Overdue always listed; Due soon (by days or by km, e.g. 400 km left and no near date) listed; OK listed only when `due_date` is within `withinDays` (45 days out is listed at 60, not at 30, and its `state` stays `OK`); `NOT_RECORDED` is listed with `null` due figures; `km_left = due_km - odometer_km`, `null` when the odometer is `null`; a truck with no plan has no row; ownership and state filters; never `NaN`. Web: state labels and `km_left` "—" for `null`; charts "plans by state" and "trucks with most overdue plans".
- [ ] **Step 2:** Run `maintenance-due`; expect FAIL.
- [ ] **Step 3:** Implement. The service loads active trucks of the company, calls `statusOfVehicles` once for all, passes `localToday()`; no state logic of its own.
- [ ] **Step 4:** Run API `maintenance-due|logistics-report`, web `maintenance-due|logistics-report`, typechecks; expect PASS. Commit.

### Task 4: Trip Register

**Files:** Create `reports/trip-register.metrics.ts` + `.spec.ts`; web `trip-register.report.ts`, spec, `page.tsx`. Modify service, controller, shell, translations.

**Produces:** `tripRegisterRows(trips: TripFact[], range: { from: string; to: string }, filter: { truckId?; routeId?; status?; driverId? }): TripRegisterRow[]` where `TripFact` carries the `logistics_trip` columns used plus `registration_no`, `driver_name`, `route_code`, `actual_cost: number | null` (sum of non-estimate cost lines); `TripRegisterRow = { trip_id; trip_no; status; registration_no: string | null; driver_name: string | null; route_code: string | null; planned_departure; actual_departure; actual_arrival; load_value: number | null; load_unit; capacity_pct: number | null; estimated_cost: number | null; actual_cost: number | null; in_range_on: string }`, `totals { trips, estimated_cost, actual_cost }` excluding cancelled; route `GET /reports/logistics/trip-register`.

- [ ] **Step 1:** Failing tests: in range by actual departure date, else planned; a trip departing 2026-12-01 23:59 is in a range starting 2026-12-01 and not one ending 2026-11-30; a cancelled trip is listed but excluded from totals; a trip with no truck/driver/route shows `null` names; `actual_cost` `null` when no actual lines; status/truck/route/driver filters. Web: charts trips by status, cost per trip (top 15), trips per truck.
- [ ] **Step 2:** Run `trip-register`; expect FAIL. **Step 3:** Implement (loader: trips, left-joined names, one grouped sum of actual cost lines). **Step 4:** Run API and web patterns, typechecks; expect PASS. Commit.

### Task 5: Estimate vs Actual

**Files:** Create `reports/estimate-vs-actual.metrics.ts` + `.spec.ts`; web `estimate-vs-actual.report.ts`, spec, `page.tsx`. Modify service (`logistics_setting.cost_variance_pct`, base currency via the same lookup `LogisticsCostService` uses), controller, shell, translations.

**Produces:** `estimateVsActualRows(trips: { trip_id; trip_no; status; registration_no; route_code; estimated_cost: number | null; actual_cost: number | null; costs_submitted_at: string | null }[], thresholdPct: number | null): EstimateVsActualRow[]` with `{ …; variance: number | null; variance_pct: number | null; over_threshold: boolean; draft: boolean }`; `totals { estimated, actual, variance, variance_pct }` (percent from the totals); response `currency` and a `threshold_pct` field in `totals`; route `GET /reports/logistics/estimate-vs-actual`.

- [ ] **Step 1:** Failing tests: variance = actual - estimate; pct = variance / estimate × 100 rounded to 2; estimate 0 or `null` → pct `null`; `actual_cost` `null` → variance and pct `null` and not in totals (counted in `left_out`); `over_threshold` when `abs(pct) > thresholdPct`, never when the threshold is `null`; `draft` while `costs_submitted_at` is `null`; cancelled trips excluded; **a company with no settings row gives `currency null` and `threshold_pct null` and still returns rows** (Review Focus). Web: bar of estimate vs actual per trip, variance % per trip with the threshold; "draft" shown in the hint line.
- [ ] **Step 2:** Run `estimate-vs-actual`; expect FAIL. **Step 3:** Implement. **Step 4:** Run API and web patterns, typechecks; expect PASS. Commit.

### Task 6: Cost per Farm

**Files:** Create `reports/cost-per-farm.metrics.ts` + `.spec.ts`; web `cost-per-farm.report.ts`, spec, `page.tsx`. Modify service (read posted vouchers with `vouchersBySource(db, tenantId, 'trip_id', tripIds)` from `logistics-vouchers.ts`; read trip lines' `share_pct` and farm names), controller, shell, translations.

**Produces:** `costPerFarmRows(trips: { trip_id; costs_submitted_at: string | null; actual_by_type: { cost_type: string; amount: number }[]; shares: { farm_id: string | null; farm_name: string | null; share_pct: number; weight_kg: number | null }[]; vouchers: { farm_id: string | null; amount: number }[] }[], filter: { farmId?: string; costType?: string }): { rows: CostPerFarmRow[]; farms: FarmSubtotal[] }` where `CostPerFarmRow = { farm_id: string | null; farm_name: string; cost_type: string; amount: number; draft: boolean }` (cost only) and `FarmSubtotal = { farm_id; farm_name; amount: number; trips: number; weight_kg: number | null }` (trips and weight once per farm); `totals { amount, trips, weight_kg }` built from the subtotals; route `GET /reports/logistics/cost-per-farm`.

- [ ] **Step 1:** Failing tests: a submitted trip's farm amounts equal its voucher amounts (not re-split); an unsubmitted trip splits each cost type by `share_pct` and marks `draft`; a trip split 60/40 over two farms gives amounts that add up to the trip's cost to the cent (largest-remainder rounding, as `submitCosts` does); a share with `farm_id null` becomes farm "No farm" and is not dropped; trips and weight appear once per farm however many cost types it has, and totals do not double-count; farm and cost-type filters; cancelled trips excluded; `share_pct` summing to 0 or `null` weight gives `null` weight and the cost goes to "No farm" rather than dividing by zero.
- [ ] **Step 2:** Run `cost-per-farm`; expect FAIL. **Step 3:** Implement. **Step 4:** Run API and web patterns, typechecks; expect PASS. Commit.

### Task 7: Vehicle Utilisation

**Files:** Create `reports/vehicle-utilisation.metrics.ts` + `.spec.ts`; web `vehicle-utilisation.report.ts`, spec, `page.tsx`. Modify service, controller, shell, translations.

**Produces:** `vehicleUtilisationRows(vehicles: { vehicle_id; registration_no; ownership; vehicle_type }[], trips: { vehicle_id; status; actual_departure: string | null; planned_departure: string | null; returned_at: string | null; actual_arrival: string | null; distance_km: number | null }[], workOrders: { vehicle_id; status; started_at: string | null; planned_start: string | null; completion_date: string | null; planned_end: string | null }[], range: { from: string; to: string }, filter: { truckId?; ownership?; vehicleType? }): VehicleUtilisationRow[]` with `{ vehicle_id; registration_no; trips: number; km: number | null; days_on_road: number; days_in_maintenance: number; utilisation_pct: number | null }`; `totals { trips, km, days_on_road, days_in_maintenance }`; route `GET /reports/logistics/vehicle-utilisation`.

- [ ] **Step 1:** Failing tests (range 2026-12-01..2026-12-31, 31 days): a trip counts when it departed (cancelled and not-departed excluded); days on the road run departure date to `returned_at`, else `actual_arrival`, clipped to the range (a trip running to 2027-01-05 adds days only through 12-31); utilisation_pct = days_on_road ÷ days in range × 100, never above 100 even when two trips overlap (days are a set of dates, not a sum); km = sum of `distance_km` of counted trips, `null` if any counted trip has no distance (that truck shows `null` km and the report's `left_out` counts it); a work order that is not cancelled counts from `started_at` else `planned_start` to `completion_date` else `planned_end`, clipped; a scheduled order not started counts from its planned start; cancelled orders do not count; a truck with no activity shows zeros, not missing; ownership/type filters.
- [ ] **Step 2:** Run `vehicle-utilisation`; expect FAIL. **Step 3:** Implement with `clipDays` from `report-common.ts` (use a date-set for overlapping trips). **Step 4:** Run API and web patterns, typechecks; expect PASS. Commit.

### Task 8: Prove it live

**Files:** Create `docs/VERIFICATION-<date>-logistics-phase7.md`

- [ ] **Step 1:** Full API and web tests (`--maxWorkers=2`, one after the other, `--skip-nx-cache`), typecheck api and web, web lint against the Task 2 baseline; record counts.
- [ ] **Step 2:** `pnpm nx build api`; run `node --env-file-if-exists=.env dist/main.js` from `apps/api`; check `dist/main.js` contains `logistics-report`; health 200; the log maps `reports/logistics/*`. Read-only, so no database is changed; 0273 is already on `nf_ccc`.
- [ ] **Step 3:** As `company.admin@ccc.com` drive each of the six routes with curl for `nf_ccc` (range 2026-11-01..2026-12-31); for each, run a separately written MySQL query for the same figures (trip counts, cost sums, paper days left, service states) and put both side by side. Check `from > to` gives 400, a `withinDays` of 400 gives 400, and `ver.hof.porta@ccc.com` gets 403.
- [ ] **Step 4:** Open each report in the browser (web on :3002), Generate, switch to Charts, Export; confirm no warning, no `NaN`, "—" where facts are missing.
- [ ] **Step 5:** Evidence file with the side-by-side figures; list what the thin demo data could not exercise (a trip over two farms, a draft vs submitted split, a clipped trip). Commit. Ask Rishi before merging or pushing.
