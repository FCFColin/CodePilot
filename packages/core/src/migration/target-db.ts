// TargetDbService: 写入新 Drizzle schema 表数据的 Effect Service
// 对应 T1.G.2/T1.G.3: migrate*Table 真正 INSERT + 11 项数据映射
//
// 设计要点:
// - 与 LegacyDbService (只读旧 schema) 对称: TargetDbService 只写新 schema
// - 提供 11 项映射所需的 INSERT 接口 (session/session_message/config/provider/
//   auth_token/memory/knowledge_base/audit_log/telemetry/workspace/tool_call)
// - TestLive: in-memory Map 模拟, 用于单测
// - Live: 调用 drizzle-orm db.insert API (生产环境)
// - 不重复 SchemaSyncService 的 schema 同步职责 (仅数据写入)
//
// 注: Live 实现通过 createDb (packages/core/src/db/init.ts) 获取 Drizzle 实例,
//     应用 migrations 后调用 db.insert 写入数据。

import { Context, Effect, Layer } from "effect"
import { count, eq } from "drizzle-orm"
import {
  auditLog,
  authToken,
  config,
  knowledgeBase,
  memory,
  provider,
  session,
  sessionMessage,
  telemetry,
  toolCall,
  workspace,
} from "../db/schema"
import type { Database } from "../db/sql"
import { MigrationError, type MigrationPhase } from "./types"

// ---------------------------------------------------------------------------
// 新 schema 行类型 (与 db/schema.ts 19 表对齐, 仅迁移所需的 11 表)
// ---------------------------------------------------------------------------

/** 新 session 表行 (写入用, 主键 id 必填) */
export interface NewSessionRow {
  readonly id: string
  readonly title?: string
  readonly workspaceId?: string | null
  readonly provider?: string
  readonly model?: string
  readonly tokensInput?: number
  readonly tokensOutput?: number
  readonly tokensReasoning?: number
  readonly tokensCacheRead?: number
  readonly tokensCacheWrite?: number
  readonly archivedAt?: number | null
  readonly createdAt?: number
  readonly updatedAt?: number
}

/** 新 session_message 表行 */
export interface NewSessionMessageRow {
  readonly id: string
  readonly sessionId: string
  readonly role: "user" | "assistant" | "system" | "tool"
  readonly content?: string
  readonly thinking?: string | null
  readonly toolCallsJson?: string
  readonly toolResultsJson?: string
  readonly seq: number
  readonly createdAt?: number
}

/** 新 config 表行 */
export interface NewConfigRow {
  readonly key: string
  readonly value: string
  readonly valueType?: "string" | "number" | "boolean" | "object" | "array"
  readonly description?: string
  readonly category?: string
  readonly isSecret?: boolean
  readonly isReadonly?: boolean
  readonly createdAt?: number
  readonly updatedAt?: number
}

/** 新 provider 表行 */
export interface NewProviderRow {
  readonly id: string
  readonly name: string
  readonly type: "openai" | "anthropic" | "google" | "ollama" | "lmstudio" | "custom"
  readonly baseUrl?: string
  readonly apiKeyRef?: string | null
  readonly enabled?: boolean
  readonly priority?: number
  readonly configJson?: string
  readonly createdAt?: number
  readonly updatedAt?: number
}

/** 新 auth_token 表行 */
export interface NewAuthTokenRow {
  readonly id: string
  readonly name: string
  readonly provider?: string
  readonly tokenType: "api_key" | "oauth" | "bearer" | "basic"
  readonly tokenHash: string
  readonly tokenEncrypted: string
  readonly expiresAt?: number | null
  readonly lastUsedAt?: number | null
  readonly enabled?: boolean
  readonly metadataJson?: string
  readonly createdAt?: number
  readonly updatedAt?: number
}

/** 新 memory 表行 */
export interface NewMemoryRow {
  readonly id?: number
  readonly key: string
  readonly content: string
  readonly scope?: "project" | "general"
  readonly workspaceRoot?: string | null
  readonly tagsJson?: string
  readonly schemaVersion?: number
  readonly createdAt?: number
  readonly updatedAt?: number
}

