CREATE TABLE `payslips` (
	`id` text PRIMARY KEY,
	`month` text NOT NULL,
	`kind` text NOT NULL,
	`employer` text NOT NULL,
	`gross` integer NOT NULL,
	`inss` integer NOT NULL,
	`irrf` integer NOT NULL,
	`other_deductions` integer NOT NULL,
	`net` integer NOT NULL,
	`advances` integer NOT NULL,
	`fgts` integer NOT NULL,
	`base_salary` integer NOT NULL,
	`owner` text NOT NULL
);
