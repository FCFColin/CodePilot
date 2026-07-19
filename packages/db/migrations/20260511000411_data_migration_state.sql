-- Migration: 20260511000411_data_migration_state
-- OpenCode upstream: 创建 data_migration 表 (name + time_completed)
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260511000411_data_migration_state' AS applied_migration;
