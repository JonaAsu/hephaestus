CREATE TABLE `agent_state` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`saludable` integer DEFAULT false NOT NULL,
	`version` text,
	`modelos_detectados` text,
	`ultimo_probe_at` integer,
	`detalle` text
);
--> statement-breakpoint
CREATE TABLE `approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`tool` text NOT NULL,
	`payload_json` text,
	`estado` text DEFAULT 'pendiente' NOT NULL,
	`decidido_at` integer,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `approvals_run_estado_idx` ON `approvals` (`run_id`,`estado`);--> statement-breakpoint
CREATE TABLE `components` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`nombre` text NOT NULL,
	`tipo` text NOT NULL,
	`cwd` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `components_project_nombre_uq` ON `components` (`project_id`,`nombre`);--> statement-breakpoint
CREATE TABLE `domains` (
	`id` text PRIMARY KEY NOT NULL,
	`nombre` text NOT NULL,
	`color` text NOT NULL,
	`orden` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `domains_nombre_unique` ON `domains` (`nombre`);--> statement-breakpoint
CREATE TABLE `policies` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text DEFAULT '' NOT NULL,
	`project_id` text DEFAULT '' NOT NULL,
	`auto_approve` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `policies_scope_uq` ON `policies` (`agent_id`,`project_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`domain_id` text NOT NULL,
	`nombre` text NOT NULL,
	`descripcion` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`domain_id`) REFERENCES `domains`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_domain_nombre_uq` ON `projects` (`domain_id`,`nombre`);--> statement-breakpoint
CREATE TABLE `role_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`rol` text NOT NULL,
	`plantilla` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `role_templates_rol_unique` ON `role_templates` (`rol`);--> statement-breakpoint
CREATE TABLE `run_events` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`seq` integer NOT NULL,
	`ts` integer NOT NULL,
	`tipo` text NOT NULL,
	`payload` text,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `run_events_run_seq_uq` ON `run_events` (`run_id`,`seq`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`step_id` text,
	`agent_id` text NOT NULL,
	`session_ref` text,
	`cwd` text NOT NULL,
	`modelo` text NOT NULL,
	`esfuerzo` text,
	`estado` text DEFAULT 'corriendo' NOT NULL,
	`clave_serializacion` text NOT NULL,
	`pid` integer,
	`proc_started_at` integer,
	`denegaciones` integer DEFAULT 0 NOT NULL,
	`git_base_ref` text,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`exit_code` integer,
	`costo_usd` real,
	`tokens_in` integer,
	`tokens_out` integer,
	`resumen` text,
	`error` text,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`step_id`) REFERENCES `task_steps`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `runs_estado_idx` ON `runs` (`estado`);--> statement-breakpoint
CREATE INDEX `runs_task_idx` ON `runs` (`task_id`);--> statement-breakpoint
CREATE TABLE `session_bindings` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`project_id` text NOT NULL,
	`session_ref` text NOT NULL,
	`cwd` text NOT NULL,
	`titulo` text,
	`activo` integer DEFAULT true NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_bindings_activo_uq` ON `session_bindings` (`agent_id`,`project_id`) WHERE "session_bindings"."activo" = 1;--> statement-breakpoint
CREATE INDEX `session_bindings_project_idx` ON `session_bindings` (`project_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `task_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`orden` integer NOT NULL,
	`agent_id` text NOT NULL,
	`rol` text NOT NULL,
	`modelo` text NOT NULL,
	`esfuerzo` text,
	`session_ref` text,
	`budget_usd` real,
	`estado` text DEFAULT 'pendiente' NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_steps_task_orden_uq` ON `task_steps` (`task_id`,`orden`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`titulo` text NOT NULL,
	`descripcion` text DEFAULT '' NOT NULL,
	`estado` text DEFAULT 'backlog' NOT NULL,
	`orden` integer DEFAULT 0 NOT NULL,
	`enqueued_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tasks_project_estado_idx` ON `tasks` (`project_id`,`estado`);--> statement-breakpoint
CREATE INDEX `tasks_enqueued_idx` ON `tasks` (`enqueued_at`);