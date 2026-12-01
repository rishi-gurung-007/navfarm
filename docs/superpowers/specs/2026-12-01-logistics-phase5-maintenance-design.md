# Logistics Phase 5: vehicle maintenance (design, 1 Dec 2026)

Status: **approved by Rishi, 1 Dec.** Branch `feat/logistics-phase5`.
Sources: *NAVFarm TDD: Logistics Module* items 1, 7, 9, 10 and 15; BBP-1 section on Vehicle tagging;
`docs/superpowers/plans/2026-11-02-logistics.md` Phase 5.

## Intent

A truck that is booked for repair, being repaired, or overdue for service must not be planned onto a trip, and what
the repair cost must reach the ledger through the same approval as trip costs.

## Goals

- Work orders: Scheduled, In progress, Completed, Cancelled, with workshop, dates, downtime and cost.
- Service due and overdue per truck, from Service Plans (km, days or both).
- Booked, running and overdue maintenance keeps a truck off trips; the Fleet Manager can override **overdue only**.
- Completed work with a cost raises one Expense Voucher, approved and posted like a trip voucher.

## Not in this phase

Alerts and reminders (Phase 6); the Maintenance Due report (Phase 7); spare-part stock; tyres; GPS; Business Central.

## Decided by Rishi (1 Dec)

- A returned trip adds the route distance to the odometer.
- Maintenance cost takes the same approval as trip costs.
- Due and overdue are **worked out when needed**, not stored and not by a daily job.
- Booked maintenance **blocks** the truck (it does not just warn).

## Approaches considered (due and overdue)

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Work it out from the plan and the last completed work order each time | Always matches the data; nothing raises work orders by itself |
| B | A daily job marks due services and creates work orders | Up to a day stale; a job that can fail; unwanted work orders |
| C | Store next due date and km per truck | Quick to list; wrong whenever a plan or odometer edit misses a recalculation |

## What you would see

```
Work Orders
WO-000004  VER-T01  Brake repair     Scheduled    08/12 - 09/12
WO-000003  VER-T02  10,000 km        In progress  from 01/12
WO-000002  VER-T01  Annual service   Completed    420.00  Voucher EXP000009  Waiting: Finance

Service status, VER-T01
10,000 km service   Due at 52,400 km    Now 52,950   Overdue 550 km (grace 500)
Annual service      Due 14/03/27                     OK

Find Vehicle
VER-T01  excluded: Maintenance WO-000004 booked 08/12 - 09/12.
VER-T02  excluded: In maintenance (WO-000003).
```

## Work orders

- Fields: truck, title, service plan (optional; none for a fault repair), workshop (supplier), planned start and
  end date, remarks. Numbered `WO-000001`, per company, like trips.
- **Scheduled**: editable. The truck's status does not change.
- **Start**: In progress, actual start stamped, truck status `IN_MAINTENANCE`. Refused while the truck has a trip
  In transit, Arrived or POD received, or another work order in progress.
- **Complete**: actual end stamped; completion date, odometer reading (optional), cost (zero or more) and remarks.
  Truck returns to `AVAILABLE`. A reading, when given, replaces the truck's odometer, even if lower (a correction).
  Completed work orders are locked.
- **Cancel**: from Scheduled or In progress, with a reason; an In progress one frees the truck.
- Downtime is actual start to actual end.
- An urgent repair is created and started straight away.

## Service due

- Every Service Plan that applies to a truck (by vehicle, or by vehicle type) is tracked on its own.
- Last service = the latest completed work order for that plan and truck.
- Next due: last km + interval km, and last date + interval days. Whichever comes first counts.
- **Overdue**: past due. **Excluded**: the odometer is beyond due km + grace km, or the trip's return date is beyond
  due date + grace days. Grace comes from the plan; blank grace days use Logistics Settings' Service Grace Days,
  blank grace km is zero.
- **Starting point**: "Record last service" saves a completed work order with the date and km and no cost. Until a
  truck has one for a plan, that plan shows "Not recorded" and does not exclude it.

## Keeping trucks off trips

| Situation | Result |
|---|---|
| Scheduled work order overlaps the trip (departure to expected return) | Excluded, naming the work order |
| Work order In progress, any dates | Excluded |
| Work order still open after its planned end date | Stays excluded until completed, cancelled or rescheduled |
| Booking or rescheduling onto dates with a live trip on that truck | Refused, naming the trip (a returned trip does not count) |
| Service excluded as above | Excluded; the Fleet Manager may override with a reason |

- The checks run at Find Vehicle, at Assign, **and again at Confirm**, including when a shipment confirms a Planned
  trip by itself. Confirm re-checks maintenance only; the other eligibility checks stay as they are today.
- **Override**: per trip and truck, with a reason, recorded on the trip with who and when. It covers overdue service
  only, never a booked or running work order. Assigning a different truck drops it.

## Odometer

- Moving a trip to Returned adds twice the route's distance (out and back) to the truck's odometer, once.
- No route, no distance or no odometer value on the truck: nothing is added.

## Cost, approval and posting

- Completing with a cost above zero raises one `EXP` voucher for the truck's **home farm**, status SUBMITTED,
  linked to the work order. Amount in the company base currency.
- Approval is Phase 4's: Finance; over 500, Head of Farm too; admins may give both; rejection needs a reason; the
  voucher can be corrected and resubmitted.
- Posting: debit the maintenance expense account, credit the paid-from account, cost centre of the home farm when it
  has one, dated the day of final approval.
- Completion with a cost is refused, with nothing changed, if the truck has no home farm, either account is not set,
  or the company has no base currency.
- The truck is usable again at completion, whatever the voucher's state.

## Permissions

- New `LOGISTICS / MAINTENANCE` (view, create, edit): work orders and service status.
- New `LOGISTICS / MAINTENANCE_OVERRIDE / approve`: the Fleet Manager's override. Granted to no role by default;
  tenant and company admins can override.
- Voucher approvals use Phase 4's two permissions.

## Data

Additive migration only; number taken after checking every branch journal. A work order table, the override fields
on the trip, and the voucher's link to a work order.

## My calls, for you to check

1. Out and back: the odometer gets twice the route distance.
2. One cost figure per work order, not cost lines.
3. The voucher belongs to the truck's home farm.
4. "Record last service" is how a starting point is entered (replaces my earlier "a new plan asks for it": one plan
   can cover several trucks, so the starting point is per truck).
5. A plan with no starting point does not exclude a truck.
6. Several plans on one truck are all tracked; a truck-specific plan does not replace a type plan.
7. "Due soon" shows within 500 km or 30 days of due.
8. There is no Fleet Manager role today; you assign the override permission to whichever role should have it.
9. Km exclusion uses the odometer as it is now; it does not add the km of the trip being planned.
10. A completed work order cannot be reopened or reversed. A wrong cost is corrected only while its voucher is
    rejected; after posting, Finance corrects it in the ledger.
11. Two scheduled work orders on one truck may overlap (two jobs in one visit).
12. "Record last service" cannot be dated in the future. If it has no km, the km side of that plan shows
    "Not recorded".

## Done when

Tests pass **and**, through the running app and read back from MySQL: a booked work order excludes a truck for its
dates only; a repair booked after planning stops Confirm; start and complete move the truck's status; a returned trip
adds to the odometer; an overdue truck is excluded and then overridden; one voucher under 500 and one over are
approved and posted. Evidence in `docs/VERIFICATION-<date>-logistics-phase5.md`.

## Left to the builder

Screen layout within the existing design system, endpoint names, table and column names, test structure, and how the
Phase 4 voucher approval is shared between trips and work orders.
