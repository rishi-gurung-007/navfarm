-- Logistics Phase 4 (trip costs, approval, close; design 1 Dec 2026): when a trip's costs were submitted and why they
-- differ from the estimate, and the trip an Expense Voucher belongs to. Additive: nothing is filled in.
ALTER TABLE `logistics_trip` ADD `costs_submitted_at` datetime NULL;
--> statement-breakpoint
ALTER TABLE `logistics_trip` ADD `cost_variance_reason` varchar(500) NULL;
--> statement-breakpoint
ALTER TABLE `expense_document` ADD `trip_id` varchar(36) NULL;
--> statement-breakpoint
CREATE INDEX `idx_expense_document_trip` ON `expense_document` (`tenant_id`,`trip_id`);
--> statement-breakpoint
-- Finance approves freight rates and trip vouchers: the Accountant role gets the grant where it has no row for it yet.
-- The Head of Farm grant goes to no role; the admin assigns it. Same grant as modules/core/role/default-role-seed.ts.
INSERT INTO `role_permissions` (`perm_id`, `role_id`, `module_code`, `resource`, `can_view`, `can_create`, `can_edit`, `can_delete`, `can_approve`, `can_export`, `can_print`)
SELECT UUID(), r.`role_id`, 'LOGISTICS', 'COST_APPROVAL', 1, 0, 0, 0, 1, 1, 1
FROM `role_master` r
WHERE r.`role_code` = 'ACCOUNTANT'
  AND NOT EXISTS (SELECT 1 FROM `role_permissions` p WHERE p.`role_id` = r.`role_id` AND p.`module_code` = 'LOGISTICS' AND p.`resource` = 'COST_APPROVAL');
