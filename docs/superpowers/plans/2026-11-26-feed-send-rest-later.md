# Feed: Send the Rest Later — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the Mill sends only part of a feed requisition's mill-approved quantity, it can send the rest later on the same requisition through its own loading sheet. The requisition closes when everything has arrived, or when the requestor closes it short.

**Architecture:**
- A consolidation line gets numbered loading-sheet **parts**: part 1 is today's sheet, and part 2 onwards carries what is still owed.
- The Mill schedules a part for a production date. Each part has its own compartment, KG loaded, shipment link and dispatch notice.
- The remainder rides on the requisition's existing transfer, which already takes several shipments.
- The requestor can **Close (short)**. That short-closes the transfer, cancels open parts and frees the silo and feed for a new requisition.
- Scheduled parts count in the Mill capacity of their production date.
- The Consolidation page lists what is still owed, oldest first.

**Tech Stack:** NestJS + Drizzle (MySQL) in `apps/api`, Next.js in `apps/web`, Jest in both.

**Spec:** this conversation's agreed design (26 Nov 2026), summarised in **Decisions** below. Evidence for today's behaviour: the 26 Nov live run on `nf_cccshow`. REQ-MUL100-2026-00002 shipped 2,000 and then 1,000 on TR-000035. The second shipment had no loading sheet, the dispatched sheet refused edits (409), and the requisition became RECEIVED once all 3,000 had arrived.

## Decisions (from the 26 Nov discussion)

- One requisition stays open until its mill-approved quantity is received. No backorder requisitions.
- The rest goes out on the **same transfer** as further shipments, each with its **own loading sheet part**.
- The Mill starts a part ("Send the rest"). The rest is not put on a new consolidation sheet: the requisition is consolidated once, as today.
- The requestor may **Close (short)** with a reason. Tenant and company admins may too (the default, pending the client).
- **Out of scope:**
  - the Mill's cut at consolidation (the 10 Oct ruling stands: the cut is dropped);
  - BC integration;
  - backorders;
  - the unused `final_receipt` flag;
  - the Mill Production Output bug (see Prerequisites).

## Global Constraints

- **Migration:** tenant migration **0267**, `when` **1795305600000**. It must be later than 0266's 1795219200000, and no open branch has gone past 0266 as of 26 Nov. Re-check every open branch's journal before numbering (memory `migration-number-across-branches`).
- **Strings:** new UI strings go in the `en` dictionary of `apps/web/src/utils/translations.ts` only.
- **Loading sheet number:** part 1 keeps `LOAD-<Req No>-<Line No>`. Part n (n ≥ 2) is `LOAD-<Req No>-<Line No>-<n>`.
- **Test runs:** `pnpm nx test api --skip-nx-cache -- --maxWorkers=2` and `pnpm nx test web --skip-nx-cache -- --maxWorkers=2`, run separately, never uncapped.
- **Typecheck:** `cd apps/api && ../../node_modules/.bin/tsc --noEmit -p tsconfig.app.json`. Only the existing `src/scripts/` errors are allowed.
- **Lint:** web lint baseline is "no new errors" (memory `web-lint-baseline-frozen`).
- **Proof of a write:** drive the API and read MySQL. A green suite is not proof (CLAUDE.md).

## Prerequisites (not in this plan)

- **Mill Production Output cannot post.** `mill-output.service.ts:311` writes transaction type `MILL_OUTPUT`, and `assertInventoryMovement` (added in `764d38eb`, 28 Oct) rejects it. Until that is fixed, Task 7's live run uses the BIN's existing stock, as the 26 Nov run did.
- **Feed requisitions submit only on a Sunday,** after a posted count. Task 7 approves its test requisition in MySQL, as on 26 Nov.

## Review Focus

1. **Two parts open at once.** "Send the rest" while an earlier part is still DRAFT or LOADED must be refused, or the Mill can schedule the same kilograms twice. *(Task 2, `restProblem`, test "refuses while a part is open")*
2. **Over-sending.** The parts together must never schedule more than mill-approved minus what has been loaded. *(Task 2, `outstandingKg`, test "never schedules more than approved")*
3. **Closing short with feed on the road.** Close (short) with a shipment not yet received must be refused, not written off. *(Task 4, test "refuses while feed is in transit")*
4. **A shipment with no open part.** A second shipment when no part is open must be refused with the next step named, not posted unlinked as today. *(Task 3, test "refuses a shipment with no open loading sheet")*
5. **A part on a day the diet has no BIN.** Scheduling the rest on a production date with no BIN Diet Assignment must be refused with the same wording release uses. *(Task 3, test "refuses a date with no BIN assignment")*

