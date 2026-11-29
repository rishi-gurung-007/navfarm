# Farrowing Report batch dialog — design

29 November 2026. Status: approved by Rishi, 29 November.

## Intent

The request: "quick access for all fields, or click batch code to view its data in the full dialog of that batch in
details like in few graphs and charts". Rishi chose the batch code dialog.

## Goals

- Clicking a batch code on the Farrowing Report opens a full dialog with that batch's figures, charts and sow records.
- The dialog's figures equal the clicked row: same farm, dates, parity and sow filters.

## Not included

- Quick access from individual figures.
- A dialog for the Farm Total row (it stays plain text).
- Changing how any report figure is calculated, or the table's columns, or the Excel export.
- The prior year's batch number (not shown, Rishi, 2 Nov).

## Approaches

1. **Batch code dialog — chosen by Rishi.** All of a batch's figures in one place.
2. The dialog plus every figure linking to its records. More work: each figure needs its own record view, and the Farm
   Total row needs one across all batches. Can be added to this dialog later.

## The dialog

Opens over the report with the shared `Dialog` (full presentation). Closing it leaves the report as it was.

Header: batch number; farm, batch status, and the filters the report was generated with (not any filter changed since).

1. **All figures.** One line for each report group, in the report's order: Actual, Target, Prior YR, Change, YoY %.
   Same text and colours as the row, from the same column definitions (`farrowing-report-columns.ts`). A column the
   report does not have for a group is left blank. The Prior YR Sows column is the Prior YR of Sows Served.
2. **Born per sow** — stacked bars, one per farrowing: born alive, born dead, mummified.
3. **Pre-weaning piglet deaths by week** — weekly bars and a running total. Weeks run Monday to Sunday. The deaths are
   the ones in Pre-Wean Mortality %: the litters farrowed in the dates, each up to its weaning (or all of them while
   nursing). The running total therefore equals that figure's numerator.
4. **Actual, Target and Prior YR** — one small chart each for Farrowing Rate %, Total Born per Sow, Born Alive,
   Pre-Wean Mortality %, Avg Weaning Weight and Wean per Sow (separate charts because the units differ). A target with
   only a lower or upper limit, or a band, is drawn at its average (or the single limit) and labelled with the same
   text the table shows. A missing value draws no bar and reads N/A.
5. **Sow records** — one line per sow and parity: sow code, parity, served, farrowed, total born, born alive, born
   dead, mummified, weaned date, piglets weaned, average weaning weight. A service or farrowing dated outside the report's
   dates stays blank (N/A). So a sow only served in the dates shows only the service, and a litter only weaned in the
   dates shows only the weaning. One exception, found while planning (after approval): a litter farrowed in the dates
   and weaned after them keeps its weaning, marked "outside dates", because the row's Avg Weaning Weight and Total
   Litter Mass include it. A sow served more than once for a parity shows every service date.

A chart with nothing to show says "No records" instead of empty axes.

**Open data entry** button: opens `/batches/entry?batchId=…`, shown only to users with `PRODUCTION / BATCH_ENTRY` view, and (found in the
live check) only for an active batch: from a link the Data Entry page opens active batches only.

## Data

New `GET /reports/farrowing/batch-detail`: the report's query with `batchId` required. Permission `REPORTS / FARROWING`
view and the same farm and company scope checks as the report. It returns the sow records and the weekly deaths, read
with the same queries the report uses (`periodData`) so the two cannot drift apart. The figures in sections 1 and 4
come from the row already on screen.

The dialog shows a spinner while loading. If loading fails, sections 1 and 4 still show and the others show the error.

## Rules

- The batch code looks clickable (accent colour, underline on hover) and works from the keyboard.
- New strings go in the `en` dictionary only.

## Verification

- Tests: the sow-record merge and the weekly death grouping (including the weaning cut-off and outside-date events),
  and the web column grouping used by section 1.
- In the running app, on a local tenant: for a batch with deaths and weanings, compare the dialog with the clicked row
  and with MySQL, with and without a parity or sow filter. Read-only; no test data is written.

## Left to the builder

Chart colours and sizes from the existing theme variables and the GM Dashboard's use of recharts; layout on narrow
screens.