/** 新 knowledge_base 表行 */
export interface NewKnowledgeBaseRow {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly workspaceId?: string | null
  readonly embeddingModel?: string
  readonly embeddingDimensions?: number
  readonly chunkSize?: number
  readonly chunkOverlap?: number
  readonly docCount?: number
  readonly metadataJson?: string
  readonly createdAt?: number
  readonly updatedAt?: number
}

/** 新 audit_log 表行 */
export interface NewAuditLogRow {
  readonly id?: number
  readonly timestamp: number
  readonly eventType: string
  readonly level?: "debug" | "info" | "warn" | "error"
  readonly detailsJson?: string
  readonly user?: string | null
  readonly result?: string | null
  readonly error?: string | null
  readonly requestId?: string | null
  readonly sessionId?: string | null
  readonly traceId?: string | null
  readonly workspaceRoot?: string | null
}

/** 新 telemetry 表行 */
export interface NewTelemetryRow {
  readonly id?: number
  readonly timestamp: number
  readonly metric: string
  readonly value: number
  readonly unit?: string
  readonly category?: string
  readonly sessionId?: string | null
  readonly workspaceId?: string | null
  readonly tagsJson?: string
  readonly metadataJson?: string
}

/** 新 workspace 表行 */
export interface NewWorkspaceRow {
  readonly id: string
  readonly name: string
  readonly rootPath: string
  readonly gitRemote?: string | null
  readonly gitBranch?: string | null
  readonly settingsJson?: string
  readonly isActive?: boolean
  readonly lastOpenedAt?: number | null
  readonly createdAt?: number
  readonly updatedAt?: number
}

/** 新 tool_call 表行 */
export interface NewToolCallRow {
  readonly id: string
  readonly sessionId?: string | null
  readonly messageId?: string | null
  readonly toolName: string
  readonly inputJson?: string
  readonly outputJson?: string
  readonly status?: "pending" | "running" | "success" | "error" | "cancelled"
  readonly errorMessage?: string | null
  readonly durationMs?: number
  readonly tokensUsed?: number
  readonly startedAt?: number | null
  readonly finishedAt?: number | null
  readonly createdAt?: number
}

// ---------------------------------------------------------------------------
// TargetDbService Effect Service (Context.Tag)
// ---------------------------------------------------------------------------

/**
 * 目标 DB 写入 Service: 写入新 Drizzle schema 表数据。
 *
 * 提供 11 项数据映射所需的 INSERT 接口 (与 19 表中的 11 个迁移目标表对齐):
 * session / session_message / config / provider / auth_token / memory /
 * knowledge_base / audit_log / telemetry / workspace / tool_call
 *
 * 设计原则:
 * - 单表单方法 (避免组合 SQL, 便于测试与审计)
 * - 失败统一封装为 MigrationError (含 phase / table 字段)
 * - 不处理事务 (事务归调用方, DataMigrationLive.migrate 在外层管理)
 */
