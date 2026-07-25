// @codepilot/db — Database domain package
// Extracted from @codepilot/core (split-core-god-package spec)
//
// Exports:
// - schema (namespace + individual symbols for deep import compat)
// - createDb, runMigrations, createDbWithMigrations (init.ts)
// - DrizzleDbService, DrizzleDbError, makeDrizzleDbLive, DrizzleDbLive (drizzle-db-service.ts)
// - session_input CRUD helpers (session-input-helpers.ts)
// - SchemaSync, SchemaSyncLive (schema-sync.ts) — drift detection
export type { Database } from './schema';
export { createDb, runMigrations, createDbWithMigrations } from './init';
export * as schema from './schema';
export * from './schema';
export * from './drizzle-db-service';
export * from './schema-sync';
export * from './session-input-helpers';
