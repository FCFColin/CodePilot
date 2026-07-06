// Legacy DB 模块类型定义
// 对应 Python: codepilot/db/manager.py + repositories/*.py
// 全盘 Effect-TS (ADR-024): 错误用 Data.Error, 数据用 readonly interface
// 用途: 旧 SQLite schema (4 表) 兼容层, 为 Phase 5 数据迁移前置
//
// 旧 schema 表清单 (与 Python manager.py SCHEMA_SQL 完全一致):
// 1. schema_migrations  - 迁移版本表
// 2. sessions           - 会话表 (CodePilot 旧版, 与 Drizzle 新 schema 不同)
// 3. memories           - 记忆表
// 4. audit_logs         - 审计日志表
import { Data } from "effect"

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

export class LegacyDbError extends Data.Error<"LegacyDbError"> {
  readonly _tag = "LegacyDbError"
  constructor(readonly message: string) {
    super()
  }
}

// ---------------------------------------------------------------------------
// 旧 schema 行类型 (对应 Python aiosqlite.Row → dict(row))
// 字段名与 Python SCHEMA_SQL 列名严格一致, 仅大小写转为 camelCase
// ---------------------------------------------------------------------------

/** schema_migrations 表行 (Python: domain, version) */
export interface SchemaMigrationRow {
  readonly domain: string
  readonly version: number
}

/** sessions 表行 (对应 Python SessionRepository._row_to_record 输入) */
export interface LegacySessionRow {
  readonly sessionId: string
  readonly startTime: string
  readonly endTime: string | null
  readonly workspaceRoot: string
  /** JSON 字符串 (Python 端 json.dumps 序列化) */
  readonly messages: string
  /** JSON 字符串 */
  readonly toolCalls: string
  /** JSON 字符串 */
  readonly tokenUsage: string
  readonly provider: string
  readonly model: string
  readonly createdAt: string
  readonly updatedAt: string
}

/** sessions 表行的反序列化形态 (Python SessionRecord dict) */
export interface LegacySessionRecord {
  readonly sessionId: string
  readonly startTime: string
  readonly endTime: string | null
  readonly workspaceRoot: string
  readonly messages: ReadonlyArray<unknown>
  readonly toolCalls: ReadonlyArray<unknown>
  readonly tokenUsage: Readonly<Record<string, unknown>>
  readonly provider: string
  readonly model: string
  readonly schemaVersion: number
}

/** memories 表行 (对应 Python MemoryRepository) */
export interface LegacyMemoryRow {
  readonly id: number
  readonly text: string
  readonly scope: string
  readonly workspaceRoot: string | null
  readonly createdAt: string
  readonly schemaVersion: number
}

/** audit_logs 表行 (对应 Python AuditRepository) */
export interface LegacyAuditLogRow {
  readonly id?: number
  readonly timestamp: string
  readonly eventType: string
  /** JSON 字符串 (Python 端默认 "{}") */
  readonly details: string
  readonly user: string | null
  readonly result: string | null
  readonly error: string | null
  readonly requestId: string | null
  readonly sessionId: string | null
  readonly traceId: string | null
}

// ---------------------------------------------------------------------------
// 迁移目标: Drizzle 新 schema 占位类型 (Phase 5 完善实际表结构)
// ---------------------------------------------------------------------------

/**
 * 新 Drizzle schema 的会话记录 (Phase 5 完善实际字段, 当前为迁移目标占位)。
 * - 对应 packages/core/src/db/schema.ts 中的 sessions/session_message 等表
 * - 字段以 Phase 1 骨架 + ADR-027 (Drizzle 全盘) 为准
 */
export interface NewSessionRecord {
  readonly id: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly workspaceRoot: string
  readonly provider: string
  readonly model: string
}

// ---------------------------------------------------------------------------
// 迁移配置
// ---------------------------------------------------------------------------

/** 旧 schema 默认 DB 路径 (与 Python manager.py _DEFAULT_DB_PATH 一致) */
export const DEFAULT_LEGACY_DB_PATH = "~/.codepilot/data.db"

/** 旧 schema 当前版本 (Python SCHEMA_SQL 中 schema_version=1) */
export const LEGACY_SCHEMA_VERSION = 1

/** 旧 schema 支持的表名清单 (用于迁移前存在性检查) */
export const LEGACY_TABLE_NAMES = [
  "schema_migrations",
  "sessions",
  "memories",
  "audit_logs",
] as const

export type LegacyTableName = (typeof LEGACY_TABLE_NAMES)[number]

// ---------------------------------------------------------------------------
// 迁移结果统计
// ---------------------------------------------------------------------------

/** 单表迁移结果 */
export interface TableMigrationResult {
  readonly table: LegacyTableName
  readonly migrated: number
  readonly skipped: number
  readonly failed: number
  readonly error?: string
}

/** 整体迁移结果 */
export interface MigrationResult {
  readonly startedAt: number
  readonly finishedAt: number
  readonly tables: ReadonlyArray<TableMigrationResult>
  readonly totalMigrated: number
  readonly totalFailed: number
}

/** 迁移选项 */
export interface MigrationOptions {
  /** 旧 DB 路径 (libsql/bun:sqlite URL 或文件路径) */
  readonly sourceUrl: string
  /** 目标 DB 路径 (Drizzle 新 schema, 默认与 source 同实例的 new schema) */
  readonly targetUrl?: string
  /** 是否在迁移前清空目标表 (默认 false) */
  readonly truncateTarget?: boolean
  /** 单表批量大小 (默认 100) */
  readonly batchSize?: number
  /** 是否跳过已迁移记录 (基于 schema_migrations 表判断, 默认 true) */
  readonly skipExisting?: boolean
}
