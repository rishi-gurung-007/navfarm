# Feed Daily Order Limit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Block submitting or approving a feed requisition that takes a farm over its daily order limit (KG per Proposed Delivery Date).

**Architecture:** One nullable column on `feed_planning_setting` (company value, optional farm override), resolved by `FeedSettingsService`. One pure rule plus one locking query in the feed requisition module, used by the existing send gate and the inbox approval.

**Tech Stack:** NestJS, Drizzle (MySQL), Next.js, Jest, Nx with pnpm.

**Spec:** `docs/superpowers/specs/2026-11-29-feed-daily-order-limit-design.md`

## Global Constraints

- Column `daily_order_limit_kg decimal(14,2)`, nullable, no default. API name `dailyOrderLimitKg: number | null`.
- `null` = no limit. A set value is `> 0`. Exactly the limit is allowed. A blank farm value inherits the company's.
- Counted: `requisition_line.quantity` of the farm's `FEED` requisitions, not deleted, status **not in** `DRAFT`, `AUTO_DRAFT`, `REJECTED`, `CANCELLED`, plus the requisition being checked.
- Blocked at submit and approve only. Never at create, save, auto-draft, from-calculation or reject.
- New UI strings go in the `en` dictionary only.
- Run tasks with `pnpm nx`, one jest run at a time with `--maxWorkers=2` (8 GB machine).
- Work in the current checkout and branch; no worktree. `feed-stock-count-panel.tsx`, `mill-plan-panel.tsx` and part of `translations.ts` carry uncommitted changes that are not this work: never stage or revert them (stage only this work's hunks of `translations.ts`).
- Web lint: no new errors over the count measured before the change.

## Review Focus

- MySQL returns quantities as strings (`"6000.0000"`): they must add, not concatenate. (Task 2 test)
- A company save that omits `dailyOrderLimitKg` keeps the stored limit; `null` clears it. (Task 1 test)
- A cleared farm override inherits the company limit again. (Task 1 test)
- Over the limit on a weekday: the gate shows both the Sunday reason and the limit reason. (Task 2 test)
- Two submits at once for one farm and date: only what fits passes. Farm row locked **before** the requisition row, and a locking read for the sum, because a plain read in REPEATABLE READ can miss the other commit. (Task 2 test for order and lock; live in Task 4)

---

### Task 1: Store and resolve the limit

**Files:**
- Modify: `apps/api/src/core/database/schema.ts` (`feedPlanningSetting`, after `truck_target_kg`)
- Create: `apps/api/src/drizzle/tenant/0268_feed_daily_order_limit.sql`; modify `apps/api/src/drizzle/tenant/meta/_journal.json`
- Modify: `apps/api/src/modules/inventory/feed-settings/{feed-settings.rules.ts,feed-settings.service.ts,dto/feed-settings.dto.ts}`
- Modify: `apps/api/src/modules/inventory/feed-forecast/feed-forecast.service.ts` (`listFarmSettings`, `farmOverrideRows`, their `FeedFarmSettings` row type)
- Test: `feed-settings.rules.spec.ts`, `feed-settings.service.spec.ts`

**Interfaces:**
- Produces: `resolvePlanningRules(...).dailyOrderLimitKg: number | null`, so also on `FeedSettingsService.resolveForFeedPlanning()`; the same optional, nullable field on both DTOs (`@IsNumber() @Min(0.01)`) and on `GET /feed-forecast/farm-settings` → `settings.dailyOrderLimitKg`. `toFarmFeedSettings` is unchanged.

- [ ] **Step 1: Write failing tests**
  - rules: `resolvePlanningRules(null).dailyOrderLimitKg` is `null`; `{ daily_order_limit_kg: '12000.00' }` gives `12000`; `0` and `-1` throw `/Daily order limit must be greater than zero/`.
  - service, using the spec's existing database stub: company 12000 and no farm value resolves 12000; farm 9000 resolves 9000; farm `null` resolves 12000; `saveCompany` without the field writes the stored `'12000'`, with `null` writes `null`; `saveFarm` with `null` writes `null`.
- [ ] **Step 2:** `pnpm nx test api --testPathPatterns=feed-settings --maxWorkers=2`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** In `resolve()`, add `daily_order_limit_kg` to the farm `LOGISTICS` list and copy `merged.dailyOrderLimitKg`. In both saves follow `truck_target_kg` (number in the candidate, string or null in the row).
- [ ] **Step 4: Migration.** Confirm no local or remote branch already has a tenant `0268` (`git ls-tree -r --name-only <ref> apps/api/src/drizzle/tenant`). SQL: a comment citing the spec, then ``ALTER TABLE `feed_planning_setting` ADD `daily_order_limit_kg` decimal(14,2);``. Journal entry: `idx` 265, `version` "5", `when` 1795392000000, tag `0268_feed_daily_order_limit`, `breakpoints` true. Hand-written, as 0267 is.
- [ ] **Step 5:** Re-run Step 2. Expected: PASS.
- [ ] **Step 6: Commit** `feat(feed): daily order limit setting per company and farm`.

### Task 2: Block at submit and approval

**Files:**
- Modify: `apps/api/src/modules/procurement/feed-requisition/feed-requisition.rules.ts`, `feed-requisition.service.ts`
- Test: `feed-requisition.rules.spec.ts`, `feed-requisition.submit.spec.ts`

**Interfaces:**
- Consumes: `resolveForFeedPlanning(companyId, farmId).dailyOrderLimitKg`.
- Produces:
  - `interface DatedQuantity { deliveryDate: string | null; quantityKg: number }`
  - `dailyLimitProblems(args: { limitKg: number | null | undefined; lines: DatedQuantity[]; ordered: DatedQuantity[] }): string[]`
  - private `dailyLimitCheck(requisitionId, farmId, companyId, tenantId): Promise<string[]>`
  - `GET :id/submit-gate` keeps its shape; `problems` may now include limit reasons.

- [ ] **Step 1: Write failing rule tests.** With limit 12000: lines 6000 + ordered 5999 → `[]`; 6000 + 6000 → `[]`; 6000 + 9000 → exactly `['Daily order limit: 2026-12-01 has 9,000 KG already ordered and 6,000 KG on this requisition. That is 3,000 KG over the farm limit of 12,000 KG.']`. Two lines of 7000 on one date with nothing ordered → one problem. Two dates, one over → one problem naming it. Several over → sorted by date. `limitKg` null or undefined → `[]`. An ordered date not on this requisition → ignored. A line with no date → ignored.
- [ ] **Step 2: Write failing service tests** in the submit spec, with a settings stub returning `dailyOrderLimitKg: 12000`:
  - submit with 6000 own and others `'9000.0000'` → rejects `/Daily order limit/`; no approval request and no requisition update; all writes in the transaction.
  - submit at exactly 12000 → `PENDING_APPROVAL`.
  - approve through `approvals.approve` when over (the lowered-limit case) → rejects, both documents stay pending; `reject` with a reason succeeds when over.
  - the other-orders query's `where`, rendered with `MySqlDialect` as the list-SQL specs do, binds tenant, company, farm, `FEED`, this requisition id (excluded) and the four excluded statuses, and filters `deleted_at is null`; it is read with `.for('share')`.
  - in submit and approve, the `locationMaster` lock is logged before the `requisition` row is locked.
  - `submitGate` on Monday and over → both the Sunday and the limit problem.
  - `update` that raises a draft over the limit succeeds.
  - with the existing stub (no limit), the current tests pass with no extra reads of `requisitionLine`.
- [ ] **Step 3:** `pnpm nx test api --testPathPatterns=feed-requisition --maxWorkers=2`. Expected: new tests FAIL.
- [ ] **Step 4: Implement.**
  - Rule: sum per date; over means `total - limit > 1e-6`; format KG with the file's existing `toLocaleString('en-US', { maximumFractionDigits: 3 })` helper.
  - `dailyLimitCheck`: return `[]` before any query when the limit is `== null`. Read this requisition's lines; then the others as `requisitionLine` inner join `requisition`, restricted to those dates, `.for('share')`, no SQL `GROUP BY`; convert with `Number()`.
  - `sendGate`: call it first and append its problems to every result, including the early non-Sunday one. `submit` and `submitGate` then need no other change.
  - `submit`: `lockFarm(farmId, tenantId)` before `lockOpen`.
  - `decideFromApproval` (APPROVED only): `lockFarm(request.farm_id, tenantId)` before `lockForApproval` when the decision is APPROVED and `farm_id` is set; after `assertQuantityRules`, throw `BadRequestException(problems.join(' '))`.
  - Adding `lockFarm` adds a `locationMaster` read: extend the affected specs' queues, changing no existing assertion.
- [ ] **Step 5:** Re-run Step 3. Expected: PASS.
- [ ] **Step 6: Commit** `feat(feed): block submit and approval over the farm's daily order limit`.

### Task 3: Settings fields and the Submit button

**Files:**
- Modify: `apps/web/src/components/console/console-tabs/company-tab.tsx` (feed form state, load, save, a field beside truck target)
- Modify: `apps/web/src/components/console/company/feed-farm-overrides.tsx`
- Modify: `apps/web/src/components/console/inventory/feed-requisition-detail.tsx` (`retargeted`)
- Modify: `apps/web/src/utils/translations.ts` (`en` only)
- Test: `apps/web/specs/{company-feed-currency-settings,feed-farm-overrides,feed-requisition-detail}.spec.tsx`

**Interfaces:**
- Consumes: `dailyOrderLimitKg` from `/feed-settings`, `PUT /feed-settings`, `PUT /feed-settings/farm`, `/feed-forecast/farm-settings`.
- Produces keys: `ctFeedDailyOrderLimitKg: 'Daily order limit (kg)'`, `ctFeedBlankNoLimit: 'Leave blank for no limit. Counted per farm and proposed delivery date.'`, `fsetDailyOrderLimit: 'Daily order limit in kilograms for {{name}}'`, `fsetNoLimit: 'No limit'`.

- [ ] **Step 1: Write failing tests.**
  - company form: loads 12000 into `#feed-daily-order-limit`; saving blank sends `dailyOrderLimitKg: null`.
  - farm overrides: third input per farm; company value is its placeholder; clearing sends `null` (update the existing `put` assertion to include the field); when both are blank the hint is `fsetNoLimit`; `0` disables Save.
  - detail: when the gate blocks, an unsaved quantity or delivery-date change leaves Submit enabled.
- [ ] **Step 2:** `pnpm nx test web --testPathPatterns='company-feed-currency-settings|feed-farm-overrides|feed-requisition-detail' --maxWorkers=2`. Expected: new tests FAIL.
- [ ] **Step 3: Implement.** In the overrides grid widen to three fields plus the button. In the detail screen, any unsaved line edit (silo, item, quantity or date) lets the server decide.
- [ ] **Step 4:** Re-run Step 2: PASS. Then `pnpm nx test api --maxWorkers=2`, `pnpm nx test web --maxWorkers=2` and typecheck/build for both, one at a time; compare web lint with the count measured before.
- [ ] **Step 5: Commit** `feat(web): set the daily order limit and show why Submit is blocked`.

### Task 4: Live verification

**Files:**
- Create: `docs/VERIFICATION-2026-11-29-feed-daily-order-limit.md`

- [ ] **Step 1: Ask Rishi first:** which local tenant to use, and permission for the data this needs (a limit value, test requisitions, and a posted stock count if none is dated today). Create nothing before the answer.
- [ ] **Step 2:** Migrate only that tenant if the tooling can narrow to it; otherwise ask before `db-migrate-all-tenants`. Confirm the column in MySQL.
- [ ] **Step 3:** Restart the API cleanly, then through the app/API and MySQL: set the company limit and a farm override; save an over-limit draft (accepted); submit it (400 with the message; status and lines unchanged in MySQL); submit one that fits; lower the limit and approve (400, still pending); restore and approve; send two submits at once that fit only singly (one passes). The accepted submits need a Sunday on the farm's calendar; if it has passed, record them as not run.
- [ ] **Step 4:** Check the company form, farm overrides and the blocked requisition in the browser.
- [ ] **Step 5:** Put settings back as found, list the records left, write the verification file, and commit it.
