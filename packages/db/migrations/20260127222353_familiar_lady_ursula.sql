CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`timestamp` integer NOT NULL,
	`event_type` text NOT NULL,
	`level` text NOT NULL,
	`details_json` text DEFAULT '{}' NOT NULL,
	`user` text,
	`result` text,
	`error` text,
	`request_id` text,
	`session_id` text,
	`trace_id` text,
	`workspace_root` text
);
--> statement-breakpoint
CREATE INDEX `idx_audit_log_timestamp` ON `audit_log` (`timestamp`);--> statement-breakpoint
CREATE INDEX `idx_audit_log_event_type` ON `audit_log` (`event_type`);--> statement-breakpoint
CREATE INDEX `idx_audit_log_session` ON `audit_log` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_audit_log_level` ON `audit_log` (`level`);--> statement-breakpoint
CREATE TABLE `auth_permission` (
	`id` text PRIMARY KEY NOT NULL,
	`token_id` text NOT NULL,
	`resource` text NOT NULL,
	`action` text NOT NULL,
	`allowed` integer DEFAULT false NOT NULL,
	`constraints_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`token_id`) REFERENCES `auth_token`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_auth_permission_token` ON `auth_permission` (`token_id`);--> statement-breakpoint
CREATE INDEX `idx_auth_permission_resource` ON `auth_permission` (`resource`);--> statement-breakpoint
CREATE TABLE `auth_token` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`provider` text DEFAULT '' NOT NULL,
	`token_type` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_encrypted` text NOT NULL,
	`expires_at` integer,
	`last_used_at` integer,
	`enabled` integer DEFAULT true NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_auth_token_provider` ON `auth_token` (`provider`);--> statement-breakpoint
CREATE INDEX `idx_auth_token_enabled` ON `auth_token` (`enabled`);--> statement-breakpoint
CREATE INDEX `idx_auth_token_expires` ON `auth_token` (`expires_at`);--> statement-breakpoint
CREATE TABLE `config` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`value_type` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`category` text DEFAULT 'general' NOT NULL,
	`is_secret` integer DEFAULT false NOT NULL,
	`is_readonly` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_config_category` ON `config` (`category`);--> statement-breakpoint
