# Live check — feed requisition daily order limit (29 November 2026)

Local `nf_cccshow`, farm MUL100, as `tenant.admin@cccshow.local`. Rishi approved
the tenant and test data. Sunday on the farm's calendar. Spec:
`docs/superpowers/specs/2026-11-29-feed-daily-order-limit-design.md`.

Only `nf_cccshow` was migrated (0267 → 0268; column `daily_order_limit_kg
decimal(14,2) NULL` read back). **Other local databases and the test server are
not migrated**, and this branch's API needs the column.

All lines were bulk feed into store MST1, so no stock count was needed. No
inventory ledger row was written.

## API, read back in MySQL

| Case | Result |
|------|--------|
| Company 10000; farm none / 9000 / cleared / 6000 | resolves 10000 / 9000 / 10000 / 6000 |
| Company save without the field | limit stays 10000 |
| Farm limit 0 | 400 |
| Submit 3000 (limit 6000, nothing ordered) | PENDING_APPROVAL; gate allowed |
| Draft saved raised to 6000 beside it (9000) | saved |
| Submit that draft, editing it to 9000 | 400 with message; stays DRAFT at 6000, no approval row |
| Edit to 3000 and submit (exactly 6000) | accepted |
| Limit lowered to 5000, approve | 400; requisition PENDING_APPROVAL, request PENDING |
| Limit restored, approve | APPROVED |
| Reject while over a lowered limit | REJECTED |
| 3000 more after that rejection (3000 approved) | accepted |
| Two 6000 submits at once, same date (two rounds) | one accepted, one 400, each round |
| An approval and a submit at once, same farm | both succeeded |

Counted KG per delivery date afterwards: 4 Dec 6000, 5 Dec 6000, 6 Dec 6000,
7 Dec 3000. None over 6000. The API log showed no errors.

## Browser

- Company feed planning shows the limit (10000); farm overrides show MUL100
  "Farm override: 6,000" and POR100 "Company default: 10,000".
- A blocked draft shows the reason and disables Submit. An unsaved quantity
  change enables it; the server refuses and the message appears.
- With the limit lowered, Approve on the Feed Forecast requisition shows the
  message and the order stays waiting.

## Not run

- The gate on a weekday (unit test only: today was Sunday).
- A submit racing a shipment or receipt posting. The sum takes no row locks
  (final review fix), shown by unit tests only.
- A silo line with a limit. The limit code does not read the destination type.
- Saving the two settings forms from the browser (saved through the API).

## Left in `nf_cccshow`

- The two `feed_planning_setting` rows made for the check were deleted; the
  table is empty again, as found.
- Migration 0268 stays.
- Test requisitions REQ-MUL100-2026-00002 to -00009 stay: 00002 and 00004
  approved, 00003 rejected, 00005 and 00008 draft, 00006, 00007 and 00009
  waiting for approval, with their approval requests, alerts and audit rows.
- Backup taken before the check:
  `.superpowers/sdd/2026-11-29-feed-daily-order-limit/nf_cccshow-before-live-check.sql`
  (git-ignored; taken after 0268, before any test data).
