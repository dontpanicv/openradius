CREATE TABLE `server_admission` (
	`server_id` text NOT NULL,
	`admission` text NOT NULL,
	CONSTRAINT `server_admission_pk` PRIMARY KEY(`server_id`, `admission`),
	CONSTRAINT `fk_server_admission_server_id_server_id_fk` FOREIGN KEY (`server_id`) REFERENCES `server`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `guest` (
	`id` text PRIMARY KEY,
	`hash` text NOT NULL UNIQUE,
	`host` text NOT NULL,
	`server_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_guest_server_id_server_id_fk` FOREIGN KEY (`server_id`) REFERENCES `server`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `guest_serverId_idx` ON `guest` (`server_id`);