CREATE INDEX `idx_config_secret` ON `config` (`is_secret`);--> statement-breakpoint
CREATE TABLE `config_override` (
	`id` text PRIMARY KEY NOT NULL,
	`config_key` text NOT NULL,
	`workspace_id` text,
	`value` text NOT NULL,
	`value_type` text NOT NULL,
	`scope` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`config_key`) REFERENCES `config`(`key`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_config_override_key` ON `config_override` (`config_key`);--> statement-breakpoint
CREATE INDEX `idx_config_override_workspace` ON `config_override` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `idx_config_override_scope` ON `config_override` (`scope`);--> statement-breakpoint
CREATE TABLE `knowledge_base` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`workspace_id` text,
	`embedding_model` text DEFAULT '' NOT NULL,
	`embedding_dimensions` integer DEFAULT 0 NOT NULL,
	`chunk_size` integer DEFAULT 512 NOT NULL,
	`chunk_overlap` integer DEFAULT 64 NOT NULL,
	`doc_count` integer DEFAULT 0 NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_base_name_unique` ON `knowledge_base` (`name`);--> statement-breakpoint
CREATE INDEX `idx_knowledge_base_workspace` ON `knowledge_base` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `knowledge_doc` (
	`id` text PRIMARY KEY NOT NULL,
	`kb_id` text NOT NULL,
	`path` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`content` text NOT NULL,
	`content_hash` text DEFAULT '' NOT NULL,
	`mime_type` text DEFAULT 'text/plain' NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`chunk_count` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`error_message` text,
	`indexed_at` integer,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`kb_id`) REFERENCES `knowledge_base`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_knowledge_doc_kb` ON `knowledge_doc` (`kb_id`);--> statement-breakpoint
CREATE INDEX `idx_knowledge_doc_path` ON `knowledge_doc` (`path`);--> statement-breakpoint
CREATE INDEX `idx_knowledge_doc_status` ON `knowledge_doc` (`status`);--> statement-breakpoint
CREATE TABLE `memory` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`content` text NOT NULL,
	`scope` text DEFAULT 'project' NOT NULL,
	`workspace_root` text,
	`tags_json` text DEFAULT '[]' NOT NULL,
	`schema_version` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_memory_scope` ON `memory` (`scope`);--> statement-breakpoint
CREATE INDEX `idx_memory_workspace` ON `memory` (`workspace_root`);--> statement-breakpoint
CREATE INDEX `idx_memory_key` ON `memory` (`key`);--> statement-breakpoint
CREATE TABLE `memory_chunk` (
	`id` text PRIMARY KEY NOT NULL,
	`memory_id` integer NOT NULL,
	`chunk_index` integer NOT NULL,
	`content` text NOT NULL,
	`embedding` text,
	`embedding_model` text,
	`embedding_dimensions` integer DEFAULT 0 NOT NULL,
	`token_count` integer DEFAULT 0 NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`memory_id`) REFERENCES `memory`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_memory_chunk_memory` ON `memory_chunk` (`memory_id`);--> statement-breakpoint
CREATE INDEX `idx_memory_chunk_index` ON `memory_chunk` (`memory_id`,`chunk_index`);--> statement-breakpoint
CREATE TABLE `provider` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`base_url` text DEFAULT '' NOT NULL,
	`api_key_ref` text,
	`enabled` integer DEFAULT true NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`config_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `provider_name_unique` ON `provider` (`name`);--> statement-breakpoint
CREATE INDEX `idx_provider_enabled` ON `provider` (`enabled`);--> statement-breakpoint
CREATE INDEX `idx_provider_priority` ON `provider` (`priority`);--> statement-breakpoint
CREATE TABLE `provider_model` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_id` text NOT NULL,
	`name` text NOT NULL,
	`display_name` text DEFAULT '' NOT NULL,
	`context_window` integer DEFAULT 0 NOT NULL,
	`max_output` integer DEFAULT 0 NOT NULL,
	`input_price_per_1k` real DEFAULT 0 NOT NULL,
	`output_price_per_1k` real DEFAULT 0 NOT NULL,
	`supports_stream` integer DEFAULT true NOT NULL,
	`supports_vision` integer DEFAULT false NOT NULL,
	`supports_thinking` integer DEFAULT false NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`provider_id`) REFERENCES `provider`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_provider_model_provider` ON `provider_model` (`provider_id`);--> statement-breakpoint
CREATE INDEX `idx_provider_model_name` ON `provider_model` (`name`);--> statement-breakpoint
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
CREATE TABLE `session_message` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`thinking` text,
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
	`timestamp` integer NOT NULL,
	`metric` text NOT NULL,
	`value` real NOT NULL,
	`unit` text DEFAULT '' NOT NULL,
	`category` text DEFAULT 'general' NOT NULL,
	`session_id` text,
	`workspace_id` text,
	`tags_json` text DEFAULT '{}' NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_telemetry_timestamp` ON `telemetry` (`timestamp`);--> statement-breakpoint
CREATE INDEX `idx_telemetry_metric` ON `telemetry` (`metric`);--> statement-breakpoint
CREATE INDEX `idx_telemetry_category` ON `telemetry` (`category`);--> statement-breakpoint
CREATE INDEX `idx_telemetry_session` ON `telemetry` (`session_id`);--> statement-breakpoint
CREATE TABLE `tool` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`display_name` text DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`category` text DEFAULT 'builtin' NOT NULL,
	`source` text NOT NULL,
	`schema_json` text DEFAULT '{}' NOT NULL,
	`requires_approval` integer DEFAULT false NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`version` text DEFAULT '1.0.0' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tool_name_unique` ON `tool` (`name`);--> statement-breakpoint
CREATE INDEX `idx_tool_source` ON `tool` (`source`);--> statement-breakpoint
CREATE INDEX `idx_tool_enabled` ON `tool` (`enabled`);--> statement-breakpoint
CREATE INDEX `idx_tool_category` ON `tool` (`category`);--> statement-breakpoint
CREATE TABLE `tool_call` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text,
	`message_id` text,
	`tool_name` text NOT NULL,
	`input_json` text DEFAULT '{}' NOT NULL,
	`output_json` text DEFAULT '{}' NOT NULL,
	`status` text NOT NULL,
	`error_message` text,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`tokens_used` integer DEFAULT 0 NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `session_message`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_tool_call_session` ON `tool_call` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_tool_call_message` ON `tool_call` (`message_id`);--> statement-breakpoint
CREATE INDEX `idx_tool_call_tool_name` ON `tool_call` (`tool_name`);--> statement-breakpoint
CREATE INDEX `idx_tool_call_status` ON `tool_call` (`status`);--> statement-breakpoint
CREATE INDEX `idx_tool_call_created` ON `tool_call` (`created_at`);--> statement-breakpoint
CREATE TABLE `workspace` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`root_path` text NOT NULL,
	`git_remote` text,
	`git_branch` text,
	`settings_json` text DEFAULT '{}' NOT NULL,
	`is_active` integer DEFAULT false NOT NULL,
	`last_opened_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_workspace_root_path` ON `workspace` (`root_path`);--> statement-breakpoint
CREATE INDEX `idx_workspace_active` ON `workspace` (`is_active`);