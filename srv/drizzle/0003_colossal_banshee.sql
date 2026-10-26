PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_ports` (
	`id` text PRIMARY KEY NOT NULL,
	`number` text NOT NULL,
	`url` text NOT NULL,
	`sandbox` text,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`sandbox`) REFERENCES `sandboxes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_ports`("id", "number", "url", "sandbox", "createdAt") SELECT "id", "number", "url", "sandbox", "createdAt" FROM `ports`;--> statement-breakpoint
DROP TABLE `ports`;--> statement-breakpoint
ALTER TABLE `__new_ports` RENAME TO `ports`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `ports_url_unique` ON `ports` (`url`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_port_sandbox` ON `ports` (`number`,`sandbox`);--> statement-breakpoint
ALTER TABLE `sandboxes` ADD `expiresAt` integer;