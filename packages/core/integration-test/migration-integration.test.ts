/**
 * 迁移集成测试 — T1.H.1
 *
 * 验证 Schema 同步与数据迁移完整管道:
 * - CODEPILOT_MIGRATION_FILES (37 个) 与 validateMigrationFiles 完整性
 * - SchemaSyncLive / SchemaSyncTestLive / SchemaSyncDieLive 三态
 * - DataMigrationService.migrate (11 表迁移) + verify (行数对账)
 * - 语义损失点处理 (Windows 路径 / 时间戳)
 *
 * 使用 InMemoryLegacyDb + InMemoryTargetDb, 不操作真实 SQLite。
 */
import { describe, it, expect } from "bun:test"
import { Effect, Layer } from "effect"
import * as migration from "../src/migration"
const {
  DataMigrationService,
  DataMigrationLive,
  DataMigrationTestLive,
  DataMigrationDieTestLive,
  SchemaSyncService,
  SchemaSyncLive,
  SchemaSyncTestLive,
  SchemaSyncDieLive,
  CODEPILOT_MIGRATION_FILES,
  CODEPILOT_MIGRATION_COUNT,
  validateMigrationFiles,
  verifyResult,
} = migration
import {
  createEmptyInMemoryState,
  makeInMemoryLegacyDbLive,
  type InMemoryLegacyDbState,
  type LegacySessionRow,
  type LegacyMemoryRow,
  type LegacyAuditLogRow,
} from "../src/migration/legacy-compat"
import {
  createEmptyTargetDbState,
  makeInMemoryTargetDbLive,
  type InMemoryTargetDbState,
} from "../src/migration/target-db"
import { DEFAULT_MIGRATION_CONFIG, type MigrationConfig } from "../src/migration/types"

// ============================================================================
// Mock 数据
// ============================================================================

function makeLegacySession(id: string, overrides: Partial<LegacySessionRow> = {}): LegacySessionRow {
  return {
    sessionId: id,
    startTime: "2024-01-01T00:00:00+00:00",
    endTime: null,
    workspaceRoot: "/workspace",
    messages: JSON.stringify([
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ]),
    toolCalls: JSON.stringify([{ name: "read_file", args: ["test.txt"] }]),
    tokenUsage: JSON.stringify({ input: 10, output: 20, total: 30 }),
    provider: "openai",
    model: "gpt-4",
    createdAt: "2024-01-01T00:00:00+00:00",
    updatedAt: "2024-01-01T00:01:00+00:00",
    ...overrides,
  }
}

function makeLegacyMemory(id: number, text: string, overrides: Partial<LegacyMemoryRow> = {}): LegacyMemoryRow {
  return {
    id,
    text,
    scope: "project",
    workspaceRoot: "/workspace",
    createdAt: "2024-01-01T00:00:00+00:00",
    schemaVersion: 1,
    ...overrides,
  }
}

function makeLegacyAuditLog(overrides: Partial<LegacyAuditLogRow> = {}): LegacyAuditLogRow {
  return {
    id: 1,
    timestamp: "2024-01-01T00:00:00+00:00",
    eventType: "COMMAND_BLOCKED",
    details: "{}",
    user: "test",
    result: "blocked",
    error: null,
    requestId: "req-1",
    sessionId: "sess-1",
    traceId: "trace-1",
    ...overrides,
  }
}

function makeLegacyState(): InMemoryLegacyDbState {
  const state = createEmptyInMemoryState()
  state.sessions.set("sess-1", makeLegacySession("sess-1"))
  state.sessions.set("sess-2", makeLegacySession("sess-2", { provider: "anthropic", model: "claude-3-5" }))
  state.memories.push(makeLegacyMemory(1, "memory 1"))
  state.memories.push(makeLegacyMemory(2, "memory 2", { scope: "general", workspaceRoot: null }))
  state.auditLogs.push(makeLegacyAuditLog())
  return state
}

function makeConfig(): MigrationConfig {
  return {
    ...DEFAULT_MIGRATION_CONFIG,
    sourceConfigDir: "/old/.codepilot",
    targetConfigDir: "/new/.local/share/codepilot",
    targetDbUrl: "file::memory:",
  }
}

// ============================================================================
// 测试用例
// ============================================================================

