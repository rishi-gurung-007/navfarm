# Logistics Phase 4 (trip costs, voucher approval, posting, close) — live verification, 1 Dec 2026

Driven through the running API (built from `feat/logistics-phase4` at `d324691a`, local tenant `ccc`, database
`nf_ccc` only) with curl, and read back from local MySQL. No browser. Rishi approved writing into `nf_ccc` with no
backup (dev only). Not a test-suite result.

## Test suites (run one after the other, `--maxWorkers=2`, nothing else heavy running)
| Suite | Command | Result |
|---|---|---|
| API | `pnpm nx test api --skip-nx-cache -- --maxWorkers=2` | **414 suites, 5444 tests, all passed** |
| Web | `pnpm nx test web --skip-nx-cache -- --maxWorkers=2` | 188 suites, 1568 tests: **1 failed**, 1567 passed |

The one web failure is not logistics and not this branch: `specs/date-format-uniformity.spec.ts` › "no form uses the
browser's own date input" names `src/components/console/inventory/feed-loading-panel.tsx` (`type="date"` at line
756). That file is not changed on this branch (`git diff main...HEAD` is empty for it); its last commits are
`d78c9668` / `a9a5140a` (feed send-the-rest, 26 Nov). Left alone.

## Migration
- `pnpm nx run api:db-reconcile-tenant-migrations -- --tenant ccc` (read-only):
  `[ccc] nf_ccc: 268 recorded, 1 missing: 0271_logistics_costs` — only 0271, only ccc.
- Then, on its own: `pnpm nx run api:db-reconcile-tenant-migrations -- --tenant ccc --apply`:
  `0271_logistics_costs: applied and recorded`.
- Read back: `nf_ccc.__drizzle_migrations` 269 rows; `logistics_trip.costs_submitted_at` and `cost_variance_reason`
  present; `expense_document.trip_id` and index `idx_expense_document_trip (tenant_id, trip_id)` present; `ACCOUNTANT`
  has `LOGISTICS / COST_APPROVAL` view+approve. `nf_triplec` and `nf_devco` still at 268 (untouched).

## API process
`pnpm nx build api --skip-nx-cache`, then `node --env-file-if-exists=.env dist/main.js` from `apps/api` (no watcher).
`apps/api/dist/main.js` built 12:44 contains `submit-costs`; the start log mapped
`POST /logistics/freight-rate/:id/submit`, `POST /logistics/trip/:id/submit-costs`,
`PUT /logistics/voucher/:expenseId/resubmit`. `GET /api/v1/health` 200. Stopped at the end (port 2877 free).

## Who acted
| Login | Type | Role | Notes |
|---|---|---|---|
| `tenant.admin@ccc.com` | TENANT_ADMIN | — | planner/submitter; also the admin who tried to give both approvals |
| `company.admin@ccc.com` | COMPANY_ADMIN | Accountant | GL account create / deactivate / restore |
| `ver.finance@ccc.com` (new) | OPERATIONAL_ADMIN | Accountant | **Finance**; non-admin, so the grant is what lets it decide |
| `ver.hof.porta@ccc.com` (new) | STANDARD_USER, farm PORTA | `VER_HEAD_OF_FARM` (new: LOGISTICS/HOF_APPROVAL view+approve) | **Head of Farm** |
| `ver.prodapprover@ccc.com` (new) | STANDARD_USER, farm PORTA | `VER_PROD_APPROVER` (new: PRODUCTION/APPROVAL view+approve only) | the wrong kind of approver |

All three users, both roles and the assignments were made through the app's own API (`POST /user`, `POST /role/create`,
`POST /role/permissions/:roleId`, `POST /role/assign`), each with the Piggery operational area.

**What the Finance login needed:** an operational-area assignment and the `x-active-operational-area-id` header.
Without the header: `400 "Select an operational area first."`. No farm assignment was needed (OPERATIONAL_ADMIN is
not farm-bound). The Head of Farm is farm-bound (PORTA) and also sends the area header.

## Setup written through the API
- Freight expense account: there was none, so `5110 Freight Expense (VER)` (EXPENSE) was created by `POST /gl-account`.
- Logistics Settings (`PUT /logistics/setting/:id`): freight expense = `5110`, paid-from = `1100 Cash at Bank (DEMO)`.
  Read back from `logistics_setting`. Cost Variance % stayed 10.
- Base currency: `company_master.base_currency_id` → `currency_master.iso_code` = USD (already set; titles read "USD").

