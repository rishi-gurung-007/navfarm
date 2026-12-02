# Logistics Phase 4 (costs, approval, close) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record what a trip really cost, approve it, post it to the ledger per farm, and lock the trip.

**Architecture:** Rate and voucher decisions are `approval_request` documents handled through `ApprovalService.registerDocumentHandler`; the engine keeps one decision per request, so two approvals are two chained requests. Vouchers are `expense_document` rows of type `EXPENSE` that post later. All new services sit in a new `LogisticsCostModule` that nothing imports, to avoid a module cycle through StockTransfer.

**Tech Stack:** NestJS, Drizzle/MySQL, Next.js, Jest, Nx.

**Spec:** `docs/superpowers/specs/2026-12-01-logistics-phase4-design.md`

## Global Constraints

- Branch `feat/logistics-phase4`, this checkout, no worktree.
- Money is the company base currency only (`company_master.base_currency_id`); no local currency, no conversion, no fixed `$` or `USD` in code.
- Second approval when a voucher is **over** `500` (base currency); exactly 500 needs one.
- Variance reason when `abs(actual - estimate) / estimate * 100` is **over** `logistics_setting.cost_variance_pct` (default `10`).
- Additive migration only: `0271_logistics_costs`, journal `idx 268`, `when 1795651200000`. Re-check every branch journal before creating it.
- UI strings go in the `en` dictionary only. Web lint: no new errors.
- Tests: `env -u NX_WORKSPACE_ROOT_PATH pnpm nx test <api|web> --testPathPatterns='<pattern>' --maxWorkers=2`.
- Commit messages end with the session's attribution line.
- Cost types: `FREIGHT FUEL TOLL WAITING LOADING OTHER`. Voucher status: `SUBMITTED REJECTED POSTED`.
- Approval doc types: `LOGISTICS_FREIGHT_RATE`, `LOGISTICS_VOUCHER`, `LOGISTICS_VOUCHER_HOF`.
- Permissions: `LOGISTICS/COST_APPROVAL/approve`, `LOGISTICS/HOF_APPROVAL/approve`.
- Business Central, alerts, maintenance, reports and `stash@{0}` are out of scope. Do not drop the stash.

## Review Focus

- Submit for close pressed twice (or two users): one set of vouchers (Task 4).
- A trip with no cost lines closes with no voucher, even with accounts unset (Task 4).
- A pending request withdrawn from Approvals: voucher becomes REJECTED and can be resubmitted; rate returns to DRAFT (Tasks 2, 5).
- A person holding only `PRODUCTION/APPROVAL/approve` tries to decide a logistics request: refused, nothing written (Tasks 2, 5).
- Final approval fails to post (inactive account): the request stays PENDING, the voucher SUBMITTED, no journal (Task 5).

---

### Task 1: Migration, permissions, paid-from setting

**Files:**
- Create: `apps/api/src/drizzle/tenant/0271_logistics_costs.sql`, `apps/api/src/drizzle/tenant/logistics-costs-migration.spec.ts`
- Modify: `apps/api/src/drizzle/tenant/meta/_journal.json`, `apps/api/src/core/database/schema.ts` (`logisticsTrip`, `expenseDocument`), `apps/api/src/modules/core/role/default-role-seed.ts` (ACCOUNTANT), `apps/api/src/modules/logistics/logistics-masters.ts` (`setting`), `apps/web/src/modules/master-data/logistics-configs.ts` (settings), `apps/web/src/components/console/console-tabs/roles-tab.tsx`, `apps/web/src/utils/translations.ts`

**Interfaces — Produces:** `logisticsTrip.costs_submitted_at: datetime|null`, `logisticsTrip.cost_variance_reason: varchar(500)|null`, `expenseDocument.trip_id: varchar(36)|null` (index `idx_expense_document_trip (tenant_id, trip_id)`).

