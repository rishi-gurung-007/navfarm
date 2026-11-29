# Feed requisition: daily order limit per farm — design

29 November 2026. A client rule, like the Sunday sending rule. Rishi chose
"block at submit and approval". Rishi approved this design.

## The rule

For each Proposed Delivery Date on a feed requisition:

**KG on this requisition for that date + KG already ordered by the same farm for
that date** must not exceed the farm's daily order limit. Exactly the limit is
allowed.

- **Day** = the line's Proposed Delivery Date. Counting by send day would act as
  a weekly cap, because requisitions are sent only on Sunday.
- **Quantity** = KG ordered (`requisition_line.quantity`), all items, bulk and
  bagged together.
- **Already ordered** = lines of the farm's other feed requisitions that have
  been sent and not refused: `PENDING_APPROVAL` and every later status.
  `DRAFT`, `AUTO_DRAFT`, `REJECTED`, `CANCELLED` and deleted rows do not count.
  A withdrawn requisition is a draft again and stops counting. A requisition
  closed short still counts what it ordered.
- Only the dates on the requisition being checked are tested.

## Where it is checked

- **Submit** (`FeedRequisitionService.submit`), after the line edits, so a
  refusal rolls them back.
- **Approval** (`decideFromApproval`, approve only). Rejecting is never blocked.
  A sent requisition is locked (`isEditableFeedRequisition`), so an approver
  cannot change its lines. **Correction, 29 November:** an earlier version said
  they could. The approval check catches a limit lowered or newly set after
  sending. Pending orders count, so after lowering a limit, approval of any of
  them is refused until enough are rejected or withdrawn.
- Creating, saving, auto-draft and drafts from a calculation are not blocked.
- Both checks take the farm row lock (`lockFarm`) before their transaction's
  first plain read, so two requisitions sent or approved at once cannot both
  pass. The sum itself locks no rows: a locking sum could deadlock with
  shipment or receipt posting (final review, 29 November).

A lowered limit applies at the next submit or approval. Requisitions already
approved are not rechecked, but they still count toward their date.

## Setting

"Daily order limit (KG)", stored as nullable `daily_order_limit_kg` on
`feed_planning_setting` (one additive migration; check the number against open
branches).

- Company value, in the company feed settings form.
- Optional farm override, in the farm overrides list beside truck target and
  bulk multiple. A blank farm value uses the company value.
- Both blank = no limit. This is the default, so nothing changes until someone
  sets a value.
- A value must be greater than zero. It need not be a whole number of
  compartments.
- Who may change it: the same people who may change feed settings today.

## What the user sees

- HTTP 400 naming each date over the limit: the limit, KG already ordered, KG on
  this requisition and the excess.
- The open requisition's existing submit gate
  (`GET /feed-requisition/:id/submit-gate`) also returns these reasons, on any
  weekday, and Submit is disabled. As with the Sunday rule, if unsaved changes
  could alter the answer (here also quantity or date), Submit stays enabled and
  the server decides.
- An approver sees the same message when approval is refused.
- New UI text goes in the English dictionary only.

## Approaches

- **A. Block at submit and approval (chosen).** Drafts stay free, as with the
  Sunday rule; the farm can then move dates or cut quantities. Approval is
  checked too, so a limit changed after sending still applies.
- **B. Also block every save.** Problems show earlier, but auto-drafts and
  drafts from a calculation would need extra handling when over the limit.
- Warning only was dropped: this is a client rule, like the Sunday one.

## Known gap

An old `PENDING_APPROVAL` row with no approval request is still editable and
still counts, so saving it is not checked. It cannot be approved without being
sent again, and sending it is checked.

## Not part of this

- Limiting the mill's approved quantity in a consolidation. It is stored apart
  from the farm's ordered quantity and does not change it.
- Splitting an over-limit order across dates automatically.
- Limits in bags or trucks, per item or per weekday, or an override for urgent
  orders.
- Common (non-feed) requisitions.

## Goals and anti-goals

Goal: no farm's sent orders for one delivery date go over its limit through
submit or approval. Failure would be: an approval that ignores the current
limit, a draft that cannot be saved, or a farm with no limit set behaving
differently from today.

## Verification

Tests: under, equal and over; two requisitions sharing a date; two dates on one
requisition; excluded statuses; farm override against company value; no limit;
a limit lowered between sending and approval. Then drive the running app and read MySQL. The
accepted submit path also needs the Sunday rule satisfied; today, 29 November,
is a Sunday, and no stock count or setting is created on a demo tenant without
Rishi's permission.
