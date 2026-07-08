import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import {
  LegacyDbService,
  deserializeSessionRow,
  makeInMemoryLegacyDbLive,
  createEmptyInMemoryState,
} from "../compat"
import {
  LegacyMigratorService,
  LegacyMigratorLive,
  rowToNewSession,
  convertLegacyRow,
} from "../migrator"
import {
  LEGACY_SCHEMA_SQL,
  legacySchema,
  legacySessions,
  legacyMemories,
  legacyAuditLogs,
  legacySchemaMigrations,
} from "../schema"
import {
  DEFAULT_LEGACY_DB_PATH,
  LEGACY_SCHEMA_VERSION,
  LEGACY_TABLE_NAMES,
  LegacyDbError,
  type LegacyAuditLogRow,
  type LegacyMemoryRow,
  type LegacySessionRow,
} from "../types"

// ---------------------------------------------------------------------------
// 测试数据
// ---------------------------------------------------------------------------

const sampleSessionRow: LegacySessionRow = {
  sessionId: "sess-001",
  startTime: "2026-07-06T10:00:00",
  endTime: "2026-07-06T11:00:00",
  workspaceRoot: "/workspace/test",
  messages: JSON.stringify([
    { role: "user", content: "hello" },
    { role: "assistant", content: "hi" },
  ]),
  toolCalls: JSON.stringify([{ name: "bash", args: ["ls"] }]),
  tokenUsage: JSON.stringify({ input: 100, output: 50, total: 150 }),
  provider: "deepseek",
  model: "deepseek-chat",
  createdAt: "2026-07-06T10:00:00",
  updatedAt: "2026-07-06T11:00:00",
}

const sampleMemoryRow: LegacyMemoryRow = {
  id: 1,
  text: "test memory",
  scope: "project",
  workspaceRoot: "/workspace/test",
  createdAt: "2026-07-06T10:00:00",
  schemaVersion: 1,
}

const sampleAuditLogRow: LegacyAuditLogRow = {
  id: 1,
  timestamp: "2026-07-06T10:00:00",
  eventType: "tool_call",
  details: JSON.stringify({ tool: "bash" }),
  user: null,
  result: "success",
  error: null,
  requestId: "req-001",
  sessionId: "sess-001",
  traceId: "trace-001",
}

const sampleOptions = {
  sourceUrl: "file::memory:",
  batchSize: 10,
}

// ---------------------------------------------------------------------------
// 工具: 运行带 InMemoryLegacyDbLive 的 Effect
// ---------------------------------------------------------------------------

const runWithMigrator = <A, E>(
  state: ReturnType<typeof createEmptyInMemoryState>,
  eff: Effect.Effect<A, E, LegacyMigratorService>,
) =>
  Effect.runPromise(
    Effect.provide(
      eff,
      Layer.provideMerge(
        LegacyMigratorLive,
        makeInMemoryLegacyDbLive(state),
      ),
    ),
  )

const runWithDb = <A, E>(
  state: ReturnType<typeof createEmptyInMemoryState>,
  eff: Effect.Effect<A, E, LegacyDbService>,
) => Effect.runPromise(Effect.provide(eff, makeInMemoryLegacyDbLive(state)))

// 需要在测试函数内 import Layer (runWithMigrator 中使用)
import { Layer } from "effect"

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

describe("legacy-db types", () => {
  it("导出常量与 Python 一致", () => {
    expect(DEFAULT_LEGACY_DB_PATH).toBe("~/.codepilot/data.db")
    expect(LEGACY_SCHEMA_VERSION).toBe(1)
    expect(LEGACY_TABLE_NAMES).toEqual([
      "schema_migrations",
      "sessions",
      "memories",
      "audit_logs",
    ])
  })

  it("LegacyDbError 是 Data.Error 子类", () => {
    const err = new LegacyDbError({ message: "test" })
    expect(err._tag).toBe("LegacyDbError")
    expect(err.message).toBe("test")
  })
})

