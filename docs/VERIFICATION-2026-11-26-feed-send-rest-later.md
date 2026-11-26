# Live verification — Feed: send the rest later (26 Nov 2026)

Branch `feat/feed-send-rest-later`. Built `pnpm nx build api`; ran
`node --env-file-if-exists=.env dist/main.js` against local MySQL,
tenant `nf_cccshow`, as `tenant.admin@cccshow.local`.

`dist/main.js` contained `scheduleRest` (6 matches), `closeShort` (7
matches), `restDemand` (3 matches) and `uq_feed_loading_sheet_line_part`
(1 match). All three new routes mapped at startup:

```
GET  /api/v1/feed-requisition/consolidations/outstanding   (before :id)
POST /api/v1/feed-requisition/loading-sheets/:id/rest
POST /api/v1/feed-requisition/:id/close-short
```

Snapshot taken before any write: `mysqldump --set-gtid-purged=OFF
--single-transaction --routines --triggers --databases nf_cccshow`, plus
`CHECKSUM TABLE` of all 190 tables.

## Step 2–4: send the rest later (REQ-MUL100-2026-00002)

Set up: manual feed requisition, 3,000 KG FEED000010 to silo MDS-DS1 on
MUL100, approved in MySQL (the Sunday gate), consolidated, finalized
(`LOAD-REQ-MUL100-2026-00002-10000`, production date 2026-11-29), BIN
diet assignment added for FEED000010 at MUBIN-DRYSOW on 2026-11-29 (and
later 2026-11-30, for the rest part), released.

- **Ship 2,000, load, dispatch.** Part 1 → `DISPATCHED`, `outstanding_kg`
  1,000.
- **Receive 2,000.** `fulfilment_status` → `PARTIALLY_RECEIVED`. Part 1
  stayed `DISPATCHED` (not `RECEIVED`) until the whole line is received —
  matches the 26 Nov live-run finding that a loading sheet's status
  tracks the *transfer's* completion, not each partial receipt.
- **Shipment guard.** A further shipment attempt (1,000 KG, no open
  part) was refused 409: *"Every loading sheet for
  REQ-MUL100-2026-00002 has been dispatched. Send the rest from the
  Loading screen first."* `postShipment` was not reached.
- **Send the rest.** First attempt for 2026-11-30 was refused 400
  (`FEED000010 has no active mill BIN assignment on 2026-11-30`) —
  Review Focus #5, live. Added the assignment, retried: part 2
  `LOAD-REQ-MUL100-2026-00002-10000-2`, `DRAFT`, 1,000 KG, its own BIN.
- **`GET consolidations/outstanding`** showed the line: `sent_kg` 2,000,
  `outstanding_kg` 1,000, `open_part` naming part 2.
- **`GET feed-forecast/mill-compare?date=2026-11-30`** showed 1,000 KG
  of FEED000010 demand for that date, from the rest part alone.
- **Ship 1,000, load, dispatch, receive 1,000** (part 2). Both parts
  `RECEIVED`; `document_status` and `fulfilment_status` → `RECEIVED`.
  `GET consolidations/outstanding` now returns `[]`.
- **MILL_DISPATCH alert.** Not proven live: `nf_cccshow` has no
  `alert_rule` row for a dispatch event at all (checked directly in
  MySQL), so there was nothing to fire on either dispatch. Not a defect
  in this branch's code — the plan's own wording ("where the alert rule
  is configured") anticipated this.

## Step 5: Close (short)

The first attempt reused REQ-MUL100-2026-00002's silo pattern but hit an
unrelated, pre-existing capacity check (see **Found, not fixed**
below) and a sibling-shed rule, both on the demo tenant's already-heavy
stock. Re-ran on a line with enough headroom instead — same business
rules, different farm/silo/item:

- **REQ-POR100-2026-00003** (FEED000016, bulk, PG3 / MUBIN-GR1): shipped
  2,000 of 3,000 approved, received 2,000. Sent a further 1,000
  (`LOAD-…-10000-2`) and shipped it without receiving — `fulfilment_status`
  stayed `PARTIALLY_RECEIVED` with 1,000 "on the way". Close (short) was
  refused 400: *"1,000 KG is still on the way: receive it before
  closing."* — exactly Task 2's rule. Receiving that 1,000 completed the
  line in full (3,000/3,000), which made it no longer a *short* close
  (the gate also requires `PARTIALLY_RECEIVED`); this run proves the
  refusal, not the success path.
- **REQ-POR100-2026-00004** (FEED000010, PDSD-04 / MUBIN-DRYSOW): 3,000
  approved, shipped and received only 1,200 (nothing ever shipped for
  the other 1,800). `fulfilment_status` `PARTIALLY_RECEIVED`,
  `qty_shipped == qty_received` (nothing in transit). `POST
  :id/close-short {"reason":"Diet changed"}` succeeded: `document_status`
  and `fulfilment_status` → `RECEIVED`, `short_closed_at` set,
  `short_close_reason` "Diet changed", linked transfer TR-000039 →
  `RECEIVED` (the stock-transfer close path, read back from MySQL). The
  requisition's single loading sheet stayed `DISPATCHED` (correct: no
  `DRAFT`/`LOADED` part existed to cancel on this line).
