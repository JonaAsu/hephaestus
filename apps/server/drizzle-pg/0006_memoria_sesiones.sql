CREATE TABLE "session_memory" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"session_ref" text NOT NULL,
	"project_id" text,
	"titulo" text,
	"cwd" text NOT NULL,
	"bitacora" text NOT NULL,
	"resumen" text,
	"mensajes_leidos" integer DEFAULT 0 NOT NULL,
	"cubre_hasta" bigint NOT NULL,
	"actualizada_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "session_memory" ADD CONSTRAINT "session_memory_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "session_memory_agent_ref_uq" ON "session_memory" USING btree ("agent_id","session_ref");--> statement-breakpoint
CREATE INDEX "session_memory_project_idx" ON "session_memory" USING btree ("project_id","actualizada_at");