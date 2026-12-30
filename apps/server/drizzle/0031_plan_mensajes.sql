CREATE TABLE `plan_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_id` text NOT NULL,
	`autor` text NOT NULL,
	`texto` text NOT NULL,
	`estado` text NOT NULL,
	`cambios` text,
	`aviso` text,
	`version` integer,
	`agent_id` text,
	`modelo` text,
	`session_ref` text,
	`costo_usd` real,
	`facturacion` text,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `plan_messages_plan_idx` ON `plan_messages` (`plan_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `plans` ADD `modelo` text;