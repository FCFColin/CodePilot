-- Migration: 20260622170816_reset_v2_session_state
-- OpenCode upstream: V2 session 状态重置 (数据清理)
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260622170816_reset_v2_session_state' AS applied_migration;