export class TargetDbService extends Context.Tag("TargetDbService")<
  TargetDbService,
  {
    // --- INSERT 方法 (11 项映射) ---
    readonly insertSession: (
      row: NewSessionRow,
    ) => Effect.Effect<void, MigrationError>
    readonly insertSessionMessage: (
      row: NewSessionMessageRow,
    ) => Effect.Effect<void, MigrationError>
    readonly insertConfig: (
      row: NewConfigRow,
    ) => Effect.Effect<void, MigrationError>
    readonly insertProvider: (
      row: NewProviderRow,
    ) => Effect.Effect<void, MigrationError>
    readonly insertAuthToken: (
      row: NewAuthTokenRow,
    ) => Effect.Effect<void, MigrationError>
    readonly insertMemory: (
      row: NewMemoryRow,
    ) => Effect.Effect<void, MigrationError>
    readonly insertKnowledgeBase: (
      row: NewKnowledgeBaseRow,
    ) => Effect.Effect<void, MigrationError>
    readonly insertAuditLog: (
      row: NewAuditLogRow,
    ) => Effect.Effect<void, MigrationError>
    readonly insertTelemetry: (
      row: NewTelemetryRow,
    ) => Effect.Effect<void, MigrationError>
    readonly insertWorkspace: (
      row: NewWorkspaceRow,
    ) => Effect.Effect<void, MigrationError>
    readonly insertToolCall: (
      row: NewToolCallRow,
    ) => Effect.Effect<void, MigrationError>

    // --- COUNT 方法 (用于 verify 行数对账) ---
    readonly countSessions: () => Effect.Effect<number, MigrationError>
    readonly countSessionMessages: () => Effect.Effect<number, MigrationError>
    readonly countConfigs: () => Effect.Effect<number, MigrationError>
    readonly countProviders: () => Effect.Effect<number, MigrationError>
    readonly countAuthTokens: () => Effect.Effect<number, MigrationError>
    readonly countMemories: () => Effect.Effect<number, MigrationError>
    readonly countKnowledgeBases: () => Effect.Effect<number, MigrationError>
    readonly countAuditLogs: () => Effect.Effect<number, MigrationError>
    readonly countTelemetry: () => Effect.Effect<number, MigrationError>
    readonly countWorkspaces: () => Effect.Effect<number, MigrationError>
    readonly countToolCalls: () => Effect.Effect<number, MigrationError>

    // --- LIST 方法 (用于 verify 3 维完整性校验, T1.4 #6) ---
    /** 列出全部 session_message 行 (用于字段非空/顺序/时间戳校验) */
    readonly listSessionMessages: () => Effect.Effect<
      ReadonlyArray<NewSessionMessageRow>,
      MigrationError
    >

    // --- LIST 方法 (T1.7 #48: 路径字段反斜杠残留扫描) ---
    /** 列出含路径字段的表行 (workspace.rootPath / memory.workspaceRoot / audit_log.workspaceRoot) */
    readonly listPathFieldValues: () => Effect.Effect<
      ReadonlyArray<{ readonly table: string; readonly field: string; readonly value: string | null }>,
      MigrationError
    >

    // --- 工具方法 ---
    readonly isExistingSession: (
      sessionId: string,
    ) => Effect.Effect<boolean, MigrationError>
  }
>() {}

// ---------------------------------------------------------------------------
// in-memory TestLive (用于单测, 用 Map 模拟 11 表)
// ---------------------------------------------------------------------------

/**
 * in-memory 目标 DB 状态 (11 表数据存储)。
 */
export interface InMemoryTargetDbState {
  readonly sessions: Map<string, NewSessionRow>
  readonly sessionMessages: NewSessionMessageRow[]
  readonly configs: Map<string, NewConfigRow>
  readonly providers: Map<string, NewProviderRow>
  readonly authTokens: Map<string, NewAuthTokenRow>
  readonly memories: NewMemoryRow[]
  readonly knowledgeBases: Map<string, NewKnowledgeBaseRow>
  readonly auditLogs: NewAuditLogRow[]
  readonly telemetry: NewTelemetryRow[]
  readonly workspaces: Map<string, NewWorkspaceRow>
  readonly toolCalls: NewToolCallRow[]
}

/** 创建空的 in-memory 目标 DB 状态 */
export function createEmptyTargetDbState(): InMemoryTargetDbState {
  return {
    sessions: new Map(),
    sessionMessages: [],
    configs: new Map(),
    providers: new Map(),
    authTokens: new Map(),
    memories: [],
    knowledgeBases: new Map(),
    auditLogs: [],
    telemetry: [],
    workspaces: new Map(),
    toolCalls: [],
  }
}

/**
 * TestLive: in-memory 实现, 用于单测验证 11 项映射写入逻辑。
 *
 * - 主键冲突时返回 MigrationError (与 SQLite UNIQUE 约束一致)
 * - count 方法返回 Map/Array 大小
 * - isExistingSession 用于 skipExisting 去重判断
 */