describe("迁移集成测试 (T1.H.1)", () => {
  describe("CODEPILOT_MIGRATION_FILES 完整性", () => {
    it("文件数为 37", () => {
      expect(CODEPILOT_MIGRATION_FILES.length).toBe(CODEPILOT_MIGRATION_COUNT)
      expect(CODEPILOT_MIGRATION_COUNT).toBe(37)
    })

    it("每个文件含 id/slug/isInitial 字段", () => {
      for (const f of CODEPILOT_MIGRATION_FILES) {
        expect(typeof f.id).toBe("string")
        expect(f.id.length).toBeGreaterThan(0)
        expect(typeof f.slug).toBe("string")
        expect(typeof f.isInitial).toBe("boolean")
      }
    })

    it("首文件 isInitial=true", () => {
      expect(CODEPILOT_MIGRATION_FILES[0]?.isInitial).toBe(true)
    })

    it("validateMigrationFiles 默认通过", () => {
      const result = validateMigrationFiles()
      expect(result.valid).toBe(true)
      expect(result.errors.length).toBe(0)
    })

    it("validateMigrationFiles 检测总数不符", () => {
      const shortList = CODEPILOT_MIGRATION_FILES.slice(0, 5)
      const result = validateMigrationFiles(shortList)
      expect(result.valid).toBe(false)
      expect(result.errors.length).toBeGreaterThan(0)
    })

    it("validateMigrationFiles 检测重复 id", () => {
      const dup = [
        ...CODEPILOT_MIGRATION_FILES,
        { ...CODEPILOT_MIGRATION_FILES[0]!, isInitial: false },
      ]
      const result = validateMigrationFiles(dup)
      expect(result.valid).toBe(false)
    })
  })

  describe("SchemaSyncService TestLive", () => {
    it("syncMigrationFiles 返回 synced=37", async () => {
      const program = Effect.gen(function* () {
        const s = yield* SchemaSyncService
        return yield* s.syncMigrationFiles()
      })
      const result = await Effect.runPromise(Effect.provide(program, SchemaSyncTestLive))
      expect(result.synced).toBe(CODEPILOT_MIGRATION_COUNT)
      expect(result.skipped).toBe(0)
    })

    it("applyMigrations TestLive 返回 executed=true", async () => {
      const program = Effect.gen(function* () {
        const s = yield* SchemaSyncService
        return yield* s.applyMigrations("file::memory:")
      })
      const result = await Effect.runPromise(Effect.provide(program, SchemaSyncTestLive))
      expect(result.executed).toBe(true)
      expect(result.appliedMigrations).toBe(CODEPILOT_MIGRATION_COUNT)
      expect(result.dieInterrupted).toBe(false)
    })
  })

  describe("SchemaSyncService DieLive", () => {
    it("applyMigrations DieLive 返回 dieInterrupted=true", async () => {
      const program = Effect.gen(function* () {
        const s = yield* SchemaSyncService
        return yield* s.applyMigrations("file::memory:")
      })
      const result = await Effect.runPromise(Effect.provide(program, SchemaSyncDieLive))
      expect(result.executed).toBe(false)
      expect(result.dieInterrupted).toBe(true)
      expect(result.errors.length).toBeGreaterThan(0)
    })
  })

  describe("DataMigrationService 完整迁移", () => {
    it("migrate 成功执行 11 表迁移", async () => {
      const legacyState = makeLegacyState()
      const targetState = createEmptyTargetDbState()
      const layer = DataMigrationTestLive(legacyState, targetState, {
        mockEnv: {
          CODEPILOT_API_KEY: "test-key",
          CODEPILOT_DB_KEY: "test-db-key",
          CODEPILOT_MODEL: "gpt-4",
          CODEPILOT_PROVIDER: "openai",
        },
      })
      const program = Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(makeConfig())
      })
      const result = await Effect.runPromise(Effect.provide(program, layer))
      expect(result.success).toBe(true)
      expect(result.totalFailed).toBe(0)
      expect(result.tables.length).toBe(11)
      // session 表至少迁移 2 行
      const sessionTable = result.tables.find((t) => t.table === "session")
      expect(sessionTable?.migrated).toBeGreaterThanOrEqual(2)
      // memory 表迁移 2 行
      const memoryTable = result.tables.find((t) => t.table === "memory")
      expect(memoryTable?.migrated).toBe(2)
    })

    it("migrate 同时迁移 session 的 messages 到 session_message", async () => {
      const legacyState = makeLegacyState()
      const targetState = createEmptyTargetDbState()
      const layer = DataMigrationTestLive(legacyState, targetState, {
        mockEnv: {},
      })
      const program = Effect.gen(function* () {
        const svc = yield* DataMigrationService
        const result = yield* svc.migrate(makeConfig())
        return result.tables.find((t) => t.table === "session")?.errors.join(";") ?? ""
      })
      const errors = await Effect.runPromise(Effect.provide(program, layer))
      // session 表 errors 应含 messagesMigrated 信息
      expect(errors).toContain("messagesMigrated=")
    })

    it("verify 校验迁移结果通过", async () => {
      const legacyState = makeLegacyState()
      const targetState = createEmptyTargetDbState()
      const layer = DataMigrationTestLive(legacyState, targetState, { mockEnv: {} })
      const program = Effect.gen(function* () {
        const svc = yield* DataMigrationService
        const result = yield* svc.migrate(makeConfig())
        return yield* svc.verify(result)
      })
      const passed = await Effect.runPromise(Effect.provide(program, layer))
      expect(passed).toBe(true)
    })

    it("DieTestLive 触发 dieInterrupted, verify 失败", async () => {
      const legacyState = makeLegacyState()
      const targetState = createEmptyTargetDbState()
      const layer = DataMigrationDieTestLive(legacyState, targetState, { mockEnv: {} })
      const program = Effect.gen(function* () {
        const svc = yield* DataMigrationService
        const result = yield* svc.migrate(makeConfig())
        return yield* svc.verify(result)
      })
      const passed = await Effect.runPromise(Effect.provide(program, layer))
      expect(passed).toBe(false)
    })

    it("空 legacy 数据也能成功迁移", async () => {
      const emptyLegacy = createEmptyInMemoryState()
      const targetState = createEmptyTargetDbState()
      const layer = DataMigrationTestLive(emptyLegacy, targetState, { mockEnv: {} })
      const program = Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(makeConfig())
      })
      const result = await Effect.runPromise(Effect.provide(program, layer))
      // 空数据时 knowledge_base 仍有 1 行 (默认创建), config 也有 5 行 (env + path)
      expect(result.success).toBe(true)
      expect(result.totalFailed).toBe(0)
    })

    it("audit_log 表迁移到 audit_log (含 auditLogsToEventRows)", async () => {
      const legacyState = makeLegacyState()
      legacyState.auditLogs.push(makeLegacyAuditLog({ id: 2, eventType: "OPERATION_APPROVED" }))
      const targetState = createEmptyTargetDbState()
      const layer = DataMigrationTestLive(legacyState, targetState, { mockEnv: {} })
      const program = Effect.gen(function* () {
        const svc = yield* DataMigrationService
        const result = yield* svc.migrate(makeConfig())
        return result.tables.find((t) => t.table === "audit_log")
      })
      const auditTable = await Effect.runPromise(Effect.provide(program, layer))
      expect(auditTable?.migrated).toBe(2)
    })

    it("targetDb 数据真正写入 (非仅统计)", async () => {
      const legacyState = makeLegacyState()
      const targetState = createEmptyTargetDbState()
      const layer = DataMigrationTestLive(legacyState, targetState, { mockEnv: {} })
      const program = Effect.gen(function* () {
        const svc = yield* DataMigrationService
        yield* svc.migrate(makeConfig())
      })
      await Effect.runPromise(Effect.provide(program, layer))
      // 验证 targetState 真有数据写入
      expect(targetState.sessions.size).toBeGreaterThanOrEqual(2)
      expect(targetState.memories.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe("verifyResult 辅助函数", () => {
    it("通过场景返回 passed=true", () => {
      const result = {
        startedAt: 1,
        finishedAt: 2,
        tables: [
          { table: "session", sourceRows: 2, targetRowsBefore: 0, targetRowsAfter: 2, migrated: 2, skipped: 0, failed: 0, errors: [] },
        ],
        semanticLoss: {
          memoriesOrphanedCount: 0,
          auditLogsToEventsCount: 0,
          timestampPrecisionLossCount: 0,
          windowsPathNormalizedCount: 0,
          repomapCacheStrategy: "rebuild",
          dataMigrationDedupBefore: 0,
          dataMigrationDedupAfter: 0,
        },
        configMigration: { configFilesMigrated: 0, envVarMappings: [] },
        schemaSync: { executed: true, appliedMigrations: 37, skippedMigrations: 0, dieInterrupted: false, errors: [] },
        totalMigrated: 2,
        totalFailed: 0,
        success: true,
      }
      const v = verifyResult(result)
      expect(v.passed).toBe(true)
      expect(v.failures.length).toBe(0)
    })

    it("失败场景返回 passed=false 含失败原因", () => {
      const result = {
        startedAt: 1,
        finishedAt: 2,
        tables: [
          { table: "session", sourceRows: 5, targetRowsBefore: 0, targetRowsAfter: 2, migrated: 2, skipped: 0, failed: 3, errors: ["e1"] },
        ],
        semanticLoss: {
          memoriesOrphanedCount: 0,
          auditLogsToEventsCount: 0,
          timestampPrecisionLossCount: 0,
          windowsPathNormalizedCount: 0,
          repomapCacheStrategy: "rebuild",
          dataMigrationDedupBefore: 0,
          dataMigrationDedupAfter: 0,
        },
        configMigration: { configFilesMigrated: 0, envVarMappings: [] },
        schemaSync: { executed: false, appliedMigrations: 0, skippedMigrations: 0, dieInterrupted: true, errors: ["die"] },
        totalMigrated: 2,
        totalFailed: 3,
        success: false,
      }
      const v = verifyResult(result)
      expect(v.passed).toBe(false)
      expect(v.failures.length).toBeGreaterThan(0)
    })
  })

  describe("DEFAULT_MIGRATION_CONFIG", () => {
    it("含 batchSize 与 skipExisting 字段", () => {
      expect(DEFAULT_MIGRATION_CONFIG).toBeDefined()
      expect(typeof DEFAULT_MIGRATION_CONFIG.batchSize).toBe("number")
      expect(typeof DEFAULT_MIGRATION_CONFIG.skipExisting).toBe("boolean")
    })

    it("含 source/target 路径字段", () => {
      expect(typeof DEFAULT_MIGRATION_CONFIG.sourceConfigDir).toBe("string")
      expect(typeof DEFAULT_MIGRATION_CONFIG.targetConfigDir).toBe("string")
      expect(typeof DEFAULT_MIGRATION_CONFIG.targetDbUrl).toBe("string")
    })
  })
})
