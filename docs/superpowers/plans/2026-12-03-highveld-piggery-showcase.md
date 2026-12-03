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
own data under a made-up company. The pipeline's *machinery* is sound and reused. Only its data and its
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

### Next: stage 2, opening herd

About 120 TN70 sows, 6 Tempo boars and replacement gilts, placed on 1 Jun 2026. See how `seed-triplec.ts`
`ensureHerd` / `spreadAndActivateBatches` register animals and batches, and keep feed in the Hillside store
from 31 May.

## Risks and how they are handled

- **Feed and logistics:** the history engine buys feed into a store when a draw runs short. It will draw from
  Hillside and Riverside stores from June, months before the November deliveries, so those stores' balances change.
  The logistics figures (trips, costs, vouchers) do not.
- **Shared code:** steps 2 and 3 change `seed-triplec.ts` and `seed-triplec-history.ts`. They go on their own branch
  with the defaults unchanged, and the `ccc` showcase's behaviour is checked by its planner (`SIM_PLAN_DAYS`)
  before and after.
- **Backups:** `nf_example` is dumped before each stage. `rebuild-demo` and `setup-fresh-database` are never run.
- **Run time:** six months for 120 sows is expected to take a few hours. Try a short `SIM_END` window first.
