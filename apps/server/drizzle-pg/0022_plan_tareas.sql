ALTER TABLE "tasks" ADD COLUMN "plan_id" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "plan_fase" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "plan_clave" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "plan_orden" integer;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_plan_idx" ON "tasks" USING btree ("plan_id","plan_orden");