- [ ] **Step 1: Failing spec**, in the style of `logistics-trips-migration.spec.ts`: entry `0271_logistics_costs` has `when === 1795651200000`, every earlier entry is lower, `idx` contiguous; SQL contains the three columns, an `INSERT INTO \`role_permissions\`` for `role_code = 'ACCOUNTANT'` with `'LOGISTICS'`,`'COST_APPROVAL'`, and no `DROP` / `DELETE` / `UPDATE`.
- [ ] **Step 2:** Run with pattern `logistics-costs-migration`; expect FAIL.
- [ ] **Step 3:** Write the SQL (statements separated by `--> statement-breakpoint`). Grant pattern as `0243_semen_collector_grants.sql`: `can_view=1, can_approve=1`, only where the role lacks that module+resource. No grant for `HOF_APPROVAL`.
- [ ] **Step 4:** Mirror columns in `schema.ts`. Add `row(accountantRoleId, { module: 'LOGISTICS', resource: 'COST_APPROVAL', view: true, approve: true })` to the seed.
- [ ] **Step 5:** Add `paid_from_account_id: 'id'` to the setting master's `fields`, `references` and `display` (as `freight_expense_account_id`), and a `glLookup` field "Paid From Account" in the web config. Add both permission resources to `roles-tab.tsx` ("Logistics cost approval (Finance)", "Logistics approval (Head of Farm)").
- [ ] **Step 6:** Run API pattern `logistics|role` and web pattern `logistics|roles`; expect PASS. Commit.

### Task 2: Freight rate approval (API)

**Files:**
- Create: `apps/api/src/modules/logistics/logistics-cost.module.ts`, `logistics-rate-approval.service.ts`, `logistics-rate-approval.controller.ts`, `logistics-rate-approval.service.spec.ts`, `logistics-approvers.ts`
- Modify: `apps/api/src/app.module.ts`, `logistics-master.service.ts` (`update`), `apps/api/src/modules/production/approval/approval.controller.ts` (approve, reject), `approval.service.ts` (`submitFarmDocument` gains `costImpact?: string | null`, stored in `cost_impact`)

**Interfaces — Produces:**
- `assertLogisticsApprover(db, user, resource: 'COST_APPROVAL' | 'HOF_APPROVAL'): Promise<void>` (uses `userHasPermission`; throws `ForbiddenException('You do not have permission to approve this logistics request.')`)
- `POST /logistics/freight-rate/:id/submit` (`LOGISTICS/FREIGHT_RATE/edit`)
- `LogisticsCostModule` imports `LogisticsModule`, `ApprovalModule`, `ExpenseModule`.

- [ ] **Step 1: Failing tests:** `submits a DRAFT rate` → `approval_status 'PENDING'`, `submitFarmDocument` called with `documentType 'LOGISTICS_FREIGHT_RATE'`, `documentId rate_id`, no `farmId`; `refuses a rate that is not DRAFT`; `refuses when the company has no base currency` (message contains "base currency"); `approve sets APPROVED`, `reject sets REJECTED`, `withdraw sets DRAFT`; `refuses a decider without COST_APPROVAL and writes nothing`. In the master service spec: `refuses editing a PENDING rate`, `editing an APPROVED or REJECTED rate returns it to DRAFT`.
- [ ] **Step 2:** Run pattern `rate-approval|logistics-master`; expect FAIL.
- [ ] **Step 3:** Implement; register the handler in `onModuleInit` as `RequisitionService` does. "Base currency set" means a `currency_master` row exists for `company.base_currency_id`. Add both logistics permissions (`action: 'approve'`) to the two `RequireAnyPermission` lists.
- [ ] **Step 4:** Run the same pattern plus `approval`; expect PASS. Commit.

### Task 3: Actual costs on a trip (API)

**Files:**
- Create: `apps/api/src/modules/logistics/trip-cost.rules.ts` (+ spec), `logistics-cost.service.ts` (+ spec), `logistics-cost.controller.ts`
- Modify: `logistics-trip.service.ts` (make `loadTrip` public, unchanged), `logistics-cost.module.ts`

**Interfaces — Produces:**
- `COST_TYPES`; `variancePct(estimate: number|null, actual: number): number|null` (null when estimate is null or 0; signed, 2 dp); `needsVarianceReason(pct: number|null, limitPct: number): boolean`; `SECOND_APPROVAL_OVER = 500`
- `GET /logistics/trip/:id/costs` (`TRIP/view`) → `{ trip_id, status, locked: boolean, estimate: string|null, actual: string, variance_pct: number|null, variance_limit_pct: number, variance_reason: string|null, lines: {cost_id,cost_type,amount,remarks}[], vouchers: [] }`
- `POST /logistics/trip/:id/costs`, `PUT|DELETE /logistics/trip/:id/costs/:costId` (`TRIP/edit`), body `{ cost_type, amount, remarks? }`