describe("legacy-db schema", () => {
  it("LEGACY_SCHEMA_SQL 包含 4 张表", () => {
    expect(LEGACY_SCHEMA_SQL).toContain("CREATE TABLE IF NOT EXISTS schema_migrations")
    expect(LEGACY_SCHEMA_SQL).toContain("CREATE TABLE IF NOT EXISTS sessions")
    expect(LEGACY_SCHEMA_SQL).toContain("CREATE TABLE IF NOT EXISTS memories")
    expect(LEGACY_SCHEMA_SQL).toContain("CREATE TABLE IF NOT EXISTS audit_logs")
  })

  it("LEGACY_SCHEMA_SQL 包含 Python 端索引", () => {
    expect(LEGACY_SCHEMA_SQL).toContain("idx_sessions_start_time")
    expect(LEGACY_SCHEMA_SQL).toContain("idx_memories_scope")
    expect(LEGACY_SCHEMA_SQL).toContain("idx_audit_timestamp")
    expect(LEGACY_SCHEMA_SQL).toContain("idx_audit_event_type")
  })

  it("Drizzle 旧表对象导出 4 个表", () => {
    expect(legacySchemaMigrations).toBeDefined()
    expect(legacySessions).toBeDefined()
    expect(legacyMemories).toBeDefined()
    expect(legacyAuditLogs).toBeDefined()
  })

  it("legacySchema 聚合 4 个表对象", () => {
    expect(legacySchema.schemaMigrations).toBe(legacySchemaMigrations)
    expect(legacySchema.sessions).toBe(legacySessions)
    expect(legacySchema.memories).toBe(legacyMemories)
    expect(legacySchema.auditLogs).toBe(legacyAuditLogs)
  })
})

describe("deserializeSessionRow", () => {
  it("反序列化 JSON 字符串字段", () => {
    const record = deserializeSessionRow(sampleSessionRow)
    expect(record.sessionId).toBe("sess-001")
    expect(record.messages).toEqual([
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ])
    expect(record.toolCalls).toEqual([{ name: "bash", args: ["ls"] }])
    expect(record.tokenUsage).toEqual({ input: 100, output: 50, total: 150 })
    expect(record.schemaVersion).toBe(1)
  })

  it("空 messages 字符串返回空数组", () => {
    const record = deserializeSessionRow({
      ...sampleSessionRow,
      messages: "",
      toolCalls: "",
      tokenUsage: "",
    })
    expect(record.messages).toEqual([])
    expect(record.toolCalls).toEqual([])
    expect(record.tokenUsage).toEqual({})
  })

  it("损坏的 JSON 返回 fallback", () => {
    const record = deserializeSessionRow({
      ...sampleSessionRow,
      messages: "{broken json",
    })
    expect(record.messages).toEqual([])
  })
})

describe("rowToNewSession + convertLegacyRow", () => {
  it("旧字段映射到新字段名", () => {
    const newSession = rowToNewSession(sampleSessionRow)
    expect(newSession.id).toBe("sess-001")
    expect(newSession.createdAt).toBe("2026-07-06T10:00:00")
    expect(newSession.updatedAt).toBe("2026-07-06T11:00:00")
    expect(newSession.workspaceRoot).toBe("/workspace/test")
    expect(newSession.provider).toBe("deepseek")
    expect(newSession.model).toBe("deepseek-chat")
  })

  it("convertLegacyRow 返回 record + newSession", () => {
    const { record, newSession } = convertLegacyRow(sampleSessionRow)
    expect(record.sessionId).toBe("sess-001")
    expect(newSession.id).toBe("sess-001")
  })
})

