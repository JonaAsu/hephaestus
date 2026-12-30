ALTER TABLE `tasks` ADD `archivada_at` integer;--> statement-breakpoint
CREATE INDEX `tasks_archivada_idx` ON `tasks` (`archivada_at`);