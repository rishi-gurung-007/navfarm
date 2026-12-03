# NAVFarm — decisions record

**Rishi is the source of truth for this application.** This file is the record
of what he has decided: what he asked for, what was decided, and why. The BBP,
the TDD tracker, the master templates and the MOMs are _reference_ — evidence of
what the client has said — and every one of them is incomplete, unsigned, or
contradicts another.

**Read this before planning. Add to it when a decision is made.** A decision
that only exists in a chat log gets re-asked, or quietly reversed, by whoever
works next.

Each entry: what was asked, what was decided, and the reasoning — because the
reasoning is what tells a later reader whether a new situation is covered.

---

## Standing rules

These apply to all work and are not up for re-litigation.

| Rule                                                                                                                                              | Why                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Piggery only.** NOB Livestock → LOB Piggery. Sixteen LOBs exist as taxonomy; nothing else is in scope.                                          | Other domains come after piggery is complete. Keep shared scaffolding generic so adding one later stays additive.                                                                                                       |
| **Do not assume anything that is not clear. Ask.**                                                                                                | Rishi has said this repeatedly. He is explicit that he relies on the agent for piggery domain knowledge, so a confident guess is worse than a question.                                                                 |
| **Never invent client data.** No placeholder companies, no example identifiers, no "typical" values presented as the client's.                    | Indian demo placeholders (`greenvalleyfarms.in`, `GSTIN12345`, `+91…`, `Asia/Kolkata`) shipped on a Zimbabwe piggery's screens.                                                                                         |
| **Review anything Arun's tooling landed.**                                                                                                        | "he was creating a lot of difficulties… we would review anything that he adds to our branch". Also: "arun used gemini free antigravity so we have to work properly so that people do not compare us with cheap things". |
| **The eight non-English translations are deferred to the end.** English only for now; new keys fall back to English per key.                      | 2026-09-06. Content will be settled in English first, then translated once.                                                                                                                                             |
| **Leave the dev servers running.** Close them only when memory is actually red — check `top -l 1 -n 0 \| grep PhysMem` and `sysctl vm.swapusage`. | 2026-09-07. Rishi browses the app in Brave while work happens; stopping the server pulls the page out from under him. The 8 GB machine still swaps hard, so check rather than guess.                                    |
| **Never run `pkill`.** Kill a PID confirmed with `lsof -ti :PORT`.                                                                                | A `pkill` killed an entire working session.                                                                                                                                                                             |

### Requisition boundary and Fixed Asset picker

_Decided 2026-11-19 by Rishi._

Feed requisitions continue to be created and fulfilled from **Feed Forecast**,
where their forecast, silo, mill-consolidation and transfer information lives.
They are also shown in the top-level **Requisition** list beside the common
documents, so users have one cross-kind register; this is visibility only and
does not route feed mutations through the common requisition API.

There is no separate Fixed Asset master in NAVFarm. A Fixed Asset requisition
is Purchase-only and now selects an active Item Master item through the same
searchable code-and-name picker as an Item requisition. This picker includes
biological asset items; only Item/Store requests exclude them because those
are stock movements. The selected item's name pre-fills the required Fixed
Asset description, which remains editable to state the requested asset
precisely. Service remains Description + Qty only.

### Kill-sheet file storage stays on the server's local disk

_Decided 2026-11-17._

Kill-sheet workbooks are stored on the local filesystem in development and on the
single production server's local disk in production. They are private: no static
or public upload URL is used, and download is through an authenticated backend
endpoint which verifies tenant and farm scope before streaming the file. The
server backup runbook must include this storage directory. Do not add Cloudflare
R2, S3, or another external object-storage service; keep the local storage code
small and modular so the storage adapter can be revisited only when a real
multi-server scaling need exists.

---

## Master data

### Every master carries a code, from a number series

_Asked 2026-09-06 ("add code for them too"), extended 2026-09-07._

Each master has one series. When every master has one, the "add number series"
button is hidden — there is nothing left to create. Auto-generated codes are not
editable in the form.

Still open, and Rishi's to decide: manual entry currently ignores the series
format entirely (`manualCode` checks width and uniqueness only), and ANIMAL and
LOCATION are excluded from the series picker although the Animal template says
the animal code comes from a series. Rishi deferred this: _"we would work on the
number series later"_.

### The series describes the data, or the data follows the series — per master

_Decided 2026-09-09._

The series and the master data had never agreed. Every series read
`current_seq = 0` and `last_generated_code = NULL`: not one code in the database
had come out of the mechanism that claims to issue them. Running the real
`formatSeriesCode` over the real rows showed why that had gone unnoticed — the
definitions described codes nothing carried. SPECIES said `SPC-001` over twelve
rows coded CHICKEN, PIG, GOAT; STAGE said `STG-001` over fifteen coded
GESTATION, FARROWING, QUARANTINE.

Rishi's call is per master, not one blanket rewrite:

- **SPECIES and STAGE became "named" series** — the code is the name, sequence 0
  — which reproduces the codes already in the database exactly. Stage codes are
  matched as string literals in twelve files, `location.service.ts` and
  `animal.service.ts` among them; `STG-004` would have broken all of it. Only
  `BEE` moved, to `HONEY_BEE`, being the one species code of twelve that was not
  already its own name.
- **GL_ACCOUNT and COST_CENTER are `is_active = 0`** — defined, so the master is
  not reported as lacking a series, but never generating. A GL account's number
  _is_ the chart of accounts (1000s assets, 4000s revenue, 5000s expenses) and
  BBP-1 §1.6 puts that catalog in D365BC. `GL-001` discards the only information
  the number carries. `resolveSeriesFor` filters on `is_active`, so both fall to
  their existing `createManual` paths.
- **Location codes were regenerated** from the LOCATION series — `FARM-001`,
  `FARM-001/SHED-001`, `FARM-001/SHED-001/PEN-003`. Theirs was the one case
  where the hand-written code (`PEN-AI-B2`) carried nothing the series does not,
  and the series' "/" between levels and "-" before the number exists precisely
  to express that path.
- **UOM and LOCATION_TYPE were left alone.** KG, ML and SHED are the standard
  symbols; no rule derives them from "Kilogram", "Millilitre" or "Shed/House".
  `SYSTEM_NO_SERIES_SEED` already documents this as what `allow_manual` is for.

`current_seq = 0` is **correct** and was not "fixed". The masters that hold
codes — location, animal, item, breed lifecycle — all use segmented series,
which count within a stem via `nextSequenceInStem` and never consult
`current_seq`; every flat series' master is either empty or holds NULL codes.
There is no counter here that is behind.

`SYSTEM_NO_SERIES_SEED` now seeds this shape for new tenants;
`db-align-master-codes-to-series` brings an existing one into line.

### Code columns widened, and item categories conformed

_Decided 2026-09-10, unblocking the above._

Conforming ITEM_CATEGORY yields `BIOLOGICAL_ASSETS-BREEDING_STOCK`, which the
ITEM series composes into a **57-character** item code against `item_code
varchar(50)` — `assertCodeFits` rejects it and item creation stops working for
the biological-asset categories. So the column moved instead.

Migration **0082** widens six columns to `varchar(255)`, the width five master
code columns (breed, cost centre, GL account, item category, location) have
carried all along:

| Column                                 | Was | Why                                                                                     |
| -------------------------------------- | --- | --------------------------------------------------------------------------------------- |
| `item_master.item_code`                | 50  | The actual overflow — 57 chars.                                                         |
| `inventory_ledger.item_code`           | 50  | Denormalised snapshot; has to move with the master or a long code truncates at posting. |
| `uom_master.uom_code`                  | 20  | Series now derives from `uom_name`, which is prose.                                     |
| `item_type_master.type_code`           | 30  | Same — derives from `type_name`.                                                        |
| `location_type_master.type_code`       | 30  | Same.                                                                                   |
| `item_attribute_master.attribute_code` | 50  | Same — derives from `attribute_name`.                                                   |

Every one of these already sits inside a composite unique key; at
utf8mb4 a `(tenant_id, company_id, code)` key is 1092 bytes against InnoDB's
3072-byte limit, which the five columns already at 255 had proven.

The eight item categories are now conformed (`CAT-RAW-GRAINS` →
`RAW_GRAINS_CEREALS`). Nothing referenced a category by code —
`item_master.sub_category` is the only column that could and it is NULL on every
row; everything else joins on `category_id`.

**ITEM itself is still not conformed.** Existing item codes stay
`BIO-SWINE-BOAR`; only newly created items take a series code, now that one
fits. Regenerating the 27 existing ones cascades into batch, inventory and
goods-receipt fixtures and is its own piece of work.

**A bug this caught, worth remembering.** The first version of the category seed
passed the seed's own `{key, name}` shape to a series configured on
`category_name`. `formatSeriesStem` found no matching field, returned an empty
stem, and `formatSeriesCode` fell through to the bare sequence — every category
got the code `"1"`, and the second insert died on
`uq_item_category_master_scope_code`. Tests did not catch it; running the seed
did. `seed-series-code.ts` now throws when a named series composes an empty
stem, rather than inventing a code or quietly falling back to a hand-written one.

Noticed while doing this and **not** fixed: all 29 `gl_mapping_master` rows have
`mapping_code` NULL, although a GL_MAPPING series exists and
`gl-mapping.service` calls `resolveOptionalCode`. The seed inserts them without
codes.

### Every code column is varchar(255), and the seeds generate every code

_Decided 2026-09-10._

**Why not TEXT.** The obvious answer to "make any series combination fit" is to
make the column TEXT. It breaks two things, both demonstrated rather than
assumed:

1. MySQL refuses a unique key on TEXT outright — _"BLOB/TEXT column used in key
   specification without a key length"_ — and every master code column sits in
   a composite unique key. The workaround, a prefix length, makes uniqueness
   prefix-only: with `code(20)`,
   `LIVESTOCK-BIOLOGICAL_ASSETS-BREEDING_STOCK-ITM-0001` and
   `LIVESTOCK-BIOLOGICAL_ASSETS-GROWER_FINISHER-ITM-0001` collide as duplicates.
   Codes exist to be identities; that is the one guarantee they cannot lose.
2. `assertCodeFits` reads the declared varchar length off the Drizzle column to
   reject an over-long code at generation time (Option C, decided 2026-09-08).
   TEXT has no length, `codeColumnLength()` returns undefined, and the guard
   silently disables — so an absurd code gets written instead of refused.

"Any length" is unreachable anyway: InnoDB's key limit is 3072 bytes, so at
utf8mb4 a `(tenant_id, company_id, code)` key tops out near varchar(696);
varchar(700) is rejected. **255 is the answer** — 1092 bytes in that key, and
already proven by the five columns that carried it from the start.

Migration **0083** takes the remaining 18 columns to 255: every column
`MASTER_CODE_COLUMNS` names, plus the by-value mirrors that must move with them
(`no_series_master.last_generated_code`, `batch_header.current_stage_code`,
`batch_stage_log.from/to_stage_code`, `farm_record.stage_code`,
`scheduler_parameter_line.stage_code`).

**The seeds now generate every code through the series.** `lib/seed-series-code.ts`
composes with the same formatter the API uses and persists `current_seq` /
`last_generated_code`, so the app continues where the seed stopped — verified by
creating a supplier through the API after seeding four and getting `SUP-005`.
After a full `db-seed-demo --fresh`, 11 rows out of ~300 do not match their
series, and all 11 are the deliberately-manual ones: UOM (KG, ML — standard
symbols), two ITEM_TYPEs, one LOCATION_TYPE. GL_ACCOUNT and COST_CENTER stay
inactive.

Three bugs this surfaced, none of which the tests caught:

- **`inArray` was never imported** in `seed-demo-full-coverage.ts` and
  `seed-demo-gaps.ts`. Stage 4 of `db-seed-demo` had been dying at runtime; the
  typecheck had been reporting it as part of an accepted baseline.
- **The series were seeded after the masters that need them.** Starter items and
  breed-lifecycle rows came out `LVS-PIGLET` and `LANDRACE-WEANING` — their
  fallbacks — because no series existed yet. The series block now runs first.
- **`animal_register.dob` was never populated**, so the ANIMAL series' `dob:YEAR`
  segment resolved to nothing and would have composed `PIG-0001`, while the seed
  hand-wrote `PIG-2026-0001`. The seed sets a dob now, so the series produces
  that code itself. This does not settle the open question of `PIG-` vs `ANM-`.

**Still hand-written:** nothing in the master data. Note `item_master.sub_category`
is NULL throughout, so item codes are `<type>-<category>-ITM-<seq>`; the
three-segment form only appears once a sub-category is set.

**Unrelated, and flagged not fixed:** `seed-demo-gaps.ts` still carries Indian
placeholder data on a Zimbabwe piggery — Pune/Maharashtra addresses, `+91`
phone numbers, `27AABCU…` GSTINs. Same class as the bug AGENTS.md §3 already
records. Not corrected here because inventing replacement client data is exactly
what that rule forbids; Triple C has to supply real values.

### Tenant is the draft, the company is what is used

_Decided 2026-09-10._

Every master carries `company_id`, `nob_id` and `lob_id`. No `area_id` — one LOB
is one operational area for now, and a wider scope is later work.

- **Tenant scope** holds the draft. **Company scope** holds the copy that is
  actually used, and **operational scope shows the same rows** as company scope.
- **NOB/LOB are selectable at tenant and company scope** (added to all 23 master
  configs, with `supportsNobLobFilter`), and **hidden and auto-filled at
  operational scope** from the active area. A mismatched value is rejected.

`copy-master-templates.ts` already implemented the draft→copy mechanism, and
`no_series_master` was already one of its 22 template tables. **Nothing ever
called it** except a one-time migration script, which is the whole reason a
number series resolved to nothing at company scope: the series is a master, the
company had no copy of it, and `resolveSeriesFor` correctly found none. It now
runs as stage 3 of `db-seed-demo`, before any company data is written.

Migrations 0084/0085 add the columns, plus `company_id` on
`breed_lifecycle_stages` — the one master that had none — with its unique key
rebuilt to the `(tenant_id, coalesce(company_id,''), code)` form the other 22
use. drizzle-kit escapes the `coalesce` expression into backticks and emits
invalid SQL, so 0085 is hand-written to match 0067–0069.

Four things this broke, each found by driving the app rather than by tests:

- **The auto-fill broke every create.** `enforceMasterRequest` writes
  `body.nob_id` before the ValidationPipe runs, and `forbidNonWhitelisted`
  rejected it because the DTOs did not declare the field. 12 DTOs updated.
- **The auto-fill was then silently dropped.** The guard fills `body`, but each
  service builds its own insert object; 11 services never copied it, so the first
  "successful" create stored NULL NOB/LOB. `reason.service` was fine — it
  spreads `...dto`.
- **Template copies were planned twice.** Giving `breed_lifecycle_stages` a
  `company_id` made it a first-class template while it was still in
  `loadCompanyTemplateCopies`'s explicit child list — which existed _because_ it
  had none. Every row was planned twice and the second insert died on the scope
  key. Removed from the child list.
- **Item attributes were invisible at company scope.** They are seeded at stage 6,
  after adoption at stage 3, so a tenant-only row never got a copy. They are
  written per company now.

`seriesCodeFor` prefers the company's series over the draft
(`ORDER BY company_id IS NULL`), mirroring `generateNext` — without it a code
could be composed from the draft while the app read the company's row.

**Field completeness.** After a full reseed, 9 of 23 masters have every column
populated. The rest leave optional columns NULL — GPS coordinates, warranty and
licence expiry, bank details, disposal and amortisation fields on live animals,
KPI thresholds. Those are deliberately empty: filling them means inventing Triple
C's data, which §3 forbids. Two are genuine gaps and neither is ours to close:
`reason_master` is **empty** (47 reason codes were promised, none exist), and
`item_master.sub_category` is NULL throughout, so item codes are
`<type>-<category>-ITM-<seq>` and the three-segment form never appears.

### Medicine is not a master — it is an item

_Decided 2026-09-06._

Removed and folded into Item. No separate tab, module or master: an item has a
type, and medicine is one of those types. BBP-1 §1.5 only ever calls medicine an
item, and no document asks for a Medicine master; the table was added by Arun in
July.

### Items, GL Accounts and Cost Centers stay locally editable, with a notice

_Decided 2026-09-06._

BBP-1 §1.5 and §1.6 say these are created in D365BC only. No BC connector
exists, so locking the screens would block all work. They remain editable and
each screen states both halves: where the records are meant to come from, and
that they are local records today. Each master supplies its own citation via
`bcNote` — one hardcoded sentence would be wrong on every other screen.

### Array and JSON fields are edited as rows, not as JSON

_Asked 2026-09-06: "ask for the input fields and a button to add it and then option to delete it and a add more button"._

No user types raw JSON. Row editor with Add / Remove / Add more.

### The item form cascades: type → category → sub-category

_Asked 2026-09-06._

Category appears only when an item type is chosen **and** that type has
categories. Sub-category appears only when a category is chosen.

### UOM conversion is looked up, and captured once if missing

_Asked 2026-09-06._

Primary UOM is what the item is bought in, secondary is what it is used in.
The item form does not re-ask for a conversion factor that UOM Conversion
already holds — it shows it. If none exists, it is captured there and written to
UOM Conversion.

Extended 2026-09-08: neither UOM picker offers the unit the other already holds,
and the capture now runs on edit as well as create. It used to run on create
only, so an item edited to add a secondary unit wrote the factor to its own row
and nowhere else, and the next item over the same pair was asked again with
nothing to stop a different answer.

### Item tracking is one three-way choice, over the two columns that already exist

_Asked 2026-09-08: "one switch for tracking then one for lot/serial and then an
input and in backend two booleans for lot and serial"._

TDD row 11 wants LOT, SERIAL or neither. The table has `is_lot_tracked` and
`is_serial_tracked` as independent flags, which can both be ticked — a state the
requirement has no name for. **The columns stay as they are; the form is what
changes.** A tracking switch, then a segmented Lot/Serial choice, then the
number series — the three in one card, in the order they are decided.

Segmented rather than a two-position switch, because a switch cannot label its
own "off": between "Tracking: on" and the series picker, an unlabelled toggle
cannot say whether off means Lot or Serial.

Turning tracking off also clears `tracking_series_id`, in the API rather than
the form. A number left standing on an untracked item reads as configuration
still in force.

Amended 2026-09-08: the number was briefly made **typed, not picked**, because
the picker offered BREED and CUSTOMER — series with nothing to do with lot
numbers.

Reversed the same day. The complaint was right and the fix was not: the picker
was unfiltered and no lot or serial series existed, which is a missing filter
and two missing rows, not a reason to store a number here. An item has many lots
— FEED_STARTER takes one in March and another in April — so no single lot number
is a property of the item, and the numbers already have homes per transaction on
`goods_receipt_line.lot_no`, `inventory_ledger.lot_no`, `bio_asset_ledger.lot_no`
and `qr_code_master.lot_no`. TDD row 12 names the field "No. **Series**", and the
BC field already in the item's `bcFields` is "Lot Nos.", which in BC is a series.

Row 12's trailing "(manual)" is `no_series_master.allow_manual` — whether a
number may be typed rather than generated is a property of the series, and it is
set on both new rows.

So: the picker is back, filtered. `db-seed-item-tracking-series` adds ITEM_LOT
and ITEM_SERIAL in every scope that already carries an ITEM series, with
`document_type` LOT / SERIAL so the segmented Tracked By control passes its own
value straight through as `?documentType=`. The foreign key is restored. The
card grouping, the segmented control and the clear-on-untrack all stay.

The GRN being BC-owned does not change this: the item names the series, the
receipt records the number, and `goods-receipt-panel` already captures `lot_no`
per line — locally until BC connects, like every other BC-owned record.

### The two GL accounts are read in the record, not typed in the form

_Asked 2026-09-08: "Inventory GL Account (BC) + COGS GL Account (BC) should be
shown in the detail with a text/chip saying from BC"._

Both are listed in the item's `bcFields`, which puts them in the record view's
Business Central panel under a From BC chip and takes them out of the create and
edit form. Narrower than the 2026-09-06 rule above, which keeps BC-owned masters
editable: that rule is about whole catalogs — an item still has to be creatable
here. These two fields are BC's answer, and until the connector exists they read
as a dash rather than as a local guess.

### Stock-control fields hang off the inventory flag; the withdrawal period does not

_Asked 2026-09-08._

Min, max and reorder levels, lead time, shelf life and both storage
temperatures appear only when Inventoriable is on — a non-inventoried item has
no balance for them to describe.

Withdrawal Period is the exception: it shows when Inventoriable is on **or** the
item type is MEDICINE/VACCINE. It is a food-safety block that animal disposal
reads before allowing a slaughter, so a medicine that happens not to be
inventoried still has to carry one. Capped at two digits (99), per TDD row 21 —
in the form and in the DTO, so the form refuses what the API would reject.

---

## Animal Register

### The Active column is dropped for animals

_Decided 2026-09-07, after being asked whether the switch should work._

An animal is not deactivated, it is **disposed**. Breed has `@Delete(':id')` and
`@Patch(':id/restore')`, which is what its switch calls; Animal has neither, only
`@Patch(':id/dispose')` — and `dispose()` blocks until every administered
medicine's withdrawal period has elapsed, computes gain/loss against book value,
and records the disposal date, type and value. A plain toggle would skip all of
it.

**Consequence to watch:** `dispose()` maps SOLD/SLAUGHTERED/DIED onto the status,
but TRANSFERRED maps to nothing — a transferred-out animal keeps its old status
and only `is_active` flips. With the column gone, that animal reads as ACTIVE.
The client's template lists ten statuses and TRANSFERRED is not among them, so
representing it is a question for Triple C.

### Status renders as a chip; Active is a switch elsewhere

_Asked 2026-09-07: "status and active are different thing right? so switches for the active and the statuses in chips"._

They are different facts — status is the master's own state, Active is whether
the record is live at all. Colour on the status chip says whether the record is
still in play, not a colour per value: a ten-value column painted ten ways is a
chart, not a table.

### Disposal statuses cannot be set through the plain edit path

_Enforced 2026-09-07 after the hole was demonstrated._

`PUT /animal/:id` with `{status:'SLAUGHTERED'}` returned **200** and left the
animal SLAUGHTERED with `is_active` still 1, no disposal record, and the
withdrawal-period check never run. It now returns 400. CULLED is refused too,
but with a different message: `DISPOSAL_TYPES` is SOLD/SLAUGHTERED/DIED/
TRANSFERRED, so Dispose cannot set CULLED either — the cull flow (out-of-
production date, cull date, reason, weight, write-off) is not built.

### Clicking an animal opens a detail panel; four tabs

_Asked 2026-09-07, refined the same day._

The list narrows and a panel opens beside it. Tabs: Animal data, Breeding
details, Traceability, and Location traceability and History are to be added —
Rishi chose to keep the genealogy timeline as well rather than replace it.

_Attribution corrected 2026-09-08._ This entry used to credit the two new tabs
to "TDD row 6". It should not: Excel row 6 (S.No. 5) asks only for a clickable
list page, an animal card and an RHS overview pane. The tracker never mentions
a History tab or a Location traceability tab, and neither do the master
templates, BBP-1 or the MOMs — searched, not assumed. The tabs and their
columns are **Rishi's**, recorded below.

Traceability is a **timeline of cards, newest first, each expanding in place**
— not a dialog, and opening one closes the other. Steps with no table are named
as unmodelled rather than drawn as empty cards, because an empty card implies
the record is merely missing.

The panel header shows the **animal code only**. Type, gender and status live in
the Animal data tab; the code stays in the header because it is the one fact
that must hold on every tab.

### TDD row numbers in this repo mean Excel row numbers

_Established 2026-09-08, after a misattribution traced back to it._

The tracker has a `S.No.` column that runs one behind the spreadsheet's own row
numbers, because row 1 is the header. When Rishi says "row 12" he means Excel
row 12, which is S.No. 11. Quote it as "Excel row N (S.No. N-1)" so the next
reader can find it either way. Getting this wrong is what credited the History
and Location traceability tabs to a row about a list page.

### Age at Entry Weeks is computed whenever DOB is known

_Asked 2026-09-08, from TDD tracker Excel row 12 (S.No. 11)._

The two documents specify different triggers. The tracker says "auto computed
as per DOB of BORN ON FARM animals and MANUAL ENTRY if animals are IMPORTED" —
keying off entry type. The Animal Register Master Template's column G says
"Computed from dob and entry_date. Manual entry if imported and DOB unknown" —
keying off whether a date of birth exists.

**Rishi chose the template's rule.** An imported animal that arrives with a
birth date should not have its age typed in when the dates already say it.

Consequences, all enforced in `resolveAgeAtEntryWeeks()`:

- A value supplied alongside a DOB is **discarded, not merged**. A row holding
  both a DOB and a contradicting age has no reading that is true.
- A DOB after the entry date is a 400, not a zero. The animal cannot have
  arrived before it was born, and silently flooring it hides bad data.
- Hand-typed ages are capped at 520 weeks. That is a **typo guard, not a client
  figure** — ten years is past any pig's productive life, so a larger number is
  a birth year typed into a weeks box. Computed ages are never capped: if the
  dates say the animal is older, the dates are the record.
- Animals with no DOB and no typed age stay NULL. The backfill leaves them and
  reports them rather than inventing a "typical" age.

The template's own example row contradicts itself here (DOB 2024-10-01, entry
2025-01-15 is ~15 weeks, but the example value is 3, and entry_type is
PURCHASED_IMPORTED with a DOB filled in anyway). Flagged, not followed.

### The History and Location traceability tabs are ours

_Decided 2026-09-08, replacing a false citation to the TDD tracker._

No client document specifies them. Rishi specified them:

- **HISTORY** — columns LAST DATE / BATCH / CURRENT DATE / ENTRY NO. / STAGE.
  One row per **transition event**: LAST DATE is the previous move's date,
  CURRENT DATE is this move's, STAGE and BATCH are what was moved _into_, and
  ENTRY NO. is the source document's number.
- **LOCATION TRACEABILITY** — PURCHASE / OUTPUT / TRANSFER / MORTALITY / CULLS
  with a Location column.

Both read one append-only `animal_movement_log` rather than two tables, so the
two tabs cannot disagree about the same move. CULLS has no source — the cull
flow is not built and `dispose()` refuses CULLED — so it is **named as
unmodelled**, matching how Traceability already treats the Kill Sheet and DOA.
An empty card implies the record is merely missing.

Present the tabs as ours when talking to the client. They are a reasonable
reading of what a farm needs; they are not something Triple C has asked for in
writing.

### Parity counts completed pregnancies, post weaning

_TDD row 27, implemented 2026-09-07._

A sow whose current litter is still on her has not reached that parity yet, so
her count is one behind the litter number. Rolled up onto the animal from the
farrowing records — BBP: "Parity incremented on weaning POST".

---

## Stages

### The stage master follows the TDD's names and the BBP's durations

_Decided 2026-09-08: "didn't we made the stages to be dynamic so just update them"._

TDD row 24 governs the vocabulary; §1.7 governs every duration and range. Ranges
stay ranges — no invented midpoint is presented as a client-approved figure.

- Renamed: `GILT_REARING→GILT_GROWER`, `DRY_PERIOD→DRY_SOW`,
  `SLAUGHTER→SLAUGHTERED`, `DISPOSED→DEAD`.
- Activated: `WEANING`, `BOAR_AI` (both already existed, switched off).
- Added: `PRODUCTIVE_SOW`, `CULLED`, `SOLD`.
- `BBP_STAGE_RENAMES` was inverted — it used to normalise GILT_GROWER _to_
  GILT_REARING, which would have undone this on the next alignment run.

### LACTATION and WEANING both stay

_Decided 2026-09-08._

Lactation is a ~28-day period the BBP gives feed standards and a duration to;
weaning is the event that ends it. An event does not replace a period.
INSEMINATION is likewise kept although the TDD omits it — the blueprint
specifies it and the flush → gestation path runs through it.

### FLUSH_SERVICE and CB_GROWER stay inactive

_Decided 2026-09-08._

Named in neither document. A disabled stage costs nothing; deleting one cannot
be undone if something ever referenced it.

---

## Company settings

### Settings is not a copy of the setup wizard

_Asked 2026-09-07: "the settings should not be the copy of the setup"._

The sections live in the console's own sub-sidebar, each is a route, and there
is no modal, no step wording and no Edit gate — the fields are simply there,
with `canEditCompany` gating them. Team Management was removed: settings is not
where people are managed, `/users` is.

The page H1 is the **section name**, matching the highlighted sub-sidebar item.
"Company settings" is the main-sidebar item, one level up.

### No "Back to All Companies" button

_Asked 2026-09-07: "when we are in a company scope and already have a switch to change the scope"._

The sidebar scope switcher already offers tenant scope ("Consolidated metrics &
all companies"), every company, and every operational area — on every screen. A
second, weaker way out of the scope is a control the user has to read before
ignoring.

---

## Finance

### Currency follows the company config; entries are in base currency

_Asked 2026-09-06._

Residual value is a **rate that computes an amount**, not a stored figure, so
`breed_master.residual_value_pct` stays a rate. Exchange rates are a dated table
so a past period can be restated with the rate that applied at the time, and the
entry UI is company-scoped and lives in Finance.

### Currency master lives in master data; rates are quoted against USD

_Decided 2026-09-11._

`currency_master` and `exchange_rate` had existed since the first schema, with
endpoints and no screen — which is why `exchange_rate` held zero rows and
`currency_master` held three, one of them the Indian Rupee. Currencies are now
a master under Finance, reachable from master data only, with Exchange Rates as
a tab beneath them (the `uom` / `uom-conversion` pattern).

Four decisions inside that:

- **Rates are anchored to USD and read "1 USD = rate".** The tab asks only for
  the quoted currency; `from_currency_id` defaults to the USD row in the
  service. Entering ZWL as `36.25` rather than `0.027586` is how the rate is
  actually quoted, and small decimals invite typos. This settles the _rate
  anchor_ only — it does not answer the open question about the reporting
  currency, which is still ZWL-vs-USD and still Triple C's.
- **A currency records its countries, not its country.** `currency_master`
  gained `country_codes`, a JSON array of ISO alpha-2 codes, because one country
  could express neither fact that matters: the euro spans Germany, France and
  the Netherlands, and the US dollar is legal tender in Zimbabwe as well as the
  United States. Codes in a JSON array rather than a join table follows
  `location_type_master.allowed_parent_types` and `reason_master.applicable_stages`.
  `country_master.default_currency_id` answers the opposite direction — one
  country's default — and neither is derived from the other.
- **A small, real currency set, not the full ISO 4217 register.** The seed
  covers the currencies of the 25 countries already seeded: 24 rows, up from 3.
  Twenty-two of those countries previously had no default currency at all.
  `lib/currency-seed-data.ts` holds the list, shared by `bootstrap-database.ts`
  and `sync-currency-master.ts` so a fresh database and an existing one cannot
  drift.
- **Retiring a currency deactivates it.** `DELETE /currency/:id` sets
  `is_active = false` rather than deleting: `exchange_rate` cascades on delete,
  so a hard delete took the whole rate history with it, and
  `company_currency_config` restricts, so the same call raised a raw FK error
  for any currency a company had configured. `PATCH /:id/restore` is the other
  half.

`is_system_default` stays false on every row, preserving the 2026-09-09 decision
that there is no system-wide default currency.

ZWG (the ZiG) is seeded alongside ZWL so both exist and the client can choose;
the open question below is unchanged by that.

---

### Master codes stay unique; the tenant_id in their unique index is redundant

_Decided 2026-09-11._

Allowing duplicate master codes behind a per-series switch was considered and
rejected. The code is not display-only in this schema: `item.uom_primary` and
`uom_secondary` hold `KG`/`PCS`/`ML`, `location.location_type` holds a
`type_code`, `uom_conversion.from_uom`/`to_uom` hold codes, and
`location.service.ts` resolves a UOM with `eq(uomMaster.uom_code, ...)`. Two rows
sharing a code would make those references ambiguous and silently resolve to
whichever row MySQL returned first. Enforcement is also a database UNIQUE index
across 18 tables, which a per-series flag cannot conditionally disable.

If codes are ever to be duplicable, the code-valued references above have to
become UUID foreign keys first, in that order.

Separately, and not acted on: `uq_<table>_scope_code` is
`(tenant_id, company_id, code)`, but each tenant has its own database and every
master row in it carries the same `tenant_id`, so the first column is a
constant. Harmless, but it leaves a small hole — a row written with a wrong or
null `tenant_id` would slip past a duplicate-code check. Not worth rewriting 18
indexes for no behaviour change; recorded so the next person does not assume the
column is doing work.

---

---

## Deployment

### Windows test deployment keeps API and MySQL private behind the web origin

_Decided 2026-09-10._

The initial Windows RDP test URL is `http://103.234.185.14:3002`. Next.js binds
explicitly to `0.0.0.0:3002`; browser requests remain same-origin under
`/api/v1` and Next proxies them to the API on `127.0.0.1:2877`. MySQL remains
local on 3306/33060. Only web port 3002 needs a NAVFarm inbound firewall rule.

Production startup does not share the generic `PORT` variable between apps.
The API production target runs the built Node entry directly, without Nx's
debug-by-default Node executor, and the web target passes its hostname and port
on the `next start` command line. Redis is not used and is not introduced for
deployment.

---

## Master data lookup controls

### Entity-backed selections use a searchable code/name lookup

_Decided 2026-09-10: "all for the selective fields we need a custom lookup popup with a search bar at top with a table below it with the name and code in 2 columns"._

Every `select-entity` field in the config-driven master-data forms opens the
same lookup dialog: search at the top, followed by Code and Name columns. This
also applies to entity selections inside editable JSON rows and to multi-value
entity fields. Fixed application choices such as status, Lot/Serial and other
enumerations remain compact selects or segmented controls because they are not
rows from a master and therefore do not have a code/name catalog to search.

### Location parent selection follows the immediate hierarchy level

_Decided 2026-09-10: "when level 1 then no parent location and when level n then only locations with level n-1"._

`parent_location_id` is the one canonical hierarchy link and `location_level`
continues to be derived by the API, never typed by the user. A root Location
Type (Farm/level 1) has an empty `allowed_parent_types` list, so its form does
not show Parent Location. A non-root type requires a parent and its searchable
lookup contains only locations whose type is configured as the immediately
preceding level: Shed offers Farms; Pen offers Sheds. Allowed Parent Types is
itself a searchable multi-select over Location Types, not a comma-separated
free-text field.

---

## Open — Triple C's to answer, not ours

| Question                                                                                                                                                                                                          | Where it bites                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Animal code prefix: `PIG-YYYY-SEQ` (TDD row 7 + Animal Register template) or `ANM-YYYY-NNNNN` (BBP §2.1)?                                                                                                         | The number series, and every animal code already issued.                                                                                                                                                                                         |
| Does "weaning" mean the sow's event or the piglets' phase?                                                                                                                                                        | On the BBP's chain (Sow → Piglet Lot → Weaner Batch) the weaner phase belongs to a batch, not a sow.                                                                                                                                             |
| Residual value: a percentage (our column) or a per-kg rate (Bio Asset BBP, 20 Aug MOM)?                                                                                                                           | Amortisation and disposal gain/loss.                                                                                                                                                                                                             |
| Reporting currency: ZWL (§1.1 flowchart) or USD (§1.1 field spec)?                                                                                                                                                | Every report.                                                                                                                                                                                                                                    |
| ZWL or ZiG?                                                                                                                                                                                                       | The currency master.                                                                                                                                                                                                                             |
| The 47 reason codes — 3 exist. Mortality alone is specified as 21.                                                                                                                                                | Mortality, cull, return, scan-fail and selection entry screens.                                                                                                                                                                                  |
| Kill Sheet and DOA have **no tables**. The BBP gives the kill sheet a process (attached to the TO, carcass weights per line, invoice = Delivered Qty × Avg Carcass Weight × Price/KG) but no field specification. | Revenue, and the end of the traceability chain.                                                                                                                                                                                                  |
| Location code format — the template says only "Unique code per tenant".                                                                                                                                           | Our hierarchical scheme was an invention, and as of 2026-09-09 every seeded location carries it (`FARM-001/SHED-001/PEN-003`). If Triple C wants something else, the LOCATION series and `db-align-master-codes-to-series` are where it changes. |
| Is the cull flow in scope? Out-of-production date, cull date, reason, weight, write-off, and the 14-day INFO alert are all specified and none are built.                                                          | CULLED cannot be set anywhere today.                                                                                                                                                                                                             |

---

## Demo data may be synthetic when it is clearly demo-only

_Decided 2026-09-10._

The values written by the demo-only seed are not Triple C's production data.
Synthetic values are allowed there so that testers can exercise complete forms
and workflows before the client supplies its real records. They must remain
clearly identified as demo data, must not be copied into a production tenant,
and must not be described as client-provided facts or requirements. When Triple
C supplies real data, it replaces the synthetic dataset.

This does not weaken the standing rule against inventing client data: product
defaults, production seeds, migrations, and claims about Triple C still require
client evidence or Rishi's decision.

---

## Every master exposes the masters behind its dropdown options

_Decided 2026-09-12._

The row now labelled **Dropdown options** is derived from the select-entity
fields themselves, so a field added later needs no second place to remember.
The label was shortened by Rishi on 2026-09-14; the source-discovery decision
remains unchanged. Three
things it got wrong, all now fixed and covered by
`specs/master-data-lookup-chips.spec.ts`:

It read only top-level fields, so Item Attributes — reached only through Items'
Attribute Values row editor — was the one master the row never mentioned. It
truncated an endpoint at its first slash, which credits `/uom` for a reference
to `/uom/conversion`; the longest matching `apiBase` now wins. And it withheld
Business Central-owned catalogs from the row while the dialog offered those very
same masters as inline lookup cards.

**A BC-owned master is not read-only.** `readOnly` tracks administration
rights, not BC ownership, and until the Business Central integration is
connected every one of these catalogs is created and edited locally against our
own database — BC sync comes later. Items, Suppliers, GL Accounts and Cost
Centers therefore appear in the row like any other lookup; `BcOwnershipNotice`
still states the provenance. Withholding the chip while offering the card said
two different things about one catalog, and the card was the one telling the
truth.

An endpoint no master serves — `/setup/wizard/nobs`, `/costing-method`,
`/goods-receipt` — deliberately names nothing. NOB and LOB come from the setup
wizard, not from a master on the screen.

## Vaccination and medication are rows, not hand-typed JSON

_Decided 2026-09-12._

Both were `type: "json"` textareas on Breed Lifecycle Stages — someone typing
valid JSON by hand into a form. They are now `jsonRow` row editors, the
mechanism the codebase already had for exactly this.

The Breed Master workbook (MULTIPLIER and Porta) settles the shape. Management
filled `Vaccination Schedule` in as **five repeated columns** — "1st vaccine -
farrowsure (gilt) 25 weeks", "3rd vaccination (Every pregnancy cycle) 14 weeks
preg farrowsure", "Vaccine porcillis 11 weeks pregnant every pregnancy cycle".
Five columns is a spreadsheet saying "this is a list of unknown length", so it
is a list of rows.

The triggers are not one kind of number: some count from the animal's age in
weeks, some from weeks pregnant, and some recur every pregnancy cycle. So each
row carries a `trigger_type` (AGE_WEEKS / WEEKS_PREGNANT / PER_CYCLE) beside its
value. The template's own JSON example proposed a single `age_days`, which can
express only the first of the three.

Medication is a different thing and is shaped differently. The workbook's
Medication Table is symptom-driven, not dated — Problem → Symptom → Drug → Dose
→ Repeat, grouped by Suckling Piglets / Lactating Sows / Dry Sows. It is the
treatment card a stockman reads when an animal presents, so it carries no
trigger: the problem is the trigger. Dose stays free text because the card
records it per head and per kg both ("0.5ml", "1ml /10kg").

**The master holds the plan; the scheduler holds the dated instances** — which
is what the template says of the vaccination schedule: "Auto-populates scheduler
params on batch create." `breed_master.vaccination_schedule` is a third home for
the same fact, has never been exposed on any screen, and is NULL in every row;
it is to be dropped when the next migration batch runs.

## Exchange Rates lives in Master Data only

_Decided 2026-09-12._

The same screen was reachable at Master Data → Exchange Rates and at Finance →
Exchange Rates, over the same `/currency/rates` endpoint — one catalog under two
names. The Finance tab and its now-orphaned panel are removed.

The Finance placement rested on reading BBP-1 §1.1, which has Finance entering
the USD/ZWL rate by hand, as saying the screen belonged among the finance work.
§1.1 says who types the rate, not which menu it hangs from. The API settles it:
every rate route is gated on `MASTER_DATA`/`CURRENCY`, not on a finance
permission, so the move aligns the UI with the permission model that was already
in force.

## Shared sidebar routes keep one relative order across scopes

_Decided 2026-09-12._

Master Data sat 4th in company scope and 10th in an operational area, Batches
7th and 2nd, Livestock 8th and 4th. Same routes, same labels, different order —
so the muscle memory built in one scope was wrong in the other. Company scope
now follows the operational spine: Dashboard, Batches, Livestock, Inventory &
Stock, Finance & Costing, Master Data, then the company's own entities.

Only the _relative_ order of shared routes is locked, by
`specs/nav-scope-consistency.spec.ts`. Each scope keeps its own items and may
interleave them — Schedulers sits next to Batches in an operational area and
exists nowhere else. What a scope may not do is reshuffle the routes it has in
common with another.

Batches now carries the same icon in both scopes. It was Wheat in company scope
and Layers in an area, while Layers is also Operational Areas' icon — one item
with two icons, one icon meaning two items.

**Operational Areas and Company Settings stay top level, ungrouped.** Grouping
them under a Settings parent was proposed and rejected: a company is the entity
under the tenant, an operational area is only a scope for one LOB inside it, and
neither is the same kind of thing as the three area configuration screens that
operational scope collects under Settings.

The Notifications asymmetry is deliberate and stays: tenant and company scope
have it, an operational area does not.

## Animal Register is a master, and only a master

_Decided 2026-09-12. Not yet implemented._

Animal Register existed twice over the same `/animal` endpoint: Master Data →
Animal Register, and Livestock → Animal Register (`/livestock`, `animal-panel`).
Master Data keeps it; the Livestock entry goes.

`animal-panel` is the richer screen — it owns stage transition and the
medications view, which the Master Data screen does not have. Those two move to
Batches → Batch Animals, where the batch context already is. `/livestock` then
redirects to `/livestock/breeding`, and `specs/livestock-sections.spec.ts` —
which asserts the register owns the module root — changes with it.

Held back from the 2026-09-12 batch deliberately: `animal-panel` is 1096 lines
and `batch-animal-assignment-panel` is 1227, and a move between two files that
size does not belong in the same change as a nav reorder.

Not duplicates, verified: Batches → Batch Stages reads `/stage` but posts
`/batch/:id/transfer-stage`, so it is operational stage transition rather than
the Stages master. The RFID scanner, batch-animal assignment and stage
transition modals write to `/animal` but are operational actions, not a second
register.

## Item Tracking stays a three-way choice; "LOT AND SERIAL" imports as LOT

_Decided 2026-09-12._

The Item Master template's real rows use Item Tracking = "LOT AND SERIAL" on
several feed items (Creep-3 Lacto, Creep1-Lacto, Creep2-Lacto). That contradicts
the 2026-09-09 decision that TDD row 11's one three-way choice — LOT, SERIAL or
neither — is what the form may express, reconciled against the two independent
boolean columns the table carries.

The 2026-09-09 decision stands. Those items import as LOT, and the mapping is
recorded here rather than silently applied, because it is a narrowing of what
the client's sheet says.

## CRATE is a location type under SHED

_Decided 2026-09-12. Not yet implemented._

Porta's Location Master has 89 rows of type CRATE — farrowing and service-line
crates, capacity 1 — under its houses. `location_type_master` has FARM, SHED,
PEN, SILO, STORE, CAGE and QUARANTINE, but no CRATE. CRATE is added with
`allowed_parent_types` of `["SHED"]`.

Not mapped onto CAGE, which is poultry vocabulary and would make the screens say
something the farm does not. Not mapped onto PEN either: the capacity data
separates them plainly — a crate holds 1, a pen holds 34 to 39.

---

## Open — pending Rishi, from the 2026-09-12 template review

Read only the MULTIPLIER and PortaMasterTemplates folders, as instructed. Seven
other farms (Grasmere, Lionshead, Lionshead Extensions, Learig, Richlands, Villa
Franca, AI Station) have the same four templates and were not opened.

| Question                                                                                                                                                                                                                                                                                                                                 | Where it bites                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Do MULTIPLIER and PORTA FARM become two top-level locations under Triple C, replacing the single `FARM-001` "Triple C Farm" placeholder?                                                                                                                                                                                                 | Every location, and the farm each batch runs on. The real addresses are Grasmere Farm, Norton and Kintyre Estate, Norton.                                                |
| The other seven farms — same treatment later, or out of scope?                                                                                                                                                                                                                                                                           | Whether the location loader is written for two farms or nine.                                                                                                            |
| The ~17 Breed Master KPI columns — `avg litter total born`, `# born dead`, `# mummified`, pre-wean mortality %, total litter mass weaned, `w/s/y`, litter index, empty days, 70-day weight and gain, weaner FCE and mortality, grower FCE, mortality and ADG, AVG CDM to Colcom. A KPI/target master, or fields on Breed?                | These are performance targets, not breed genetics. `KPI Triple C Pigs_SUBMISSIONS.xlsx` exists and has not been opened.                                                  |
| `Period From`/`Period To` on the lifecycle sheets are natural language, not numbers: "from service week", "15 weeks pregnant", "Thursday day of weaning", "weekly farrow batch". `Calculation Unit` includes "Service week". Add a free-text anchor beside the numeric range, or normalise to numbers and keep the sheet text as a note? | `breed_lifecycle_stages.period_from`/`period_to` are numeric. Until this is settled the client's lifecycle data cannot be loaded.                                        |
| Breed Lifecycle Stages rows in the templates are per **(breed, stage, location, feed silo)** — the same stage repeats once per pen, crate or house (MDS-01…16, MWH-01…06, MGH-01…10), each pinning the silo to draw feed from. Our table has neither `location_id` nor silo columns.                                                     | The same blocker as above, and the reason a single "Weaner" row cannot hold the data.                                                                                    |
| Location Master carries a Silo/Store name-number (`MGH1`, `PSL FS - 01`) and a "Feed in Bags" yes/no per location. Neither has a column.                                                                                                                                                                                                 | Silo-level feed tracking and the bagged-vs-bulk distinction the lifecycle sheets depend on.                                                                              |
| Should `masterScopeConditions` scope master data by farm? `operational_area_master.farm_id` exists and is populated, and the service joins it, but the scope function filters only on tenant, company, NOB and LOB.                                                                                                                      | Rishi: "the top level location is the location of the actual farm on which the operations would be running and the things would be according to the top level location." |

---

## Master lists are sorted, filtered and paged in SQL

_Decided 2026-09-12._

Every master list asked the API for `limit=200`, never sent an offset, and cut
pages out of the result in the browser. Sixteen of the seventeen master services
had no `orderBy` at all, so the order rows came back in was whatever MySQL
chose and could differ between two loads of the same page — which is why the
Items list read LIVESTOCK, VACCINE, RAW_MATERIAL-0002, RAW_MATERIAL-PROTEIN.

That survives demo data and fails on the client's. MULTIPLIER's location
template is **508** rows and Porta's **191**: the Locations list would have shown
200 of 699 with no way to reach the rest, and a filter applied in the browser
would only ever have searched those 200. Adding filters on top of that window
would have made it look like it worked while hiding two thirds of the farm.

So `common/master-list-query.ts` holds one contract for every master:
`sort`, `dir`, `filter[column]`, `limit`, `offset`, with `total` returned beside
the rows. `data` stays the array it always was, so no existing caller breaks;
total/limit/offset are new siblings. Sorting falls back to the master's own code
column, so a list is never unordered even when nothing is asked for.

**Every filter and sort key is checked against the table's real columns and
refused by name if it is not one.** A filter that appears to be applied and is
not is the worst of the three outcomes, because the list then reads as an answer.
This was not theoretical: the first version of the helper skipped columns that
the service also exposed under a camelCase name of its own, to avoid filtering
twice — and `filter[location_type]=PEN` duly returned all 18 locations and
reported success. Applying both is harmless; two identical conditions AND to the
same result. Only `tenant_id` and `company_id` are refused, because the
workspace sets them.

**Express 5 was the reason bracket syntax did not arrive at all.** Nest 11 ships
Express 5, which defaults `query parser` to `simple` where Express 4 defaulted to
`extended`; `filter[location_type]=PEN` arrived as one flat key literally named
`filter[location_type]` and the whitelisting ValidationPipe rejected it as an
unknown property. `main.ts` sets the parser back to `extended`.

## Item classification is on the Item list

_Decided 2026-09-12._

The list showed Code, Name, Type and UOM, so the category an item was filed
under could not be seen without opening it — though the type, category and
sub-category are the three questions the form asks and the three segments the
item's own code is built from. Category and Sub Category are now columns.

`item_master.category_id` holds a UUID, and a list rendering it raw shows the
reader a UUID, so `findAll` left-joins `item_category_master` for
`category_code`. Resolving it per row from the client would have been one
request per row. `sub_category` needs no join: it already stores the child
category's own code, which is what makes it readable as it stands. The join also
makes Category filterable in SQL.

## Lookup chips follow the form, not the registry

_Decided 2026-09-12._

The row now labelled **Dropdown options** listed masters in the order they
happen to sit in `MASTER_DATA_CONFIGS`, so the Item screen read Item Categories
before Item Types — the opposite of the order the form asks, where Item Type
comes first and
Category cannot be answered until it is. The row is now ordered by field
position, with any master that declares `lookupFor` without owning a field on
the screen following in registry order.

## Only MULTIPLIER and Porta are seeded

_Decided 2026-09-12._

Nine farms submitted master templates. Only MULTIPLIER and PORTA FARM are
seeded; the other seven (Grasmere, Lionshead, Lionshead Extensions, Learig,
Richlands, Villa Franca, AI Station) are not, and their templates were not
opened.

Four decisions the seed rests on:

- **The client's own location codes**, exactly as submitted — `MUL100`,
  `MUGR1`, `MUGR1P1`, `POR100`, `PGH1`, `PSLCr1`. These are what farm staff use
  and what the sow cards reference. The LOCATION number series stops generating
  codes for seeded rows, and `decisions.md`'s open question on location code
  format closes: the templates answered it.
- **The 18 synthetic locations are replaced**, not kept alongside. "Triple C
  Farm" and its invented pens go; MULTIPLIER and PORTA FARM become the estate.
  Consistent with the standing rule that real client data replaces the synthetic
  dataset. Destructive, so the script follows the house shape — read-only by
  default, `--verify` inside a rolled-back transaction, `--apply` to commit —
  and the plan is reviewed before it commits.
- **HECTARE is added to `uom_master`; NUMBERS maps to the existing HEAD.**
  MULTIPLIER's farm area is in hectares and there is no equivalent unit, so it
  is genuinely missing. Capacity in "NUMBERS" is a headcount of animals and HEAD
  already means exactly that, so it maps rather than adding a near-duplicate.
- **CRATE, silo name and feed-in-bags are migrated first.** Porta has 89 crates
  and no CRATE type exists; the templates also carry a silo/store name-number
  (`MGH1`, `PSL FS - 01`) and a per-location "Feed in Bags" flag with no columns.
  Without them the location data would load with those fields dropped.

## The list contract reached every master by probing, not by reading

_Recorded 2026-09-12._

Rolling the contract out across 22 master endpoints turned up two failures that
tests and typecheck both passed:

**Four masters accepted `filter[column]` and ignored it.** Their DTOs extended
the shared base, so the parameter validated; their services never applied it. So
`filter[item_type]=FEED` returned all 28 items with a 200 — the silent-ignore
failure this contract was written to prevent, reproduced by the rollout itself.
`/location-type`, `/animal`, `/item` and `/reason` were wired; `/currency` was
found the same way on the second pass.

**Every endpoint is now probed for three things, not one:** that it sorts, that a
real filter narrows the result, and that a nonsense column is refused with a 400.
The third is the one that catches a service whose DTO has run ahead of it — a
list that accepts a filter it does not apply looks like an answer. A service is
not considered wired until a bogus column returns 400 from it.

**`location_type_master` keeps its own ordering first.** Its `company_id IS NULL`
sort is a precedence rule, not a preference — the dedupe below it pairs tenant
templates against company overrides and depends on that order. A caller's sort is
applied within it rather than replacing it.

Masters not reached, deliberately: `farm`, `shed` and `warehouse` (read-only
views over `location_master`, not master-data screens), `plan` and `journal`.
Their DTOs accept the parameters but their services do not apply them, so they
must be wired before any screen offers filters over them.

---

## MULTIPLIER and Porta are loaded; 453 rows wait on Triple C

_Applied 2026-09-12 via `nx run api:db-seed-farm-locations --apply`._

250 of the 703 submitted location rows are in `tenant_devco`: MULTIPLIER 75 of
512, Porta 175 of 191. `docs/triple-c-location-code-queries.md` lists every one
of the 453 that could not be loaded, with its code, type, SUB-LOC and the reason.

**Why so few.** Both templates require "Unique code per tenant" for Location
Code, and neither delivers it. MULTIPLIER's codes omit the parent: `MUP1` is
five pens, one in each farrowing house FH1–FH5, all named "PEN 1"; `MUWN1` is
six weaner houses with different areas (66.5, 66.5, 70.02, 70.02, 66.5, 66.5
m²), so six places under one code; `MUFHE` is five farrowing houses. Porta's
problem is different and smaller: `PGH2`, `PGH3`, `PGH4`, `PFH1` and `PFH2` are
each used once for a Porta Grower House and once for a Porta Gilt House, because
both abbreviate to PGH. Four MULTIPLIER rows have a code and a pen name but a
blank Location Type.

**The cascade is why 453 and not 232.** A duplicated shed code makes its children
unplaceable too — 221 of the blocked rows are pens and cages whose parent shed
could not be identified. Counting only the directly duplicated rows understated
it by nearly half.

Nothing was renamed, derived or guessed. Deriving `MUFH1P1` from `MUP1` + `FH1`
would be minting client identifiers, and only Triple C knows whether `MUWN1` ×6
is six houses or one house typed six times.

**What the seed does.** Parents first, keyed on `location_code`, so a re-run
updates in place rather than duplicating — the script is re-runnable the moment
corrected codes arrive. Hierarchy comes from code prefix (`MUGR1P1` under
`MUGR1`), which placed every loadable child unambiguously. It adds `HECTARE` to
`uom_master` (MULTIPLIER states its farm area in hectares and no equivalent
existed) and `CRATE` to `location_type_master`, each in both scopes, matching how
every other lookup is held here. Capacity in "NUMBERS" maps to the existing
`HEAD`.

**The synthetic farm is switched off, not deleted.** 59 rows point at it — 27
animals, 5 batches, 5 mortality records, 6 inventory ledger lines, 4 breeds, the
goods receipts and the operational area itself. A delete is blocked by those
foreign keys and forcing it would strand every one of them. All 27 animals still
resolve to a location after the run. `PIGGERY-01` now points at MULTIPLIER.

Retirement targets the demo codes specifically — `FARM-001` and
`FARM-001/%` — not "everything not in the seed", which on a second run would
switch off every location added since the first.

**`storage_name` and `feed_in_bags`** are now on the Location form, not just in
the table: the silo's own name-number (`MGH1`, `PSL FS - 01`) shown only when
Storage Location is set, and the bagged-vs-bulk flag both templates carry per
location.

MULTIPLIER's 97 housing rows are typed `CAGE` while Porta's 89 are `CRATE`. Both
types now exist. Whether the two farms mean different things by them is a
question for Triple C, not an inference for us.

---

## Resources and breeds seeded; master lists report a real total

_2026-09-13._

**Resources and breeds.** `db-seed-farm-masters` loads 16 of 44 submitted
resource rows and 2 of 4 breeds — Z-Line-Sow to MULTIPLIER, TN-70-Sow to PORTA,
each linked to its farm. The synthetic `RES-00n` resources and the four demo
breeds are switched off, not deleted: 27 animals and 72 lifecycle-stage rows
point at those breeds.

The shortfall is the templates again. `resource_code`, `resource_name` and
`resource_type` are all mandatory and all NOT NULL; **MULTIPLIER's resource
sheet carries no codes at all**, and Porta left Resource Type blank on most
rows. "Teaser Boar" has no Breed Code on either farm.

Four values were deliberately not stored, and are questions rather than data:

- **Farrowing Rate %** — template example `85.00`, farms wrote `0.9` and `0.93`.
  A 0.9% farrowing rate is impossible and 90% is ordinary, so the cell holds a
  fraction in a percent column. Storing it would make every report quoting it
  wrong.
- **Boar Doses Per Week** — example `4.00`, farms wrote `36` and `74`. Per stud
  rather than per boar, most likely; unconfirmed.
- **Residual Value Amount** reads "accounts" — who decides it, not a number.
- **`breed_type`** is in neither template but the column is NOT NULL. Both rows
  were given `MEAT`, matching every piggery breed already here. Both are
  maternal lines and `BREEDER` exists, so this is flagged, not settled.

The Resource template's "Number" column has no field in `resource_master`. Every
row loaded is a Porta row with Number = 1, already listed individually, so
nothing was lost — but MULTIPLIER's "Heaters ×6" would need six rows or a
quantity field.

**Exact totals.** Twelve masters now return `total` beside their rows —
location, item, item-category, item-type, item-attribute, customer, disease,
feed-formula, resource, gl-account, gl-mapping, cost-center. Nine still do not
(uom, supplier, breed, species, reason, stage, number-series, currency, animal);
their list queries have shapes the shared helper does not fit — several hold more
than one list method in a file, and `item` needed a hand-written count because it
joins the category. Those nine page and filter correctly; only the pager's count
is approximate. `data` remains an array on every one of the 21, so no caller
broke.

**The API dev server had been serving a stale bundle since 00:46.** Its Nx
watcher had died, so `dist/main.js` predated hours of committed source. Two
verifications in that window passed against old code. Restarted by the PID
`lsof -ti :2877` confirmed, after stopping the orphaned `nx serve` wrapper that
still held the task lock. Worth checking `stat dist/main.js` against source
mtimes when a change appears not to take.

---

## Column filters are a set, taken behind a drawer

_Decided 2026-09-13._

The search box in the toolbar narrows on every keystroke: it is one field over
the whole list, and typing is the interaction. Column filters are not that —
they are several decisions taken together — so they moved out of the always-on
row under the headers and into a right-hand Drawer behind a Filter button.

Nothing applies until **Apply**. The drawer edits a draft; Apply is the single
point where the draft becomes the live filter. That is what lets someone set
four columns and pay for one refetch instead of four, and back out of a
half-built filter by closing the panel. **Reset** clears everything and closes.
The button carries a badge with the number of filters actually in force, so a
narrowed list never looks like the whole list.

**One filter body, two shells, chosen by width.** At `lg` and above it is a
second grid column beside the table — the shape the Animal detail panel already
uses — so the rows being filtered stay visible and the panel stays open after
Apply to be refined. Below `lg` the same fields interrupt as a dialog, because a
340px side column would leave the table too narrow to read; there Apply closes
it and hands the list back.

Two earlier attempts were wrong. The first used `components/ui/drawer`, which
portals over a scrim and buries the rows behind the thing filtering them. The
second put the in-page column behind `xl` (1280px), so on a 1200px window the
panel silently stacked _below_ the table, off screen — it looked like the button
did nothing. The breakpoint is `lg` (1024) now, matched by `useIsDesktop()` so
the grid and the shell can never disagree about which one is showing.

Rendered once, never twice: a `hidden lg:block` pair would mount both shells and
duplicate every input's id and focus trap.

The toolbar search stays where it is: common search in the main search bar,
everything else in the panel.

**Filter labels come from the field, not the column head.** A table header is
read together with the values under it, so Stages heads its sequence column "#"
and is perfectly clear; stripped of that column and put on a filter input, "#"
says nothing. The field behind it calls itself "Display Order", which is the
name the panel uses.

## Arun's branches, reviewed 2026-09-13

`origin/arun_new` is the live one — last commit 2026-09-10, 5 ahead of `neroen`
and 7 behind. It is **remote-only**, which is why a `git branch` listing misses
it. `arun.pratap` (2026-07-30), `arun.pratap1` (2026-08-13) and
`arun.pratap2` (2026-08-18) are stale and hold nothing worth recovering: their
master-data module is the ancestor of ours, their `app/console/*` tree was
replaced by `(app)/`, their Medicine master is correctly superseded by
item_type MEDICINE per BBP-1 §1.5, and their farm/shed/warehouse specs test a
`create()` those services no longer have.

**What is on `arun_new`:**

- **The scheduler is rebuilt, not adjusted.** `scheduler_master` and
  `scheduler_parameter_line` are dropped and replaced by `scheduler_header` +
  `scheduler_line`, and `batch_header.scheduler_id` goes with them. The
  semantics change: `scheduler_header` carries `batch_id` and `stage_id` NOT
  NULL, so a scheduler belongs to one batch and stage rather than being a
  reusable template. `scheduler_line.parameter_name` becomes `activity_name`.
- **An Activity master** — `/activity`, full API and UI, migration
  `0089_activity_master.sql`, a seed script, `line_type` of CONSUMPTION /
  OUTPUT / DESCRIPTIVE / OVERHEAD / RESOURCE / TRANSFER. Neither the module nor
  the table exists on our side.
- **Batch follows the scheduler** — the batch header gains `stage_id` and reads
  stages from Stage Master per LOB instead of a fixed enum; data entry is driven
  by each line's `line_type`.
- **`SearchableEntitySelect`** and a `searchable?: boolean` field flag, for
  catalogs long enough that a native dropdown stops being usable.

**The branches cannot merge cleanly.** Both forked at 0085 and both wrote an
0086 and an 0087 with different content — ours are currency and the location
columns, his are the scheduler replacement and its gap fixes. Drizzle tracks
applied migrations by tag in `_journal.json`, so one side must be renumbered and
both snapshots regenerated. Seventeen files are touched by both, including
`schema.ts`, `MasterDataTable.tsx`, `configs.ts`, `types.ts`, `translations.ts`,
`location.service.ts` and `layout.tsx`.

**Rishi's call, 2026-09-13: leave it entirely for now.** Nothing of his has been
merged or modified. The collision grows with every commit on either side, so
this is deferred, not resolved.

## Sorting was accepted and ignored on three masters

_Fixed 2026-09-13._

Clicking a column header did nothing on Stages, Number Series and Animal
Register. The API answered 200 to `sort=stage_code&dir=desc` and returned the
same rows in the same order.

The cause was my own rollout. The script that wired the list contract skipped
any service that already had an `orderBy`, on the reasoning that it was
"already ordered" — so those three kept a hardcoded sort while their DTOs
happily accepted `sort` and `dir`. The same silent-ignore failure as the
filters, in the same week, found the same way: by asking the endpoint for
ascending and descending and noticing the answers matched.

Stage keeps `stage_sequence` as its default and Number Series keeps its
tenant-template precedence; the caller's sort is applied within those rather
than replacing them. Animal Register had no `ORDER BY` at all.

**Test sort by comparing asc against desc, never by checking for a 200.** A
sorted and an unsorted list look identical from a status code.

## A list column shows its values, not its JSON

_Fixed 2026-09-13._

`displayValue` sent every object through `JSON.stringify`, so the Currencies
list rendered the euro's countries as `["DE","FR","NL"]` — brackets, quotes and
all — and every other multi-value column with it. Arrays now join on ", ", and
an empty one reads as "—" like any other empty cell.

---

## Countries are a master now

_Decided 2026-09-13._

Countries could be read and never added from the console. `country_master`
holds 25 rows, `country_codes` on Currencies picks from them, and Suppliers and
Customers record a country as **free text** — the same fact chosen from a list
in one master and typed by hand in two others. Countries had no entry in
`MASTER_DATA_CONFIGS`, so no screen, and no chip in "Dropdown options come
from" either, which is what made it look unlike every other selection source.

It is a master now, under Finance, with the ISO2/ISO3 codes, name, dialing code
and flag. Its list answers the shared contract — sort, `filter[column]`,
paging, a total — where `listCountries()` previously took no query at all and
returned every active row.

**It stopped forcing `isActive`.** A master list has to show a blocked row so it
can be found and restored; the pickers that consume it pass `isActive=true`
themselves, as they already do everywhere else.

**The response is now the standard envelope, and two callers had to change.**
`/country` used to answer with a bare array — the console layout's onboarding
wizard and `/admin/masters` both assigned it straight into state. Both now take
`data` out of the envelope.

**Adding one is still `SystemAdminGuard`.** Countries were already addable, from
`/admin/masters` ("Master Registries"), which is the platform admin area rather
than the tenant console. So the new screen lists and edits nothing for a Tenant
Admin — Add will 403 until that guard is relaxed. `CountryService` reads the
**tenant** database, so a country added here would belong to this tenant alone,
which is an argument for relaxing it; that is a permissions decision, not ours.

## Eight masters have no page of their own

`MASTER_DATA_CONFIGS` holds 25 masters. Thirteen are `isPrimary` and appear in
the Master Data sub-nav; four are tabs of another master. The remaining eight —
Location Types, Item Categories, Item Types, Species, Diseases, Feed Formulas,
Customers, GL Mappings — are reachable only as a lookup card or chip inside
another master's screen. Recorded because it is not obvious from the sub-nav,
and because "why is X not listed" has now been asked twice.

## The bottom of a long list could sit under a scrollbar

_Fixed 2026-09-13._

Scrolled to its limit, a master list's last row was not visible — there was
nothing further to scroll and the row was still underneath something.

It does not reproduce in headless Chromium, which is why an earlier check
passed it: headless overlays its scrollbars, and this only happens when macOS
is set to show them always. Then the content scroller's bar takes 15px out of
the width the moment the list is long enough to scroll, that squeeze pushes a
wide table into needing a horizontal scrollbar of its own, and that bar lands
across the last row. The list has genuinely bottomed out, so scrolling further
does nothing.

Two changes, both of which hold whichever way the setting is:

- `scrollbar-gutter: stable` on the content region, so the gutter is reserved
  whether or not the bar is showing and the table is measured against the width
  it will actually have.
- `ConsolePage` bottom padding from `pb-6` to `pb-10`, so the last row never
  finishes flush against the scroller's edge where an overlay — a horizontal
  scrollbar, the floating assistant button — can cover it.

Verified by forcing 15px classic scrollbars in the page and scrolling to the
limit: the last row and the whole pagination bar clear the bottom by 94px.

**Reproduce environment-dependent layout bugs with the environment forced.** A
headless browser is not the reader's browser, and scrollbar behaviour is one of
the places they differ most.

## Countries is a sheet of the Currencies workbook

_Corrected 2026-09-13._

Countries was added as its own entry in the Master Data sidebar. Wrong: a
country is only ever reached through the thing that needs it — which currency
is legal tender where, which country a supplier sits in — so it is a tab beside
Exchange Rates, not a master of its own. Rishi's call.

It also shipped broken for one turn. `MasterDataTable` sends the active company
on every list request, `QueryCountryDto` did not declare `companyId`, and the
whitelisting ValidationPipe answered "property companyId should not exist" — so
the screen rendered "No countries yet" over 25 rows that were there all along.
The DTO now accepts it and documents that it is not applied: `country_master`
has no `company_id`, because countries are tenant-wide reference data, the same
list for every company under the tenant.

---

## arun_new is merged: scheduler per batch and stage, plus the activity master

_Merged 2026-09-13._

Rishi's data-entry spec — a scheduler per batch and stage, activities carrying a
default item and quantity the operator edits — is the model already built on
`arun_new`. A dry-run merge in a throwaway worktree measured the cost: **7
conflicted files, of which 3 are generated drizzle metadata, leaving 13 hunks
and 138 lines of hand-resolution** — against roughly 3,300 lines to rebuild the
same schema and UI, with the same collision still to come. So his work is the
foundation.

`scheduler_master` and `scheduler_parameter_line` are gone, replaced by
`scheduler_header` (with `batch_id` and `stage_id` NOT NULL) and
`scheduler_line`. `activity_master` arrives with them — 58 seeded activities,
each carrying the default item, resource, occurrence and quantity basis that a
scheduler line copies when created. Note the copy: `scheduler_line` has no
`activity_id`, so renaming an activity later does not touch existing lines.

**His four migrations are kept as written, renumbered 0088-0091** to follow our
already-applied 0086/0087. Not regenerated: they encode column _renames_
(`spl_id` → `line_id`, `parameter_name` → `activity_name`) which drizzle-kit can
only resolve by asking a human, and a regenerated migration would drop and
recreate those columns instead, losing what is in them.

**His branch never had a working snapshot chain.** All five of his snapshots
still describe `scheduler_master` and know nothing of `scheduler_header` or
`activity_master` — those migrations were hand-written and the chain was never
regenerated. Ours therefore ends at `0087` and is stale for 0088-0091. The next
`drizzle-kit generate` must be run in a real terminal so the rename prompts can
be answered; run headless it simply fails.

Three conflicts were resolved against his side, each for a reason:

- **`itemType=LIVING_ASSET`** on Animal Register's Item picker. No such item
  type exists here — the ten seeded types are BY_PRODUCT..VACCINE and zero items
  carry it — so that required picker would have been permanently empty. Ours
  (`LIVESTOCK`) stands, along with the `visibleWhen`/`requiredWhen` pairs that
  stop a born-on-farm piglet being asked for a goods receipt.
- **A plain `<select>`** in place of `EntityLookupField`. Ours already opens a
  searchable picker, so a long catalog stays usable without anyone marking the
  field `searchable` first. His `searchable` branch is kept for fields that set
  it, and his `SearchableEntitySelect` with it.
- **The company nav order.** His edit re-listed the spine in the old order to
  slot Schedulers in; ours is what `nav-scope-consistency.spec.ts` enforces.
  Schedulers is kept, placed next to Batches in both scopes — which is now
  literally true of the data, since a scheduler belongs to a batch and a stage.

`activity_master`'s own list was wired into the shared contract after the merge:
it answered no `total` and rejected `filter[column]`, being older than that work.

**Measure a merge before arguing about it.** The estimate from reading the file
list was 17 conflicts; the dry run found 7, and most of those were generated
files nobody hand-edits.

## Foundation posting repairs precede feature work

_Rishi's instruction, 2026-09-14; handoff §2 F1–F4._

An omitted GL dimension imposes no constraint; a supplied dimension matches its
value or a NULL wildcard. The old predicate demanded NULL when callers omitted
valuation, rejecting every batch cost against the seeded mappings. Removed the
demo detail seed's FIFO/category/Gestation pins and repaired the existing 29
company mappings using `db-repair-demo-gl-dimensions`: reviewed `--verify` first,
then `--apply`. MySQL reports 29/29 wildcard valuation, category and stage;
NOB/LOB and account assignments remain as they were. The regression test failed
on the old SQL predicate and all five GL tests pass with the fix. Live posting
verification follows F2/F3; this entry does not claim it has run yet.

These are technical repairs explicitly requested by Rishi, not new client
accounting rules. Farm-access design remains deferred pending his scoping answer.

_F2, 2026-09-14._ FIFO now refuses insufficient stock with a 400; no demo flag
or automatic opening layer is retained. Layer selection also requires the
issuing company, which it previously omitted. Two focused tests pass, including
the shortfall case observed returning a made-up cost before the fix. Existing
historical AUTO-STOCK-REPLENISH rows are not silently deleted; their provenance
and downstream applications will be reported during live verification.

_F3/F4, 2026-09-14._ Posting owns one transaction across document status,
FIFO, GL, batch/daily records and audit. Nested services join it through a
child CLS context; request context is restored afterward. Consumption edits
reverse the original FIFO applications and GL accounts, retain compensating
history, then post the replacement atomically. Repeating the same daily entry
is idempotent. Posted daily output/overhead/resource/transfer edits that need
their own reversal are refused rather than double-posted; those correction
workflows remain work to do. This is our integrity safeguard, not a new client
process requirement.

Review found that old cost calculations used absolute amounts and would count
a reversal as a second cost. Negative consumption quantities now subtract the
cost while positive legacy seed amounts remain compatible. Daily lot numbers
now reach exact-lot FIFO and the ledger; an unavailable lot is refused and the
whole correction rolls back. Health approval takes the batch lock before its
first snapshot read so concurrent approvals cannot reuse stale capitalization.

All five requested documents ran through the rebuilt API and were read back
from MySQL, followed by daily correction/retry, failed multi-line issue,
no-valuation overhead and failed dedicated health approval. Exact identifiers,
amounts, retained diagnostic rows, and unverified paths are recorded in
`docs/VERIFICATION-2026-09-14-foundation.md`. These are labelled demo tests, not
client operations. F5/F6 and farm-access design were not started.

## 2026-09-14 — Health approval must post before its decision commits (F5)

Rishi authorized continuing the handoff foundations in working phases. The generic
approval route used by the web now dispatches unscheduled health treatments to the
same batch posting path as dedicated approval. Request, stock, batch cost, journal
and decision share one transaction; approval/rejection/withdrawal lock the request.
An ambiguous, missing or inactive company medicine/vaccine, or a changed stock
unit, refuses approval. No default unit is invented. Existing requests store item
names, so name changes can require correcting a request; no schema redesign was
introduced. Farm-wise access design remains pending Rishi's scope answer.

Live API/MySQL evidence: HLT-UNS-2026-0002 approved through `/approval/:id/approve`
created one 1 PACK Tylosin issue costing 350 and JE-000017, then repeated approval
refused without extra rows. HLT-UNS-2026-0003 requested 1000 PACK; generic approval
refused shortage and left PENDING/decided_at NULL with counts unchanged. These are
explicit DEMO VERIFICATION records, not client clinical events.

## 2026-09-14 — Explicit treatment stock and one withdrawal check (F6)

Handoff F6 exposed arbitrary medicine selection. Treatments now select an existing
active company medicine/vaccine and explicitly enter the stock quantity per animal;
the unit comes from that item's primary stock unit. The API refuses missing item,
nonpositive quantity, mismatched treatment unit, and inactive/wrong-batch animals.
No clinical diagnosis, veterinarian, route or withdrawal duration is invented.
Unrecorded withdrawal displays as unrecorded, not zero. Failed writes remain errors;
only acknowledged postings appear in the list, and partial multi-animal failure
retains only unsaved animals for retry. An absent posting reference disables retry
until reload/reconciliation.

Driving the newly working path exposed that AnimalService's slaughter check and
lookup badge read only standalone medication logs. Both now also read the existing
batch treatment rows, using recorded withdrawal days when supplied and master days
otherwise. The latest expiry per item wins; a later shorter dose cannot erase an
earlier longer withdrawal. Treatment and disposal lock the same animal, and disposal
is transactional. This is an integrity repair, not a new clinical policy. Standalone
medication-entry concurrency and undocumented clinical rules are not claimed fixed.

Verified with an explicitly labelled diagnostic vaccine treatment on demo SOW-LW-018:
1 DOSE at 85 from DEMO-F6-20260914, recorded diagnostic withdrawal 1 day (not a client
prescription). Lookup showed 1 day remaining and slaughter refused; MySQL retained
active/PREGNANT with no disposal. Full IDs and remaining limitations are in
VERIFICATION-2026-09-14-health.md.

## 2026-09-14 — Consistent data-entry dialog frames

Rishi requested the same width and height for dialogs with fields, referencing
Microsoft BC, and authorized a better design without another approval round.
Use one shared responsive Dialog frame: maximum 1120 × 768 CSS pixels, 24px
viewport margins on desktop, full viewport below 640px. Header and actions stay
fixed while fields scroll. Short confirmations can explicitly use compact
presentation. This supersedes field-count-based widths and creation drawers.
Treatment groups context/animal selection separately from prescription/stock.
Company and user creation adopt the same frame with native form-associated
footer submit buttons. Removed fictional name/email and Indian phone examples
encountered in user creation; no replacement client data was invented.

Verification: drove treatment and user creation in the running web app at a
measured 1280 × 800 viewport; both frames were 1120 × 752 at (80,24).
Treatment also checked at measured 834 × 1112 (786 × 768 frame) and 480 × 844
(full-screen frame, no horizontal overflow, Save visible). The in-app viewport
control clamped the attempted narrower phone test to 480 CSS pixels, so 390px
is not claimed as verified. Scrolling exposed the veterinarian field while
keeping actions pinned. Escape restored focus to Invite User; Escape from the
medicine picker closed only the picker and returned focus to treatment-item.
Web: 156 tests/24 suites and typecheck passed. The health dialog test mock had
to render the existing footer contract after actions moved there.
No API or database writes were made for this presentation change. Not every
individual form was manually opened; company creation submission and narrow
390px layout remain unverified. Existing foundation/health write-path evidence
remains in the separate verification reports. Both dev servers were left up.

## Operational area and farm are separate access dimensions

_Decided 2026-09-14 by Rishi._

The earlier decision in this section incorrectly treated
`operational_area_master.farm_id` as the farm boundary and kept every master
outside farm scope. Rishi clarified the model after that decision, so this text
supersedes it.

An operational area represents a line of business across all of its farms in a
company. For the current scope, `PIGGERY-01` represents Piggery and is not tied
to one farm. A farm is a separate top-level Location Master record, with the
current dynamic hierarchy FARM → SHED → PEN.

- A tenant admin sees every company and farm in the tenant.
- A company admin sees every farm in that company.
- An operational admin sees the assigned operational area/LOB across all farms
  in that company; only Piggery is in scope now.
- A standard user/farm worker is restricted to exactly one assigned farm.

Farm scope applies to operational records and to masters whose meaning is
explicitly farm-specific. Breed Master is farm-specific: Location (farm) is
required because lifecycle, growth-performance and productive-life values may
differ by altitude even for the same breed name. A batch selects one farm. An
animal requires a breed and derives its farm from that breed; its batch and
physical location must match.

Ordinary shared masters keep their existing tenant/company/NOB/LOB scope. A
standard user's farm assignment does not turn every master into a farm-specific
copy.

The API must enforce these boundaries for reads and writes. Client headers and
filtered selectors are not authorization.

## Master pages and master-backed selection use one interaction system

_Decided 2026-09-14 by Rishi._

Every master page uses the same intentional composition: title in the sticky
header, breadcrumb beneath it, no repeated heading or filler description in the
body, then active-tab Search/Filters/Create, true child-view tabs, a
**Dropdown options** row, and the table. Only the table rows scroll; its header
and footer remain visible, and the footer shows range/total, page size, current
page/total pages and previous/next controls.

The relationship label is exactly **Dropdown options** on every master. Do not
write “Related masters:” or “Dropdown options come from”. Its chips expose the
masters used by the active page. Location can appear there for Breed even
though Location is itself a primary master; its canonical Location page remains
available. Supporting option masters such as Species and Diseases do not need
permanent sidebar entries solely for management.

Master-backed fields use an anchored searchable selector below the field for
normal selection, not a centered page dialog. The selector shows Code and Name
by default and adds the identifying columns required by the relationship. The
Animal Breed selector shows Breed Code, Breed Name, Location Code and Location
Name. Add new and View full list sit below the options. View full list, or a
Dropdown options chip, opens the full searchable/selectable management dialog.
The old collapsed lookup cards are removed from creation forms. This pattern
applies to all masters; fixed enums remain ordinary controls.

Data-entry dialogs have footer Cancel/primary actions, no top-right X and no
backdrop dismissal. View-only dialogs have an X and no redundant Close button.
Destructive confirmations have Cancel/destructive actions and no X. On wide
screens the primary and contextual sidebars are visible together; on small
screens one drawer switches between the two navigation levels.

## Logins: authorization rules settled while fixing item 1

_Decided 2026-09-14._

**One ladder for user types.** `common/user-type-hierarchy.ts` is the single
answer to "may this person hand out this access": only a type strictly below
your own, never SYSTEM_ADMIN through a tenant API, never your own type, and never
against a user at or above you. `POST /user`, `PUT /user`, delete and
deactivate use it. `register-admin` still spells the same rule out inline.

**A role is access, so role assignment obeys the ladder too.** A role that is
SUPER_ADMIN, or carries an ALL wildcard under any name, needs a tenant-level
admin to assign or write. Otherwise the user-type fix is bypassed through roles.

**Only permission-bypassing types get the SUPER_ADMIN scaffolding role.** An
invited OPERATIONAL_ADMIN now starts with no role, like a STANDARD_USER, and an
admin assigns something bounded (MANAGER) through Team Management. Before, every
invited operational admin silently held ALL/ALL.

**Breeding uses PIGGERY/ANIMAL permissions**, not a new BREEDING resource.
Breeding events mutate `animal_register`; a new resource would need a data
migration and would fail `role-permissions-coverage.spec`. Revisit if Triple C
wants breeding access separated from animal access.

**`setup/wizard/company-details` is readable by any member of the company**, not
admins only. `useCompanyCurrency` reads the base currency from it on every
role's screens and swallows errors, so admin-only would silently remove money
formatting for operators. Every other wizard write is admin-only.

**During an active lockout the correct password gets the same generic 401.**
Answering "locked" only to a correct password confirms each guess and makes the
lockout useless. The generic message says accounts lock for 15 minutes after 5
failures, so a real user knows to wait.

## September 18 means an end-to-end MVP for all ten named areas

_Decided 2026-09-14 by Rishi._

The deadline scope is Masters, Schedulers, Batch, Data Entry, Purchase and
Receipt, Inventory Journal and Ledger, Requisition, Feed Forecast, Resource
Ledger, and Animal breeding history and traceability. “Complete” for this date
means a demonstrable end-to-end MVP, not every later production-hardening path.

For each area, a real web → API → MySQL flow must create, validate, persist and
read back its primary record or posting. A route, mock screen or passing unit
test alone is not an MVP. The approved shared master, selector, dialog,
navigation and table design still applies; a disposable UI is not acceptable.

The current Approvals module is real and persisted, including feed-ration,
receipt, stock-transfer and health decisions. It is infrastructure for
Requisition, not the Requisition document itself: the first-class header/lines
and the effect of approval still have to be connected.

## Daily Data Entry is one Stage-aware workspace

_Decided 2026-09-14 by Rishi from the supplied Miro wireframe._

Data Entry is one route with a Stage overview and a selected-Stage workspace.
Company/Farm/Batch/Date context and Draft work survive switching between them.
The workspace shows Stage counts, Activity cards in the centre and dated
History at the side; narrow screens present the same hierarchy without a fixed
side rail.

Activities come from the Scheduler for the exact Batch + Stage. A parent card
groups a Scheduler line type such as Consumption or Resource; every due
Scheduler line is a sub-card. A Scheduler line is not itself the parent card.
Each sub-card can be Not entered, Draft or Posted. The parent derives Not
started/In progress/Complete, supplies individual actions and also atomically
posts every completed valid Draft sub-card while leaving empty ones untouched.

There is no Activity time field. The system stores the applicable date,
Scheduler occurrence label when present, and automatic audit timestamps; it
must not claim the entry timestamp is when the farm work happened. Users may
enter the day's sub-cards in one or several sessions.

For Registered Animals, animals may occupy different Stages within one Batch.
Stage counts come from active Animal rows. An activity defaults to all animals
in the selected Stage and can target selected animals where allowed. Count Only
Batches have no Animal rows, occupy one Stage and always receive whole-Batch
entry.

Missing required sub-cards become Overdue/Missing after their date and notify
the assigned farm worker and Operational Admin. A Standard User may enter a
previously missing record through today without approval. Future entry is not
allowed.

Tenant, Company and Operational Admins may directly correct past entries inside
their scope. A Standard User may correct today's Posted entry directly. For an
older Posted date, the user requests a one-time correction for multiple chosen
sub-cards from one Batch + Stage + Date. Only those cards unlock; successful
correction automatically relocks them. Posted history is superseded and
reversed/reposted, never overwritten.

## Batch modes and transfers follow the same daily workflow

_Decided 2026-09-14 by Rishi._

Batch creation exposes Registered Animals and Count Only. Their persisted codes
remain the existing `REGISTERED` and `COUNT_ONLY`. Registered Animals
may move individually, as a selected group, by Stage or as a whole. Count Only
moves as one Batch; a partial move creates a new Count Only child Batch and
transfers carrying value in proportion to headcount, with rounding remainder
kept by the source so value reconciles.

Scheduled transfers appear in the Transfer Activity card. Tenant, Company and
Operational Admins may also start an unscheduled transfer from the primary
Transfer action; Standard Users cannot. Tenant and Company Admin transfers
auto-approve within scope. Operational Admin same-farm Stage/location transfers
auto-approve, while their farm-to-farm transfers require approval. Every
Standard User transfer is scheduled and requires approval.

Transfers can change Stage, same-farm location, or farm, and create or select a
destination Batch. Auto-approved still means validated, posted and audited.

## Cross-farm movement changes to the matching farm-specific Breed profile

_Decided 2026-09-14 by Rishi after identifying the farm/Breed conflict._

Breed Code is currently the Breed Name with spaces replaced by `_`. The same
biological breed therefore has the same code at each farm, while its location,
lifecycle and performance values differ. Uniqueness is Farm + Breed Code.

A cross-farm transfer matches the destination profile by destination Farm +
Breed Code and records both profile references in history. If none exists, the
transfer stays Draft/blocked and preserves the user's work. It notifies
administrators with Breed create/update permission and offers a prefilled
destination-profile creation path. Farm-specific lifecycle/performance values
are never copied automatically. After the profile is created, the transfer is
revalidated and resumes its approval path.

## Access, approvals and demo data settled on the evening of 14 September

_Decided 2026-09-14 by Rishi, in answer to the conflicts between the two access
designs._

**The access model in `2026-09-14-access-scope-and-master-data-ux-design.md`
stands.** An operational admin covers every farm in the company for their LOB; a
standard user is restricted to **exactly one** assigned farm, fixed and never a
switch; `operational_area_master.farm_id` carries no access meaning; Breed Master
is farm-specific. The earlier answers that restricted operational admins by farm
and allowed multi-farm standard users with a switcher are withdrawn.

**The backlog gate is dropped.** Today no longer waits for earlier days to be
complete. Missing required entries are flagged Overdue in History and notified;
a standard user backfills them without approval. A missed day must never stop
someone recording today's deaths or sick animals.

**Who approves.** Requisitions and ordinary approval-required transfers are
decided by admin user types — tenant, company or operational admin — within
their scope. **Farm-to-farm transfers are approved only by a tenant admin or a
company admin**, including a farm-to-farm transfer an operational admin
initiates. _(Recorded reading: "the top level users approve" includes the
operational admin; the farm-to-farm rule then narrows it. Confirm if wrong.)_

**Demo data is rebuilt, not repaired.** Every NAVFarm record is dropped and the
database is rebuilt from the seed scripts as one complete, presentable demo. This
replaces the approved FARM-001 → Grasmere move script and removes the DEMO
VERIFICATION records. NavCRM's databases on the same server are never touched.
The Triple C master templates the registered seeds already load (MULTIPLIER and
PORTA locations, breeds, resources) stay part of the rebuild; operational data —
batches, animals, entries, receipts, transfers, breeding — is synthetic and
clearly demo, per "Demo data may be synthetic when it is clearly demo-only".

**Demo operational data is posted through the application's services, not
inserted.** Before 14 September the seeds wrote batches, ledgers and journals with
raw inserts, which is how 582 green tests hid a write path that had never run.
The rebuilt demo proves its own records: every posting in it went through the
code a user's click goes through.

**The plan runs to MVP, not to a date.** 18 September is a checkpoint with a
defined demo-ready line; work continues in the same order until every area meets
its MVP criteria, whether that lands earlier or later.

## Breed codes come from the BREED Number Series, manual entry allowed

_Decided 2026-09-15 by Rishi._

A breed's code is issued by the BREED Number Series, which is configured with the
`breed_name` segment and no sequence, so "Large White" becomes `LARGE_WHITE` — the
same code for the same breed on every farm (spec §13). The series was extended for
exactly this; code generation must not route around it. Phase 2 removes the
farm-prefixed composite branch in `BreedService` that bypassed the series whenever a
farm was chosen, and scopes the series' duplicate check by farm so the same code can
exist on each farm.

**Manual entry stays allowed** on the BREED series. Rishi will enter codes that match
the breed's code on other farms; a transfer between farms matches destination profiles
by breed code, so a mistyped manual code is what would make a transfer block for a
missing profile.

## Internal review favours a coherent working cut over broad incomplete scope

_Decided 2026-09-15 by Rishi for the 20:00 IST internal review and the
18 September presentable-MVP checkpoint._

The immediate objective is a normally working, presentable review path. Features
that cannot be made safe and coherent in time remain explicitly deferred rather
than being exposed half-connected in the meeting. The implementation order is
scope and data-integrity containment, the minimum farm/Breed/Batch-mode
foundation, deterministic review data, then verified daily-entry, transfer and
breeding paths as time permits.

Registered-batch opening quantities must not manufacture client facts such as an
animal's sex, type or value. Individual Animal rows used in the review must come
from explicit data; no existing placeholder helper may invent those values.

## Prototype priorities and master corrections

_Decided 2026-09-15 by Rishi._

The immediate prototype order is Masters first, then Batch/Scheduler and Daily
Data Entry. Existing Goods Receipt, Inventory Journal and Approval flows are to
be reviewed and corrected rather than rebuilt. Broad new test-script work is
deferred; each representative write is still driven through the application and
read back from MySQL before it is presented as working.

Location Master has no user-facing **Feed in Bags** field. Only a top-level Farm
stores a physical address; child locations inherit their context from the Farm
hierarchy and do not repeat that address. Individual Animals are placed at Pens,
not directly at a Farm, Shed, Store or Silo. Stage Master offers exactly two
Transition Trigger choices: `AUTO_BY_DAY` and `MANUAL`.

Animal breeding history and traceability stay in the right-side panel opened
from Animal Register. Breeding content is sex-specific: a male shows sire/service
and resulting litter performance; a female shows service, pregnancy, farrowing
and weaning. Traceability is one chronological lifetime timeline built from the
animal's real registration, lineage, breeding, Batch/Stage/Pen movement,
transfers and disposal records.

For this prototype, “Requisition” uses the existing persisted Approval request
workflow and its agreed role/scope rules; a separate requisition header/line
document is not required now. Feed Forecast is an estimate, with its final UI
placement still open; prefer the Feed Activity card first and reuse the same
calculation on the dashboard later if requested. Resource Ledger remains a new
ledger posted by Resource activity entries.

## Nine-farm demo data and the 15 September master corrections

_Decided 2026-09-15 evening by Rishi._

**Demo data.** Nine farms, not ten — the nine that submitted templates, under
their real names and codes (MUL100, POR100, AI100, LEA100, LEX100, VIL100, and
GRA100 / LIO100 / RIC100 where the template left the code blank). Everything
inside them is synthetic and marked demo. Roles: Multiplier breeds and sends
gilts; AI Station holds boars only; Lionshead Extension holds weaners and
growers only; the other six are farrow-to-finish. Locations are Farm → Sheds →
Pens, with a Silo attached to each shed. Breeds per farm: the farm's sow line
(TN-70-Sow; Z-Line-Sow at Multiplier) plus boar lines, benchmarks from that
farm's own Breed sheet; AI Station boar lines only. Stage Master gains
**WEANER, GROWER and FINISHER**. Lifecycle periods are converted to days, the
client's words kept as a note: Quarantine 0–28, Gilt grower to ~210, Flush 14,
Insemination 2, Gestation 116, Farrowing+Lactation 28, Weaner 28–70 of age,
Grower 70–140, Finisher 140–170. Schedulers carry a daily feed line per stage,
vaccinations on fixed days, a manual health-check line, and every activity
available on that farm. Volume ~40 sows, 3 boars, 15 gilts, 3–4 batches, ~30
days of posted entries per full farm — less if it costs too much time.
Every operational record is dropped and rebuilt.

**Test scripts are deferred until after the MVP presentation.** Writes are still
proven by driving the app and reading MySQL.

**Master and screen corrections:**

1. Admin audit stores before and after values and shows who made the change.
2. Team management: real users, role assignment.
3. Animal detail panel has three tabs: Details, Breeding record history, Traceability.
4. Ear tag fields are Ear Tag Number and Ear Tag Image URL.
5. Animal registration shows the bio-asset card for males too; No. of Teats is
   asked for females only; Expected Cull Date is an input.
6. Breeding / AI service entry captures Batch, Expected Farrowing Date,
   Pregnancy Check Date, Result (CONFIRMED / REPEAT / FAILED / PENDING) and the
   parity number of the sow and of the boar.
7. Breed lifecycle vaccination rows carry a withdrawal period in days, as
   medication rows do.
8. Lifecycle resource requirements select from Resource Master; KPIs are rows
   (KPI selection, Lower Limit, Upper Limit, Alert Severity), not typed arrays;
   each stage has Stage Notes.
9. Item Master tracking card takes the lot or serial input for whichever is selected.
10. Item Master withdrawal period applies to vaccines and medicines only
    (supersedes the "Inventoriable or MEDICINE/VACCINE" rule above).
11. Resource type loses OTHER and VEHICLE.
12. Location parent lookup offers only locations one level above (Farm 1, Shed 2, Pen 3).

## 2026-09-16 — Seed-data audit and repair (user's call)

The seeded demo was audited end to end at Rishi's direction and rebuilt from
empty. Decisions recorded:

**1. Data-entry stage overview: fix the demo data, not the screen.** The
stage-aware workspace (stage tiles -> workspace -> History rail, decided
14 Sep) is correct. The "only one stage" symptom was data: no batch had more
than one scheduler, and the old seed never moved a batch through its flow.
Chapter 03 now walks every registered batch through its farm-role's stage
flow with real service calls (stage transfer + per-stage scheduler), so
registered batches carry 4-6 stage schedulers and their animals are spread
across the stages. Count-only batches stay single-stage by design.

**2. Series-backed codes follow the series on rename, refused while
referenced.** A new `NumberSeriesService.renameCode` recomposes a named
series' code from the record (via the same create-path formatter) and refuses
while operational rows still hold the old code. Wired into item-type, uom,
species, stage, item-category, item-attribute, location-type and breed.
A code derived from the series follows the rename; a manually entered code
(`allow_manual`) stays. `type_code` remains unwritable through any DTO.
Web master configs state the rule per field (createOnly + helpText).

**3. Location ancestry is hierarchical, not hard-coded.** location.service
computed farm_id/shed_id/warehouse_id from literal type codes. It now walks
the parent chain: a CRATE under a SHED under a FARM gets farm_id and shed_id
with no farm/shed/store literal in sight. Verified in MySQL: all 89 seeded
CRATE rows carry farm_id.

**4. The rebuild chain now runs clean from empty.** Three gaps closed:

- Template adoption is per-table idempotent (copy-master-templates) — the
  per-company activity rows from seed-dev-tenant no longer trip
  uq_activity_scope_code.
- New master step `db-seed-demo-item-catalog` seeds the shared demo item
  catalog into Triple C's scope through the ITEM series; the nine-farm
  lifecycles and chapters consume items by NAME, never by literal code.
- demo-chapters runs with --force-on-existing inside the orchestrator
  (chapters are resume-safe by DEMO reference); the double-post guard stays
  for direct runs. All steps run under ts-node, not tsx: Nest DI needs
  design:paramtypes metadata, which esbuild (tsx) never emits.

**5. Full demo rebuild applied.** 28 batches (7 with multi-stage flows),
260 animals across 6 stages, 28 company items, 804 daily entries. Fossil
rows (old BATCH-0000xx family with invented names, PIG-BAT-2026 seed) gone.

## 2026-09-21 — Reason Master built from the client's own template, not invented

`Reason Master Template.xlsx` was added to `Master Templates/` this session —
the document AGENTS.md's open questions once said did not exist ("47 reason
codes were promised; 3 exist"). It gives 57 rows across nine categories
(MORTALITY 21, CULL 10, RETURN 3, SELECTION 4, DISPOSAL 6, TRANSFER 3, SCAN 3,
ADJUSTMENT 4, REQUISITION 3) — MORTALITY's count matches that old citation
exactly. `reason-code-seed.ts`'s three placeholders (DOA, RATION_PIG,
CULLED_PROC — deliberately not a guessed 47, per that same file's prior
comment) are replaced with all 57, transcribed mechanically from the workbook
XML, not hand-typed. Verified in MySQL: 57 rows, category counts matching,
`tenant_devco` (Triple C).

**Schema gained three columns** (`sub_category`, `stage_filter_note`,
`mandatory_comment` on `reason_master`; `disposal_reason_id` FK on
`animal_register`), migration `0104_reason_master_fields.sql`, applied
directly to `tenant_devco` the same way `0102`/`0103` evidently were —
**`meta/_journal.json` was already stale at idx 101** (`__drizzle_migrations`
tops out at idx 100) before this session touched it; `0102_add_master_type_to_no_series.sql`,
`0102_no_series_starting_no.sql` and `0103_inventory_setup.sql` all exist
unregistered, so `db-migrate-all-tenants`'s tracked `migrate()` would silently
skip them on any tenant besides the one they were hand-applied to. Not fixed
here — out of scope for this change — but worth knowing before trusting that
target on a new tenant.

**The template's "Stage Filter" column doesn't reduce cleanly to our stage
codes.** "SOW" names an animal type, not a `stage_master` row, and has no
equivalent; "LACTATION (piglet)" and "GROWER / SOW" are compound. Kept as two
columns rather than guessing: `applicable_stages` holds only the tokens that
are real stage codes (what `reason.service.ts` actually filters/validates on),
`stage_filter_note` keeps the client's text verbatim. Worth a client question
if reason filtering needs to key off animal type as well as stage.

**Reason master had zero consumers anywhere in the schema before this** — no
table referenced `reason_id` or `reason_code` as a foreign key, confirmed by
grep. `batch_transfer.reason` and `stock_adjustment.reason` are still free
text (TRANSFER and ADJUSTMENT categories exist for them in the template but
were not wired — those modules weren't touched this session, flagged as a
follow-up). What _was_ wired: `DisposeAnimalDto.disposal_reason_id` — the
single highest-value link, since MORTALITY + CULL is 31 of the 57 codes and
`animal.dispose()` already had one clean call site. A DIED disposal with a
reason attached is rejected if that reason isn't category MORTALITY
(`animal.service.ts`); the dispose modal (`animal-panel.tsx`) offers
MORTALITY reasons for DIED and DISPOSAL/TRANSFER reasons otherwise. CULL has
no dispose path yet — `DISPOSAL_TYPES` is SOLD/SLAUGHTERED/DIED/TRANSFERRED,
no CULLED — so the 10 CULL reasons are loaded and selectable in the master
but nothing in the app offers them at point of use yet.

`mandatory_weight` (ours, not the template's) is unaffected — confirmed no
code reads it anywhere outside its own tests before touching it.

## 2026-09-21 — Reason Master's Stage Filter is a multi-select with an "All" option

Client feedback after the above: Stage Filter should be the multi-select
picker (what had briefly been split into a hidden `applicable_stages` picker
plus a visible free-text field), and it should offer an explicit "All Stages"
choice rather than meaning "all" only by leaving everything unchecked.

Added a small reusable capability rather than a one-off for this field:
`MasterDataField.allOption` (`types.ts`) — a synthetic option merged into a
`multiple` select-entity field's list, mutually exclusive with every real
option (`MasterDataTable.tsx`'s `setField`), pre-selected when the stored
value is empty, and stripped back to empty before it reaches the API. Any
other master's multi-select can opt in the same way later. `stage_filter_note`
(the template's literal wording — "SOW", "LACTATION (piglet)") stays, but off
the form; it was never meant to be independently editable, just a record of
what the client wrote for values the picker can't fully express.

## 2026-09-21 — Item Attribute: UOM + Value replace Data Type + Unit

Client instruction: replace the Data Type dropdown and free-text Unit field
with a UOM picker and an optional default/example Value, and drop Mandatory/
Affects Costing/Distinguishes Variants from the form. Asked first what "Value"
should mean, since an attribute _definition_ holding one value is a different
thing from the per-item value already entered on the Item form — client chose
"default/example value, informational only, real value stays on the Item
form."

This reverses the 2026-09-08 decision that kept Unit as free text specifically
_against_ reusing `uom_master` (TDD row 132's "(UOM master)"), on the
reasoning that doing so would pollute the picker Primary/Output UOM also use
with specification units like "PCT". The client's own instruction now
supersedes that — `uom_id` reuses the same `/uom` master and picker every
other UOM field in the app uses.

`data_type` (varchar NOT NULL, no prior default) couldn't simply be hidden —
a create would 400 with nothing to send. Column default changed to `'NUMBER'`
via migration `0105_item_attribute_uom_value.sql`, and the service sets it
explicitly too (`dto.data_type || 'NUMBER'`) rather than relying on the ORM
omitting an `undefined` property cleanly. `unit`, `is_mandatory`,
`affects_costing`, `is_variant` stay — nullable/defaulted already, hidden
rather than deleted, confirmed (again) to have no consumer anywhere in the app
before hiding them.

`item-attribute.service.ts`'s `findAll` moved off the generic `runMasterList`
to a hand-built query with `leftJoin(uomMaster, ...)`, matching
`item.service.ts`'s own category/template join — otherwise the UOM list
column would have shown `uom_id`'s raw UUID, which nothing else in this app
does.

Verified in MySQL directly (`tenant_devco`, inserted and read back a test row,
deleted after): `data_type` defaults to `NUMBER` when omitted, the
uom_master join resolves `uom_code`/`uom_name` correctly. Full API suite:
1111/1115 pass; the 4 failures (`farm-scope-coverage.spec.ts`,
`piggery-bbp-stage-seed.spec.ts`, 2 in `item-template.service.spec.ts`)
reproduce identically with this session's changes stashed out — pre-existing,
unrelated.

## 2026-09-24 — A silo hangs off the farm, feeds many sheds, and holds real stock

Four decisions from Rishi this session, all about the Location Master's SILO
type and what a silo means to inventory.

**A silo's parent is the FARM, never a shed.** `location_type_master` allowed
SILO under `["FARM","SHED"]` and every one of the 53 seeded silos was parented
to a shed — checked in MySQL before anything was changed. That was wrong twice
over: it made the silo a peer of the pens inside one shed, and it made "which
sheds does this silo feed" unanswerable, because a parent can only be one
thing. Allowed parents are now `["FARM"]` in both scopes (the tenant template
row and the company copy — master scope matching is exact, so both must move
or the company-scoped form keeps the old rule).

**Superseded relationship decision.** The decision made on 24 Sep was “one
silo serves many sheds; a shed draws from exactly one silo”, represented by
`location_master.feed_silo_id`. That was subsequently replaced by migrations
0114/0115 and the 30 Sep decision below: a shed may draw from several silos,
with the feed item distinguishing the source. This paragraph remains only as
decision history and must not be used to design or seed the current model.

**Historical posting note, partly superseded.** The useful part of the 24 Sep
finding remains: daily CONSUMPTION already posts through
`batch-daily-data.service.ts` -> `batchService.addTransaction` ->
`writeNegativeEntry`, and stock must remain on that shared inventory-ledger
path rather than a second feed ledger. Its source-resolution description is
obsolete: no current work may read `feed_silo_id`. Resolve candidate silos
through `silo_shed_link` and distinguish them by feed item. Any bagged-feed
store fallback must follow the current service and approved configuration; the
old nine-farm count is not justification for inventing an implicit fallback.

**Silo capacity is entered in KG or TON, and stored in KG.** Rishi: "for silo
Capacity uom only two ton/kg". `silo_capacity_kg` keeps storing canonical
kilograms and `silo_capacity_uom` records which unit the number was typed in,
so the form can show it back unchanged. Renaming the column to drop the `_kg`
was rejected: ten live references across `location.service.ts`, both DTOs,
three seed scripts and the web config, for a cosmetic gain — and every stock
comparison is in KG regardless. A store->silo transfer that would push the
silo above its capacity is refused, as is one carrying a different item while
the silo still holds stock: a silo physically holds one ration.

**The existing silos were not migrated in place.** The first plan was a
`db-*` script re-parenting the 53 rows; Rishi's instruction was to drop the
locations, fix the seed scripts and reseed properly instead. That is the
better call here — the seed scripts are the source of truth for this data, and
a migration script would have left them still producing the wrong shape. In
practice it means a full `db-rebuild-demo --apply`, because `location_master`
is referenced `ON DELETE restrict` by batches, animals, pens and both ledgers,
so locations cannot be dropped on their own.

**Silo codes follow the parent, names are neutral, taken sheds are greyed.**
Rishi, 2026-09-24, after seeing `VIL100/SHED-004/SILO-001` on a silo whose
parent is the farm: codes follow the parent (`VIL100/SILO-001…007`, numbered
per farm — what the app itself generates for a silo added through the form);
seeded names are neutral (`VIL100 Feed Silo 3`) and staff rename them, since a
name naming one shed goes stale the moment a second is attached; and the
Attached Sheds picker shows a shed another silo already feeds greyed out,
reading "Attached to <silo name>", rather than offering it and refusing it on
save.

## 2026-09-24 — Every NAVFarm database is nf_-prefixed

The test RDP server's MySQL is shared with another application. Rishi's call:
prefix every NAVFarm database — `nf_master`, `nf_system`, `nf_<tenant code>`
(so the demo tenant is `nf_devco`). Lowercase because MySQL on Windows
lowercases database names by default, so `NF_` would read differently per
server. The shorter names (not `nf_navfarm_master`) were Rishi's choice; they
mean `master` is now a reserved tenant code, since that tenant would be handed
`nf_master`. `system` already is — it is the system tenant's own code, and
`nf_system` is simply its `nf_<code>`.

Applied everywhere, not only on the RDP server: one naming, and the rebuild's
drop guard now accepts `^nf_` names only, so it can no longer drop a
`tenant_*` database that belongs to someone else. The names live in
`apps/api/src/core/database/database-names.ts`. No data was carried across —
the RDP server is a fresh test setup, and locally the demo is rebuilt from
empty. The TiDB demo cluster still holds `navfarm_master` and was not touched.

## 2026-09-27 — Feed Forecast Plan R: the defaults the report runs on, awaiting Rishi

The client's field specification (`NAVFarm_Feed_Forecast_Report_Field_Specification.docx`,
26 Sep) fixed the report's columns and added a planning date, four views, a reporting-period
calendar and a current/next stage block. Fourteen questions it left open were answered with
defaults so the work could finish; each is cheap to change, and the code and tests follow the
default rather than hedging between readings. Verified against `nf_devco` on 27 Sep —
`docs/VERIFICATION-2026-09-26-feed-forecast-r.md`.

| #   | Question                                        | The default it runs on                                                                                                                                                                                                                                                                                                |
| --- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | The day a silo "runs down"                      | The first day **with demand** whose closing balance is at or below the low level (at or below zero when none is set). 500 kg at 100 kg/day runs down on day 5. Same rule as the low-feed alert.                                                                                                                       |
| Q2  | What counts as confirmed incoming               | Posted non-feeding ledger movements dated on or after the stock date, **plus** saved-but-unposted (DRAFT) stock transfers inside the window (out as negative). Approved requisitions are not counted — they would double-count once the feed arrives. Plan C replaces the DRAFT half with dispatched Transfer Orders. |
| Q3  | The requisition's quantity                      | The largest projected deficit below the low level through the range, after incoming. With no low level and no incoming this is exactly the workbook's figure.                                                                                                                                                         |
| Q4  | The requisition line's date                     | Required On, or the planning date when Required On has already passed.                                                                                                                                                                                                                                                |
| Q5  | Days of Stock with or without wastage           | **With** — it divides by what actually leaves the silo, so it agrees with the run-down. Per Day Intake stays heads × rate without wastage, and the screen states the allowance used.                                                                                                                                  |
| Q6  | "As of the planning date" — start or end of day | The balance at the **start** of the day plus that day's deliveries. That day's feeding is the forecast's own demand, so a posted daily entry is never subtracted twice.                                                                                                                                               |
| Q7  | Days before the planning date inside the range  | Not forecast; rows start at the planning date and the screen says so.                                                                                                                                                                                                                                                 |
| Q8  | A back-dated planning date                      | Balances are as of that date; batches, head counts and stages are **today's** register, and the report says so (`AS_OF_PAST`). At most 45 days either side of today.                                                                                                                                                  |
| Q9  | Where reporting periods come from               | Nothing is seeded. An admin presses **Generate July–June periods**: End = the month's last Saturday, Start = the day after the previous End, Stock Take = End, Production Start = End + 1, code `YYYY-MM`. Every row stays editable. Note this makes the July period start in late June.                              |
| Q10 | Must a period end on a Saturday                 | Enforced on create and edit; Stock Take must fall inside the period.                                                                                                                                                                                                                                                  |
| Q11 | Farms already on lead time 0                    | Migration 0120 changed the default to 2 **and** moved FARM rows still at 0 or NULL to 2 — all eleven in `nf_devco`. A farm that truly wants 0 re-enters it.                                                                                                                                                           |
| Q12 | What each view shows                            | Daily = one date; Weekly = 7 days from the week start, grouped per batch + item + source; Reporting Period = the period's dates, grouped the same way; Custom = one row per date. Whatever the view, run-down, refill and Required On look up to 45 days past the planning date, so a one-day view still shows them.  |
| Q13 | When Days of Stock is "indicative"              | When the container's daily demand for that item changes on any later date inside the range — a diet, rate or stage change of any batch it feeds.                                                                                                                                                                      |
| Q14 | Whose time zone "today" is                      | The company's `default_timezone_id` (Triple C = `Africa/Harare`); a missing or unknown zone falls back to the server's day, and the report names the zone it used.                                                                                                                                                    |

Two consequences worth Rishi's eye. The generated calendar is a **draft from the rule, not the
client's calendar** — the workbook's illustrative September (23 Aug – 26 Sep) differs from what
the rule produces (30 Aug – 26 Sep), and the client has never supplied a period list. And feed
alerts still reach nobody but admins, because the workbook's FARM_MANAGER and HEAD_OF_FARM
roles do not exist on any tenant yet (Plan B's Q1, unchanged).

## 2026-09-30 — Master edit fields, manual codes and current feed scope

Rishi confirmed that an edit form must show the same user-facing fields as
creation. Fields marked `createOnly` remain visible but disabled; only mutable
fields are editable. Internal `hideInForm` values remain system-owned rather
than becoming user controls.

Every master code follows its configured Number Series. When that series allows
manual numbers, the user may replace the suggested code; when the code is left
blank, the API allocates the next series value. A duplicate manual code blocks
creation and must tell the user that the code already exists so it can be
changed. No seed-data rewrite is part of this work.

Requisition remains one common workflow beside Approvals. The create flow first
asks what the requisition is for, but **Feed Requisition is the only available
type for now**; later types are additive and are not to be invented now.

Feed work is limited to the existing chain through farm approval: farm/shed/silo
setup, feed items, lifecycle feed rows, batch state and head count, stock and
confirmed incoming, daily forecast, run-down/refill/required-on, alerts,
requisition, and farm approval. Mill consolidation/capacity, loading/dispatch/
Transfer Order receipt, and physical stock take/period reconciliation are out
of scope for the present task.

The supplied Feed Forecast workbook and report-field DOCX require a reusable
Reporting Period configuration for the July–June business year, forecast range,
monthly stock take and period close. They do not require that configuration to
appear under Farm Masters. Navigation therefore belongs in Settings while the
existing Reporting Period data model remains unchanged.

For every master, its own primary identity fields use the concise labels
`Code` and `Name`. Referenced and secondary identifiers keep their qualified
labels (for example Breed, ISO3 and Code Prefix) so their meaning is not lost.
Where the client model intentionally uses a different semantic field, that
meaning is retained; Reason uses `Code` and `Description`, not an invented
Reason Name.

Feed Planning must present each farm as a collapsible grouping row and show
only that farm's silos directly beneath it when expanded; silo rows must not
be rendered later as a separate flat section. The supplied files support silo
capacity, low/high stock levels and refill planning, but do not define delivery
lead time, bulk multiple, bag size, truck target and production day as one
five-field farm setup. Those five legacy farm inputs therefore do not appear
on Feed Planning. They are not silently copied to silos: doing that would
change forecast and requisition semantics without a defined source rule.

The Feed Forecast grid keeps the supplied field specification's twelve labels
and order. Rishi shortened only `Scale of Silo Level (Run Down)` to `Run Down`.
Run-down, refill and required-on cells show a formatted date when one exists
and a dash otherwise; phrases such as `After …` and `Not due by …` do not
belong in date columns. In the days-of-stock cell the `Indicative` chip appears
before the numeric value.

## 2026-09-30 — New-tenant provisioning: the placeholder claim must snapshot master templates, and company generation never falls back to tenant series

Confirmed defect, reported by Rishi. A newly onboarded company could not generate a single number. The chain: tenant signup seeds tenant-template Number Series rows (STAGE among them, `SYSTEM_NO_SERIES_SEED`) and a placeholder company so the first admin has a valid company FK; the Setup Wizard's step 1 normally claims that placeholder in place rather than inserting a company — but its update branch never called `copyCompanyMasterTemplates()`, only the new-company branch did. So the company held no company-scoped STAGE series. Series resolution was happy to advertise the tenant template as a fallback, while `lockSeries()` — correctly — requires the exact company scope, and failed. Same class as the 2026-09-10 finding that `copy-master-templates.ts` existed and nothing called it: the mechanism was right and a call site was missing.

Three decisions in the repair:

- **The placeholder claim takes the same one-time snapshot as company creation**, inside the same transaction, gated on `company_code === 'PLACEHOLDER'`. An established company's profile edit must not re-copy: snapshot, not sync (the standing rule in `copy-master-templates.ts`), so later edits are idempotent no-ops by construction.
- **Series resolution and preview now use the exact company scope that locking and generation use.** `findDefaultSeriesByMaster` used to union `company_id IS NULL` into company lookups and `resolveSeriesFor`/`previewByMaster` trusted it; both now reject a tenant template once a company workspace is in play (`seriesMatchesCompanyScope`). A tenant template is a definition to snapshot, not a shared counter — the same principle as `BATCH`, which only ever worked because template adoption gave each company its own row. Without the fix, a form could preview a code the save could not allocate.
- **Existing affected companies are repaired additively** (`db-repair-company-template-snapshots`, registered as an Nx target): read-only by default, `--verify` writes in a transaction and rolls back, `--apply` commits. A company owning zero rows in every template table gets the full snapshot; a partially-owned company gets only missing Number Series rows, matched by unique code; existing identities, counters, `last_no_used` and configuration are never updated, deleted or reset. Partially-owned non-series tables are audit-only — there is no universal business key with which to merge them safely, and inventing one would violate the no-invented-data rule. `reseed-number-series.ts` is not used.

Also in this repair: `migrate-all-tenants.ts` now records per-tenant failures and exits non-zero, instead of catching a failure and continuing so that exit code zero meant nothing.

Regression coverage lives in `setup-wizard.service.spec.ts` (claim copies; established edit does not), `number-series.service.spec.ts` (tenant template never resolves or previews at company scope), and `setup-wizard-stage-chain.spec.ts` — the whole chain in one test: signup state → wizard claims placeholder → company STAGE row exists at `current_seq = 0` → preview/lock/generate run on the company row with the template's counter untouched → a Stage create consumes the company counter.

## 2026-09-30 — Feed examples are seed fixtures; four farms exercise the silo topology

Rishi confirmed that every value in the supplied feed worked examples is
**illustrative seed data**. An example value is not a production default, a
hardcoded business rule or confirmed Triple C master data merely because it
appears in a workbook or TDD example column. Rules stated in description or
validation columns still describe intended behaviour; conflicting or missing
rules still come back to Rishi. Seed fixtures must label their source and stay
replaceable and configurable.

The controlled demo topology is exactly one tenant, one company, one active
operational area for NOB Livestock / LOB Piggery, and **four farms**:

1. Farm 1 has one shed and one silo, linked one-to-one.
2. Farm 2 has several sheds supplied by one shared silo; each of those sheds
   uses only that silo.
3. Farm 3 has several sheds and several silos with deliberate cross-links.
4. Farm 4 is the mixed case: an exclusive one-to-one pair, a silo serving
   several sheds, and a shed drawing from several silos.

Silos remain direct children of farms. `silo_shed_link` is the canonical
many-to-many relationship. A shed may draw from multiple silos, and a silo may
serve multiple sheds, but silos sharing a shed may not carry the same
positive-stock feed item. Pens remain children of sheds. Exact identities and
counts must come from approved client data or an explicitly labelled
illustrative fixture; agents must not invent them as client data.

The recommended configurable controls are approved for implementation:

- forecast default view 7 days and configurable maximum 45 days;
- capacity status GREEN below 90%, AMBER from 90% through 100%, and RED above
  100%, with thresholds configurable rather than scattered constants;
- a mill production slot is production date plus a configurable shift/slot;
- every nonzero stock-take variance requires a reason, while Finance approval
  is triggered by configurable percentage or monetary thresholds;
- bag reconciliation tolerance is configurable, with 1% used only by the
  illustrative seed;
- an over-receipt is posted only with a variance reason, authorized by the Farm
  Manager, and raises an in-app notification to the Feed Mill Manager;
- one feed requisition header represents one farm and submission cycle, with
  separate silo/item lines, including current- and next-diet lines.

Feed fulfilment is **IN_HOUSE only for the current phase**. NAVFarm owns the
workflow and ledger posting; it must not call or pretend to call Business
Central. The design preserves a future `BC_INTEGRATED` mode by keeping business
status separate from integration status and using stable document and line
identifiers. Only `IN_APP` notifications are enabled now. Email, SMS, WhatsApp
and BC integration are future additions, not simulated successes.

The first seed revision is master-only: tenant/company/area, locations and
their topology, Number-Series-driven codes, related feed/item/lifecycle
masters, users only if explicitly included, and configuration fixtures.
Batches, ledger movements, forecast runs, requisitions, transfers, receipts
and stock takes are operational data and are not silently inserted by that
master-only phase.

## 2026-09-30 — Stage parity, company-owned Number Series and Silo Feed Setup

Stage Create and Edit use the same visible transition fields. Nothing is
hidden when the Transition Trigger changes: `MANUAL` disables all dependent
transition fields, `AUTO_BY_DAY` enables Auto-Move On Day and Next Stage, and
`EVENT_BASED` enables Alternate Next Stage and Alternate Trigger Condition.
Changing the trigger does not erase stored values. This applies Rishi's rule
that master fields remain visible while only applicable mutable fields are
editable.

Number Series counters are company-owned. Tenant-scope series are templates to
snapshot, never fallback counters for a company workspace. The first Setup
Wizard claim of the signup `PLACEHOLDER` company takes the company template
snapshot in the same transaction; later profile edits do not repeat it. Older
affected companies are repaired additively: existing rows and Number Series
counters are preserved, only unambiguous missing rows are inserted, and
partially owned non-Series tables are reported for review instead of guessed.

The Inventory Setup tab previously called Feed Planning is **Silo Feed Setup**.
It is not the TDD's Tentative/Actual Feed Plan. Farms are collapsible grouping
rows; their silo rows display Code, Name, Linked Shed(s), Feed Type, physical
Feed Item Code and Name, Capacity, Below Feed Level, Above Threshold, Reorder
Days and Status. Only the two thresholds and Reorder Days are editable there.
The Tentative/Actual Feed Plan remains a separate later feature.

## 2026-09-30 — Feed Forecast Engine CSV follow-up: stock count enters scope; mill and feed plan stay later

Rishi reviewed `NAVFarm_Feed forecast TDD with examples (Feed Forecast
Engine).csv` against the implementation and made these scope and behaviour
decisions:

- The Tentative/Actual Feed Plan remains later work. Its mill-capacity fields
  remain deferred with the mill workflow.
- Physical silo stock count is now in scope. It is a separate dated
  transaction. Every nonzero variance requires a reason and follows approval
  before the shared inventory-ledger stock adjustment is posted; the forecast
  recalculates from the posted balance. No Business Central call or simulated
  integration state is part of this phase.
- A forecast range has a configurable maximum of **45 calendar dates**. The
  approved default remains seven calendar dates. Both counts are inclusive of
  From and To, so a seven-day range ends at From + 6 and a 45-day range ends at
  From + 44.
- Projected population applies the known facts named by the CSV: scheduled
  transfers, scheduled/known stage transitions and recorded mortality. Missing
  future assumptions are flagged. A statistical or standard mortality
  projection is still not invented.
- Low-level run-down and true stock shortage are distinct. The configured low
  level drives the low-feed alert and refill planning; Days of Feed Remaining
  names the first forecast date on which projected stock for the silo and item
  is insufficient. Neither silently replaces the other.
- Next-diet readiness follows both rules in the CSV: the candidate silo must
  match the feed item's handling type (`BULK` or `BAGGED`), and a silo that
  still contains another item requires an authorized changeover. Existing D9
  still prevents two linked positive-stock silos from supplying the same item
  to one shed.
- Refill recommendation considers the full shortage, safety stock, confirmed
  inbound and silo free capacity. Free capacity constrains an individual
  delivery; it does not erase the remaining requirement. The requirement may
  therefore be split across more than one delivery/trip. The CSV's 30,000 KG
  figure is a truck **target**, not a hard farm cap.
- Requisition-deadline notification must be automatic rather than dependent on
  somebody opening the Alerts page. It remains `IN_APP` only.
- Feed alerts are visible to `OPERATIONAL_ADMIN` (the Head of Farms business
  persona) and `FARM_MANAGER` users, subject to their existing
  LOB/operational-area or farm scope. This is visibility, not permission to
  approve a requisition.

The CSV states but does not fully specify several implementation choices. The
decisions below resolve the configuration ownership, truck warning percentage,
deadline time, five-week boundary and week numbering. The retained
nine-to-four-farm database policy remains open.

Rishi confirmed that the local `nf_devco` database is disposable and may be
rebuilt to the approved four-farm fixture. That permission applies only to the
local demo database. A retained database and the RDP/test database remain
protected: their nine-to-four-farm transition is still blocked until the
retention policy, backup and exact target are approved. Local rebuild success
must not be presented as proof that the retained transition is safe.

The test-server tenant databases contain presentation data entered by testers
and that data must be retained. They are not disposable demo databases and
must not be rebuilt or reseeded. Rishi will provide the exact test-server data
and tenant inventory during migration preparation. Before any tenant migration
is applied, take and verify backups, review the generated SQL and preservation
plan against that inventory, run the local and read-only/verification steps,
and obtain explicit application approval. Until those prerequisites are met,
work may prepare additive tenant-agnostic migrations and verify them on local
`nf_devco`, but it must not apply them to the test server.

## 2026-10-01 — Common requisition approval precedes release

> **Superseded in part (5 Oct):** who may press Release changed. Any user who may approve the requisition releases it,
> under the same not-own-requisition rule as approval (our reading of "may approve"). Transfer Shipment keeps the
> sender-department rule. See "2026-10-05 — Common requisition: requester, Service lines, receipt and release".

Rishi confirmed that approval and release are separate actions. A common
requisition begins Open, is submitted for approval, becomes Approved only
after the approval decision, and is then explicitly Released. Store shipment
or Purchase/BC processing must not begin from a merely approved document;
Release is the subsequent control that authorizes fulfilment. Rejection returns
no released authority, and neither approval nor release may be inferred from
the other.

## 2026-10-01 — Feed integration, common requisition controls and farm personas

Rishi approved the proposed Feed Forecast/Common Requisition integration
recommendations, with the following clarifications.

`FARM_MANAGER` is a distinct user type and persona, not a role label placed on
a `STANDARD_USER`. Both are bound to one active farm, but their authority is
different: `FARM_MANAGER` manages that farm's forecasts, counts, requisitions
and approvals, while `STANDARD_USER` is the farm worker and receives only the
operational data-entry permissions granted to that worker. `FARM_MANAGER` sits
between `OPERATIONAL_ADMIN` and `STANDARD_USER` in the user hierarchy. "Head
of Farms" is the business name for the existing `OPERATIONAL_ADMIN`, not
another user type. That user controls and can see all authorized farms in the
active LOB/operational area, but not farms outside that scope. Alert recipients
and escalations described as `HEAD_OF_FARM` must therefore resolve to
`OPERATIONAL_ADMIN`; the UI shows the business label "Head of Farms" while
retaining `OPERATIONAL_ADMIN` as the stored technical user type, without
introducing a second security principal. Department, approval and
document permissions still apply inside those visibility boundaries.

Feed deadlines are company configuration, not constants. Company Settings owns
the production weekday, submission cutoff and reminder time in the company's
timezone; the approved Triple C starting configuration is Friday 18:00 critical
reminder, Saturday 12:00 submission cutoff and `Africa/Harare`. A configured
farm override may refine the company schedule. Jobs and displayed deadlines
must read the effective configuration and must not embed those example values
in rule code.

Stock-variance monetary evaluation uses the company's Finance base currency;
all application amounts remain based in that currency. Both base currency and
local currency are explicitly selected by the user in company configuration;
local currency is not inferred from Country Master and no separate feed
currency is introduced. The current company-visible entry in Exchange Rate
Master supplies the local-currency display/conversion, not an historical rate
selected by the physical-count date. Exchange Rate Master currently stores
dated rows and does not require an explicit current marker. For the selected
company and currency pair, "current" is the company-visible row with the newest
`rate_date`; if rows share that date, the newest `created_at` is the deterministic
tie-break. The selected rate row and rate must be snapshotted on the variance
decision so later master changes do not rewrite its evidence.
If base and local currency are the same, the conversion is 1 and no rate row is
required. If they differ and no current pair exists, monetary escalation cannot
be evaluated and the workflow must report the missing configuration rather
than invent a rate.

The approved percentage escalation rule is `variance percentage >= 5.00%`.
The monetary threshold
remains nullable and unconfigured until Triple C supplies it; absence of that
threshold does not create a zero-value threshold. Both remain company settings
so a later approved change does not require rule-code changes.

Stock variance uses the existing Reason Master, not free text or a new reason
table. A Reason's Code follows the configured Number Series and remains
manually editable when that series allows manual numbers, exactly like other
masters. Every nonzero variance requires one of those configured reasons.

Common requisitions use separate approval, document and fulfilment state.
Approval precedes Release. Procurement releases an approved Purchase; an
authorized sender-department user releases an approved Store transfer; and a
future Feed Mill Manager releases an approved feed requisition after mill
consolidation. Until that mill phase exists, feed stops truthfully at Approved.
Rejected documents return to Open for correction while retaining their decision
history. Store applies only to Item requisitions; Fixed Asset and Service use
Purchase. Partial shipment and receipt are allowed without over-shipment or
over-receipt; Direct Transfer may post a selected partial shipment and its
matching receipt together when the user has the explicit Direct Transfer
permission. Purchase release without a working BC connection records
`BC_PENDING` and never claims a successful sync.

A user must not approve a manually created requisition that they created.
System-generated feed drafts may be reviewed and approved by the Farm Manager
for that farm; a manually created requisition from that same Farm Manager must
go to the LOB's `OPERATIONAL_ADMIN` (Head of Farms) or another authorized
approver. `STANDARD_USER` is the farm-worker persona: it may enter permitted
physical counts and create or edit Open requisitions, but it has no approval,
release, shipment, receipt or Direct Transfer authority unless an explicit
permission is granted through the existing permission model.

Department matching uses shared master identities rather than text comparison:
Department is represented by a company Cost Center Master row of type
`DEPARTMENT`, and both users and locations reference that identity. The sender
department is limited by the source location and the user's authorization.
Existing Inventory Ledger and financial/cost posting remain the Item Ledger and
Value Entry evidence; a duplicate ledger is not created. Common Purchase and
Feed Requisitions use separate company-owned Number Series.

For feed configuration, supported SILO fields return to the SILO record in
Location Master; the duplicate Silo Feed Setup screen is removed only after
field and validation parity is verified. Company owns forecast horizon,
schedules, truck target, bulk multiple and alert percentage; farm may override
lead time and submission schedule; the feed item owns bag weight; and the silo
owns capacity, thresholds, reorder days and feed type. An effective farm
lifecycle row overrides its company row; missing or overlapping effective rows
block only the affected forecast line. If several compatible silos remain,
explicit destination configuration is required rather than an arbitrary pick.
The approaching-truck warning begins at a configurable 90% and never turns the
truck target into a hard cap.

Generated July-June Reporting Periods remain inactive drafts until an
administrator reviews and activates them. Physical count has a configurable
Sunday 08:00 Triple C starting schedule and may also run on demand. Every
nonzero variance requires Farm Manager approval before ledger posting. The
later Tentative Plan uses five completed Wednesday-Tuesday weeks, normalizes
actual consumption against lifecycle-expected consumption, and uses the ISO
week containing the production date for `YYYYWW` when that deferred plan enters
scope.

## 2026-10-01 — runDownDate is the first day animals cannot be fed (supersedes Task 4 threshold ruling)

Rishi's ruling, confirmed verbally 2026-10-01: **runDownDate is the first day
demand exceeds the silo's available stock** (demand > opening balance, i.e. the
day the animals cannot be fully fed from what is on hand). This supersedes the
Task 4 implementation that set runDownDate to the first day the closing balance
fell at or below the silo's low-level threshold.

The threshold (lowLevelKg) remains meaningful for:

- `shortfallKg` (the reorder deficit calculation);
- `refillDate` and `requiredOn` (derived from runDownDate minus the silo's
  reorder buffer and the farm's lead time);
- operator alerts.

`shortageDate` (first unmet demand day) is now identical to `runDownDate`
because they use the same trigger condition. The old distinction
("run-down reaches low level" vs. "stock is truly exhausted") is retired.

Consequence: if a silo's balance stays above zero throughout the visible range
but the threshold is breached, runDownDate is null (animals are not hungry)
even though a shortfall still exists. That shortfall still drives a requisition;
the visual run-down date just does not appear.

All engine tests, service tests and web grid tests were re-pinned to the new
semantics in commit `22b9bede` on `feat/feed-forecast-requisition-integration`.

## 2026-10-02 — Feed Forecast grid date columns, run-down date formula, clean data (no dashes), and internal BC fulfilment

Rishi's rulings, confirmed 2026-10-02:

1. **Feed Forecast Grid Layout:** Dates must not appear in different rows. Dates must be in the same row as horizontal columns (dynamic date pivot columns across the top). Each (batch, item, shed) is a single unified row.
2. **Run Down Date Formula:** Run-down date is calculated from `Total Stock / Total Daily Consumption` (Days of Feed = Total Stock / Total Daily Consumption; Run Down Date = Planning Date + Days of Feed).
3. **Clean Data (No dashes):** Eliminate all placeholder dashes (`-`, `—`) from the Feed Forecast grid and related UI. Always display real, proper data (e.g. `0.00`, `0`, valid dates, or clean text).
4. **Internal Fulfilment for Business Central Requirements:** Build everything internally for the Business Central (BC) scope within NAVFarm. Do not leave out Mill Consolidation, Transfer Orders (TO), Vehicle Loading/Dispatch, and TO Receipts merely because external BC is not yet connected. Build the full internal pipeline in NAVFarm, structured with an integration toggle (`INTERNAL` vs `BC`) so that when BC is connected in the future, the user has the choice to use either Internal or BC fulfilment.

## 2026-10-03 — Feed TDD workbook governs feed; in-house mill pipeline

Rishi's rulings, given section by section on 2026-10-03 while reviewing
`NAVFarm_Feed forecast TDD with examples (1).xlsx`. Design:
`docs/superpowers/specs/2026-10-03-feed-tdd-alignment-and-inhouse-mill-design.md`.

1. **The feed TDD workbook governs feed.** Where it conflicts with an earlier feed ruling, the
   workbook wins; behaviour it does not describe is dropped.
2. **Safety stock is separate, default 0.** Shortfall = demand + safety stock − opening −
   confirmed incoming. Supersedes Q3 (low level inside the shortfall). Reason: the Worked Example
   has Below Feed Level 1,000 KG and still orders R2 9,000 KG ("Buffer zero").
3. **Run-down date = first shortage date** (Engine Step 7, Dashboard row 55). Supersedes
   2026-10-02 ruling 2 (stock ÷ daily use), which the workbook calls indicative only.
4. **In-house only, no In-house/BC selector.** Amends 2026-10-02 ruling 4: the mill pipeline is
   built in NAVFarm; documents keep stable IDs and `integration_status = NOT_APPLICABLE` for a
   later connector. No outbox, no simulated BC state.
5. **Mill stock in-house comes from a Production Output Entry** (diet, KG, bin, date), without
   raw-material consumption.
6. **Removal stops at pre-feed fields.** Feed-era fields absent from the workbook are removed;
   fields that existed before 25 Sep (`silo_reorder_days`, `feed_wastage_pct`) stay but the
   forecast no longer uses them.
7. 2026-10-02 rulings 1 (date columns) and 3 (no dashes) stand.

## 2026-10-03 — Feed requisition lines per batch, house, silo and item; common requisition kept

Rishi, 3 Oct, after reviewing what the client documents say about requisitions:

1. **Feed requisition lines are per batch, house, destination silo and feed item** (and required
   date), not one line per silo and item. Sources: TDD workbook Engine Step 9 "Create or update
   linked draft lines per farm, batch, house, destination silo, item and required date"; MOM Feed
   and Logistic 21 Aug 2026 "Feed requisition will be raised on the basis of Per Batch, Per House,
   and Per Silo". The silo/item totals (recommended quantity rounded to the bulk multiple) are
   shown on the requisition as a summary; ordering and rounding stay per silo and item (Engine
   Step 8), so batch/house lines carry their share of demand.
2. **The common requisition and approval flow stays as first developed** from Rishi's 1 Oct
   specification (Item / Fixed Asset / Service; Store or Purchase; approval precedes release;
   separate approval, document and fulfilment states). The feed TDD work does not replace it;
   Part E adds its screens and the feed entry point beside it.

## 2026-10-04 — Where each requisition kind is created

Rishi, 4 Oct: **from the Feed Forecast (its Feed Requisition tab) only feed requisitions are
created; from the common Requisition / Approvals area (Approvals → Requisitions) requisitions of
every kind are created** — Feed, Item, Fixed Asset and Service. Both feed entry points use the same
feed document and API; the Feed Forecast tab never offers the common kinds. This confirms the Part E
plan (`docs/superpowers/plans/2026-10-04-feed-part-e-requisition.md`, Tasks 10 and 13).

## 2026-10-04 — Requisitions are created and edited in a dialog

Rishi, 4 Oct: a requisition — common (Item / Fixed Asset / Service) and feed alike — is created and
edited in a **dialog** that carries its header fields and its lines, the same way for both kinds.
Until now the common requisition opened its header form and lines on the page in place of the list
(built to "match the feed document"; no one had decided a dialog). A requisition that can no longer
be edited (submitted, approved, released) still opens read-only.

## 2026-10-04 — Feed screens follow the workbook field for field; a real dashboard

Rishi, 4 Oct:

1. **New from the Feed Forecast is Feed, automatically.** The Feed Requisition tab's New skips the
   "what is this requisition for?" choice and opens the feed requisition straight away.
2. **Every page shows the fields the TDD workbook lists for it** — field names, order and content —
   checked page by page against `NAVFarm_Feed forecast TDD with examples (1).xlsx`.
3. **The Feed Forecast Dashboard is a dashboard:** the user first selects what to look at (farm,
   date/range or reporting period, house, silo, feed item, bulk/bagged), then sees the figures as
   charts and graphs (with the detail table beneath), not only a table.
4. **The Feed Forecast shows the silo number (code) and the silo name** on its rows.

## 2026-10-04 — The forecast grid shows the stock every day until it runs out

Rishi, 4 Oct (from two screenshots of VIL100's forecast): a row went blank while its silo still held
stock, and the red 0 appeared only from the shortage date with nothing on the days before.
Ruling: every date cell of a forecast row shows that row's silo/feed-item projected balance for that
date — whether or not that batch eats on that day — until the balance reaches 0; the date it reaches
0 shows a red 0. **Daily** view: one column per day from the start until the stock is 0 (default end
= the latest first-shortage date of the shown rows, never beyond the 45-day maximum; a user-typed
To still wins). **Weekly** view: 7-day columns over the same span, each showing the balance at the
end of that week, until 0. Workbook basis: Engine Step 6 "Compute each day separately" and Step 7
"Projected closing KG and shortage date"; Engine §5 row 70 "projected closing … shortage date".

## 2026-10-04 — Tenant and Company admins may approve their own requisitions

Rishi, 4 Oct: when a **Tenant Admin** or a **Company Admin** creates a requisition, they may also
approve it themselves. This applies to common requisitions (Item / Fixed Asset / Service) and feed
requisitions alike. It **supersedes** the 2026-10-01 rule "manual self-approval is forbidden" for
those two user types only. Every other user type (Farm Manager, Head of Farms / OPERATIONAL_ADMIN,
Standard User) still cannot approve a requisition they created. The approval is still recorded with
the approver's name and time, so a self-approval is visible on the document. (System Admin is not
named by Rishi; treat it like Tenant Admin only if Rishi confirms — until then it follows the old rule.)

## 2026-10-04 — Tenant and Company admins approve every requisition; one Requisitions page

Rishi, 4 Oct (with screenshots of `/approvals/pending` and `/approvals/requisitions` listing the same requisitions):

1. "the tenant and company admin should be able to approve all requisitions, theirs and others". A Tenant Admin or
   Company Admin may approve or reject **any** requisition in their scope, of every kind (Feed, Item, Fixed Asset,
   Service): their own (the self-approval exemption above) and anyone else's, whatever the approval tier or step
   would otherwise require. Other user types keep the existing rules.
2. "why 2 pages for showing the current requisition requests? there should be 1 only". **Approvals → Requisitions
   is the one requisition list.** It shows every kind and status, has a "Waiting for my approval" filter, and
   offers Approve / Reject (with the document's checks and reasons) on pending rows. The Approvals inbox
   (`/approvals/pending`, Approved History, Rejected/Returned) **no longer lists requisitions**. It keeps the other
   sign-offs (physical counts, stage moves, GRNs, …) and shows a link to Requisitions with the pending count.
3. The Feed Forecast → Feed Requisition tab stays as a feed-only view for the farm, where feed requisitions are
   drafted from the forecast. It uses the same rows, documents and actions as the Requisitions page; it is not a
   second implementation.

## 2026-10-04 — Common requisition field and button list

Rishi gave the common requisition's header, line, buttons, item tracking and validations in chat on 4 Oct. The
list is kept verbatim in `docs/superpowers/plans/feed-completion/common-requisition-spec.md` and governs that
document. Read with the 1 Oct rulings: approval still precedes Release. "PR synced to BC" stays in-house, recorded
as `BC_PENDING` with Link PO (3 Oct in-house rule). "Item Ledger + Value Entry" is the existing inventory ledger
plus cost/journal posting; no duplicate ledger is created (1 Oct). The 4 Oct admin approval rule covers approval
only; it does not exempt admins from the department checks on Transfer Shipment and Receipt unless Rishi says so.

## 2026-10-04 — Page and tab names follow the workbook

Rishi, 4 Oct: "the proper naming of the tabs and the pages according to the shared file". Page titles, tabs, section
headings and dialog titles use the workbook's sheet and SECTION names (mapping table in the master plan, WP1d).
Routes and URL tab keys are unchanged. Screens the workbook does not have keep our names.

## 2026-10-04 — Feed Forecast tab names; Stages removed; admins keep department checks

Rishi, 4 Oct:

1. The Feed Forecast tabs are **Dashboard · Calculation · Requisition · Physical Stock Count**.
2. "if not in the file then remove it properly". The forecast's "Stages (n)" sub-tab is removed with its component,
   strings, response field and specs. The engine's stage-chain projection, which picks the next diet, stays because the
   file has it. Other feed-page features that are not in the file and did not exist before 25 Sep go the same way.
3. "the checks should still work and they can only approve the requisition created by anyone". Tenant and Company
   admins get no bypass of the department checks on Transfer Shipment and Receipt. Their only extra power is
   approving any requisition, whoever created it, their own included.

## 2026-10-04 — Requisition LOB scope uses the farm's LOB; merge GitHub main locally for lot/serial

Rishi, 4 Oct:

1. The requisition services filtered on `company_master.lob_id`, a column that exists in no database, so restricted
   users (Farm Manager, Head of Farms, Standard User) got a 500. A requisition's line of business is **its farm's**
   (`location_master.lob_id`). Requisitions with no farm, and farms with no LOB, are visible to every LOB. No schema
   change.
2. Merge GitHub `origin/main` (Arun's PR #13 lot/serial work, after a fresh fetch) into the feed branch **locally**,
   as its own step, before building Item Tracking (WP1c). Nothing is pushed. Conflicts are resolved keeping the feed
   work on the files this branch owns, followed by the full gates and a live check.

## 2026-10-05 — Demo roles get requisition permissions

Rishi, 5 Oct. The seeded MANAGER and OPERATOR roles had no PROCUREMENT permission rows, so a realistic restricted
user was refused on every requisition route. A data script (AGENTS.md §4 shape: plan / `--verify` / `--apply`, local
only) grants requisition permissions (PROCUREMENT / REQUISITION):

- Farm Manager and Head of Farms (OPERATIONAL_ADMIN) roles: view, create, edit, submit, approve.
- Standard User / Operator roles: view, create, edit, submit, but **not** approve.
  Release, shipment, receipt and Direct Transfer stay as configured; they are not part of this grant.

## 2026-10-05 — Requisition is its own menu item, common kinds only; FA/Service lines are Description + Qty

Rishi, 5 Oct:

1. Requisitions leave the Approvals menu. A top-level sidebar item **Requisition** lists and creates **common**
   requisitions only (Item, Fixed Asset, Service), with Approve / Reject on pending rows. **Feed requisitions live only
   under Feed Forecast → Requisition.** The Approvals page keeps the other sign-offs. This supersedes the 4 Oct ruling
   that the hub lists every kind. Old URLs (`/approvals/requisitions`, `/inventory/requisitions`) redirect to the new page.
2. Asked about the NOT NULL unit on FA/Service lines, Rishi said "follow the file shared". His list says "FA and
   Service: Description + Qty only", so those lines carry no unit. `requisition_line.uom` becomes nullable: a
   relaxing MODIFY, nothing dropped, like 0142. Item lines keep the item's unit.

## 2026-10-05 — Build order: common requisition, then feed requisition, then feed forecast

Rishi, 5 Oct: "first finish the common requisition then the feed requisition and then the feed forecast completely".
The work packages are regrouped into three phases (master plan, "Build order (5 Oct)"). A phase is finished before the
next begins, except work already in flight when this was decided.

## 2026-10-05 — One requisition document; approval is its decision workflow

Rishi clarified that Common Requisition and Approval are not competing document types. A requisition is the business
document (header, lines, release and fulfilment); approval is a separate decision workflow applied to that document.
There is one top-level Requisition list and document experience. It includes Item, Fixed Asset and Service requests,
including feed items. It owns the "Waiting for my approval" filter and Approve / Reject actions. The general Approvals
inbox does not duplicate requisition rows; it remains the inbox for other operational sign-offs.

A feed request may start in either place:

- Feed Forecast creates the same requisition document, prefilled from the selected farm, shed, silo, feed item,
  required date and calculated quantity.
- Requisition permits the same feed item to be requested manually as an Item requisition.

`FEED_FORECAST` and `MANUAL` are origins of an Item requisition, not separate user-facing requisition types or separate
document implementations. The existing stored `FEED` subtype and `/feed-requisition` route require a compatibility
transition so existing rows and bookmarks keep working while all new mutations converge on the canonical requisition
service. Approval state, document state and fulfilment state remain independent. Approval precedes Release.

This supersedes the earlier 5 Oct ruling that feed requisitions live only under Feed Forecast and are excluded from the
common Requisition list. Feed Forecast retains its Requisition entry point, but it opens or creates the same canonical
document shown by Requisition.

## 2026-10-05 — Feed Forecast display and interaction correction

Rishi confirmed the following UI and range rules:

- Dashboard selection is hierarchical: Farm, then Shed, then Silo. Results load only when all three selections are
  valid. On initial load the first available Farm, then that farm's first Shed, then that shed's first linked Silo are
  selected automatically. Changing Farm or Shed automatically selects the first valid child; data from an invalid or
  stale child is never displayed.
- Farm, Planning Date and View/Range are the shared Dashboard/Calculation context and remain selected when switching
  tabs. Shed and Silo are not mandatory Calculation inputs.
- The shared default view is Custom. Date From is the farm's current date and Date To is six calendar days later,
  giving exactly seven displayed dates including the current date. Custom remains bounded by those explicit dates;
  Daily and Weekly keep their separate run-down display rules below.
- Calculation runs for the whole selected Farm and forecast period. Shed, Silo, Batch, Feed Item and Bulk/Bagged are
  optional result filters: they narrow the displayed rows without changing or rerunning the underlying farm calculation.
- With a Silo selected, Dashboard KPIs, charts and details are scoped to that Silo unless explicitly labelled
  otherwise. Farm-wide figures required by the workbook, especially **Farm Total Order This Cycle**, remain visible
  as clearly labelled farm totals alongside the selected-Silo information.
- The Dashboard filter bar contains Farm, Shed, Silo, Planning Date and View/Range. Feed Item and Bulk/Bagged are
  displayed as facts for the selected Silo, not repeated as Dashboard filters.
- For the selected Farm → Shed → Silo, the Dashboard must show all of these fields explicitly; a chart may visualise
  a value but must not replace or hide the field: Current Diet Feed Item; Mill Loading Bin No.; Silo Capacity KG;
  System Balance KG; Daily Requirement KG; Days of Feed Remaining; Projected Need for Selected Range KG; Current Diet
  Days Remaining; Next Diet Feed Item; Silo Available for Next Diet Feed Type; Projected Shortfall KG; Recommended
  Order Qty KG; Farm Total Order This Cycle KG; Requisition Status; Submission Deadline. Farm Total Order This Cycle KG
  is clearly labelled as farm-wide; the remaining values are scoped to the selected Silo unless their field definition
  inherently says otherwise.
- Dashboard facts should use KPI cards and useful charts where they clarify balances, demand, run-down and diet change;
  the detailed workbook table remains available below them.
- Approved Dashboard layout: primary KPI cards show Current Diet, Silo Capacity, System Balance, Daily Requirement,
  Days Remaining and Recommended Order; forecast details show Projected Need, Current Diet Days Remaining, Next Diet,
  next-diet Silo availability and Projected Shortfall; fulfilment details show the real Mill BIN assignment,
  Requisition Status and Submission Deadline; Farm Total Order is a separate farm-wide card. Supplementary charts are
  projected closing balance with thresholds/run-down and selected-range current-versus-next-diet demand. Charts never
  replace the explicit values.
- Daily starts on the selected date and shows every daily closing balance through the date stock becomes empty, capped
  by the configured 45-day maximum.
- Weekly starts on the selected date and shows consecutive seven-day groups through the group containing the empty-stock
  date. A weekly value is the closing balance at that group's end (or zero on the run-down date/group), derived from the
  same daily projection.
- New Physical Stock Count opens in a dialog over the count list instead of replacing the page body.
- The workbook's Feed Plan (Tentative versus Actual, with retained run versions) is brought into the Feed Forecast work.
  The existing Feed Planning screen is configuration and does not satisfy this requirement. Tentative uses five completed
  weeks of posted consumption adjusted for known population/diet changes; Actual uses approved requisition quantities.

The running API on 5 Oct proved the range defect: VIL100 on planning date 5 Oct calculated `horizonTo=19 Nov` and a
run-down date of 21 Oct, but DAILY returned only 5 Oct and WEEKLY only 5–11 Oct. The data exists in the projection; the
view contract truncates it before the web can render it.

## 2026-10-05 — Item Tracking after release, and four readings of Rishi's list (ours, to confirm with Rishi)

These are interpretations of the 4 Oct list (`common-requisition-spec.md`) made in WP4a. They are **ours, not Rishi's
rulings**. The coordinator asked for them to be recorded.

1. **Who assigns Item Tracking after release.** The list says tracking is "MANDATORY before Transfer Shipment post",
   and that the shipment is "Done by sender department user". So on a released Store requisition, the Lot/Serial
   assignment for the unshipped balance belongs to the **From sub-location's department**: the store that ships picks
   the lot. While the document is Open, the requester assigns it on the line, as before. Admins get no bypass
   (4 Oct bound).
2. **Direct Transfer checks the From department only.** The list puts Direct Transfer under the Transfer Shipment
   button: "If Direct Transfer = True: Shipment + Receipt posted together". One press by the sender department posts
   both legs. Checking the To department as well would make Direct Transfer impossible between two departments,
   because a user has exactly one department.
3. **Serial-tracked lines ship their whole balance in one shipment, one serial per unit** (WP4a fix round 1). A partial
   shipment would leave FIFO, not the document, to choose which serials leave, and the receipt could not know which
   to copy. Partial serial shipments stay refused until each event records the serials it consumed. Lot lines may
   still ship partially, and the unshipped balance can be given another lot. This applies to every shipment of a
   serial line: the requisition's Transfer Shipment, a standalone Stock Transfer, and Direct Transfer.
4. **A transfer shipment draws only from its From location** (coordinator's ruling, 5 Oct). origin/main's company-wide
   serial fallback in `applyFifo` stays for other callers. A stock transfer refuses instead of consuming stock held
   elsewhere, which would bypass the From-department check.

## 2026-10-05 — Feed requisitions in the one document: feed fields shown, mill flow fulfils

Rishi, 5 Oct (to the desktop controller, after confirming the unified-requisition rulings above):

1. A requisition for feed shows Rishi's common header and lines **plus** the workbook's feed fields, but only when the
   requisition is for feed (Requisition and Loading Sheet §1–§2: Production Date, Submission Deadline, Priority, Farm
   Total vs truck target, per-line destination Silo, Recommended Qty, Days Remaining, delivery date, batch breakdown).
2. An approved feed requisition is fulfilled by the workbook's **mill flow**: Feed Mill Manager Consolidation Sheet →
   Transfer Order from the mill → Loading Instruction Sheet → Dispatch → TO Receipt at the silo (master plan Part B).
   It is not released as a common Store/Purchase transfer.

## 2026-10-05 — Feed Forecast first: Rishi's work order (reverses the correction plan's)

Rishi, 5 Oct (evening): finish the Feed Forecast surface first — **Dashboard, then
Calculation, then the Feed Plan, all under Feed Forecast — then the Feed Requisition
tab under it too — and only then the one common Requisition page** and the rest
(unified requisition Tasks 1–5, mill flow, planning/period end). The correction plan's
order (Tasks 1–5 before Tasks 6–9) is reversed on his instruction: the forecast's
Daily/Weekly horizons, shared Farm → Shed → Silo selection, Dashboard KPIs/charts,
Physical Stock Count dialog and Tentative-vs-Actual Feed Plan come before the
canonical requisition service and the `/feed-requisition` facade.

The API being down (nothing listening on :2877) was the cause of the 500 Rishi saw
in the frontend on 5 Oct evening; the running `dist/main.js` was restarted.

## 2026-10-05 — MILL location and real loading-bin source enter the Feed Forecast scope

Rishi added a `MILL` Location Type and the fields required by
`NAVFarm_Feed forecast TDD with examples (1).xlsx`; where the workbook is silent, add only the minimum fields needed
to fulfil its workflow and label those fields as NAVFarm design rather than client-specified fields.

`MILL` and `BIN` are both Location Types. A company can have multiple root MILL locations and each MILL can have
multiple child BIN locations, analogous to multiple root Farms with multiple child Sheds. A BIN's parent must be a
MILL; a MILL has no Farm parent. This supersedes the proposed separate Loading Bin child table.

The workbook is sufficient for the mill-specific capacity contract (Feed Forecast row 11; Checkpoints and Validations
rows 9 and 38): the MILL holds capacity per day, capacity per hour, bulk daily allocation, bagged daily allocation and
diet priority. Its child BIN locations provide the loading-bin assignment for a feed item/diet and production slot.
One BIN cannot be assigned to two diets for the same slot. Dashboard `Mill Loading Bin No.` is read from this real
location assignment via the current diet's Item Master Diet No.; no placeholder or invented bin is shown. Standard
Location Master fields remain owned by Location Master rather than duplicated in a second Mill Capacity Master row.

Each BIN is also the physical inventory location for produced feed. Production Output posts positive Item Ledger and
Value Entry movements to the BIN; loading/dispatch and transfers consume stock from that BIN; farm receipt posts the
other leg to the destination Silo. Mill feed stock is therefore auditable by BIN and is not held as an undifferentiated
balance on the parent MILL or in a separate balance column.

A BIN is assigned to a Feed Item/Diet by production date and production slot, not permanently. The same BIN may serve
another diet in a later non-overlapping slot. The system blocks two diet assignments for the same BIN and slot and
blocks a change while the BIN still carries positive stock of the previous item, so item balances cannot be mixed.

Production slots are controlled master data, not free text. Production Slot Master contains Slot Code, Slot Name,
Start Time, End Time and Active status. BIN diet assignments reference the slot record. Triple C's actual slot names
and times remain configuration input; NAVFarm must not seed invented shifts as customer truth.

Production Slots may cross midnight. Production Date is the calendar date on which the slot starts; an End Time earlier
than or equal to Start Time means the slot ends on the following calendar date.

Mill and BIN capacities are entered and displayed in TON, with decimal values allowed. The system converts capacity to
canonical KG using exactly 1 TON = 1,000 KG for forecast, capacity comparison, ledger, requisition and transfer logic,
while retaining the entered TON value for master-data display and editing.

Approved minimum field set:

- MILL Location: generated Mill Code, Mill Name, Daily Capacity TON, Hourly Capacity TON, Bulk Daily Allocation TON,
  Bagged Daily Allocation TON and Status. Bulk plus Bagged daily allocation cannot exceed Daily Capacity.
- BIN Location: generated Bin Code, Bin Name, required parent Mill, Bin Capacity TON, Feed Type (Bulk or Bagged) and
  Status.
- BIN Diet Assignment: Bin, Feed Item/Diet, Production Date, Production Slot and Diet Priority, with the overlap and
  positive-stock change protections above.

Company scope and audit fields remain the existing automatic Location/Master fields. Do not create a duplicate Mill
Capacity Master or add fields beyond the approved set unless a later workflow proves one is necessary.

For Dashboard `Mill Loading Bin No.`, resolve the next scheduled BIN assignment for the selected Silo's current diet
on or after the shared Planning Date. Display the BIN together with its Production Date and Production Slot. If no such
assignment exists, display `Not scheduled`; do not fall back to an arbitrary BIN.

Dashboard and Calculation are the top implementation priority. Build and verify their farm calculation, selection,
fields, filters and charts first. Until the later MILL/BIN foundation is connected, Mill Loading Bin remains the honest
`Not scheduled` unavailable state. The Dashboard is not declared fully complete until that foundation supplies and the
live check proves a real effective BIN assignment.

## 2026-10-05 — Common requisition: requester, Service lines, receipt and release

Rishi, 5 Oct, answering the Phase 1 end-to-end findings:

1. Requester User ID shows the user's **login (email)**, not the internal id.
2. Service lines follow his list: **Description + Qty only**. The optional Resource picker is removed from Service lines.
3. "The one requesting is the one who would be receiving." Transfer Receipt is posted by the **requester**. The list's
   department check still applies (the requester's department must match the To Sub-Location). The requester needs no
   separate receive permission. Direct Transfer remains the sender's single action that posts both.
4. **Release** may be pressed by **any user who may approve** the requisition. This replaces the 1 Oct
   sender-department rule for Release only; Transfer Shipment stays with the sender department.

## 2026-10-06 — Feed Forecast display horizon, shortage date and delivery lead time

Rishi confirmed that the Calculation grid displays no more than 45 calendar
days, but the engine must continue its background projection beyond the
displayed range when necessary to determine **First Shortage Date**. Run-down
Date and First Shortage Date are the same business date, so the Calculation
grid shows only **First Shortage Date** rather than introducing a separate
Run-down Date column.

The background calculation continues with the applicable future lifecycle feed
plan, headcount, feed rate, confirmed receipts and diet changes until shortage
is found. If no future consumption exists, First Shortage Date remains empty.
Delivery Date is exactly two calendar days before First Shortage Date. Within
the displayed 45-day grid, a source that has reached shortage carries `0.00`
through every later visible date instead of showing blank cells.

This refines the 5 Oct 45-day rule: 45 days limits displayed date columns and
user-selected ranges; it does not limit the background search for First
Shortage Date.

## 2026-10-06 — Feed Forecast dates and balances are scoped to each calculation line

Rishi confirmed that each Calculation row may have its own First Shortage Date
and Delivery Date. The physical Silo + Feed Item balance remains one canonical,
shared stock projection, but a Batch + Stage + Feed Item row displays that
balance only during the dates for which that row has applicable feed demand.
It must not inherit a flat balance tail, First Shortage Date or Delivery Date
from another lifecycle row merely because both rows draw from the same Silo and
Feed Item.

First Shortage Date is shown on a calculation line only when the shared source
shortage occurs inside that line's applicable demand period. Delivery Date is
then exactly two calendar days earlier. If the lifecycle plan has no applicable
feed row for the next stage, the system reports that configuration gap instead
of inventing a feed rate, continuing the previous stage's consumption, or
showing a speculative shortage/delivery date.

Rishi also authorised applying the already-reviewed additive MILL/BIN tenant
migration directly to the local development databases without taking a backup.
This local-only instruction does not change the backup requirement for shared,
RDP, test or production data. The migration adds schema support only; it must
not create invented MILL, BIN, production-slot or diet-assignment rows.

## 2026-10-06 — Master Data Edit Field Parity

Rishi ruled that only the fields shown during creation of a record (such as
a Location based on its Location Type) should be shown or asked when editing.
Edit cards must not display irrelevant conditional fields (e.g. MILL, BIN or
SILO fields when editing a FARM). `MasterDataTable` evaluates `isFieldVisible`
on edit against the record's current values so that edit forms match the exact
type-specific field set of create forms.

## 2026-10-07 — Feed requisition Type, Source and document boundary

Rishi clarified the Feed Requisition fields after reviewing the workbook and
the running Inventory Setup screen:

1. **Feed is an Item requisition.** The user-facing Requisition Type remains
   `ITEM`; `FEED_FORECAST` and `MANUAL` are not requisition types.
2. **Source records how the requisition was created.** It is read-only and is
   one of `MANUAL_ENTRY`, `AUTO_FORECAST`, `STOCK_TAKE_TRIGGERED` or
   `DIET_CHANGE_UPCOMING`. Event-created rows retain their source evidence.
3. **Every feed source carries the same four required line values:** Destination
   Silo, Feed Item, Requested Qty and Proposed Delivery Date. A manual user
   enters them; a forecast, stock-take or diet-change event supplies them.
4. **One header represents one farm/submission cycle and contains multiple
   silo/item/date lines.** A scheduled rerun updates the matching open draft
   rather than creating duplicates.
5. **Configuration is consumed, not re-entered, on the requisition.** Effective
   bag size, bulk multiple, truck target, production schedule, silo feed type,
   capacity and thresholds come from Inventory Setup. Farm total is the sum of
   requested BULK line quantities; target trips are its ceiling division by the
   effective truck target. The target is not a cap.
6. `Current Silo Feed Item No.` stays removed. `Destination Silo` is the one
   editable silo column. Recommended Qty remains the read-only system evidence;
   Requested Qty is the editable farm value. Header Required Delivery Date is
   the earliest line Proposed Delivery Date.

This ruling supersedes the workbook row that labels `FEED_FORECAST`/`MANUAL`
as Requisition Type and resolves the workbook's contradictory one-silo header
against its multi-line sub-form. The present implementation scope ends at the
requisition document and approval. Feed Forecast Dashboard/Calculation are
review-only afterward; loading, consolidation, dispatch, receipt and BC work
remain separate unless Rishi brings them into scope.

## 2026-10-07 — Requisition form contract and feed-line Reason Master

Rishi approved the following correction to the common and feed requisition forms:

1. The common requisition header follows his supplied field list: Requisition No., Date, Main/Farm Location,
   requester login/name/department, Sender Department, Type, Open/Released Status, Purpose, conditional From/To
   Sub-Locations, Direct Transfer and Remarks. The requester values come from the authenticated user and User Setup;
   they are never typed by the requester.
2. The common line table follows his supplied line list. Item lines select Item No. and derive Item Description;
   Fixed Asset and Service lines enter Description and Qty only. Header locations flow to the read-only line locations;
   shipped/received quantities and balances are posting results. Item Tracking remains a line action.
3. Feed alone carries a line Reason. It is selected through the shared searchable control from active, company-scoped
   Reason Master rows. It is required when the chosen feed item is an exception to the lifecycle requirement and is
   otherwise optional. New rows store the Reason Master identity; legacy free-text exception reasons remain readable.
4. Master-backed line and header selectors use the shared searchable custom dropdown. Add Line sits in the Lines title
   row, and empty dependent values use explanatory text rather than a dash.
5. Before an unsaved common requisition is saved, the user can return to the requisition type/purpose picker. Entered
   draft data is not silently discarded.
6. Requisition actions use the authenticated user's identity and User Setup department. Purchase release may record
   the real pending integration state, but must not claim a Business Central PO exists while BC remains disconnected.
7. New common requisitions use **Create** in the dialog footer. Before creation, **Back** is shown in the dialog header
   and returns to the type/purpose picker. Once saved, the document workflow actions (Save, Submit, Reopen, Release,
   Transfer Shipment and Transfer Receipt when applicable) are shown in the dialog header; shipment and receipt entry
   panels remain in the document body. Common and feed line-table cells are vertically centred.
8. A Feed form opened from the common requisition picker also keeps **Back** in the dialog header; the Feed Forecast
   page's Feed-only form does not show a redundant Back control. Common requisition workflow buttons remain visible in
   the header while unavailable and are disabled until document state and permissions allow them. Store documents show
   Release, Transfer Shipment and Transfer Receipt; Purchase documents show Release. An item that needs no lot/serial
   tracking leaves the line action area empty instead of displaying “Not tracked”; tracked items retain their assignment
   action and shipment validation.

## 2026-10-07 — Common requisitions in Approvals and scoped admin self-approval

Rishi decided that a common requisition awaiting approval must be actionable
from both the Requisition page and the Approvals inbox. The Approvals Pending,
Approved and Rejected tables therefore include `REQUISITION` requests and show
the same shared, read-only common requisition document for Item, Fixed Asset
and Service. Feed requisitions remain on the Feed Forecast requisition surface.

Because the real common requisition rows are now present in the Approvals
table, the separate “Requisitions waiting for approval / Open Requisitions”
card and the Approvals page “New Request” button are removed. Requisitions are
created from Requisition, not from a generic approval-request form.

Tenant Admin, Company Admin and Operational Admin may approve a common or feed
requisition they created themselves, provided they have the requisition approve
permission. This does not widen scope: only Tenant Admin and Company Admin keep
the existing cross-farm requisition visibility; Operational Admin remains
restricted by their normal operational/farm scope. System Admin self-approval
is still not authorised by this decision.

## 2026-10-07 — Purchase-only FA/Service and Tenant Admin approval authority

Rishi confirmed that Fixed Asset and Service requisitions remain Purchase-only.
Their lines therefore remain Description + Qty; Store-only From/To locations,
shipment/receipt quantities, Direct Transfer and Item Tracking are not shown on
those documents.

Rishi also clarified that a Tenant Admin may approve any supported approval
document within their tenant, including a physical count they submitted. The
Tenant Admin exemption therefore applies to the physical-count maker/checker
guard as well as requisitions. Permission, tenant/company scope and approval
audit recording remain enforced.

## 2026-10-07 — Exact common requisition form contract

Rishi confirmed that every non-feed requisition uses one exact shared form
contract. The header contains only Requisition No., Requisition Date, Main /
Farm Location, Requester User ID, Requester Name, Requester Department, Sender
Department, Requisition Type, Status, Purpose, the Store-only From and To
Sub-Locations and Direct Transfer, and Remarks. Approval, fulfilment,
integration, approver/releaser audit values and linked document references are
workflow information, not additional common-requisition form fields.

Item Purchase lines contain Line No., Item No., Item Description and Qty. Item
Store lines add From Location, To Location, Qty to Ship, Qty Shipped, Qty to
Receive, Qty Received, Remaining to Receive and Balance to Ship. Fixed Asset
and Service remain Purchase-only and their lines contain Line No., Fixed Asset
or Service Description and Qty. Approval, rejection, release, transfer and item
tracking remain actions around this exact field contract and continue using the
existing shared server workflows.

## 2026-10-07 — Requisition approval actions use the dialog footer

Rishi confirmed that requisition approval controls must not scroll inside the
document body. In both common and feed requisition dialogs, approval remarks or
the rejection reason remain immediately above the action area, while Reject /
Approve and Cancel / Confirm Reject render in the dialog's fixed footer. The
same shared decision component supplies both requisition surfaces.

## 2026-10-07 — Feed draft actions use the dialog footer

Rishi confirmed that Save and Submit for approval on an editable feed
requisition belong in the dialog's fixed footer, not at the bottom of the
scrollable document body. Their existing validation, disabled states and API
behaviour remain unchanged.

## 2026-10-07 — Stable visible schema for every common requisition

Rishi clarified that every non-feed requisition must visibly retain the full
common header and line schema, even when a field does not apply to that
requisition's type or purpose. This supersedes only the display/visibility
parts of the earlier “Purchase-only FA/Service” and “Exact common requisition
form contract” decisions; their Store/Purchase semantics and payload rules do
not change.

The header always shows Requisition No., Requisition Date, Main / Farm
Location, Requester User ID, Requester Name, Requester Department, Sender
Department, Requisition Type, Status, Purpose, From Sub-Location, To
Sub-Location, Direct Transfer and Remarks. Purchase documents show the three
Store-only fields as read-only “Not applicable”.

Every line table always shows Line No., Item No., Item Description, Fixed Asset
or Service Description, Qty, From Location, To Location, Qty to Ship, Qty
Shipped, Qty to Receive, Qty Received, Remaining to Receive and Balance to
Ship. Item lines show “Not applicable” for the Fixed Asset or Service
Description; Fixed Asset and Service lines show “Not applicable” for Item No.
and Item Description. All transfer columns on Purchase lines show “Not
applicable”. Store values retain their existing derived/posting behaviour.
Feed requisitions remain separate and unchanged.

## 2026-10-07 — Selected dropdown values follow the field meaning

Rishi confirmed that searchable selectors may show multiple columns while
open, but the closed field must show only the value promised by its label or
table column. A Code or No. field shows only the code/number; a Description
field shows only the description; and a generic entity field such as Item
shows the entity name. Search continues to match the complete code-and-name
option, and the selected record ID and API payload remain unchanged.

## 2026-10-07 — Feed requisitions are decided in their document dialog

Rishi confirmed that a pending feed requisition must not show an “Open in
Approvals” link inside its document dialog. Authorized users can already
approve or reject the requisition there using the fixed-footer actions, while
the Approvals page remains an independent approval inbox. The document keeps
the “Waiting for approval” state message; users without approval authority see
that state without a redundant navigation prompt.

## 2026-10-07 — Feed Forecast Calculation columns show one semantic value

Rishi confirmed that the Feed Forecast Calculation grid follows the same
field-meaning rule as selected dropdown values. A column labelled Code or No.
shows only the code/number. A Name column shows only the name, and a generic
entity column such as Required Feed Item or Current Silo Item shows only that
entity's name. The grid does not join code and name into one displayed value.
Where the available Calculation value is an identifier, its header must say so
(Batch No. and House Code).

## 2026-10-08 — Common and feed draft actions use the dialog footer

Rishi clarified that **Save** and **Submit for approval** belong in the fixed
dialog footer for both common and feed requisitions. This supersedes the
2026-10-04 placement of common Save and Submit in the dialog header. Later
common-requisition workflow controls such as Reopen, Release, Link PO,
Transfer Shipment and Transfer Receipt remain in the dialog header, while
Approve / Reject retain their existing fixed-footer placement. Button
permissions, validation, disabled states and API behaviour do not change.

## 2026-10-08 — Feed Forecast unavailable values use explanatory text

Rishi confirmed that the Feed Forecast must not expose technical or ambiguous
empty values such as `NaN`, `-` or an em dash. On the affected Calculation and
Dashboard fields, data that cannot be calculated is displayed as **Not
available**. A missing shortage date is displayed as **No shortage projected**,
and a delivery date that does not apply is displayed as **No delivery
required**. Stored values and calculation rules are unchanged; this is the
user-facing representation of unavailable results.

## 2026-10-08 — Final common requisition field and workflow contract

Rishi confirmed the final boundary after reviewing the common and feed dialogs:

1. Feed requisitions remain a separate document with the workbook-specific
   header and line fields. This decision does not change the feed form or bring
   mill consolidation, dispatch or feed Transfer Order receipt into scope.
2. Every non-feed requisition visibly retains the complete common header and
   13-column line schema recorded on 7 Oct. Applicability changes the displayed
   value, not the column set: fields outside the selected type or purpose show
   read-only **Not applicable**.
3. Draft **Save** and **Submit for approval** remain in the fixed dialog footer.
   Approval **Reject / Approve** also remains in the fixed footer. Later workflow
   controls remain in the dialog header and stay visible but disabled until the
   document state and caller authority allow them.
4. Purchase and Store keep different fulfilment paths. Purchase uses **Release**
   followed by **Link PO**; release records the truthful pending Business Central
   integration state and does not create an internal transfer. Store uses
   **Release → Transfer Shipment → Transfer Receipt** and never syncs to BC.
5. Transfer Shipment is posted by a user whose User Setup department matches
   the From Sub-Location dimension. Transfer Receipt is posted by the original
   requester and their User Setup department must match the To Sub-Location
   dimension. There is no administrator bypass for either posting check.
6. Direct Transfer remains a User Setup right and posts shipment plus receipt
   together. Item Tracking remains an Item-line action; tracked lots or serials
   are mandatory before shipment and receipt inherits the shipment tracking.
7. Store shipment and receipt continue through the shared stock-transfer posting
   path so Item Ledger and Value Entry are written once. In NAVFarm's current
   schema these are one `inventory_ledger` record per posting leg: quantity is
   the item entry and `rate` / `amount` are its value-entry data; there is no
   separate `value_entry` table. The linked requisition's line quantities and
   Fulfilment state update after every posting and finish at **Received** only
   when all quantities due for receipt have been received.

This supersedes any reading that all common purposes share the same posting
path: they share the same visible field contract, while Purpose decides whether
the operational path is Purchase/BC or Store/internal transfer.

## 2026-10-08 — Feed requisitions continue through in-house transfer fulfilment

Rishi decided that an approved feed requisition no longer stops at Approved.
Its dialog always shows **Release**, **Transfer Shipment** and **Transfer
Receipt** in the header, disabled when state or authority does not permit the
action. Draft Save / Submit and approval Reject / Approve remain in the fixed
footer.

Release resolves each feed line to its active mill BIN assignment for the
requisition production date. Because one feed requisition may use different
source BINs or destination SILOs, it creates and explicitly links separate
stock transfers per source-assignment/destination pair. Shipment and receipt
use the shared stock-transfer posting path, and Fulfilment aggregates posted
quantities across every linked transfer until the requisition is Received.
Mill Consolidation remains out of scope and no Business Central integration is
claimed. This supersedes earlier feed decisions that stopped workflow at farm
approval or left feed transfer receipt for a later phase.

Rishi also reconfirmed the semantic display rule for the feed document. Silo
Code and Feed Item No. show only their code/number, Feed Item Description shows
only its description, and the forecast Reason is a separate field/column rather
than a combined second line beneath the description. Search results may expose
code and name/description in separate columns without joining them in the
selected value.

## 2026-10-08 — Feed Forecast pages, saved calculations and planned incoming stock

Rishi approved the following final page and calculation boundaries:

1. **Feed Plan is an operational tab inside Feed Forecast**, not a Company
   Settings page. **Feed Planning** remains configuration under Company
   Settings → Feed. The Feed Forecast tabs are Dashboard, Calculation, Feed
   Plan, Feed Requisitions and Stock Take & Reconciliation.
2. Bulk Truck Target KG and Bulk Order Multiple use the existing company Feed
   Planning values with nullable overrides for each Farm. Clearing a Farm
   override restores inheritance. Existing master fields and persisted master
   columns must not be removed, hidden, renamed or repurposed; implementation
   may add only fields proven necessary.
3. Reporting Period is primary master data under Farm Operations, not a
   Settings page. Its complete existing field and draft/activation contract is
   preserved when its navigation moves.
4. Calculation starts empty. Filters do not calculate automatically; the user
   explicitly selects the required Farm/date filters and presses Calculate.
   Saving preserves the exact displayed calculation and its effective settings.
   At most one current saved calculation exists per Farm.
5. **Delete calculation** archives the saved run and preserves its evidence,
   lines and any linked requisition. Archiving permits a replacement current
   calculation; it does not physically delete either record.
6. A feed requisition can be previewed and created from the exact current saved
   calculation from both Calculation and Feed Requisitions. The user may edit
   the permitted request fields before creation. One saved run creates at most
   one requisition, and once linked the UI offers View Requisition instead of a
   second creation.
7. An approved, unlinked feed requisition is planned incoming stock on its
   delivery date. If overdue at the forecast stock date it is added on that
   stock date and labelled overdue. Once any explicit feed-transfer link exists,
   the requisition quantity is no longer counted as planned incoming; the open
   transfer balance replaces it. Posted receipt ledger movement remains a
   separate confirmed source. These sources must never be double counted.
8. Forecast roll-forward applies the separately labelled incoming quantities
   on their effective date before consumption, so the following day opens with
   the prior closing balance. Unavailable user-facing values use explanatory
   text rather than `NaN`, a hyphen or an em dash.

This supersedes earlier statements that Calculation is review-only, that feed
workflow stops at approval, or that Feed Planning belongs in Inventory Setup.
Mill Consolidation, Loading Instruction and a dedicated Feed Transfer Order
Receipt page remain deferred.

## 2026-10-08 — Mill BIN release setup stays in the shared master framework

The approved feed Release workflow requires an active MILL → BIN topology, a
Production Slot and an exact-date BIN Diet Assignment. These are setup records,
not Feed Forecast results and not workbook example transactions. Production
Slots and BIN Diet Assignments therefore appear as tabs beside Location through
the existing `/master-data/[key]` framework; no standalone page is introduced.

The assignment records BIN, Feed Item, Production Date, Production Slot and
Diet Priority. It validates the existing BIN feed form and Feed Item diet/type,
and prevents silently changing a BIN to another item while positive stock
remains. No MILL, BIN, slot, assignment, capacity, truck target or order
multiple is seeded as client truth. Release remains disabled with a specific
reason until users configure the real values for the requisition's exact
production date.

## 2026-10-08 — Feed Forecast Calculation uses one control row and no result filters

Rishi clarified the Calculation tab after reviewing the running screen:

1. Farm, Planning Date, View and its applicable Date/Range/Reporting Period
   controls form one row. The current state action is aligned at the right of
   that same row: Calculate before a result, Save Run after calculation, and
   the saved-calculation actions after saving.
2. Shed, Silo, Batch, Feed Item and Bulk/Bagged result filters are removed.
   The calculation grid always displays the complete authoritative Farm result.
   This supersedes the optional display-filter statement in the 8 Oct Feed
   Forecast page design; it does not change the calculation API or saved data.
3. A saved calculation with a material shortage and no linked requisition
   shows Create Feed Requisition. Once that exact saved calculation has a
   linked requisition, the same action position shows View Requisition instead.
   With neither a shortage nor a linked requisition, no requisition action is
   shown. An unrelated requisition for the Farm does not satisfy this link.

## 2026-10-08 — Retained weekly Feed Plan calculation (implementation interpretation)

This records how the already-approved workbook rule is implemented; it is not
presented as a new client field or default. A Feed Plan is a retained,
versioned operational document for the ISO production week. Its evidence is
the five fully completed Wednesday–Tuesday weeks immediately before the
production cycle. For each Feed Item, posted consumption is divided by the
corresponding lifecycle/scheduler-expected consumption to produce an observed
adjustment factor, and that factor is applied to the saved forecast's target
week lifecycle demand. When the comparable historical expected total is zero,
the factor is 1 so the saved lifecycle projection remains visible rather than
being replaced with zero or `NaN`.

A version generated before an approved linked requisition is **Tentative**. A
later version generated after approval is **Actual** and retains both requested
and tentative quantities for variance. Mill Approved and mill-capacity values
remain unavailable until the deferred mill execution configuration/workflow is
actually implemented. Plan codes use `PLAN-<FarmCode>-<ISO YYYYWW>-Rnn`, and
old versions remain queryable rather than being overwritten.

## 2026-10-09 — Approved feed requisitions create an Actual Feed Plan revision

When a run-linked feed requisition is approved, the approval transaction remains
authoritative for the requisition. After that transaction commits, NAVFarm
regenerates and stores the farm/week Actual Feed Plan revision using the
approved requisition quantities. A failed refresh is logged and does not undo
the approval; the revision can be regenerated from Feed Plan. Rejected
requisitions do not create an Actual revision. Mill Consolidation, Loading and
the dedicated TO Receipt remain deferred.

## 2026-10-09 — Feed Mill Consolidation is the next feed-requisition gate

Approved feed requisitions without a consolidation sheet are eligible for a
mill consolidation. The Feed Forecast → Requisition list exposes an all-farms
view for users with company scope and shows Consolidate only when eligible
rows exist. The dialog supports requisition-number selection (including
multiple farms/silos) or a required date range. Creating the sheet assigns one
weekly consolidation number, records the requisition lines and moves the
selected requisitions to `IN_CONSOLIDATION`; adjustment reasons are mandatory
when the mill approved quantity differs from the farm request.

The workbook's Diet No. is read from Item Master. Mill loading bin and
available mill output remain explicitly `Not configured` until the mill
capacity/bin setup is supplied; no illustrative workbook value is seeded.
Business Central transfer-order push and a dedicated TO Receipt remain out of
scope for this increment. A feed silo/item may be requisitioned again only
after its prior requisition is fully received (`RECEIVED`); partial or open
fulfilment continues to block creation with the existing cycle-conflict
message.

## 2026-10-09 — Consolidation is required before feed Release

The feed workflow now requires an approved requisition to be linked to a Mill
Consolidation Sheet before Release. The sheet preserves the destination silo,
requested delivery date and production date as line snapshots, so later draft
or master-data changes cannot rewrite consolidation history. Consolidation
sheets can be listed, opened and finalized; only valid draft/review states may
be finalized. Migration 0155 and the additive line-snapshot migration 0156
were applied through the tenant runner to the registered local tenant
databases and verified directly in `nf_devco`.

## 2026-10-09 — Transfer Order and Receipt are shared; Mill Consolidation is feed-only

The shared Stock Transfer service remains the single authority for Transfer
Shipment, Transfer Receipt, partial quantities, inventory-ledger posting and
requisition fulfilment updates. Common Store requisitions use it directly;
feed requisitions call the same service through their feed-scoped endpoints.
Purchase requisitions continue through their purchase/GRN path. Only Feed
Requisitions require a finalized Mill Consolidation before the feed release
step; no generic requisition or shared transfer service may require a feed
consolidation reference. Business Central remains an unimplemented external
integration, so local in-house transfer records are not represented as BC
successes.

## 2026-10-09 — Feed loading instructions are generated from consolidation

For the current implementation, a feed Loading Instruction Sheet is created
once a Mill Consolidation Sheet exists, one row per consolidated requisition
line. It preserves the farm, destination silo, item/diet, original request,
mill-approved allocation, delivery/production dates and loading BIN snapshot.
Mill users may record compartment and KG loaded; both are mandatory before the
sheet can be marked dispatched. A posted shared Stock Transfer shipment must be
linked before dispatch, so a loading draft cannot imply that stock has moved.
Loading remains feed-only and does not create or simulate a Business Central
document.

## 2026-10-09 — Base Currency is sufficient for stock-count valuation

Base Currency is NAVFarm's authoritative valuation currency. Local Currency is
optional future configuration. When it is absent, physical stock-count
snapshots use an auditable identity rate of 1 in Base Currency instead of
returning `MISSING_LOCAL_CURRENCY` or blocking a valid monetary snapshot.

## 2026-10-09 — Consolidation-approved quantity is authoritative at release

A finalized feed consolidation is the mill's allocation decision. Loading
instructions and the shared Stock Transfer created by Release therefore use
the consolidation line's `mill_approved_qty_kg`, not the original farm request.
Every feed requisition line must be represented by a finalized consolidation
line before Release; a partial consolidation is rejected rather than silently
transferring an unapproved quantity. Shipment, dispatch and split receipts
continue through the shared transfer service so the inventory ledger and
fulfilment balances cannot double-count the original request.

## 8 Oct 2026 — Lot and serial consumption under FIFO costing (defaults, awaiting Rishi)

Costing stays FIFO; the user's lot or serial selection decides which layers a consumption uses
(lot: oldest receipt first inside each ticked lot, one ledger entry per lot; serial: each serial at
its own receipt's cost). Until Rishi decides otherwise: expired medicine and vaccine are blocked and
expired feed warned; the suggested lot is the earliest expiry, then the oldest receipt; anyone may
override the suggestion and the entry is marked as an override; an item's tracking type can change
only with no stock on hand and no draft documents. Plan:
`docs/superpowers/plans/2026-10-08-lot-serial-consumption.md`.

## 8 Oct 2026 — Costing follows the item's method; one ledger entry per activity (user's instruction)

Supersedes the 8 Oct default above that priced a draw from the lot chosen. Cost is now decided only by the
item's costing method: FIFO prices a draw at the oldest receipts at the location at their own price; Average
at the average of what is on hand; Standard at the item's standard cost. Which lot or serial the stock leaves
is a separate, physical record: it is checked against what each lot or serial holds, and does not move cost
(a lot picked for its expiry can be costed from an older receipt). Lot and serial stock is therefore read off
the lots and serials themselves, not off a receipt's remaining quantity (which now belongs to costing alone).

A consumption activity posts as ONE ledger entry for all the animals that took it: the entry carries the
total, its lots as ledger lines (`inventory_ledger_line`), and the receipts it was costed from as
applications. Each animal keeps its own batch transaction with its share of the quantity and cost. When a silo
is short and the farm store gives the rest, that is one entry per location.

Average is a true moving average (9 Oct correction): an issue is priced at Σ signed ledger amount ÷ Σ signed
quantity for the item at the location, excluding the issue being priced, so a draw never shifts the average
(10 @ 10 + 10 @ 20, issue 5 then 10 costs 75 then 150). Stock value for an Average item is that book value, on
the Stock Balance screen and the item ledger history; FIFO items keep receipt-by-receipt valuation. With no
book quantity left the draw falls back to the receipts' own prices. Standard still does not re-value receipts.
An inbound entry for a lot or serials now lists the entries that physically issued from it (`lot_issues`)
beside the cost entries (`applications`).

## 8 Oct 2026 — Lot required only for tracked items; tracked items default to nearest expiry (defaults, awaiting Rishi)

Found while rehearsing batch + scheduler posting for the four costing test items (FIFO / Average × not tracked /
lot tracked, seeded by chapter `09-costing-scenarios`; `pnpm verify:costing` rehearses them and rolls back).

- Scheduler lines generated from the breed lifecycle set `lot_required = true` for every item, so an untracked
  feed demanded a lot number. They now follow the item (lot or serial tracked), the same rule the line form
  applies; the posting check also ignores `lot_required` on a line whose item is not tracked, so lines already
  generated stop asking for a lot.
- A lot-tracked item posted with no lot named (bulk entry, seed, API client) used to be refused at the ledger.
  The entry now takes the in-date lot with the nearest expiry first, then the next, noted on the entry. Expired
  stock is never taken on the system's own choice. A lot the user names still wins; the price follows the item's
  costing method either way.

## 9 Oct 2026 — System schedulers: a stage's standard activities, offered to every batch (Arun's instruction, awaiting Rishi)

Extends, does not reverse, the 13 Sep decision that a scheduler belongs to one batch and stage. That stays true of
`scheduler_header`; what is added is a template a batch's scheduler can be filled from.

- **A system scheduler** holds a stage's standard activities with no batch, dates or animal count: one per company +
  LOB + stage + breed, the breed optional (empty covers every breed; a breed's own one is used ahead of it). It lives
  in its own tables (`system_scheduler`, `system_scheduler_line`, `system_scheduler_line_custom_days`, migration
  0142), not as a batch-less `scheduler_header`, because about 170 queries — feed forecast, data entry, costing —
  read every `scheduler_header`/`scheduler_line` row as a real batch's plan.
- **Matched on the stage's LOB and code, not its id.** Every stage exists twice in `stage_master` (the tenant template
  row and the company's copy) and batches point at either; in nf_devco on 9 Oct the two batches used tenant rows and
  the six schedulers used both.
- **When a batch's scheduler is about to be created** — batch creation, and every stage transfer — and a system
  scheduler matches, the user is asked whether to copy its activities. Yes copies them (a snapshot: later edits to
  the system scheduler never reach the batch; `scheduler_header.system_scheduler_id` records the origin and copied
  lines carry `source = 'SYSTEM'`). No gives an empty scheduler to fill by hand. With no matching system scheduler
  nothing is asked and the lines come from `breed_lifecycle_stages` exactly as before ("keep both").
- **Where nobody is there to ask** (data entry creating a missing scheduler, batch split, transfer posting) a matching
  system scheduler is copied, otherwise the breed lifecycle fills it. This default is ours, not Arun's.
- A system scheduler with no active lines is no match, so an unfinished one never suppresses the lifecycle lines.
- **An empty scheduler can be filled later** (Arun, 9 Oct): while a batch's scheduler — or a system scheduler — has no
  active line, Copy Activities fills it from a system scheduler or from another batch's scheduler, in one
  transaction; refused once it has a line. From a system scheduler the lines are `SYSTEM` and the origin is recorded;
  from a batch's scheduler they are `MANUAL`.
- The Schedulers page has two tabs (labels Arun's, 9 Oct): **Draft** lists the system schedulers, **Active** the batch
  schedulers grouped by batch with running ones first.

Proved by `pnpm nx run api:verify-system-schedulers` (real services and MySQL, rolled back): 18 checks covering
create/duplicate, breed preference, copy, decline, lifecycle fallback, the twin stage ids, transfer and delete.

## 9 Oct 2026 — One mortality path and parity at weaning (Arun's instruction, awaiting Rishi)

Plan: `docs/superpowers/plans/2026-10-09-batch-animal-output-linkage.md`, Phase 1.

- **A death is one posting, however it is entered.** The daily "Daily Mortality Check" line, the Mortality & Health
  panel (`POST /batch/:id/mortality`, all animals or none) and Animal → Dispose with `DIED` inside an ACTIVE batch now
  all go through `BatchService.addTransaction` `MORTALITY`. Before, each did a different part: data entry flipped the
  animal and the stage headcount but wrote no batch transaction, closing-quantity change or cost write-off; the panel
  wrote the transaction but left the animal alive and the headcount unchanged and showed success when the save failed;
  Dispose changed the register only. One death entered on two screens used to be counted twice.
- **An animal-wise batch refuses an anonymous head count**: the register would keep the dead animal alive. Name the
  animal. A named animal must be a live member of the batch; a reason must be a MORTALITY reason (the 21 codes).
- **The stage headcount (`scheduler_header.animal_count`) drops with the death** — the animal's own stage for an
  animal-wise batch. Without it the next stage's scheduler is created from the prior count and brings the dead back.
- **Parity counts completed pregnancies, post weaning** (the 7 Sep decision, TDD row 27 / BBP "Parity incremented on
  weaning POST") is now what the code does. Farrowing numbers the litter (`parity_count + 1`) and no longer changes
  `parity_count`; weaning sets it to the litter's number (idempotent — posting a weaning twice counts nothing twice);
  moving a sow out of a farrowing stage no longer adds one. A sow still LACTATING cannot farrow again until weaned.
- **Not decided here:** whether stillborn/mummified piglets are mortality; write-off at the animal's own book value
  (today the batch's running unit cost is used — a gilt booked at 18 000 was written off at 31 366.67 in the proving
  run); reversal when a mortality count is lowered.

Proved against the running API and MySQL on `nf_devco` (restored afterwards): two sows in a BIO_ASSET batch recorded
dead in one request (batch closing quantity 4→2, bio state, two MORTALITY transactions with detail, both animals DEAD
with the reason, two movement-log rows, tagged bio-asset ledger rows, LACTATION headcount 4→2, two balanced journals);
a gilt disposed `DIED` in a STANDARD batch (closing 3→2, FLUSH headcount 3→2, animal-level bio ledger, balanced
journal); refusals for a head count on an animal-wise batch, an animal from another batch, an unknown reason, an
already-dead animal and a second farrowing while nursing; a sow farrowed (parity stays 0) then weaned (parity 1,
unchanged on a repeat post).

## 9 Oct 2026 — Stage headcounts, transfers and stage moves (Arun's instruction, awaiting Rishi)

Plan: `docs/superpowers/plans/2026-10-09-batch-animal-output-linkage.md`, Phase 2.

- **An animal-wise batch's scheduler counts the animals at its own stage**, matched by stage code (every stage exists
  as a tenant row and a company copy, and animals and schedulers point at either). Before, every header carried the
  whole batch's count — in `nf_devco` the headers said 4, 3 and 3 where the register held 2, 1 and 2 — and KPI
  alerts used it. A death, a transfer, a batch stage move and an animal stage move now all recount from the register
  (`SchedulerHeaderService.syncAnimalWiseCounts`); a new scheduler starts from the animals actually at its stage.
- **Animals keep their own stage when transferred into an animal-wise batch.** The transfer used to overwrite it with
  the destination batch's nominal header stage, which turned a pregnant sow into a quarantine animal. A batch-wise
  destination still moves them to its one stage. A stage may be named (`to_stage_id`, posted transfers only — a draft
  has nowhere to keep it).
- **A transfer posts in one transaction** — animals, both batches' value and head count, ledger legs, movement log and
  status. The bio-asset ledger legs use each animal's own item, not the source batch's first input line.
- **Minimum days count from when the animal entered its current stage** (latest movement into a stage it was not
  already in; the farm entry date only when the log has none). Counting from the farm entry date meant a sow long on
  the farm never looked early: a move 1 day into Farrowing (minimum 2) passed because she had been on the farm 8 days.
- **A batch stage move** takes an event date (not in the future), and in an animal-wise batch the stage being left is
  closed only once nobody is still in it. The stages panel no longer sends a canned remark that satisfied the
  minimum-days check every time, no longer hides a refusal, and asks for the user's reason instead.
- **Not done (needs a decision or a migration):** transfers between batch-wise batches (needs the headcount-transfer
  decision), a stage "applies to sex" setting (schema), and the BIO_ASSET write-off value question below.

**Open accounting question from the Phase 1 review.** For an animal in a BIO_ASSET batch, the death writes off the
batch's average carrying value per head (in `nf_devco` 943 for sows booked at 28 000, because the batch's carrying
value is 3 772 for four sows). `AnimalService.dispose()` used to write the animal's own book value to the bio-asset
ledger. Which is right depends on whether the batch carrying value or the animal's book value is the ledger of
record; not decided here.

Proved against the running API and MySQL on `nf_devco` (restored afterwards): a gilt transferred into an animal-wise
batch kept FLUSH, both ledger legs carried her own item, closing quantity and bio state moved, and every scheduler
header then matched the register; a sow moved 1 day after entering Farrowing was refused ("current: 1 days") although
she had been on the farm 8, then allowed at 2 days, and the Farrowing/Lactation headcounts went 2/2 → 1/3; a death
recounted Lactation 3 → 2; a stage named for the wrong line of business, a draft with a stage, and a future-dated
batch stage move were all refused.

## 9 Oct 2026 — Phase 2 completed: head-count transfers, stage sex setting, split/merge fixes (Arun's instruction, awaiting Rishi)

Migration `0181_headcount_transfer_and_stage_gender` (additive; applied to nf_system and nf_devco by
`db-migrate-all-tenants`; backups taken first).

- **Head-count transfer between batch-wise batches** (`POST /batch-transfer/from/:id` with `quantity`; split and merge
  take it too). A batch-wise batch has no animal rows, so the transfer carries a number of head
  (`batch_transfer.transfer_basis = 'HEADCOUNT'`, no lines) and the source's average carrying value for that many head.
  Posts both batches' bio-asset state, closing quantity, an out and an in ledger leg, and recounts the schedulers.
  **Bio-asset batches only.** Moving head between cost-accumulated (STANDARD/FIFO) batches would also have to move their
  accumulated cost, which is a costing decision nobody has made, so it is refused with that explanation. The recorded
  default (ours, awaiting Rishi) is that head-count transfers between bio-asset batches are allowed.
- **`stage_master.applicable_gender`** (F, M or empty for either; "Applies To" on the Stage master). Enforced when an
  animal is registered into a stage, moved to one, transferred into one by name, or carried along by a batch stage move
  (animals of the other sex stay behind). **Nothing is pre-set**: which stages are sow-only or boar-only is the client's
  to say, so an unconfigured stage admits everyone exactly as before. The demo still has boars in GESTATION until the
  stages are configured.
- **Split and merge fixes found on the way.** A child split out of an animal-wise batch was created batch-wise (its
  animals were invisible to the stage counts and to data entry); it is now the same kind of batch as its parent. A
  split child started with the moved quantity already in it and the transfer added it again (2n); it now starts empty.
  Split and merge run as one transaction, so a refused transfer no longer leaves an empty child batch behind.
- **A batch stage move no longer re-stages dead animals** (the cascade had no live filter, so every dead animal at the
  stage was moved and given a movement it never made).

Proved against the running API and MySQL on `nf_devco` (restored afterwards, migration kept): two batch-wise batches
(100 head at 25 000, 10 head at 2 500); 40 head moved (60 / 15 000 and 50 / 12 500, ledger legs ±40 / ±10 000, scheduler
counts 60 and 50); refusals for more head than held, a head count into an animal-wise batch, and a batch-wise move with
neither animals nor a number; a 20-head split (child 20 / 5 000, parent 40 / 10 000), 2 head dying in the child
(18 / 4 500), the child merged back (parent 58 / 14 500, child CLOSED); Productive Sow set to female-only refused a boar
by stage move and by transfer, admitted a sow, and was cleared.

## 9 Oct 2026 — Phase 2 closed: transfer lines, destination stage, reversing a posted transfer (Arun's instruction, awaiting Rishi)

- **A TRANSFER line in data entry picks nobody.** An animal-wise batch names the exact animal on every entry, and that
  animal is the whole transfer. A batch-wise batch holds no registered animals (a Count Only batch cannot), so its
  TRANSFER line moves a number of head — the value entered, else the line's standard quantity. The old
  oldest-registered-first guess could only ever run against a batch with no animals in it.
- **Animals entering an animal-wise batch without a stage named keep the one they have, and it must be a stage of the
  destination's line of business**; otherwise the transfer is refused and asks for a destination stage. (Before, a sow
  could arrive carrying a stage that the destination's schedulers and data entry know nothing about.)
- **A posted transfer is reversed by a transfer of its own** (`POST /batch-transfer/:id/reverse`, "Reverse transfer" on
  the transfer screen). Nothing posted is edited or deleted: the reversal moves the same animals — or the same head —
  straight back through the ordinary posting path, with the reason `REVERSAL OF <transfer no>`, so value, counts,
  ledger legs and each animal's history show the move and the move back. Refused for a draft, for a reversal, for a
  transfer already reversed, for a date before the transfer or in the future, and when the animals are no longer live
  in the batch they went to (a death or a further transfer overtook it) or the head is no longer there — those need
  their own correction. Animals return to the source batch keeping the stage they have.

Proved against the running API and MySQL on `nf_devco` (restored afterwards): a gilt moved and reversed (batch
quantities back, four ledger legs ±18 000, headers matching the register); a second reversal, a reversal of a reversal
and a reversal dated before the transfer refused; a reversal after the gilt died in the destination refused with
nothing written; 40 head moved and reversed with every figure restored to 100 / 25 000 and 10 / 2 500; a reversal
after 35 of the receiving batch's head died refused ("has 15 head; 40 cannot be moved"); a sow with a stage from
another line of business refused without a destination stage and admitted with a piggery one; a TRANSFER line on a
batch-wise batch posted 12 head (48 / 12 000 and 27 / 6 750) and, with no value, its standard 5.

## 9 Oct 2026 — Phase 3: output into a store, lots, consumption items, BCS (Arun's instruction, awaiting Rishi)

Migration `0182_bcs_metric_repair` (data repair only; applied to nf_system and nf_devco after backups).

- **What a batch produces goes into a store.** An OUTPUT posts to the batch's farm's store (the first active STORE under
  the farm, by code — the pick the feed forecast makes; now one shared helper, `common/farm-store.ts`). It used to enter
  the ledger with no warehouse at all: counted in the company's stock, kept nowhere, so no store transfer or sale could
  pick it.
- **A lot-tracked output gets its lot from the ITEM_LOT number series** when none is typed (a typed lot is kept), and an
  item with a shelf life gets an expiry. A serial-tracked item still needs its serial — a serial is not invented.
- **Every output leaves a `batch_output_line`** (id = the batch transaction's id = the ledger entry's document line), not
  only a by-product. A QR pack and a QC result attach to an output line, and a main output had none.
- **An OUTPUT line posts only the item it carries.** The fallback that took the first item named like "Piglet" or typed
  LIVESTOCK is gone — it could post a semen collection or a manure line into stock as piglets. Output lines already
  required an item when created; one without is refused at posting with a message to fix the line.
- **A CONSUMPTION names its item.** The guess from keywords in the remarks ("med", "vaccin", ...), falling back to any
  active item, is gone — it drew stock and posted cost against an item nobody chose.
- **Body condition score is its own KPI.** The seeded BCS activity carried the code `BCS`, which no scheduler line
  accepts; the form fell back to BODY_WEIGHT, so a 1–5 score was recorded as kilograms. The seed now says `BCS_SCORE`,
  the activity master refuses a metric the scheduler does not know, and 0144 repairs the activity and the lines still
  named after it. Values already posted are history and were not rewritten.

**Not done, and why.**

- **Reopening a posted day (A5).** Re-posting a changed entry after a reopen still posts it a second time. Reversing the
  first posting needs a way to mark a batch transaction as reversed (a column and every reader of batch cost —
  `wip_value`, close, running unit cost — taught to skip it): a reversing row with the opposite sign would be summed as
  cost by the readers that take absolute amounts. That is a schema and costing decision, not a patch. Until it is made,
  a correction is entered as a separate entry.
- **Maturing sows and boars (A6)** needs the client's answer (does a productive sow/boar mature automatically?).
- **Items on the seeded output activities (L1)** are the client's data (which item is a "Piglet Output"); none is invented.
- **Output carries no value unless a rate is entered**: the 8 head posted in the proving run show on hand at 0 value.
  Valuing farm-produced stock (at the batch's cost, at standard, at NRV) is a costing decision for Rishi.

Proved against the running API and MySQL on `nf_devco` (restored afterwards; 0143 and 0144 kept): an OUTPUT line with no
item was refused at creation ("OUTPUT lines require: Item") and, with its item removed, refused at posting with nothing
written; 8 head of a lot-tracked item with a 30-day shelf life posted for a sow with no lot typed — lot LOT-00003,
expiry 2026-11-08 (the entry date plus the item's 30-day shelf life), warehouse MUL100/STORE-001, one output line
whose id equals the transaction's — and showed in the Inventory balance at that store (8 head); a CONSUMPTION with no
item and "ivermectin dose" in its remarks was refused and wrote nothing; the BCS activity and the existing line read
BCS_SCORE / SCORE after 0144.

## 9 Oct 2026 — Phase 6: the animal card reads what was posted (Arun's instruction, awaiting Rishi)

New `GET /animal/:id/activity` (scope-checked like every animal route); the card's Movement tab now reads the movement log.

- **The Movement tab is the movement log.** Assignments, transfers (including those a batch-level stage move makes for
  every animal in step), stage changes and deaths. Before, it was pieced together from the audit trail and the batch
  transfers, so a batch's own cascade and a data-entry death were missing, and the log the 8 Sep decision made the one
  source of HISTORY / LOCATION TRACEABILITY was read by no screen. Birth and herd registration still come from the
  register row; a sale, slaughter or transfer out is not on the log (dispose does not write one) so the herd-exit event
  still comes from the register row.
- **Weights are the ones recorded.** Current weight, daily gain (first to latest reading, in grams a day, only with two
  readings on different days) and body condition score come from the animal's posted BODY_WEIGHT / BCS_SCORE daily
  entries. The card read `current_weight_kg`, a field the API has never returned, so weight always showed "—"; and the
  Weight tab also displayed figures nobody recorded — a birth weight of "~1.40 kg", "Within Expected Curve", and fixed
  target weights per animal type. Those are removed, not re-sourced: no reading, no figure.
- **Health tab:** the feed and medicine this animal has consumed (totals by item, from its batch consumption postings),
  and for a dead animal the death record — the reason code, cause, post-mortem findings, disposal method and remarks.
- **A boar's Breeding tab lists the semen lots collected from him** (doses collected / used / sold, cost per dose,
  whether posted to inventory).
- **Parity shows completed pregnancies**, with "Litter N not weaned yet" while a farrowing numbered above the count is
  on the sow. The card used to show the number of farrowing records when the count was zero, i.e. the litters
  including the unweaned one.
- **Facility occupancy no longer double counts.** It added the opening quantity of every active batch to the animals
  counted from the register, so an animal-wise batch's animals were counted twice and no death or transfer brought the
  figure down. It now adds only batch-wise batches, at their head on hand (closing quantity).

**Consequence of the BCS repair (0144) to check.** The "Body Condition Score (BCS)" line in `nf_devco` holds four posted
values — 49 and 100 for PIG-0003 and PIG-0006, on 7 and 8 Oct — entered as kilograms while the line was mislabelled
`KG`. The card now reads them as condition scores of 49 and 100. They are demo entries; they need correcting or
re-entering as body weight. Nothing was rewritten.

**Not done.** Offspring born on the farm are still not registered with their sow and boar as parents (waits on the
piglet decision); the card's pen on a death shows only when the death was recorded with a pen.

Proved against the running API and MySQL on `nf_devco` (restored afterwards): the activity endpoint returned the
posted readings for a sow — a 24 kg weight on 1 Oct and a stray test entry of 99 999 kg on 9 Oct, from which it worked
current weight and daily gain (the 8 Oct weight was refused because that stage-day is locked, so the "24 → 31 kg"
case is proved by the arithmetic unit tests, not live), and the demo's existing condition-score entries; a death recorded with a reason, cause, findings and disposal came back as a full death record, and the animal's
movement log read ASSIGN (7 Oct) then MORTALITY (9 Oct, previous event 7 Oct); a boar's activity listed his semen lot
(40 doses, 30 used, 10 sold, not posted to inventory); a sow's activity carried no semen; an unknown animal answered
404; a sow farrowed with the register's parity staying 0 while her farrowing record carried litter 1. The new card
sections are typechecked and covered by component tests but were not driven in a browser.

## 9 Oct 2026 — Reopening a posted day reverses what it posted (A5; Arun's go-ahead, awaiting Rishi)

Migration `0183_batch_transaction_reversed` (two nullable columns on `batch_transaction`; applied to nf_system and
nf_devco after backups).

- **The defect.** Reopening a posted stage-day unlocked it and nothing more. Correcting an entry and posting it again
  ran its whole dispatch a second time: the stock was issued twice, the cost journalled twice, the batch cost counted
  twice. The code said so ("no automated reversal exists yet … reconciliation is manual").
- **Reopen now reverses first, in one transaction, or changes nothing.** `POST /batch/:id/stage/:stageId/reopen`
  reverses what the stage-day posted and puts those entries back to drafts with their values, so the corrected day
  posts exactly once:
  - **Consumption:** the issue is reversed at its own cost and the receipt layers it drew are restored; its journal is
    mirrored on the original accounts; a premature bio-asset batch's capitalised cost comes back out of its carrying
    value.
  - **Main output** (not a bio-asset batch): taken back out of stock, only if none of it has been used or moved; its
    journal mirrored; its output line removed. Refused if a QR pack or QC result hangs off it.
  - **Overhead and resource cost** (not a bio-asset batch): the journal it made is found by what it recorded (batch,
    date, amount, description) and mirrored on its own accounts.
  - **Observations:** the informational ledger rows a value left are negated.
- **Batch transactions are not deleted.** A reversed one stays as the record of what was posted, with `reversed_at` /
  `reversed_by`, and every reader of batch cost and activity skips it (batch detail, the batch list's WIP, the
  data-entry "already entered" check, the animal's treatment/withdrawal lookup, the animal card). A reversing row with
  the opposite sign was rejected: the cost totals take absolute amounts, so it would have been added.
- **What stays posted, and says why in the response (`kept_posted`):** a transfer (use "Reverse transfer"), a recorded
  death (the animal would have to be revived), and the output and cost of a bio-asset batch (they move its carrying
  value, and the stage that decided how is not recorded on the posting). A kept entry that is later changed is refused
  with the same reason rather than posted twice.
- **If anything cannot be reversed — output already used, a journal that cannot be found — the reopen is refused with
  the reason and nothing is changed** (everything reversed before the failing step is rolled back).
- **Not covered:** a day reopened before this change still has its first posting standing; re-posting a changed entry on
  it posts twice, as before. Batch-wise batches have no day lock and no reopen.

Proved against the running API and MySQL on `nf_devco` (restored afterwards; 0143–0145 kept), on the real posted
GESTATION day of 8 Oct and a second day built with consumption, a lot-tracked output and an overhead:

- _Reopen_ of 8 Oct (4 entries, 8 transactions, 2 ledger issues): batch cost 94 100 → 93 300, journals 6 → 8 (mirrors
  of 240 and 560, net by account 94 100 → 93 300), the two feed items back in stock (+12, +28), the 4 transactions
  marked reversed, the 4 entries drafts, the lock REOPENED.
- _Correction:_ one animal's morning feed changed 6 → 5 and the stage posted again: feed stock 589 and 612, batch cost
  94 080, journal net 94 080 — exactly the corrected quantities, once — and the animal card then showed 5 kg.
- _9 Oct_ posted with 8 weaners of a lot-tracked item into the store and a 150 overhead, then **refused** while 3 of
  the 8 were marked used ("already been used or moved"): stock, cost, 14 journals and the LOCKED state unchanged.
- _Reopen_ with the stock intact: 6 entries to drafts; cost back to 94 080; feed stock back; weaner layers 0 and the lot
  netting 0; output line removed; the day's journals net 0.00 across every account; the overhead journal mirrored.
- A failed _post_ on an unrelated lot shortage also left stock, cost and journals untouched.
  The reopen box on the data-entry screen now says what a reopen does and reports how many entries were reversed and which
  were left posted; that screen change is typechecked but was not driven in a browser.

## 9 Oct 2026 — Piglets are a lot of the piglet bio-asset item in a batch-wise batch (Arun's answers 1 and 2, awaiting Rishi)

Answers given to the "Sow and boar output" brief (decisions 1 and 2; 5 and 8 not yet answered):

- **1. How piglets are held.** A farrowing creates the piglets as a **lot of the piglet bio-asset item in a batch-wise
  batch**; from there they are moved by transfer, to whatever stage or batch is wanted. (Recorded as: option A of the
  brief, the BBP's Sow → Piglet Lot → Weaner Batch chain. Piglets are not registered one by one.)
- **2. Where farrowing, weaning and semen collection are recorded.** In batch data entry **and** on the Livestock
  Breeding screen — both places, one posting behind them.

Defaults we took for what is still open, marked as ours: stillborn and mummified piglets stay on the farrowing record
and are not mortality (brief decision 3); parity completes at weaning (decision 4, already built); a born piglet enters
at **no value** — a rate would post a purchase journal (BIO_ACQUISITION), which is wrong for a birth, so the value
waits for decision 6; the piglet item is chosen where the farrowing is recorded, not assumed (decision 8).

Further answers to the same brief (Arun, 9 Oct, awaiting Rishi):

- **5. What the semen QR carries.** The boar, the batch and the required details — kept as a lot-level QR (option A of the
  brief) printed when a collection is posted. "Required details" is read as: lot number, boar code and ear tag, breed, the
  boar's batch, collection date, doses and expiry. Cost per dose is left off until decision 6 is made.
- **8. Which items are the outputs.** Any item the user picks — semen, piglets, whatever the farm produces. Nothing is
  fixed in the system: the output item is chosen where the output is recorded (the farrowing form, the data-entry line,
  the semen collection), and must be a bio-asset item for piglets.

## 9 Oct 2026 — Phase 4 built: a farrowing creates a piglet lot; weaning moves it on (awaiting Rishi)

Migration `0184_farrowing_piglet_lot` (two nullable columns on `farrowing_record`; applied to nf_system and nf_devco after backups).
Built to the 9 Oct answers above (piglets as a lot of the piglet bio-asset item in a batch-wise batch; recorded in data entry
and on the Breeding screen, one posting behind both).

- **Farrowing** (`POST /piggery/breeding/farrowing`, optional `piglet_item_id` and `piglet_stage_id`). With a piglet item
  the litter's piglets — born live, plus fostered in, less fostered out — become a **batch-wise bio-asset batch**: the item
  on its input line with a lot number from the ITEM_LOT series, born in the sow's batch's shed and farm (else her pen), in
  the stage named (else the sow's own), activated. The farrowing record carries the batch and lot. The litter and the lot are
  one transaction, and the item must be a bio-asset item: a refusal leaves no farrowing and no batch behind. Without a piglet
  item only the litter is recorded, and the answer says so.
- **No value yet.** The lot's input line has a rate of nil and activation posts no journal for a nil acquisition (the
  acquisition journal is a purchase; a birth is not). The mortality posting likewise skips a nil write-off. Valuing a birth
  waits for decision 6.
- **Stillborn and mummified are not mortality** (our default for brief decision 3): they stay on the farrowing record.
- **Weaning** (`PATCH …/farrowing/:id/weaning`, optional `move_to_batch_id` or `move_to_stage_code`, not both). The lot's
  head not weaned are recorded as pre-weaning mortality on the lot; the weaned head are then moved to the chosen batch by a
  head-count transfer, or the lot is moved on to the chosen stage. More weaned than the lot holds is refused. Only the
  litter's first weaning moves piglets, so posting it again cannot move the same piglets twice.
- **Data entry.** An OUTPUT line of a bio-asset item, for a sow in an animal-wise batch, is a farrowing when the stage's
  data-entry form is FARROWING (that setting existed and nothing read it) and the weaning of her nursing litter on any other
  stage; it goes through the same posting as the Breeding screen instead of arriving as stock in the sow's batch (which the
  maturity rule would have refused). Data entry carries the live-born count only; stillborn, mummified and fostering are
  entered on the Breeding screen. Such an entry cannot be changed in place or reversed by a reopen — the litter has its own
  record — and says so.
- **Breeding screen.** The farrowing form chooses the piglet item and the stage the piglets start in; the weaning form chooses
  where the weaned piglets go. The animal card's farrowings show the piglet batch and lot.
- **Fixed on the way:** the forms pre-filled figures nobody measured (12 born live, 1 stillborn, 1.45 kg, 11 weaned,
  7.50 kg) and substituted 1.4 kg and 7 kg when a weight was left blank, storing them as real. They are blank now and a
  weight is sent only when entered. (The semen form's pre-filled figures are still there; that is Phase 5.)

Proved against the running API and MySQL on `nf_devco` (restored afterwards; 0143–0146 kept):

- _Refused_: a farrowing naming a non-bio-asset item ("not a bio-asset item") left no farrowing and no batch.
- _Farrowing_ of 11 live, 2 stillborn and 1 fostered in: parity stayed 0, the sow LACTATING; a lot LOT-00003 in an ACTIVE
  batch-wise BIO_ASSET batch of 12 in the sow's shed pen, the piglet item and lot on its input line at rate 0, bio state
  12 at value 0, an acquisition ledger row at cost 0, no journal, a FARROWING scheduler counting 12.
- _Weaning_ 10 of the 12 to a second batch-wise bio-asset batch (10 head, 2 500): 2 recorded as mortality on the lot, a
  posted head-count transfer of 10, the lot 0 and the destination 20 head still at 2 500, the sow's parity 1 and ACTIVE;
  13 weaned was refused, a batch with a stage was refused, and weaning posted again moved nothing.
- _Data entry_: a FARROWING-stage OUTPUT line entered for a second sow (9 live) created the same litter and a lot LOT-00004
  in its own batch of 9, wrote no stock entry in the sow's batch, and the animal card listed the piglet batch and lot; the
  same sow's line entered again was refused.
  Not driven live: weaning entered through data entry, moving the lot on to a stage, and the wording of the message that
  refuses a changed farrowing line (all unit-tested); the Breeding screen changes are typechecked and covered by existing
  component tests but were not driven in a browser.

## 9 Oct 2026 — Phase 5 built: semen is stock, with a lot-level QR, and matings use its doses (awaiting Rishi)

Migration `0185_semen_lot_inventory` (four nullable columns on `semen_batch`; applied to nf_system and nf_devco after backups).
Built to the answers on brief decisions 2, 5 and 8 recorded above.

- **A collection that names an item is posted as a lot of it.** Any item the farm picks for semen (decision 8: nothing is
  fixed). The doses go into the boar's farm store — his batch's farm, else the farm of his pen — as an inbound OUTPUT entry
  with a lot number from the ITEM_LOT series and an expiry from the item's shelf life. A farm with no store refuses the
  posting; a collection with no item is recorded as before and says it is not stock. The lot, its stock and its QR are one
  transaction.
- **The lot-level QR (decision 5)** is a pack row of its own (`PACK-nnnnnn`, shown on the Packs screen, voidable like any
  other) tied to the boar's batch. It carries the boar (code, ear tag, breed), the boar's batch, the lot number, collection
  date, doses and expiry, the item and the store — and not the cost per dose, which waits on decision 6. A boar in no batch
  has no QR (a pack needs a batch) and the answer says so.
- **An AI mating that names the lot uses its doses.** It is refused if the lot has fewer left (collected, less used, less
  sold); a lot held as stock has them issued from that stock at the lot, and its used count moves. A lot collected before
  this (no stock behind it) only has its count moved. The service and its doses are one transaction.
- **Doses enter at no value**, as piglets do: the cost per dose a collection records (worked from the costs typed on the form)
  stays information on the lot. Valuing farm-produced stock is decision 6.
- **Data entry.** An OUTPUT line recorded against a boar in an animal-wise batch is a semen collection of the line's item,
  through the same posting as the Breeding screen (not stock arriving in the boar's batch). It carries doses only — no costs —
  and, like a farrowing, cannot be changed in place or reversed by a reopen: the lot has its own record.
- **Forms.** The collection form chooses the semen item and no longer pre-fills 40 doses, costs of 150/200/50/100 and 30 used
  / 10 sold (the used and sold counts are no longer asked at collection — mating moves the used count). The mating form's lot
  list shows the lot and the doses left and disables an exhausted lot. The boar's card lists the lot and expiry of each
  collection.

Proved against the running API and MySQL on `nf_devco` (restored afterwards; 0143–0147 kept; a medicine item with a 5-day shelf
life stood in for a semen item, there being none in the demo):

- _Refused_: an item that does not exist left no lot and no pack.
- _Collection_ of 40 doses: lot LOT-00003 expiring 2026-10-14, an inbound OUTPUT entry in MUL100/STORE-001 at rate 0 against the
  boar's batch BATCH-000002, a pack PACK-000001 whose QR data held the boar (PIG-0010, tag, breed), batch, lot, date, doses,
  expiry and store, and no cost.
- _Matings_: 2 doses from the lot — used 2, lot stock 40 → 38, one issue entry; 100 doses refused ("has 38 doses left") with nothing
  recorded; the demo's older lot, with nothing left (40 collected, 30 used, 10 sold), refused.
- _Data entry_: 25 doses entered for the boar on a line of the same item made LOT-00004 and PACK-000002 and wrote no stock entry
  in the boar's batch; the line entered again with another value was refused as a semen collection; the boar's card and the Packs
  screen's API listed both lots/packs.
  Not driven: the Breeding screen's new semen form and mating lot picker (typechecked, existing component tests pass, not driven in
  a browser).

**Found on the way (not changed).** The seeded activity "Boar Semen Collection" carries the output basis `PER_HEAD`, which a
schedule line rejects (the accepted bases are PER_SOW, PER_PEN, PER_BATCH), so a line cannot be made from the activity as
seeded. Which basis a per-boar output should use is not ours to invent.

## 9 Oct 2026 — Phase 7: audit fixes, and output taken out of a batch from data entry (awaiting Rishi)

Asked by Arun after the audit run: fix gaps 20–23 (yes to the sow going to Dry Sow at weaning) and make data entry a
working place to take output out of a batch, with the user choosing the item. Migration `0186_daily_data_output_item`
(two nullable columns on `batch_daily_data`; applied to nf_system and nf_devco after backups). Verified through the
running API and MySQL on nf_devco, then restored.

- **Every stage a live animal holds has a scheduler.** `syncAnimalWiseCounts` — where every death, transfer and stage
  move already ends — first opens a scheduler (new, or the stage's completed one reopened) for any stage code the batch's
  live animals hold without an open one. Live: PIG-0001 transferred into BATCH-000001 opened its Gestation scheduler
  (3 lines, count 1); a weaned sow's move opened Dry Sow; a draft TRANSFER opened Flush.
- **A weaned sow goes to the Dry Sow stage** through the ordinary stage move (checked, logged "Weaned litter N",
  counted), when her batch is animal-wise and her company has a `DRY_SOW` stage. **Ours:** her status stays ACTIVE — the
  stage carries "dry"; status `DRY` is set nowhere and several screens count ACTIVE/PREGNANT/LACTATING. Without a Dry Sow
  stage she stays where she is and the message says so.
- **A head-count batch's closing quantity is its opening head from activation**; **a bio-asset acquisition row carries
  its input line's lot** (piglet lot LOT-00006 now on the ledger).
- **Output item chosen at entry (decision 8).** An OUTPUT entry may name any active item of the tenant; the line's own
  item is the default. Any other line refuses an item chosen at entry. The line keeps its required default item — that
  rule is the client's Schedule master template ("LINE TYPE REFERENCE"), not ours to drop. An output is no longer asked
  for a lot when entered: its lot is made when it posts.
- **What the output posts as is decided in one place** (`animal-output-event.ts`), asked by the posting and by the
  data-entry screen: a boar → semen collection of the chosen item; a sow nursing an unweaned litter → its weaning,
  **wherever she is** (changed: on the farrowing stage it used to be read as a second farrowing, which is refused —
  sows are often weaned in the farrowing house); otherwise a sow on a FARROWING-form stage → a farrowing; a sow's
  output of a non-bio-asset item → ordinary output. The screen shows it under the activity, with the open litter's lot
  and head on hand.
- **Drafts keep what was chosen** (the output item, the destination batch) and both day posts pass them on. This also
  fixes a TRANSFER saved as a draft losing its destination when the day was posted (found while planning: the draft
  never stored it; proved fixed live).
- **A day's outputs and transfers post last**, after the consumption is issued: a weaning moves the sow and a transfer
  moves the animal, after which her other entries of the day no longer matched where she was. Found live — the first
  attempt rolled the whole day back (all-or-nothing held).
- **Weaning from data entry may name a batch** for the weaned piglets (else they stay in their lot). Live: PIG-0006's
  litter (LOT-00006, 9 head) weaned 8 from data entry → 1 recorded as pre-weaning mortality, 8 moved to BATCH-000004
  (30 → 38), sow parity 1 and to Dry Sow, the result shown on the entry.
- **Semen from data entry with a chosen item:** a generic "Animal Output" line (default item: piglet) on the boar's stage,
  "BOAR semen" chosen at entry → lot LOT-00007, 25 doses in the farm store, QR PACK-000001.

Still open: a bio-asset batch refuses output until matured (decision 7) — so a head-count piglet/grower batch cannot
yet post an output of its own; a piglet lot left at 0 head stays ACTIVE; value of births and doses (decision 6). The
data-entry screen changes are typechecked and tested, not driven in a browser.

## 9 Oct 2026 — Phase 8: the points the audit left not done (Arun's instruction, awaiting Rishi)

Migrations `0187_animal_cull_fields`, `0188_semen_quality`, `0189_qr_pack_series` (applied to nf_system and nf_devco
after backups; 0151 also proved on a copy holding PACK-000001 — the company's counter continued at 1, and running it
twice added nothing). Every flow below was run through the API and read in MySQL on the seeded test data, then restored.

- **A7 — errors are not swallowed.** The 14 `catch {}` fallbacks in batch.service.ts were for unit-test mocks; they now
  swallow only a mock's missing method (a TypeError). Bulk daily entry no longer invents a 1-head batch when a batch is
  not found — the row reports the error.
- **F5 — a dead animal's own value leaves her ledger.** In a bio-asset batch only the batch's per-head share of its
  accumulated costs was written off; her own registered value (28,000 for a sow) stayed. Now her own book value leaves
  her animal-level bio-asset ledger as well, and the batch row is booked under her own item (it used "the first active
  item" for an animal-wise batch, which has no input lines).
  **New finding, for Rishi:** a registered animal stays in livestock stock (goods receipt into the farm) after she is
  registered, and nothing takes her out at death, sale or cull — 30 animals, ~755,786 of book value, are also stock.
  Whether registration should issue the animal from stock into the bio-asset is an accounting decision; not built.
- **C7 — a death recorded in error is reversed, never edited.** `POST /batch/:id/mortality/:transactionId/reverse`
  (reason required) and Reverse on the Mortality panel: the animal named is ACTIVE again; head, bio-asset state and
  stage counts back; both bio-asset rows mirrored; the write-off journal reversed by its exact opposite (live:
  JE-000099 31,366.67 → JE-000100 "Reversal of JE-000099"); the movement log says MORTALITY_REVERSED with the reason; the
  transaction marked reversed. A second reversal is refused. Lowering a posted count in data entry still cannot revive
  anyone; its refusal now points to Reverse.
- **E1/E5 — every exit keeps the batch in step; culling built to BBP-1.** A sale, slaughter, transfer out or cull of
  an animal in an active batch lowers the batch head and its stage counts and logs DISPOSAL or CULL. Culling: CULLED is a
  disposal type; it needs a CULL reason, the out-of-production date (set before with "Out of production", or given) with
  the cull date not before it, the weight at cull and the destination (free text — BBP-1 names no list); her book value
  leaves her ledger; gain/loss against the value realised. The 14-day INFO alert is raised when a held animal's day is
  posted (no scheduled job exists), once per animal. **Ours / open:** whether culling is in scope is still Rishi's
  (decisions table above); the costs her batch has accumulated stay with the animals still in it when an animal leaves
  other than by dying — how a leaver takes her share is a decision.
- **G9 — a litter comes from a mating.** A farrowing links the mating named, else the sow's open one (latest, on or
  before the farrowing, not failed, not farrowed); with none it is refused. A boar's litters then show through his
  matings. The test seed now mates its sows first.
- **J6 — offspring on the card.** Piglets are held as lots (decision 1), so offspring are the litters: a sow's, or a
  boar's through his matings — litter, date, dam, born live, weaned, piglet lot and batch, head now — above any animal
  registered with this one as a parent.
- **G8 — semen quality.** Volume (ml), motility (%), concentration (M/ml) on the collection, the lot's QR and the card;
  from data entry, a same-day SEMEN_MOTILITY reading for the boar is carried onto the lot.
- **G7 — the cost behind a dose is worked out when not typed.** Over the period since his last collection (or his
  entry): his own feed and medicine (his consumption shares, medicine/vaccine items as drugs), his overheads plus his
  equal share of his batch's, his amortisation plus his share of his batch's. Live: PIG-0010, 400 of posted feed →
  20.00/dose over 20 doses. The doses still enter stock at nil (decision 6).
- **I3 — pack numbers from a QR_PACK number series**, per company, continuing after the highest existing pack.
- **H4 — informational ledger rows stay where TDD row 11 puts them** (the transaction ledger), and every stock, lot,
  FIFO and valuation reader already filters to stock entry types; the one that did not — an item's stock card — now
  excludes DESCRIPTIVE and OVERHEAD rows.
- **H5 — semen moves between stores by stock transfer** with its lot: proved live (5 doses of LOT-00008 MUL100 →
  POR100), no change needed. Note: the semen lot record keeps its own dose count; a mating issues from the lot's own
  store.
- **L2 — demo stage sex (ours, demo tenant only).** `db-align-demo-stage-sex`: GILT_GROWER, FLUSH, INSEMINATION,
  GESTATION, FARROWING, LACTATION, DRY_SOW, PRODUCTIVE_SOW female; BOAR_AI male; the rest open. The two demo boars moved
  from Gestation to Boar AI (PIG-0010 by the stage move — his batch opened a Boar AI scheduler). The demo seed no longer
  stands boars in Gestation. Rishi's configuration replaces this.

## 2026-10-11 — Number Series form and manual numbers

- **Allow Manual Numbers stays editable after a series has issued numbers.** Whether a person may type a code changes
  none already issued, so it is not part of the lock. Prefix, fields, position, separators, restart rule, digits,
  increment and default still lock once the series has issued a number or its master holds records (the API refuses
  with the reason). Masters read the flag live: on, a typed code is accepted; off, the series issues the next number
  and a typed code is replaced, not refused.
- **The form now sets the whole code, not only a prefix** — fields the code is built from (ordered, dates as Year or
  Full date), prefix position, both separators and the restart rule — with a live example read off a real record.
  A series needs a prefix or at least one field. The Prefix / Pattern column shows the computed pattern
  (`{parent_location}/{location_type}-000`, `PIG-YYYY-0000`).
- **Where "FARM" in a location code comes from:** the `location_type` field in the series, not the prefix. A prefix on
  the LOCATION series replaces the type code on top-level locations only; with no prefix the type field supplies it.

## 12 Oct 2026 — Pooled semen, and why a seeded boar read as a sow (Arun's instruction, awaiting Rishi)

- **Pooled semen — one lot mixed from several boars.** Arun asked to collect semen from several boars and mix it; there
  is no document row behind it, so what follows is ours until Rishi confirms. The collection is entered against the
  first boar and names the others (Data Entry: _Pool with other boars_ under the semen line; Breeding screen: _Mix with
  other boars_). It makes **one** lot, one posting to stock and one QR, which names every boar. `semen_batch.boar_animal_id`
  stays the first boar; `semen_batch_boar` (migration 0152) holds one row per boar with the share of the lot's cost he
  carried. A lot from one boar has no rows there, so every earlier lot reads as before.
- **Cost of a pooled lot = what every boar in it cost.** Each boar's own period (since his last collection — a lot he was
  pooled into counts) is worked out as for a single boar and the four figures are added; typed costs are taken as the
  lot's total and split equally. Doses are one total for the mix. **Open:** whether per-boar doses or volumes must be kept.
- **A service from a pooled lot records no single sire.** The sire is one of the pool and not known, so
  `breeding_record.boar_animal_id` stays empty (a boar named must be one of the pool). On a boar's card such a service is
  counted apart (_from pooled lots_) and its litter is **not** counted as sired by him; the sow's card says _pooled lot_.
  **Open:** whether the pool should instead count towards each boar's sired litters.
- **A boar pooled into a lot cannot also have a collection of his own on the same line and day** — his doses would be
  counted twice; the entry is refused with the boar named. The pool is kept on the draft (`batch_daily_data.pool_animal_ids`).
- **Why the seeded boars read as sows (a seed fault, fixed).** `seed-boars-sows-batches` registered the two boars under
  the sows' breed (Z-Line-Sow, which has no Boar AI stage, so the QR of every lot named a sow line) and housed them in
  `MUL100/SHED-002`, which is the _Dry Sow_ House (the Boar House is `SHED-006`); its sows were in the Farrowing House at
  Gestation, and the boar's semen line was `PER_SOW`. Now: boars are _Teaser Boar_ (the only active boar line carrying
  Boar AI) in the Boar House, sows are Z-Line-Sow at Insemination in the Dry Sow House, the line is `PER_BATCH`.
- **Ours, test fixtures only:** the two output items (_AI Semen Dose - Fresh (single boar)_ and _- Pooled (multi-boar)_)
  and their 5-day shelf life (it gives the lot an expiry; the existing _BOAR semen_ item has none). Their cost is copied
  from _BOAR semen_, not invented.
- **Open — where semen is kept.** A lot goes to the farm's first active STORE by code (MUL100/STORE-001, _Demo Medicine
  Store_). A store has only `STORE` or `SILO` as its type, so a dedicated semen/cold store would need that distinction
  added; not done.

## 2026-10-10 — Feed fulfilment measures against the mill-approved quantity

Asked (final UAT, P1 in `docs/uat/PROGRESS-2026-10-10-final-uat.md`): the mill
approved 6,000 of a 6,050 KG request, release moved 6,000, and after all 6,000
were received the requisition stayed `PARTIALLY_RECEIVED` / `IN_CONSOLIDATION`
forever. Because only a `RECEIVED` requisition frees its silo+item for the
cycle, that silo+item could never be requisitioned again.

Rishi's ruling: when a feed line has a mill-approved quantity (its Mill
Consolidation Sheet line), "fully shipped" and "fully received" are measured
against `mill_approved_qty_kg`, not the requested quantity. Receiving the
mill-approved quantity makes the line, and then the requisition, `RECEIVED`,
which frees the silo+item for a new requisition. The difference between
request and approval is the mill adjustment and stays on the consolidation line
with its mandatory reason. Lines with no mill-approved quantity (every common
requisition) keep measuring against their own quantities.

The rule lives in one place: `syncRequisitionFulfilment`
(`apps/api/src/modules/procurement/requisition/requisition-fulfilment.ts`).

## 2026-10-10 — Action messages use the common toast notification

Success and error messages for actions (Save, Submit, Approve, Reject, Release,
Shipment, Receipt, Item Tracking, Direct Transfer, Link PO, consolidation,
loading, stock count, save run, create requisition from run) are not shown
inline in the page or in a dialog. They use the app's common toast
(`showToast` from `apps/web/src/components/ui/toast`): the top-right toast with
a green check, the same one a master-data save shows ("Created successfully").
Success uses the success variant; API errors use the error variant with the
API's own message.

Not covered by this rule, and kept inline: field validation hints beside
inputs, explanatory gate text (for example "Release is unavailable: ... BIN
assignment") and empty states.

## 2026-10-10 — TO receipt: over-receipt stays blocked

Rishi, 10 Oct, asked against the workbook's Checkpoints row 29 (over-receipt allowed with a reason and flagged):
**keep the block**. A receipt may never exceed the quantity shipped. Only an under-receipt (shipped minus received
greater than zero) needs a variance reason (Checkpoints row 26). This deliberately departs from row 29.

## 2026-10-11 — Receipt variance reason only on the final receipt (controller reading of Rishi's 10 Oct ruling)

Rishi, 10 Oct: "only a shortfall needs a reason". **Interpretation, awaiting Rishi's confirmation:** an interim partial
receipt, with more still to come on the shipment, is not a shortfall. So the farm marks the last receipt for a shipment
line ("Final receipt for this shipment", `final_receipt` on the feed receipt line). The variance reason is required only
when that flag is set and previously received plus this posting is below what shipped. Interim partials need no reason
and store `variance_qty` as NULL; a final receipt stores it. Nothing else changes: outstanding is unchanged, a line is
never closed short, and over-receipt stays refused (10 Oct).

## 2026-10-11 — The workbook's House is the Shed; screens say Shed (Rishi). The email channel is deferred until later (Rishi).

## 2026-10-11 — Period close needs counts only where something can be counted (controller reading of Checkpoints r31; awaiting Rishi)

Checkpoints r31 says the period cannot close without a posted stock take for all farms and the mill. In the dev data four
farms (FARM-002 to FARM-005) have silos that no count can use (the silo's farm link is empty and there is no stock), so
no take can ever be created for them and the period could never close. **Interpretation, awaiting Rishi:** Period Close
requires a posted monthly take only from a farm or mill with at least one active countable location (an active SILO of
the farm, an active BIN of the mill, belonging to it as the count screen requires). A farm with none is reported as
"nothing to count", not as missing: the close response lists it in `nothing_to_count`, and a refusal names it. Farms and
mills that do have something to count are unchanged.

Also noted, no change: the stock-adjustment journal does not carry a cost centre. The journal lines support one, but
the posting path (`postInventoryLedgerEntry`) never passes it, and a farm has no cost centre of its own (only a shared
DEPARTMENT cost centre in `location_master.department_id`). Needs a ruling on which cost centre is the "Farm Cost Centre".

## 2026-10-11 — Each farm has its own cost centre

Rishi, 11 Oct, on Silo Balance row 47 ("Farm Cost Centre"): **give each farm a cost centre.** The farm record in
Location Master gets a Cost Centre field, chosen from the Cost Centre Master. Every inventory journal line for that
farm carries it, including stock-take adjustments. Mill journals carry the mill's cost centre, if one is set.

## 2026-10-11 — Alert recipients accept Role Master codes and the user types the defaults use (controller reading)

Master Setup rows 50 and 54 say recipient and escalation roles come from the Role Master. NAVFarm's default alert rules
send to FARM_MANAGER, HEAD_OF_FARM and MILL_MANAGER, which are user types (decisions 1 Oct), not Role Master rows.
So that the defaults keep working, a recipient or escalation code is valid if it is a Role Master code for the company
or one of these user types. This is our reading; it awaits Rishi's confirmation.

## 2026-10-11 — Lifecycle feed rows support a farm-level override (workbook Master Setup rows 30 and 39)

Rows 30 and 39 say the lifecycle feed item and rate support a farm-level override. `breed_lifecycle_stages` gets a
nullable `farm_id` (migration 0171, FK to `location_master`); NULL is the company or breed default row. In the forecast,
`feedRowFor` prefers a row for the batch's farm that is effective on the date, and otherwise uses the default row, so
rows with no farm behave exactly as before. The overlap check (breed, stage, day range, effective dates) applies within
the same farm scope: an override may overlap the default, two rows of one farm may not. `farm_id` must be a FARM location
of the breed's company. The Breed Lifecycle Stage master has an optional "Farm (override)" picker and list column.

## 2026-10-11 — Rishi's answers on the open interpretations

Confirmed as built: Total All Farms counts the farms on the sheet; Loaded By is a typed name; Period Close needs
counts only where something can be counted; alert recipients accept Role Master roles or the user types Farm Manager,
Head of Farms and Mill Manager; with no bag tolerance set, any empty-bag difference is flagged (flag only); the
truck-target alert fires on a part load (order > 0 and < target); after release, the sending department assigns
lot/serial; serial-tracked lines ship whole (partial serial shipments stay refused).

Changed by Rishi:

1. The delivery note no. on feed TO receipts is **optional**.
2. A shortfall reason is required on **every short receipt**: any receipt where the quantity received now is less than
   the quantity still outstanding on the shipment line, even if more is still coming. This replaces the
   "final receipt only" reading. Over-receipt stays blocked.
3. Direct Transfer has **no department check**. Anyone with the Direct Transfer right may use it.
4. A transfer may **take stock from other stores** of the company when its From location lacks the lot/serial (the
   original fallback). This replaces the "From location only" reading.
5. A feed requisition's **Status becomes Received** when it is fully received.

## 2026-10-11 — Dispatch notice carries a typed estimated arrival

Rishi, 11 Oct, on Requisition and Loading Sheet row 76: NAVFarm has no vehicle or route tracking, so the loading sheet
gets an optional **Estimated arrival** (date and time) that the mill enters at dispatch. The MILL_DISPATCH notice
includes it when set.

## 2026-10-11 — Feed Mill Manager role added

11 Oct: Feed Mill Manager role added (Rishi) — role code MILL_MANAGER, a Role Master role, not a new user type. Grants:
requisition view+approve (consolidation and loading sheets), transfer view/create/edit (dispatch, shipment), stock count
view/create/edit/approve (mill stock take), ledger view (forecast, alerts), BIN diet assignment view/create/edit
(production output, mill capacity), read-only lookups. No delete, finance or user admin. In-app alerts addressed to
MILL_MANAGER reach any user holding the role. Seeded for new companies; existing companies via `api:db-seed-mill-manager-role`.

2026-10-11 — Production Slots removed (Rishi: not in the workbook). One diet per loading BIN per production date.

## 2026-10-12 — Common requisition: Sender Department and Main / Farm Location (Rishi)

1. **Sender Department is the shipping user's department.** It is no longer chosen on the form. The first
   Transfer Shipment (or Direct Transfer) records the posting user's User Setup department; until then the field
   reads "Set at Transfer Shipment". This replaces "Sender Department (user selects)" in the 4 Oct list.
2. **Main / Farm Location lists every Farm-type location the user may open**, not only the requisition's own farm.
3. Line items come from the Item Master (all active items of the company) — unchanged, confirmed.

## 2026-10-12 — Departments (Rishi)

Managed in Company Settings > Departments; server script creates Stores / Farm Operations / Feed Mill per company and assigns existing users without a department by user type (Mill Manager role → Feed Mill; Farm Manager/Standard User → Farm Operations; admins → Stores).

## 2026-10-12 — Purchase requisition release stays in NAVFarm (Rishi)

A Purchase requisition's Release is recorded in NAVFarm only: Document Released, no "BC pending" handoff is
recorded. The PO number is linked afterwards with Link PO (the Business Central purchase order number, typed in).
The PO number is not the GRN number; a GRN (Inventory > GRN) records goods received and is not linked to the
requisition today.

## 2026-10-12 — Feed Form on feed items drives requisition rounding (Rishi)

A FEED item carries a Feed Form (Bulk / Bagged) on Item Master. Bulk/Bagged for an item is read from Feed Form first,
then from a FEED_BULK / FEED_BAG item type. Feed requisition rounding, the line's Feed Type and bag count follow the
item's Feed Form when it has one (a Bagged item to a silo rounds to bags, e.g. 1,210 KG → 1,250 KG = 25 bags); an item
without a Feed Form keeps following the destination (silo → bulk, store → bags). Confirmed by Rishi.

## 2026-10-12 — Merging the piggery and feed branches: one migration journal, Rishi's first (controller reading; awaiting Rishi)

Both branches forked at migration 0141 and each added migrations numbered 0142–0153 with the same journal `idx` and
`when` values. Drizzle applies migrations by `when`, so the two lineages could not both stay as they were. The merged
`_journal.json` keeps Rishi's entries (idx 142–176, 0142–0177) exactly as he has them — his specs and his
`assertCanonicalLineage` check pin them — and appends the twelve piggery migrations (0180_system_scheduler …
0191_daily_data_reason) after them as idx 177–188 with `when` 1792000000046–57. File names and tags are unchanged; only
the journal order and timestamps are new. A fresh database applies all 189 migrations.

A database that was migrated from the piggery branch alone (journal ending at 0153) is not on this lineage: it has
already applied twelve migrations the journal now lists last, and would skip Rishi's first twelve. It needs the reviewed
conversion path (or a rebuild), not a plain re-run; back it up first.

Two further cross-branch settlements: a pooled-semen link (`semen_batch_boar`, composite key) is left out of the
`--with-operational` company clone, which can only re-key single-id tables; and a master-data row command that asks for
a reason now asks in a dialog, because the app allows no browser prompts.

## 13 Oct 2026 — A recorded death is final: mortality Reverse removed (Arun's instruction, awaiting Rishi)

Replaces **C7** of 9 Oct ("a death recorded in error is reversed, never edited"), which was also Arun's instruction.
A dead animal is not brought back: the Reverse action is gone from both sides.

- **Removed:** `POST /batch/:id/mortality/:transactionId/reverse`, `BatchMortalityReversalService` and its spec,
  `ReverseMortalityDto`; on the Mortality & Health panel the Reverse button, its dialog, the Actions column it was the
  only occupant of, and the `mhReverse*` / `mhActions` strings.
- **Changed:** reopening a posted data-entry day already kept a death posted; its reason no longer sends the user to a
  Reverse button that does not exist ("it recorded a death, which is final"). Lowering a posted
  mortality count in data entry still corrects the stage count only and revives no one.
- **Kept, deliberately:** the code that _reads_ a reversal — `reversed_at` on MORTALITY transactions in the batch head
  count, and `MORTALITY_REVERSED` in the animal's movement history. `nf_devco` holds none, but a database where C7 was
  used may, and dropping the readers would count those deaths twice.
- **Open, for Rishi:** with no reversal, a death recorded against the wrong animal or batch has no correction path in
  the app. Whether one is wanted (and who may use it) is his call.

## 13 Oct 2026 — Feed Forecast promoted to dedicated top-level sidebar tab with Farm Master flyout

Feed Forecast was previously nested as a sub-tab under "Inventory & Stock" (`inventoryChildren`).
It is now elevated to a first-class, top-level item in the primary sidebar navigation (`navFeedForecast`,
icon `TrendingUp`, route `/inventory/feed-forecast`, `flyout: true`) across both COMPANY and OPERATIONAL workspaces,
positioned between Inventory & Stock and Requisition. It is removed from `inventoryChildren` so that
it is not duplicated as a child item. Its horizontal page tabs (Dashboard, Calculation, Feed Plan,
Compare Report, Requisition, Feed Mill Consolidation, Feed Loading Instructions, Physical Stock Count)
are wired into the flyout popover menu as per Farm Master, linking directly to the corresponding `?tab=` view.
`AppShell` active-prefix and query-param matching were also refined so that the default tab (`forecast`)
and deeper sibling nav routes highlight accurately.

## 15 Oct 2026 — Item type code is `LIVING_ASSET`; `LIVESTOCK` remains NOB/LOB only

The item master code previously stored as `LIVESTOCK` is renamed to `LIVING_ASSET`, with the display name
`Living Asset`. Tenant migrations update the item type master, item categories, templates and existing item rows;
seed data and runtime item filters use the new code. The separate Nature of Business / Line of Business taxonomy
code `LIVESTOCK` is unchanged. Item Master `Diet No.` is shown only when Item Type is exactly `FEED`.

## 15 Oct 2026 — Farm scope for master data and application surfaces (Rishi)

Rishi confirmed the farm filtering policy for the selected farm in the workspace
switcher:

- Admin users may select a farm. Farm-owned records are filtered to that farm;
  company/LOB-wide masters remain visible across the selected company/LOB.
- Farm Managers and Standard Users remain restricted to their assigned farm;
  they cannot switch to another farm.
- Farm-owned records include Locations (including Sheds, Stores, Silos,
  Warehouses and other child locations), Animal Register, Batches, farm-level
  Breed Lifecycle Stage overrides, BIN Diet Assignments, Alert Rules and Feed
  Planning Settings.
- Breed Master remains company/LOB-wide. It is not filtered by which breeds are
  currently used at a farm.
- Item Master remains company/LOB-wide and is not filtered by farm. No farm-item
  assignment or inferred item-usage filter is required.
- A farm-owned record with no farm value is hidden from farm users and visible
  only to administrators. This applies to default/shared rows where the data
  model permits a nullable farm field; admins may still see them.
- The selected farm scope must be applied consistently across the full
  application wherever a farm relationship exists, including list, detail,
  lookup, create/update validation, reports, dashboards and operational
  transactions. Company/LOB-wide masters must not be narrowed merely because a
  farm is selected.
- When an administrator selects **All farms** inside an operational area, that
  means every farm in the active LOB, not every farm in the company or tenant.
  A specific farm selection narrows the same LOB scope to that farm. This is
  especially important for Animal Register and Batch queries, which must not
  leak another LOB's rows when no individual farm is pinned.

This decision does not authorize inventing a farm relationship for a master that
has no farm column or derivable farm-owned transaction relationship. Such a
master remains company/LOB-wide unless Rishi decides otherwise.

## 15 Oct 2026 — A scheduler is created only where the user asks for one (Rishi)

Rishi created a scheduler for one batch and one stage on the Schedulers page and found schedulers for that batch's
other stages created too. **Wanted: select a batch and a stage, and only that batch and stage get a scheduler.**

This reverses the 9 Oct decision above ("Every stage a live animal holds has a scheduler", asked by Arun). Two places
were creating them behind the user's back, both for an animal-wise batch, for every stage its live animals stood in:

- `BatchService.getDataEntryByStage()` — reached by `GET /batch/:id/data-entry`, so merely _opening_ the Daily Data
  Entry screen created a scheduler per occupied stage with `scheduler_auto_create`. A read that writes.
- `SchedulerHeaderService.syncAnimalWiseCounts()` → `openOccupiedStageSchedulers()` — every death, transfer and stage
  move ends in the count sync, so an animal moving into a stage opened a scheduler there.

Now: the data-entry screen creates nothing, and the count sync only **reopens** the completed scheduler of a stage
animals have come back to (a batch has one scheduler per stage, so it is reopened, not duplicated). A scheduler is
created by the Create Scheduler form, by batch creation, and by a stage transfer — each an action the user took.
`stagesNeedingScheduler()` still reports which occupied stages have none; nothing acts on that list any more.

**The cost, accepted:** animals at a stage that never had a scheduler have no data entry there until someone creates
one. That stage simply does not appear on the Daily Data Entry screen (only stages that have a scheduler are read).

Proved against nf_devco through the real services, rolled back — BATCH-000013, animals in Gestation, Lactation and
Farrowing: creating one scheduler for SOLD added exactly that one; two animals then moved to CULLED and
PRODUCTIVE_SOW, after which `GET /batch/:id/data-entry` and `syncAnimalWiseCounts` added nothing. Before the fix the
same run added CULLED and PRODUCTIVE_SOW.

Not changed: the BATCH_WISE data-entry path still auto-creates for the batch's **own current stage** only
(`batch.service.ts`, gated on `effectiveStageId === batch.stage_id`) — one stage, the one the batch is in.

## 19 Oct 2026 — A batch is closed by a user, never by a posting; an empty batch takes no entries (Rishi)

- **No automatic close.** Removed: closing a batch when a transfer takes its last head, when a disposal takes its
  last head, and when weaning empties a piglet lot. Such a batch stays ACTIVE at nil head until a user closes it.
  Batches already closed stay closed (no reopen feature).
- **A user closes a bio-asset batch** through POST /batch/:id/close once it holds no head (no head on its
  bio-asset state, no live animal). No output lines are taken — its value left with its animals. The batch screen
  shows Close on such a batch.
- **No data entry on an empty batch:** an animal-wise batch with no live animal, or a batch-wise batch whose head
  count is 0. Posting refuses it and the Data Entry screen shows why and disables Save/Post (`entry-blocked.ts`).

## 18 Oct 2026 — Reports: R07 Farrowing Report first, built like Voucher (Rishi)

Source: `Triple-C_reports COMMENTS.xlsx`, sheet R07. Rishi's answers, 18 Oct:

- **Reports** is its own sidebar item with a flyout, in company and operational-area scope, right after Voucher.
  Each report gets its own view permission (`REPORTS` / `FARROWING` for this one), set in Role Permissions.
- The page shows nothing until the filters are chosen and **Generate** is pressed. Export is **PDF**.
- Filters: **Farm** (required), **Date From / Date To** (required — no Week filter), Batch, Parity, Per Sow (one sow's
  figures). **Parity means parity at farrowing** (the litter number).
- Week and Month columns and the lone "Day" cell are left out for now.
- Actuals come from **batch data entry**. Posting a farrowing or weaning in data entry writes `farrowing_record`
  (and a service writes `breeding_record`), so the report reads those; stillborn, mummified and birth weight come
  from the Breeding screen onto the same litter.
- **Targets** come from the breed lifecycle stages' KPI thresholds; none set → "Not available". The report reads
  metric codes SERVICE_TARGET, FARROWING_TARGET, FARROWING_RATE, TOTAL_BORN, BORN_ALIVE, BORN_DEAD, MUMMIFIED,
  ACTIVE_WEEK_MORTALITY, PRE_WEAN_MORTALITY, WEANING_WEIGHT, LITTER_MASS (the codes are ours; a target shows as the
  lower–upper range).
- **Prior year:** no data → "No data". Batches do not repeat across years, so prior year is the same farm and dates a
  year earlier and is shown on the farm total row (ours).
- Left out until the client explains them: Average Wean per Sow, Gilt Maternal Body Loss, Target Gilt Service,
  2nd Parity Service Target, Prior Year Rate, YoY % Change.
- **Total Litter Mass "ALL OR ONE"**: All = total mass of all weaned litters; One = the average litter.
- **Active Week Mortality** = piglet deaths in the current week — taken as the Monday–Sunday week holding Date To (ours).
- Farrowing Rate % follows the sheet's formula literally: sows farrowed ÷ sows served, both within the dates. Across a
  date boundary this compares different cohorts (a batch served before Date From shows farrowings and no services).

## 19 Oct 2026 — Farrowing Report prior year per batch; "N/A" for missing figures (Rishi)

- **Prior year per batch row: the matching batch last year.** A batch's place is its first service date; its
  prior-year batch is the farm's batch whose first service falls nearest the same date a year earlier, within a
  week either side (`matchPriorBatch`). Its figures are read over the report's dates shifted back a year. The
  farm total keeps the whole farm over those dates. No match → N/A. The matched batch is named under each batch.
- **"N/A", never "—", where a figure is not available** — application-wide (Rishi: "for things where data is not
  available … show N/A").
- **Feed Forecast stays forward-only** from the Planning Date, and its date pickers must not offer dates before
  the Planning Date.

## 20 Oct 2026 — Farrowing Report: YoY on every group; Wean per Sow and Gilt Maternal Body Loss (Rishi)

- **Change vs Prior YR and YoY % Change on every group that has a Prior YR** (sheet AY5 comment: "Year on Year
  Change must be on every parameter"). Change = actual − prior (percentage points for the % metrics); YoY % =
  (actual − prior) ÷ prior × 100. N/A when either is missing or the prior is 0. Rishi counts these as the sheet's
  Prior Year Rate (AX) and YoY % Change (AY).
- **Average Wean per Sow** (AK–AM) = piglets weaned ÷ litters weaned, over the litters whose **weaning date** falls in
  the dates, whenever they farrowed. Target KPI `WEAN_PER_SOW`.
- **Gilt Maternal Body Loss %** (AN–AP) = (weight before farrowing − weight at weaning) ÷ weight before farrowing × 100,
  **gilts only** (parity 1), averaged over the gilt litters weaned in the dates that have both weights. Before
  farrowing = the gilt's latest posted BODY_WEIGHT entry in the GESTATION stage on or before the farrowing date; at
  weaning = her latest in LACTATION from farrowing to the weaning date. Target KPI `GILT_BODY_LOSS`.
- A batch that only **weaned** litters in the dates now has a row (it used to need a service or a farrowing in them).
- The PDF is at 4pt so the 72 columns fit one A3 page without values wrapping.

## 20 Oct 2026 — Report targets from Average and Tolerance; service-target KPIs; client answers (Rishi)

- **Report targets read the KPIs & Alerts row the way the form saves it:** Average Value and Tolerance (%) with its
  side — upper = average × (1 + tolerance), lower = average × (1 − tolerance); Upper sets only the upper, Lower only
  the lower. Rows that still store lower/upper limits keep working. One function (`production/lifecycle/kpi-limits.ts`)
  serves both the scheduler's data-entry alerts and the reports, so they cannot disagree. Shown as a range, `≤ x`,
  `≥ x`, or the average alone.
- **Gilt Service Target and 2nd Parity Service Target are KPIs:** `GILT_SERVICE_TARGET` and
  `SECOND_PARITY_SERVICE_TARGET` (HEAD), set on the breed's Insemination stage, shown as the Target of Gilts Served
  and 2nd Parity Served. Week and Month columns stay out of R07.
- **Litter Mass target belongs to the average litter**, not the farm's total litter mass.
- **The report has its own farm list** (`GET /reports/farrowing/farms`, the feed screens' rule via
  `farmPickerConditions`): a tenant administrator in the tenant-wide workspace was refused by the location master.
- **Weaning is the stage in which the sow suckles her litter** — the piglets live on the sow's milk until they are
  weaned. It is the Lactation stage; the weaning date ends it.
- **Residual value is a per-kg rate** (currency per kg), not a percentage. Not built yet.
- **Currency:** Base Currency (Settings → Finance) is the currency the application posts and reports in; Local
  Currency maps it to the country's currency, at the exchange rate held in the Currency master.
- **Kill Sheet and DOA are deferred.** They belong to the slaughter Transfer Order (BBP §10.1).

## 20 Oct 2026 — Mill Production Output (Rishi)

- **What it is:** the feed the mill produced into a loading BIN — production date, the BIN's diet assignment for that
  date (which names the BIN and the feed), KG, lot when the feed is lot-tracked without a number series. Numbered
  `MPO-000001`, posted when saved, not editable afterwards (a mistake is corrected by a stock adjustment). Inventory →
  Feed Forecast → **Mill Production**. Spec 2026-10-03 §4.2 step 1 (R5), with the later rulings: stock sits in the BIN
  (5 Oct), no production slots (11 Oct).
- **Posting:** a positive inventory-ledger entry in the BIN (`MILL_PRODUCTION_OUTPUT` / `MILL_OUTPUT`) at the feed's
  **standard cost** (refused when it has none; feeds are STANDARD-valued) and a journal through a **new `MILL_OUTPUT`
  GL mapping** that finance sets under Master Data → GL Mappings. Without the mapping the posting is refused and
  nothing is written. No raw-material consumption.
- **Checks:** the assignment is active and for that date; its BIN is an active BIN of the company under an active
  MILL; the feed is active, kept in KG, not serial-tracked; the posting period is open.
- **Who:** permission `INVENTORY / MILL_OUTPUT` (view, create), granted to the Feed Mill Manager. A farm-bound login
  acts for its farm's company, as on the consolidation and loading screens.
- Until now frtest's BINs were stocked by GRNs referenced `MILL-PROD-…` (52 receipts, 8 Sep – 14 Oct); this replaces
  that workaround.
- Migration **0208** (Arun's unmerged branches already use 0205–0207).

## 20 Oct 2026 — Physical stock count: transferred feed counts; posting on the count's own day (Rishi)

Found testing the count in frtest:

- **The count's system balance left out `TRANSFER` ledger rows** — feed a silo received by Transfer Order (and stock
  shipped from a source). KINTYRE's silos read negative (Grower −24,993.9 KG against a true +23,506.1) and a posted
  count added the transferred feed a second time. The balance now counts `POSITIVE`, `NEGATIVE` and `TRANSFER`, as
  every other balance in the ledger service does.
- **A count posted on the next day.** `counted_at` is written with `FROM_UNIXTIME` (the session's wall clock) but was
  read back as UTC, so on a non-UTC database a count taken on 20 Oct posted its adjustments on 21 Oct. It is now read
  back with `UNIX_TIMESTAMP`.
- The three adjustments the faulty test count posted in frtest (ADJ-000037/38/39, +31,840.1 KG) were reversed by
  ADJ-000040/41/42 on the same date. Dry Sow's genuine −223 KG (ADJ-000036) stays, dated 21 Oct.
- **Count number:** a weekly physical count is numbered `PC-<FarmCode>-YYYY-NNNNN` (year of the count day), read like
  the monthly take's `ST-…` (NAVFarm design; the workbook numbers only the monthly take). It replaced
  `FSC-<farm uuid>-<epoch>`, which was cut short on the approval request. Counts already numbered `FSC-…` keep it.
- **Reason category:** a count variance takes an `ADJUSTMENT` reason; another category is refused by name
  ("MASTITIS is a MORTALITY reason; choose an ADJUSTMENT reason.").
- Still open: a company needs its own ADJUSTMENT reasons — frtest had only the tenant templates until ADJ-001 and
  ADJ-002 were added to it on 20 Oct.

## 20 Oct 2026 — Each company owns its masters; the menu follows permissions (Rishi)

**Companies are separate.** A company reads only its own master rows — never a tenant template, never another
company's. Tenant template rows stay for the tenant workspace only; new companies still start blank (12 Oct).

- Existing companies were given their own copy of the tenant rows they relied on, once (option a), by
  `scripts/adopt-tenant-masters.ts` (`planTemplateAdoption`): rows a company already had (same code; a stage by line
  of business and code) were matched, the rest copied, and the company's records moved off tenant rows (frtest: 557
  bio-asset ledger rows, 22 inventory ledger rows, batch lines; tcdemo: 17 batches and schedulers on a tenant
  QUARANTINE stage). Afterwards no company record references a tenant row in any of the five local tenants.
- The "own rows or tenant rows" fallbacks were removed: item kinds, breeds on the Animal Register, exchange rates,
  feed forecast stages and lifecycle, feed alert rules and periods, batch stage lookup, period close, item templates,
  an item's GL account, location occupancy, alert-rule clashes, the number-series list, the Farrowing Report targets.
- **Production and QC Parameters** are masters now (`MASTER_TABLES`): scoped list, record check by id, created in the
  workspace's company. They had been read and updated by id alone, across companies.
- **The Item list carried no company filter at all**: its controller is mounted on two paths
  (`@Controller(['item','items'])`) and the guard only scoped single-path controllers (`masterControllerPath`).

**The menu shows only what the user's role can open** (`utils/nav-permissions.ts`): each link carries the grant its
page's API reads; groups keep their open children; an empty group is hidden. Admins see everything. In frtest the
storekeeper's and mill manager's menus lost 17 and 18 entries that led to "no permission".

**The dashboard is for every user, by their permissions.** It loads batches and animals only for a role that may see
them (it used to stop at "Insufficient permissions" for the storekeeper and mill manager); each card, chart, quick
action and the Piggery GM view shows only when the user may open what it links to. A role with neither batches nor
animals gets **Your work** — a tile for each page it may open.

## 21 Oct 2026 — Farrowing Report matches the client's column list (Rishi)

- **The report follows the client's column list**: each group is Actual, Target and Prior YR, and every group with a
  Prior YR keeps its Change vs Prior YR and YoY % columns (20 Oct; Rishi, 21 Oct: "for all groups to have these two
  columns"). The Average Litter Mass group is taken out. "BA per Sow" reads **Born Alive**. A thicker
  line opens each group, on screen and in the PDF; Sow Batch stays in view when the table scrolls.
- **Total Litter Mass has a target**: the new KPI `TOTAL_LITTER_MASS` (KG) — the weaned mass of all of a batch's
  litters together — set on the breed's Farrowing stage. This replaces the per-litter `LITTER_MASS` target in the
  report. frtest: average 850 kg with a 10 % Lower tolerance, so the target shows as ≥ 765.

## 21 Oct 2026 — Data entry follows who was in the batch on the day (Rishi)

Rishi: "Some batches are never going to close, so even when there are no animals, no auto close — only the user closes
a batch. On data entry for a batch, if there is no animal, do not allow the data entry; and if on any previous day
there was no animal in the batch, then do not ask for that previous date's data entry; and if there were some, then
only for the animals which were in the batch on those previous days."

- **Membership is read for the date, not for today.** `animalsInBatchOn` / `animalPlacementOn`
  (`batch-daily-data/animal-membership.ts`) replay `animal_movement_log`: the latest move on or before the date decides
  the batch (a move into a batch counts from its own day; a cull, disposal, death or unassignment ends it), and the
  latest move that set a stage decides the stage. Before an animal's first move it was where that move says it came
  from; an animal the log never mentions is where the register has it while it is live. A stage change never decides the
  batch, so a stage change dated after a transfer cannot put an animal back. Replayed for today, it reproduces the
  register for every live animal of every animal-wise batch in frtest.
- **Owed days** (`getNextPendingDate`): a day on which an animal-wise batch had no animal is not owed. A day with
  animals is owed for the stages those animals were at then (a stage nobody was in that day is not asked for), and only
  for stages the batch has a scheduler for - a stage without one has no entry screen, so its day could never complete.
  A batch emptied since owes nothing after it emptied; days before still count.
- **The entry form** (`GET /batch/:id/data-entry?date=`) lists the animals the batch had on that date, at their stage
  that day. **POST STAGE DATA** for a past date checks the mandatory lines for those animals.
- **Posting an entry** for an animal is accepted when it was in this batch and at the line's stage ON the entry date,
  even if it has since moved stage or batch (a gestation weight dated before farrowing on a gilt now in Flush); it is
  refused, naming the animal and the date, when it was not.
- **`entryBlockedReason` takes the date**: a past date is blocked only if the batch had no animal that day, so an emptied
  batch still takes entries for the days it had animals; today is judged as before.
- **Batch-wise batches are unchanged.** They keep no head count by date, so they are judged on the head count as it stands.

## 21 Oct 2026 — Truck target and bulk multiple: farm, else company, else default (Rishi)

- A feed requisition takes its Bulk Truck Target and Bulk Order Multiple from the farm's own override in Company
  Settings → Feed Planning, else the company's Feed Planning value, else the default (30,000 kg / 3,000 kg). The
  New Requisition header now says which: "(farm)", "(company)" or "(default)" (`GET /feed-settings` returns
  `sources.truckTargetKg` / `sources.bulkMultipleKg`).
- Feed Planning: the company fields say a blank uses the default; each farm override has "Use company value",
  which clears it so the farm inherits again.
- The farm record's old `feed_truck_target_kg` / `feed_bulk_multiple_kg` columns stay unused (requisitions stopped
  reading them on 8 Oct); no screen shows them.
- Next (after 24 Oct): Loading Instructions record compartments as lines under each loading sheet — compartment, kg,
  loaded by, loaded at — grouped by truck; the sheet's own fields become totals so nothing reading them changes.

## 21 Oct 2026 — Follow-up implementation decisions (Rishi)

- The current uncommitted 21 Oct feed-settings, requisition, farrowing-report and master-data changes are retained and should be finished, reviewed, and tested.
- Animal codes use the Number Series master. The current format is `PIG-YYYY-SEQ`; it must remain configurable through the number-series mechanism rather than being hardcoded into animal creation.
- The local currency is **ZWL**. Base Currency remains the posted base currency, and Local Currency is mapped through the Currency master's rate.
- The next feature priority is Loading Instructions compartment lines: compartment, quantity in kg, loaded by, and loaded at, grouped by truck, while preserving the existing loading-sheet totals.
- Add regression tests for the compartment-line design before implementing it.
- Bio-asset GRN migration 0200 requires regression coverage before live verification.

## 21 Oct 2026 — Central bio-asset costing: what was built and what is ours (controller reading; awaiting the client)

Built in Phases 1–6 of `docs/superpowers/plans/2026-10-20-central-bio-asset-costing.md`. The decisions that shaped it:

1. **Book value is derived from the ledger, never typed.** The register's three value columns became a cache, removed from
   the update form and refreshed with every animal-ledger write. A death writes **one** MORTALITY row equal to the derived
   value (before, it wrote two and left a dead animal at +48.75).
2. **Costing is a profile, not a per-batch setting.** Resolution is most-specific-wins; equal specificity is an error, not a
   guess. Terms lock when animals are costed; changes are new versions. Fair-value rate rows are dated and never locked.
3. **A period is claimed once** (unique `active_key`); a period cannot be run behind a later posted one; Post recalculates, so a
   posted figure can differ from its preview. Reversal frees the period.
4. **Life is counted from birth in 365-day years** (36 months = 1095 days), as the client's worked example does. Frequencies are
   7 / 30 / 90 / 360 days; the 30-day basis drifts slightly and the last period takes the remainder. _Ours until D11._
5. **A death clears accumulated amortisation** (Dr accumulated amortisation / Cr asset), `BIO_ASSET_EXIT`. The loss and gross
   legs of the BBP entry wait for D8 (the animal's acquisition cost never entered the GL).
6. **The scheduler is off by default, calculates and waits unless the profile says `auto_post`**, retries a failed period
   three times, catches up at most three periods a pass. Its notice is on the Finance screen, not the alerts inbox.
7. **The backfill assigns and refreshes; it never costs the past and never allocates old batch-level feed to animals.** The
   split is the client's call.
8. **The roll-forward ties to the trial balance for the engine's own entries**, per GL role. The batch path's older entries
   show on a "batch-level" line rather than being forced into a profile.

Still the client's or Finance's: D2 (origin of home-bred and transferred-in animals), D5 (costs to sell), D8 (registration
posting; contra accounts; the real accumulated-amortisation and impairment accounts, which the chart lacks), D11 (formula
wording: the sheet and the BBP give 10.68 and 93.49 for the same example), D12, the sale / cull / transfer treatments, and
batch-tracked weaner / grower profiles.

## 21 Oct 2026 — The costing run is made by batch, and local animals are amortised too (Arun's instruction, awaiting the client)

Two changes to the bio-asset costing built in Phases 4–6, both asked for by Arun after testing the Finance screen.

1. **The run is made for a batch, not a profile.** _Finance > Bio-Asset Costing Runs_ picks a batch (or "all batches") instead of a costing
   profile. A batch holds animals of several profiles, and a profile fixes the method, life, residual and GL accounts, so one run is made for
   **each profile the batch's animals carry**, each restricted to that batch (`POST /bio-costing/runs/calculate-batch`; migration 0212 puts
   `batch_id` on the run). A run that cannot be made is reported with its reason and does not stop the others; "Post all" posts the set.
   The controls are unchanged: an animal is charged once per method and period (unique key in the database), and a period cannot be run behind
   a later posted one _for the same animals_ (a run for the whole herd overlaps every batch; two different batches do not). The scheduler still
   makes whole-herd runs, and a run for one batch does not count as the profile's period being done.
2. **A local animal may be amortised.** The system's refusal "a local breeding asset cannot be costed by amortisation" is removed; "an imported
   asset cannot be costed by fair value" stays. The seeded LOC-F and LOC-M profiles are now AMORTIZATION with the same start age and life as
   the imported ones, and the female residual of 150 kg x 2.05. **This departs from the client's documents:** the Fixed Asset sheet and the BBP
   (S.NO.4-5) give local assets the fair value method, and the BBP states the opposite pairing as a control. Until the client and Finance
   agree, the change is ours. Going back is one seed change and a new version of the two profiles; fair value is still built and still runs.

Existing tenants: apply migration 0212 (`pnpm nx run api:db-migrate-all-tenants`). Local profiles that already cost animals are locked, so
their method changes by a new version, not an edit.

## 21 Oct 2026 — The residual value is a company setting, an animal may override it, and there is a costing setup screen (Arun's instruction, awaiting the client)

Arun asked for the residual value to be set centrally in the company settings, used by the animal card, and the default where an animal has none;
and, of the options for the costing profile (keep it with a screen; drop it for fields on the item; keep it as the one place for all terms), to
keep it with a screen.

1. **Where a residual comes from, in order:** the animal's own residual (`animal_register.residual_value`, set on her card with a reason, written to
   the audit log) -> the company setting in force on the last day of the period -> (a tenant with no setting yet) the profile's own residual, which
   is how every residual was held before. A month already posted keeps the residual its run line recorded.
2. **The company setting** (`bio_costing_residual_setting`, migration 0214): per sex, from a date; none / a fixed amount / weight x price per kg. Rows
   are never edited: a change is a new row with a later date. The figures are the client's Fixed Asset sheet (female 150 kg x 2.05 = 307.50; male
   none) and need Finance's confirmation. It is permissioned like GL mappings (MASTER_DATA / GL_MAPPING).
3. **The animal card** shows the residual in force and its source, a "latest charge" in place of the old Monthly Amortisation (which nothing wrote),
   and an Override for this animal. `residual_value` and `amortisation_monthly` are no longer typed on the animal form.
4. **Finance > Bio-Asset Costing Setup** lists the residual settings (and adds one) and the costing profiles (edit name / auto-post, new version from a
   date, activate a draft). A profile's terms still lock once animals are costed by it.
5. The seeds now put the residual on the company and leave the four profiles with none (`CLIENT_RESIDUALS`). Existing tenants: apply migration 0214,
   then add the two settings on the new screen (or POST /bio-costing/residual-settings); until then the profile's own residual keeps being used.

## 21 Oct 2026 — Feed is capitalised per animal until her costing start date, and expensed after (Arun's instruction, awaiting Finance)

Source: TDD rows 7 (capitalisation, in the WIP period) and 9 (consumption, expensed in production); BBP/Fixed Asset sheet start age 33 weeks sow / 26 weeks boar.
Phase 2 of `docs/superpowers/plans/2026-10-21-litter-costing-and-gilt-selection.md`.

1. **The choice moved from the batch to the animal.** For a batch of registered animals (`tracking_mode` ANIMAL_WISE, BIO_ASSET) a feed or overhead line for an
   animal is capitalised (Dr 1050, onto her bio-asset ledger and book value) if her costing start date is empty or after the line's date, and expensed (Dr 5080,
   nothing on her ledger) on or after it. Phase 1 had removed the batch Mature step, which until then was the only thing that ever stopped capitalising.
2. **A group issue becomes two ledger entries when its animals fall on both sides** (one capitalised, one expensed), the lots split in the order given, in one transaction.
   A day reversal needs no change: it mirrors each entry by its own transaction type.
3. **Consequence to confirm with Finance:** an animal bought already past her start age (the walkthrough group: bought 1 Mar 2026, start = entry date) capitalises nothing
   from the day she arrives, so her book value stays at her purchase price (less amortisation). An animal with no costing profile has no start date and is still capitalised.
4. Not changed: the OUTPUT guard (needs a MATURE bio-asset batch), headcount batches (still switched by Mature), the reversal of a daily overhead line (does not take a
   capitalised overhead back out of the ledger; found while reading, not caused by this change).

## 21 Oct 2026 — The sow's lactation cost leaves HER book value when it passes to the litter (Phase 3; awaiting Finance on the expensed part)

1. **Fixed:** `allocateLactationCost` moved the sow's lactation feed, drugs and overhead from her batch's value to the litter's, but only wrote the batch level, so the
   same cost sat in her own card and in the litter. It now writes a `COST_ALLOCATION` row against the sow (her own capitalised part), a batch-level row for the rest
   (her equal share of the batch's overhead) and the positive row on the piglet lot; the three sum to nil. `COST_ALLOCATION` now counts in an animal's derived book
   value and in the roll-forward (as value that has left, with the lot's row on the batch-level line).
2. **What may be handed over is read from the ledger** (her capitalised CONSUMPTION / OVERHEAD / OVERHEAD_COST rows from farrowing to weaning, net of reversals),
   no longer from what was posted. Since Phase 2 a sow past her costing start has her feed expensed, so it is not in her value and there is **nothing to hand over**:
   such a sow's litter receives no lactation cost through this route. Cost per piglet = amount moved / piglets weaned, as before.
3. **For Finance / Phase 4:** if a mature sow's lactation feed should be part of her litter's cost, it needs a real journal (Dr piglet asset / Cr the consumption
   expense) instead of this ledger-only move. The walkthrough sows (bought past their start age) are in exactly this case.
4. Weanings made before this change have only the batch-level pair; the sow's card for those still carries the cost. Not back-filled.

## 21 Oct 2026 — Gilt selection: the engine (Phase 5; the accounting is ledger-only until Finance settles D8)

Source: TDD row 6 event 2 (GILT SELECTION), BBP S.NO.5. API only; the screen is Phase 6.

1. **Flow.** `GET /piggery/gilt-selection/piglets?batch_id=` ("Get Produced Piglets") lists the litters whose piglets are in a batch (the litter's own lot, or a batch the
   weaned piglets were moved to by a WEANING transfer) with sow, parity, boar, sow's TSI, born alive, weaned, already selected, left to select, and the batch's value per head.
   `POST /piggery/gilt-selection` saves a DRAFT (header: batch, date, production week, location, gilt item, animal-wise batch to join; a line per litter with gilts selected and
   a colour code). `POST /:id/create-gilts` ("Create Gilts") takes the buffer, one row per gilt (RFID, teats; birth date defaults to the farrowing date, batch week to the production week).
   Numbers are GS-year-00001. Permission is PIGGERY / ANIMAL.
2. **Create Gilts is one transaction.** It refuses a gilt with **fewer than 15 teats** (BBP, whatever the TSI), a repeated or already-used RFID, and a count that differs from the line's.
   It then reduces the batch's head (`BatchService.releaseHeadToAnimals`: one TRANSFORMATION row for the head and value leaving, stage headcount follows, an emptied batch closes) and registers
   each gilt through the ordinary animal create: GILT, female, BORN_ON_FARM, source batch the litter's lot, dam the sow, sire the boar of the mating, location the selection's or the
   piglets' own (or the named animal-wise batch), acquisition cost = the batch's **average value per head**, which the batch loses, so the value only moves. A failure anywhere (a live
   run found one: the farm scope wants a placement) rolls the head and the numbers back.
3. **BORN_ON_FARM is now "Local" for costing** (`originOf`): the BBP makes a selected gilt a Local asset, so she gets LOC-F and her start date (birth + 33 weeks) automatically.
   TRANSFERRED_IN stays unclassified (D2). This also applies to any other home-bred animal registered by hand.
4. **Not done (Finance, D8):** no journal (Dr Local Acquisition / Cr Piglets); the ledgers carry both sides. The gilt item defaults to the piglet item when none is named; the
   BBP's classing by mating line (Local GGP / GP / Parent) is not modelled. A litter mixed into a grower batch is costed at that batch's average per head, not its own cost per piglet.

## 21 Oct 2026 — The walkthrough ends with gilt selection; what the clean run showed (Phase 7)

1. **Walkthrough extended** (`14-costing-walkthrough`): after sow 1's weaning, three gilts are selected from her litter through the Gilt Selection service (GS-2026-00001, 19 Oct),
   join their own animal-wise batch (WALK-GILT-BATCH, no `DEMO-` prefix so chapter 04 never feeds it) and are fed 2 kg on 20 Oct, which is capitalised (costing starts 4 Mar 2027).
   It is now safe to re-run: the 1-15 March daily entries are skipped when already posted (a re-run used to stop on "posted and locked").
2. **The costing seed dates its residual setting and profiles from 1 Jan 2026** (`13-bio-costing`), not from the herd window, because the walkthrough buys on 1 Mar 2026; with the
   later date March's sows had a residual of 0 on a clean database and the guide's numbers did not hold.
3. **Run on a clean `pnpm seed:costing` database, every guide step was done and read back** (the guide has the numbers): March preview by hand, seven months posted, 1 743.21 in 5100 / 1065,
   reconciliation clean, a death (MORTALITY = book value, BIO_ASSET_EXIT journal for the accumulated amortisation), a reversal and re-run, a month refused behind a later one.
4. **Found and fixed:** a posted run could be reversed after an animal in it had left; her exit had been valued with the charge in it, and re-running the month took her below nil
   (-103.82). Reverse now refuses ("... left the herd on ..., after this period ...").
5. **Fixed 21 Oct (Arun's instruction):** a month never run and run after an animal's death used to post her charge behind her exit and take her below nil. A costing line is now
   **skipped** (`LEFT_AFTER_PERIOD`, "Left the farm after this period (settled in the exit)") for an animal with a MORTALITY / WRITEOFF row on her ledger dated after the period's end,
   for both amortisation and fair value. Her exit already wrote off her whole book value at that date, so that period's amortisation is inside the loss and the books lose nothing;
   only the split between loss and amortisation expense differs. An exit inside the period needs no rule: her book value at the period's end already shows it. **Proof:** on `nf_devco`
   (restored afterwards) boar 2 died 15 Oct, then July (never run for the batch) was calculated and posted: the two sows and boar 1 charged (20.74, 20.38, 131.92), boar 2 skipped and
   still 0.00, no animal below nil. **Also found:** `db-check-bio-asset-reconciliation` reported a batch difference equal to a dead animal's accumulated amortisation, because her exit row is her
   book value net of it; the script now adds back her acquisition, amortisation and fair-value rows (no difference after the fix).

## 22 Oct 2026 — Gilt selection is reached from weaning (BBP week 4); what the BBPs say (Arun's question)

1. **When.** BBP-1, gilt lifecycle: "Week 4: Gilt Selection Screen opens (auto alert). Each candidate gilt: Tag, DOB, ARR, Origin, Dam Tattoo, Teat Count (min 15 - hard block), Colour Tag, Birth
   Weight, Wean Weight, NOP"; alert "Gilt Week 4 Selection Due - open Gilt Selection screen required". Lactation is 28 days, so week 4 is weaning. The Finance BBP: "as piglets mature, a certain
   number shall be selected as Gilts"; their value moves from Current to Non-Current Biological Assets; class by mating line (Z+Z local GGP, Z+L local GP, Z+Tempo local Parent).
2. **Built:** after a weaning is recorded on _Livestock > Breeding_, a banner offers "Select gilts" for that litter, and every weaned litter has a _Select gilts_ action; both open the Gilt Selection screen
   on the batch that now holds the piglets (the litter's lot, or the batch they were weaned into) with the litters listed, birth and weaning weights shown. API: `GET /piggery/gilt-selection/litter/:farrowId`.
3. **Not built, from the same documents:** the automatic "Gilt Week 4 Selection Due" alert; the Z+Z / Z+L / Z+Tempo classing; ranking (top 2 GGP, next 18 GP, 50 PS); the tag format G[YY][WW][Seq]
   (the operator types the RFID, as the TDD says); the cost per piglet at birth (BBP: accumulated sow WIP cost / live born, Dr Piglets Inventory / Cr WIP) and the Dr Local Acquisition / Cr Piglets journal (D8, Phase 4).

## 22 Oct 2026 — Weaning and gilt selection in one form; the gilts shown as cards with their parents (Arun's instruction)

1. **One place, one save.** The Wean form on _Livestock > Breeding_ has a "Gilts from this litter (optional)" step: how many of the weaned piglets are kept as gilts, and for each her RFID, teat
   count (15 or more, blocked live) and birth date. `PATCH /piggery/breeding/farrowing/:id/weaning` takes `gilts` (+ `gilt_colour_code`, `gilt_item_id`, `gilt_animal_batch_id`). In one transaction:
   losses, the sow's lactation cost into the lot, then the gilts leave the lot at its value per head and are registered (`GiltSelectionService.selectAtWeaning`, a posted GS- selection), then
   only the rest are moved to the batch or stage (a move of nothing is skipped when every piglet became a gilt). Checks before anything is written: under 15 teats, more gilts than weaned.
   **Proof (nf_devco, restored afterwards):** 9 weaned, 3 gilts, one click: lot 9 -> 6 head and 16.5006 -> 11.0004, cost per piglet 1.8334, GS-2026-00001 posted, three gilts at 1.8334.
2. **Gilt Selection screen** (same place, `/livestock/gilt-selection`): the history is a list of selections that open to the gilts as cards (RFID, teats, birth date, value carried, dam with parity
   and TSI, sire, litter lot), the dam and sire open their animal cards, and the gilt opens hers. The "Create gilts" form uses the same cards, each showing the parents, the teat rule and what she
   will be registered as. The "Select gilts" action stays on every weaned litter for selecting later (BBP week 4 can fall after weaning).

## 22 Oct 2026 — Gilts one by one through the full animal register form; the "no stage" refusal (Arun's instruction)

1. **Fixed:** joining an animal-wise batch refused with "Batch BATCH-000002 has no stage to register the gilts in": such a batch has no stage of its own (each animal has hers). Gilts now take the
   **Gilt Rearing** stage (BBP: Wk 4-34) of the batch's company/NOB/LOB, else the batch's own stage, else the refusal says no Gilt Rearing stage is set up.
2. **One by one.** _Create gilts_ saves the selection as a draft at once and lists one card per gilt; each card has **Open full animal card**, which opens the whole _Add Animal Register_ form (the Master Data
   form, all tabs) pre-filled from the selection: type GILT, female, breed, birth date, BORN ON FARM, entry date, item, source batch, acquisition cost (the lot's value per head), sire and dam, stage, placement,
   notes, plus what was typed on the card. Everything else (RFID, teats, TSI, grading, pen, productive life, notes ...) is filled in the form. Saving posts to
   `POST /piggery/gilt-selection/:id/lines/:lineId/gilt`, which keeps all the form's fields but fixes what the selection decides (lineage, entry type, cost per head), refuses under 15 teats, takes one head
   from the batch and registers her. The card shows "registered PIG-...". The other gilts can be done the same way or together with "Create the other N gilts" (RFID and teats on the cards). The selection is posted when
   the last gilt is registered; closing the dialog with some registered leaves a draft with **Continue registering the gilts** in the list; with none registered it is cancelled.
3. **Proof (nf_devco, restored afterwards):** BATCH-000007 -> BATCH-000002, 2 gilts: PIG-2026-0006 through the full form (teats 16, TSI 120, grading 88 kept), PIG-2026-0007 the quick way (teats 15); both
   born on farm, dam PIG-2025-0007, sire PIG-2025-0009, stage Gilt Rearing in BATCH-000002; the lot 12 -> 10; GS-2026-00003 POSTED, 2 head.
4. **Not done:** the weaning form still registers its gilts the quick way (RFID, teats, birth date): the full form needs the animal to be registered at once, before the weaning is saved; to use the full form for them,
   weaning first and select from the litter afterwards.

## 22 Oct 2026 — Gilts can be selected before the weaning, at week 4 and after; each carries her own litter's cost per pig (Arun's instruction)

BBP-1: the gilt selection screen opens at week 4 (the weaning); BBP Finance: the acquisition value of a selected gilt is the piglet cost from the sow ("Cost per Piglet = accumulated WIP cost per sow / piglets"), per sow, not a batch average.

1. **When.** _Select gilts_ is on every litter of the Farrowing & Litters list, weaned or not, and on the screen the litter shows its age in weeks and when it reaches week 4 ("week 4 on ..."). Nothing stops a
   selection before or after; the head must still be in the batch.
2. **Cost per pig, per sow** (`LitterCostService`, shared with the weaning). _Before the weaning_ the sow's capitalised lactation cost to the selection date is moved into the litter's lot first (her card falls, the lot
   rises), and each gilt leaves at the lot's average, which is that litter's alone, so each carries (the sow's cost to that day) / (head in the lot). The weaning then moves only what had not been moved
   (already-moved aware) and records the litter's cost per piglet = all moved / piglets weaned (gilts picked earlier included). _After the weaning_, a litter still alone in its lot carries the lot's average; a litter that
   was moved into a batch with others carries ITS recorded cost per piglet (0 if none was recorded: the batch's average was never hers), and the batch loses exactly that
   (`releaseHeadToAnimals` with `value_per_head`). One release per litter, so gilts of two litters in one batch each carry their own.
3. **Weaning after early gilts:** the weaned head the form asks for is what the lot holds now; the litter's weaned total adds the gilts picked before (message: "9 piglets weaned (2 already selected as gilts)").
4. **Where it shows.** _Livestock > Gilt Selection_ has two tabs, _Select gilts_ and _Selection history_; _Livestock > Breeding_ has a _Gilt Selections_ tab with the same list; each selection opens to its gilts as cards with
   dam, sire, litter and the cost per pig carried; a draft can be continued from either.
5. **Proof (nf_devco, restored afterwards):** litter of 10 born 5 Oct, sow cost 16.50 capitalised. 15 Oct (before weaning): 2 gilts from the screen, 1.6501 each (16.5006 / 10). 19 Oct weaning of 7 more with 1 gilt and the
   rest moved to BATCH-000003 (104 head, 6 204): 5.5002 more moved, litter cost per piglet 2.4445 (22.0008 / 9), the weaning gilt 2.4358 (the lot's average after a loss). 22 Oct, after weaning, from the mixed batch: a gilt of this litter
   2.4445 (the batch average is 59.65) and the batch lost exactly 2.4445; a gilt of another litter with no cost recorded carried 0 and the batch lost nothing. The reconciliation script reports no drift and no difference.
6. **Also fixed:** a batch with no location (a batch of weaned piglets) refused the gilt ("Choose where this animal is"): a gilt now stands where her litter's lot or her dam stands. The reconciliation script now counts value moved by
   batch transfers for a count-only batch (it reported the 14.61 moved with weaned piglets as a difference).

## 22 Oct 2026 — The litter's cost at birth, and its journal (Arun: "yes, build it"; the window is an assumption awaiting Finance)

BBP Finance, "Production Cost Allocation to Piglets": "Cost per Piglet = Total Accumulated WIP Cost (per sow) / Total Live Piglets Born. Dr Piglets Inventory (Current Biological Asset) / Cr Biological Asset WIP".

1. **Built** (`LitterCostService.allocateAtBirth`, called by the farrowing): when a farrowing makes the piglet lot, the sow's capitalised feed, drug and overhead on her bio-asset ledger **from her mating date to the day before the
   farrowing** (her WIP; ASSUMPTION, Finance to confirm the window and what counts) move into the lot, her own part against her card, her share of the batch's overhead against the batch. The litter opens at that cost: cost per piglet =
   cost / piglets born alive, written to the farrowing record. A sow past her costing start has her feed expensed, so her WIP is nil and the litter opens at nil as before.
2. **No double count:** the lactation move (farrowing day to weaning) is separate (document type LITTER_COST; the birth one is LITTER_BIRTH_COST) and only takes what has not been moved, and the weaning's cost per piglet is birth + lactation over the
   piglets weaned. Gilts selected before the weaning carry (birth cost + lactation to that day) / head, as before.
3. **Journal:** Dr 1055 Piglets Inventory - Current Biological Assets / Cr 1050 Biological Assets - Pre-mature (where the sow's capitalised WIP sits), posted at the farrowing date for the amount moved, through a new GL mapping type BIO_LITTER_BIRTH. It is
   **opt-in**: not in the starter mappings (the account 1055 is in the starter chart); `pnpm nx run api:db-seed-litter-birth-gl -- --apply` creates the account and the mapping for an existing company, and a farrowing posts no journal (the value still moves
   in the ledger, the message says so) without it. It is switched on in `nf_devco`.
4. **Why opt-in, for Finance:** with the journal on, the lot's value sits in 1055 in the GL, but later postings on a piglet lot (a death, feed to the lot) still use 1050, the lactation move and the gilt selection post no journal, and BBP's gilt entry
   (Dr Local GGP/GP/Parent Acquisition / Cr Piglets Inventory) is not built (D8, and the classing by mating line), so 1055 is not relieved in the GL yet. Mapping these is the rest of Phase 4.
5. **Proof (nf_devco, restored, then the mapping switched on):** sow PIG-2025-0008 mated 1 Aug; feed capitalised on 20 Aug, 10 Sep and 1 Oct (3 x 5.50) and, after the birth, 10 and 15 Oct (2 x 5.50). Farrowing 5 Oct, 10 born alive: the lot opened at 16.5006
   (1.6501 per piglet), her card fell by the same, journal JE-000140 Dr 1055 / Cr 1050 16.5006. Weaning 19 Oct, 9 weaned with 1 gilt: lactation 11.0004 moved (only the feed since the birth), litter cost per piglet 3.0557 = 27.501 / 9, the gilt 2.8723
   (the lot's average after one loss). The reconciliation script reports no drift and no difference.

## 22 Oct 2026 — Gilts are selected from the litter on the Breeding page; the Gilt Selection screen is gone; the week-4 alert (Arun's instruction)

1. **One place.** The _Livestock > Gilt Selection_ sidebar entry and screen are removed (the old address redirects to Breeding). Gilts are selected from the litter itself on _Livestock > Breeding > Farrowing & Litters_: a **Select gilts**
   button on every litter, weaned or not, opens a dialog that needs no batch (the piglets are found from the litter). Step 1 shows the litter (dam, sire, lot, age and week 4, born alive, piglets in the lot, left to select, the cost per pig
   a gilt will carry) and asks how many gilts, the date, an optional colour and an optional animal-wise batch to join; step 2 is one card per gilt, each through the full animal register form or all together; then the gilts created. The history is the
   _Gilt Selections_ tab of the same page, whose drafts continue in the same dialog. The weaning form still offers gilts at the weaning.
2. **Week-4 alert (BBP: "Gilt Week 4 Selection Due", CRITICAL, to the farm manager, "open the Gilt Selection screen"):** a litter still on its sow 28 days after the farrowing shows a banner on the Farrowing & Litters tab ("select the gilts you want to keep, or wean all
   the piglets") with **Select gilts** and **Wean all piglets** (the weaning form opens with the head the lot holds filled in), a chip on its row, and one alert in the alert log (`GILT_WEEK4`, raised the first time the list is read after
   week 4, never repeated). The farmer may select gilts or just wean everything: nothing forces the selection.
3. **Proof (nf_devco, restored afterwards):** a litter of 10 born 18 Sep (34 days old): the banner and the row chip showed, one GILT_WEEK4 alert (CRITICAL) was written, Select gilts opened the dialog (cost per pig 1.65), 2 gilts were registered (one through the full animal
   form with 16 teats, one quick with 15), both carrying 1.65, and Wean all piglets opened the weaning form with 8 (the lot's head) and a note that 2 gilts had already been selected.

## 22 Oct 2026 — Full-flow seed: one imported sow and one imported boar, purchase to gilts (Arun's instruction)

1. **What.** On-demand chapter `15-full-flow` (`pnpm nx run api:db-full-flow`, never in a rebuild, resume-safe): `FLOW-IMP-SOW-01` (PIG-2025-0011) and `FLOW-IMP-BOAR-01` (PIG-2025-0012) are bought, registered, batched (BATCH-000008), fed weekly,
   given a monthly overhead and health records, costed month by month (runs Jan-Sep, each calculated and posted, interleaved with the month's entries so a run sees what was entered up to its end), the boar's semen collected after his amortisation was posted
   (cost per dose 12.15 includes it), the sow served by AI, confirmed, farrowed (birth cost 73.00, journal BIO_LITTER_BIRTH), and five gilts selected before, at and after weaning into their own batch. Guide: `docs/TEST-GUIDE-full-flow.md`.
2. **Ours, not the client's:** ages on arrival (sow 13 / boar 22 weeks) and the sow served at 27 weeks, before her 33-week start, so part of her pregnancy is capitalised and reaches the litter; weekly Monday feed entries; overhead 12.00 a month per animal with no resource;
   feed stock received into the farm store (a silo holds one item); weaning at 28 days. The seed creates the BIO_LITTER_BIRTH mapping (Dr 1055 / Cr 1050) if the chart has 1055 and no mapping.
3. **Shown on purpose, still open:** once a sow is past her costing start her feed is expensed, so her lactation cost is nil to the litter (weaning stores no cost per piglet) and the litter carries only the capitalised part of her pregnancy (up to the day before her start).
   Finance has to say whether the litter should also carry the sow's amortisation and expensed feed for the parity (see the 21 Oct litter-costing entries).
4. **Proof (nf_devco, after a backup):** 34 runs posted without error, the reconciliation script shows no difference for any animal or batch, every journal balances; the figures are in the guide.

## 22 Oct 2026 — Gilts are selected once per litter, before it is weaned (Arun, from the client's BBP)

1. **Rule.** A litter's gilts are selected once, after week 4, before or at the weaning. The **Select gilts** button is no longer shown on a weaned litter, nor on a litter that already has a selection (a cancelled one does not count); the weaning form's gilt step is hidden when a selection exists.
   The API refuses it too: `GiltSelectionService.assertLitterOpen` (called from `create`, so also from the weaning form) refuses a weaned litter and a litter with a draft or posted selection. Gilts selected at the weaning count as the one selection.
2. **Not changed:** selections already made on older data stay; the history tab still lists them. The seeds (`14-costing-walkthrough`, `15-full-flow`) now select the gilts in the weaning form.
3. **Open for Rishi:** the BBP is silent on a second selection (different cohorts, a re-check); this follows the client's statement. Relaxing it is one guard.

## 22 Oct 2026 — The costing test: a new seed of 4 sows + 4 boars in 2 batches, and three defects it found (Arun's instruction)

1. **The seed.** `pnpm seed:costing-test` (preset `costing-test`: masters, the costing profiles, then chapter `16-costing-test` only, then `verify-costing-test.ts`) drops and rebuilds the databases and lives 4 sows and 4 boars (batch A imported, batch B local) from purchase to
   gilts, with every costing case in it (capitalise before the start / expense after it, part-months, an animal on arrival, an old boar to the end of his life, a death, a changed company residual and an animal's own, semen with amortisation, drugs costed,
   a litter at the sow's cost, one gilt selection, a reversal). 109 checks read back from MySQL against their own arithmetic pass; the guards each refuse. Report: `docs/COSTING-TEST-REPORT-2026-10-22.md`.
2. **Defects fixed.** (a) the "due for costing" notice counted a batch whose animals could not be costed yet (the gilts) as owed a run, and _Run due now_ would have failed behind posted months; (b) the IAS 41 roll-forward counted a purchased animal twice
   (the receipt's PURCHASE row and her own ACQUISITION row): closing 10 607 against a true 3 307; (c) an animal's birth date could be edited after costing began without moving her start: now refused once anything is booked on her, and moves her start before that.
3. **Still open, unchanged:** D8 (the purchase posts no journal, so the GL differs from the ledger by the animals' cost, 1060 goes negative after a death clearing, 1055 keeps the litter's birth cost after the gilts leave), sale/cull/transfer-out of an amortised animal, a sow past her start giving her litter almost nothing.

## 28 Oct 2026 — Merging main into feat/system-schedulers: what was kept, what was renumbered (Arun's instruction)

- **Migrations.** Both branches had numbered `0208`–`0213`. main's six (`0208_mill_production_output` … `0213_drop_requisition_priority`)
  keep their numbers and `when` values, because main's database has applied them. This branch's fourteen are renumbered
  `0214`–`0227` (same SQL, same order) with `when` values after main's. A database that had already applied this branch's old
  `0206`–`0219` is **not** brought right by the renumbering: Drizzle applies by the newest `when` it has recorded, so such a
  database must have main's six run by hand and its `__drizzle_migrations` newest `created_at` raised to `1792000000095`.
- **No automatic close (Rishi, 19 Oct) wins.** `releaseHeadToAnimals` (gilt selection) used to close a batch emptied by it; it now
  leaves the batch ACTIVE at nil head, as a transfer, a disposal and weaning do. The tests that asserted the close now assert it
  does not happen.
- **One journal path for an animal's sale or cull.** `postExitJournals` (clears amortisation; handles sale, cull, slaughter and
  death; posts from the animal's own asset account) is kept. main's `postAnimalDisposalJournal` posted the same two entries
  (`BIO_SALE_PROCEEDS`, `BIO_DISPOSAL_SOLD`), so calling both would book a sale twice; it stays on `BatchService` but
  `AnimalService.dispose` no longer calls it. main's customer-belongs-to-the-company check on a sale is kept.
- **Batch list order** is main's (`batch_no`, then `batch_id`), not newest first. **Pending data-entry days** follow main's
  membership-on-the-day rule (Rishi, 21 Oct); this branch's earlier stage-entry-date version is gone.
- **Parity** still rises at farrowing (this branch, 20 Oct); the Breeding screen's wording follows that.

## 28 Oct 2026 — Costing terms move from the costing profile onto the biological Item (TDD Item Card; Arun's instruction, awaiting Rishi)

Source: `Final TDD_V1.csv`, Item Card customization ("Separate BIO Asset COSTING TAB on Item Card") and row 8 (Item Card Fair Value / Amortization setup; the request page filters by Main Fixed Asset No.). Plan: `docs/superpowers/plans/2026-10-28-item-level-bio-costing.md`.

1. **Reverses 21 Oct** ("keep the costing profile with a screen"). Each class of animal is an Item with Bio Asset = true (GGP/GP/P × Imp/Loc × F/M, PIGLETS, Finisher); the costing terms live on the item and the run costs the animals of the item. The profile is to be removed.
2. **Phase 1 built (additive; the profile still runs):** migration 0228 adds 17 `bio_*` columns to `item_master` (method, gender, start weeks and days, life, residual rule and amounts, frequency, day basis, auto-post, five GL accounts) and `item_fair_value_rate`. The item API validates the terms, drops them for a non-biological item, defaults frequency / day basis / residual rule (ours: monthly, frequency-days, none), and locks set terms once an animal of the item has a CHARGED run line. Terms not yet set can be set for the first time even if the item's animals were charged by a profile run (needed for the data move). The Item form has a Bio Asset Costing tab.
3. **Ours, not the sheet's:** start days (TDD has week and days; the engine reads weeks until Phase 2); the defaults above; auto-post and day basis are carried over from the profile.
4. **Open:** TDD "Normal Costing Method un-editable for a Bio Asset" — existing biological items carry `valuation_method = BIO_ASSET`; locking it is not done. PIGLETS and Finisher get the fields but are not run (batch-tracked; the sheet's rule for a batch's head count is open, gap-closure plan G8). The Fixed Asset sheet's figures for the twelve items are not seeded until that sheet is read.

## 28 Oct 2026 — Phase 2: the costing run reads the item (Arun's instruction, awaiting Rishi)

Plan: `docs/superpowers/plans/2026-10-28-item-level-bio-costing.md`. Migration 0229. The arithmetic, journals and ledger rows are unchanged; only where the terms come from.

1. **An animal is costed by her item when the item has costing terms** (biological asset with a method), whatever profile she also carries; otherwise by her profile as before. One mapper (`bio-costing-subject.ts`) turns either into the terms the engine already takes, so the engine and its tests are untouched.
2. **A run belongs to an item or a profile** (`bio_costing_run.item_id`; `profile_id` is now optional, exactly one is set). Active key `item|period[|batch]`. The Finance screen's Calculate now makes one run per item the batch's animals belong to (and, until profiles go, per profile for animals whose item has no terms). A period still cannot be charged twice for an animal (`animal|method|period`).
3. **Residual of an item's animals** = her own override, else the item's own rule (a boar item carries NONE). The company residual setting is read only for the profile way.
4. **Costing From (`bio_effective_from`, ours)** replaces a profile's effective date for the scheduler. An item without one is not scheduled and the due list says so; a run can still be made by hand. It locks with the other terms.
5. **Start date comes from the item** (birth + weeks + days, never before arrival). Setting or changing the item's start period moves the start date of animals with nothing booked on the old one; an animal with a run line, capitalised feed or an amortisation row keeps hers. Such animals (the six sows bought on 19 Sep in `nf_devco` were the case) are dated by `POST /bio-costing/assign-animals`, which never edits history.
6. **Asset account of an animal** is her item's acquisition account (one item, one account); exit clearing and the reconciliation read the item's accounts. Fair-value rates for an item: `GET/POST /bio-costing/items/:itemId/rates` (no screen yet).
7. **Still open:** an item's animals may carry different profiles (the sow item holds IMP-F and LOC-F animals, with possibly different accounts) — Phase 3's move must report these, not merge them silently. PIGLETS and Finisher are not run. Removing the profile is Phase 4.

## 28 Oct 2026 — Phase 3: the move of profile terms onto the items (Arun's instruction, awaiting Rishi)

Script `pnpm nx run api:db-move-profiles-to-items` (read-only by default; `-- --verify` rolls back; `-- --apply` commits; `--pick=ITEM=PROFILE`; `--date-animals`; `--database=`). Planner: `scripts/move-profiles-to-items.lib.ts`.

1. **Only empty items, never overwrite.** For each biological item with no costing method, the item takes the terms of the profile its animals carry: method, start weeks, life, frequency, day basis, auto-post, the five accounts, the profile's effective date as Costing From, and (fair value) its rates. Items whose animals carry no profile, or only a batch-tracked one, are left alone and listed.
2. **No guessing between profiles.** Profiles with identical terms and accounts are merged (and the note says so). If their terms differ, or only their accounts differ, the item is a CONFLICT and untouched until a person names the profile with `--pick`. One item has one set of accounts.
3. **Residual is what the profile way would have charged today:** the company residual setting in force today for the item's sex, else the profile's own rule. If the setting changed over time the item takes today's and the note says earlier months keep what their runs recorded. An item of both sexes with different company residuals is a conflict.
4. **Nothing in history is touched.** No run is edited and no animal's profile is cleared (an item with terms wins over a profile anyway; the profile goes in Phase 4/5). Instead the item reads the profile runs that charged its animals as its own history (`bio-costing-history.ts`), so the scheduler does not ask for periods already run and a period cannot be run behind a later posted one.
5. **Animals with no start date are only listed.** Dating an animal starts her being costed, which is a decision: `--date-animals` (or `POST /bio-costing/assign-animals`) does it. The scheduler also now starts an item no earlier than the first of its animals begins to be costed (no empty runs for gilts that start in 2027), and an animal with no start date at all no longer makes her batch "owed" a run.
6. **Applied to `nf_devco` on 28 Oct (Arun: "apply the move"):** after a backup, `--apply` moved the three items; read back from MySQL, runs, ledger and journals unchanged.
7. **Result on `nf_devco` (applied on a backup, checked, restored):** 3 items moved (ICAT-007-ITM-0002 from IMP-F + LOC-F, ICAT-007-ITM-0003 from IMP-M + LOC-M, ICAT-008-ITM-0001 from LOC-F), 3 left alone (no animal carries a profile). Residual today 160 kg x 2.05 for females. After dating the six sows bought on 19 Sep, an item run charged them at residual 328.00, the same residual the profile way had recorded on posted September lines.

## 28 Oct 2026 — Phase 4: the costing profile is removed from the code (Arun's instruction, awaiting Rishi)

Plan: `docs/superpowers/plans/2026-10-28-item-level-bio-costing.md`. The tables stay until Phase 5; nothing is dropped.

1. **Gone:** the profile API (`/bio-costing/profiles…`), the company residual setting API (`/bio-costing/residual-settings`), the Finance > Bio-Asset Costing Setup screen, the profile service, DTOs and rules, the profile seed script and its Nx target. A run, the scheduler, exit clearing, the asset account of an animal, the batch guard and the reconciliation report read the item only.
2. **Kept, on items:** `GET/PUT /bio-costing/animals/:id/residual` (her own residual, or her item's), `POST /bio-costing/assign-animals` (dates animals' costing start from their item), `GET/POST /bio-costing/items/:itemId/rates`. Animals no longer carry a profile in any decision; the column stays until Phase 5.
3. **Old runs are history.** A run made for a profile is listed (named by its old profile code), can be reversed if posted (it needs only its own rows), and cannot be recalculated or posted. An item reads the profile runs that charged its animals as its own history.
4. **Residual is the item's** (or the animal's own override). The dated company residual setting no longer exists, so the "company residual changes on 1 July" case of the costing test is gone; the move script (`db-move-profiles-to-items`) still reads the old tables to carry today's figure onto an item.
5. **Gilts:** a gilt is costed by the item she is registered with, so the gilt selection must be given the gilt item; with none named it still defaults to the piglet item, which has no costing terms (the seed chapters now pass 'Replacement Breeding Gilt').
6. **Existing databases** that still cost animals by a profile (a test server, RDP) must run `db-move-profiles-to-items` (and date the animals) before this code is deployed, or those animals stop being costed.
7. **Proof:** the costing test (`pnpm seed:costing-test`: 4 sows and 4 boars lived day by day) was rebuilt on a second, empty MySQL server and passed 113 of 113 checks read back from MySQL, with terms on the items and no profile anywhere.

## 28 Oct 2026 — Phase 5: the costing profile tables are dropped, behind a guard (Arun's instruction, awaiting Rishi)

Migration `0230_drop_costing_profile`. **It drops data** (back up first): `bio_costing_profile`, `bio_costing_profile_rate`, `bio_costing_residual_setting`, `animal_register.costing_profile_id` and `bio_costing_run.profile_id`, with their keys and index.

1. **Guard.** The migration's first statements stop it, before anything is dropped, if a live animal is costed only by a profile (its item has no costing terms) or an old profile run is still CALCULATED. The error reads "Column 'run_db_move_profiles_to_items_first' cannot be null". A database must therefore run `db-move-profiles-to-items` first; that script is kept for this and is to be deleted once every database has applied 0230.
2. **Old runs keep everything but their profile.** Ledger rows, journals and lines stay. A run that names no item is named by the items of the animals on its lines, and its history (for the later-posted check and the scheduler) is read through those lines.
3. **Proof.** On a scratch copy of the pre-move database the guard refused (nothing dropped, 15 animals still costed by a profile); after the move it applied, leaving 38 runs, 74 lines, 495 ledger rows and 829 journals; a full rebuild of the costing test through all migrations passed 113 of 113. On `nf_devco` (backed up) it applied with runs, lines, ledger and journals unchanged and no profile table, column or foreign key left.

## 28 Oct 2026 — Phase 6: the Fixed Asset sheet figures, ready to go on the twelve items (Arun's instruction, awaiting Rishi)

Source: `Amortization,Fairvalue & Bio Asset.xlsx`, tab FIXED ASSET (class, method, life, start week, residual) and tab "amortization & fv -formula" (fair-value inputs). The figures are data in `apps/api/src/scripts/fixed-asset-items.lib.ts`; `pnpm nx run api:db-apply-item-terms` puts them on the items once they are created. Reference: `docs/FIXED-ASSET-SHEET-ITEMS.md`.

1. **Nothing is invented and nothing is created.** The script creates no item and no GL account, never overwrites an item that already has a method, and reports what it cannot do (item missing, not marked biological, account not in the chart). Read-only by default; `--verify` rolls back; `--apply` commits.
2. **Accounts are matched by the names the sheet gives** (case-insensitive); the sheet gives no account codes. An account the chart lacks stays unset. The sheet names **no accumulated-amortisation and no impairment/write-off account** for any item, so no item can post a run until Finance names them.
3. **Costing From and frequency are not in the sheet.** The date is taken only from `--costing-from`; without it the item has none and the scheduler leaves it alone. Monthly / frequency days is our default and is said so in the plan. The fair-value rate (150 kg x 2.05) is written only when a date is named.
4. **Imported (GGP/GP/P) are amortised:** female 36 months from week 33, residual 150 kg x 2.05 = 307.50; male 18 months from week 26, no residual. **Local (GP/P) are fair value** per the sheet, 36/33 and 18/26, 150 kg x 2.05, CDM based No; the sheet lists no GGP-Loc. The dev seeds amortise local animals (21 Oct); Finance has to confirm which is right.
5. **PIGLETS and Finisher are not given costing terms:** batch-tracked, and a run costs individually tracked animals. PIGLETS has 17 weeks on one tab and 18 on the other.
6. **Proof:** on a scratch database built from `nf_devco`'s structure with twelve bare biological items, `--verify` wrote and rolled back (nothing left), `--apply` committed, MySQL read back the terms, four fair-value rates and the matched accounts; a second `--apply` changed nothing. `nf_devco` was not touched (no item of the twelve exists there yet).

## 2 Nov 2026 — AI Station: boar selection, semen collection by breeding line, and body condition scoring (Arun's instruction, awaiting Rishi)

Source: the AI Station manager's session as relayed by email (`AI Station .pdf`), the Functional Requirements Specification `Breeding Boars and Selection Process.pdf` (Tempo, L-Line, Z-Line), and SOP 21 `Boar Body Condition Scoring` (issue 01, effective 01/04/26). Plan and the client questions: `docs/superpowers/plans/2026-11-02-ai-station-semen-collection.md`. **Every item below is our reading, built and proved, not something Rishi or the client has confirmed.**

1. **Nothing the client gave is a constant in code.** The rules of a breeding line (days, boars a day, pooling, colorant, label, destination, rest, motility), the genetic-level bands, the grading weights, the table's columns, the collectors and the body condition scale are master data or settings. `pnpm nx run api:db-seed-ai-station-fixture` applies the client's documented set-up as a **named, optional fixture** (it is not run by any seed).
2. **A boar's line is his breed**, and a setup row with no breed is the company default. Open: the dev boars carry the breed `Z-Line-Sow`, not `Z-Line`; whether the line is the breed (question 13) is the client's to say.
3. **Genetic rank is the herd-wide rank published with the TSI**, used as given (the Tempo sheet has gaps in it); computed from TSI only where it is not published for every boar. **Overall grading is a weighted average of the ranks a line weights** (the sheets: genetic and morphology rank equally, dose rank unused), lower is better. Ties go to the better genetic rank unless the line says they share. Reproduces all 14 Tempo rows and the L-Line rows; the sheet's L-Line overall rank is `#N/A` where we give 1 and 2.
4. **Genetic-level thresholds are not seeded**: the sheets show the levels, not the TSI bands, and they differ by line.
5. **A pooled lot's figures are kept per boar** (`semen_boar_result`), because the sheets read each boar's last volume, doses and morphology. A rejected ejaculate is recorded with its reason and is in none of the lot's doses, boars or costs, but counts for the boar's rest days.
6. **A collection plan is checked against the line's setup** (its weekdays, boars a day, reference, destination). "Exactly N boars a day" warns when short and refuses when over. A line that asks for an outside reference (Z-Line: Breeding Web) can only be collected against a plan that carries it.
7. **The lot label is the line's template** (`POOLL-{WEEK}`, `{BOAR_TAG}-{WEEK}`); the week is the ISO week, a plain number. The stock lot number is unchanged. The colorant is always recorded by name; with a stock item and a quantity on the setup it is issued from the boar's farm store and its cost joins the lot's. Open: what the Z-Line "boar tag" is, whether the two Sunday and Wednesday lots of a week share a label, and whether the colorant is stock (questions 14, 15).
8. **A lot's destination restricts where its doses may go**, at an AI mating and when a stock transfer names the lot (BLOCK, WARN or none, per line). Other movements (a sale, a disposal) are not yet restricted.
9. **Body condition (SOP 21):** the scale is a master; the schedule is read as every 30 days (SOP says monthly: ours); each assessment keeps what the scale said then. The feed level is **recorded and shown, not read by the feed forecast** (question 9), and a health or medication flag is a flag, not a task (question 10).
10. **Proof method, and what it taught.** Each phase was driven through the running API and read back from MySQL, then rolled back. Four defects passed every unit test and showed only in the bundled API: a text `'false'` turned into `true` by implicit conversion (also in the existing `reason` master's `isActive` filter, **not fixed there**); a derived update DTO losing a nested type; declared-but-omitted DTO fields arriving as own `undefined` keys that overwrite defaults in a merge; and a foreign key name reused across tables (MySQL names are unique per database, and DDL does not roll back, so the migration left both tenants half-migrated). Guard tests now cover the migration one. **Do not restore whole tables on a development database someone is using**: a rollback of that kind once removed a colleague's test assessment made minutes earlier (it had been re-entered by the time it was found, so nothing was lost for good; the binary log was used to find what was written and by whom). Delete only what you tagged.

## 3 Nov 2026 — one date style, DD/MM/YY

Chosen by the owner after an audit found eight styles side by side (raw ISO on most operational screens, `03 Nov 2026`, the browser's locale, `3 Nov 2026, 1:17 PM`, a month heading, and the date picker).

1. **Every screen shows a date as `DD/MM/YY`**, from `apps/web/src/utils/date-short.ts`: `formatDate` (a date), `formatDateTime` (`DD/MM/YY HH:mm`), `datesInText` (the dates inside a sentence the server wrote; applied to every API error message in `lib/api-client.ts`). Never the browser's locale, so the same date reads the same for every user.
2. **A guard test** (`specs/date-format-uniformity.spec.ts`) fails on `toLocaleDateString`, `dateStyle`, `new Date(..).toLocaleString` and on a stored date field printed straight into the page. A month heading ("November 2026") is a period, not a date, and is the one listed exception.
3. **Master-data lists** format any `*_date` / `*_on` / `*_at` column holding a stored date, whether or not the config says `format: 'date'`.
4. **Date fields are `<DateInput>`** (`components/ui/date-input.tsx`, rules in `utils/date-input.ts`), never `<input type="date">`, which shows the date in the browser's language. It takes and shows DD/MM/YY (DD/MM/YYYY also typed; a stored `YYYY-MM-DD` pasted), puts the slashes in as it is typed, has a calendar, keeps to `min` / `max`, and hands the form the stored `YYYY-MM-DD` through the same `onChange(e)` / `e.target.value`. The guard test fails on a native date input. Still native: the two `datetime-local` inputs (feed loading, stock count), which are a time of day as well. Values sent to the API stay ISO. Documents the API itself renders (emails, server-made PDFs) were not looked at.
5. **To show a date:** `formatDate(value)`; a bare `{row.some_date}` fails the guard. **To take one:** `<DateInput value onChange min max />`.

## 3 Nov 2026 — the collection form follows the line's setup and the plan

1. **The form checks what the line's Breeding Line Setup says**, not only what the API refuses: the reference a line asks for (error without a plan), the collection days (a warning, or a stop when the line enforces BLOCK; a collection from a plan made for that day is not asked), the boars a line taps a day (over is an error, counting the boars already collected that day; short is a warning), a list-of-farms destination with no plan (warning), alongside pooling, rest and motility. A collection dated another day than its plan warns.
2. **"Record collection" from a plan fills the form from the plan**: batch, line, boars (only the plan's boars still to collect are offered), each boar's collector, the date, the semen item of the line's last collection, and a summary of the plan (day, farm, reference, who asked). The line and batch are fixed by the plan.
3. The Breeding Line Setup, Genetic Level Bands and Body Condition Scale lists name the line ("Tempo", or "Company default") instead of its id.

## 3 Nov 2026 — four setup fields taken out, the grading weights renamed

Asked by the owner (the setup form was more than the client's documents need).

1. **Removed from Breeding Line Setup** (form, API, validation, tests): **Table Columns** (the Boar Selection table now always shows every column, in its default order and with its standard headings), **Boars with the Same Figure** (tied boars are always ranked apart, the better genetic rank first, as on the client's Tempo and L-Line sheets), **Week Number** (only ISO ever existed) and **Add the year to the label** (put `{YEAR}` in the template). The database columns remain (no migration); the API now refuses them if sent.
2. **Renamed:** Genetic / Dose / Morphology Rank Weight → **Weight of Genetic Rank / Dose Rank / Morphology Rank**, in a section called **Overall Grading**.
3. Two dev rows (L-Line, Z-Line) still hold a Table Columns layout saved on 3 Nov; it is no longer read.

## 3 Nov 2026 — Boar Selection opens on all lines; condition status split from the next date; genetic levels checked

1. **Boar Selection starts on "All lines"**: one table per line (each with its own setup's grading, bands and columns). A collection is planned for one line, so ticking a boar of another line starts a new choice; the Plan dialog is for the ticked line. A single line can still be picked.
2. **Boar Condition**: the Status column (On schedule / Due soon / Due / Overdue / Never assessed) is separate from Next assessment (the date, or "Score now" for a boar never scored, "No schedule" where the line has none). "OK" is now "On schedule".
3. **Genetic Level Bands, checked on 3 Nov**: a boar's level is the band his TSI falls in, ends inclusive; a line uses its own bands, else the company default bands (a line with bands of its own ignores the default). Proven live with test bands (since deleted): 120 and 110 sit on band edges and fall in the band that starts/ends there; an overlapping band, a TSI from above its TSI to, and a band with neither end are all refused. Boar Selection now says why a boar has a TSI and no level (no bands for the line, or his TSI is in none of them).

## 3 Nov 2026 — the AI Station fixture now also seeds a default grading and default genetic levels

Asked by the owner so every line is graded and shows a level. **Both are placeholders of ours**, to confirm with the client (the sheets show a level per boar but not the TSI ranges):

1. **Company default setup gets the sheets' grading** (genetic 1, dose 0, morphology 1), so a line with no setup of its own (the dev boars' "Z-Line-Sow", "Teaser-Boar") has an overall grading. Existing defaults are only filled where the weights are blank.
2. **Company-default genetic levels** (no breed): Excellent 120+, Good 110–119.99, Average 100–109.99, Below average to 99.99. A line with bands of its own ignores them.
3. **Dev data only, not in the fixture:** Z-Line-Sow carries a band "Average 1–22" made by hand on 3 Nov, which overrides the default for that line; Excellent (120+) and Good (100–119.99) were added to it so its boars (TSI 110–131) have a level. Remove or rename that band to use the default levels.
   `

## 3 Nov 2026 — the AI Station is its own page

`/livestock/ai-station` ("AI Station" in the Livestock menu) holds **Semen Collection**, **Boar Selection** and **Boar Condition**. **Breeding & Insemination** (`/livestock/breeding`) keeps **Mating & Insemination** (natural and AI services), **Farrowing & Litters** and **Gilt Selections**. One component (`BreedingPanel`, `section` = `breeding` | `ai-station`) serves both pages over the same records and forms, so a collection recorded from a plan, an AI service drawing on a lot and the figures stay in step.

## 3 Nov 2026 — Pen Occupancy & Biosecurity back in the menu, paged

The entry is in the Livestock menu again (Herd Analytics & Parity stays off, see `HIDDEN_FROM_MENU`). The page uses the shared header and figure tiles, has a search and type / status filters, and shows 25 locations a page (375 were rendered at once before); cards truncate long codes and names instead of overlapping their badges.

## 3 Nov 2026 — Pen Occupancy & Biosecurity drills down: farms → sheds → pens

The page opens on the farms; a farm opens its sheds, a shed its pens and crates (breadcrumb to go back, search and status filter and paging at every level). The API gives only what stands directly in each place, so a shed or a farm read 0 while its pens were full; the figures are now added up from what is under each place (`facility-tree.ts`): head = animals + batch-wise head, capacity = the place's own head capacity, else the total of what is under it (a note says so, and when the places under it declare a different total). A store or a silo is listed apart and never counted as head; a shed whose capacity is written in doses is still a shed, with no head capacity. Nothing in the API changed.

## 4 Nov 2026 — Semen collectors are users, not a master

The Semen Collector master is removed. A collector is a user (User Management) who holds the `SEMEN_COLLECTOR` role of the company; the collection plan and collection forms list those users (`GET /piggery/breeding/semen-collectors`) and the save checks refuse anyone else. The Collector ID (CM, AW, TA) is the user's Employee ID, else the name. Migration 0242 repoints `semen_boar_result.collector_id` and `semen_collection_plan_line.collector_id` to `user_master`, drops `semen_collector` (a collector with no linked user leaves the field empty) and adds the role to every company; new companies get it from the default role seed.

## 11 Nov 2026 — a piglet lot is carried in one account: its birth cost, feed, deaths, sales and transfers all use it

**Decided by Arun on 11 Nov 2026; Rishi has not confirmed it yet.** A farrowing's piglet lot (a `LIT-` batch, batch-wise) is carried in the debit account of the BIO_LITTER_BIRTH mapping (on nf_devco 170400 Weaners Inventory, the TDD's "Dr Piglets Inventory"). Its birth cost was debited there, and a piglet's death is credited there (the TDD's "Mortality: Dr Impairment Loss / Cr Weaners Inventory"). Its capitalised feed and overhead were debited to the BIO_CONSUMPTION_PREMATURE / BIO_OVERHEAD_PREMATURE mapping's account instead (152100 Biological Assets – Pre-mature). So a death took out of 170400 value that had gone into 152100. The two accounts added up to the right total, but 152100 was too high and 170400 could go negative. This was found by posting two days of weaner feed and a death on LIT-000022 through the API (Dr 152100 5.52, then Cr 170400 0.46).

Now the feed and overhead go into the lot's own account: animals' class account first, else the piglet lot's account, else the mapping's (`BatchService.herdAssetAccount`). That covers a posted day's feed (`postConsumptionGroupAs`), a feed entry recorded on its own, and overhead. Proved on the running API, then undone: the same two days now post Dr 170400 for the feed, and LIT-000022's net in 170400 equals its carrying value (10.58). A batch no farrowing made, and feed that is expensed, are unchanged. With no BIO_LITTER_BIRTH mapping (it is opt-in), nothing changes.

**Sales and transfers, same day, same decision.** The rule for where a herd's value sits is now one function, `herdCarryingAccount` in `production/batch/herd-account.ts`. A piglet lot is carried in its BIO_LITTER_BIRTH debit; any other pre-mature herd in the pre-mature account (the BIO_MORTALITY_PREMATURE credit); a mature herd has no one account and each posting keeps its own mapping.

- **A sale, harvest or output** out of a pre-mature herd credits that account (`prematureAssetAccount` now asks it). Before, a piglet lot's sale was credited to 152100.
- **A head-count transfer** between herds carried in different accounts posts Dr the destination's account / Cr the source's for the value moved (`BatchTransferService.postHeadcount`, `GlPostingService.postAccountTransfer`, source document BATCH_TRANSFER). Between herds in one account, or where either is mature, nothing is posted, as before. A reversal posts the opposite journal. Animal-wise transfers are unchanged: each animal stays in her own account.

Proved on the running API, then undone (binlog inverse, tables checked against the dump). After two days of feed and a death on LIT-000022:

- **Transfer BTR-0002**, 2 head to a test weaner batch: Dr 152100 / Cr 170400, 1.9236.
- **Sale of 1 head for 5.00:** Dr Receivables / Cr 170400 5.00, then Dr 170400 / Cr Gain 4.0382, so 0.9618 left 170400.
- **Reversal of the transfer:** Dr 170400 / Cr 152100, 1.9236.

At every step each batch's net in its account equalled its carrying value.

## 12 Nov 2026 — moving an animal to a stage opens that stage's scheduler

**Asked by Arun on 12 Nov 2026; Rishi has not confirmed it yet.** It adds one case to Rishi's 15 Oct rule ("a scheduler is created only where the user asks for one"). It does not reverse that rule.

On BATCH-000001, PIG-2024-0001 was moved from Insemination to Gestation from the Data Entry page (`POST /animal/:id/transition-stage`). The batch had no Gestation scheduler. The Data Entry strip lists only stages with a scheduler, so Gestation did not appear until a scheduler was created by hand (SCH-000060). A batch's own stage transfer already created the destination stage's scheduler; moving one animal did not.

- **Now:** when a user moves an animal of an animal-wise batch to a stage, that stage gets the batch's scheduler if it has none (`SchedulerHeaderService.openForAnimalStageMove`, called from `AnimalService.transitionStage`; "Change Stage (all N)" loops the same call). The scheduler starts on the day of the move, and its lines come from a matching system scheduler, else the breed lifecycle. This is the rule for "where nobody is there to ask" (9 Oct).
- **Still as on 15 Oct:** only the stage the user moved the animal to gets a scheduler. The batch's other occupied stages, opening the Data Entry screen, and the count sync create nothing. A stage whose Scheduler Auto Create is off gets nothing. A batch-wise batch gets nothing. A stage that already has a scheduler (matched by stage code) keeps it.
- **Not changed:** an animal transferred into another batch keeps her stage (9 Oct), and that batch still gets no scheduler for it unless the transfer line's `auto_triggers_stage` asks for one.

Proved on the running API, then undone (rows restored, the SCHEDULER series set back to SCH-000060). BATCH-000001 had schedulers for Quarantine, Insemination and Gestation:

- **PIG-2024-0002 to Farrowing:** SCH-000061 was created: Active, 6 lifecycle lines, head count 1, starting 12 Nov.
- **PIG-2024-0003 to Farrowing:** no second scheduler; the Farrowing head count went to 2.
- **PIG-2024-0004 to Gestation:** SCH-000060 was kept; the Gestation head count went to 2.

`GET /batch/:id/data-entry` then listed Farrowing (2 on the date, 2 now), so it appears on the strip.

## 12 Nov 2026 — what becomes of a rejected QC quantity is recorded on the inspection, and nothing is posted for it

**Decided by Arun on 12 Nov 2026; Rishi has not confirmed it.** Ours, not a client document: the plan's open question (`2026-11-03-incoming-qc`, "Rejected stock: back to the supplier, or held in a rejected location as BC did?") is still the client's to answer. Until then a rejection is recorded, never posted, because how it is accounted for is Finance's decision.

- **What can be chosen** (`qc-inspection.rules.ts`, `dispositionsFor`): a goods receipt's rejected quantity is _Return to supplier_, _Scrap_ or _Hold for a decision_; a semen collection's is _Scrap_ or _Hold_ (there is no supplier). A transfer receipt's rejection already goes back to the sending location (the inspection writes that return), so it is recorded as _Returned to the sending location_ and nobody chooses it. A reference (return note, debit note, write-off no.) is optional.
- **When it is required:** on completing an inspection with anything rejected, and on refusing a deviation (the whole lot is then rejected; what the inspector recorded for the rejected part carries over).
- **A held rejection is settled later** (`POST /qc-inspection/:id/settle-rejection`): only on a closed inspection, only from _Hold_ (or from nothing, for one closed before this existed), and only to a final disposition. Holding it again is refused.
- **Schema:** `qc_inspection.rejection_disposition` and `rejection_ref`. The SQL was written on 4 Nov as `0242_qc_inspection_disposition.sql` but never journalled, so it never ran (audit 10 Nov, C3). It is renumbered `0249` and journalled, and `qc-inspection-disposition-migration.spec.ts` now fails on any tenant `.sql` file the journal does not name.

Proved on the running API and in the browser on nf_devco, then undone: GR-000014 and GR-000015 (a QC feed item) raised QC-000002 to QC-000004. A failed lot with no disposition was refused (400). Hold was recorded, then settled to Return to supplier with a reference, and settling it again was refused. A deviation accepting 15 of 20 with 5 scrapped, refused by a second user, closed as FAIL with 20 rejected and Scrap kept. In the browser, a lot was completed as Hold and then settled to Scrap, and the settle offered only Return to supplier and Scrap. `inventory_ledger` and `journal_*` did not change at any step. The GRNs, inspections and lines were deleted and both number series reset; the audit-log rows of the test remain.

## 12 Nov 2026 — GL accounts move off the Item onto the central GL Mapping, keyed by a GL Posting Group (Arun's instruction, awaiting Rishi)

**Asked by Arun on 12 Nov 2026; Rishi has not confirmed it. Nothing is built.** Plan: `docs/superpowers/plans/2026-11-12-central-gl-posting-groups.md`.

1. **Reverses part of 28 Oct** ("Costing terms move from the costing profile onto the biological Item", its default 2: "the five GL accounts sit on the item"). The costing _terms_ stay on the item; only the _accounts_ move. The TDD Item Card (row 8) lists the accounts on the item, so Rishi or Finance has to say yes before Phase 1 is merged.
2. **The intent:** every account comes from one screen, the GL Mapping. Each item names a GL Posting Group, the mapping gains a posting-group dimension, every posting passes its group, and no item-level override is left. A posting with no row is refused instead of falling back to the generic pre-mature / mature account.
3. **Found while planning, not changed:** `item_master.inventory_gl_account` and `cogs_gl_account` are stored but read by no posting. `bio_writeoff_gl_id` is required before a run can post (`REQUIRED_GL`), but no posting reads it, because a death posts through the BIO_MORTALITY_* mapping.
4. **Open, for Rishi / Finance:** whether the Item Card may show the accounts read-only; one asset account held on the group, or enforced across its rows; whether a fair value loss needs its own account; which posting groups normal stock gets.

## 2026-11-13 — Posting Groups: accounts set once, item picks one (awaiting Rishi on stock items)

Accounts live in `gl_posting_group` (BIOLOGICAL: asset, accumulated, amortization expense, fair value gain/loss, mortality loss; INVENTORY: inventory, COGS). An item names one group; the item's own account columns are kept in step by the API so no posting path changed. Mortality belongs on the group; stock items move to groups too (user's decision). Items are BC-owned (BBP-1 §1.5): whether NAVFarm may set a stock item's inventory/COGS accounts through a group is for Rishi. See VERIFICATION-2026-11-13-posting-group.md.

## 30 Oct 2026 — Feed requisition quantities are refused, not warned (Rishi)

Overrides checkpoint 16 ("any exception requires approved reason") and Requisition r52 / Forecast Engine r62
(silo capacity as a warning), by Rishi's ruling on 30 Oct.

- A **bulk** line's Requested Qty must be a whole multiple of the farm's Bulk Order Multiple; a **bagged** line's
  a whole number of bags (bag size). Remarks no longer answer it: `approvalProblems` dropped the remark route and
  `quantityProblems` (feed-requisition.rules.ts) refuses it.
- A silo's projected stock on the Proposed Delivery Date, plus everything the requisition delivers to that silo
  by then, may not be more than the silo's `silo_capacity_kg`. A store, or a silo with no capacity set, is not
  checked. The projection is the live forecast's (`projectedSiloStockKg`): every item the silo holds that
  morning; after the forecast's last day its last closing; before it, or with no forecast, the stock on hand.
- Applies to every feed requisition: manual create, create from a saved calculation, line edit, submit and
  approve. The From-calculation form checks both before Create and fills a quantity that fits; the New form
  checks the multiple (capacity needs the forecast, so the API answers it and says how much fits).
- The forecast's own automatic drafts still recommend the full need and flag `exceeds_silo_capacity`; such a
  line must be cut before it can be submitted or approved (decisions above: free capacity limits one delivery,
  the rest goes on a later one).
- A requisition from a saved calculation stores that run's System Balance, Daily Requirement, Days Remaining,
  first shortage, next-diet figures and Breed Lifecycle Row (`runLineEvidence`; the row is the `lifecycleId` in
  the first day's run-line provenance). Its form also shows each silo's capacity.

## 2 Nov 2026 — A feed requisition line carries Priority No. only, no priority level (Rishi)

Overrides Requisition and Loading Sheet r34 ("Priority — Dropdown, Auto … Yes - can escalate") and the
A1 (10 Oct) escalation control, by Rishi's ruling on 2 Nov: the priority on a feed line is the farm's own
order, for the mill manager to see on the Mill Consolidation sheet.

- **Priority No.** (`requisition_line.priority_no`, 0214): 1 first, blank for none. The New feed requisition
  dialog numbers each line 1…N as it is added and the farm may change or clear it, as the From-calculation form
  does (that form numbers by delivery date). Stored on create; shown on the requisition and the sheet.
- **No priority level** on a feed line: nothing sets `requisition_line.priority` any more, the escalate control
  is gone, and the list, the requisition, the sheet and their APIs no longer show or return it. The column is
  kept (not dropped) with what earlier lines and migration 0216 stored; nothing reads it.
- **Sheet order:** earliest shortage, then fewest days left, then Priority No., then the delivery date asked for.
- **Approval urgency** is worked out when the requisition is submitted (`approvalUrgency`): HIGH when a line's
  silo is at or below its Below Feed Level KG (its stored System Balance) or its first shortage is under 3 days
  from the submit date; otherwise MEDIUM. It is never shown or stored as a line field.
- Feed alerts keep their own priority levels (Alerts and Notifications Master r49); this ruling is about the
  requisition line only. Common (Item, Fixed Asset, Service) requisitions never used the line priority.

## 12 Nov 2026 — Logistics costing and truck capacity (Rishi)

- The USD 500 approval threshold applies to **logistics costs only**, not every Expense Voucher. The approval is
  handled by the Finance module, for the user/role that has the relevant Finance permission.
- A vehicle's own recorded capacity is the authoritative truck capacity for logistics checks. The Feed Planning
  **Bulk Truck Target** is a planning/compartment target within that truck capacity; it is not a replacement for the
  truck's capacity and is not itself a hard cap.
- In the current animal model, **SOLD is an animal disposal type**: it records the animal's exit from the herd as sold.
  There is no separate normal-sales workflow currently implemented. The Logistics design must therefore keep the
  distinction between a SOLD disposal and a transfer/slaughter event explicit; the open question of what source creates
  a slaughter trip remains unresolved.

## 12 Nov 2026 — Every physical Transfer Order may carry a Logistics trip (Rishi)

- A Logistics trip belongs to the **Transfer Order**, not only to feed or slaughter movements. The design must support
  attaching a trip to every physical TO type: feed, store/common requisition, livestock/farm transfer and the future
  slaughter TO.
- The existing company setting `trip_required_to_ship` remains the rollout control. It may stay off while the workflow is
  being introduced; when enabled, a TO cannot ship without a valid attached trip.
- The trip carries the vehicle, driver, route, delivery zone, capacity checks and transport costs for the TO. The TO's
  own business type remains separate from the trip's logistics data.
- A TO created from a requisition follows the same rule as every other TO. The trip is attached when the requisition is
  released into a TO, and the requisition document shows the linked TO and its trip status/details. A requisition that
  has not yet produced a TO does not require a trip by itself.

## 12 Nov 2026 — Inventory TO and requisition shipment/receipt use the same trip (Rishi clarification)

- This applies specifically to the Inventory → Transfer Orders flow and to the requisition's **Transfer Shipment and
  Transfer Receipt** actions. A requisition-created stock Transfer Order is the same execution document as the
  inventory TO, not a separate transport implementation.
- The Logistics trip is linked to the stock Transfer Order header. Transfer Shipment uses that trip for dispatch and
  records the vehicle/driver/route against the TO; Transfer Receipt displays and references the same trip and records
  arrival/receipt against that movement. Receipt does not create a second trip.
- Feed and common requisitions use the same stock-transfer linkage. Loading instructions may display the same trip, but
  must not invent a separate logistics record for the loading sheet.
- Direct Transfer, where shipment and receipt happen together, follows the same TO/trip linkage when the trip-required
  setting is enabled.

## 12 Nov 2026 — Requisition must contain the full Inventory TO experience (Rishi clarification)

- The requisition's linked Transfer Order must **not** be presented only as a transfer number/link that opens
  Inventory → Transfer Orders. The requisition document itself must contain the Transfer Order view/dialog.
- Inside the requisition, users must be able to see the same TO information and controls as the Inventory TO flow:
  source and destination, posting date and purpose, transport/trip details, TO lines, quantities, shipment dispatch,
  and Transfer Receipt.
- Feed and common requisitions keep their existing requisition fields and approval controls, but their fulfilment area
  embeds the shared Inventory TO document/experience. Inventory remains the source of the shared implementation, not a
  second page the user must navigate to.

## 13 Nov 2026 — piglet, weaner and grower lots are never matured or amortised (BBP S.NO.6; Arun's instruction, awaiting Rishi)

Source: BBP-2 S.NO.6 ("Imported breeding asset amortization shall remain a period expense and shall not be included in Weaner, Grower, WIP or finished goods cost"; weaners and growers are current biological assets, cost to week 17, fair value from week 18). Plan: `docs/superpowers/plans/2026-11-13-bbp-costing-alignment.md`.

1. **Before:** a head-count lot could be made Mature, which fixed a monthly amortisation over a productive life and then allowed the batch Amortize run. The data-entry OUTPUT line was refused until the batch was Mature, so a pig could leave through the Dispose screen but not through output without being amortised first.
2. **Now:** a litter's piglet lot (`is_litter_lot`) and any head-count batch in the Weaner, Grower or Finisher stage is a current biological asset. `matureBioAsset` and `amortizeBioAsset` refuse it with the BBP's reason, and its OUTPUT line is accepted while it is pre-mature (credited to the pre-mature account as before). Other head-count herds keep the Mature step.
3. **Still open (the plan):** week-18 monthly fair value for these lots, separate WIP and inventory accounts, the gilt journal and the Transfer Order exit.

## 13 Nov 2026 — a registered batch shows what its animals are worth beside its own carrying value (Phase A2; Arun: "yes"; Rishi has not confirmed it)

**Why.** Costing runs and registrations are written with no batch (D8), so a registered batch's carrying value (`batch_bio_asset_state.nca_book_value`) counts capitalised feed and overhead only. On nf_devco BATCH-000001 showed 870.27 against 5,499.79 of animal book value, and BATCH-000003 showed 1,057.50 against a ledger-expected 0.
The reconciliation report calls those two batches "differing"; the animals' own books agreed with their ledgers (no cache drift).

**What.** `GET /batch/:id` returns `animals_book` ({ head, book_value }) for a batch of registered animals: the sum of its active animals' book values (the register cache, which the reconciliation shows equals the ledger). The batch screen shows it as "Animals' Book Value" above a note that the NCA figure beside it is capitalised cost only.
Nothing stored or posted changes: the NCA figure, the ledger and the GL are as they were.

**Proved** on the running API against MySQL: BATCH-000001 12 head 5,499.7947; BATCH-000002 4 head 1,410.00; BATCH-000003 5 head 1,057.50; each equal to `SUM(animal_register.book_value)` for the batch. Not looked at in the browser yet.

## 13 Nov 2026 — the class a selected gilt takes comes from her dam's and sire's lines (Phase B; Arun: "it depends on the dam and sire"; Rishi has not confirmed it)

Source: BBP-2 "Selection of Gilts for Breeding": the classification "shall be determined based on the mating line" (Z + Z Local GGP, Z + L Local GP, Z + Tempo Local Parent). Arun, 13 Nov: it depends on the dam and the sire.

1. **A line is a breed.** A new master, **Gilt Class Rules** (Master Data > Piggery; table `gilt_class_rule`, migration 0254, permission `MASTER_DATA / GILT_CLASS_RULE`), holds one row per pair: the dam's breeding line, the sire's breeding line and the item a gilt of those parents is registered as. The pair is read in order (Z dam with L sire is not L dam with Z sire). A company's own rule beats a tenant-wide one.
2. **Nothing is seeded.** The pairs and their items are the client's to enter. With no rule for a pair, selecting gilts behaves exactly as before.
3. **Which item a gilt gets** (`GiltSelectionService`): the item the user named on the selection; else the class her parents' lines give; else the litter's piglet item, as before. The litter list (`GET /piggery/gilt-selection/piglets`) now carries `gilt_class_item_id`. The item must be active, biological, female (or no gender) and have a costing method, or the rule is refused.
4. **The journal needed no change.** Registering a gilt already posts Dr her item's acquisition account / Cr 170400 (BIO_GILT_ACQUISITION), so choosing the item chooses the class's account.
5. **Open for the client, found while building:** the BBP gives Z + Z as **Local GGP**, but nf_devco has no Local GGP item (GP-Loc-F/M and P-Loc-F/M only), and BBP-1's list of ten animal categories has no GGP Local either. Z + Z cannot be mapped until the client confirms the item.

**Proved** on nf_devco after backups of nf_devco and nf_system, with the migration applied to both through `db-migrate-all-tenants`: a rule for Z-Line-Sow (dam) with Z-Line (sire) giving GP-LOC-F was created (a male item and a duplicate pair were refused), the litter of PIG-2024-0001 and PIG-2024-0019 then showed GP-LOC-F as its class, and after the rule was switched off it showed none. The test rule was then deleted.

## 13 Nov 2026 — a mature sow's feed goes to her litter; the weaner fair value calendar is a central setup (Finance questions 1 and 3; project owner's answers, awaiting Finance and Rishi)

1. **Sow feed (question 1): yes, it goes to the litter** (mating to the day before farrowing at birth, lactation at weaning; her amortisation stays out, as BBP-2 S.NO.3 and S.NO.6 say). This reverses the 21 Oct default (a sow past her costing start has her feed expensed and the litter opens at nil). Not built yet. Design: a reclass journal from the feed expense to the piglet account, leaving her own book value and amortisation untouched; see Phase F of `docs/superpowers/plans/2026-11-13-bbp-costing-alignment.md`.
2. **Fair value calendar (question 3): a central setup the user customises, not code.** It already exists as the biological item's Fair Value Rates (`item_fair_value_rate`: farm or every farm, from which week, expected weight, price per kg, effective date, costs to sell). Nothing is seeded; the client enters the figures. What is missing is the monthly run for weaner and grower lots (Phase C of the plan).

## 13 Nov 2026 — Phase F built: a mature sow's expensed feed and overhead are handed to her litter by a reclass (Finance question 1; awaiting Finance's confirmation)

Built to the 13 Nov answer (mating to farrowing, and lactation; her amortisation stays out). `LitterCostService.moveExpensed`, called from the farrowing's birth move and the weaning's (and the gilt selection's) lactation move.

1. **What is moved.** The sow's batch transactions of kind CONSUMPTION (feed) and OVERHEAD, dated on or after her costing start (before it they were capitalised and the ordinary move carries them), not reversed, inside the window: mating to the day before the farrowing at birth; farrowing to the weaning date at weaning. Less what the lot already holds for that window and kind.
2. **How.** A positive allocation row on the piglet lot, one per window and kind (new document types `LITTER_BIRTH_EXP_FEED`, `LITTER_BIRTH_EXP_OH`, `LITTER_COST_EXP_FEED`, `LITTER_COST_EXP_OH`, counted as COST_ALLOCATION), and a journal through the BIO_LITTER_BIRTH mapping: Dr the lot's account (170400) / Cr the expense account the cost was charged to (BIO_CONSUMPTION_MATURE debit, 610200, for feed; BIO_OVERHEAD_MATURE debit, 610300, for overhead). The sow's book value, her ledger and so her amortisation are untouched.
3. **Opt-in as the birth journal is:** without a BIO_LITTER_BIRTH mapping nothing is moved (the value would otherwise rise with no journal), and without a mapping for a kind's expense account that kind is not moved.
4. **The litter's cost per piglet** is the whole of what its lot was given (capitalised and expensed, birth and lactation) over the piglets; the gilt selection preview (`pending`) includes it.
5. **Not back-filled.** Litters already born and weaned (all 29 on nf_devco) are unchanged; the move happens at a new farrowing and weaning. Finance has still to confirm the window.

**Proved** by `pnpm nx run api:verify-sow-feed-to-litter` (rolls back, nothing kept) on nf_devco's newest litter, LOT-00055 of PIG-2024-0001 (costing start 2025-04-07; mating 3 Jun, farrowing 27 Sep, weaning 13 Nov 2026): the birth window held 135.28 of feed and 48.00 of overhead, the lactation window 8.17 of feed; the lot rose by exactly 191.45, each journal was Dr 170400 / Cr the matching expense account and balanced, the sow's ledger rows and book value did not move, asking again moved nothing, and cost per piglet came to 19.145 over 10 born alive. 14 of 14 checks passed; no journal or ledger row remained afterwards.

## 13 Nov 2026 — Phase C built: the monthly fair value of the weaner and grower lots, from the item's Fair Value Rates (project owner: a central setup the user customises; awaiting the client's figures)

Source: BBP-2 S.NO.6 (cost to week 17, fair value from week 18, monthly, per batch; fair value = expected weight x approved price per kg, adjustment = fair value less carrying value).

1. **The calendar is the lot's item's Fair Value Rates**, the setup that already exists on the item card (farm or every farm, from which week of age, expected weight, price per kg, effective date, costs to sell). The user edits it in Master Data; nothing is in code and nothing is seeded.
2. **The run** (`LotFairValueService`; `POST /batch/lot-fair-value/preview` changes nothing, `POST /batch/lot-fair-value/post` posts; body `{ period_key: 'YYYY-MM', batch_id? }`; a month must have ended to post). An eligible lot is an active head-count bio-asset batch that is a litter's piglet lot or in the Weaner, Grower or Finisher stage (`isCurrentBioLot`). Per lot: its age in weeks at the period end counted from the day the lot was made; the item's start age (birth plus its start weeks and days, the animals' rule) decides whether fair value has started; the rate comes from the same picker the animals use (the lot's farm beats every farm, then the highest age band reached, then the latest effective date); fair value = head x expected weight x price per kg, less costs to sell where given. A lot with no rate, no head, an item that is not a fair value item, or already revalued in the month is reported with its reason and left alone: never valued at nil.
3. **Posting** reuses the batch's own revaluation (`BatchService.recordFairValue`), so the journal, the ledger row and the carrying value agree. One revaluation per lot and month. **A change to that posting:** a pre-mature herd's revaluation now moves the herd's own account (a piglet lot's 170400, since the 11 Nov rule) as its sale already did; before it debited the mapping's pre-mature account whatever the herd was carried in.
4. **Found while building:** the demo's litter lots are made of the _Suckling Live Piglet (0-4 Wks)_ item, which has no costing terms, not of PIGLETS. A lot is valued by its own item, so for a company's weaners to be valued its lots' item needs fair value terms and rates (or the weaners must be moved into a batch of the PIGLETS item). Until then the run reports those lots as "not a fair value item". Which item the weaners should be is for the client.
5. **Not built:** a Finance screen for the run (it is API only), and a reversal of a lot's revaluation (a wrong one is corrected by another revaluation through the batch screen).

**Proved** by `pnpm nx run api:verify-lot-fair-value` (rolls back, nothing kept) on nf_devco, with the lots' item given terms and two TEST rates only inside the rehearsal (30 kg x 2.00, then 30 kg x 1.50 from October): 28 of 30 lots were revalued for September at head x 60 (the preview wrote nothing), a second September run revalued nothing, October took each lot down to head x 45 as a loss, every journal balanced, a gain was Dr 170400 / Cr the fair value account and a loss the reverse, and the lot account's net movement equalled the lots' carrying value movement. 12 of 12 checks passed. The live routes were also called read-only: a bad key and a month that has not ended were refused.

## 13 Nov 2026 — a lot's fair value gain and loss go to its item's own accounts (difference #3, first part; project owner's instruction)

The chart already had separate accounts for weaners and finishers (720100 FV Gain - Weaners, 820100 FV Loss - Weaners, 720500 / 820500 for finishers), and the PIGLETS and FINISHER items already named them on their cards, but the lot fair value run posted every gain and loss to the mapping's single 720900 "Fair Value Gain / Loss - Herd". `BatchService.recordFairValue` now takes the herd item's gain and loss accounts: a gain is Cr the item's gain account, a loss Dr the item's loss account (its gain account where it names no separate loss account), and the mapping's account only where the item names none. `LotFairValueService` passes the lot item's accounts. Proved by `verify-lot-fair-value` (rolled back): September's gain went Dr 170400 / Cr 720100, October's loss Dr 820100 / Cr 170400, nothing to 720900.

## 13 Nov 2026 — a weaner or grower lot's cost goes to WIP during the month and is recognised as inventory at month end, before fair value (difference #3; project owner's answer, awaiting Finance)

BBP-2 S.NO.6: "Eligible Consumption / Cost -> Post to WIP (for each Batch & Cost Centre) -> Recognize Weaner or Grower Inventory -> Determine Valuation Stage -> Run Fair Value". The chart had 160400 WIP Weaners, but nothing posted to it: a lot's feed went straight to 170400 (the 11 Nov rule). The owner chose: recognise at month end, before fair value.

1. **Opt-in mapping BIO_LOT_WIP** (debit: the WIP account; credit: the inventory it is recognised into when the lot has no account of its own). It is resolved with the lot's stage, so a Grower stage can name its own WIP account by a mapping row with that stage; the chart has no Grower accounts yet (for Finance). The GL Mapping screen offers Inventory Ledger types only, so `pnpm nx run api:db-enable-lot-wip-gl` (read-only / --verify / --apply) adds it, by default Dr 160400 / Cr 170400. **Applied to nf_devco on 13 Nov (GLMAP-055) at the owner's instruction, after a dump.**
2. **With it, a lot's capitalised feed and overhead debit WIP** (`lotWipAccount`, first in `BatchService.herdAssetAccount` for a current lot); the lot's carrying value rises as before.
3. **The monthly lot run recognises it first:** for every current lot, the WIP balance its own postings left (journals recorded against its batch number, to the period end) moves Dr the lot's account / Cr WIP; the carrying value does not change. Then the fair value runs. The preview shows each lot's WIP balance; running again recognises nothing.
4. **Known limit:** value that leaves a lot mid-month (a death, a sale, a head transfer) leaves its account while that month's feed is still in WIP; the month end puts the WIP into the lot's own account, so the totals are right after the run but the lot's account can be short until then, and WIP moved by a transfer is recognised into the source lot's account.

Proved by `pnpm nx run api:verify-lot-wip` (rolls back): 10 kg of feed on LIT-000028 dated 15 Oct cost 5.75, went Dr 160400, raised the lot's value by 5.75; the October preview showed 5.75 of WIP and posted nothing; the run posted Dr 170400 / Cr 160400 5.75, left WIP at nil and the lot's value unchanged; a second run recognised nothing (7 of 7 checks).

## 13 Nov 2026 — the slaughter Transfer Order is built, API first (Phase D; project owner's instruction; Rishi had deferred it on 20 Oct)

Source: BBP-1 S.10.1 (Transfer Order -> Slaughter -> Invoice). Tables `slaughter_transfer_order` and `slaughter_transfer_order_line` (migration 0255, applied to nf_devco and nf_system after dumps); `/api/v1/slaughter-transfer-order` (list, get, create, :id/confirm, :id/pod, :id/kill-sheet, :id/close, :id/cancel), permission PRODUCTION / SLAUGHTER_TRANSFER, farm-scoped. No screens yet.

1. **Draft:** one supplying farm per order (BBP: a separate TO per farm), HO approval reference mandatory, one line per batch per source house with head, average live weight and lot, a slap mark [FarmCode]-[BatchNo], numbered from a SLAUGHTER_TO series or STO-YYYY-NNNN. Each line's batch must be an active weaner, grower or finisher lot of that farm with the head asked for. **Refused while a medicine withdrawal is active** on the batch or on the lots its head came from (BBP hard block), at draft and again at dispatch.
2. **Dispatch (confirm):** each line's head leave their lot at its cost per head (`releaseHeadToAnimals`, ledger document SLAUGHTER_DISPATCH), posted Dr Inventory in Transit / Cr the lot's account.
3. **POD:** every line's DOA (a whole number up to the head sent); the DOA's value is written off Dr Mortality / Impairment Loss / Cr In Transit; the response flags DOA above 5% (BBP alert). **Not built:** the mortality record on the original batch the BBP asks for (the head already left it at dispatch; recording it there would count them twice) and the alert notification itself.
4. **Kill sheet:** each line's average carcass weight and price per kg; invoice = delivered x average carcass weight x price per kg; Dr Trade Receivables / Cr Pig Sales Revenue on the supplying farm's cost centre, and Dr Cost of Goods Sold / Cr In Transit for the delivered value, leaving In Transit at nil for the order. Then close.
5. **GL:** four opt-in mappings, BIO_SLAUGHTER_DISPATCH / _DOA / _SALE / _COGS; a dispatch is refused until all four exist. `pnpm nx run api:db-enable-slaughter-gl` adds them with the chart's accounts (170900/170400, 610400/170900, 120100/410100, 510100/170900). **Applied to nf_devco on 13 Nov (GLMAP-056 to 059) at the owner's instruction, after a dump.**
6. **Not built:** the CULLED_BREEDING_ASSET line (refused: a culled animal goes through the FA -> Inventory conversion, and putting it on a Transfer Order is a later step), vehicle and route masters, the kill sheet file attachment, the POD 24-hour alert, Business Central.

Proved by `pnpm nx run api:verify-slaughter-transfer` (rolls back): refusals for too many head, a culled line and an active withdrawal; a draft of 5 + 3 head from LIT-000001 and LIT-000002 on MUL100 with its slap marks; dispatch took exactly the lots' cost per head out (Dr 170900 / Cr 170400) with two ledger rows; a POD with one DOA wrote its value off to 610400 and raised the alert; the kill sheet invoiced 1,698.00 (4 x 80 x 3 + 3 x 82 x 3), Dr 120100 / Cr 410100, moved the delivered value to 510100 and left In Transit at nil; every journal balanced; steps out of order were refused (19 of 19 checks). Not exercised: a lot of another farm (the demo has none), and the farm cost centre (MUL100 has none set).

## 13 Nov 2026 — demo data for the BBP alignment work: the project seed plus chapter 23 (project owner: rebuild from scratch)

1. **How to rebuild:** `pnpm seed:project` (drops and rebuilds nf_master, nf_system and nf_devco), then `pnpm nx run api:db-bbp-alignment-demo` (chapter `23-bbp-alignment-demo`, on demand, resume-safe). The chapter switches on the opt-in mappings (BIO_LOT_WIP, BIO_SLAUGHTER_*), adds one Gilt Class Rule for the herd's own dam line x sire line (GP-LOC-F), gives the litter lots' item (Suckling Live Piglet) fair value terms from week 17 with the PIGLETS item's accounts and **DEMO** rates by age band (70 / 90 / 105 kg at weeks 17 / 21 / 25, 2.35 per kg), runs September, feeds two lots on 15 Oct (to WIP), runs October, and makes two slaughter Transfer Orders (DEMO-BBP-1 run to CLOSED with one DOA, DEMO-BBP-2 dispatched). All figures in it are demo figures, not the client's.
2. **The project checker now holds the Phase F rule.** `verify-project-full.ts` L1 / L2 expected the old rule (only capitalised cost reaches a litter), so the rebuild failed L1 for 28 litters. They now check: capitalised cost as before, plus the sow's expensed feed and overhead from mating to the day before farrowing (at birth) and from farrowing to weaning (at weaning), recomputed from her batch transactions; cost per piglet = all of it / weaned; only group A parity 1 litters carry capitalised cost, and every litter carries expensed cost. 33 of 33 pass.
3. **Limitation found while seeding (not fixed):** the lot run values a lot against its carrying value as it stands when the run is made, not as at the period end (the animal runs read the ledger as at the period end). Run lot months in date order, before later-dated postings reach the lots; a September run made after October's feed absorbs that feed. Making the lot run read its value as at the period end is the fix.
4. **Seen, not mine:** the rebuild's locale sync logs `[system] FAILED: insert into country_master` for the system tenant; the rebuild carries on and nf_devco is unaffected.

## 13 Nov 2026 — the slaughter Transfer Order has its screen (project owner's instruction)

**Livestock > Slaughter Transfer Orders** (`/livestock/slaughter`, `slaughter-transfer-panel.tsx`): a list with a status filter (Open / Closed / Cancelled / All), the order with its lines, and the next step as the one button: Dispatch, Record POD (a DOA for each line), Enter Kill Sheet (average carcass weight and price per line, with the invoice shown before saving), Close; a draft can be cancelled. The New Transfer Order form picks the farm, then lists that farm's weaner, grower and finisher lots with their head and value per head (`GET /slaughter-transfer-order/eligible-lots`), marks a lot still in a medicine withdrawal and refuses more head than a lot holds. The list and the order now carry the farm's code and name. English labels only (the other languages fall back to English).

Looked at in the browser on nf_devco as the company admin: the closed STO-2026-0001 with its two lines, DOA, carcass weights and amounts; a draft STO-2026-0003 made through the form (20 head refused for a 12-head lot, then 2 head) and cancelled, which posted nothing (it stays as a Cancelled order); the POD form of STO-2026-0002 opened and closed without saving. No console errors. `specs/slaughter-transfer-panel.spec.tsx` covers the filter, the POD and the kill sheet's invoice.

## 17 Nov 2026 — Kill Sheets implementation and GM Dashboard integration

1. **Architecture & Scope:** Multi-tenant isolated database per tenant. Within Tenant A, Company Alpha (Triple C Farm) and Company Beta (Beta Farm Group) operate distinct farms and batches within the same tenant database (`nf_killsheetita`). Tenant B operates with complete database isolation (`nf_killsheetitb`).
2. **Workbook Parsing & Reconciliation:** Real Colcom abattoir workbooks (Porta Farm Batch 3647102 and Multiplier Batch 3647106) parsed using SheetJS (`xlsx`). Product value is strictly reported product value, not sales revenue, profit, or Cost of Sales.
3. **Storage & Security:** Private filesystem storage (`apps/api/private-uploads/`) with tenant/company/farm-scoped authenticated download endpoints (`/api/v1/kill-sheets/:id/download/:fileType`). Sha512 duplicate file checking prevents double-importing workbooks.
4. **User Workflow:**
   - List view (`/batches/kill-sheets`) with search by farm, batch, report reference, ear tag, status filtering, and pagination.
   - Upload workflow (`/batches/kill-sheets/new`) with company -> farm -> batch cascade selectors, file dropzones, preview & reconciliation (`POST /kill-sheets/preview`), variance warnings, and transactional import confirmation (`POST /kill-sheets/:id/confirm`).
   - Detail view (`/batches/kill-sheets/[id]`) with KPI summary cards, paginated carcass records with search, product summary, and grade/sex/defect distributions.
5. **GM Dashboard Integration (Owner Decision, 17 Nov 2026):**
   - **No separate "Slaughter & Kill Sheets (Confirmed)" section** on the GM Dashboard (`/dashboard`, `/piggery/analytics/gm-dashboard`).
   - Instead, confirmed kill sheet data directly feeds the standard GM Dashboard missing metrics:
     - **Avg CDM (kg):** Populates Month & YTD on the top KPI card (`withBudget`), and each reporting farm's cell in the **Slaughter & Financial Performance** matrix table with status dots (target 88 kg).
     - **COS $/tonne (USD):** Populates Month & YTD sub-metrics on the **Cost of Sales** top KPI card (`cost_of_sales / (cold_mass_kg / 1000)`), and each farm's cell in the **Slaughter & Financial Performance** matrix table with status dots (target $1,650/tonne).
     - **Kg Meat Sold / Sow / Year:** Populates using confirmed kill sheet cold mass (`coldMassKg`) as meat sold in `kgSoldPerSowYear` for both per-farm and aggregate ('all') calculations.
     - **Operational Period Selection:** `farmsWithRecords` checks on-farm operational records (farrowings, weanings, disposals), ensuring the dashboard defaults to the latest complete operating period (`2026-10`) with full multi-farm data, while allowing selection of newer periods like `2026-11` where confirmed kill sheets supply actual slaughtered heads and Avg CDM.

## 24 Nov 2026 — Semen lot costing: the collection closes the boar's period; a lot moves at its own cost (ours, awaiting Rishi)

Two defects found in Phase 0 of the semen supply-chain plan (D2, D3 in `docs/superpowers/plans/2026-11-24-semen-supply-chain-master-plan.md`). Fixed, proved on the running API against nf_devco, data removed by tag. Not committed.

- **D2: the cause was the date, not QC.** `semenCostPeriod` took the boar's last lot _strictly before_ the collection date, so a second lot the same day (LOT-00055/56/57, PIG-2024-0016, all 2026-11-23) found no earlier lot and charged the whole period again. Whether QC held or failed the earlier lot never mattered: the query does not read `inventory_posted`. **Rule now (G7 read literally, "since his last collection"):** the collection itself closes his period. A lot recorded when he already has a lot on the same day, or a later one (back-dated entry), covers no period (`period_from`/`period_to` NULL) and carries no cost, since those costs are already on that lot. `semenCostPeriodOf` in `semen-cost.ts`. Proved: PIG-2024-0019 collected twice on 2026-11-23 → first lot 659.10 for 2025-09-14 to 2026-11-23, second lot NULL period, 0.00.
- **D3: a semen lot is shipped at its own cost.** The 8 Oct rule (cost follows the item's method, never the lot) priced a lot transfer from the item's oldest receipt: TR-000001 moved LOT-00057 at 47.93 from LOT-00053's receipt. A semen lot has its own cost, and a mating already issues from the lot's own receipt (`issueDoses`), so a transfer now does the same. A stock-transfer line whose lot is a `semen_batch` lot of that item is costed from the receipts at the From store carrying that lot (`costFromLot`, `lotCostLayers` in `lot-balance.ts`). If those receipts no longer hold the quantity (an older draw costed them away), it falls back to the ordinary order. Every other lot still follows the 8 Oct rule. Both shipment paths (`ship()` and `/shipment`) proved: 4 + 2 doses of a 65.91-a-dose lot went out at 65.91, applied to the lot's own receipt (10 → 4 remaining, equal to the lot quantity left), and were received at POR100 at the same rate, with GL equal to the ledger.
- **Not changed (needs the owner):** LOT-00055/56/57 still carry the double-counted 1,199.23, and LOT-00057's receipt still shows 4 remaining after TR-000001 drew LOT-00053's layer instead. Rewriting posted lots is the owner's call.

## 2 Dec 2026 — Parity and stage on every posting; P0 for the gilt; a parity ends on its weaning day (decided by Arun in session; awaiting Rishi / Finance)

The bio-asset ledger postings, their CSV and the inventory ledger now say which parity and which stage each posting belongs to. The rule replaces the 21 Oct windows of the Costing tab's Parity table (mating → weaning, with an "Outside a parity" row for the gilt days and the days from a weaning to the next service):

1. **Cost cycle, not herd count:** feed while she is pregnant with litter N is PN (the herd-count convention would call it P(N-1) until she farrows).
2. **P0 is the gilt,** a group of its own: from her registration (or her first posting, if earlier) to the day before her first service. A gilt never served stays P0. Kept apart from P1 because her purchase and rearing cost reaches the litters through amortisation already: putting it in P1 would count it twice and make P1 look several times dearer than later parities (PIG-2026-T02: P0 3,237.50, P1 1,214.30).
3. **P1 starts on her first mating date,** whether that service takes or not. **Every parity ends on its weaning day and the next starts the day after,** so the days from a weaning to the next service belong to the next parity and there is no gap. A failed service or an abortion does not change the number. A weaning counts only once its date has come. A sow who arrived with litters and has no service here yet is in her next parity (litters + 1).
4. **Stage** is the stage recorded for her on the posting date (her last move into a stage in `animal_movement_log` on or before it), not inferred from the parity dates.
5. **Where it shows:** the animal's Bio-Asset Ledger Postings (Parity and Stage columns, a parity filter), its CSV (Parity and Stage after Posting date), the Costing tab's Parity table (same windows, a P0 row instead of the outside row), and the inventory ledger: each animal's parity and stage in an entry's Animals section, and on the list and its Excel/CSV export the value the entry's animals share, `Mixed` when they differ, blank for an entry no animal took. Parity is a sow's: blank for a male.
6. **The CSV also changed:** the column of what the posting was (Acquisition, Consumption, Amortization) is headed `Transaction type`, on the card too (it said Entry type, which in the ledgers means Positive / Negative); the `Journal id` column (an internal key) is gone, `Journal entry` stays; Item and UOM are filled on capitalised feed rows (the ledger row keeps the consumed item in `bio_asset_item_id` and no unit); every figure is written to four places.

Code: `piggery/animal/animal-parity-expense.ts` (the rule, pure, with its spec), `animal-posting-context.ts` (the loader and the stage lookup). Proved on the running app against nf_devco: PIG-2026-T02's 315 postings split P0 / Quarantine 191 (3,237.50) and P1 / Insemination 124 (1,214.30), the same split MySQL gives by date; nothing written.

## 25 Nov 2026 — Feed requisition: send only on Sunday, after that day's posted stock count (Rishi)

**Decided.** A feed requisition is checked at one point, Submit for approval. It is sent only when the farm's today is a
Sunday (fixed; `physical_count_weekday` is not read) and each silo line's feed is in a **POSTED** stock count whose
`counted_at` is that same farm day. Store lines need no count. This replaces his earlier choices (blocking creation,
using the farm's configurable count day). Creating, editing and saving drafts work on any day. No midweek override.

**Approved exception (spec rule 4).** A count only has lines for silo and item pairs with ledger history, so: a pair with
history must be counted; a new item in a silo with other history needs that silo counted; a silo that never held feed
needs no count. Otherwise the first order of a new diet could never be sent.

**Reason.** Ordering follows a weekly cycle anchored to a verified count. Spec:
`docs/superpowers/specs/2026-11-25-feed-requisition-stock-count-sunday-gate-design.md`.

## 26 Nov 2026 — Rishi's five 25 Nov asks, live-verified against the running app

Posted through the API and clicked through the browser, not read from the code. All five tie to the 25 Nov commits.

1. **GM Dashboard clickable items (691e5dad, 5e46778f).** On `nf_ccc` (the only local tenant with GM Dashboard data —
   `nf_triplec` is masters-only), clicking the Pigs to Slaughter month figure navigated to
   `/batches/kill-sheets?status=IMPORTED&from=2026-09-27&to=2026-10-24`, matching the dashboard's own period. Clicking
   a Farrowing Rate figure in the Breeding & Farrowing matrix did not navigate — matches the commit's own "stage 2,
   not linked yet" for Farrowing Rate and the Weaner-Grower measures.
2. **Average animal age on the Animals Fed card (0609b132).** Grasmere Farm Norton → shed MUDSW 1-1 → silo MDSW1-S1
   showed "ANIMALS FED: 6 head, Average Age: 946 days", matching the `feed-forecast/silo-status` API's
   `averageAgeDays: 946.2`.
3. **Daily Need per Animal, new card (0609b132).** Same silo showed a separate "DAILY NEED PER ANIMAL: 2.5 kg" card,
   matching the API's `dailyNeedPerAnimalKg: 2.5`.
4. **Feed requisition Sunday gate (7c7b6db7).** Created a real draft requisition on `nf_devco` (farm POR100) and
   called `submit`: refused with "Feed requisitions can be sent only on Sunday. It is Thursday on this farm." and
   MySQL confirmed the requisition was left untouched (still DRAFT). The allowed path (submitting on an actual
   Sunday with a posted count) could not be tested — no farm's local day is Sunday today.
5. **Mill Consolidation column order (414ffe71).** On the new-consolidation review dialog, columns now run Silo →
   Item → Requested → Recommended → Mill approved KG → Adjustment reason → Mill Capacity → Priority No. → Notes,
   then the day-by-day columns. The saved sheet (`CONS-202644-001`) shows Requested KG beside Approved KG, followed
   by the reason and the release links (Transfer order, Loading sheet), with capacity, diet total and loading BIN
   last — both exactly as the commit describes.

**Found and fixed along the way, unrelated to the five asks:** 6 of 8 local tenant databases (`system`, `triplec`,
`tcdemo`, `portatestnavfarm`, `devco`, `frtest`) were silently 8-9 migrations behind main (stuck at 0257) from a
MySQL DDL-auto-commit-vs-transaction-rollback drift — several `ALTER`/`CREATE TABLE` statements had physically landed
while `__drizzle_migrations` never recorded them, which meant `requisition.breed_id` (yesterday's semen-requisition
migration, 0265) didn't exist locally and creating any requisition 500'd. Backed up all 6 databases, verified via
`information_schema` that the physically-applied schema matched each pending migration exactly, backfilled the
missing journal rows one at a time, and let the real migrator apply the genuinely-pending ones. All 8 local tenants
are now at migration 0266. Recipe and root cause: memory `navfarm-migration-drift-0258-0262-fixed`.

## 26 Nov 2026 — same five items re-verified against `nf_cccshow` (the "CCC Showcase" tenant)

Rishi pointed at `tenant.admin@cccshow.local` / `company.admin@cccshow.local` (password `12345678`) instead of
`nf_ccc`. One company "Triple C" (company_id intentionally the zero UUID, per the known signup pattern), 1,481
locations, 1,828 animal records, 3,062 head of live population across 75 active batches on 2 farms (Grasmere Farm
Norton, Porta Farm) — more activity than `nf_ccc` (894 head / 42 batches), and its GM Dashboard carries real figures
for the _current_ reporting period (2026-11, "2 of 2 farms reporting"), where `nf_ccc` was only complete through
October.

1. **GM Dashboard clickable items.** Clicking the Pigs to Slaughter month figure navigated to
   `/inventory/bio-asset-ledger?salesOnly=true&from=2026-10-25&to=2026-11-21`, a real, populated Assets Ledger (4
   SLAUGHTER DISPATCH entries) — same behaviour as on `nf_ccc`.
2. **Average animal age.** Grasmere Farm Norton → Weaner House → silo MWH1 (454 head) showed "ANIMALS FED: 454 head,
   Average Age: 77 days **(estimated)**" — this tenant's data happens to trigger the estimated-age fallback label,
   which `nf_ccc`'s data never did, so that path is now covered too.
3. **Daily Need per Animal.** Same silo: "DAILY NEED PER ANIMAL: 1.7 kg", matching the API's `dailyNeedPerAnimalKg`.
4. **Mill Consolidation column order.** Opened `CONS-202647-001` (status **Reviewed**, not yet finalized — a
   different lifecycle stage than the `CONS-202644-001` sheet checked on `nf_ccc`): same order, Requisition → Farm
   → Destination → Feed item → Requested KG → Approved KG → Adjustment reason. Did not click "Finalize
   consolidation" — that would have been a real state change outside the scope of a verification pass.

Nothing created or changed; test servers stopped afterward.

## 26 Nov 2026 — Task 9 run: full GM Dashboard quick-access verification

Plan `docs/superpowers/plans/2026-11-25-gm-dashboard-quick-access-stage-1.md`, Task 9 ("Verify in the running app")
had never actually been run — its checkboxes were all unticked even though Stage 1 shipped (691e5dad, 5e46778f).
Run in full on `nf_cccshow`, All Farms and GRASMERE FARM NORTON, Month and YTD, with every link enumerated through
the page's own accessibility tree rather than clicking blind, and a representative sample followed through to a
MySQL/page-data cross-check.

**Every link matched the plan's routing table exactly**, in both All Farms and farm-scoped view:

- `pigs_to_slaughter`, `cost_of_sales`, `gross_margin`, `gross_margin_pct` → Bio-Asset Ledger, `salesOnly=true`.
- `avg_cdm`, `cos_per_tonne` ("COS $/kg CDM"), `kg_sold_per_sow_year` → Kill Sheets, `status=IMPORTED`.
- `other_overheads` / `staff_overheads` → Journal, `accounts=4600` / `4610`.
- The six Stage 1 breeding measures (Total Born/Litter, Born Alive/Litter, Pre-wean Mortality, Avg Weaned/Sow, Avg
  Wean Weight, Total Litter Mass) → Farrowing Report. **Farrowing Rate and the whole Weaner–Grower matrix carry no
  link**, confirmed both in the accessibility tree (absent) and visually (not underlined, unlike the Stage 1 rows).
- Budget links drop `filter[period_code]` on YTD and add `filter[farm_name]` only once a farm is chosen, exactly as
  specified; the PBT progress chart's link (`/finance/profit-loss`) disappears entirely once a farm is chosen (it is
  All-Farms-only), while the chart itself still renders.
- Alerts: 13 live alerts enumerated via "View All" — every Stage 1 metric's alert is a link carrying the correct
  farm_id, route and params; the three Stage 2 alerts present (Farrowing Rate x2, Avg 70 Day Weight x2, FCE Grower)
  render identically (same chevron) but are plain text, confirmed in a screenshot, not links.

**Cross-checks against the data itself** (not just the API's own numbers):

- Pigs to Slaughter (580) = the Bio-Asset Ledger's own listed quantities (165+64+187+164). Cost of Sales (1,423) =
  its listed cost amounts (1,325.28+98.07+0+0). Same arithmetic held at farm scope (64+164=228 for Grasmere).
- Total Born/Litter (13.74) and Born Alive/Litter (12.94) for Grasmere matched the Farrowing Report's own Farm Total
  row exactly.
- A YTD Budget link for Grasmere's Pigs to Slaughter showed 5 separate period lines (159.8+164.9+170+175.1+180.2 =
  850.0) summing to the dashboard's own YTD Budget figure (850) — confirms the plan's own documented limit ("not
  one YTD total") is accurate, not a bug.
- **Review Focus 5 (Overheads on All Farms), measured, not assumed:** the unfiltered Journal (no farmId) for
  Other Overheads returned exactly 2 entries (7,200 + 5,040 = 12,240), identical to the dashboard's All-Farms total
  and to the sum of the two farms' own figures. No discrepancy in this dataset; a tenant with overhead postings on
  a cost centre outside the two farms would show one.

**One real finding for Rishi, not in the plan's "Limits" list:** the PBT progress chart's own figure (Revenue −
Cost of Sales − Other Overheads − Staff Overheads = 127,672.19 − 1,423.36 − 12,240 − 47,175 = **66,833.83**, matching
the dashboard's API response exactly) will **not** match the Net Income a user sees after clicking into the P&L
page it links to (**5,437,347.53** for the same date range), because the P&L page sums every GL account, including
a 5.4M Inventory Adjustment Gain and a 65.8K Inventory Adjustment Loss that have nothing to do with the dashboard's
PBT formula. Worth a line of context on the chart, or the user will think the numbers don't reconcile.

**Mobile (375px):** clean after the first paint settles — the very first render after resizing briefly showed the
sidebar overlapping content, but this resolved itself once the hamburger menu was used and was not reproducible as
a persistent bug; every card, the breeding matrix and a drill-link all worked correctly at that width on a retest.

**Not tested:** a farm-restricted user opening a link naming another farm's id (Review Focus 3) — no such user
existed on `nf_cccshow` and creating one was outside this pass's scope.

**Regression check (not a full suite run — only the files this plan touches):** `nx test web` on the 8
plan-specific spec files — 89/89 passed. `nx test api` on the 5 plan-specific spec files — 77/77 passed. Builds and
the full suite were not rerun.

Nothing changed in the app or the database; test servers stopped afterward.

## 30 Nov 2026 — Monthly Ops: per sow, Z-line, charts, filters (Rishi)

Rishi's list: "include total born & alive per sow percentage and numbers", "show as graphs & charts", "Z-line: separate;
Z-line + other lines: together", "filters for the report". He accepted these readings of it:

- **Per sow** = piglets of the litters farrowed in the month ÷ those litters (as R07 reads "per sow"), for total born
  and born alive; the piglet counts stay. **Born Alive %** = born alive ÷ total born.
- **Two views:** the Z-line alone, and All lines pooled. Pooled figures are computed from the pooled records, never
  averaged from the breeds'; each service is dated back by its own breed's gestation. No view per other breed except
  through the Line filter. **The Z-line is the breeds whose code or name starts "Z-Line"**; there is no master field.
- **All lines covers every pig sold and every death on the farm**, including breeds with no sows there, so it can be
  more than the sum of the breeds.
- **Charts** (a Table / Charts switch): lines for total born/sow, born alive/sow, born alive %, farrowing rate, avg wean
  weight, litter mass, kg sold/sow/year and CDM; bars for empty days, culls and standovers %; stacked bars for
  mortality by category and parity. Z-line and All lines are two series; the stacked two follow the chosen view.
- **Filters:** Year, Farm, Month From, Month To, Line (a breed). The Excel export is the view on screen.
- **Every accounting month of the year is listed**, each with its calendar year ("January 2027"); a month not yet
  started shows no figures. This replaces "up to today".

## 3 Dec 2026 — Swine Feeds are carried in 170100 Feed Inventory, bought and issued alike (Arun's instruction, in session; awaiting Finance)

Found while answering the manager's review of PIG-2026-T02's costing export. GLMAP-037 (made on the GL Mapping screen on 26 Nov) sent a POSITIVE
PURCHASE of ICAT-004 Swine Feeds to 170110 Feed Raw Material Inventory, while ICAT-004 had no row of its own for consumption, transfers or
variances, so those took the general rows and credited 170100 Feed Inventory. 170110 held 189,850.00 bought and never issued; 170100 held
11,855.25 net, relieved of feed it never received. Together they equalled the stock ledger (201,705.25); neither did alone.

1. **170100 is the feed account.** All nine ICAT-004 items are finished feeds (gestation mash, lactation diet, creep, grower, finisher), not raw
   material. When feed-mill raw materials (maize, soybean meal) are set up, they get their own category pointing at 170110.
2. **Applied on `nf_devco`** with `pnpm nx run api:db-fix-feed-inventory-account -- --keep 170100 --apply` (read-only by default, `--verify`
   rolls back; `--keep 170110` does the opposite by adding ICAT-004 rows). GLMAP-037's debit is now 170100. JE-001291 (GL_RECLASS,
   `RECLASS-ICAT-004-170110-170100`, dated 3 Dec 2026) moved 189,850.00 Dr 170100 / Cr 170110. No posted journal was edited, so a trial
   balance dated before 3 Dec still shows the split.
3. **Proof:** every feed posting type resolves to 170100 through `GlPostingService.resolveMapping`; 170100 = 201,705.25 = the stock ledger's
   ICAT-004 value; 170110 = 0; a second pass changed nothing. Read back from MySQL. Backup of the four tables touched:
   `backups/nf_devco-before-feed-account-fix-2026-12-03.sql`.

## 3 Dec 2026 — Test sow PIG-2026-T03 on GGP-IMP-F replaces PIG-2026-T02 for the costing review (Arun's choice, in session)

PIG-2026-T02 is a female registered on the male item GGP-IMP-M (the app has no way to change an animal's item, and does not check the
item's gender at registration). Rather than re-cost her history, Arun chose a new test animal. T02 is left as she is.

1. **`pnpm nx run api:db-seed-test-sow-ggp-imp-f`** (read-only / `--verify` / `--apply`) copies T02's life through the app's own services on
   GGP-IMP-F, in her own animal-wise batch: receipt GR-000019 (3,000, 1 Jan 2026), registration, 310 days of 2.5 kg gestation mash entered and
   posted day by day, Insemination and AI from LOT-00007 on 10 Jul, Farrowing on 7 Nov (10 born alive). T02's scheduler lines had been edited
   on the screen (feed with no end day, medication off, a "Morning Feed" line now generated as "Insemination Feed"); the script gives the new
   scheduler the same settings, by activity name, else by line type and item.
2. **Applied on `nf_devco`:** PIG-2026-T03, BATCH-000010, litter LOT-00009. Costing start 20 Aug 2026; 231 days capitalised (288.75, Dr 150100);
   79 expensed (98.75, Dr 610200); runs BCR-2026-00070/71/72 = 40.6997 / 105.1408 / 105.1408 (Dr 520100 / Cr 150110); the litter took 150.00
   (51.25 from her asset, 98.75 from expense), 15.00 a piglet; book value 2,986.5187. Every figure equals the hand calculation; read back from
   MySQL and on the animal card. Backup: `backups/nf_devco-before-test-sow-T03-2026-12-03.sql`.
3. **Seen on the way, not changed:** the costing scheduler made the August and September runs itself (SCHEDULED) but not October, which the
   script calculated (MANUAL); the AI mating posted a BIO_SEMEN_USE journal of 0.00 because LOT-00007 carries no cost.

## 3 Dec 2026 — A litter takes all of its sow's cost at the weaning, over the piglets weaned (Arun's decision, in session; approved by Rishi the same day; replaces the move at birth)

Arun: "when litters weaning then all sow cost goes to the weaned piglets", and, offered a company setting, "replace outright".

1. **Nothing moves at the farrowing.** `BreedingService.recordFarrowing` no longer calls the litter cost; the lot opens at nil, the farrowing record has
   no cost per piglet, and the message says the sow's cost moves at the weaning. `LitterCostService.allocateAtBirth` is gone.
2. **At the weaning `LitterCostService.allocate` moves both windows**, dated the weaning: the pregnancy window (the named mating, else 116 days
   before the farrowing, to the day before it; document types `LITTER_BIRTH_COST`, `LITTER_BIRTH_EXP_*`, as before) and the lactation window
   (farrowing to weaning; `LITTER_COST*`), capitalised (out of her asset and her batch's share) and expensed (reclass out of the expense account).
   Cost per piglet = all the lot was given / piglets weaned. The losses are recorded before it, so a piglet lost before the weaning is written off
   at nil and the weaned carry its share.
3. **A gilt picked before the weaning** (`GiltSelectionService.settleCost`, `pending`) takes the cost of both windows to that day over the head in
   the lot; the weaning moves the rest (each window and kind is moved once).
4. **Departs from BBP-2** ("accumulated WIP cost ... divided across the live piglets born") and from the 13 Nov answer (pregnancy at birth). For a
   mature sow, her expensed feed sits in 610200 until the weaning, so a farrowing and weaning in different months shift P&L between them.
5. **Existing litters:** LOT-00008 (T02) and LOT-00009 (T03), farrowed before the change, already hold their pregnancy cost; their weaning moves only
   what is left (no double move). Every other litter on `nf_devco` is weaned.
6. **Proof:** unit specs (358 pass in litter cost, breeding, gilt selection); `tsc --noEmit` clean; on `nf_devco`,
   `db-seed-test-sow-ggp-imp-f -- --verify --code PIG-2026-T04 --wean` built a sow through farrowing (no move, book value 3,037.7687, lot nil) and a
   weaning of 9 of 10 on 3 Dec (51.25 capitalised + 98.75 expensed moved, 16.6667 a piglet, book value 2,986.5187, the lost piglet at nil), rolled
   back (binary log position unchanged). The dev API bundle carries the change. `verify-costing-test` (L3-L5) and `verify-project-full` (L1, K5)
   expect the move at the weaning; they check rebuilt demo databases.
7. **Approved by Rishi (3 Dec 2026),** knowing it departs from BBP-2. The 2 Dec parity rule above was not part of this approval.
