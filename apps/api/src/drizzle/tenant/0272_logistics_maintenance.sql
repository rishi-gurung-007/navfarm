-- Logistics Phase 5 (vehicle maintenance; design 1 Dec 2026): the work order, the Fleet Manager's override of an
-- overdue service on a trip, and the work order an Expense Voucher belongs to. Additive: nothing is filled in and no
-- role is granted the new permissions. The work order's company is a foreign key, as on the other logistics tables;
-- its other references are checked in the services.
CREATE TABLE `logistics_work_order` (
  `work_order_id` varchar(36) NOT NULL,
  `tenant_id` varchar(36) NOT NULL,
  `company_id` varchar(36),
  `work_order_no` varchar(20) NOT NULL,
  `vehicle_id` varchar(36) NOT NULL,
  `plan_id` varchar(36),
  `title` varchar(150) NOT NULL,
  `workshop_supplier_id` varchar(36),
  `planned_start` date,
  `planned_end` date,
  `status` varchar(20) NOT NULL DEFAULT 'SCHEDULED',
  `started_at` datetime,
  `completed_at` datetime,
  `completion_date` date,
  `odometer_km` decimal(12,1),
  `cost` decimal(14,2),
  `remarks` varchar(500),
  `completion_remarks` varchar(500),
  `cancel_reason` varchar(500),
  `is_service_record` boolean NOT NULL DEFAULT false,
  `is_active` boolean NOT NULL DEFAULT true,
  `created_by` varchar(36),
  `updated_by` varchar(36),
  `created_at` timestamp NOT NULL DEFAULT (now()),
  `updated_at` timestamp NOT NULL DEFAULT (now()),
  `deleted_at` timestamp NULL,
  CONSTRAINT `logistics_work_order_work_order_id` PRIMARY KEY(`work_order_id`),
  CONSTRAINT `uq_logistics_work_order_no` UNIQUE(`tenant_id`,`company_id`,`work_order_no`)
);
--> statement-breakpoint
ALTER TABLE `logistics_work_order` ADD CONSTRAINT `logistics_work_order_company_fk` FOREIGN KEY (`company_id`) REFERENCES `company_master`(`company_id`) ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX `idx_logistics_work_order_vehicle` ON `logistics_work_order` (`tenant_id`,`vehicle_id`,`status`);
--> statement-breakpoint
ALTER TABLE `logistics_trip` ADD `service_override_vehicle_id` varchar(36) NULL;
--> statement-breakpoint
ALTER TABLE `logistics_trip` ADD `service_override_reason` varchar(500) NULL;
--> statement-breakpoint
ALTER TABLE `logistics_trip` ADD `service_override_by` varchar(36) NULL;
--> statement-breakpoint
ALTER TABLE `logistics_trip` ADD `service_override_at` datetime NULL;
--> statement-breakpoint
CREATE INDEX `idx_logistics_trip_vehicle` ON `logistics_trip` (`tenant_id`,`vehicle_id`,`status`);
--> statement-breakpoint
ALTER TABLE `expense_document` ADD `work_order_id` varchar(36) NULL;
--> statement-breakpoint
CREATE INDEX `idx_expense_document_work_order` ON `expense_document` (`tenant_id`,`work_order_id`);
