// Legacy DB Schema DDL + Drizzle 旧表定义
// 对应 Python: codepilot/db/manager.py SCHEMA_SQL 常量
// 用途:
// 1. 提供 Python 端原始 DDL, 用于在 TS 端创建兼容的旧 schema 数据库 (测试用)
// 2. 定义 Drizzle 旧表对象, 用于 Effect-TS 中读取旧 schema 数据 (Phase 5 数据迁移前置)
//
// 注意: 此处与 packages/core/src/db/schema.ts (新 schema) 并存, 不冲突。
// ADR-027 (Drizzle 全盘): 旧表也用 Drizzle ORM 读取, 不再走原始 SQL。

import { sql } from "drizzle-orm"
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

// ---------------------------------------------------------------------------
// 旧 schema 原始 DDL (与 Python manager.py SCHEMA_SQL 字节一致)
// 用途: 在测试中创建旧 schema 数据库, 验证迁移器行为
// ---------------------------------------------------------------------------

export const LEGACY_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
    domain TEXT PRIMARY KEY,
    version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS sessions (
    session_id     TEXT PRIMARY KEY,
    start_time     TEXT NOT NULL,
    end_time       TEXT,
    workspace_root TEXT NOT NULL DEFAULT '',
    messages       TEXT NOT NULL DEFAULT '[]',
    tool_calls     TEXT NOT NULL DEFAULT '[]',
    token_usage    TEXT NOT NULL DEFAULT '{}',
    provider       TEXT NOT NULL DEFAULT '',
    model          TEXT NOT NULL DEFAULT '',
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_start_time ON sessions(start_time DESC);

CREATE TABLE IF NOT EXISTS memories (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    text           TEXT NOT NULL,
    scope          TEXT NOT NULL DEFAULT 'project',
    workspace_root TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    schema_version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_memories_scope ON memories(scope);

CREATE TABLE IF NOT EXISTS audit_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp   TEXT NOT NULL,
    event_type  TEXT NOT NULL,
    details     TEXT NOT NULL DEFAULT '{}',
    user        TEXT,
    result      TEXT,
    error       TEXT,
    request_id  TEXT,
    session_id  TEXT,
    trace_id    TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_event_type ON audit_logs(event_type);
`

// ---------------------------------------------------------------------------
// Drizzle 旧表定义 (snake_case 列名, 与 Python SCHEMA_SQL 一致)
// 用于通过 Drizzle ORM 读取旧 schema 数据, 避免手写 SQL
// ---------------------------------------------------------------------------

export const legacySchemaMigrations = sqliteTable("schema_migrations", {
  domain: text("domain").primaryKey(),
  version: integer("version").notNull().default(1),
})

export const legacySessions = sqliteTable("sessions", {
  sessionId: text("session_id").primaryKey(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time"),
  workspaceRoot: text("workspace_root").notNull().default(""),
  messages: text("messages").notNull().default("[]"),
  toolCalls: text("tool_calls").notNull().default("[]"),
  tokenUsage: text("token_usage").notNull().default("{}"),
  provider: text("provider").notNull().default(""),
  model: text("model").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
})

export const legacyMemories = sqliteTable("memories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  text: text("text").notNull(),
  scope: text("scope").notNull().default("project"),
  workspaceRoot: text("workspace_root"),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  schemaVersion: integer("schema_version").notNull().default(1),
})

export const legacyAuditLogs = sqliteTable("audit_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  timestamp: text("timestamp").notNull(),
  eventType: text("event_type").notNull(),
  details: text("details").notNull().default("{}"),
  user: text("user"),
  result: text("result"),
  error: text("error"),
  requestId: text("request_id"),
  sessionId: text("session_id"),
  traceId: text("trace_id"),
})

/**
 * 旧 schema 全表对象 (供 Drizzle 实例化时引用)。
 * 用法:
 * ```ts
 * import { drizzle } from "drizzle-orm/libsql"
 * import { legacySchema } from "./schema"
 * const db = drizzle(client, { schema: legacySchema })
 * ```
 */
export const legacySchema = {
  schemaMigrations: legacySchemaMigrations,
  sessions: legacySessions,
  memories: legacyMemories,
  auditLogs: legacyAuditLogs,
}

export type LegacySchema = typeof legacySchema
