CREATE TABLE `artifact` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`visibility` text NOT NULL,
	`latest` integer NOT NULL,
	`ttl_seconds` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_artifact_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `artifact_version` (
	`artifact_id` text NOT NULL,
	`version` integer NOT NULL,
	`type` text NOT NULL,
	`note` text,
	`content` text NOT NULL,
	`bytes` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `artifact_version_pk` PRIMARY KEY(`artifact_id`, `version`),
	CONSTRAINT `fk_artifact_version_artifact_id_artifact_id_fk` FOREIGN KEY (`artifact_id`) REFERENCES `artifact`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `artifact_userId_idx` ON `artifact` (`user_id`);--> statement-breakpoint
CREATE INDEX `artifact_expiresAt_idx` ON `artifact` (`expires_at`);