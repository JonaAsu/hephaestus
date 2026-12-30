ALTER TABLE "task_steps" ADD COLUMN "instrucciones" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "revisar_cambios" boolean DEFAULT false NOT NULL;