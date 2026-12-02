# Logistics Phase 6 (alerts): live verification, 2 Dec 2026

Branch `feat/logistics-phase6`, HEAD `9b5f523a` plus this file. Local tenant `ccc` (`nf_ccc`) only. API built from `dist` (`dist/main.js` contains `logistics-alert`), run on :2877, driven with curl as `company.admin@ccc.com`, then read back in MySQL. The Alerts page was opened in the browser pane against the same API.

Rishi's word, 2 Dec: no backup needed (dev), apply 0273, start Task 7. Nothing was pushed or merged. No other tenant was touched.

## Tests and typecheck

| Run | Result |
|---|---|
| Full API (`--maxWorkers=2`, cache skipped) | 423 suites, 5732 tests pass |
| Full web (same) | 191 suites, 1627 tests pass |
| Typecheck api, web (CI typechecks 4 projects; only these two re-run after the review fixes) | clean |
| Web lint | not re-run after the review fixes (implementer's run: 103 before and after) |

## Migration

`db-reconcile-tenant-migrations --tenant ccc` read-only: `270 recorded, 1 missing: 0273_logistics_alerts`. Then `--apply` on its own: `0273_logistics_alerts: applied and recorded`. `feed_alert.farm_id` is now `YES` (nullable) in MySQL.

## Build and boot

`pnpm nx build api` clean; `grep -c logistics-alert dist/main.js` = 1. Health 200. Log maps `GET /logistics/alert`, `POST /logistics/alert/evaluate`, `POST /logistics/alert/:id/acknowledge`.

## What was driven

1. **No rule, nothing raised.** `POST /logistics/alert/evaluate` with no logistics rule: `{companies:0, failed:[]}`; `feed_alert` rows with `farm_id` NULL: 0.
2. **Six rules created through `POST /alert-rule`** (LOG-DOC 30 days, LOG-TRIP 2 hours, the other four 0; role `MANAGER`, `IN_APP`, `ONCE`, `WARNING`). A first attempt with `HIGH` was refused (400, not a valid priority); nothing was created by it.
3. **First evaluation on the existing data** raised three: paper VER-T01 expiring 31/12/26, trip TRP-000010 not left, trip TRP-000005 proof of delivery overdue. The expired papers of the three inactive trucks raised nothing. A second evaluation added no rows.
4. **Work order and service.** WO-000005 created through `POST /logistics/work-order` (planned end 01/12/26): raised. Truck VER-T01 odometer set 50,540 to 60,400 (SQL): "VER 10k Service overdue" raised. Set to 59,800: the overdue alert resolved `RECOVERED` and "due soon" raised. All six events have now been seen to raise.
5. **Clearing each cause** (paper renewed, odometer back, trip departure moved, TRP-000005 set to POD_RECEIVED, WO-000005 cancelled through `POST .../cancel`), two evaluations: every alert resolved, `active_key` NULL; the cancelled work order `CLOSED`, the others `RECOVERED`.
6. **Original data restored** (see below); the next evaluation re-raised the three (paper, two trips) so the page had something to show.
7. **Acknowledge:** `POST /logistics/alert/:id/acknowledge` stamped `acknowledged_by` and `acknowledged_at`; an unknown id gave 404 "Alert not found."
8. **Feed still works:** `GET /feed-alert/scope` returned 38 rows, none farm-less; `POST /feed-alert/evaluate-scope` evaluated 8 farms with no failures. Feed rows with a farm went 101 to 108 from that feed evaluation.
9. **Alerts page** (browser, `company.admin@ccc.com`): Type filter offers All, Batch performance, Feed, Logistics; 48 rows; the three logistics rows sit among the feed rows with their subject links ("Open trip", "Open vehicle document"); the acknowledged one shows "Acknowledged", the others "Open" with an Acknowledge button; no warning notice.

## `feed_alert` rows, logistics (farm NULL), read from MySQL

```
subject_type      status   resolved_reason  title                                        code
VEHICLE_DOCUMENT  RESOLVED RECOVERED        VER-T01: INSURANCE expires 31/12/26          LOG-DOC
TRIP              RESOLVED RECOVERED        TRP-000010: Not left, planned 18/11/26 12:16 LOG-TRIP
TRIP              RESOLVED RECOVERED        TRP-000005: Proof of delivery overdue        LOG-POD
WORK_ORDER        RESOLVED CLOSED           WO-000005: Work order late since 01/12/26    LOG-WO-LATE
VEHICLE           RESOLVED RECOVERED        VER-T01: VER 10k Service overdue             LOG-SVC-OVER
VEHICLE           RESOLVED RECOVERED        VER-T01: VER 10k Service due soon            LOG-SVC-SOON
VEHICLE_DOCUMENT  ACTIVE   -                VER-T01: INSURANCE expires 31/12/26          LOG-DOC
TRIP              ACTIVE   -                TRP-000010: Not left, planned 18/11/26 12:16 LOG-TRIP
TRIP              ACTIVE   -                TRP-000005: Proof of delivery overdue        LOG-POD
```

## Test data left in `nf_ccc`

- Six alert rules `LOG-DOC`, `LOG-SVC-SOON`, `LOG-SVC-OVER`, `LOG-WO-LATE`, `LOG-POD`, `LOG-TRIP` (company 0000…0).
- Work order WO-000005, cancelled.
- The nine logistics alerts above (three ACTIVE, one of them acknowledged).
- Restored to what they were: VER-T01 odometer 50,540; paper `fb782eab…` expiry 2026-12-31; TRP-000010 planned departure 2026-11-18 12:16:00, status PLANNED; TRP-000005 status ARRIVED.

## Not proven

- **A non-admin with a matching recipient role.** No role in `nf_ccc` holds a LOGISTICS view grant, so the two operational users tried (`ver.hof.porta`, `area.admin`) got 403 from the guard. The role-visibility rules are covered by unit tests only; proving them live needs a role, user and grants created, which was not asked for.
- **A concurrent evaluation** (the unique `active_key` race) against real MySQL.
- **The timed job.** `LOGISTICS_ALERTS_ENABLED` was not turned on; only "Run now" (`/evaluate`) was exercised.
- **A cancelled trip closing as `CLOSED`.** Cancelled work order proven live; trips were cleared by changing planned departure and status, not by cancelling.
- **The login-less 400 path:** a restricted user with no operational area gets 400 "Select an operational area first." from the logistics list (same as the feed list); the Alerts page notice keys on 403 only.
- **Other tenants and the test servers** still lack 0273. Apply it everywhere before turning the flag on anywhere (a tenant without it would warn every 15 minutes).
- The page was checked with a 403-free admin only; "no notice for a user without logistics access" is covered by the web spec, not the browser.
