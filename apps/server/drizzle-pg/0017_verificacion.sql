ALTER TABLE "components" ADD COLUMN "verificacion" text;--> statement-breakpoint
ALTER TABLE "task_steps" ADD COLUMN "tipo" text DEFAULT 'agente' NOT NULL;--> statement-breakpoint
ALTER TABLE "task_steps" ADD COLUMN "correccion" text;--> statement-breakpoint
ALTER TABLE "task_steps" ADD COLUMN "vueltas" integer DEFAULT 0 NOT NULL;