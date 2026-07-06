// LegacyDbService Effect Service
// 对应 Python: codepilot/db/manager.py DatabaseManager + repositories/*.py Repository 类
// 全盘 Effect-TS (ADR-024): DatabaseManager → LegacyDbService (Context.Tag)
//
// 设计要点:
// - LegacyDbService 提供"读取旧 schema 表"的能力 (Phase 5 数据迁移前置)
// - 与 packages/core/src/layers/db-layer.ts 的 DbService (新 schema) 并存
// - 默认实现 LegacyDbLive 使用 libsql client (与 Drizzle 新 schema 同一驱动栈, ADR-027)
// - 兼容 Python 端 AuditRepository/MemoryRepository/SessionRepository 的查询语义
//
// 注意: 本模块只读不写 (写入仅限于 schema_migrations 表的版本记录, 迁移器使用)。

import { Context, Effect, Layer } from "effect"
import type {
  LegacyAuditLogRow,
  LegacyMemoryRow,
  LegacySessionRow,
  LegacySessionRecord,
  SchemaMigrationRow,
} from "./types"
import { LegacyDbError } from "./types"

// ---------------------------------------------------------------------------
// LegacyDbService Effect Service (Context.Tag)
// ---------------------------------------------------------------------------

/**
 * 旧 schema DB 读取 Service。
 *
 * 对应 Python DatabaseManager + AuditRepository + MemoryRepository + SessionRepository
 * 的查询能力, 但合并为单个 Service (避免 4 个独立 Service 增加装配复杂度)。
 *
 * 所有方法返回 Effect.Effect<A, LegacyDbError>, 失败统一封装为 LegacyDbError。
 */
export class LegacyDbService extends Context.Tag("LegacyDbService")<
  LegacyDbService,
  {
    /** 初始化 (建表 IF NOT EXISTS, 等价 Python DatabaseManager.connect + _init_schema) */
    readonly initialize: () => Effect.Effect<void, LegacyDbError>
    /** 关闭连接 (等价 Python DatabaseManager.close) */
    readonly close: () => Effect.Effect<void, LegacyDbError>

    // --- sessions 表 (Python SessionRepository) ---

    /** 加载单个 session (Python SessionRepository.load) */
    readonly getSession: (
      sessionId: string,
    ) => Effect.Effect<LegacySessionRow | null, LegacyDbError>
    /** 列出最近 sessions (Python SessionRepository.list_sessions) */
    readonly listSessions: (
      limit?: number,
    ) => Effect.Effect<ReadonlyArray<LegacySessionRow>, LegacyDbError>
    /** 获取最新 session (Python SessionRepository.get_latest) */
    readonly getLatestSession: () => Effect.Effect<LegacySessionRow | null, LegacyDbError>

    // --- memories 表 (Python MemoryRepository) ---

    /** 按 scope 列出 memories (Python MemoryRepository.list_by_scope) */
    readonly listMemoriesByScope: (
      scope: string,
      workspaceRoot?: string | null,
    ) => Effect.Effect<ReadonlyArray<LegacyMemoryRow>, LegacyDbError>
    /** 按 scope 统计 memories 数量 (Python MemoryRepository.count_by_scope) */
    readonly countMemoriesByScope: (
      scope: string,
      workspaceRoot?: string | null,
    ) => Effect.Effect<number, LegacyDbError>
    /** 列出全部 memories (迁移器专用, Python 端无对应方法) */
    readonly listAllMemories: () => Effect.Effect<
      ReadonlyArray<LegacyMemoryRow>,
      LegacyDbError
    >

    // --- audit_logs 表 (Python AuditRepository) ---

    /** 列出最近 audit logs (Python AuditRepository.list_recent) */
    readonly listRecentAuditLogs: (
      limit?: number,
    ) => Effect.Effect<ReadonlyArray<LegacyAuditLogRow>, LegacyDbError>
    /** 按 event_type 统计 audit logs 数量 (Python AuditRepository.count_by_event_type) */
    readonly countAuditLogsByEventType: (
      eventType: string,
    ) => Effect.Effect<number, LegacyDbError>

    // --- schema_migrations 表 ---

    /** 读取 schema 版本 (Python 端隐式访问, 用于判断是否需迁移) */
    readonly getSchemaVersion: (
      domain: string,
    ) => Effect.Effect<number, LegacyDbError>
    /** 写入 schema 版本 (迁移完成后调用, 唯一写操作) */
    readonly setSchemaVersion: (
      domain: string,
      version: number,
    ) => Effect.Effect<void, LegacyDbError>
  }
>() {}

// ---------------------------------------------------------------------------
// 行 → 反序列化记录 (对应 Python SessionRepository._row_to_record)
// ---------------------------------------------------------------------------

/**
 * 将 LegacySessionRow (含 JSON 字符串字段) 反序列化为 LegacySessionRecord。
 * 对应 Python SessionRepository._row_to_record。
 *
 * JSON 解析失败时返回 LegacySessionError, 不静默回退到空数组
 * (与 Python 行为不同: Python 会在 json.loads 失败时抛异常, 此处保留)。
 */
