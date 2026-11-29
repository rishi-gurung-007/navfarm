-- 29 Nov 2026 (spec 2026-11-29-feed-daily-order-limit-design): the client's daily order limit — the KG a farm may order per proposed
-- delivery date, checked when a feed requisition is submitted or approved. Null on a company row means no limit; null on a farm row
-- means the company's. Additive: no row has a limit until one is set.
ALTER TABLE `feed_planning_setting` ADD `daily_order_limit_kg` decimal(14,2);