export const makeInMemoryTargetDbLive = (
  state: InMemoryTargetDbState = createEmptyTargetDbState(),
) =>
  Layer.succeed(
    TargetDbService,
    TargetDbService.of({
      insertSession: (row) =>
        Effect.gen(function* () {
          if (state.sessions.has(row.id)) {
            yield* Effect.fail(
              new MigrationError({
                message: `session 主键冲突: ${row.id}`,
                phase: "sessions",
                table: "session",
              }),
            )
          }
          state.sessions.set(row.id, row)
        }),

      insertSessionMessage: (row) =>
        Effect.sync(() => {
          state.sessionMessages.push(row)
        }),

      insertConfig: (row) =>
        Effect.gen(function* () {
          if (state.configs.has(row.key)) {
            yield* Effect.fail(
              new MigrationError({
                message: `config 主键冲突: ${row.key}`,
                phase: "config",
                table: "config",
              }),
            )
          }
          state.configs.set(row.key, row)
        }),

      insertProvider: (row) =>
        Effect.gen(function* () {
          if (state.providers.has(row.id)) {
            yield* Effect.fail(
              new MigrationError({
                message: `provider 主键冲突: ${row.id}`,
                phase: "provider",
                table: "provider",
              }),
            )
          }
          state.providers.set(row.id, row)
        }),

      insertAuthToken: (row) =>
        Effect.gen(function* () {
          if (state.authTokens.has(row.id)) {
            yield* Effect.fail(
              new MigrationError({
                message: `auth_token 主键冲突: ${row.id}`,
                phase: "auth_token",
                table: "auth_token",
              }),
            )
          }
          state.authTokens.set(row.id, row)
        }),

      insertMemory: (row) =>
        Effect.sync(() => {
          state.memories.push(row)
        }),

      insertKnowledgeBase: (row) =>
        Effect.gen(function* () {
          if (state.knowledgeBases.has(row.id)) {
            yield* Effect.fail(
              new MigrationError({
                message: `knowledge_base 主键冲突: ${row.id}`,
                phase: "knowledge_base",
                table: "knowledge_base",
              }),
            )
          }
          state.knowledgeBases.set(row.id, row)
        }),

      insertAuditLog: (row) =>
        Effect.sync(() => {
          state.auditLogs.push(row)
        }),

      insertTelemetry: (row) =>
        Effect.sync(() => {
          state.telemetry.push(row)
        }),

      insertWorkspace: (row) =>
        Effect.gen(function* () {
          if (state.workspaces.has(row.id)) {
            yield* Effect.fail(
              new MigrationError({
                message: `workspace 主键冲突: ${row.id}`,
                phase: "workspace",
                table: "workspace",
              }),
            )
          }
          state.workspaces.set(row.id, row)
        }),

      insertToolCall: (row) =>
        Effect.sync(() => {
          state.toolCalls.push(row)
        }),

      countSessions: () => Effect.sync(() => state.sessions.size),
      countSessionMessages: () =>
        Effect.sync(() => state.sessionMessages.length),
      countConfigs: () => Effect.sync(() => state.configs.size),
      countProviders: () => Effect.sync(() => state.providers.size),
      countAuthTokens: () => Effect.sync(() => state.authTokens.size),
      countMemories: () => Effect.sync(() => state.memories.length),
      countKnowledgeBases: () => Effect.sync(() => state.knowledgeBases.size),
      countAuditLogs: () => Effect.sync(() => state.auditLogs.length),
      countTelemetry: () => Effect.sync(() => state.telemetry.length),
      countWorkspaces: () => Effect.sync(() => state.workspaces.size),
      countToolCalls: () => Effect.sync(() => state.toolCalls.length),

      // --- LIST 方法 (T1.4 #6: verify 3 维完整性校验) ---
      listSessionMessages: () =>
        Effect.sync(() => state.sessionMessages.slice() as ReadonlyArray<NewSessionMessageRow>),

      // --- LIST 方法 (T1.7 #48: 路径字段反斜杠残留扫描) ---
      listPathFieldValues: () =>
        Effect.sync(() => {
          const paths: Array<{ readonly table: string; readonly field: string; readonly value: string | null }> = []
          for (const w of state.workspaces.values()) {
            paths.push({ table: "workspace", field: "rootPath", value: w.rootPath })
          }
          for (const m of state.memories) {
            paths.push({ table: "memory", field: "workspaceRoot", value: m.workspaceRoot ?? null })
          }
          for (const a of state.auditLogs) {
            paths.push({ table: "audit_log", field: "workspaceRoot", value: a.workspaceRoot ?? null })
          }
          return paths
        }),

      isExistingSession: (sessionId) =>
        Effect.sync(() => state.sessions.has(sessionId)),
    }),
  )

