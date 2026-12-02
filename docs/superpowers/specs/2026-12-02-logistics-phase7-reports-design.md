# Logistics Phase 7: the six logistics reports (design)

Date 2026-12-02. Branch to be cut from `main` (4d733d8c). Source: the Logistics delivery plan (`docs/superpowers/plans/2026-11-02-logistics.md`, item 7, "Reports"), Rishi's decisions of 2 Dec in this conversation. The client's Logistics TDD gives only the six report names; no column or formula spec exists, so the columns below are **our proposal** and are marked so.

## Intent

The admin and the logistics manager open a logistics report, choose filters, press Generate, and read the result as a table or as charts, and can export it to Excel. Six reports, each its own entry in the existing Reports menu beside Farrowing and Monthly Ops, each with its own view permission.

Why: Phases 1–6 record trucks, trips, costs, maintenance, papers and alerts, but nobody can yet look across them: which trucks earn their keep, whether trips cost what was estimated, what each farm is charged, what is about to fall due.

## Goals

- Six reports: **Trip Register, Vehicle Utilisation, Estimate vs Actual, Cost per Farm, Maintenance Due, Document Expiry.**
- The same look and behaviour as Monthly Ops: filter card, Generate / Generated / Regenerate (a changed filter keeps the old report on screen), a **Table | Charts** switch fed by one request, Excel export, "no data" states per chart.
- Each report has its own permission `REPORTS` / `<KEY>` so a role is granted report by report.
- Read-only. No migration, no new table, nothing written.
- Reuse, not recompute: Maintenance Due uses the Phase 5 service status (`MaintenanceChecksService.statusOfVehicles`); Document Expiry uses the Phase 6 days-to-expiry rule (`daysBetween` in `logistics-alert.rules.ts`); Cost per Farm uses the trips' farm shares (`share_pct`) the way `LogisticsCostService.submitCosts` splits actual cost by weight.

## Non-goals

- No new alerts, no scheduled or emailed reports, no PDF, no printing. Excel export only (as Monthly Ops).
- No Business Central, no GPS (out of scope for the whole logistics module).
- No report builder or user-defined columns.
- No new logistics data capture; a report shows what Phases 1–6 recorded.
- Phase 8 (roll-out) is not part of this.

## Anti-goals (a failure even if it technically works)

