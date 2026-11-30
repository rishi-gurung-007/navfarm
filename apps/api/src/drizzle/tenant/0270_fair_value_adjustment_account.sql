-- 30 Nov 2026 (fair value review, gap B): BBP-2 S.NO.1 and S.NO.5 keep a local breeding animal's cost and its fair value adjustments in separate accounts
-- ("Fair Value G/L Accounts"; "historical/initial cost and current fair value shall be retained separately"). Until now a run debited a gain to the item's
-- acquisition cost account, mixing the two. `item_master.bio_fv_adjustment_gl_id` (kept in step with `gl_posting_group.fv_adjustment_gl_id`) names the
-- account a per-animal fair value run now posts to instead; `bio_costing_run.fv_asset_gl_id` records the account each fair value run actually posted to,
-- so an animal's exit clears exactly what sits in the adjustment account. Additive: nothing is filled in; an item that names no adjustment account
-- posts where it always has.
ALTER TABLE `item_master` ADD `bio_fv_adjustment_gl_id` varchar(36);
--> statement-breakpoint
ALTER TABLE `gl_posting_group` ADD `fv_adjustment_gl_id` varchar(36);
--> statement-breakpoint
ALTER TABLE `gl_posting_group` ADD CONSTRAINT `gl_pg_fv_adjustment_gl_fk` FOREIGN KEY (`fv_adjustment_gl_id`) REFERENCES `gl_account_master` (`gl_account_id`) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE `bio_costing_run` ADD `fv_asset_gl_id` varchar(36);
