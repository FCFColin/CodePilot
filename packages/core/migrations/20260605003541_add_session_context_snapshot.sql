-- Migration: 20260605003541_add_session_context_snapshot
-- OpenCode upstream: 创建 session_context_epoch 表 (baseline + snapshot)
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260605003541_add_session_context_snapshot' AS applied_migration;
