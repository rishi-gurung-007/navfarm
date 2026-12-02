# Logistics Phase 6: alerts (design, 2 Dec 2026)

Status: **draft for Rishi's approval.** Branch to be cut from `main` (`feat/logistics-phase6`).
Sources: `docs/superpowers/plans/2026-11-02-logistics.md` Phase 6 ("6 logistics alerts, dispatch email, WhatsApp
channel switched off"); the Phase 5 design; the feed alert code (`feed-alert.service.ts`, `alert-rule`).
Rishi, 2 Dec: these six alerts, in-app only, on the shared alert table.

## Intent

The people who run the trucks hear about a problem when it is raised, not when they happen to open the right screen:
a vehicle paper about to expire, a service coming due or overdue, a repair left open, a delivery nobody has signed
for, a trip that did not leave.

## Goals

Six alerts, each raised once and closed by itself when the cause clears:

| Event | Raised when | Closed when | Setting |
|---|---|---|---|
| `VEHICLE_DOC_EXPIRY` | an active vehicle paper expires within N days, or has expired | the paper is renewed (expiry moved out), made inactive, or its truck is inactive | rule threshold = N days |
| `SERVICE_DUE_SOON` | a service plan of a truck is "due soon" (within 500 km or 30 days, Phase 5) | it is no longer due soon (a service was recorded) or it became overdue | none |
| `SERVICE_OVERDUE` | a service plan of a truck is overdue (past due, within grace or not) | a service was recorded | none |
| `WORK_ORDER_LATE` | a work order is still Scheduled or In progress after its planned end | it is completed, cancelled, or rescheduled past today | none |
| `POD_OVERDUE` | a trip is Arrived and Logistics Settings' POD Reminder Hours have passed since arrival | proof of delivery is recorded, or the trip is cancelled | Logistics Settings |
| `TRIP_NOT_LEFT` | a Planned or Confirmed trip is N hours past its planned departure | the trip leaves (In transit) or is cancelled | rule threshold = N hours |

- Which company raises which alert, to whom, and at what priority is the company's own rule in the existing Alert
  Rules master (new events in its list). Same recipients model as feed alerts: role codes, admins see all.
- A "Run now" evaluation and a timed evaluation. The Alerts page lists them with the feed and batch alerts.

## Non-goals

Email, SMS and WhatsApp (the roadmap's "dispatch email" is deferred, Rishi 2 Dec; feed email was deferred 11 Oct);
re-notifying or escalating (rules for these events take frequency ONCE only); alerts for individual farms; the
Phase 7 reports; Business Central and GPS.

## Anti-goals

- No alert raised for a company that has not configured the rule (Rishi, 12 Oct: no default rules are created).
- The same problem never produces a second open alert, however often the job runs or however many API instances run it.
- One failing condition, company or tenant never stops the others, and an evaluation never fails a posting.
- Feed alerts behave exactly as today.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| 1 | Reuse the feed alert writer as it is | It is farm-based (farm required, lists and acknowledges by farm); vehicle papers, services and work orders have no farm |
| **2 (chosen, Rishi 2 Dec)** | **Share the table, the rules master and the Alerts page; give logistics its own small writer and evaluator** | `feed_alert.farm_id` becomes optional (additive); the feed writer, evaluator and lists are not rewritten |
| 3 | A separate logistics alert table, rules and page | Duplicates the inbox, rules and acknowledge; Rishi chose to keep them together |

The table keeps the name `feed_alert` (a misnomer now; renaming it is not worth the churn).

## Design

**Data (one additive migration, number after checking every branch journal; `0273` today).**
`feed_alert.farm_id` becomes nullable (the foreign key stays; existing rows are unchanged); an index
`(tenant_id, company_id, status)` for company-level lists. Logistics alerts have `farm_id` NULL. Feed lists filter by
farm, so they never see them; the Phase 6 list filters by company and by the six event types.

**Rules master.** `EVENT_TYPES` gains the six events; `TRIGGER_FOR_EVENT` maps them to `VEHICLE_DOCUMENT`,
`SERVICE_PLAN`, `SERVICE_PLAN`, `WORK_ORDER`, `TRIP`, `TRIP` (entity names fit the 20-character column); reference
`FIXED_VALUE`. For the six events only frequency `ONCE` is accepted (the others would promise behaviour that is not
built), and the validation message says so. A farm on such a rule is ignored. Events that need no number take 0.

**Facts and rules (pure).** `logistics-alert.rules.ts`: from the facts (papers, per-plan service status from
`MaintenanceChecksService.statusOfVehicles`, work orders, trips, settings) and the company's active rules, decide
`raise`, `resolve` and leave alone, as plain data. No database, no clock. Titles and messages name the truck, paper,
plan, work order or trip number and the dates, in `DD/MM/YY`.

**Writer.** `LogisticsAlertService` inserts alerts into `feed_alert` with `dedup_key = ruleId|subject` and
`active_key = dedup_key` while active, so the unique index keeps one open alert per rule and subject whatever runs
concurrently (a duplicate insert is ignored, as in the feed writer). Resolve sets status, `resolved_at` and reason
(`RECOVERED` when the cause cleared, `CLOSED` when the subject was cancelled or went away). `subject_id` is a truck,
paper, work order or trip id; a service alert's subject is the truck and its `dedup_key` carries the plan.
Timestamps follow the table's own convention (UTC); the page already knows feed stamps are UTC.

**Evaluation.** Per company: read the facts once, apply the rules, write. Called from (a) a timed job every 15
minutes over every active tenant, off unless `LOGISTICS_ALERTS_ENABLED=true` (the feed scheduler's pattern), and (b) a
"Run now" route. No claim table is needed: raising and resolving are idempotent.

**Reading.** `GET /logistics/alert` (company scope; the six events only; role visibility as feed alerts, admins see
all; a non-admin sees only alerts of their own company, and only those addressed to one of their roles), `POST /logistics/alert/evaluate`, `POST /logistics/alert/:id/acknowledge`. Permission: any of LOGISTICS
`TRIP`, `MAINTENANCE` or `VEHICLE` view. The module is imported by `app.module` only, like `LogisticsCostModule`,
to avoid the module cycle through stock transfer.

**Screen.** The Alerts page already merges batch and feed alerts into one list; logistics alerts are a third source
in the same list: a "Logistics" type filter, the truck or trip number in place of a farm, a link to the Work Orders
or Trips screen, and Acknowledge. Opening the page runs the evaluation, as it does for feed alerts. UI strings in the
`en` dictionary only.

## Constraints

Additive migration; base-currency rule not involved; `DD/MM/YY` dates; web lint no new errors; tests with
`--maxWorkers=2`; nx with `NX_WORKSPACE_ROOT_PATH` unset; backups before any migration on a database with data;
apply on one tenant at a time.

## My calls (for you to check)

1. The six alerts and their wording of "due soon" reuse Phase 5's thresholds (500 km / 30 days) rather than new ones.
2. `POD_OVERDUE` reads Logistics Settings' POD Reminder Hours (it exists for this); its rule's threshold is ignored.
3. `TRIP_NOT_LEFT` and `VEHICLE_DOC_EXPIRY` take their number from the rule (hours; days); a company sets 2 and 30.
4. A work order is "late" in Scheduled or In progress; a service-record work order (completed) is never late.
5. Trip alerts are company-level (a trip can touch several farms), not tied to one farm.
6. Rules for these events accept frequency ONCE only.
7. A truck, paper, plan or trip that is inactive, soft-deleted, closed or cancelled raises nothing, and closes its alert.
8. The table is not renamed; the feed writer is not changed beyond the optional farm.

## Done when

Tests pass **and**, through the running app and read back from MySQL on `nf_ccc`: each of the six rules raises one
alert for a truck, paper, plan, work order or trip in that state, a second evaluation raises nothing new, and each
closes when its cause clears; a company with no rule gets none; a user with a recipient role sees it and one without
does not; acknowledge stamps it; a feed alert still raises, lists and acknowledges as before; the Alerts page shows
logistics, feed and batch alerts together. Evidence in `docs/VERIFICATION-<date>-logistics-phase6.md`.

## Left to the builder

Route and file names, the exact message wording, the filter and link layout on the Alerts page, test structure.
