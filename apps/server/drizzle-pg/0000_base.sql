CREATE TABLE "agent_state" (
	"agent_id" text PRIMARY KEY NOT NULL,
	"saludable" boolean DEFAULT false NOT NULL,
	"version" text,
	"modelos_detectados" jsonb,
	"ultimo_probe_at" bigint,
	"detalle" text
);
--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"tool" text NOT NULL,
	"payload_json" jsonb,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"solicitado_at" bigint DEFAULT 0 NOT NULL,
	"expira_at" bigint DEFAULT 0 NOT NULL,
	"decidido_at" bigint,
	"motivo" text
);
--> statement-breakpoint
CREATE TABLE "components" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"nombre" text NOT NULL,
	"tipo" text NOT NULL,
	"cwd" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "domains" (
	"id" text PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"color" text NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "domains_nombre_unique" UNIQUE("nombre")
);
--> statement-breakpoint
CREATE TABLE "policies" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text DEFAULT '' NOT NULL,
	"project_id" text DEFAULT '' NOT NULL,
	"auto_approve" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"domain_id" text NOT NULL,
	"nombre" text NOT NULL,
	"descripcion" text,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role_templates" (
	"id" text PRIMARY KEY NOT NULL,
	"rol" text NOT NULL,
	"plantilla" text NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "role_templates_rol_unique" UNIQUE("rol")
);
--> statement-breakpoint
CREATE TABLE "run_events" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"seq" integer NOT NULL,
	"ts" bigint NOT NULL,
	"tipo" text NOT NULL,
	"payload" jsonb
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"step_id" text,
	"agent_id" text NOT NULL,
	"session_ref" text,
	"cwd" text NOT NULL,
	"modelo" text NOT NULL,
	"esfuerzo" text,
	"estado" text DEFAULT 'corriendo' NOT NULL,
	"clave_serializacion" text NOT NULL,
	"pid" integer,
	"proc_started_at" bigint,
	"denegaciones" integer DEFAULT 0 NOT NULL,
	"git_base_ref" text,
	"started_at" bigint NOT NULL,
	"ended_at" bigint,
	"exit_code" integer,
	"costo_usd" double precision,
	"tokens_in" integer,
	"tokens_out" integer,
	"resumen" text,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "session_archive" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"session_ref" text NOT NULL,
	"archivado_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session_bindings" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"project_id" text NOT NULL,
	"session_ref" text NOT NULL,
	"cwd" text NOT NULL,
	"titulo" text,
	"activo" boolean DEFAULT true NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_steps" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"orden" integer NOT NULL,
	"agent_id" text NOT NULL,
	"rol" text NOT NULL,
	"modelo" text NOT NULL,
	"esfuerzo" text,
	"session_ref" text,
	"budget_usd" double precision,
	"fork" boolean DEFAULT false NOT NULL,
	"permisos" text,
	"estado" text DEFAULT 'pendiente' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"titulo" text NOT NULL,
	"descripcion" text DEFAULT '' NOT NULL,
	"prompt_mejorado" text,
	"estado" text DEFAULT 'backlog' NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"component_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enqueued_at" bigint,
	"relacion_id" text,
	"relacion_orden" integer,
	"programada_at" bigint,
	"archivada_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "components" ADD CONSTRAINT "components_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_events" ADD CONSTRAINT "run_events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_step_id_task_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."task_steps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_bindings" ADD CONSTRAINT "session_bindings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_steps" ADD CONSTRAINT "task_steps_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approvals_run_estado_idx" ON "approvals" USING btree ("run_id","estado");--> statement-breakpoint
CREATE UNIQUE INDEX "components_project_nombre_uq" ON "components" USING btree ("project_id","nombre");--> statement-breakpoint
CREATE UNIQUE INDEX "policies_scope_uq" ON "policies" USING btree ("agent_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_domain_nombre_uq" ON "projects" USING btree ("domain_id","nombre");--> statement-breakpoint
CREATE UNIQUE INDEX "run_events_run_seq_uq" ON "run_events" USING btree ("run_id","seq");--> statement-breakpoint
CREATE INDEX "runs_estado_idx" ON "runs" USING btree ("estado");--> statement-breakpoint
CREATE INDEX "runs_task_idx" ON "runs" USING btree ("task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "session_archive_agent_ref_uq" ON "session_archive" USING btree ("agent_id","session_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "session_bindings_activo_uq" ON "session_bindings" USING btree ("agent_id","project_id") WHERE "session_bindings"."activo" = true;--> statement-breakpoint
CREATE INDEX "session_bindings_project_idx" ON "session_bindings" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_steps_task_orden_uq" ON "task_steps" USING btree ("task_id","orden");--> statement-breakpoint
CREATE INDEX "tasks_project_estado_idx" ON "tasks" USING btree ("project_id","estado");--> statement-breakpoint
CREATE INDEX "tasks_enqueued_idx" ON "tasks" USING btree ("enqueued_at");--> statement-breakpoint
CREATE INDEX "tasks_relacion_idx" ON "tasks" USING btree ("relacion_id");--> statement-breakpoint
CREATE INDEX "tasks_archivada_idx" ON "tasks" USING btree ("archivada_at");