---

### Task 1: Schema — loading sheet parts and short-close fields

**Files:**
- Create: `apps/api/src/drizzle/tenant/0267_feed_loading_parts.sql`
- Modify: `apps/api/src/drizzle/tenant/meta/_journal.json` (append idx 264)
- Modify: `apps/api/src/core/database/schema.ts` (`feedLoadingSheet` near line 9073; `requisition`)
- Test: `apps/api/src/drizzle/tenant/feed-loading-parts-migration.spec.ts`

**Interfaces:**
- Produces:
  - `feed_loading_sheet.part_no` (int, NOT NULL, default 1);
  - unique index `uq_feed_loading_sheet_line_part` on (`consolidation_line_id`, `part_no`);
  - `requisition.short_closed_at` (timestamp NULL), `requisition.short_closed_by` (varchar 36), `requisition.short_close_reason` (varchar 500).
  - Drizzle: `feedLoadingSheet.part_no`, `requisition.short_closed_at`, `.short_closed_by`, `.short_close_reason`.

- [ ] **Step 1: Write the failing migration spec.** Follow `semen-requisition-migration.spec.ts`. It asserts:
  - the journal has `0267_feed_loading_parts` at idx 264, after `0266_semen_item`, with a later `when`;
  - the SQL contains ``ALTER TABLE `feed_loading_sheet` ADD `part_no` int DEFAULT 1 NOT NULL;``;
  - the SQL contains ``CREATE UNIQUE INDEX `uq_feed_loading_sheet_line_part` ON `feed_loading_sheet` (`consolidation_line_id`,`part_no`);``;
  - the SQL contains ``DROP INDEX `uq_feed_loading_sheet_consolidation_line` ON `feed_loading_sheet`;``, and its position in the file is **after** the CREATE (MySQL refuses to drop the only index a foreign key uses);
  - the SQL contains the three `requisition` ADDs: `short_closed_at` timestamp NULL, `short_closed_by` varchar(36), `short_close_reason` varchar(500).
- [ ] **Step 2: Run it.** `cd apps/api && npx jest src/drizzle/tenant/feed-loading-parts-migration.spec.ts --maxWorkers=2`. Expect FAIL (file not found).
- [ ] **Step 3: Write the SQL, journal entry and schema.**
  - The SQL opens with a dated comment naming this plan, like 0266. Statements are separated by `--> statement-breakpoint`, in the order above.
  - In `schema.ts`, replace `lineUnique` with `linePartUnique: uniqueIndex('uq_feed_loading_sheet_line_part').on(table.consolidation_line_id, table.part_no)`.
- [ ] **Step 4: Run the spec.** Expect PASS. Then run `pnpm nx run api:db-migrate-all-tenants` on local tenants. All are at 0266 as of 26 Nov (memory `navfarm-migration-drift-0258-0262-fixed`). Check each with `SHOW INDEX FROM feed_loading_sheet` and `SHOW COLUMNS FROM requisition LIKE 'short_%'`.
- [ ] **Step 5: Commit.** `feat(feed): loading sheet parts and requisition short-close fields (0267)`

### Task 2: Rules — what is still owed, and when a part or a close is allowed

**Files:**
- Create: `apps/api/src/modules/procurement/feed-requisition/feed-rest.rules.ts`
- Test: `apps/api/src/modules/procurement/feed-requisition/feed-rest.rules.spec.ts`
- Modify: `apps/api/src/modules/procurement/feed-requisition/feed-loading.service.ts:23` (`loadingSheetNo` gains `partNo`)

**Interfaces:**
- Produces:
  - `type LoadingPart = { part_no: number; status: string; scheduled_qty_kg: number; kg_loaded: number | null }`
  - `outstandingKg(millApprovedKg: number, parts: LoadingPart[]): number`. Approved minus the sum over parts that are not CANCELLED: `kg_loaded` for DISPATCHED and RECEIVED parts, `scheduled_qty_kg` for DRAFT and LOADED parts. Never below 0. Rounded to 4 dp.
  - `restProblem(a: { documentStatus: string | null; shortClosed: boolean; outstandingKg: number; parts: LoadingPart[]; productionDate: string; earliestDate: string }): string | null`
  - `closeShortProblem(a: { fulfilmentStatus: string | null; shortClosed: boolean; qtyShipped: number; qtyReceived: number; reason: string }): string | null`
  - `loadingSheetNo(reqNo: string, lineSeq: number, partNo = 1): string`

