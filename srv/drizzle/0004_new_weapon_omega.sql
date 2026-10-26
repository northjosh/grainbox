PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_ports` (
	`id` text PRIMARY KEY NOT NULL,
	`number` text NOT NULL,
	`url` text NOT NULL,
	`sandbox` text,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`sandbox`) REFERENCES `sandboxes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_ports`("id", "number", "url", "sandbox", "createdAt") SELECT "id", "number", "url", "sandbox", CAST(strftime('%s', "createdAt") AS INTEGER) * 1000
  + CAST(substr(strftime('%f', "createdAt"), 4, 3) AS INTEGER)FROM `ports`;--> statement-breakpoint
DROP TABLE `ports`;--> statement-breakpoint
ALTER TABLE `__new_ports` RENAME TO `ports`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `ports_url_unique` ON `ports` (`url`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_port_sandbox` ON `ports` (`number`,`sandbox`);--> statement-breakpoint
CREATE TABLE `__new_sandboxes` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`msbName` text NOT NULL,
	`hostPort` integer NOT NULL,
	`guestPort` integer NOT NULL,
	`user` text NOT NULL,
	`memory` integer DEFAULT 512,
	`image` text,
	`distro` text,
	`status` text DEFAULT 'running',
	`cpu` integer DEFAULT 1,
	`createdAt` integer NOT NULL,
	`expiresAt` integer,
	`emephemeral` integer DEFAULT true,
	FOREIGN KEY (`user`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_sandboxes`("id", "name", "msbName", "hostPort", "guestPort", "user", "memory", "image", "distro", "status", "cpu", "createdAt", "expiresAt", "emephemeral") SELECT "id", "name", "msbName", "hostPort", "guestPort", "user", "memory", "image", "distro", "status", "cpu", CAST(strftime('%s', "createdAt") AS INTEGER) * 1000
  + CAST(substr(strftime('%f', "createdAt"), 4, 3) AS INTEGER), "expiresAt", "emephemeral" FROM `sandboxes`;--> statement-breakpoint
DROP TABLE `sandboxes`;--> statement-breakpoint
ALTER TABLE `__new_sandboxes` RENAME TO `sandboxes`;--> statement-breakpoint
CREATE UNIQUE INDEX `sandboxes_msbName_unique` ON `sandboxes` (`msbName`);--> statement-breakpoint
CREATE UNIQUE INDEX `sandboxes_hostPort_unique` ON `sandboxes` (`hostPort`);--> statement-breakpoint
CREATE UNIQUE INDEX `sandbox_name_idx` ON `sandboxes` (`name`);--> statement-breakpoint
CREATE TABLE `__new_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`sessionToken` text NOT NULL,
	`expiresAt` integer NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_sessions`("id", "userId", "sessionToken", "expiresAt", "createdAt") SELECT "id", "userId", "sessionToken", CAST(strftime('%s', "expiresAt") AS INTEGER) * 1000
  + CAST(substr(strftime('%f', "expiresAt"), 4, 3) AS INTEGER), CAST(strftime('%s', "createdAt") AS INTEGER) * 1000
  + CAST(substr(strftime('%f', "createdAt"), 4, 3) AS INTEGER) FROM `sessions`;--> statement-breakpoint
DROP TABLE `sessions`;--> statement-breakpoint
ALTER TABLE `__new_sessions` RENAME TO `sessions`;--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_sessionToken_unique` ON `sessions` (`sessionToken`);--> statement-breakpoint
CREATE TABLE `__new_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`msbName` text NOT NULL,
	`sandbox` text NOT NULL,
	`user` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`user`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_snapshots`("id", "name", "msbName", "sandbox", "user", "createdAt") SELECT "id", "name", "msbName", "sandbox", "user", CAST(strftime('%s', "createdAt") AS INTEGER) * 1000
  + CAST(substr(strftime('%f', "createdAt"), 4, 3) AS INTEGER) FROM `snapshots`;--> statement-breakpoint
DROP TABLE `snapshots`;--> statement-breakpoint
ALTER TABLE `__new_snapshots` RENAME TO `snapshots`;--> statement-breakpoint
CREATE UNIQUE INDEX `snapshot_name_idx` ON `snapshots` (`name`);--> statement-breakpoint
CREATE TABLE `__new_users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`role` text DEFAULT 'user',
	`password` text NOT NULL,
	`salt` text NOT NULL,
	`limit` integer,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_users`("id", "name", "email", "role", "password", "salt", "limit", "createdAt") SELECT "id", "name", "email", "role", "password", "salt", "limit", CAST(strftime('%s', "createdAt") AS INTEGER) * 1000
  + CAST(substr(strftime('%f', "createdAt"), 4, 3) AS INTEGER) FROM `users`;--> statement-breakpoint
DROP TABLE `users`;--> statement-breakpoint
ALTER TABLE `__new_users` RENAME TO `users`;--> statement-breakpoint
CREATE UNIQUE INDEX `email_idx` ON `users` (`email`);