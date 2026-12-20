CREATE TABLE `accounts` (
	`id` text PRIMARY KEY,
	`connection_id` text,
	`source` text NOT NULL,
	`name` text NOT NULL,
	`institution` text NOT NULL,
	`type` text NOT NULL,
	`last4` text,
	`balance` integer NOT NULL,
	`credit_limit` integer,
	`due_date` text,
	`owner` text NOT NULL,
	`hidden` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE `connections` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`last_sync_at` integer,
	`bank_updated_at` text,
	`consent_expires_at` text,
	`owner` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `deel_payments` (
	`id` text PRIMARY KEY,
	`date` text NOT NULL,
	`description` text NOT NULL,
	`currency` text NOT NULL,
	`gross` integer NOT NULL,
	`fee` integer NOT NULL,
	`received` integer
);
--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`month` text NOT NULL,
	`amount` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `goals` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`target` integer NOT NULL,
	`target_date` text NOT NULL,
	`saved` integer NOT NULL,
	`share` integer NOT NULL,
	`moves` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `holdings` (
	`id` text PRIMARY KEY,
	`connection_id` text,
	`source` text NOT NULL,
	`name` text NOT NULL,
	`institution` text NOT NULL,
	`type` text NOT NULL,
	`balance` integer NOT NULL,
	`cost` integer,
	`rate` real,
	`rate_type` text,
	`due_date` text,
	`owner` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `meta` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `recurring` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`amount` integer NOT NULL,
	`cadence` text NOT NULL,
	`next_date` text,
	`end_date` text,
	`category` text NOT NULL,
	`owner` text NOT NULL,
	`match` text NOT NULL,
	`status` text NOT NULL,
	`essential` integer NOT NULL,
	`note` text,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `rules` (
	`id` text PRIMARY KEY,
	`match` text NOT NULL,
	`category` text NOT NULL,
	`kind` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY,
	`created_at` integer NOT NULL,
	`last_seen` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY,
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`raw` text NOT NULL,
	`merchant` text NOT NULL,
	`category` text NOT NULL,
	`kind` text NOT NULL,
	`pending` integer DEFAULT false NOT NULL,
	`installment` text,
	`note` text,
	`edited` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE INDEX `transactions_date_idx` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `transactions_account_date_idx` ON `transactions` (`account_id`,`date`);