- [ ] **Step 1: Write the failing tests** in `feed-rest.rules.spec.ts`:
  - **"never schedules more than approved":** `outstandingKg(3000, [{part_no:1,status:'DISPATCHED',scheduled_qty_kg:3000,kg_loaded:2000}])` is `1000`. Adding `{part_no:2,status:'DRAFT',scheduled_qty_kg:1000,kg_loaded:null}` gives `0`. A CANCELLED part is ignored.
  - **"refuses while a part is open":** with a LOADED part, `restProblem` is `'LOAD-… part 2 is still open: dispatch it before scheduling more.'`. The message names the open part's number.
  - **"nothing left":** `outstandingKg` 0 gives `'Everything the mill approved has been sent.'`.
  - **"closed requisition":** `documentStatus` `'RECEIVED'` or `shortClosed` gives `'This requisition is closed.'`.
  - **"date before the first production date":** `productionDate < earliestDate` gives `` `The rest cannot be produced before ${earliestDate}.` ``.
  - **closeShortProblem:**
    - `fulfilmentStatus` not `'PARTIALLY_RECEIVED'` gives `'Only a partly received requisition can be closed short.'`;
    - **"refuses while feed is in transit":** `qtyShipped > qtyReceived` gives `` `${kg} KG is still on the way: receive it before closing.` `` with `kg = qtyShipped - qtyReceived`, formatted en-US;
    - an empty or whitespace `reason` gives `'Give a reason for closing short.'`;
    - `shortClosed` gives `'This requisition is already closed.'`.
  - **`loadingSheetNo`:** `('REQ-1', 10000)` is `'LOAD-REQ-1-10000'` and `('REQ-1', 10000, 2)` is `'LOAD-REQ-1-10000-2'`.
- [ ] **Step 2: Run them.** `cd apps/api && npx jest src/modules/procurement/feed-requisition/feed-rest.rules.spec.ts --maxWorkers=2`. Expect FAIL.
- [ ] **Step 3: Implement the four functions.** These are pure, with no DB access. Move `loadingSheetNo` here and re-export it from `feed-loading.service.ts` so existing imports keep working.
- [ ] **Step 4: Run the new spec, then `feed-loading.service.spec.ts`.** Expect PASS.
- [ ] **Step 5: Commit.** `feat(feed): rules for the quantity still owed and closing short`

### Task 3: API — "Send the rest" and the shipment guard

**Files:**
- Modify: `apps/api/src/modules/procurement/feed-requisition/feed-loading.service.ts`:
  - add `scheduleRest`;
  - `decorate` adds `part_no` and `outstanding_kg`;
  - `linkShipment` links only to the lowest open part.
- Modify: `apps/api/src/modules/procurement/feed-requisition/feed-requisition.service.ts`. In `shipment()` (line ~2856), refuse when the requisition has loading sheets and none is DRAFT or LOADED.
- Modify: `apps/api/src/modules/procurement/feed-requisition/feed-requisition.controller.ts`. Add `POST loading-sheets/:id/rest`, `@RequirePermission('PROCUREMENT', 'REQUISITION', 'approve')` (the same as loading-sheet update).
- Modify: `apps/api/src/modules/procurement/feed-requisition/dto/feed-requisition.dto.ts`. Add `ScheduleRestDto { productionDate: string }` (`@Matches(/^\d{4}-\d{2}-\d{2}$/)`).
- Test: `apps/api/src/modules/procurement/feed-requisition/feed-loading.rest.spec.ts`

**Interfaces:**
- Consumes: Task 2's `outstandingKg`, `restProblem` and `loadingSheetNo`; Task 1's `part_no`.
- Produces:
  - `FeedLoadingService.scheduleRest(loadingSheetId: string, dto: ScheduleRestDto, tenantId: string, user: User): Promise<DecoratedLoadingSheet>`. It inserts part n+1 with:
    - `scheduled_qty_kg`, `mill_approved_qty_kg` and `requested_qty_kg` equal to `outstandingKg`;
    - `production_date` from the DTO;
    - `mill_loading_bin_id` from `activeBinAssignments` for that date;
    - status `'DRAFT'`;
    - the other columns copied from part 1.
  - Before inserting it calls `millCapacity.assertConsolidationWithinCapacity` with `[{ productionDate, itemId, itemCode, millApprovedKg: outstanding }]`.
  - Decorated rows gain `part_no: number` and `outstanding_kg: number`. `outstanding_kg` is per consolidation line, the same on every part.

