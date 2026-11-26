# Handoff — Feed: send the rest later (26 Nov 2026)

**Update, 26 Nov evening — read this first.** Tasks 1–7 are done (Task 5 `5abf3be`, Task 6 `a9a5140`, Task 7 `9dfcd0b`, record in
`docs/VERIFICATION-2026-11-26-feed-send-rest-later.md`). The final review found a multi-line-requisition defect and others, fixed in
`d78c966` (list in the ledger). The "Task 5: exactly where it stopped" section below is history. Left:
- live-check the fixes on nf_cccshow with a **two-line** requisition (the 26 Nov run used single-line ones);
- Rishi's ruling on review issues 6 (a receipt with variance leaves the requisition unclosable) and 7 (owed from kg_loaded vs shipped qty);
- push/merge only on Rishi's word.

**Start here.**
- **Branch:** `feat/feed-send-rest-later`, in the main checkout `/Users/nero/Desktop/navfarm`. Not pushed. Cut from `main` at `03608049`.
- **Plan:** `docs/superpowers/plans/2026-11-26-feed-send-rest-later.md`. Read it whole: it carries the decisions, the Global Constraints and the Review Focus.
- **Ledger:** `.superpowers/sdd/2026-11-26-feed-send-rest-later/progress.md`. It is git-ignored scratch. It holds each completed task and every ruling made so far.
- **Execution mode:** Native (superpowers:executing-plans). One fresh-context review of the whole branch at the end.

## What the feature is

When the Mill sends only part of a feed requisition's mill-approved quantity, it sends the rest later:
- on the **same requisition and transfer**;
- as a further shipment;
- on its own **loading sheet part** (`LOAD-<Req>-<Line>-2`, …).

The requisition closes when everything arrives, or when the requestor uses **Close (short)**. Parts count in Mill capacity on their own day. The Consolidation screen gets a **Still owed** list, oldest first.

This was agreed with Rishi on 26 Nov after a live run on `nf_cccshow`:
- REQ-MUL100-2026-00002 shipped 2,000 and then 1,000 on TR-000035.
- The second shipment had no loading sheet, and the dispatched sheet refused edits with a 409.
- The requisition went RECEIVED once all 3,000 had arrived.

## Status

| Task | State | Commit |
|---|---|---|
| 1 Migration 0267 + schema | **done**; applied to the 8 local tenants (`ccc, cccshow, devco, frtest, portatestnavfarm, system, tcdemo, triplec`, each at 265 migrations, checked) | `936ae11` |
| 2 Rules `feed-rest.rules.ts` | **done** | `7b95e6f` |
| 3 Send the rest API + shipment guard | **done**, feed-requisition folder 301/301 | `f6101ad` |
| 4 Close (short) API | **done**, folder 306/306 | `176732e` |
| 5 Capacity + Still owed | **code written, committed as WIP, the outstanding spec NOT yet seen green** | see `git log` (WIP commit) |
| 6 Web screens | not started | — |
| 7 Live verification on nf_cccshow | not started | — |
| Final whole-branch review | not started | — |

### Task 5: exactly where it stopped

Done and green:
- `MillCapacityService.restDemand(tenantId, companyIds | null, dates[] | {from,to}, farmIds?)` is in `apps/api/src/modules/inventory/feed-forecast/mill-capacity.service.ts`.
- `approvedDemand` and `consolidatedDemand` both add rest parts: `part_no > 1` and status not CANCELLED, counted on their own `production_date`.
- `mill-capacity.rest-demand.spec.ts` and the existing capacity specs passed: 24/24.

Written, not verified:
- `FeedConsolidationService.outstanding(tenantId, user)` in `feed-consolidation.service.ts`.
- Its spec is `feed-consolidation.outstanding.spec.ts`. The spec was seen RED (3 failing) before the code was written. The run after the code went in was cut off: the machine was swapping and Jest printed nothing.

**Next steps for Task 5:**
1. Run `cd apps/api && npx jest src/modules/procurement/feed-requisition/feed-consolidation.outstanding.spec.ts --maxWorkers=1`. Fix anything red.
   - One known wrinkle: in the spec's first test, row REQ-B has part 1 RECEIVED with 1,000 loaded of 3,000. `outstanding_kg` is computed as approved minus sent, so expect 2,000.
2. Add the route `GET feed-requisition/consolidations/outstanding`:
   - `@RequirePermission('PROCUREMENT','REQUISITION','view')`, like `GET consolidations`;
   - **declare it before `GET consolidations/:id`** in `feed-requisition.controller.ts`;
   - it calls `this.consolidations!.outstanding(tenantId, req.user)`.
