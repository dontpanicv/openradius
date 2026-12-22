CREATE TABLE `account` (
	`id` text PRIMARY KEY,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_account_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `installation` (
	`id` integer PRIMARY KEY,
	`organization` text NOT NULL,
	`organization_name` text NOT NULL,
	`secret` text NOT NULL,
	`owner` text,
	CONSTRAINT `fk_installation_owner_user_id_fk` FOREIGN KEY (`owner`) REFERENCES `user`(`id`)
);
--> statement-breakpoint
CREATE TABLE `passkey` (
	`id` text PRIMARY KEY,
	`name` text,
	`public_key` text NOT NULL,
	`user_id` text NOT NULL,
	`credential_id` text NOT NULL,
	`counter` integer NOT NULL,
	`device_type` text NOT NULL,
	`backed_up` integer NOT NULL,
	`transports` text,
	`created_at` integer,
	`aaguid` text,
	CONSTRAINT `fk_passkey_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL UNIQUE,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	CONSTRAINT `fk_session_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`email` text NOT NULL UNIQUE,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `server` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`user_id` text NOT NULL,
	`label` text NOT NULL UNIQUE,
	`handle` text NOT NULL UNIQUE,
	`name` text NOT NULL,
	`grant_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`seen_at` integer NOT NULL,
	CONSTRAINT `fk_server_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `server_user` (
	`server_id` text NOT NULL,
	`user_id` text NOT NULL,
	CONSTRAINT `server_user_pk` PRIMARY KEY(`server_id`, `user_id`),
	CONSTRAINT `fk_server_user_server_id_server_id_fk` FOREIGN KEY (`server_id`) REFERENCES `server`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `access_token` (
	`hash` text PRIMARY KEY,
	`refresh` text NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_access_token_refresh_refresh_token_hash_fk` FOREIGN KEY (`refresh`) REFERENCES `refresh_token`(`hash`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `grant` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`client_id` text NOT NULL,
	`scope` text NOT NULL,
	`created_at` integer NOT NULL,
	`seen_at` integer NOT NULL,
	CONSTRAINT `fk_grant_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `refresh_token` (
	`hash` text PRIMARY KEY,
	`grant_id` text NOT NULL,
	`parent` text,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_refresh_token_grant_id_grant_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `grant`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `view` (
	`hash` text PRIMARY KEY,
	`host` text NOT NULL,
	`server_id` text NOT NULL,
	`user_id` text NOT NULL,
	`session_id` text,
	`grant_id` text,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_view_server_id_server_id_fk` FOREIGN KEY (`server_id`) REFERENCES `server`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_view_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_view_session_id_session_id_fk` FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_view_grant_id_grant_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `grant`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `account_userId_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE INDEX `passkey_userId_idx` ON `passkey` (`user_id`);--> statement-breakpoint
CREATE INDEX `passkey_credentialID_idx` ON `passkey` (`credential_id`);--> statement-breakpoint
CREATE INDEX `session_userId_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);--> statement-breakpoint
CREATE INDEX `server_userId_idx` ON `server` (`user_id`);--> statement-breakpoint
CREATE INDEX `server_user_userId_idx` ON `server_user` (`user_id`);--> statement-breakpoint
CREATE INDEX `access_token_refresh_idx` ON `access_token` (`refresh`);--> statement-breakpoint
CREATE INDEX `grant_userId_idx` ON `grant` (`user_id`);--> statement-breakpoint
CREATE INDEX `refresh_token_grantId_idx` ON `refresh_token` (`grant_id`);--> statement-breakpoint
CREATE INDEX `refresh_token_parent_idx` ON `refresh_token` (`parent`);--> statement-breakpoint
CREATE INDEX `view_serverId_idx` ON `view` (`server_id`);--> statement-breakpoint
CREATE INDEX `view_userId_idx` ON `view` (`user_id`);--> statement-breakpoint
CREATE INDEX `view_sessionId_idx` ON `view` (`session_id`);--> statement-breakpoint
CREATE INDEX `view_grantId_idx` ON `view` (`grant_id`);