- **The Calculation offering the silo/feed again:** not run live — the
  feed forecast/calculation step was out of scope for this verification
  pass and wasn't executed against PDSD-04. Deferred.

## Found, not fixed (reported per the handoff's standing instruction)

- **Mill Production Output cannot post** and **FEED000007 has no Diet
  No./BIN assignment** — both already known from the 26 Nov handoff;
  neither touched here.
- **New finding: a stock-transfer's silo-overfill check re-adds the
  transfer's full original line quantity on every shipment, not the
  remaining balance.** `StockTransferService.assertSiloDestination`
  (`stock-transfer.service.ts:824`) sums `line.quantity` for every line
  of the *transfer* (the original committed amount) as `incomingKg`,
  every time a shipment is posted against it — not `balance_to_ship`.
  Once a transfer has already had some of its quantity received, the
  already-arrived stock is counted twice: once in `onHandKg` (it's
  physically in the silo) and again in `incomingKg` (the check re-adds
  the whole original commitment). This blocked a second shipment on two
  of this run's test transfers purely because the destination silo
  already held close to its capacity — unrelated to anything this
  branch changed, but worth a look, since the Send-the-rest feature
  specifically creates second (and later) shipments against the same
  transfer, and a farm with an already-fuller silo could hit this.
  Not fixed on this branch, per the standing instruction to report
  these and leave them.

## Undo

Stopped the API server. Restored `nf_cccshow` from the pre-run
`mysqldump` (drop, recreate, reload). `CHECKSUM TABLE` of all 190 tables
after restore matched the pre-run checksums exactly (`diff` empty).
`__drizzle_migrations` count: 265, unchanged. None of this run's test
requisitions (`REQ-MUL100-2026-00002`, `REQ-POR100-2026-00001..00004`)
exist in the restored database.

---

# Re-verification after the final review fixes (26 Nov 2026, evening)