// ---------------------------------------------------------------------------
// Drizzle Live (生产环境, 调用 drizzle-orm db.insert / db.select)
// ---------------------------------------------------------------------------

/**
 * 将未知错误转换为 MigrationError (含 phase / table / cause 三维度, 便于定位)。
 */
const toMigrationError = (
  e: unknown,
  phase: MigrationPhase,
  table: string,
): MigrationError =>
  new MigrationError({
    message: e instanceof Error ? e.message : String(e),
    phase,
    table,
    cause: e,
  })

/**
 * TargetDbDrizzleLive: 生产实现, 调用真实 Drizzle ORM API。
 *
 * - `_db` 参数为 createDb (packages/core/src/db/sql.ts) 创建的 Drizzle 实例,
 *   保留 `unknown` 签名以与 TargetDbService 接口装配解耦 (内部 cast 为 Database)
 * - 11 个 insert* 方法: `db.insert(schema.table).values(row).run()`
 * - 11 个 count* 方法: `db.select({ value: count() }).from(table)` (SQL count 聚合)
 * - isExistingSession: `db.select({ id }).from(session).where(eq).limit(1)`
 * - 错误统一封装为 MigrationError (含 phase / table / cause)
 *
 * 用法:
 * ```ts
 * const db = createDb("file:~/.local/share/codepilot/codepilot.db")
 * await runMigrations(db)
 * const TargetDbDrizzleLive = makeTargetDbDrizzleLive(db)
 * ```
 */
