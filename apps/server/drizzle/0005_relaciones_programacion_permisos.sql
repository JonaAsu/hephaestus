ALTER TABLE `task_steps` ADD `permisos` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `relacion_id` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `relacion_orden` integer;--> statement-breakpoint
ALTER TABLE `tasks` ADD `programada_at` integer;--> statement-breakpoint
CREATE INDEX `tasks_relacion_idx` ON `tasks` (`relacion_id`);