-- Migration: 20260601010001_normalize_storage_paths
-- OpenCode upstream: DatabasePath 自定义类型: 路径分隔符归一化为 /
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260601010001_normalize_storage_paths' AS applied_migration;
