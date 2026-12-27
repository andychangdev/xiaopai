ALTER TABLE `settings` RENAME COLUMN "weekend_rate" TO "saturday_rate";--> statement-breakpoint
ALTER TABLE `settings` ADD `sunday_rate` integer DEFAULT 100 NOT NULL;--> statement-breakpoint
UPDATE `settings` SET `sunday_rate` = `saturday_rate`;