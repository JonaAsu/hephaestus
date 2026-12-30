CREATE TABLE "project_maps" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"component_id" text NOT NULL,
	"commit" text,
	"archivos" integer DEFAULT 0 NOT NULL,
	"indice" text NOT NULL,
	"mapa" text NOT NULL,
	"generada_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_maps" ADD CONSTRAINT "project_maps_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_maps" ADD CONSTRAINT "project_maps_component_id_components_id_fk" FOREIGN KEY ("component_id") REFERENCES "public"."components"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_maps_component_uq" ON "project_maps" USING btree ("component_id");--> statement-breakpoint
CREATE INDEX "project_maps_project_idx" ON "project_maps" USING btree ("project_id");