# Highveld Pork Producers: full piggery showcase on tenant `example`

Decided by Rishi, 3 Dec 2026: build the whole application's demo data on the logistics showcase tenant (`example`,
database `nf_example`, "Highveld Pork Producers"), keeping everything already there.

- **Farms:** Green Valley stays the central feed store. Hillside is the breeding unit (sows, farrowing, weaners).
  Riverside grows and finishes to sale.
- **Herd:** about 120 sows.
- **History:** played forward from 1 Jun 2026 to yesterday.
- **Names:** Highveld's own. No Triple C farms, houses, breeds' figures or sheets.

## Why not the existing pipeline as it is

`db-seed-triplec-showcase` rebuilds a tenant from nothing (`--recreate` drops the database) and loads Triple C's
submitted sheets (MULTIPLIER, PORTA). Run on `example` it would destroy the logistics work and put the client's
own data under a made-up company. The pipeline's _machinery_ is sound and reused. Only its data and its
tenant-provisioning steps change.

## Approach

1. **Highveld data files**, in the shapes the MULTIPLIER files already use (`apps/api/src/scripts/lib/`):
   - `highveld-location-seed-data.ts`: sheds and pens under HILLSIDE FARM (service, gestation, farrowing, weaner
     houses) and RIVERSIDE FARM (grower, finisher houses), plus silos.
   - `highveld-item-seed-data.ts`: feed by stage (the three bagged feeds already there, plus creep, weaner, lactation
     and gestation), medicines, vaccines, semen.
   - `highveld-lifecycle-seed-data.ts`: stage standards (days, feed per head per day, target weights, mortality),
     from generic industry figures and marked DEMO. Triple C's own figures are not used.
   - `highveld-animal-seed-data.ts`: about 120 sows, 6 boars and replacement gilts, with parities and last-service
     dates spread so services, farrowings and weanings fall in every week.
2. **A Highveld mode for `seed-triplec.ts`** (an existing-tenant switch):
   - Skip `ensureTenant`, `ensureCompany`, `ensureUsers`, `ensureSeries`, `clearStarterMasters` and all of PORTA.
     The tenant, company, users and copied masters already exist, and clearing the starter masters would delete
     UOMs the items use.
   - Log in as the named Highveld users.
   - Run the remaining steps: locations, stages, breeds, feed sources, items, GL accounts and mappings, activities,
     resources, reasons, reporting periods, lifecycle, KPIs, feed standards, herd, batches.
   - Every master goes through the API.
3. **Make `seed-triplec-history.ts` read its layout instead of hard-coding it.** That covers SERVICE_SHED,
   STAGE_HOUSE, HOUSES, the admin login and START. The Triple C layout stays the default, so the `ccc` showcase
   behaves exactly as before. Run Highveld with START 2026-06-01. Weaner cohorts move from Hillside to Riverside
   by batch transfer, which can go on a truck (Phase 2 livestock trips).
4. **Remaining screens:** a Highveld version of what `seed-triplec-pages.ts` and `seed-triplec-activity.ts` fill
   (customers and sales, diseases and treatments, alert rules, feed forecast inputs, GM budget, KPI targets).
   Each is written through the API where an endpoint exists.
5. **Verify:**
   - Log in as each user and open every main screen.
   - Read MySQL: herd counts, batches, posted days, WIP and journals balanced.
   - Re-run the six logistics reports and confirm the November figures are unchanged.
   - Update `docs/EXAMPLE-TENANT.md`.

## Progress

### Stage 1, masters: done 3 Dec 2026 (branch `feat/highveld-showcase-seed`)

- **Separate script, not a mode in `seed-triplec.ts`.** `apps/api/src/scripts/seed-highveld.ts` and
  `lib/highveld-seed-data.ts` were written apart from the Triple C seed, because the Triple C seed's functions share
  module state and Triple C constants, and changing them risked the `ccc` rebuild. `seed-triplec.ts` is untouched.
