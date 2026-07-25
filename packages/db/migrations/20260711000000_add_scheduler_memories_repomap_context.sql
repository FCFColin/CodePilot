-- Migration: 0001_add_scheduler_memories_repomap_context
-- CodePilot Phase 2 (refactor-audit-v1): 将 4 张运行时表纳入 migration 闭环
-- 对应 spec: resolve-refactor-audit-v1-high-value-findings Task 2.3
--
-- 创建 4 张运行时表（IF NOT EXISTS，幂等）:
-- 1. scheduled_task  — 定时任务（cron/interval 触发，租约机制）
-- 2. repomap_cache   — 仓库地图缓存（符号 + PageRank 分数）
-- 3. context_history — 上下文历史（对话消息持久化）
-- 4. context_snapshot — 上下文快照（压缩基线 + 快照）
--
-- 同时为 memory 表补充索引（原 migration 20260127222353 未含）:
-- - idx_memory_scope_workspace: scope + workspace_root 复合索引
-- - idx_memory_key_unique: key 列唯一索引（支持 upsert ON CONFLICT）

CREATE TABLE IF NOT EXISTS `scheduled_task` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`cron` text NOT NULL,
	`expression` text,
	`task_prompt` text NOT NULL,
	`trigger_type` text NOT NULL,
	`created_at` text NOT NULL,
	`last_run` text,
	`next_run` text,
	`run_count` integer DEFAULT 0 NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`lease_seconds` integer DEFAULT 300 NOT NULL,
	`lease_until` text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_scheduled_task_enabled` ON `scheduled_task` (`enabled`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `repomap_cache` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`path` text NOT NULL,
	`mtime` text NOT NULL,
	`hash` text NOT NULL,
	`symbols` text NOT NULL,
	`pagerank_scores` text
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `context_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`timestamp` text NOT NULL,
	`compression_id` integer
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `context_snapshot` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`baseline` text NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` text NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_memory_scope_workspace` ON `memory` (`scope`, `workspace_root`);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_memory_key_unique` ON `memory` (`key`);
