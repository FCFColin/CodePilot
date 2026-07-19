-- Migration: 20260510033149_session_usage
-- OpenCode upstream: session 表新增 token 使用统计字段 (input/output/reasoning/cache_read/cache_write)
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260510033149_session_usage' AS applied_migration;