export const makeTargetDbDrizzleLive = (_db: unknown) => {
  const db = _db as Database

  return Layer.succeed(
    TargetDbService,
    TargetDbService.of({
      // --- INSERT 方法 (11 项映射) ---
      insertSession: (row) =>
        Effect.tryPromise({
          try: async () => {
            await db.insert(session).values(row).run()
          },
          catch: (e) => toMigrationError(e, "sessions", "session"),
        }),

      insertSessionMessage: (row) =>
        Effect.tryPromise({
          try: async () => {
            await db.insert(sessionMessage).values(row).run()
          },
          catch: (e) => toMigrationError(e, "sessions", "session_message"),
        }),

      insertConfig: (row) =>
        Effect.tryPromise({
          try: async () => {
            // valueType 在 schema 中 notNull 无 default，Row 接口中标为 optional，此处补默认值
            await db.insert(config).values({ ...row, valueType: row.valueType ?? "string" }).run()
          },
          catch: (e) => toMigrationError(e, "config", "config"),
        }),

      insertProvider: (row) =>
        Effect.tryPromise({
          try: async () => {
            await db.insert(provider).values(row).run()
          },
          catch: (e) => toMigrationError(e, "provider", "provider"),
        }),

      insertAuthToken: (row) =>
        Effect.tryPromise({
          try: async () => {
            await db.insert(authToken).values(row).run()
          },
          catch: (e) => toMigrationError(e, "auth_token", "auth_token"),
        }),

      insertMemory: (row) =>
        Effect.tryPromise({
          try: async () => {
            await db.insert(memory).values(row).run()
          },
          catch: (e) => toMigrationError(e, "memories", "memory"),
        }),

      insertKnowledgeBase: (row) =>
        Effect.tryPromise({
          try: async () => {
            await db.insert(knowledgeBase).values(row).run()
          },
          catch: (e) => toMigrationError(e, "knowledge_base", "knowledge_base"),
        }),

      insertAuditLog: (row) =>
        Effect.tryPromise({
          try: async () => {
            // level 在 schema 中 notNull 无 default，Row 接口中标为 optional，此处补默认值
            await db.insert(auditLog).values({ ...row, level: row.level ?? "info" }).run()
          },
          catch: (e) => toMigrationError(e, "audit_logs", "audit_log"),
        }),

      insertTelemetry: (row) =>
        Effect.tryPromise({
          try: async () => {
            await db.insert(telemetry).values(row).run()
          },
          catch: (e) => toMigrationError(e, "telemetry", "telemetry"),
        }),

      insertWorkspace: (row) =>
        Effect.tryPromise({
          try: async () => {
            await db.insert(workspace).values(row).run()
          },
          catch: (e) => toMigrationError(e, "workspace", "workspace"),
        }),

      insertToolCall: (row) =>
        Effect.tryPromise({
          try: async () => {
            // status 在 schema 中 notNull 无 default，Row 接口中标为 optional，此处补默认值
            await db.insert(toolCall).values({ ...row, status: row.status ?? "pending" }).run()
          },
          catch: (e) => toMigrationError(e, "tool_call", "tool_call"),
        }),

      // --- COUNT 方法 (用于 verify 行数对账, 使用 SQL count() 聚合) ---
      countSessions: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select({ value: count() }).from(session)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "sessions", "session"),
        }),

      countSessionMessages: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db
              .select({ value: count() })
              .from(sessionMessage)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "sessions", "session_message"),
        }),

      countConfigs: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select({ value: count() }).from(config)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "config", "config"),
        }),

      countProviders: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select({ value: count() }).from(provider)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "provider", "provider"),
        }),

      countAuthTokens: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select({ value: count() }).from(authToken)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "auth_token", "auth_token"),
        }),

      countMemories: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select({ value: count() }).from(memory)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "memories", "memory"),
        }),

      countKnowledgeBases: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select({ value: count() }).from(knowledgeBase)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "knowledge_base", "knowledge_base"),
        }),

      countAuditLogs: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select({ value: count() }).from(auditLog)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "audit_logs", "audit_log"),
        }),

      countTelemetry: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select({ value: count() }).from(telemetry)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "telemetry", "telemetry"),
        }),

      countWorkspaces: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select({ value: count() }).from(workspace)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "workspace", "workspace"),
        }),

      countToolCalls: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select({ value: count() }).from(toolCall)
            return Number(rows[0]?.value ?? 0)
          },
          catch: (e) => toMigrationError(e, "tool_call", "tool_call"),
        }),

      // --- LIST 方法 (T1.4 #6: verify 3 维完整性校验) ---
      listSessionMessages: () =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db.select().from(sessionMessage)
            return rows as ReadonlyArray<NewSessionMessageRow>
          },
          catch: (e) => toMigrationError(e, "sessions", "session_message"),
        }),

      // --- LIST 方法 (T1.7 #48: 路径字段反斜杠残留扫描) ---
      listPathFieldValues: () =>
        Effect.tryPromise({
          try: async () => {
            const paths: Array<{ readonly table: string; readonly field: string; readonly value: string | null }> = []
            const wsRows = await db
              .select({ rootPath: workspace.rootPath })
              .from(workspace)
            for (const r of wsRows) {
              paths.push({ table: "workspace", field: "rootPath", value: r.rootPath })
            }
            const memRows = await db
              .select({ workspaceRoot: memory.workspaceRoot })
              .from(memory)
            for (const r of memRows) {
              paths.push({ table: "memory", field: "workspaceRoot", value: r.workspaceRoot ?? null })
            }
            const auditRows = await db
              .select({ workspaceRoot: auditLog.workspaceRoot })
              .from(auditLog)
            for (const r of auditRows) {
              paths.push({ table: "audit_log", field: "workspaceRoot", value: r.workspaceRoot ?? null })
            }
            return paths
          },
          catch: (e) => toMigrationError(e, "verify", "path_fields"),
        }),

      // --- 工具方法 ---
      isExistingSession: (sessionId) =>
        Effect.tryPromise({
          try: async () => {
            const rows = await db
              .select({ id: session.id })
              .from(session)
              .where(eq(session.id, sessionId))
              .limit(1)
            return rows.length > 0
          },
          catch: (e) => toMigrationError(e, "sessions", "session"),
        }),
    }),
  )
}
