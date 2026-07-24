CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`details` text DEFAULT '{}' NOT NULL,
	`result` text,
	`error` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_audit_log_type` ON `audit_log` (`type`);--> statement-breakpoint
CREATE INDEX `idx_audit_log_level` ON `audit_log` (`level`);--> statement-breakpoint
CREATE INDEX `idx_audit_log_created` ON `audit_log` (`created_at`);--> statement-breakpoint
CREATE TABLE `auth_permission` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`scope` text NOT NULL,
	`granted` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_auth_permission_provider_scope` ON `auth_permission` (`provider`,`scope`);--> statement-breakpoint
CREATE TABLE `auth_token` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`token_type` text NOT NULL,
	`access_token` text NOT NULL,
	`refresh_token` text,
	`expires_at` integer,
	`scope` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_auth_token_provider` ON `auth_token` (`provider`);--> statement-breakpoint
CREATE TABLE `config` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`category` text DEFAULT 'general' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `config_override` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`scope` text DEFAULT 'user' NOT NULL,
	`workspace_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_config_override_key_scope` ON `config_override` (`key`,`scope`);--> statement-breakpoint
CREATE TABLE `context_history` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`action` text NOT NULL,
	`token_count` integer DEFAULT 0 NOT NULL,
	`details` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_context_history_session` ON `context_history` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_context_history_created` ON `context_history` (`created_at`);--> statement-breakpoint
CREATE TABLE `context_snapshot` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`messages` text DEFAULT '[]' NOT NULL,
	`token_count` integer DEFAULT 0 NOT NULL,
	`strategy` text DEFAULT 'none' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_context_snapshot_session` ON `context_snapshot` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_context_snapshot_created` ON `context_snapshot` (`created_at`);--> statement-breakpoint
CREATE TABLE `event` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text,
	`type` text NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_event_session` ON `event` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_event_type` ON `event` (`type`);--> statement-breakpoint
CREATE INDEX `idx_event_created` ON `event` (`created_at`);--> statement-breakpoint
CREATE TABLE `knowledge_base` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`workspace_root` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `knowledge_doc` (
	`id` text PRIMARY KEY NOT NULL,
	`base_id` text NOT NULL,
	`path` text NOT NULL,
	`content` text NOT NULL,
	`embedding` text,
	`metadata` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`base_id`) REFERENCES `knowledge_base`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_knowledge_doc_base` ON `knowledge_doc` (`base_id`);--> statement-breakpoint
CREATE TABLE `memory` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL UNIQUE,
	`content` text NOT NULL,
	`scope` text DEFAULT 'general' NOT NULL,
	`workspace_root` text,
	`schema_version` integer DEFAULT 1 NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_memory_scope` ON `memory` (`scope`);--> statement-breakpoint
CREATE INDEX `idx_memory_workspace` ON `memory` (`workspace_root`);--> statement-breakpoint
CREATE TABLE `memory_chunk` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`memory_id` integer NOT NULL,
	`content` text NOT NULL,
	`embedding` text,
	`seq` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`memory_id`) REFERENCES `memory`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_memory_chunk_memory` ON `memory_chunk` (`memory_id`);--> statement-breakpoint
CREATE TABLE `provider` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`base_url` text,
	`api_key` text,
	`enabled` integer DEFAULT true NOT NULL,
	`config` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_provider_name` ON `provider` (`name`);--> statement-breakpoint
CREATE INDEX `idx_provider_type` ON `provider` (`type`);--> statement-breakpoint
CREATE TABLE `provider_model` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_id` text NOT NULL,
	`model_id` text NOT NULL,
	`display_name` text,
	`pricing_input` real DEFAULT 0 NOT NULL,
	`pricing_output` real DEFAULT 0 NOT NULL,
	`pricing_cache_read` real DEFAULT 0 NOT NULL,
	`pricing_cache_write` real DEFAULT 0 NOT NULL,
	`capabilities` text DEFAULT '{}' NOT NULL,
	`aliases` text DEFAULT '[]' NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`provider_id`) REFERENCES `provider`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_provider_model_provider` ON `provider_model` (`provider_id`);--> statement-breakpoint
CREATE INDEX `idx_provider_model_model` ON `provider_model` (`model_id`);--> statement-breakpoint
CREATE TABLE `repomap_cache` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_root` text NOT NULL,
	`file_path` text NOT NULL,
	`symbols` text DEFAULT '[]' NOT NULL,
	`hash` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_repomap_cache_workspace` ON `repomap_cache` (`workspace_root`);--> statement-breakpoint
CREATE INDEX `idx_repomap_cache_file` ON `repomap_cache` (`file_path`);--> statement-breakpoint
CREATE TABLE `saved_permission` (
	`id` text PRIMARY KEY NOT NULL,
	`action` text NOT NULL,
	`resource` text NOT NULL,
	`effect` text NOT NULL,
	`source` text DEFAULT 'prompt' NOT NULL,
	`workspace_id` text,
	`agent_id` text,
	`metadata` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_saved_permission_action` ON `saved_permission` (`action`);--> statement-breakpoint
