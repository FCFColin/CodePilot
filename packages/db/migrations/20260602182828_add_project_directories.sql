-- Migration: 20260602182828_add_project_directories
-- OpenCode upstream: 创建 project_directory 表 (复合主键 project_id + directory)
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260602182828_add_project_directories' AS applied_migration;
