ALTER TABLE "tasks" ADD COLUMN "repetir_cada_dias" integer;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "repetida" boolean DEFAULT false NOT NULL;