- [ ] **Step 1: Write the failing tests**, using the mocked-db style of `feed-loading.service.spec.ts`:
  - **"schedules the rest as part 2":** part 1 is DISPATCHED with 2,000 loaded of 3,000. `scheduleRest(..., {productionDate:'2026-11-30'})` inserts `loading_sheet_no` `'LOAD-REQ-MUL100-2026-00002-10000-2'`, `part_no` 2, `scheduled_qty_kg` `'1000'`, status `'DRAFT'`.
  - **"refuses while a part is open":** the error is Task 2's message, as a 409.
  - **"refuses a date with no BIN assignment":** 400 `'FEED000010 has no active mill BIN assignment on 2026-11-30.'`.
  - **"refuses over capacity":** the error from `assertConsolidationWithinCapacity` propagates.
  - **"links a shipment to the open part only":** with part 1 DISPATCHED and part 2 DRAFT, `linkShipment` sets `shipment_id` on part 2 only.
  - **"refuses a shipment with no open loading sheet":** `FeedRequisitionService.shipment` gives 409 `'Every loading sheet for REQ-… has been dispatched. Send the rest from the Loading screen first.'`, and `postShipment` is not called.
- [ ] **Step 2: Run them.** `cd apps/api && npx jest src/modules/procurement/feed-requisition/feed-loading.rest.spec.ts --maxWorkers=2`. Expect FAIL.
- [ ] **Step 3: Implement.**
  - `linkShipment` filters status DRAFT or LOADED, orders by `part_no`, and updates the first.
  - `markReceivedForRequisition` stays as it is: it marks every DISPATCHED part.
- [ ] **Step 4: Run the new spec, then the whole `feed-requisition` folder.** Expect PASS.
- [ ] **Step 5: Commit.** `feat(feed): the mill sends the rest on its own loading sheet part`

### Task 4: API — Close (short)

**Files:**
- Modify: `apps/api/src/modules/procurement/feed-requisition/feed-requisition.service.ts`. Add `closeShort`.
- Modify: `apps/api/src/modules/procurement/feed-requisition/feed-requisition.controller.ts`. Add `POST :id/close-short`, `@RequirePermission('PROCUREMENT', 'REQUISITION', 'create')` (the same as submit, so the requestor can use it).
- Modify: `apps/api/src/modules/procurement/feed-requisition/dto/feed-requisition.dto.ts`. Add `CloseShortDto { reason: string }` (`@IsString() @MaxLength(500)`).
- Test: `apps/api/src/modules/procurement/feed-requisition/feed-requisition.close-short.spec.ts`

**Interfaces:**
- Consumes: Task 2's `closeShortProblem`; Task 1's columns; `StockTransferService.close(id, tenantId, user, { reason })` (`stock-transfer.service.ts:3666`).
- Produces: `FeedRequisitionService.closeShort(requisitionId: string, dto: CloseShortDto, tenantId: string, user: UserCtx)`. It returns `readView(...)`. Inside one `withTenantTransaction` it:
  1. scopes to the caller's own farm (`resolveOwnFarm`);
  2. checks `closeShortProblem`, using the line's `qty_shipped` and `qty_received`;
  3. calls `stockTransfers.close(linkedTransferId, …, { reason })`;
  4. sets the requisition's `fulfilment_status` and `document_status` to `'RECEIVED'`, plus `short_closed_at`, `short_closed_by` and `short_close_reason`;
  5. sets every DRAFT or LOADED loading sheet of the requisition to `'CANCELLED'`;
  6. writes an audit row, action `'FEED_REQUISITION_CLOSED_SHORT'`.

- [ ] **Step 1: Write the failing tests:**
  - **"closes a partly received requisition":** 2,000 received of 3,000, nothing in transit. The transfer `close` is called with the reason. The requisition gets `document_status` `'RECEIVED'` and `short_close_reason` `'Diet changed'`. An open part 2 becomes `'CANCELLED'`.
  - **"refuses while feed is in transit":** shipped 3,000, received 2,000. 400 `'1,000 KG is still on the way: receive it before closing.'`. Transfer `close` is not called.
  - **"refuses without a reason"** and **"refuses a fully received requisition"**, with Task 2's messages.
  - **"another farm's requisition":** a 403 or 404 from `resolveOwnFarm`.
