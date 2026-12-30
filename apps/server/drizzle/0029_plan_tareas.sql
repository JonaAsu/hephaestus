ALTER TABLE `tasks` ADD `plan_id` text REFERENCES plans(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `plan_fase` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `plan_clave` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `plan_orden` integer;--> statement-breakpoint
CREATE INDEX `tasks_plan_idx` ON `tasks` (`plan_id`,`plan_orden`);