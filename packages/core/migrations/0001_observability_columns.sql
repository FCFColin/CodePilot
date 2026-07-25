-- P1-A: Observability columns for audit_log + per-session trace_id
-- - audit_log: session_id / trace_id / event_tag / ts_ms (nullable, for correlation + high-res timestamp)
-- - session: trace_id (per-session observability correlation, crypto.randomUUID())
ALTER TABLE `audit_log` ADD COLUMN `session_id` TEXT;--> statement-breakpoint
ALTER TABLE `audit_log` ADD COLUMN `trace_id` TEXT;--> statement-breakpoint
ALTER TABLE `audit_log` ADD COLUMN `event_tag` TEXT;--> statement-breakpoint
ALTER TABLE `audit_log` ADD COLUMN `ts_ms` INTEGER;--> statement-breakpoint
ALTER TABLE `session` ADD COLUMN `trace_id` TEXT;--> statement-breakpoint
CREATE INDEX `idx_audit_log_session` ON `audit_log` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_audit_log_trace` ON `audit_log` (`trace_id`);