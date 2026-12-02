-- Logistics Phase 6 (alerts; design 2 Dec 2026): logistics alerts share the feed_alert table, and a logistics alert
-- belongs to a company, not to a farm, so the farm becomes optional. Additive: existing rows keep their farm, nothing
-- is rewritten, and the foreign key to the location master stays.
ALTER TABLE `feed_alert` MODIFY `farm_id` varchar(36) NULL;
--> statement-breakpoint
CREATE INDEX `idx_feed_alert_company_status` ON `feed_alert` (`tenant_id`,`company_id`,`status`);
