CREATE TABLE `session_archive` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`session_ref` text NOT NULL,
	`archivado_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_archive_agent_ref_uq` ON `session_archive` (`agent_id`,`session_ref`);