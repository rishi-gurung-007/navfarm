# Logistics Phase 5 (vehicle maintenance) — live verification, 1 Dec 2026

Driven through the running API (`apps/api/dist/main.js` built from `feat/logistics-phase5` at `c9e1c286`, local tenant
`ccc`, database `nf_ccc` only) with HTTP calls, and read back from local MySQL. No browser. Rishi approved the test data:
VER-T01 home farm PORTA, maintenance account 5020, small test transfer orders shipped and received.

## Before the live run (earlier the same day, same commit; not re-run for this part)
- API 419 suites / 5632 tests passed; web 190 suites / 1604 tests passed; CI typecheck (4 projects) passed.
- `nf_ccc` backed up to `exports/nf_ccc-before-0272-2026-12-01.sql.gz`, then migrated: only
  `0272_logistics_maintenance`, only `nf_ccc` (270 recorded).
- `ver.finance@ccc.com` (no override permission): `override-service` on TRP-000010 → 403, nothing written.

## Baseline
No work orders. VER-T01: no home farm, no odometer. Maintenance expense account unset. One plan, "VER 10k Service"
(10 000 km / 90 days), `NOT_RECORDED`. `journal_header` 81372, `journal_line` 162744, `expense_document` 7,
`approval_request` 28, last transfer TR-000108.

## Setup through the API (tenant.admin@ccc.com)
- Logistics Settings: maintenance expense account = `5020 Overhead Expense` (paid-from stays `1100`).
- VER-T01: home farm = PORTA FARM.
- Record last service WO-000001: 2026-08-01, 40 000 km. Status → `OVERDUE`, due 50 000 km / 2026-10-30,
  32 days over, beyond grace (grace 0).

## Results
| Check | Result |
|---|---|
| WO-000002 booked today, no plan, started | `IN_PROGRESS`; truck `IN_MAINTENANCE`; find-vehicle on TRP-000010 no longer lists it as eligible |
| Complete dated 2026-12-02 | 400 "The completion cannot be dated in the future." |
| Complete, 420.00, 50 000 km | COMPLETED; truck AVAILABLE, odometer 50 000; EXP000008 SUBMITTED, waiting for FINANCE |
| Complete it again | 400 "Only a work order in progress can be completed; WO-000002 is COMPLETED." |
| VER Finance approves | POSTED, JE-089517; one approval, no Head of Farm request |
| TR-000109 (10 KG FEED000009, MST1 → PST1), trip TRP-000014: find vehicle | VER-T01 excluded, `overridable: true`, "VER 10k Service overdue by 32 days." |
| Assign before override | 400, same reason |
| Override without a reason | 400 "A reason is required to override an overdue service." |
| Override, assign, confirm (HQ-VER-P5) | CONFIRMED; override truck, reason, user and time stored |
| Ship (SH-2026-0093), receive (RC-2026-0093), POD | IN_TRANSIT → ARRIVED → POD_RECEIVED |
| Move to RETURNED twice at once | one 201, one 400 "The trip is already RETURNED."; odometer 50 000 → 50 240 (120 km × 2), once |
| TR-000110, trip TRP-000015 (05/12): assign | 400 "VER 10k Service overdue by 240 km." — trip A's override did not carry over; override then assign: PLANNED |
| Book a work order on 05/12; later edit one onto 05–06/12 | both 400 "VER-T01 is on trip TRP-000015 from 05/12/26 to 05/12/26. …" |
| WO-000003 booked 10–11/12 with the plan, edited (title, end 12/12, remarks), started | edit stored; `IN_PROGRESS` |
| Confirm TRP-000015 | 400 "VER-T01: In maintenance (WO-000003)."; trip stays PLANNED, no HQ ref stored |
| Complete WO-000003, 750.00, 50 300 km | COMPLETED; EXP000009 SUBMITTED, waiting for FINANCE |
| VER Finance approves | voucher stays SUBMITTED, no journal; `LOGISTICS_VOUCHER_HOF` raised for PORTA |
| VER Finance approves the HOF step | 403 "You do not have permission to approve this logistics request." |
| VER Head of Farm Porta approves | POSTED, JE-089520 |
| Service status afterwards | `OK`, due 60 300 km / 2027-03-01; truck AVAILABLE, 50 300 |