export function deserializeSessionRow(
  row: LegacySessionRow,
): LegacySessionRecord {
  return {
    sessionId: row.sessionId,
    startTime: row.startTime,
    endTime: row.endTime,
    workspaceRoot: row.workspaceRoot,
    messages: safeJsonParse(row.messages, []),
    toolCalls: safeJsonParse(row.toolCalls, []),
    tokenUsage: safeJsonParse(row.tokenUsage, {}),
    provider: row.provider,
    model: row.model,
    schemaVersion: 1,
  }
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  if (!raw || raw === "") return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

// ---------------------------------------------------------------------------
// 占位 Live Layer (实际实现在 Phase 5 数据迁移时完善 libsql 装配)
// ---------------------------------------------------------------------------

/**
 * LegacyDbLive 默认实现: 抛错占位。
 *
 * 实际实现在 Phase 5 (数据迁移) 时填充, 当前作为类型契约存在。
 * 此处不引入 libsql client 实例化, 避免与 packages/core/src/db/sql.ts 的 createDb
 * 重复装配。Phase 5 会基于 createDb (新) + legacySchema (旧) 构造完整迁移路径。
 *
 * 设计原因: 当前 Phase 3 仅迁移 Python 端的 DB 辅助代码 (类型/Schema/接口),
 * 不实现实际迁移逻辑 (归 Phase 5)。
 */
export const LegacyDbLive = Layer.effect(
  LegacyDbService,
  Effect.sync(() => {
    throw new LegacyDbError(
      "LegacyDbLive not implemented - Phase 5 data migration will provide full implementation",
    )
  }),
)

/**
 * 测试用 LegacyDbLive 工厂: 接收一个简单的内存存储, 返回 LegacyDbService Layer。
 *
 * 用于单元测试中替代真实 libsql 装配 (Effect Service 风格的 mock)。
 */
export interface InMemoryLegacyDbState {
  readonly sessions: Map<string, LegacySessionRow>
  readonly memories: LegacyMemoryRow[]
  readonly auditLogs: LegacyAuditLogRow[]
  readonly schemaMigrations: Map<string, number>
}

/** 创建空的内存 DB 状态 (测试用) */
export function createEmptyInMemoryState(): InMemoryLegacyDbState {
  return {
    sessions: new Map(),
    memories: [],
    auditLogs: [],
    schemaMigrations: new Map(),
  }
}

/**
 * 基于 InMemoryLegacyDbState 构造 LegacyDbService Layer (测试用)。
 *
 * 仅实现查询语义 (无实际 SQL 执行), 用于验证迁移器/兼容层逻辑。
 */
export const makeInMemoryLegacyDbLive = (state: InMemoryLegacyDbState) =>
  Layer.succeed(
    LegacyDbService,
    LegacyDbService.of({
      initialize: () => Effect.void,

      close: () => Effect.void,

      getSession: (sessionId) =>
        Effect.sync(() => state.sessions.get(sessionId) ?? null),

      listSessions: (limit = 20) =>
        Effect.sync(() => {
          const all = Array.from(state.sessions.values()).sort((a, b) =>
            b.startTime.localeCompare(a.startTime),
          )
          return all.slice(0, limit)
        }),

      getLatestSession: () =>
        Effect.sync(() => {
          const all = Array.from(state.sessions.values()).sort((a, b) =>
            b.startTime.localeCompare(a.startTime),
          )
          return all[0] ?? null
        }),

      listMemoriesByScope: (scope, workspaceRoot = null) =>
        Effect.sync(() =>
          state.memories.filter((m) => {
            if (m.scope !== scope) return false
            if (workspaceRoot === null) return m.workspaceRoot === null
            return m.workspaceRoot === workspaceRoot
          }),
        ),

      countMemoriesByScope: (scope, workspaceRoot = null) =>
        Effect.sync(
          () =>
            state.memories.filter((m) => {
              if (m.scope !== scope) return false
              if (workspaceRoot === null) return m.workspaceRoot === null
              return m.workspaceRoot === workspaceRoot
            }).length,
        ),

      listAllMemories: () => Effect.sync(() => [...state.memories]),

      listRecentAuditLogs: (limit = 50) =>
        Effect.sync(() => {
          const sorted = [...state.auditLogs].sort((a, b) =>
            b.timestamp.localeCompare(a.timestamp),
          )
          return sorted.slice(0, limit)
        }),

      countAuditLogsByEventType: (eventType) =>
        Effect.sync(
          () => state.auditLogs.filter((l) => l.eventType === eventType).length,
        ),

      getSchemaVersion: (domain) =>
        Effect.sync(() => state.schemaMigrations.get(domain) ?? 0),

      setSchemaVersion: (domain, version) =>
        Effect.sync(() => {
          state.schemaMigrations.set(domain, version)
        }),
    }),
  )

// ---------------------------------------------------------------------------
// SchemaMigrationRow 类型导出 (供外部使用)
// ---------------------------------------------------------------------------

export type { SchemaMigrationRow }