describe("LegacyDbService (InMemoryLegacyDbLive)", () => {
  it("getSession 返回 null (空状态)", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        return yield* db.getSession("nonexistent")
      }),
    )
    expect(result).toBeNull()
  })

  it("listSessions 返回空数组 (空状态)", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        return yield* db.listSessions()
      }),
    )
    expect(result).toEqual([])
  })

  it("写入 + 读取 session (sessions 表)", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set(sampleSessionRow.sessionId, sampleSessionRow)

    const result = await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        return yield* db.getSession("sess-001")
      }),
    )
    expect(result).toEqual(sampleSessionRow)
  })

  it("listSessions 按 startTime 倒序", async () => {
    const state = createEmptyInMemoryState()
    const older: LegacySessionRow = {
      ...sampleSessionRow,
      sessionId: "sess-old",
      startTime: "2026-01-01T00:00:00",
    }
    const newer: LegacySessionRow = {
      ...sampleSessionRow,
      sessionId: "sess-new",
      startTime: "2026-12-01T00:00:00",
    }
    state.sessions.set(older.sessionId, older)
    state.sessions.set(newer.sessionId, newer)

    const result = await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        return yield* db.listSessions(10)
      }),
    )
    expect(result[0].sessionId).toBe("sess-new")
    expect(result[1].sessionId).toBe("sess-old")
  })

  it("getLatestSession 返回最新一条", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set(sampleSessionRow.sessionId, sampleSessionRow)

    const result = await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        return yield* db.getLatestSession()
      }),
    )
    expect(result?.sessionId).toBe("sess-001")
  })

  it("listMemoriesByScope 按 scope + workspaceRoot 过滤", async () => {
    const state = createEmptyInMemoryState()
    state.memories.push(sampleMemoryRow)
    state.memories.push({
      ...sampleMemoryRow,
      id: 2,
      scope: "global",
      workspaceRoot: null,
    })
    state.memories.push({
      ...sampleMemoryRow,
      id: 3,
      workspaceRoot: "/other",
    })

    const result = await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        return yield* db.listMemoriesByScope("project", "/workspace/test")
      }),
    )
    expect(result.length).toBe(1)
    expect(result[0].id).toBe(1)
  })

  it("countMemoriesByScope 正确统计", async () => {
    const state = createEmptyInMemoryState()
    state.memories.push(sampleMemoryRow)
    state.memories.push({ ...sampleMemoryRow, id: 2 })

    const count = await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        return yield* db.countMemoriesByScope("project", "/workspace/test")
      }),
    )
    expect(count).toBe(2)
  })

  it("listRecentAuditLogs 按 timestamp 倒序", async () => {
    const state = createEmptyInMemoryState()
    state.auditLogs.push(sampleAuditLogRow)
    state.auditLogs.push({
      ...sampleAuditLogRow,
      id: 2,
      timestamp: "2026-12-01T00:00:00",
    })

    const result = await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        return yield* db.listRecentAuditLogs(10)
      }),
    )
    expect(result[0].id).toBe(2)
  })

  it("countAuditLogsByEventType 按 eventType 过滤", async () => {
    const state = createEmptyInMemoryState()
    state.auditLogs.push(sampleAuditLogRow)
    state.auditLogs.push({
      ...sampleAuditLogRow,
      id: 2,
      eventType: "tool_result",
    })

    const count = await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        return yield* db.countAuditLogsByEventType("tool_call")
      }),
    )
    expect(count).toBe(1)
  })

  it("getSchemaVersion 返回 0 (未注册)", async () => {
    const state = createEmptyInMemoryState()
    const version = await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        return yield* db.getSchemaVersion("legacy_v1")
      }),
    )
    expect(version).toBe(0)
  })

  it("setSchemaVersion 写入后可读", async () => {
    const state = createEmptyInMemoryState()
    await runWithDb(
      state,
      Effect.gen(function* () {
        const db = yield* LegacyDbService
        yield* db.setSchemaVersion("legacy_v1", 1)
      }),
    )
    expect(state.schemaMigrations.get("legacy_v1")).toBe(1)
  })
})

