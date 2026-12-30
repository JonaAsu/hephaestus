CREATE TABLE `project_maps` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`component_id` text NOT NULL,
	`commit` text,
	`archivos` integer DEFAULT 0 NOT NULL,
	`indice` text NOT NULL,
	`mapa` text NOT NULL,
	`generada_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`component_id`) REFERENCES `components`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_maps_component_uq` ON `project_maps` (`component_id`);--> statement-breakpoint
CREATE INDEX `project_maps_project_idx` ON `project_maps` (`project_id`);