CREATE TABLE `session_memory` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`session_ref` text NOT NULL,
	`project_id` text,
	`titulo` text,
	`cwd` text NOT NULL,
	`bitacora` text NOT NULL,
	`resumen` text,
	`mensajes_leidos` integer DEFAULT 0 NOT NULL,
	`cubre_hasta` integer NOT NULL,
	`actualizada_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_memory_agent_ref_uq` ON `session_memory` (`agent_id`,`session_ref`);--> statement-breakpoint
CREATE INDEX `session_memory_project_idx` ON `session_memory` (`project_id`,`actualizada_at`);