- [ ] **Step 1: Failing tests.** Rules: `variancePct(400, 620) === 55`, `variancePct(null, 1) === null`, `needsVarianceReason(10, 10) === false`, `needsVarianceReason(-10.01, 10) === true`. Service: adds a line with `is_estimate false` in `IN_TRANSIT`, `ARRIVED`, `POD_RECEIVED`, `RETURNED`; refuses in `CONFIRMED`, `CLOSED`, `CANCELLED`; refuses amount `0`, `-1`, `'abc'` and an unknown type; refuses any change when `costs_submitted_at` is set; refuses editing an estimate line; delete is soft.
- [ ] **Step 2:** Run pattern `trip-cost|logistics-cost`; expect FAIL.
- [ ] **Step 3:** Implement. Load the trip through `LogisticsTripService.loadTrip` so company scope is the same; audit each change.
- [ ] **Step 4:** Run again; expect PASS. Commit.

### Task 4: Submit for close and vouchers

**Files:**
- Modify: `logistics-cost.service.ts` (+ spec), `logistics-cost.controller.ts`, `apps/api/src/modules/finance/expense/expense.service.ts` (+ spec), `expense.module.ts` (export `ExpenseService`), `logistics-trip.service.ts` (`move`)

**Interfaces — Produces:**
- `ExpenseService.createPendingTripVoucher(input: { tenantId, companyId, tripId, farmId, amount: number /* positive */, expenseAccountId, paymentAccountId, description, postingDate }, user): Promise<{ expense_id, document_no }>` — `doc_type 'EXPENSE'`, stored `amount` negative, `status 'SUBMITTED'`, `journal_id null`, `location_id farmId`; asserts both accounts and the location as `create` does; no journal.
- `POST /logistics/trip/:id/submit-costs` (`TRIP/edit`), body `{ variance_reason? }` → the costs view.
- `vouchers[]` items: `{ expense_id, document_no, farm_name, amount: string /* positive */, status, waiting_for: 'FINANCE'|'HEAD_OF_FARM'|null, journal_no: string|null, rejection_reason: string|null, remarks }`

- [ ] **Step 1: Failing tests:** refuses unless `RETURNED`; refuses without a reason when variance 55 % over limit 10; refuses when either account unset or the base currency missing; refuses when a farm share has `farm_id null`; `splits 620.00 over shares 65.48/34.52 into 405.98 and 214.02` (use `shareByWeight(actual, farm_shares.map(share_pct))`, assert the parts sum to the actual); `no voucher for a 0.00 share`; `submits one LOGISTICS_VOUCHER request per voucher, with no farmId, costImpact the positive amount, location_label the farm`; `no cost lines → trip CLOSED, no voucher, accounts not needed`; `second submit is refused and creates nothing`. Trip service: `move to CLOSED is refused` ("Submit the trip's costs to close it.").
- [ ] **Step 2:** Run pattern `logistics-cost|logistics-trip|expense`; expect FAIL.
- [ ] **Step 3:** Implement in one `withTenantTransaction`. Claim the trip first: `update ... set costs_submitted_at where status='RETURNED' and costs_submitted_at is null`, refuse when `affectedRows === 0`. Farm shares come from `LogisticsTripService.findOne(...).farm_shares`. Voucher description: `Trip <trip_no> logistics cost`; `postingDate` today. Update the existing trip specs that closed by hand.
- [ ] **Step 4:** Run again; expect PASS. Commit.

### Task 5: Voucher approval, posting, rejection, close

**Files:**
- Create: `logistics-voucher-approval.service.ts` (+ spec)
- Modify: `expense.service.ts` (+ spec), `logistics-cost.controller.ts`, `logistics-cost.module.ts`

**Interfaces — Produces:**
- `ExpenseService.postPendingVoucher(expenseId: string, tenantId: string, postingDate: string, user): Promise<void>` — requires `SUBMITTED`; re-asserts both accounts; journal Dr `expense_gl_account_id` / Cr `payment_gl_account_id` for `abs(amount)`, cost centre from `resolveFarmCostCentre(location_id)`, `sourceDocumentType 'EXPENSE'`; sets `POSTED`, `journal_id`, `posting_date`.
- `PUT /logistics/voucher/:expenseId/resubmit` (`TRIP/edit`), body `{ amount, remarks? }`.

