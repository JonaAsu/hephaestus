ALTER TABLE `components` ADD `verificacion` text;--> statement-breakpoint
ALTER TABLE `task_steps` ADD `tipo` text DEFAULT 'agente' NOT NULL;--> statement-breakpoint
ALTER TABLE `task_steps` ADD `correccion` text;--> statement-breakpoint
ALTER TABLE `task_steps` ADD `vueltas` integer DEFAULT 0 NOT NULL;