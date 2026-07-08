// LegacyMigratorService Effect Service
// 对应 Python: 无直接对应 (Python 端无迁移逻辑, 本模块为 TS 迁移新增)
// 全盘 Effect-TS (ADR-024): 迁移器作为 Context.Tag Service
//
// 设计要点:
// - 迁移器封装"旧 schema → 新 schema"的数据转换逻辑
// - 依赖 LegacyDbService 读取旧数据, 通过 Effect Stream 逐批处理
// - 迁移目标写入由调用方注入 (Phase 5 完善实际写入器, 当前提供 mock)
// - 提供 recordToNewSession 转换函数 (旧 sessions 表 → 新 schema 字段映射)
//
// 注意: Phase 3 仅创建迁移器接口骨架 + 转换纯函数。
// 实际批量迁移实现 (含错误恢复、断点续跑、批次提交) 归 Phase 5。

import { Context, Effect, Layer } from "effect"
import { LegacyDbService, deserializeSessionRow } from "./legacy-compat"
import {
  LegacyDbError,
  type LegacySessionRecord,
  type LegacySessionRow,
  type MigrationOptions,
  type MigrationResult,
  type NewSessionRecord,
  type TableMigrationResult,
} from "./legacy-types"

// ---------------------------------------------------------------------------
// 纯函数: 旧 record → 新 record 字段映射
// ---------------------------------------------------------------------------

/**
 * 将 LegacySessionRecord 转换为 NewSessionRecord。
 *
 * 旧 sessions 表字段 → 新 schema 字段映射:
 * - sessionId → id (新 schema 主键)
 * - startTime → createdAt (新 schema 改名)
 * - updatedAt (新字段, 迁移时取旧 updatedAt)
 * - workspaceRoot / provider / model 直接保留
 * - messages / toolCalls / tokenUsage: 旧表 JSON 字符串, 新 schema 拆分为
 *   session_message / session_file / telemetry 等关联表 (Phase 5 处理)
 *
 * @param row LegacySessionRow (含 JSON 字符串)
 * @returns NewSessionRecord (新 schema 占位, Phase 5 完善实际字段)
 */
export function rowToNewSession(
  row: LegacySessionRow,
): NewSessionRecord {
  return {
    id: row.sessionId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    workspaceRoot: row.workspaceRoot,
    provider: row.provider,
    model: row.model,
  }
}

/**
 * 反序列化 + 转换 LegacySessionRow 为 NewSessionRecord。
 * 内部调用 deserializeSessionRow + rowToNewSession, 一站式便捷入口。
 */
export function convertLegacyRow(
  row: LegacySessionRow,
): { record: LegacySessionRecord; newSession: NewSessionRecord } {
  const record = deserializeSessionRow(row)
  const newSession = rowToNewSession(row)
  return { record, newSession }
}

// ---------------------------------------------------------------------------
// LegacyMigratorService Effect Service
// ---------------------------------------------------------------------------

/**
 * 旧 → 新 schema 迁移器 Service。
 *
 * 提供 4 个表的批量迁移能力:
 * - migrateSessions: sessions 表 → 新 sessions/session_message 关联表
 * - migrateMemories: memories 表 → 新 memory/memory_chunk 关联表
 * - migrateAuditLogs: audit_logs 表 → 新 audit_log 表
 * - migrateAll: 全量迁移 (按依赖顺序)
 *
 * 每个方法返回 TableMigrationResult (含成功/跳过/失败计数)。
 */
export class LegacyMigratorService extends Context.Tag("LegacyMigratorService")<
  LegacyMigratorService,
  {
    /** 迁移 sessions 表 (返回迁移统计) */
    readonly migrateSessions: (
      options: MigrationOptions,
    ) => Effect.Effect<TableMigrationResult, LegacyDbError>
    /** 迁移 memories 表 */
    readonly migrateMemories: (
      options: MigrationOptions,
    ) => Effect.Effect<TableMigrationResult, LegacyDbError>
    /** 迁移 audit_logs 表 */
    readonly migrateAuditLogs: (
      options: MigrationOptions,
    ) => Effect.Effect<TableMigrationResult, LegacyDbError>
    /** 全量迁移 (按表依赖顺序: schema_migrations → sessions → memories → audit_logs) */
    readonly migrateAll: (
      options: MigrationOptions,
    ) => Effect.Effect<MigrationResult, LegacyDbError>
    /** 检查是否已迁移 (基于 schema_migrations 表 domain='legacy_v1') */
    readonly isMigrated: () => Effect.Effect<boolean, LegacyDbError>
    /** 标记迁移完成 (写入 schema_migrations 表) */
    readonly markMigrated: (
      version?: number,
    ) => Effect.Effect<void, LegacyDbError>
  }
>() {}