- [ ] **Step 1: Failing tests:** `500.00 posts on Finance approval`; `500.01 raises LOGISTICS_VOUCHER_HOF with farmId and posts nothing`; `Head of Farm approval posts`; `the Finance approver cannot give the second approval, admin included`; `wrong permission refused at each stage`; `reject at either stage → REJECTED, no journal`; `withdraw → REJECTED, reason "Withdrawn"`; `resubmit updates amount (stored negative) and raises a Finance request again`; `resubmit refused unless REJECTED or amount not above 0`; `last POSTED voucher sets trip CLOSED and closed_at; not while another is SUBMITTED or REJECTED`; `post failure leaves voucher SUBMITTED` (the handler throws).
- [ ] **Step 2:** Run pattern `voucher-approval|expense|approval`; expect FAIL.
- [ ] **Step 3:** Implement both handlers (`decide`, `withdraw`) with `assertLogisticsApprover`. The first approver is the `decided_by` of the latest APPROVED `LOGISTICS_VOUCHER` request for that `document_id`. Trip close is written directly in the same transaction, audited as `STATUS_CHANGE`. Rejection reason is read back from the latest REJECTED request.
- [ ] **Step 4:** Run again; expect PASS. Commit.

### Task 6: Web

**Files:**
- Create: `apps/web/src/modules/logistics/trip-costs-panel.tsx` (+ spec)
- Modify: `trips-screen.tsx` (+ spec), `apps/web/src/modules/master-data/types.ts`, `MasterDataTable.tsx`, `logistics-configs.ts`, `components/console/approvals/approvals-page-shell.tsx`, `utils/nav-permissions.ts`, `utils/translations.ts`, `components/console/expenses/expense-panel.tsx`

**Interfaces:** Consumes the Task 2–5 routes and shapes. Money through `useCompanyCurrency` + `formatMoney(value, currency)`. Adds `MasterDataConfig.rowActions?: { key: string; labelKey: TranslationKeys; visible(row): boolean; path(row): string }[]` (POST, then reload).

- [ ] **Step 1: Failing specs:** panel shows estimate, actual, variance and lines; Add cost posts `{cost_type, amount, remarks}`; reason field appears only above the limit and Submit is disabled until filled; after submit lines are read-only and each voucher shows number, farm, amount, "Waiting: Finance" / "Waiting: Head of Farm" / status; REJECTED shows reason and Resubmit; amounts use the company currency symbol (render with a non-`$` currency). Trips screen: no "Close" step at `RETURNED`. Approvals: the three doc types have their own badge, not the vet-disposal fallback.
- [ ] **Step 2:** Run web pattern `trip-costs|trips-screen|approvals`; expect FAIL.
- [ ] **Step 3:** Implement. Panel shows from `IN_TRANSIT` on. Freight rate row action "Submit for approval" when `approval_status === 'DRAFT'`. Add `['LOGISTICS','COST_APPROVAL']`, `['LOGISTICS','HOF_APPROVAL']` to `/approvals` nav. Expense panel: a SUBMITTED or REJECTED row has no journal link.
- [ ] **Step 4:** Run web pattern `trip|logistics|approvals|expense|master-data`; expect PASS. Run web lint and compare the error count with `main`. Commit.

### Task 7: Prove it live

**Files:** Create `docs/VERIFICATION-2026-12-01-logistics-phase4.md`

- [ ] **Step 1:** Run full API and web tests (`--maxWorkers=2`); record counts.
- [ ] **Step 2:** Apply the migration to `nf_ccc` only: `pnpm nx run api:db-reconcile-tenant-migrations --tenant ccc` (read-only), check it lists only 0271, then the same with `--apply` **on its own line**. Never the migrate-all script, never the test server.
- [ ] **Step 3:** Restart the API cleanly and confirm `dist` has `submit-costs`.
- [ ] **Step 4:** In the running app: set both accounts; submit and approve a freight rate; see a priced estimate; run a two-farm trip to RETURNED; enter costs giving one voucher under 500 and one over, past the variance limit; reject one, resubmit; approve with two different users; see the trip CLOSED. Try the same user for both approvals and expect refusal.
- [ ] **Step 5:** Read `logistics_freight_rate`, `logistics_trip`, `logistics_trip_cost`, `expense_document`, `approval_request`, `journal_header`, `journal_line` from MySQL into the evidence file, listing anything not proven. Commit. Ask Rishi before pushing further or merging.
