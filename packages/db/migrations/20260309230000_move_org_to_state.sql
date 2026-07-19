-- Migration: 20260309230000_move_org_to_state
-- OpenCode upstream: org 字段从 account 迁移至 account_state
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260309230000_move_org_to_state' AS applied_migration;
