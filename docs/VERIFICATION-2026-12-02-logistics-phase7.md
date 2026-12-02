# Logistics Phase 7 (reports): live verification, 2 Dec 2026

Branch `feat/logistics-phase7`, HEAD `5059068a` plus this file. Local tenant `ccc` (`nf_ccc`) only. API built from `dist` (`pnpm nx build api`, `dist/main.js` holds all six `LOGISTICS_*` report keys), run on :2877, driven with curl as `company.admin@ccc.com` and `ver.hof.porta@ccc.com`, and every figure read back with a separately written MySQL query. The six report pages were opened in the browser pane (web on :3002) against the same API.

The feature is read-only: no migration, no insert, no update. Nothing was written to any database. Nothing was pushed or merged. Both servers were stopped afterwards (swap was at 3.4 of 5 GB).

## Tests, typecheck, lint

| Run                                                   | Result                                                           |
| ----------------------------------------------------- | ---------------------------------------------------------------- |
| Full API (`--maxWorkers=2`, cache skipped, run alone) | 431 suites, 5873 tests pass                                      |
| Full web (same)                                       | 199 suites, 1709 tests pass                                      |
| Typecheck api, web (`--parallel=1`, cache skipped)    | clean                                                            |
| Web lint, cache skipped                               | 103 errors, 1680 warnings; baseline before this phase 103 errors |

## Build and boot

`pnpm nx build api` clean (`NX_WORKSPACE_ROOT_PATH` unset). Health 200. The log maps all six `GET /reports/logistics/*` routes.

## Side by side: report against MySQL

Range 2026-11-01 to 2026-12-31 (61 days), company `Triple C`, base currency USD. SQL is read-only against `nf_ccc`.

### Trip Register

| Figure          | Report           | MySQL                                                                     |
| --------------- | ---------------- | ------------------------------------------------------------------------- |
| Rows            | 16 (8 cancelled) | 16 trips (CANCELLED 8, CLOSED 4, RETURNED 2, ARRIVED 1, PLANNED 1)        |
| Trips in totals | 8                | 8 non-cancelled                                                           |
| Estimated cost  | 900.00           | 3 estimate lines of 300 (TRP-000011, 12, 13), deleted duplicates excluded |
| Actual cost     | 1,700.00         | TRP-000011 200+600+200 (deleted WAITING 75 excluded) + TRP-000013 700     |

### Estimate vs Actual

| Figure                      | Report         | MySQL                                                                            |
| --------------------------- | -------------- | -------------------------------------------------------------------------------- |
| Estimated (trips with both) | 600            | TRP-000011 + TRP-000013                                                          |
| Actual                      | 1,700          | 1,000 + 700                                                                      |
| Variance / %                | 1,100 / 183.33 | 1,100 / 600                                                                      |
| Variance limit              | 10 %           | `logistics_setting.cost_variance_pct` = 10.00                                    |
| Left out                    | 6              | 8 trips minus the 2 with both figures (TRP-000012 has an estimate but no actual) |

### Cost per Farm

| Figure               | Report                          | MySQL                                                                                                     |
| -------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Grasmere Farm Norton | 500.00, 2 trips, 3,100 kg       | voucher TRP-000011 500 (POSTED); line weights 100 (TRP-000011, 25 %) + 3,000 (TRP-000010)                 |
| Porta Farm           | 1,450.00, 7 trips, 440 kg       | vouchers 750 (TRP-000011) + 700 (TRP-000013); weights 300+100+10x4; one batch-transfer line has no weight |
| Total                | 1,950.00, 8 trips, 3,540 kg     | 1,950; 8 distinct trips (TRP-000011 is split over two farms)                                              |
| Cost types, Grasmere | Freight 100, Fuel 300, Toll 100 | 500 spread 20/60/20 over TRP-000011's lines 200/600/200                                                   |
| Left out             | 1                               | the batch-transfer line with a null weight                                                                |

**This total (1,950) differs from the Trip Register's actual cost (1,700) by 250.** Cause, read from MySQL: TRP-000011's two vouchers total 1,250, but its cost lines now total 1,000. A submitted trip is read from its vouchers (what Finance sees), as the spec says; TRP-000013 agrees (700 = 700). See finding 2.

### Vehicle Utilisation

