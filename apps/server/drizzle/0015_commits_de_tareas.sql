CREATE TABLE `task_commits` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`raiz` text NOT NULL,
	`rama` text NOT NULL,
	`commit_sha` text NOT NULL,
	`archivos` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_commits_task_idx` ON `task_commits` (`task_id`,`created_at`);