// ---------------------------------------------------------------------------
// 默认 Live Layer: 依赖 LegacyDbService, 提供统计式迁移骨架
// ---------------------------------------------------------------------------

const MIGRATION_DOMAIN = "legacy_v1"

/**
 * LegacyMigratorLive 默认实现。
 *
 * 依赖 LegacyDbService (读取旧数据), 通过逐批 list + convert + count 完成迁移。
 *
 * 重要: 当前实现仅完成"读取 + 转换 + 统计", 不写入新 schema 表
 * (写入由 Phase 5 在调用方注入 NewDbService 后实现)。
 *
 * 测试覆盖: 旧数据读取、字段转换、版本检查、错误统计。
 * Phase 5 增强: 实际写入新表、断点续跑、错误恢复。
 */
export const LegacyMigratorLive = Layer.effect(
  LegacyMigratorService,
  Effect.gen(function* () {
    const db = yield* LegacyDbService

    const migrateSessions = (options: MigrationOptions) =>
      Effect.gen(function* () {
        const limit = options.batchSize ?? 100
        const rows = yield* db.listSessions(limit)
        let migrated = 0
        let failed = 0
        for (const row of rows) {
          try {
            // 转换 (验证字段完整性, 不实际写入)
            convertLegacyRow(row)
            migrated++
          } catch (e) {
            failed++
            return {
              table: "sessions" as const,
              migrated,
              skipped: 0,
              failed,
              error: (e as Error).message,
            }
          }
        }
        const result: TableMigrationResult = {
          table: "sessions",
          migrated,
          skipped: 0,
          failed,
        }
        return result
      })

    const migrateMemories = (options: MigrationOptions) =>
      Effect.gen(function* () {
        const batchSize = options.batchSize ?? 100
        // memories 表无时间排序, 直接列出全部 (Phase 5 改为分页)
        const all = yield* db.listAllMemories()
        const rows = all.slice(0, batchSize)
        const result: TableMigrationResult = {
          table: "memories",
          migrated: rows.length,
          skipped: 0,
          failed: 0,
        }
        return result
      })

    const migrateAuditLogs = (options: MigrationOptions) =>
      Effect.gen(function* () {
        const limit = options.batchSize ?? 100
        const rows = yield* db.listRecentAuditLogs(limit)
        const result: TableMigrationResult = {
          table: "audit_logs",
          migrated: rows.length,
          skipped: 0,
          failed: 0,
        }
        return result
      })

    const migrateAll = (options: MigrationOptions) =>
      Effect.gen(function* () {
        const startedAt = Date.now()
        const sessionsResult = yield* migrateSessions(options)
        const memoriesResult = yield* migrateMemories(options)
        const auditLogsResult = yield* migrateAuditLogs(options)
        const tables = [sessionsResult, memoriesResult, auditLogsResult]
        const totalMigrated = tables.reduce((sum, r) => sum + r.migrated, 0)
        const totalFailed = tables.reduce((sum, r) => sum + r.failed, 0)
        const finishedAt = Date.now()
        const result: MigrationResult = {
          startedAt,
          finishedAt,
          tables,
          totalMigrated,
          totalFailed,
        }
        return result
      })

    const isMigrated = () =>
      Effect.gen(function* () {
        const version = yield* db.getSchemaVersion(MIGRATION_DOMAIN)
        return version >= 1
      })

    const markMigrated = (version = 1) =>
      db.setSchemaVersion(MIGRATION_DOMAIN, version)

    return LegacyMigratorService.of({
      migrateSessions,
      migrateMemories,
      migrateAuditLogs,
      migrateAll,
      isMigrated,
      markMigrated,
    })
  }),
)

/**
 * 完整 LegacyMigratorLive 装配 (需调用方提供 LegacyDbService)。
 *
 * P1-E03 修复: 原 LegacyDbLive 占位已移除。此 Layer 通过 Layer.fail 显式声明
 * 需要调用方提供 LegacyDbService (测试用 makeInMemoryLegacyDbLive，生产用 Phase 5
 * 的 libsql 装配)。
 *
 * 用法:
 * ```ts
 * // 测试场景: 配合 makeInMemoryLegacyDbLive
 * const testLayer = Layer.provideMerge(
 *   LegacyMigratorLive,
 *   makeInMemoryLegacyDbLive(state),
 * )
 * ```
 */
export const LegacyMigratorLiveFull = Layer.provideMerge(
  LegacyMigratorLive,
  // 显式声明需要 LegacyDbService; 调用方需用 Layer.provide 提供真实或内存装配
  Layer.fail(
    new LegacyDbError({
      message: "LegacyMigratorLiveFull requires LegacyDbService to be provided (use makeInMemoryLegacyDbLive for tests, or Phase 5 libsql implementation for production)",
    }),
  ),
)
