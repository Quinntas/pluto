CREATE TABLE `bills` (
	`id` text PRIMARY KEY,
	`account_id` text NOT NULL,
	`due_date` text NOT NULL,
	`close_date` text,
	`total` integer NOT NULL,
	`minimum` integer
);
--> statement-breakpoint
ALTER TABLE `transactions` ADD `bill_id` text;