- A report whose figures disagree with the Trips, Work Orders or Alerts screens. The same trip, truck or paper must read the same everywhere.
- `NaN`, `null` or `undefined` text in a cell; a missing cost or distance shows as "—" (the app's `NA`), never as 0.
- Cancelled trips counted as work done or cost incurred.
- A user seeing another company's trucks, trips or papers.
- Six copies of the filter / generate / tab / export code that drift apart.

## Constraints

- Menu: the six join `REPORT_SECTIONS` in `reports-shell.tsx`; the sidebar and the roles screen already read that list. Permission keys are added to the roles screen's list (`roles-tab.tsx`) and to `nav-permissions.ts`; there is no permission migration (Monthly Ops has none).
- Permission keys: `LOGISTICS_TRIP_REGISTER`, `LOGISTICS_VEHICLE_UTILISATION`, `LOGISTICS_ESTIMATE_VS_ACTUAL`, `LOGISTICS_COST_PER_FARM`, `LOGISTICS_MAINTENANCE_DUE`, `LOGISTICS_DOCUMENT_EXPIRY`. Routes `/reports/logistics-<name>` on the web, `GET /reports/logistics/<name>` on the API. (Our call on names.)
- Scope: the controller is `@FarmScoped()` and reads under the same company scope as the logistics screens (`restrictedScopeConditions(farmScope(cls), …)`); logistics rows are company-level. Add the controller to `farm-scope-coverage.spec.ts`.
- Money is in the company's base currency from settings (never a fixed USD). Dates `DD/MM/YY` in the app's format; stored trip stamps are server-local, alert stamps UTC (not used here).
- UI strings go in the `en` dictionary only. Web lint: no new errors (baseline 103 at last count).
- Memory budget: Jest with `--maxWorkers=2`; `env -u NX_WORKSPACE_ROOT_PATH` for nx.
- Verification is by driving the running app and reading MySQL, not by a green suite.

## Approaches considered

- **A. One shared report page, six definitions (chosen by Rishi).** One web component does the Monthly Ops behaviour once; each report is a short definition (filters, columns, charts). One API controller with six routes, each a pure calculation plus a loader. Trade-off: more care up front; an odd report must fit the shared page. Why: one place to fix behaviour, no drift.
- **B. Six hand-written pages** like Farrowing and Monthly Ops (about 500–600 lines each). Rejected: six copies of the same code.
- **C. One page, one endpoint, a selector inside.** Rejected: breaks "one menu entry and one permission per report" and makes the API response awkward.

## The page (web)

- `LogisticsReportPanel` (new, in `apps/web/src/components/console/reports/`): takes a report definition `{ key, endpoint, filters[], columns[], charts[], exportName }` and renders, in order: filter card, Generate / Generated / Regenerate and Export Excel buttons, error toast, the **Table | Charts** tabs once rows exist, then the table (the existing `ScrollTable`, first column frozen, numbers right-aligned, muted hint line under a value where useful) or the chart cards (recharts, the `ChartCard` look of `monthly-ops-charts.tsx`, `--viz-*` colours, "no data" per card).
- `ReportPage` in `reports-shell.tsx` renders the panel for the six keys (as it does for the other two). One `page.tsx` per route.
- Filters use the existing `SearchableSelect` / date `Field` components; the pickers' options (trucks, routes, farms, cost types) come from one API route per report's filters or from the report response (builder's call).
- Excel export is client-side from the rows on screen via `downloadExcel` (as Monthly Ops).
- Generate is disabled until the report's required filters are set; changing a filter after Generate shows Regenerate and keeps the old report.

## The API

- `LogisticsReportController` (`apps/api/src/modules/logistics/`), `@FarmScoped()`, `@RequirePermission('REPORTS', '<KEY>', 'view')` per route; returns `{ success, message, data }`.
- `LogisticsReportService` loads rows under the company scope; pure functions in `logistics-report.metrics.ts` (no database, no clock: `today` is passed in) turn rows into report rows and chart series, with a spec each, in the style of `farrowing-report.metrics.ts`.
- Same company scope as the logistics screens; a user outside the company gets nothing (404/empty), as in the alert and trip services.

## The six reports (columns and charts are our proposal)

Range reports take **From** and **To** dates (required). A trip belongs to the range by its actual departure, or its planned departure if it has not left. Cancelled trips appear in the Trip Register only (status shown) and are excluded from every figure elsewhere.

1. **Trip Register.** Filters: From, To, Truck, Route, Status, Driver. Columns: trip no, status, truck, driver, route, planned and actual departure, actual arrival, load (value and unit, capacity %), estimated cost, actual cost. Charts: trips by status; actual cost per trip (top 15 by cost); trips per truck.
2. **Vehicle Utilisation.** Filters: From, To, Truck, Vehicle type. Per truck: trips made, kilometres (route `distance_km` of trips that departed), days on the road (departure to return, or arrival if not returned), days in maintenance (work order days inside the range), utilisation % (days on the road ÷ days in the range). Charts: km per truck; utilisation % per truck; days on road vs in maintenance.
3. **Estimate vs Actual.** Filters: From, To, Truck, Route. Per trip with an estimate: estimated, actual, variance (amount and %), flag when the % passes the company's cost variance threshold (Logistics Settings), costs submitted or not. Trips with no actual yet show "—", not 0. Charts: estimate vs actual per trip; variance % per trip with the threshold line.
4. **Cost per Farm.** Filters: From, To, Farm, Cost type. Per farm and cost type: actual cost, trips, weight shipped. A trip's cost is split over its destination farms by their share (the Phase 4 split); a part going to a place that is no farm is listed as "no farm", not dropped. Charts: cost per farm; cost by type.
5. **Maintenance Due.** Filter: **due within N days** (default 30), Truck, State. Today's picture, no dates. Per truck and service plan: state (Overdue / Due soon / OK / Not recorded), due km, km left, due date, days left. Overdue is always included. Charts: plans by state; trucks with the most overdue plans.
6. **Document Expiry.** Filter: **due within N days** (default 30), Truck, Document type. Per paper: truck, type, expiry date, days left (negative = expired). Expired always included; inactive trucks and papers excluded, as in the alerts. Charts: papers by days-left band (expired, 0–7, 8–30, 31+); count per document type.

## Approach to figures

- One definition of "days left", "overdue" and "due soon" per concept, shared with Phases 5–6 (not re-derived).
- Missing facts (no route distance, no estimate, no odometer) give "—" and are left out of totals, with a count of how many rows were left out shown under the table.
- Totals row where it makes sense (cost, km, trips); percentages are computed from totals, not averaged.

## Testing and proof

- Unit specs for every metric function (boundary days, a cancelled trip, a missing distance, a trip split over two farms, a truck with no plan).
- Controller specs for permission and scope; web specs for the panel (Generate / Regenerate, tab switch, export, empty states) and one per report definition.
- Live proof on `nf_ccc`: drive each route with curl as `company.admin@ccc.com`, compare totals with MySQL queries written separately from the service, open each report in the browser and switch to Charts. A user without the report's key gets 403. Nothing is written, so no test data is left behind; the demo data (16 trips, 11 cost rows) is thin, so the proof lists what it could not exercise.

## Left to the builder

- Exact widths, chart types per series, number formats, and labels (within the Monthly Ops look).
- Whether filter options come from a per-report filters route or from the report response.
- Query shapes and indexes if a range report is slow on a large tenant.

## Our calls (to be checked)

- Permission key and route names above.
- A trip falls in the range by actual departure, else planned departure.
- Kilometres = the route's one-way `distance_km` per trip that departed; return legs are not added.
- Days in maintenance counts a work order's days between its start and completion (or planned end if open) inside the range.
- Cost per Farm shares each trip's actual cost over the farm shares of its lines, whether or not the costs were submitted; submitted trips are marked.
- Default "due within" is 30 days, matching the alert thresholds.
- **Company and currency.** A report covers the caller's active company, sent as `companyId` exactly as Monthly Ops does (a tenant-wide admin switches company with the app's company switcher). No cross-company totals, so money is always in that company's base currency and Estimate vs Actual has one variance threshold (that company's `cost_variance_pct`).
- **Maintenance Due, "within N days".** The state shown is always Phase 5's (`statusOfVehicles`), never changed by N. A plan is listed when it is Overdue, or Due soon (by days or by km, whichever Phase 5 says), or its due date falls within N days. So N = 60 can list a plan whose state is OK; the state column says so. The "km left" column covers plans that are due by km only.
- **Cost per Farm grain.** One row per farm and cost type carrying cost only. Trips and weight shipped appear once per farm on a farm subtotal row, so the totals row never counts them twice.
- **Which trucks.** Vehicle Utilisation and Maintenance Due have an Ownership filter (Own, Hired, Colcom pool), default all. A truck with no service plan simply has no row in Maintenance Due.
- **Utilisation days.** Days on the road are clipped to the range, so utilisation never passes 100%. A work order counts unless it is cancelled; its start is `started_at`, else `planned_start`, and its end is `completion_date`, else `planned_end` (the dates Phase 5 uses), clipped to the range. A scheduled order that has not started counts from its planned start.
- **Draft vs submitted costs.** Estimate vs Actual counts the cost lines as they stand and marks a trip "draft" until its costs are submitted. Cost per Farm reads the posted vouchers for submitted trips (what Finance sees) and splits the cost lines by farm share for the rest, marking those rows "draft". Both are in the report's hint line so a reader can tell.
- `daysBetween` in `logistics-alert.rules.ts` is not exported today; the builder exports it (or moves it beside the maintenance rules) so Document Expiry and the alerts share it.
