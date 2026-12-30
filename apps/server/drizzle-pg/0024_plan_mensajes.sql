CREATE TABLE "plan_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"plan_id" text NOT NULL,
	"autor" text NOT NULL,
	"texto" text NOT NULL,
	"estado" text NOT NULL,
	"cambios" text,
	"aviso" text,
	"version" integer,
	"agent_id" text,
	"modelo" text,
	"session_ref" text,
	"costo_usd" double precision,
	"facturacion" text,
	"created_at" bigint NOT NULL,
	"ended_at" bigint
);
--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "modelo" text;--> statement-breakpoint
ALTER TABLE "plan_messages" ADD CONSTRAINT "plan_messages_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_messages_plan_idx" ON "plan_messages" USING btree ("plan_id","created_at");