-- Migration: 20260211171708_add_project_commands
-- OpenCode upstream: project 表新增 commands 字段 (JSON { start?: string })
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260211171708_add_project_commands' AS applied_migration;