- [ ] **Step 2: Run them.** `cd apps/api && npx jest src/modules/procurement/feed-requisition/feed-requisition.close-short.spec.ts --maxWorkers=2`. Expect FAIL.
- [ ] **Step 3: Implement `closeShort`.**
- [ ] **Step 4: Run the new spec, then the whole `feed-requisition` folder.** Expect PASS.
- [ ] **Step 5: Commit.** `feat(feed): the requestor can close a partly received requisition short`

### Task 5: Capacity and the "Still owed" list

**Files:**
- Modify: `apps/api/src/modules/inventory/feed-forecast/mill-capacity.service.ts`:
  - `approvedDemand` (line 89) and `consolidatedDemand` (line 125) add parts 2 and later that are not CANCELLED or RECEIVED, as demand on their own `production_date`;
  - `requestedKg` and `millApprovedKg` are the part's `scheduled_qty_kg`.
- Modify: `apps/api/src/modules/procurement/feed-requisition/feed-loading.service.ts`. Add `outstanding(tenantId: string, user: User)`.
- Modify: `feed-requisition.controller.ts`. Add `GET consolidations/outstanding`, with the same permission as `GET consolidations`, declared **before** `GET consolidations/:id`.
- Test: `apps/api/src/modules/inventory/feed-forecast/mill-capacity.rest-demand.spec.ts` and `apps/api/src/modules/procurement/feed-requisition/feed-loading.outstanding.spec.ts`

**Interfaces:**
- Produces: `FeedLoadingService.outstanding(...)` returns `Array<{ requisition_id; req_no; farm_code; silo_code; item_code; mill_approved_kg; sent_kg; outstanding_kg; first_production_date; open_part: { loading_sheet_id; loading_sheet_no; production_date; status } | null }>`.
  - It covers requisitions on a CONSOLIDATED sheet whose `document_status` is not `'RECEIVED'`, with `outstanding_kg` above 0.
  - Sorted by `first_production_date` ascending, then `req_no`.

- [ ] **Step 1: Write the failing tests:**
  - **"a scheduled part counts on its own day":** a part 2 of 1,000 KG on 2026-11-30 appears in `approvedDemand(..., '2026-11-30', '2026-11-30')` as 1,000 KG of that diet. A CANCELLED part does not appear.
  - **"oldest owed first":** two owed requisitions, first produced 2026-11-29 and 2026-11-28, come back in the order 28th, 29th.
  - **"closed requisitions drop off":** a short-closed requisition is not listed.
- [ ] **Step 2: Run them.** Expect FAIL.
- [ ] **Step 3: Implement.** The demand change joins `feed_loading_sheet` on `part_no > 1`.
- [ ] **Step 4: Run both specs, then `pnpm nx test api --skip-nx-cache -- --maxWorkers=2`.** Expect PASS.
- [ ] **Step 5: Commit.** `feat(feed): what is still owed counts in mill capacity and lists oldest first`

### Task 6: Web — Send the rest, Close (short), Still owed

