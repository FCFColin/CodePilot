-- Migration: 20260603001617_session_message_projection_indexes
-- OpenCode upstream: session_message 新增投影索引 (session_id, type, seq)
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260603001617_session_message_projection_indexes' AS applied_migration;