## MySQL read-back
`logistics_work_order`: WO-000001 service record, COMPLETED, 2026-08-01, 40 000 km, no cost. WO-000002 COMPLETED,
50 000.0 km, cost 420.00. WO-000003 COMPLETED, 50 300.0 km, cost 750.00.

| Journal | Source | Lines | Amount |
|---|---|---|---|
| JE-089517 | EXPENSE EXP000008 | Dr 5020 Overhead Expense / Cr 1100 Cash at Bank (DEMO) | 420.00 |
| JE-089520 | EXPENSE EXP000009 | Dr 5020 Overhead Expense / Cr 1100 Cash at Bank (DEMO) | 750.00 |
| JE-089518 | STOCK_TRANSFER SH-2026-0093 | balanced (lines not read) | 3.8090 |
| JE-089519 | STOCK_TRANSFER RC-2026-0093 | balanced (lines not read) | 3.8090 |

`journal_header` 81372 → 81376, `journal_line` 162744 → 162752, `expense_document` 7 → 9, `approval_request` 28 → 31.
`approval_request`: EXP000008 one APPROVED (VER Finance); EXP000009 APPROVED by VER Finance, then HOF APPROVED
(VER Head of Farm Porta). Audit rows for these trips and work orders: trip CREATE 2, ASSIGN 2, SERVICE_OVERRIDE 2,
STATUS_CHANGE 5, CANCEL 1; work order CREATE 3, STATUS_CHANGE 4, UPDATE 1.

## Left in nf_ccc
Settings account 5020; VER-T01 home farm PORTA, odometer 50 300; WO-000001..000003; EXP000008/9 and their journals;
TR-000109 POSTED (10 KG moved MST1 → PST1) with TRP-000014 left RETURNED, no trip costs submitted; TRP-000015
CANCELLED after the checks (so it does not hold the truck on 05/12); TR-000110 DRAFT, never shipped. TRP-000010 untouched.

## Observations (no product code changed)
- A plan overdue by both km and days reports only the km ("overdue by 240 km." while status also shows 32 days over).
- `logistics_work_order.updated_at` is stored in UTC while `created_at`, `started_at` and `completed_at` are local.

## Not proven
- The web screens (no browser opened).
- Override by a non-admin who holds `MAINTENANCE_OVERRIDE` (no `nf_ccc` role holds it; the successful overrides were
  by the tenant admin). Maintenance actions by a non-admin role.