3. Run the feed-requisition folder and `inventory/feed-forecast` with `--maxWorkers=2`, then the typecheck `cd apps/api && ../../node_modules/.bin/tsc --noEmit -p tsconfig.app.json`. Only the old `src/scripts/` errors are allowed.
4. Amend or squash the WIP commit into `feat(feed): what is still owed counts in mill capacity and lists oldest first`.
5. Ledger it with `…/executing-plans/scripts/task-done PLAN 5 176732ebfbe8b61656d75249319c2f830f55dbf2 -- bash -c "cd apps/api && npx jest src/modules/procurement/feed-requisition src/modules/inventory/feed-forecast --maxWorkers=2"`.

## Rulings made so far (also in the ledger)

- **Pre-flight.** Task 3's capacity check runs before Task 5 counts earlier parts. This was accepted as the build order.
- **Task 2: open-part message.** `LoadingPart` gained `loading_sheet_no`, and the open-part message reads "Part 2 (LOAD-…-2) is still open: dispatch it before scheduling more."
- **Task 2: check order.** `restProblem` checks closed, then open part, then nothing left, then date.
- **Task 3: where the guard lives.** It is `FeedLoadingService.assertCanShip`, called by `FeedRequisitionService.shipment` before `postShipment`. A requisition with no loading sheets yet is not refused.
- **Task 3: stronger link test.** The "links to the open part only" test also asserts that the open part was looked up. The plan's own assertion passed on the old code.
- **Task 4: audit dependency.** `AuditLogService` is appended as an `@Optional()` last constructor argument of `FeedRequisitionService`. It is a @Global module.
- **Task 4: transfer close.** `StockTransferService.close` scopes to either end of the transfer, so the destination-farm requestor can close.
- **Task 5: received parts count.** Rest parts count in capacity unless CANCELLED, including RECEIVED ones. The plan had said to exclude RECEIVED, but the Mill did produce that part on that day, and the Compare Report should show it.
- **Task 5: where `outstanding()` lives.** It is in `FeedConsolidationService`, not `FeedLoadingService`, because it needs the private `allowedFarmIds` scope helper the consolidation list uses.

## Things to know before continuing

- **Memory.** This 8 GB Mac swaps hard. Run Jest with `--maxWorkers=1` or `2`, never the full web and api suites together, and never `pkill`.
- **nx.** Unset `NX_WORKSPACE_ROOT_PATH` before nx commands.
- **API for live runs.**
  - Build with `pnpm nx build api`, then from `apps/api` run `node --env-file-if-exists=.env dist/main.js`. Do not use `nx serve`.
  - Grep `dist/main.js` for `scheduleRest`, `closeShort` and `restDemand` first.
  - Stop the server afterwards by the PID from `lsof -ti :2877`.
- **Live check, nf_cccshow (Task 7).**
  - Log in as `tenant.admin@cccshow.local` / `12345678`.
  - Headers: `x-active-company-id: 00000000-0000-0000-0000-000000000000`, `x-active-operational-area-id: 8c6b00ad-894f-4bcf-82d2-8cc2c6ff5b13`, and `x-active-farm-id` for MUL100 `b5f16d52-6b73-4233-8190-f4092bdc35ef` or POR100 `b7ec776a-9fb2-4efd-8568-3fcd9d203714`.
  - The 26 Nov recipe:
    - a manual feed requisition, `POST /feed-requisition`, 3,000 KG FEED000010 to silo MDS-DS1 `c1df3013-a80a-454d-8e2f-2ae0ea321ba2`, delivery 2026-11-27;
    - **approve it in MySQL** (`status='APPROVED', approval_status='APPROVED'`), because submit only works on a Sunday after a posted count;
    - `POST /feed-requisition/consolidations` with `millApprovedQtyKg`, then `/consolidations/:id/finalize`;
    - `POST /bin-diet-assignment` for FEED000010 at MUBIN-DRYSOW on the production date (assignments are per date);
    - `POST /feed-requisition/:id/release`;
    - `/shipments`, then `PUT /loading-sheets/:id {compartmentNo, kgLoaded}`, `/dispatch`, and `/receipts` as MUL100.
  - BIN MUBIN-DRYSOW already holds 6,400 KG.
  - **Snapshot and restore.**
    - Before writing, take `mysqldump --set-gtid-purged=OFF --single-transaction --routines --triggers --databases nf_cccshow` and `CHECKSUM TABLE` of all tables.
    - Afterwards, restore the dump and diff the checksums.
    - The 26 Nov snapshots predate 0267, so take a new one.
- **Out of scope, found on 26 Nov.**
  - Mill Production Output cannot post. `mill-output.service.ts:311` writes `MILL_OUTPUT`, and `assertInventoryMovement` (Arun's `764d38eb`, 28 Oct) rejects it.
  - FEED000007 has no Diet No. or BIN assignment, and setting a Diet No. was refused with "must be 1 or less".
  - Report these; don't fix them on this branch.
- **Before merging:** this is a feature branch for Rishi. Commit freely on it, but push or merge to `main` only when Rishi says so. Re-check every open branch's migration journal: 0267 is free as of 26 Nov.