| Figure              | Report | MySQL                                                                              |
| ------------------- | ------ | ---------------------------------------------------------------------------------- |
| Trips               | 6      | 6 departed, not cancelled, active truck (VER-T01)                                  |
| Km                  | 720    | 6 x route VER-R1 120 km                                                            |
| Days on road        | 3      | distinct departure days 12 Nov, 1 Dec, 2 Dec                                       |
| Days in maintenance | 1      | WO-000002 and WO-000003 both 1 Dec; WO-000001 no start date, WO-000004/5 cancelled |
| Utilisation         | 4.92 % | 3 / 61                                                                             |

### Maintenance Due

At `withinDays=30` and 60: no rows, all totals 0. At 120: one row, VER-T01 "VER 10k Service", state OK, due km 60,300, km left 9,760, due 2027-03-01, 89 days left.
MySQL: last completed service WO-000003, 1 Dec 2026 at 50,300 km; plan every 10,000 km / 90 days; 1 Dec + 90 days = 1 Mar 2027; odometer 50,540 (60,300 - 50,540 = 9,760).

### Document Expiry

One row: VER-T01 Insurance, 31/12/26, 29 days left (MySQL: `datediff` 29). The two expired papers (VER-T02, VER-T03, expired 12 Nov) and the two far-off ones (2027) belong to inactive trucks and are excluded. `withinDays=29` lists it, `withinDays=0` does not.

## Range and filter behaviour

| Call                                             | Result                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| `from` after `to`                                | 400                                                                  |
| `from=nope`                                      | 400                                                                  |
| `withinDays=400` / `-1`                          | 400 / 400                                                            |
| A range with no trips (2020-01-01 to 02)         | 200, empty report, totals zero/null                                  |
| Trip Register 12/11 to 12/11                     | TRP-000001 (left 12 Nov 19:25, planned 13 Nov): in                   |
| Trip Register 01/11 to 11/11, and 13/11 to 13/11 | 0 rows (placed by actual departure, not planned)                     |
| Trip Register 02/12 to 02/12 and 09/12 to 09/12  | TRP-000016 (left 2 Dec, planned 9 Dec): in the first, not the second |
| Trip Register 05/12 to 05/12                     | cancelled TRP-000015 listed, trips total 0                           |

## Permissions

`ver.hof.porta@ccc.com` (farm-bound Head of Farm, no REPORTS grant): without an operational area header every report returns 400 "Select an operational area first." (the farm-scope rule); with `x-active-operational-area-id` set to his Piggery area, all six return 403. A call with no token is stopped by the tenant middleware (400, "x-tenant-id header is missing") before reaching the report, as on any other route.

## Browser (company.admin@ccc.com, `localhost:3002`)

Each report was opened, generated for 01/11/26 to 31/12/26 (the two due reports with the default 30 days), and its text read. No `NaN`, `null`, or `undefined` text on any page; missing facts show N/A. Every report call returned 200.

| Page                | On screen                                                                                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trip Register       | totals strip 8 / 900.00 USD / 1,700.00 USD with "Totals exclude cancelled trips"; 16 rows; Charts: trips by status (8, 4, 2, 1, 1), actual cost per trip (1,000 and 700), trips per truck |
| Vehicle Utilisation | 6 / 720 / 3 / 1; one row 4.92 %; Charts: km per truck, utilisation per truck, road vs maintenance                                                                                         |
| Estimate vs Actual  | 600.00 / 1,700.00 / 1,100.00 USD, 183 %, limit 10 %; 6 trips left out noted; Charts: estimate vs actual per trip, variance % with dashed lines at the limit                               |
| Cost per Farm       | 1,950.00 USD, 8 trips, 3,540 kg; bold "Farm total" rows; left-out note 1; Charts: cost per farm (500, 1,450), cost by type (Freight 950, Fuel 750, Toll 250)                              |
| Maintenance Due     | "Nothing matches these filters."                                                                                                                                                          |
| Document Expiry     | VER-T01, Insurance, 31/12/26, 29 days                                                                                                                                                     |

The browser console showed one React error, "Each child in a list should have a unique key prop ... `ClientSegmentRoot`", once per page load. It also appears on `/alerts`, which has no report on it, and every list in the report panel and charts carries a key, so it belongs to the existing app shell and is not from this phase.

## Findings

1. **Estimate vs Actual says "Within limit" on rows with no variance.** For a trip with no estimate or no actual cost (variance N/A, 6 of the 8 rows), the Against Limit column shows "Within limit", which claims a check that was never made. `over_threshold` is false for them. Fixed afterwards in `5fd6ff7b` (see below).
2. **Cost per Farm does not say that submitted trips come from vouchers.** Its hint line explains draft figures only. A reader comparing it with the Trip Register's actual cost (1,950 against 1,700 here) has nothing on screen to explain the gap. The spec says the hint line should let a reader tell. Fixed afterwards in `5fd6ff7b` (see below).
3. **A rejected or withdrawn voucher drops that farm's part** of a submitted trip until it is resubmitted (accepted ruling, Task 6).

