ALTER TABLE `task_steps` ADD `instrucciones` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `revisar_cambios` integer DEFAULT false NOT NULL;