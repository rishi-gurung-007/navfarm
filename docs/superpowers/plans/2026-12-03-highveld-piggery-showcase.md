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

### Stage 2, opening herd: done 3 Dec 2026

- **What was placed on 1 Jun 2026:**
  - 136 TN70 females, each registered as an animal: 120 sows across service, gestation, farrowing and lactation,
    plus 16 replacement gilts.
  - 1,206 weaners, growers and finishers in counted batches.
  - Together these make 17 batches and 1,342 head.
  - Tags HVG1nnn/HVG2nnn (gilts) and HVS1nnn–HVS6nnn (sows).
  - Sow and gilt houses:

    | House | Animals | Stage |
    |---|---|---|
    | Gilt Development Unit | 12 | gilt rearing |
    | Service House | 4 | flush |
    | Service House | 8 | insemination |
    | Service House | 2 | weaned |
    | Gestation 1 and 2 | 42 each | gestation |
    | Farrowing 1 | 6 | farrowing |
    | Farrowing 2 | 20 | lactation |

  - Counted batches, three of each:
    - Hillside weaner houses 1–3: 140, 138 and 142.
    - Riverside grower houses 1–3: 132, 134 and 136.
    - Riverside finisher houses 1–3: 126, 128 and 130.
- **No boars.** Service is by AI (the semen item), and the app has no boar stage. The plan's "6 Tempo boars" was
  dropped.
- **How it was written:** through the API as Chipo Ndlovu, the way `seed-triplec.ts` does it.
  - The sows and gilts came in as living assets on 8 posted goods receipts (GR-000003..10) into the Hillside store,
    at 320 a gilt and 380 a sow. Journals JE-000085..92 balance.
  - Each animal was registered against its receipt, then the batches were created and activated.
  - Activation created the 17 scheduler headers (82 lines). No separate generate call was needed.
- **No feed stock was added here.** The history engine buys feed in as it draws (stage 3).
- **Checks:**
  - MySQL holds 136 ACTIVE animals in the right houses and 17 ACTIVE batches.
  - Listed through the API as Chipo: 17 batches, 136 animals, 17 schedulers.
  - A second run creates nothing.
- **Backup:** `exports/nf_example-before-highveld-stage2-2026-12-03.sql.gz`.

### Next: stage 3, history from 1 Jun 2026

`seed-triplec-history.ts` is hard-wired to Triple C: SERVICE_SHED, STAGE_HOUSE, HOUSES, store `MST1`, the admin login,
the `REARING` stage code and the DOUBLE_STOCK/GROWER cohort moves. It needs a layout it reads, with Triple C as the
default, then a short `SIM_END` trial before the full June-to-yesterday run.

## Risks and how they are handled

- **Feed and logistics:** the history engine buys feed into a store when a draw runs short. It will draw from
  Hillside and Riverside stores from June, months before the November deliveries, so those stores' balances change.
  The logistics figures (trips, costs, vouchers) do not.
- **Shared code:** steps 2 and 3 change `seed-triplec.ts` and `seed-triplec-history.ts`. They go on their own branch
  with the defaults unchanged, and the `ccc` showcase's behaviour is checked by its planner (`SIM_PLAN_DAYS`)
  before and after.
- **Backups:** `nf_example` is dumped before each stage. `rebuild-demo` and `setup-fresh-database` are never run.
- **Run time:** six months for 120 sows is expected to take a few hours. Try a short `SIM_END` window first.