## Not proven

- **Export Excel.** Not clicked: it downloads a file. The cell and Excel values are covered by the web specs.
- **A trip departing at 23:59.** No such trip exists in `nf_ccc`; the nearest was 19:25. The range test is a date comparison on the departure day.
- **A trip over two farms with both vouchers rejected, a draft split, a clipped trip.** The demo data has no draft trip with costs and no trip running past the end of a range; those are covered by unit tests only. TRP-000011 (split 75/25 over two farms, both vouchers POSTED) was exercised live.
- **A rejected voucher.** None exists in `nf_ccc`.
- **A user who holds a REPORTS key.** No role in `nf_ccc` holds the six keys, so the allowed path was driven as the company admin; the farm-scope behaviour of a restricted user who holds a key is by unit test only.
- **A company with no base currency or no logistics settings.** `nf_ccc` has both; covered by unit tests.
- **Other tenants and the test servers.** Not touched (no migration in this phase).

## Follow-up: findings 1 and 2 fixed (`5fd6ff7b`)

- **Finding 1.** Estimate vs Actual shows N/A in the Against Limit column (empty in Excel) on a row with no variance; a known variance still reads "Within limit" or "Over limit". Test first (failed with "Within limit" where N/A was expected), then fixed.
- **Finding 2.** The Cost per Farm note under the totals now says that, once a trip's costs are submitted, the report shows the vouchers Finance has, so its total can differ from the Trip Register's actual cost if the cost lines changed after submitting. Test first (the note had no mention of vouchers), then fixed.
- Re-run after the fix: the two specs and the report, nav and role specs (11 suites, 99 tests), web typecheck clean, web lint 103 errors (baseline), prettier clean on the touched files.
- **Not re-checked in a running app.** Both are wording changes pinned by the specs above; the servers were not started again.

## Follow-up: final review fixes (two of ten findings)

The final whole-branch review reported ten findings; two were fixed at Rishi's word.

- **Trip Register, Trips per truck chart.** It counted cancelled trips (on `nf_ccc` it would have drawn VER-T01 as 11 trips and an N/A bar of 4, against 6 departed trips and the page's own total of 8). It now leaves out cancelled trips, as the totals do. Test first.
- **Vehicle Utilisation and trips that left before the range.** A trip placed in the range only by its departure day added no road days when it left before From and was back inside. The service now reads the trips on the road at some time in the range (`date(actual_departure) <= to` and `date(greatest(coalesce(returned_at, actual_arrival, actual_departure), actual_departure)) >= from`); the metrics count a trip and its km only when it departed inside the range, and count road days wherever they fall in it. The page note says so. Tests first (4 failing).
- **Read against MySQL (no API start, read-only).** On `nf_ccc`, range 1 Nov to 31 Dec, the new condition returns the same six VER-T01 trips as before, so the figures in the table above do not change. Synthetic rows, range 1 to 31 Dec: left 28 Nov back 3 Dec is in; left 28 Nov back 30 Nov is out; left 28 Nov still out (no end) is out; left 2 Jan is out; left 29 Dec back 5 Jan is in; a trip with a return date before its departure is in (it counts its start day). The demo data has no trip that left before a range and ran into it, so that case is proven by the synthetic rows and unit tests, not by a real trip.
- Re-run: API logistics group (31 suites, 788 tests), web report, nav and role specs (11 suites, 101 tests), typecheck api and web, web lint 103 errors (baseline). The API server was not started again and the pages were not re-opened.
- **Open findings, not fixed:** farm-restricted users and the report keys; trips of inactive trucks missing from Vehicle Utilisation; vouchers waiting for approval counted in Cost per Farm; no company selected giving an empty report; no cap on the date range; the 100-year probe for left-out papers; the service specs not running the SQL.
- **Not a defect, withdrawn:** a failed Generate or Regenerate clears the report on screen and shows the error toast. The final review listed this as open, but Monthly Ops does exactly the same (`monthly-ops-panel.tsx`) and `logistics-report-panel.spec.tsx` pins it; the spec's "a changed filter keeps the old report" is about filters, not failed requests. Left as is at Rishi's word.
