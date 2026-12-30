CREATE TABLE "task_commits" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"raiz" text NOT NULL,
	"rama" text NOT NULL,
	"commit_sha" text NOT NULL,
	"archivos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_commits" ADD CONSTRAINT "task_commits_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_commits_task_idx" ON "task_commits" USING btree ("task_id","created_at");