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
