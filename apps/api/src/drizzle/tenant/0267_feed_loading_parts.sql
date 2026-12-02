-- 26 Nov 2026 (plan 2026-11-26-feed-send-rest-later): the mill can send the rest of a feed requisition later. A consolidation line's loading
-- sheet becomes part 1, and each later send of what is still owed gets its own part (`feed_loading_sheet.part_no`), so a line is unique per
-- part, not once. The new index is created before the old one is dropped: the consolidation line's foreign key needs an index that starts
-- with the column. The requestor can close a partly received requisition short (`requisition.short_closed_*`). Additive: every existing
-- sheet is part 1 and no requisition is closed short.
ALTER TABLE `feed_loading_sheet` ADD `part_no` int DEFAULT 1 NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_feed_loading_sheet_line_part` ON `feed_loading_sheet` (`consolidation_line_id`,`part_no`);
--> statement-breakpoint
DROP INDEX `uq_feed_loading_sheet_consolidation_line` ON `feed_loading_sheet`;
--> statement-breakpoint
ALTER TABLE `requisition` ADD `short_closed_at` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `requisition` ADD `short_closed_by` varchar(36);
--> statement-breakpoint
ALTER TABLE `requisition` ADD `short_close_reason` varchar(500);