CREATE INDEX `idx_saved_permission_resource` ON `saved_permission` (`resource`);--> statement-breakpoint
CREATE INDEX `idx_saved_permission_workspace` ON `saved_permission` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `scheduled_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`trigger_type` text NOT NULL,
	`trigger_config` text DEFAULT '{}' NOT NULL,
	`action_type` text NOT NULL,
	`action_config` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`last_run_at` integer,
	`next_run_at` integer,
	`run_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_scheduled_tasks_enabled` ON `scheduled_tasks` (`enabled`);--> statement-breakpoint
CREATE INDEX `idx_scheduled_tasks_next_run` ON `scheduled_tasks` (`next_run_at`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`workspace_id` text,
	`provider` text DEFAULT '' NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`tokens_input` integer DEFAULT 0 NOT NULL,
	`tokens_output` integer DEFAULT 0 NOT NULL,
	`tokens_reasoning` integer DEFAULT 0 NOT NULL,
	`tokens_cache_read` integer DEFAULT 0 NOT NULL,
	`tokens_cache_write` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_session_workspace` ON `session` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `idx_session_archived` ON `session` (`archived_at`);--> statement-breakpoint
CREATE INDEX `idx_session_updated` ON `session` (`updated_at`);--> statement-breakpoint
CREATE TABLE `session_context_snapshot` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`epoch` integer NOT NULL,
	`messages` text DEFAULT '[]' NOT NULL,
	`token_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_session_context_snapshot_session_epoch` ON `session_context_snapshot` (`session_id`,`epoch`);--> statement-breakpoint
CREATE INDEX `idx_session_context_snapshot_session_created` ON `session_context_snapshot` (`session_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `session_file` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`path` text NOT NULL,
	`content` text,
	`mime_type` text DEFAULT 'text/plain' NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`line_start` integer,
	`line_end` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_session_file_session` ON `session_file` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_session_file_path` ON `session_file` (`path`);--> statement-breakpoint
CREATE TABLE `session_input` (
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
CREATE INDEX `idx_session_input_session_id` ON `session_input` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_session_input_status` ON `session_input` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `session_input_event` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`event_type` text NOT NULL,
	`payload` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_session_input_event_session_seq` ON `session_input_event` (`session_id`,`sequence`);--> statement-breakpoint
CREATE INDEX `idx_session_input_event_session_created` ON `session_input_event` (`session_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `session_message` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`thinking` text,
	`parts_json` text DEFAULT '[]' NOT NULL,
	`tool_calls_json` text DEFAULT '[]' NOT NULL,
	`tool_results_json` text DEFAULT '[]' NOT NULL,
	`seq` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_session_message_session_seq` ON `session_message` (`session_id`,`seq`);--> statement-breakpoint
CREATE INDEX `idx_session_message_created` ON `session_message` (`session_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `session_permission` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`tool_name` text NOT NULL,
	`operation` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`decided_by` text,
	`decided_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_session_permission_session` ON `session_permission` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_session_permission_status` ON `session_permission` (`status`);--> statement-breakpoint
CREATE TABLE `telemetry` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`metric_name` text NOT NULL,
	`metric_value` real NOT NULL,
	`attributes` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_telemetry_name` ON `telemetry` (`metric_name`);--> statement-breakpoint
CREATE INDEX `idx_telemetry_created` ON `telemetry` (`created_at`);--> statement-breakpoint
CREATE TABLE `tool` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`input_schema` text DEFAULT '{}' NOT NULL,
	`category` text DEFAULT 'general' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`is_builtin` integer DEFAULT false NOT NULL,
	`plugin_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_tool_name` ON `tool` (`name`);--> statement-breakpoint
CREATE INDEX `idx_tool_category` ON `tool` (`category`);--> statement-breakpoint
CREATE TABLE `tool_call` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`tool_name` text NOT NULL,
	`arguments` text DEFAULT '{}' NOT NULL,
	`result` text,
	`is_error` integer DEFAULT false NOT NULL,
	`duration_ms` integer,
	`iteration` integer DEFAULT 0 NOT NULL,
	`seq` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_tool_call_session` ON `tool_call` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_tool_call_tool` ON `tool_call` (`tool_name`);--> statement-breakpoint
CREATE INDEX `idx_tool_call_session_seq` ON `tool_call` (`session_id`,`seq`);--> statement-breakpoint
CREATE TABLE `workspace` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`root_path` text NOT NULL,
	`git_branch` text,
	`git_remote` text,
	`icon_url` text,
	`settings_json` text DEFAULT '{}' NOT NULL,
	`sync_owner` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_workspace_root_path` ON `workspace` (`root_path`);