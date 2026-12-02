# Logistics Phase 4: trip costs, approval and close (design, 1 Dec 2026)

Status: **approved by Rishi, 1 Dec.** Corrected while planning (see Correction). Branch `feat/logistics-phase4`.

## Intent

Get what a trip really cost into NAVFarm's ledger, per farm, after the right people approve it, and lock the trip.
Sources: BBP-1 section 13.1 and its approval matrix; `docs/superpowers/plans/2026-11-02-logistics.md` Phase 4;
`docs/decisions.md` 12 Nov.

## Correction (found while planning)

The first draft said today's Expense Voucher only records and never reaches the ledger. That is out of date. The screen
called **Expense Voucher** (`/expenses/expense`) saves `expense_document` rows of type `EXPENSE`, numbered `EXP`, and
**posts a journal on save**. The record-only `EXPENSE_VOUCHER` type has no screen or route. So trip vouchers are
`EXPENSE` rows that wait for approval before posting, and appear on that same screen. Also: Logistics Settings has a
paid-from column that no screen or API can set, so this phase adds the field.

## Decided by Rishi

- An approved trip voucher **posts to NAVFarm's own ledger** (1 Dec). Business Central stays out.
- Over USD 500 takes **two approvals**: Finance, then Head of Farm (1 Dec).
- **Currency is the company's base currency only** (1 Dec), read from the company settings
  (`company_master.base_currency_id`, code and symbol from `currency_master`). No local currency and no conversion:
  rates, estimates, actual costs, vouchers and journals are all base-currency amounts, and screens show that
  currency's symbol, never a fixed one. Triple C's is USD.
- The USD 500 threshold is for logistics costs only; approval sits with whoever has the Finance permission (12 Nov).

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | One voucher per farm in Finance's existing `expense_document`; each voucher approved on its own | Follows the BBP (the voucher is what is approved). A trip can be part-posted for a while |
| B | One approval for the whole trip, which then posts all farm vouchers together | Simpler states, but the approval and the USD 500 test are no longer per voucher, as the BBP has them |
| C | A separate logistics voucher table and screen | Leaves manual vouchers untouched, but Finance gets a second place to look |

## Flow

1. **Freight rate approval.** A DRAFT rate is submitted (PENDING), then approved or rejected in Approvals. Only an
   APPROVED rate prices an estimate. A PENDING rate cannot be edited. Changing a value on an approved rate returns it to DRAFT (an unchanged save keeps it APPROVED); any save of a rejected rate returns it to DRAFT.
2. **Actual costs.** From IN_TRANSIT to RETURNED, users add cost lines to the trip: type (Freight, Fuel, Toll,
   Waiting, Loading, Other), amount above zero, remarks. Lines can be edited or removed until step 3.
3. **Submit for close** (trip must be RETURNED). The costs lock. Actual total is compared with the estimate; if it is
   over or under by more than the company's Cost Variance % (Logistics Settings, default 10), a written reason is
   required. No estimate means no variance check.
4. **Vouchers.** The actual total is split across destination farms by each trip line's load share, exact to the cent.
   One `EXP` voucher per farm, status SUBMITTED, linked to the trip. A farm whose share is 0.00 gets none.
5. **Approval.** Finance approves or rejects. For a voucher over 500 (base currency), Finance's approval raises a second request for
   Head of Farm; the voucher posts only after both. A non-admin cannot give both; tenant and company admins may.
6. **Posting.** Debit the freight expense account, credit the paid-from account (both from Logistics Settings), cost
   centre of the voucher's farm when the farm has one, dated the day of final approval. Voucher becomes POSTED.
7. **Rejection.** At either step, with a reason. The voucher's amount and remarks can be corrected and it is submitted
   again, starting from Finance. Other farms' vouchers are not affected.
8. **Close.** The trip becomes CLOSED when its last voucher posts. A trip with no actual costs closes at step 3.

The existing manual move from RETURNED to CLOSED is replaced by Submit for close.

## What you would see

```
Trip TRP-000012   RETURNED
Estimate $400.00    Actual $620.00    Variance +55%
Costs   Fuel 380.00 | Toll 40.00 | Freight 200.00          [Add cost]
Variance reason: [______________________________]    [Submit for close]

After submit
EXP000031  Porta      406.00  Waiting: Finance
EXP000032  Grasmere   214.00  Posted  JV-000...
```

Freight Rates gets a Submit for approval action. Approvals lists rate and voucher requests. Expense Vouchers lists
trip vouchers with their status; their trip link and farm cannot be edited there.

## Permissions

- `LOGISTICS / COST_APPROVAL / approve`: Finance. Granted to the Accountant role. Covers rates and vouchers, company
  wide: Finance requests are company-level, so the approver must not be restricted to particular farms.
- `LOGISTICS / HOF_APPROVAL / approve`: Head of Farm. Granted to no role by default; the admin assigns it. Limited to
  that user's farms.
- Tenant and company admins can decide either, and may give both approvals on one voucher; a non-admin cannot.
- The server enforces these in the approval handler, whatever the screen shows.

## Rules and refusals

- Submit for close is refused when costs exist and the freight expense or paid-from account is not set, or a
  destination farm cannot be worked out.
- Approval that would post is refused, with nothing written, if the journal rules refuse it (missing or inactive
  account).
- Expense Vouchers entered by hand behave as today: they post on save.
- Submit for close and freight rate approval are refused if the company has no base currency set.
- A voucher amount is stored negative (a payment), matching `expense_document`'s signed amount.

## Data

Additive migration only; number taken after checking every branch journal. Expected: `expense_document.trip_id`
(nullable) and indexes; on `logistics_trip`, the variance reason and when costs were submitted. Actual costs reuse
`logistics_trip_cost` with `is_estimate = false`. Two chained `approval_request` rows give the two steps, so the
approval engine keeps one decision per request.

## Not in this phase

Business Central, FA capitalisation, the 3-day escalation alert (Phase 6), maintenance (5), reports (7), HQ approval
for Colcom trips (parked in `stash@{0}`).

## My calls, for you to check

1. 500 is tested **per voucher** (per farm), not on the trip total.
2. The threshold is 500 **in the company's base currency**. For Triple C that is USD 500, as the BBP says.
3. The same Finance permission approves freight rates.
4. The six cost types above.
5. Posting date is the final approval date.
6. Head of Farm is limited to their own farms; Finance is company wide.

## Done when

Tests pass **and** a rate is approved, a trip is costed and closed through the running app with one voucher under 500
and one over, one rejection and resubmission, and the vouchers, approval requests, journals and journal lines are read
back from MySQL. Evidence in `docs/VERIFICATION-<date>-logistics-phase4.md`.

## Left to the builder

Screen layout detail within the existing design system, endpoint names, test structure, and how the approval handler
and farm scope are wired.
