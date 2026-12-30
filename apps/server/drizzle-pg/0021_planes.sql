CREATE TABLE "plan_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"plan_id" text NOT NULL,
	"numero" integer NOT NULL,
	"contenido" jsonb NOT NULL,
	"origen" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"nombre" text NOT NULL,
	"origen" text NOT NULL,
	"estado" text DEFAULT 'borrador' NOT NULL,
	"component_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"referencias" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"contenido" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"agent_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_versions" ADD CONSTRAINT "plan_versions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plan_versions_plan_numero_uq" ON "plan_versions" USING btree ("plan_id","numero");--> statement-breakpoint
CREATE INDEX "plans_project_idx" ON "plans" USING btree ("project_id","updated_at");