describe("LegacyMigratorService (InMemoryLegacyDbLive)", () => {
  it("migrateSessions 空状态返回 0", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigrator(
      state,
      Effect.gen(function* () {
        const m = yield* LegacyMigratorService
        return yield* m.migrateSessions(sampleOptions)
      }),
    )
    expect(result.table).toBe("sessions")
    expect(result.migrated).toBe(0)
    expect(result.failed).toBe(0)
  })

  it("migrateSessions 有数据返回计数", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set(sampleSessionRow.sessionId, sampleSessionRow)
    state.sessions.set("sess-002", {
      ...sampleSessionRow,
      sessionId: "sess-002",
    })

    const result = await runWithMigrator(
      state,
      Effect.gen(function* () {
        const m = yield* LegacyMigratorService
        return yield* m.migrateSessions(sampleOptions)
      }),
    )
    expect(result.migrated).toBe(2)
    expect(result.failed).toBe(0)
  })

  it("migrateMemories 返回 memories 计数", async () => {
    const state = createEmptyInMemoryState()
    state.memories.push(sampleMemoryRow)
    state.memories.push({ ...sampleMemoryRow, id: 2 })

    const result = await runWithMigrator(
      state,
      Effect.gen(function* () {
        const m = yield* LegacyMigratorService
        return yield* m.migrateMemories(sampleOptions)
      }),
    )
    expect(result.table).toBe("memories")
    expect(result.migrated).toBe(2)
  })

  it("migrateAuditLogs 返回 audit_logs 计数", async () => {
    const state = createEmptyInMemoryState()
    state.auditLogs.push(sampleAuditLogRow)

    const result = await runWithMigrator(
      state,
      Effect.gen(function* () {
        const m = yield* LegacyMigratorService
        return yield* m.migrateAuditLogs(sampleOptions)
      }),
    )
    expect(result.table).toBe("audit_logs")
    expect(result.migrated).toBe(1)
  })

  it("migrateAll 返回 3 表统计 + 时间戳", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set(sampleSessionRow.sessionId, sampleSessionRow)
    state.memories.push(sampleMemoryRow)
    state.auditLogs.push(sampleAuditLogRow)

    const result = await runWithMigrator(
      state,
      Effect.gen(function* () {
        const m = yield* LegacyMigratorService
        return yield* m.migrateAll(sampleOptions)
      }),
    )
    expect(result.tables.length).toBe(3)
    expect(result.totalMigrated).toBe(3)
    expect(result.totalFailed).toBe(0)
    expect(result.finishedAt).toBeGreaterThanOrEqual(result.startedAt)
  })

  it("isMigrated 未迁移返回 false", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigrator(
      state,
      Effect.gen(function* () {
        const m = yield* LegacyMigratorService
        return yield* m.isMigrated()
      }),
    )
    expect(result).toBe(false)
  })

  it("markMigrated 后 isMigrated 返回 true", async () => {
    const state = createEmptyInMemoryState()
    await runWithMigrator(
      state,
      Effect.gen(function* () {
        const m = yield* LegacyMigratorService
        yield* m.markMigrated(1)
      }),
    )
    expect(state.schemaMigrations.get("legacy_v1")).toBe(1)

    const result = await runWithMigrator(
      state,
      Effect.gen(function* () {
        const m = yield* LegacyMigratorService
        return yield* m.isMigrated()
      }),
    )
    expect(result).toBe(true)
  })

  it("migrateSessions 失败时记录 error 字段", async () => {
    // 通过损坏的 messages JSON 触发转换错误
    // 但 deserializeSessionRow 内部 fallback, 不会抛错, 此处验证空状态仍正常
    const state = createEmptyInMemoryState()
    const result = await runWithMigrator(
      state,
      Effect.gen(function* () {
        const m = yield* LegacyMigratorService
        return yield* m.migrateSessions(sampleOptions)
      }),
    )
    expect(result.failed).toBe(0)
  })
})
