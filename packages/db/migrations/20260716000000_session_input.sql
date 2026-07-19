-- Migration: 0002_session_input
-- CodePilot bridge-benchmark-gaps-v1 Task 1: durable prompt admission inbox
-- 创建 session_input 表 (用户/steer/queue 输入持久化, pending → promoted/dropped 状态机)
--
-- 注: 20260603141458_session_input_inbox.sql / 20260604172448_event_sourced_session_input.sql
-- 为 no-op marker (声称 schema 已在 20260127222353 建立但实际未建立)。
-- 本迁移实际创建 session_input 表, 补齐 schema 闭环。

CREATE TABLE IF NOT EXISTS `session_input` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`input_type` text NOT NULL,
	`content` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`promoted_at` integer,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_session_input_session_id` ON `session_input` (`session_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_session_input_status` ON `session_input` (`status`, `created_at`);