- **Company copies of the templates.** A company workspace only reads its own masters, so a lifecycle cannot point at
  the tenant templates signup left: species PIG, breeds TN70 and Tempo, and the 8 platform stages. The company got its
  own through the API, with the same codes and flow. The tenant templates are unchanged.
- **Created through the API as Chipo Ndlovu:**
  - 11 company stages (the platform 8 plus WEANER → GROWER → FINISHER) and breeds TN70 and TEMPO.
  - 19 houses: 13 at Hillside, 6 at Riverside.
  - 15 items (3 feeds, 4 medicines, 2 vaccines, AI semen, 5 living assets) and 2 categories (Vaccines, Breeding
    Supplies).
  - 7 resources, the 60-activity catalogue (no endpoint, so the shared seeder writes it), 12 reporting periods
    (Apr 2026–Mar 2027, each ending on its month's last Saturday as the app requires) and 14 KPI metrics.
  - 14 TN70 lifecycle bands with 26 KPI targets.
- **Checks:**
  - Read back from MySQL and listed through the API as Chipo. The lifecycle list shows one record per stage, with
    its later bands as feed lines, by design.
  - A second run creates nothing.
- **Feed is all bagged, from the farm stores.** No silos were made: the forecast falls back to the farm store.
- **ADG:** stored in g/day, as the form labels it. ccc stores kg in that column.
- **Backup:** `exports/nf_example-before-highveld-stage1-2026-12-03.sql.gz`.
- **Run it:**
  `HIGHVELD_PASSWORD=<test password> node --env-file-if-exists=.env --import tsx src/scripts/seed-highveld.ts --apply`
  from `apps/api`, with the API running.

### Stage 2, opening herd: done 3 Dec 2026 (reworked during stage 3)

- **Placed on 1 Jun 2026:**
  - 136 TN70 females (120 sows, 16 gilts) and 3 Tempo boars, registered and bought in on posted goods receipts.
  - 1,206 weaners, growers and finishers in nine counted batches.
- **Intake first.** Every bought-in animal is registered into one quarantine batch (`HV-OPEN-INTAKE`). Each group is
  then moved by batch transfer into its stage batch, and the intake batch is closed.
  - A batch's carrying value comes only from what arrives by transfer.
  - With animals put straight into a gestation or lactation batch, that batch has nothing on its ledger, and the app
    refuses its feed ("no carrying value ... its mature herd cannot be opened").
- **Boars:** three Tempo boars (HVB1001–003) in their own batch at the Insemination stage, as ccc keeps its boars. The
  app has no boar stage. Semen comes from their collections.
- **Semen item:** HV-AI-TEMPO is marked as the semen item, which a collection needs.

### Stage 3, history 1 Jun – 2 Dec 2026: done 3 Dec 2026

- **Engine:** `seed-triplec-history.ts` reads its farm from `lib/history-layouts.ts`.
  - `HISTORY_LAYOUT=highveld` plays Highveld. Triple C is the default and keeps exactly its old values.
  - The ccc showcase was not re-run here: the safety check refused a planner run against ccc.
- **Run:**

  ```
  HISTORY_LAYOUT=highveld TRIPLEC_TENANT_CODE=example TRIPLEC_EMAIL_DOMAIN=highveldpork.co.zw \
    node --env-file-if-exists=.env ../../node_modules/ts-node/dist/bin.js --transpile-only \
    --project tsconfig.scripts.json src/scripts/seed-triplec-history.ts --apply
  ```

  Run from `apps/api`. It takes about 2 hours. `SIM_END` stops it early.

- **Highveld layout:**
  - Feed is bought into the Green Valley store and sent on to the farm stores, 10 t at a time.
  - A weaner cohort forms every fortnight. It moves to Riverside's grower houses on day 49 from weaning (a cross-farm
    batch transfer into a new batch, since a batch's shed stays on its farm), to finisher on day 98, and is sold on
    day 147.
  - The boars are collected Monday and Thursday (30 doses), and each AI service names the newest lot still in date.
- **Engine changes the current app needed** (all off for Triple C unless noted):
  - Semen collections, with semen lots on AI services.
  - The seller's services of sows bought in pregnant or nursing are recorded on 1 June as natural matings with a
    Highveld boar. The sow moves to Insemination and back, a second apart, because the movement log orders a day's
    moves by `created_at`.
  - Company rows win over tenant templates with the same code. Mortality reasons are the company's own when it has
    them. A refused feed draw buys into the warehouse the refusal names. These three apply to every layout and change
    nothing on ccc, whose codes and reasons are unique.
- **Result:**

  |                   | Figure                                                                       |
  | ----------------- | ---------------------------------------------------------------------------- |
  | Entries           | 61,154                                                                       |
  | Batch-days posted | 10,029                                                                       |
  | Failures          | 2 (one creep-feed rollback on 1 Jun; that day posted on the retry)           |
  | Services          | 309: 199 AI, every one naming one of 53 semen lots; 110 seller's; 18 repeats |
  | Litters           | 178, 15.1 born alive on average                                              |
  | Piglets weaned    | 2,008                                                                        |
  | Batches sold      | 11                                                                           |
  | Batches           | 55 active (every one locked through 2 Dec), 181 closed                       |
  | Journals          | 28,473, all balanced                                                         |

- **Checks:**
  - Through the API as Chipo: the same animals, services and litters as MySQL.
  - The logistics trip register is unchanged: 18 trips, 4,818.50 actual.
  - Green Valley's feed balances are unchanged.
- **Backups:**
  - `exports/nf_example-before-highveld-stage3-2026-12-03.sql.gz` (herd placed, no history).
  - `exports/nf_example-after-highveld-stage3-2026-12-03.sql.gz`.

### Stage 4, planning and health inputs: done 3 Dec 2026

`seed-highveld.ts --stage4` runs only these steps, as Chipo Ndlovu, and a second run adds nothing (checked).
Backup from before: `exports/nf_example-before-highveld-stage4-2026-12-03.sql.gz`.

- **GM budget 2026-27:** 300 lines, 10 metrics for each of the 3 farms and each period from 2026-06 to 2027-03
  (the dashboard shows All farms only when every farm has a line). Riverside sells 270 pigs per 4 weeks at
  118 kg live and 2.10 a kg, with cost of sales at 65%. Hillside and Green Valley carry only their overheads.
  Averaged metrics carry one company target on every farm: CDM 90 kg, 1,790 a tonne, margin 35%,
  2,600 kg sold a sow a year. Figures are scaled to each period's length.
- **Customers:** Sable Ridge Abattoir (Pvt) Ltd and Msasa Butchery and Deli (invented).
- **Diseases:** PRRS, ASF, enzootic pneumonia, erysipelas and MMA.
- **Alert rules:** requisition deadline, diet change coming up, batch with no next feed row. The two silo rules
  are left out because Highveld has no silos.
- **Treatments:** 30, dated from the herd's own records:
  - a parvovirus and erysipelas booster on 25 Nov for the 21 sows due 3–23 Dec
  - oxytocin for 4 slow farrowings
  - amoxicillin for 2 MMA cases
  - the 3 boars dewormed on 1 Dec

  Recording a treatment takes no stock.

- **Feed forecast:** inputs were already in place (company feed settings from the logistics build, feed per head
  from the lifecycle). Runs saved for Hillside and Riverside as of 3 Dec. Riverside's grower meal runs out on 7 Dec.
- **KPI targets:** already in the lifecycle bands from stage 1; nothing added.

**Checked as each user**, through the API with the Piggery area chosen (19 screens):

- Farai and Chipo open every piggery screen (Monthly Ops since the fix below).
- Tatenda (Accountant) opens batches, feed forecast, customers, alerts and journals.
- Blessing (Logistics Manager) opens only the trip register.
- Kudzai (Head of Farm, Hillside) was refused every piggery screen (fixed below).

**Monthly Ops, fixed 3 Dec:** it found no fiscal year. The accounting months from the logistics build were
tenant-wide (`company_id` NULL), and the report reads only the company's own months. `--stage4` now adds the
company's months through the app: April 2026 to April 2027, with a new fiscal year each April. Nothing else reads
accounting months, so postings are unaffected, and the 13 tenant-wide months are left in place. Hillside's report
for 2026-27 matches the farrowing records month by month. Riverside's report has no rows, because it has no sows.
Backup from before: `exports/nf_example-before-accounting-months-2026-12-03.sql.gz`.

**Kudzai's piggery access, added 3 Dec:** `--stage4` now saves the Head of Farm role with Hillside's
day-to-day piggery work (`HV_HEAD_OF_FARM_GRANTS`, 17 permissions) and keeps the logistics second approval it was
made for. Only Kudzai holds the role. His user's farm keeps him to Hillside: 40 of the 58 batches, Hillside's 100
budget lines, only Hillside on the GM dashboard, and Riverside's forecast and reports refused. He still cannot open
customers, alert rules, journals or the logistics reports. Backup from before:
`exports/nf_example-before-kudzai-piggery-2026-12-03.sql.gz`.

**Kill sheets, added 3 Dec:** `--stage4` now builds a Sable Ridge Abattoir kill sheet and product summary for
each of the 11 finisher batches sold (`lib/highveld-kill-sheets.ts`), uploads them through the app's preview and
confirms them. The workbooks follow the parser's layout and the profile of the client's real Porta sheet: grades A
and B, sex M/F, one carcass every 28 seconds, Porker / Baconer / Heavy Baconer / Trimmings by carcass weight, priced so
a pig fetches about its booked sale. Each sheet is seeded by its batch number, so a rerun builds the same file.

- 11 sheets, all MATCHED, 1,500 carcasses at 87.7–90.4 kg, 61 grade B.
- Filed under Riverside on the sale day. The machine reads the 08:00 kill times as IST, so they are stored at 02:30,
  as Triple C's real sheet was.
- November on the GM dashboard: 318 carcasses, CDM 88.7 against a 90 budget, kg sold a sow a year 2,704 against 2,600,
  product value 78,282.74 against 78,800.40 booked.
- Backup from before: `exports/nf_example-before-kill-sheets-2026-12-03.sql.gz`.

**Found, not changed:**

- **App bug: the GM dashboard's slaughter panel ignores the user's farm.** `slaughterMetrics` filters only on the farm
  chosen on screen (`query.farmId`), so Kudzai (Hillside only) sees Riverside's 318 carcasses there. The rest of his
  dashboard is Hillside only, and his kill sheet list is empty.

- **Dashboard actuals are high:** cost of sales is about 45 a pig against the 247.80 sale value (margin 82%). No
  overhead costs are posted, so the actual PBT equals the gross margin. Weaner 70-day weight reads 11.3 kg
  against 28. These come from the stage 3 history, not from stage 4.

## Risks and how they are handled

- **Feed and logistics:** the history engine buys feed into a store when a draw runs short. It will draw from
  Hillside and Riverside stores from June, months before the November deliveries, so those stores' balances change.
  The logistics figures (trips, costs, vouchers) do not.
- **Shared code:** steps 2 and 3 change `seed-triplec.ts` and `seed-triplec-history.ts`. They go on their own branch
  with the defaults unchanged, and the `ccc` showcase's behaviour is checked by its planner (`SIM_PLAN_DAYS`)
  before and after.
- **Backups:** `nf_example` is dumped before each stage. `rebuild-demo` and `setup-fresh-database` are never run.
- **Run time:** six months for 120 sows is expected to take a few hours. Try a short `SIM_END` window first.
