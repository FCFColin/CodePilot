-- Migration: 20260604172448_event_sourced_session_input
-- OpenCode upstream: session_input 接入事件溯源 (event_sequence 维护 seq)
-- CodePilot: schema element already established in 20260127222353_familiar_lady_ursula (full 19-table init)
-- This file maintains 1:1 parity with OpenCode upstream migration history (37 files total)
-- and is executed as a no-op by drizzle-orm/libsql/migrator to record migration hash in __drizzle_migrations.
SELECT '20260604172448_event_sourced_session_input' AS applied_migration;