- Voucher rejection and resubmit on a work order, including the corrected cost written back to the work order.
- Cost-0 completion; cancelling a scheduled or running work order; completion refusals for a missing home farm,
  account or base currency; two people booking, starting or assigning one truck at once (the rollback and race checks
  are the implementer's scratch-database runs, not repeated here).
- Km grace, "due soon", and overdue by km beyond a km grace.

## After the final review: four fixes (same day)
1. A trip does not leave (by hand or by shipment) while its truck has a work order in progress. Only a running order
   stops departure; bookings and overdue service are judged up to Confirm. This goes beyond the design, which names
   Confirm; Rishi approved it.
2. Booking or changing a work order refuses a service plan that is not the truck's.
3. The forms' pickers come from `GET /logistics/work-order/form-options` (MAINTENANCE view); a refusal is shown.
4. The vehicle form sends the odometer on edit only when it was changed.

Tests after the fixes: API 419 suites / 5642 tests and web 191 suites / 1610 tests passed; typecheck (4 projects)
passed after a type error in a new test was fixed (that spec was then re-run: 50 passed). Web lint: 103 errors before
and after; warnings 1627 → 1628.

Live, API rebuilt, `nf_ccc`, calls that write no business data: `form-options` 200 (VER-T01, "VER 10k Service", no
service workshops); booking VER-LV02 with VER-T01's plan → 400 "VER 10k Service is not a service plan of VER-LV02.";
work-order count and last update unchanged.

## Departure check, proven live (2 Dec, API built from `8dcc9ac0`, `nf_ccc`)
| Step | Result |
|---|---|
| TR-000111 (10 KG FEED000009, MST1 → PST1), trip TRP-000016 on 09/12, VER-T01 assigned, confirmed (HQ-VER-P5C) | CONFIRMED |
| WO-000004 booked 20–21/12 (no overlap with the trip), started | IN_PROGRESS; truck IN_MAINTENANCE |
| Move the trip to IN_TRANSIT by hand | 400 "VER-T01: In maintenance (WO-000004)." |
| Ship TR-000111 (shipment) | 400, same message |
| MySQL after both | trip CONFIRMED, no departure time; TR-000111 DRAFT; no shipment row; `journal_header` 81376 before and after |
| Cancel WO-000004 | CANCELLED; truck AVAILABLE |
| Ship TR-000111 | 201 SH-2026-0094; trip IN_TRANSIT |
| Receive, POD, RETURNED | trip RETURNED, TR-000111 POSTED; odometer 50 300 → 50 540 (120 km × 2); journals JE-089521 (shipment) and JE-089522 (receipt), 3.8090 each |

Left in `nf_ccc`: WO-000004 CANCELLED, TRP-000016 RETURNED (no costs submitted), TR-000111 POSTED, VER-T01 at 50 540 km;
10 KG more moved MST1 → PST1.

**Still not proven live:** the screens, a Maintenance-only non-admin using the pickers, and the vehicle form's odometer
behaviour in a browser.

## 2 Dec: other local databases, and the screens in a browser
**Migration 0272 on the other local tenants.** Backups first (`exports/nf_<tenant>-before-0272-2026-12-02.sql.gz`, each
checked: "Dump completed"). Then one command per tenant with `--tenant <code> --apply`, each read back: `cccshow`,
`devco`, `frtest`, `portatestnavfarm`, `system`, `tcdemo`, `triplec` → "0272_logistics_maintenance: applied and
recorded". A read-only run afterwards lists all eight registered tenants (with `ccc`) as complete. In each: the
`logistics_work_order` table, the 5 new columns, the 3 indexes, and the `logistics_work_order_company_fk` foreign key.
The unregistered scratch and test databases (`nf_integration_*`, `nf_killsheet*`, `nf_uat*`, ...) were left alone.
The test servers were not touched.

**Browser, as `tenant.admin@ccc.com` (local web on :3002, API from `dist` at `main`).**
- Work Orders: the list shows WO-000001..000004 with status, dates, downtime, cost and voucher state; the detail of
  WO-000003 shows times, odometer 50,300 km, cost and EXP000009 Posted with JE-089520; Service status shows VER-T01
  "Now 50,540 km", VER 10k Service due 60,300 km / 01/03/27, OK.
- New work order: the truck list is filled from `form-options`; the plan list is empty until a truck is chosen, then
  offers only that truck's plan.
- Trips: TRP-000014 shows "Overdue service overridden for VER-T01 by Tenant Administrator, 01/12/26 18:14: ...".
- Vehicle form (master data, Piggery area): opened VER-T01's edit form; changed the odometer in the database to
  50,545 (as if a trip had returned); saved a remarks change from the stale form → remarks saved, **odometer stayed
  50,545**. Then restored odometer 50,540 and remarks NULL by SQL.

**Not done:** a Maintenance-only non-admin user in the browser. Creating the test role and user was blocked by the
auto-mode check (account creation was not asked for); nothing was created. Covered by the unit test only.
