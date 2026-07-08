-- Migration: 20260603141458_session_input_inbox
-- OpenCode upstream: 创建 session_input 表 (admitted_seq + promoted_seq 双 uniqueIndex)
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260603141458_session_input_inbox' AS applied_migration;