**Files:**
- Modify: `apps/web/src/components/console/inventory/feed-loading-panel.tsx`:
  - a "Part n" label;
  - "Owed: X KG";
  - a **Send the rest** button on DISPATCHED or RECEIVED rows with `outstanding_kg > 0` and no open part. It opens a dialog with a production date (default: the farm's today) and sends `POST /feed-requisition/loading-sheets/:id/rest`.
- Modify: `apps/web/src/components/console/inventory/feed-requisition-detail.tsx`:
  - a **Close (short)** button when `fulfilment_status === 'PARTIALLY_RECEIVED'`, with a required reason, sending `POST /feed-requisition/:id/close-short`;
  - once closed, a line: "Closed short on <date>: <reason>".
- Modify: `apps/web/src/components/console/inventory/feed-consolidations-panel.tsx`. Add a **Still owed** table above the sheets, from `GET /feed-requisition/consolidations/outstanding`: Req No., Farm, Silo, Diet, Approved, Sent, Owed, Next load.
- Modify: `apps/web/src/utils/translations.ts` (`en` only).
- Test: `apps/web/specs/feed-loading-panel.spec.tsx`, `apps/web/specs/feed-requisition-detail.spec.tsx`, `apps/web/specs/feed-consolidations-panel.spec.tsx`

**Interfaces:**
- Consumes:
  - Task 3's `part_no` and `outstanding_kg`, and its route;
  - Task 4's route and the requisition view's `short_closed_at` and `short_close_reason`, which `readView` must return (add them in Task 4 if `readView` does not already pass every requisition column through);
  - Task 5's route.

- [ ] **Step 1: Write the failing specs:**
  - The loading panel shows "Send the rest" for a DISPATCHED part 1 with `outstanding_kg: 1000` and posts `{ productionDate }`. It hides the button while a DRAFT part 2 exists.
  - The detail shows "Close (short)" only when PARTIALLY_RECEIVED, and disables submit until a reason is typed.
  - The consolidations panel renders the Still owed rows in the order the API returns them.
- [ ] **Step 2: Run them.** `pnpm nx test web --skip-nx-cache -- --maxWorkers=2 --testPathPattern 'feed-(loading-panel|requisition-detail|consolidations-panel)'`. Expect FAIL.
- [ ] **Step 3: Implement.** Use the common `showToast` for results (decisions.md, 10 Oct).
- [ ] **Step 4: Run the specs, then the full web suite capped, then web lint.** Expect PASS, and no lint errors beyond the baseline.
- [ ] **Step 5: Commit.** `feat(feed): send the rest, close short and still owed on the feed screens`

### Task 7: Live verification and record

**Files:**
- Create: `docs/VERIFICATION-<date>-feed-send-rest-later.md`

- [ ] **Step 1: Set up the run.**
  - Build: `pnpm nx build api`, then from `apps/api` run `node --env-file-if-exists=.env dist/main.js`.
  - Grep `dist/main.js` for `scheduleRest`, `closeShort` and `uq_feed_loading_sheet_line_part`.
  - Snapshot `nf_cccshow` with `mysqldump --set-gtid-purged=OFF` and `CHECKSUM TABLE` of every table.
- [ ] **Step 2: Repeat the 26 Nov scenario** as `tenant.admin@cccshow.local`, reading MySQL after each call.
  - Set up: a 3,000 KG FEED000010 requisition to MDS-DS1, approved in MySQL (the Sunday gate). Consolidate, finalize, and add a BIN assignment for its production date. Release.
  - Day 1: ship, load and dispatch **2,000**, then receive 2,000.
  - Expect part 1 DISPATCHED then RECEIVED, `outstanding_kg` 1,000, and the requisition PARTIALLY_RECEIVED.
- [ ] **Step 3: Check the guard.** A shipment now must fail with 409 "Send the rest from the Loading screen first".
- [ ] **Step 4: Send the rest for the next day.**
  - Expect part 2 `LOAD-…-10000-2`, DRAFT, 1,000, and its BIN.
  - Expect it in `GET consolidations/outstanding`, and as 1,000 KG of demand in the Compare Report for that date.
  - Ship, load and dispatch 1,000. Expect a second MILL_DISPATCH alert where the alert rule is configured. Receive 1,000.
  - Expect the requisition RECEIVED, both parts RECEIVED, and the requisition gone from Still owed.
- [ ] **Step 5: Run the Close (short) path** on a second requisition.
  - Receive 2,000 of 3,000, then try Close with 1,000 shipped but not received. Expect a refusal.
  - Receive that 1,000 short (0), then close with a reason.
  - Expect the transfer short-closed, the requisition RECEIVED with the reason, and open parts CANCELLED.
  - Expect the Calculation to offer that silo and feed again.
- [ ] **Step 6: Undo.** Restore the snapshot and confirm every checksum matches. Write the verification doc: calls, responses, MySQL rows, what was not proven live, and the undo.
- [ ] **Step 7: Commit.** `docs: record live verification of sending the rest later`

## Open questions for the client (defaults used above)

1. **Who may Close (short):** the requestor and admins (default), or also the Mill Manager when the rest will never be produced?
2. **Time limit:** should an owed remainder close by itself after some days, or when the farm's next requisition for that silo is approved? Default: never.
3. **Ordering on the day:** does what is still owed go ahead of Diet Priority, or only within its own diet? Default: it is listed first, and the existing capacity allocation is unchanged.
