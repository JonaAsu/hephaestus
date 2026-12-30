CREATE TABLE `plan_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_id` text NOT NULL,
	`numero` integer NOT NULL,
	`contenido` text NOT NULL,
	`origen` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plan_versions_plan_numero_uq` ON `plan_versions` (`plan_id`,`numero`);--> statement-breakpoint
CREATE TABLE `plans` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`nombre` text NOT NULL,
	`origen` text NOT NULL,
	`estado` text DEFAULT 'borrador' NOT NULL,
	`component_ids` text DEFAULT '[]' NOT NULL,
	`referencias` text DEFAULT '[]' NOT NULL,
	`contenido` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`agent_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `plans_project_idx` ON `plans` (`project_id`,`updated_at`);