## Live paths
### Freight rate approval
| Check | Result |
|---|---|
| Submit the DRAFT rate (Demo Feed Supplier, VER-R1, 2.50 / KM) | PENDING; `approval_request` LOGISTICS_FREIGHT_RATE `RATE-5FD9A074`, company-level (farm and area NULL) |
| Production-only approver approves it | `404 "Approval request not found."` (a company-level request is outside a farm-bound user's scope); nothing written |
| Finance lists the inbox | rate request listed; counts 200 |
| Finance approves | request APPROVED by VER Finance; `logistics_freight_rate.approval_status` APPROVED |
| Second rate (TRIP 999, Jan 2027): submit, submit again | second submit `400 "Only a draft freight rate can be submitted …; this one is pending."` |
| Edit it while PENDING | `409 "This freight rate is waiting for approval and cannot be edited. …"` |
| Finance rejects it | request REJECTED, rate REJECTED |
| Edit the rejected rate | back to DRAFT (rate 997) |

### Two-farm trip to RETURNED with a priced estimate
| Check | Result |
|---|---|
| TOs `TR-000105` (MST1 → PST1 / PORTA, 300 KG) and `TR-000106` (PST1 → MST1 / GRASMERE, 100 KG), FEED000009 | DRAFT |
| Plan `TRP-000011` with both TOs and the carrier | **estimate 300.00** (120 km × 2.50, the approved rate), FREIGHT estimate line; farm shares PORTA 75 % (225.00), GRASMERE 25 % (75.00) |
| Assign VER-T01 + VER Test Driver | PLANNED, capacity 1.30 %, estimate kept 300.00 |
| Add a cost while PLANNED | `400 "Costs can be recorded only from IN_TRANSIT to RETURNED; this trip is PLANNED."` |
| Confirm (`HQ-VER-P4`, the route goes to Colcom), ship both, receive both, POD | IN_TRANSIT → ARRIVED → POD_RECEIVED |
| Cost lines: amount `"1.005"` | `400 "Amount must be a number above zero, with at most two decimal places."` |
| Add FUEL 550, TOLL 200, WAITING 75, FREIGHT 200; edit FUEL to 600; remove WAITING | actual 1000.00, variance +233.33 % against limit 10 |
| Submit while POD_RECEIVED | `400 "Costs can be submitted only once the trip has RETURNED; this trip is POD_RECEIVED."` |
| Move to RETURNED; move to CLOSED by hand | RETURNED; CLOSED refused `"Submit the trip's costs to close it."` |

### Claim rolled back when submit is refused after it (review ⚠️, Task 4)
Both refusals below are raised after the conditional update that sets `costs_submitted_at`:
| Check | Result |
|---|---|
| Submit with no variance reason | `400 "The actual cost is 233.33% over the estimate, past the 10% limit; give the reason."` |
| Submit with a reason while both accounts were still unset | `400 "Set the freight expense account and the paid-from account in Logistics Settings before submitting costs."` |
| MySQL after each | `costs_submitted_at` **NULL**, `cost_variance_reason` NULL, **0** `expense_document` rows for the trip, **0** voucher requests; view `locked:false` |

### Submit for close pressed twice (two concurrent curl calls)
One `201`, the other `400 "This trip's costs are submitted and locked."`. **One set of vouchers**:
`EXP000005` PORTA 750.00 and `EXP000006` GRASMERE 250.00 (75/25 of 1000.00), both SUBMITTED, `amount` stored negative,
accounts 5110 / 1100, `trip_id` set; two LOGISTICS_VOUCHER requests, company-level, cost impact 750 / 250. Trip stays
RETURNED with the reason stored. A later cost line: `400 "This trip's costs are submitted and locked."`

### Withdraw from Approvals, then resubmit (review ⚠️, Task 5)
| Check | Result |
|---|---|
| `DELETE /approval/:id` on PORTA's pending request (tenant admin) | `"Request withdrawn."`; request soft-deleted (status left PENDING, `deleted_at` set) |
| Voucher and view | `EXP000005` **REJECTED**; costs view `rejection_reason: "Withdrawn"`, `waiting_for: null` |
| Resubmit a SUBMITTED voucher (`EXP000006`) | `400 "Only a rejected voucher can be corrected and submitted again; EXP000006 is submitted."` |
| Resubmit `EXP000005` (750.00, remarks) | SUBMITTED, new Finance request, `waiting_for: FINANCE` |

### Finance rejection, correction to exactly 500.00, and a final approval that cannot post (review ⚠️, Task 5)
| Check | Result |
|---|---|
| Finance rejects `EXP000006` with a reason | request REJECTED with the reason; voucher REJECTED; view shows the reason |
| Resubmit at **500.00** | voucher SUBMITTED, amount −500.0000, new Finance request (cost impact 500) |
| Deactivate `5110` (`PUT /gl-account/:id {is_active:false}`), Finance approves | `400 "Balance account '5110' is inactive and cannot be posted to."` |
| MySQL after the refusal | request **PENDING** (decided_by NULL), voucher **SUBMITTED**, `journal_id` NULL; `journal_header` 81365 / `journal_line` 162730 before and after; no journal for EXP000006 |
| Restore `5110` (`is_active:true`), Finance approves again | APPROVED; **one approval at exactly 500.00** — no Head of Farm request; voucher POSTED, journal `JE-089510`; trip still RETURNED (PORTA open) |

### Over 500: Finance then Head of Farm, refusals, rejection and the close
| Check | Result |
|---|---|
| Finance approves `EXP000005` (750.00) | Finance request APPROVED; **LOGISTICS_VOUCHER_HOF** request raised with `farm_id` PORTA, area NULL; voucher stays SUBMITTED, view `waiting_for: HEAD_OF_FARM` |
| Production-only approver (PORTA) opens it | `GET` 200 (visible on its farm); approve and reject both `403 "You do not have permission to approve this logistics request."` |
| Finance (no HOF grant) approves the HOF request | `403` same message |
| After those three | HOF request still PENDING, voucher SUBMITTED, no journal for EXP000005 |
| Head of Farm inbox | lists only `LOGISTICS_VOUCHER_HOF EXP000005`; counts PENDING 1 |
| Head of Farm rejects with a reason | HOF request REJECTED; voucher REJECTED; view shows the HoF's reason |
| Resubmit (750.00, new remarks); **tenant admin** approves the Finance step | APPROVED; new HOF request |
| The same tenant admin approves the HOF step | `403 "You gave the Finance approval on this voucher; the Head of Farm approval must come from someone else."`; nothing written |
| Head of Farm approves | APPROVED; voucher POSTED, journal `JE-089511`; **trip CLOSED**, `closed_at` 12:49:45 |
| After close: cancel / add cost / submit | `"This trip is closed and locked."` / `"…this trip is CLOSED."` / `"…this trip is CLOSED."` |
| Expense Vouchers list (`GET /expense-documents/expense`) | EXP000006 and EXP000005 listed POSTED with `trip_id` and their journal numbers |

The Approvals page (`approvals-page-shell.tsx`) posts to `/approval/:id/approve` and `/approval/:id/reject` with
`{ remarks }` / `{ rejection_reason }`, the same routes and bodies used above, so approve and reject of all three
logistics doc types went through the routes the web page uses. The page itself was not opened.

## MySQL read-back (after the run)
`logistics_freight_rate`
| rate | basis | rate | valid | status |
|---|---|---|---|---|
| 5fd9a074… | KM | 2.5000 | 2026-11-01 – 2026-12-31 | APPROVED (by VER Finance) |
| f092df29… | TRIP | 997.0000 | 2027-01-01 – 2027-01-31 | DRAFT (rejected, then edited) |

`logistics_trip` `TRP-000011`: CLOSED, estimated_cost 300.00, load 400.00 KG, HQ `HQ-VER-P4`, departed 12:47:47,
arrived/POD 12:47:55, returned 12:48:14, `costs_submitted_at` 2026-12-01 **07:18:30** (UTC, see below),
`cost_variance_reason` "Fuel price rise and toll on detour", closed 12:49:45.

`logistics_trip_cost` (trip 000011)
| type | amount | estimate | remarks | deleted |
|---|---|---|---|---|
| FREIGHT | 300.00 | 1 | Freight estimate from the approved rate. | 07:17:40 (replaced at assign) |
| FREIGHT | 300.00 | 1 | Freight estimate from the approved rate. | — |
| WAITING | 75.00 | 0 | — | 07:18:05 (removed) |
| TOLL | 200.00 | 0 | — | — |
| FUEL | 600.00 | 0 | diesel, corrected | — |
| FREIGHT | 200.00 | 0 | — | — |

`expense_document` (trip 000011)
| no | type | status | amount | farm | posting | expense / paid-from | journal | remarks |
|---|---|---|---|---|---|---|---|---|
| EXP000005 | EXPENSE | POSTED | −750.0000 | PORTA | 2026-12-01 | 5110 / 1100 | JE-089511 | Toll receipt attached; route detour approved by dispatcher |
| EXP000006 | EXPENSE | POSTED | −500.0000 | GRASMERE | 2026-12-01 | 5110 / 1100 | JE-089510 | Corrected to the waybill share |

`approval_request` (LOGISTICS_*), in order
| doc type | doc no | status | farm | cost | requested by | decided by | reason | deleted |
|---|---|---|---|---|---|---|---|---|
| FREIGHT_RATE | RATE-5FD9A074 | APPROVED | — | — | Tenant Admin | VER Finance | — | — |
| FREIGHT_RATE | RATE-F092DF29 | REJECTED | — | — | Tenant Admin | VER Finance | Rejected by authorizer. | — |
| VOUCHER | EXP000006 | REJECTED | — | 250 | Tenant Admin | VER Finance | VER: Grasmere share should be 500.00 per the waybill | — |
| VOUCHER | EXP000005 | PENDING | — | 750 | Tenant Admin | — | — | 12:48:39 (withdrawn) |
| VOUCHER | EXP000005 | APPROVED | — | 750 | Tenant Admin | VER Finance | — | — |
| VOUCHER | EXP000006 | APPROVED | — | 500 | Tenant Admin | VER Finance | — | — |
| VOUCHER_HOF | EXP000005 | REJECTED | PORTA | 750 | VER Finance | VER HoF Porta | VER HoF: toll not on the agreed route | — |
| VOUCHER | EXP000005 | APPROVED | — | 750 | Tenant Admin | Tenant Admin | — | — |
| VOUCHER_HOF | EXP000005 | APPROVED | PORTA | 750 | Tenant Admin | VER HoF Porta | — | — |

`journal_header`
| journal | posting | source | doc | status | debit | credit | posted by |
|---|---|---|---|---|---|---|---|
| JE-089510 | 2026-12-01 | EXPENSE | EXP000006 | POSTED | 500.0000 | 500.0000 | VER Finance |
| JE-089511 | 2026-12-01 | EXPENSE | EXP000005 | POSTED | 750.0000 | 750.0000 | VER HoF Porta |

`journal_line`
| journal | line | account | cost centre | debit | credit |
|---|---|---|---|---|---|
| JE-089510 | 1 | 5110 Freight Expense (VER) | NULL | 500.0000 | 0 |
| JE-089510 | 2 | 1100 Cash at Bank (DEMO) | NULL | 0 | 500.0000 |
| JE-089511 | 1 | 5110 Freight Expense (VER) | NULL | 750.0000 | 0 |
| JE-089511 | 2 | 1100 Cash at Bank (DEMO) | NULL | 0 | 750.0000 |

Only these two journals exist for EXP000005/6. Audit rows for the run: expense_document CREATE 2, POST 2, REJECT 2,
STATUS_CHANGE 1 (withdraw), UPDATE 3 (resubmits); logistics_freight_rate APPROVE 1, REJECT 1, STATUS_CHANGE 2, UPDATE 2,
CREATE 2; logistics_trip CREATE 1, ASSIGN 1, STATUS_CHANGE 6, UPDATE 1 (submit); logistics_trip_cost CREATE 4, UPDATE 1, DELETE 1.

## Findings (for the controller; no product code changed)
1. *(Fixed for vouchers in `4a7d0536`, see below; freight rates unchanged.)* **A logistics request can be rejected with no reason.** `POST /approval/:id/reject` with `{}` on the second rate's
   request returned 201 and stored `rejection_reason` "Rejected by authorizer." (engine default, `approval.service.ts`
   line 543, from Aug/Sep). The Approvals page sends `rejection_reason: rejectReason || undefined`, so the screen can
   do the same. The design says rejection is "at either step, with a reason". Same for vouchers (not repeated live).
2. *(Fixed in `4a7d0536`, see below.)* **`costs_submitted_at` is UTC, every other stamp is local.** Read back 07:18:30 against returned 12:48:14 and
   closed 12:49:45 (IST). Already a deferred minor (Task 4); now visible in MySQL. Journal `posted_at` is also UTC
   (07:19:08 / 07:19:45) — that comes from the journal service, not this branch.
3. **Corrected voucher amounts no longer sum to the trip's actual.** After the Grasmere correction the vouchers total
   1250.00 while the costs view still says actual 1000.00. The design allows correcting the amount; whether the trip
   should show the posted total too is Rishi's call.
4. A withdrawn voucher request keeps `status = PENDING` with `deleted_at` set (soft delete, as the ledger ruling says);
   anyone reading `approval_request` directly by status sees a "PENDING" row for EXP000005. Inbox and view handle it.

## Not proven
- **A trip with no actual costs closing at submit** — needs a second trip to RETURNED; unit-tested only.
- **Cost centre on the journal** — no farm in `nf_ccc` has a `cost_center_id`, so the journal lines carry NULL; the
  "when the farm has one" branch was not exercised.
- **Claim rollback after a voucher was already written** (a refusal inside the per-farm loop) — the two refusals proven
  come before any voucher insert; a later one was not forced.
- **No base currency** refusal (submit for close, rate submit) — not driven, to leave `company_master` alone.
- **A Head of Farm of another farm** cannot see or decide PORTA's HOF request — only one HoF user existed.
- **Two final approvals on one trip at once** (lock order, trip closes exactly once) — the two vouchers were approved
  minutes apart.
- **Withdraw by a non-admin submitter** — withdraw needs PRODUCTION/APPROVAL delete; only the tenant admin was used.
- **The web screens** (trip costs panel, Approvals page, Freight Rates submit action) — not opened; their routes and
  bodies were driven by curl as listed above.
- A production-only approver deciding a **company-level** request reaches a 404 from scope, not the handler's 403; the
  handler's 403 was proven on the farm-bound HOF request.

## Restored
- `5110 Freight Expense (VER)` made inactive for the failed-post check and set **active** again (read back `is_active 1`).
- Nothing else was changed temporarily. Logistics Settings accounts were left set (5110 / 1100) on purpose.

## Data left in `nf_ccc`
- Migration 0271 applied (269 recorded).
- `TRP-000011` CLOSED; TR-000105 (300 KG MST1 → PST1, lot LOT-2026-06-17-FEED000009) and TR-000106 (100 KG PST1 → MST1,
  lot LOT-2026-05-24-FEED000009) RECEIVED; EXP000005 / EXP000006 POSTED with JE-089511 / JE-089510 (1250.00 to 5110
  from 1100).
- Freight rate 5fd9a074 APPROVED; rate f092df29 (TRIP 997, Jan 2027) DRAFT.
- GL account `5110 Freight Expense (VER)`; Logistics Settings freight expense 5110, paid-from 1100.
- Users `ver.finance@ccc.com`, `ver.hof.porta@ccc.com`, `ver.prodapprover@ccc.com` (tenant's usual test password),
  roles `VER_HEAD_OF_FARM` and `VER_PROD_APPROVER`, all active — remove or keep as Rishi prefers.

## Final fixes re-checked, with the screens (1 Dec, about 14:00, `4f1a4327`)
Final fix commits `4a7d0536`, `353fae29`, `4f1a4327` read through again: nothing found. API rebuilt from this commit,
web on `next dev`, signed in as `tenant.admin@ccc.com`; `nf_ccc` only. Two new trips were driven to RETURNED by API.

| Check | Where | Result |
|---|---|---|
| Submit for close, no cost lines | screen, `TRP-000012` | dialog "No costs recorded — this closes the trip."; Cancel wrote nothing; confirm closed it, 0 vouchers |
| Submit for close, 700.00 cost | screen, `TRP-000013` | variance reason required; dialog about locking and vouchers; `EXP000007` "Waiting: Finance", Vouchers total 700.00 |
| `costs_submitted_at` | MySQL | local time (14:00:49, 14:01:23), matching `closed_at` |
| Reject a voucher with no reason | screen + curl | button disabled with spaces only; API `400 "A rejection reason is required."` for `{}` and spaces; request stayed PENDING |
| Same admin gives both approvals | Approvals screen | Finance then Head of Farm accepted; `EXP000007` POSTED, `JE-089516` 700.00 / 700.00; trip CLOSED |
| Save an approved rate unchanged | Freight Rates screen | stays APPROVED |
| Approved rate: same values / changed value; rejected rate: same values | API | APPROVED / DRAFT / DRAFT |
| Vouchers total after a correction | screen, `TRP-000011` | Actual 1,000.00, Vouchers total 1,250.00 |
| Trip vouchers listed | Expense Voucher screen | `EXP000005`-`000007` POSTED |

No browser console errors on the Trips and Expense Voucher pages (the two checked).

Tests, run one after the other with `--maxWorkers=2`: API 414 suites / 5450 tests passed. Web 189 suites / 1576
tests, 1 failed: `date-format-uniformity.spec.ts` (`feed-loading-panel.tsx`, not changed on this branch).

Still not proven: cost centre on the journal, no-base-currency refusal, another farm's Head of Farm, two final
approvals at once, withdraw by a non-admin, a non-admin refused at the second step after these fixes (unit tests
only), and the Freight Rates "Submit for approval" button on screen.

Data added to `nf_ccc`: `TRP-000012`, `TRP-000013` (CLOSED), `TR-000107`, `TR-000108` (RECEIVED, 10 KG each),
`EXP000007` with `JE-089516`. Rate `f092df29` was put through approve and reject and left DRAFT at 997.