Commit `d78c9668` (review fixes) plus the Close (short) fix found here. Built
`pnpm nx build api`; `dist/main.js` contained `openPartPerLine` and
`latestPartDate`. Ran against local `nf_cccshow` as
`tenant.admin@cccshow.local`. Fresh snapshot first (the earlier one
predated nothing new, but this run's writes were its own): `mysqldump`
plus `CHECKSUM TABLE` of all 190 tables.

The 26 Nov run used single-line requisitions only. This one used a
**two-line** requisition: REQ-POR100-2026-00001, FEED000010, 3,000 KG to
PDSD-04 (line 10000) and 3,000 KG to PDSD-05 (line 20000), delivery
2026-11-27. (MUL100's MDS-DS2 had no room for the 3,000 KG bulk multiple.)
Approved in MySQL (the Sunday gate), consolidated at 3,000 per line
(CONS-202648-001), finalized (two part-1 sheets, production 2026-11-29),
BIN Diet Assignments posted for MUBIN-DRYSOW on 29 and 30 Nov (farm
header MUMILL; the BIN is scoped to the mill farm), released.

Release made **one transfer per line**: TR-000035 (line 10000) and
TR-000036 (line 20000).

| Check | Result |
|---|---|
| Ship 2,000 on line 20000 first | Linked to `LOAD-…-20000` only; line 10000's sheet untouched (`shipment_no` NULL). The old code took the lowest-`part_no` open sheet of the whole requisition, either line. |
| Load and dispatch line 20000's part 1, then ship its remaining 1,000 while line 10000 is still DRAFT | **409** "Every loading sheet for REQ-POR100-2026-00001 on this line (latest LOAD-…-20000) has been dispatched. Send the rest from the Loading screen first." The old requisition-wide check passed this. |
| Ship 3,000 on line 10000, load, dispatch | Linked to `LOAD-…-10000` (SH-2026-0036); dispatch accepted. |
| Receive 3,000 + 2,000 at POR100 | `PARTIALLY_RECEIVED`; both part-1 sheets `DISPATCHED`. |
| Send the rest on 2026-11-29, part 1's own day | **409** "The rest is produced after 2026-11-29, the day the last part was produced." |
| Send the rest on 2026-11-30 | Part 2 `LOAD-…-20000-2`, DRAFT, 1,000 KG. |
| `GET consolidations/outstanding` | One row, PDSD-05, sent 2,000, owed 1,000, open part 2, with `consolidation_line_id`. |
| `GET feed-forecast/mill-compare` | 29 Nov FEED000010 6,000 KG (both lines); 30 Nov 1,000 KG (the rest alone). No kilogram on two days. |
| Close (short), first attempt | **400 "Transfer Order cannot be closed — it is already POSTED."** New defect: `closeShort` closed only the first linked transfer (`limit(1)`), here the fully received TR-000035. Rolled back; nothing written. **Fixed:** it closes every linked transfer not already POSTED or CANCELLED (spec added). Rebuilt and retried. |
| Close (short), after the fix | Requisition `RECEIVED`/`RECEIVED`, `short_closed_at` set, reason saved; both part-1 sheets `RECEIVED`, part 2 `CANCELLED`; TR-000036 closed (`RECEIVED`), TR-000035 left `POSTED`; `audit_log` row `FEED_REQUISITION_CLOSED_SHORT`. |
| After close | `GET loading-sheets` owes 0 on every part, so Send the rest is not offered; `GET consolidations/outstanding` is `[]`; `POST …/rest` refused 409 "This requisition is closed." |
| `POST /stock-transfer/TR-000036/ship` and `/receive` | Both **400** "Stock Transfer TR-000036 belongs to requisition REQ-POR100-2026-00001; post its shipment and receipt from the requisition." |

Tests after the fix: feed-requisition + feed-forecast + stock-transfer,
57 suites, 963 passed; API typecheck clean outside `src/scripts/`.

**Undo.** API stopped. `nf_cccshow` dropped and reloaded from this run's
dump; `CHECKSUM TABLE` of all 190 tables matched (`diff` empty);
`__drizzle_migrations` 265; REQ-POR100-2026-00001 and the two BIN
assignments are gone.

**Still open (Rishi's call):** review issue 6 (a receipt with a variance
leaves `qty_shipped > qty_received`, so Close (short) refuses "still on the
way" for ever) and issue 7 (owed is computed from `kg_loaded`, the shipment
quantity is typed separately). Neither was exercised here.

---

# Close (short) counts an explained receipt shortfall as settled (26 Nov 2026, late)

Rishi's ruling on review issue 6: **count it as settled.** A transfer
line's latest receipt records `variance_qty` (what was still unreceived on
the line after it) and `variance_reason`. When that receipt gave a reason,
that much of the line's in-transit is settled, not "on the way"
(`settledShortfallKg`). Anything shipped after that receipt is still on
the way and still refuses the close. Close (short) then asks the transfer
close to write the settled shortfall off under the receipt's reason.

Live on `nf_cccshow` (restored from the same pre-run dump, which the
checksums showed the database still matched):

- REQ-POR100-2026-00001, one line, 3,000 KG FEED000010 to PDSD-04,
  TR-000035. Shipped 2,000 (SH-2026-0035), dispatched, received **1,950**
  with variance reason "Spillage in transit" (RC-2026-0035,
  `variance_qty` 50). `PARTIALLY_RECEIVED`, line 2,000 shipped / 1,950
  received.
- `POST :id/close-short {"reason":"Diet changed"}`: **"Feed requisition
  closed short."** (Before this change it was refused with "50 KG is still
  on the way".) Requisition `RECEIVED`/`RECEIVED`; loading sheet
  `RECEIVED`; TR-000035 `RECEIVED`; audit `FEED_REQUISITION_CLOSED_SHORT`.

**Found, not fixed: the shortfall's value is left in GL 1040.** The
transfer close wrote nothing off. `StockTransferService.close` reads
in-transit from `inventory_ledger` rows whose `document_no` is the
transfer no. (`getLedgerHistory`). Event shipments and receipts are filed
under their own SH-/RC- nos., so it finds no shipment, counts 0 in
transit, and its `writeOffInTransit` path never runs. Quantity is already
right: 2,000 left MUBIN-DRYSOW and 1,950 reached PDSD-04. Value is not:
Dr 1040 Inventory in Transit 704.80 on the shipment, Cr 687.18 on the
receipt, so **17.62 stays in 1040**. This is the same for any short
receipt with a variance on an event-posted transfer, and it predates this
branch. It also means the transfer close's own in-transit check is no
second lock for event-posted transfers; the requisition-level check is the
only one. Needs Rishi's call: either make `close()` read the event
shipment and receipt rows, or post the variance loss when the receipt
records it.

Tests: feed-requisition + feed-forecast + stock-transfer, 57 suites, 967
passed; API typecheck clean outside `src/scripts/`. **Undo:** API stopped,
`nf_cccshow` dropped and reloaded from the dump, all 190 checksums
matched, migrations 265.

---

# The transfer close counts event shipments (26 Nov 2026, late)

Rishi's ruling on the GL 1040 residue: **fix the transfer close.**
`StockTransferService.close` now also counts what event shipments still
hold In Transit: per shipment line, its quantity less the receipts
posted against it (`eventInTransit`). With no option it refuses, as it
always did for transfer-no. ledger rows. With `writeOffInTransit` it
receives the quantity into the destination at the value the shipment
still holds In Transit (`transferShipmentRemainingValue`) and writes the
same quantity out as `VARIANCE_NEGATIVE`. With `returnToSource` it
receives it back into the source. The rows are filed under the shipment
no. (`clearEventInTransit`). The existing Stock Transfer "resolve
in-transit discrepancy" dialog uses the same route, so it now works on
event-posted transfers too.

Live on `nf_cccshow` (restored from the same dump; the checksums showed
the database still matched it): REQ-POR100-2026-00001, TR-000035, shipped
2,000 (SH-2026-0035), received 1,950 with "Spillage in transit"
(RC-2026-0035), then Close (short) with "Diet changed":

| Ledger row | Qty | Amount | Where |
|---|---|---|---|
| SH-2026-0035 TRANSFER_SHIPMENT | −2,000 | −704.80 | MUBIN-DRYSOW |
| RC-2026-0035 TRANSFER_RECEIPT | 1,950 | 687.18 | PDSD-04 |
| SH-2026-0035 TRANSFER_RECEIPT (close) | 50 | 17.62 | PDSD-04 |
| SH-2026-0035 VARIANCE_NEGATIVE (close) | −50 | −17.62 | PDSD-04 |

GL: the close posted Dr 1010 / Cr 1040 17.62, then Dr 5070 Inventory
Adjustment Loss / Cr 1010 17.62. **1040 nets to 0.0000 for this
transfer.** TR-000035 `RECEIVED`, remark "Order closed with In-Transit
Write-Off (50 units): Diet changed (receipt shortfall: Spillage in
transit)". Requisition `RECEIVED`, closed short.

Tests: feed-requisition + feed-forecast + stock-transfer, 58 suites, 971
passed (new `stock-transfer.close-events.spec.ts`: refuse, write-off,
return, and nothing to clear); API typecheck clean outside
`src/scripts/`. **Undo:** API stopped, `nf_cccshow` reloaded from the
dump, all 190 checksums matched, migrations 265.

---

# What is owed comes from what was shipped (26 Nov 2026, late)

Rishi's ruling on review issue 7: **use the shipped quantity.**
`outstandingKg(approved, parts, shippedKg)` is now approved, less the
requisition line's `qty_shipped`, less what open parts with no shipment
yet are scheduled to carry. An open part that already carries a shipment
is in `qty_shipped`, so it is not counted twice. `kg_loaded` no longer
decides what is owed. The Loading screen (`decorate`), Send the rest
(`scheduleRest`) and Still owed (`outstanding()`, whose `sent_kg` is now
`qty_shipped`) all use it.

Live on `nf_cccshow` (same dump, checksums still matched first):
REQ-POR100-2026-00001, 3,000 KG FEED000010 to PDSD-04.

- Shipped **1,950** (SH-2026-0035), then recorded **2,000** loaded and
  dispatched. `qty_shipped` 1,950, `kg_loaded` 2,000.
- Loading screen owed **1,050**; Still owed `sent_kg` 1,950,
  `outstanding_kg` 1,050. (Before: 1,000, from `kg_loaded`.)
- Send the rest on 30 Nov: part 2 scheduled **1,050**.
- Shipped 1,050 (SH-2026-0036) while part 2 was still DRAFT: owed stayed
  **0**, so the shipment was not counted twice. Loaded and dispatched part
  2.
- Received 1,950 and then 1,050. The first needed a variance reason,
  because the existing receipt rule counts the whole line's shipped
  quantity, including the second shipment still on the road. Requisition
  `RECEIVED`/`RECEIVED`, 3,000 shipped and received, both parts
  `RECEIVED`, Still owed `[]`. With the old rule the mill would have sent
  only 1,000 more: 2,950 in all, left partly received.

Tests: feed-requisition + feed-forecast + stock-transfer, 58 suites, 974
passed; API typecheck clean outside `src/scripts/`. **Undo:** API
stopped, `nf_cccshow` reloaded from the dump, all 190 checksums matched,
migrations 265.

All final-review findings are now fixed or ruled on.
