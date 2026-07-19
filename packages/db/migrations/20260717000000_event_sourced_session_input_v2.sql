-- Migration: 20260717000000_event_sourced_session_input_v2
-- Task P1-15: 实现 Event-Sourced Session Input + Context Snapshot + Epoch Agent
--
-- 新增 2 张表（不修改现有 session 表 schema，AGENTS.md 约束）：
-- 1. session_input_event  — event-sourced 事件日志（user_input/tool_result/assistant_response/system）
-- 2. session_context_snapshot — epoch-based 上下文快照（避免每次重放全部事件）
--
-- 与现有表的关系：
-- - session_input: durable prompt admission inbox（pending → promoted/dropped 状态机）
--   session_input_event 是与之并行的真正 event-sourced 事件流，单 sequence + eventType。
-- - context_snapshot: 通用 context 管理快照（strategy 字段，text id，无 epoch）
--   session_context_snapshot 是 P1-15 引入的 epoch-based 上下文快照（integer id + epoch 字段）
--   命名加 session_ 前缀避免与现有表冲突。
--
-- 与 OpenCode session_input 表的差异：OpenCode 用 admitted_seq/promoted_seq 双 seq 状态机；
-- CodePilot 化简为单 sequence + eventType，配合 ContextEpochAgent 生成 snapshot。

CREATE TABLE IF NOT EXISTS `session_input_event` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`event_type` text NOT NULL,
	`payload` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_session_input_event_session_seq` ON `session_input_event` (`session_id`, `sequence`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_session_input_event_session_created` ON `session_input_event` (`session_id`, `created_at`);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `session_context_snapshot` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`epoch` integer NOT NULL,
	`messages` text DEFAULT '[]' NOT NULL,
	`token_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_session_context_snapshot_session_epoch` ON `session_context_snapshot` (`session_id`, `epoch`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_session_context_snapshot_session_created` ON `session_context_snapshot` (`session_id`, `created_at`);
