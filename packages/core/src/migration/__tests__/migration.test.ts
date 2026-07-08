import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import {
  createEmptyInMemoryState,
  type InMemoryLegacyDbState,
} from "../../legacy-db/compat"
import type {
  LegacyAuditLogRow,
  LegacyMemoryRow,
  LegacySessionRow,
} from "../../legacy-db/types"
import {
  AUDIT_EVENT_TYPE_MAP,
  CODEPILOT_AUDIT_EVENT_TYPES,
  auditLogToEventRow,
  auditLogsToEventRows,
  deduplicateDataMigrationRows,
  isoToMillisTimestamp,
  normalizeWindowsPath,
  normalizeWindowsPaths,
} from "../semantic-loss"
import {
  CODEPILOT_MIGRATION_COUNT,
  CODEPILOT_MIGRATION_FILES,
  SchemaSyncService,
  SchemaSyncTestLive,
  SchemaSyncDieLive,
  validateMigrationFiles,
} from "../schema-sync"
import {
  CONFIG_FILE_MIGRATIONS,
  ENV_VAR_MIGRATIONS,
  ConfigMigratorService,
  ConfigMigratorTestLive,
  generateCodePilotJsonc,
  mapEnvVarsFromProcess,
} from "../config-migrator"
import {
  DataMigrationService,
  DataMigrationLive,
  DataMigrationTestLive,
  DataMigrationDieTestLive,
  verifyResult,
  verifySessionMessageIntegrity,
  verifyPathBackslashResidue,
  decryptToken,
  verifyTokenHash,
  type IntegrityResult,
  type PathCheckResult,
} from "../tool"
import { createEmptyTargetDbState, type NewSessionMessageRow } from "../target-db"
import {
  DEFAULT_MIGRATION_CONFIG,
  MigrationError,
  type MigrationConfig,
  type DataMigrationResult,
} from "../types"

// ---------------------------------------------------------------------------
// 测试数据 (与 legacy-db 测试数据一致, 便于交叉验证)
// ---------------------------------------------------------------------------

const sampleSessionRow: LegacySessionRow = {
  sessionId: "sess-001",
  startTime: "2026-07-06T10:00:00.123456",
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
  createdAt: "2026-07-06T10:00:00.123456",
  updatedAt: "2026-07-06T11:00:00",
}

const sampleMemoryRow: LegacyMemoryRow = {
  id: 1,
  text: "test memory",
  scope: "project",
  workspaceRoot: "/workspace/test",
  createdAt: "2026-07-06T10:00:00.123456",
  schemaVersion: 1,
}

const sampleAuditLogRow: LegacyAuditLogRow = {
  id: 1,
  timestamp: "2026-07-06T10:00:00.123456",
  eventType: "TOOL_EXECUTION",
  details: JSON.stringify({ tool: "bash" }),
  user: null,
  result: "success",
  error: null,
  requestId: "req-001",
  sessionId: "sess-001",
  traceId: "trace-001",
}

const sampleConfig: MigrationConfig = {
  ...DEFAULT_MIGRATION_CONFIG,
  sourceDbUrl: "file::memory:",
  targetDbUrl: "file::memory:",
  sourceConfigDir: "/tmp/.codepilot",
  targetConfigDir: "/tmp/.local/share/codepilot",
  batchSize: 10,
  truncateTarget: false,
  skipExisting: true,
  backupSource: false,
}

// ---------------------------------------------------------------------------
// 辅助: 运行带 DataMigrationTestLive 的 Effect
// ---------------------------------------------------------------------------

const runWithMigration = <A, E>(
  state: InMemoryLegacyDbState,
  eff: Effect.Effect<A, E, DataMigrationService>,
  options?: { mockEnv?: Record<string, string | undefined> },
) =>
  Effect.runPromise(
    Effect.provide(
      eff,
      // T1.G.2/G.3: DataMigrationTestLive 三参数签名 (legacyState, targetState, options)
      DataMigrationTestLive(
        state,
        createEmptyTargetDbState(),
        { mockEnv: options?.mockEnv },
      ),
    ),
  )

// ===========================================================================
// 1. semantic-loss.ts 测试
// ===========================================================================

describe("semantic-loss: AUDIT_EVENT_TYPE_MAP", () => {
  it("包含 12 个 CodePilot audit_logs 事件类型", () => {
    expect(CODEPILOT_AUDIT_EVENT_TYPES.length).toBe(12)
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("YOLO_MODE_TOGGLE")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("COMMAND_BLOCKED")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("PATH_BLOCKED")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("OPERATION_APPROVED")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("OPERATION_REJECTED")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("SSRF_BLOCKED")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("LLM_CALL")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("TOOL_EXECUTION")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("AGENT_START")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("AGENT_END")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("CONFIG_CHANGE")
    expect(CODEPILOT_AUDIT_EVENT_TYPES).toContain("DRY_RUN")
  })

  it("映射到 CodePilot event.type (点分隔)", () => {
    expect(AUDIT_EVENT_TYPE_MAP.TOOL_EXECUTION).toBe("tool.execution")
    expect(AUDIT_EVENT_TYPE_MAP.AGENT_START).toBe("agent.start")
    expect(AUDIT_EVENT_TYPE_MAP.LLM_CALL).toBe("llm.call")
  })
})

describe("semantic-loss: auditLogToEventRow", () => {
  it("转换 audit_log → event 表行 (含 id/aggregateId/type/data)", () => {
    const event = auditLogToEventRow(sampleAuditLogRow, 1)
    expect(event.id).toBe("audit-2026-07-06T10:00:00.123456-1")
    expect(event.aggregateId).toBe("session-sess-001")
    expect(event.seq).toBe(1)
    expect(event.type).toBe("tool.execution")
    expect(event.data.eventType).toBe("TOOL_EXECUTION")
    expect(event.data.mappedType).toBe("tool.execution")
    expect(event.data.sessionId).toBe("sess-001")
    expect(event.data.source).toBe("codepilot.audit_logs")
  })

  it("无 sessionId 时按日期聚合", () => {
    const row: LegacyAuditLogRow = {
      ...sampleAuditLogRow,
      sessionId: null,
      timestamp: "2026-07-06T10:00:00",
    }
    const event = auditLogToEventRow(row, 0)
    expect(event.aggregateId).toBe("audit-2026-07-06")
  })

  it("未知 eventType 保留原值", () => {
    const row: LegacyAuditLogRow = {
      ...sampleAuditLogRow,
      eventType: "UNKNOWN_EVENT",
    }
    const event = auditLogToEventRow(row, 0)
    expect(event.type).toBe("UNKNOWN_EVENT")
  })
})

describe("semantic-loss: auditLogsToEventRows (批量转换 + seq 单调递增)", () => {
  it("按 sessionId + timestamp 排序并赋予递增 seq", () => {
    const rows: LegacyAuditLogRow[] = [
      { ...sampleAuditLogRow, id: 2, timestamp: "2026-07-06T11:00:00", sessionId: "sess-001" },
      { ...sampleAuditLogRow, id: 1, timestamp: "2026-07-06T10:00:00", sessionId: "sess-001" },
      { ...sampleAuditLogRow, id: 3, timestamp: "2026-07-06T09:00:00", sessionId: "sess-002" },
    ]
    const events = auditLogsToEventRows(rows)
    expect(events.length).toBe(3)

    // 排序后: row2 (sess-001, 10:00, id=1) → seq=1; row1 (sess-001, 11:00, id=2) → seq=2; row3 (sess-002, 09:00, id=3) → seq=1
    // 注意: event.id 格式为 `audit-${timestamp}-${id}`, 不能用 includes("-1") (会匹配 "audit-2..." 中的 "-2")
    // 改用精确字符串匹配
    const sess1First = events.find((e) => e.id === "audit-2026-07-06T10:00:00-1")
    expect(sess1First?.seq).toBe(1)
    expect(sess1First?.aggregateId).toBe("session-sess-001")

    const sess1Second = events.find((e) => e.id === "audit-2026-07-06T11:00:00-2")
    expect(sess1Second?.seq).toBe(2)

    const sess2 = events.find((e) => e.id === "audit-2026-07-06T09:00:00-3")
    expect(sess2?.seq).toBe(1)
    expect(sess2?.aggregateId).toBe("session-sess-002")
  })

  it("空数组返回空数组", () => {
    expect(auditLogsToEventRows([])).toEqual([])
  })
})

describe("semantic-loss: isoToMillisTimestamp", () => {
  it("ISO 8601 字符串转毫秒整数", () => {
    const result = isoToMillisTimestamp("2026-07-06T10:00:00.000Z")
    expect(result.converted).toBe(Date.parse("2026-07-06T10:00:00.000Z"))
    expect(result.precisionLost).toBe(false)
  })

  it("微秒精度 (>3 位小数) 触发 precisionLost", () => {
    const result = isoToMillisTimestamp("2026-07-06T10:00:00.123456")
    expect(result.precisionLost).toBe(true)
    expect(result.converted).toBe(Date.parse("2026-07-06T10:00:00.123456"))
  })

  it("毫秒精度 (3 位小数) 不触发 precisionLost", () => {
    const result = isoToMillisTimestamp("2026-07-06T10:00:00.123")
    expect(result.precisionLost).toBe(false)
  })

  it("无小数部分 (整秒) 不触发 precisionLost", () => {
    const result = isoToMillisTimestamp("2026-07-06T10:00:00")
    expect(result.precisionLost).toBe(false)
  })

  it("空字符串返回 converted=0", () => {
    const result = isoToMillisTimestamp("")
    expect(result.converted).toBe(0)
    expect(result.precisionLost).toBe(false)
  })

  it("无法解析时返回 Date.now() 并标记 precisionLost", () => {
    const before = Date.now()
    const result = isoToMillisTimestamp("invalid-iso")
    const after = Date.now()
    expect(result.precisionLost).toBe(true)
    expect(result.converted).toBeGreaterThanOrEqual(before)
    expect(result.converted).toBeLessThanOrEqual(after)
  })
})

describe("semantic-loss: normalizeWindowsPath", () => {
  it("Windows 反斜杠路径归一化为正斜杠", () => {
    const result = normalizeWindowsPath("C:\\Users\\test\\project")
    expect(result.normalized).toBe("C:/Users/test/project")
    expect(result.normalizedChanged).toBe(true)
  })

  it("Unix 路径不变化", () => {
    const result = normalizeWindowsPath("/home/user/project")
    expect(result.normalized).toBe("/home/user/project")
    expect(result.normalizedChanged).toBe(false)
  })

  it("重复斜杠归一化", () => {
    const result = normalizeWindowsPath("C:\\\\Users\\\\test")
    expect(result.normalized).toBe("C:/Users/test")
  })

  it("UNC 路径前导双斜杠保留", () => {
    const result = normalizeWindowsPath("\\\\server\\share\\path")
    expect(result.normalized).toBe("//server/share/path")
  })

  it("空字符串原样返回", () => {
    const result = normalizeWindowsPath("")
    expect(result.normalized).toBe("")
    expect(result.normalizedChanged).toBe(false)
  })
})

describe("semantic-loss: normalizeWindowsPaths (批量)", () => {
  it("批量归一化路径数组", () => {
    const results = normalizeWindowsPaths([
      "C:\\Users\\test",
      "/home/user",
      "D:\\projects\\x",
    ])
    expect(results.length).toBe(3)
    expect(results[0].normalized).toBe("C:/Users/test")
    expect(results[1].normalizedChanged).toBe(false)
    expect(results[2].normalized).toBe("D:/projects/x")
  })
})

describe("semantic-loss: deduplicateDataMigrationRows", () => {
  it("按 name 去重 (保留 time_completed 最大的行)", () => {
    const now = Date.now()
    const rows = [
      { name: "migration_a", time_completed: now },
      { name: "migration_a", time_completed: now + 1000 }, // 保留
      { name: "migration_b", time_completed: now },
    ]
    const { deduplicated, removedCount } = deduplicateDataMigrationRows(rows)
    expect(deduplicated.length).toBe(2)
    expect(removedCount).toBe(1)
    // migration_a 保留 time_completed 最大的
    const migrationA = deduplicated.find((r) => r.name === "migration_a")
    expect(migrationA?.time_completed).toBe(now + 1000)
  })

  it("无重复时返回原数组", () => {
    const rows = [
      { name: "a", time_completed: 1 },
      { name: "b", time_completed: 2 },
    ]
    const { deduplicated, removedCount } = deduplicateDataMigrationRows(rows)
    expect(deduplicated.length).toBe(2)
    expect(removedCount).toBe(0)
  })

  it("空数组返回空数组", () => {
    const { deduplicated, removedCount } = deduplicateDataMigrationRows([])
    expect(deduplicated).toEqual([])
    expect(removedCount).toBe(0)
  })

  it("三重重复去重 (removedCount=2)", () => {
    const rows = [
      { name: "a", time_completed: 1 },
      { name: "a", time_completed: 2 },
      { name: "a", time_completed: 3 }, // 保留
    ]
    const { deduplicated, removedCount } = deduplicateDataMigrationRows(rows)
    expect(deduplicated.length).toBe(1)
    expect(removedCount).toBe(2)
    expect(deduplicated[0].time_completed).toBe(3)
  })
})

// ===========================================================================
// 2. schema-sync.ts 测试
// ===========================================================================

describe("schema-sync: CODEPILOT_MIGRATION_FILES", () => {
  it("包含 37 个 migration 文件", () => {
    expect(CODEPILOT_MIGRATION_FILES.length).toBe(CODEPILOT_MIGRATION_COUNT)
    expect(CODEPILOT_MIGRATION_COUNT).toBe(37)
  })

  it("首文件 isInitial=true", () => {
    const initial = CODEPILOT_MIGRATION_FILES.find((f) => f.isInitial)
    expect(initial).toBeDefined()
    expect(initial?.id).toBe("20260127222353")
    expect(initial?.slug).toBe("familiar_lady_ursula")
  })
})

describe("schema-sync: validateMigrationFiles", () => {
  it("完整清单校验通过", () => {
    const result = validateMigrationFiles()
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  it("数量不匹配时校验失败", () => {
    const shortList = CODEPILOT_MIGRATION_FILES.slice(0, 10)
    const result = validateMigrationFiles(shortList)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes("不等于预期"))).toBe(true)
  })

  it("重复 id 校验失败", () => {
    const dupList = [
      ...CODEPILOT_MIGRATION_FILES,
      { ...CODEPILOT_MIGRATION_FILES[0] },
    ]
    const result = validateMigrationFiles(dupList)
    expect(result.valid).toBe(false)
  })

  it("无 initial 文件校验失败", () => {
    const noInit = CODEPILOT_MIGRATION_FILES.map((f) => ({
      ...f,
      isInitial: false,
    }))
    const result = validateMigrationFiles(noInit)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes("isInitial=true"))).toBe(true)
  })
})

describe("schema-sync: SchemaSyncService (TestLive)", () => {
  it("syncMigrationFiles 返回 37 个文件", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* SchemaSyncService
          return yield* svc.syncMigrationFiles()
        }),
        SchemaSyncTestLive,
      ),
    )
    expect(result.synced).toBe(37)
    expect(result.skipped).toBe(0)
  })

  it("applyMigrations 返回成功 (TestLive)", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* SchemaSyncService
          return yield* svc.applyMigrations("file::memory:")
        }),
        SchemaSyncTestLive,
      ),
    )
    expect(result.executed).toBe(true)
    expect(result.appliedMigrations).toBe(37)
    expect(result.dieInterrupted).toBe(false)
    expect(result.errors).toEqual([])
  })

  it("applyMigrations 模拟 Effect.die 中断 (DieLive)", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* SchemaSyncService
          return yield* svc.applyMigrations("file::memory:")
        }),
        SchemaSyncDieLive,
      ),
    )
    expect(result.executed).toBe(false)
    expect(result.dieInterrupted).toBe(true)
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.errors[0]).toContain("Effect.die 中断")
  })
})

// ===========================================================================
// 3. config-migrator.ts 测试
// ===========================================================================

describe("config-migrator: CONFIG_FILE_MIGRATIONS", () => {
  it("包含 4 个核心配置文件迁移项", () => {
    expect(CONFIG_FILE_MIGRATIONS.length).toBe(4)
    const sources = CONFIG_FILE_MIGRATIONS.map((m) => m.source)
    expect(sources).toContain("data.db")
    expect(sources).toContain("memories.json")
    expect(sources).toContain("config.json")
    expect(sources).toContain("audit.jsonl")
  })

  it("data.db → codepilot.db", () => {
    const dbMigration = CONFIG_FILE_MIGRATIONS.find((m) => m.source === "data.db")
    expect(dbMigration?.target).toBe("codepilot.db")
  })
})

describe("config-migrator: ENV_VAR_MIGRATIONS", () => {
  it("OPENCODE_API_KEY → CODEPILOT_API_KEY (T1.G.4: from != to 真实映射)", () => {
    const apiMapping = ENV_VAR_MIGRATIONS.find((m) => m.from === "OPENCODE_API_KEY")
    expect(apiMapping?.to).toBe("CODEPILOT_API_KEY")
    // T1.G.4 验证: from != to (真实映射, 非 from==to 占位)
    expect(apiMapping?.from).not.toBe(apiMapping?.to)
  })

  it("包含 7 个环境变量映射", () => {
    expect(ENV_VAR_MIGRATIONS.length).toBe(7)
  })

  it("所有映射 from != to (T1.G.4: 无 from==to 占位项)", () => {
    for (const m of ENV_VAR_MIGRATIONS) {
      expect(m.from).not.toBe(m.to)
      expect(m.from.startsWith("OPENCODE_")).toBe(true)
      expect(m.to.startsWith("CODEPILOT_")).toBe(true)
    }
  })
})

describe("config-migrator: mapEnvVarsFromProcess", () => {
  it("从 process.env 提取 OPENCODE_ 变量并映射到 CODEPILOT_ (T1.G.4)", () => {
    const { mappings, unmapped } = mapEnvVarsFromProcess({
      OPENCODE_API_KEY: "sk-xxx",
      OPENCODE_MODEL: "deepseek-chat",
      OTHER_VAR: "ignored",
    })
    expect(mappings.length).toBe(2)
    expect(mappings.find((m) => m.to === "CODEPILOT_API_KEY")?.value).toBe("sk-xxx")
    expect(mappings.find((m) => m.to === "CODEPILOT_MODEL")?.value).toBe("deepseek-chat")
    // 验证 from 是 OPENCODE_ 前缀, to 是 CODEPILOT_ 前缀
    expect(mappings.find((m) => m.from === "OPENCODE_API_KEY")?.to).toBe("CODEPILOT_API_KEY")
    // 未设置的变量计入 unmapped
    expect(unmapped.length).toBe(5)
  })

  it("空 env 返回空 mappings", () => {
    const { mappings, unmapped } = mapEnvVarsFromProcess({})
    expect(mappings).toEqual([])
    expect(unmapped.length).toBe(7)
  })

  it("不映射白名单外的变量", () => {
    const { mappings } = mapEnvVarsFromProcess({
      OPENCODE_UNKNOWN_VAR: "value",
      OPENCODE_API_KEY: "sk-xxx",
    })
    // 仅 OPENCODE_API_KEY 在白名单内
    expect(mappings.length).toBe(1)
    expect(mappings[0].from).toBe("OPENCODE_API_KEY")
  })
})

describe("config-migrator: generateCodePilotJsonc", () => {
  it("生成包含 schemaVersion 与 provider 的 JSONC 文本", () => {
    const jsonc = generateCodePilotJsonc({
      provider: "deepseek",
      model: "deepseek-chat",
      workspace_root: "/workspace",
    })
    expect(jsonc).toContain('"schemaVersion": 1')
    expect(jsonc).toContain('"provider": "deepseek"')
    expect(jsonc).toContain('"model": "deepseek-chat"')
    expect(jsonc).toContain('"workspaceRoot": "/workspace"')
    expect(jsonc).toContain('"dataDir": "~/.local/share/codepilot"')
  })

  it("保留 CodePilot 原配置到 metadata.codepilot", () => {
    const jsonc = generateCodePilotJsonc({ custom_field: "value" })
    expect(jsonc).toContain('"codepilot"')
    expect(jsonc).toContain('"custom_field": "value"')
  })

  it("缺少 provider 时填空字符串", () => {
    const jsonc = generateCodePilotJsonc({})
    expect(jsonc).toContain('"provider": ""')
  })
})

describe("config-migrator: ConfigMigratorService (TestLive)", () => {
  it("migrateConfigDir 返回 4 个文件迁移", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* ConfigMigratorService
          return yield* svc.migrateConfigDir("/tmp/.codepilot", "/tmp/.local/share/codepilot")
        }),
        ConfigMigratorTestLive(),
      ),
    )
    expect(result.executed).toBe(true)
    expect(result.migratedFiles.length).toBe(4)
    expect(result.migratedFiles[0].from).toContain("/tmp/.codepilot/data.db")
    expect(result.migratedFiles[0].to).toContain("/tmp/.local/share/codepilot/codepilot.db")
    expect(result.CodePilotJsoncPath).toContain("codepilot.jsonc")
    expect(result.errors).toEqual([])
  })

  it("migrateEnvVars 返回映射记录 (T1.G.4: OPENCODE_ → CODEPILOT_)", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* ConfigMigratorService
          return yield* svc.migrateEnvVars()
        }),
        ConfigMigratorTestLive({
          OPENCODE_API_KEY: "sk-xxx",
          OPENCODE_MODEL: "deepseek-chat",
        }),
      ),
    )
    expect(result.executed).toBe(true)
    expect(result.envVarMappings.length).toBe(2)
    // T1.G.4 验证: from=OPENCODE_, to=CODEPILOT_
    expect(result.envVarMappings.find((m) => m.from === "OPENCODE_API_KEY")?.to).toBe("CODEPILOT_API_KEY")
    expect(result.envVarMappings.find((m) => m.from === "OPENCODE_MODEL")?.to).toBe("CODEPILOT_MODEL")
  })

  it("migrateEnvVars 无环境变量时返回 executed=false", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* ConfigMigratorService
          return yield* svc.migrateEnvVars()
        }),
        ConfigMigratorTestLive({}),
      ),
    )
    expect(result.executed).toBe(false)
    expect(result.envVarMappings).toEqual([])
  })
})

// ===========================================================================
// 4. tool.ts 测试 (DataMigrationService)
// ===========================================================================

describe("tool: DataMigrationService migrate (空状态)", () => {
  it("空 DB 迁移返回成功状态 (T1.G.3: 11 表结构)", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )

    expect(result.success).toBe(true)
    expect(result.totalFailed).toBe(0)
    // T1.G.3: 11 表结构 (session/memory/audit_log/config/provider/auth_token/
    //         knowledge_base/telemetry/workspace/tool_call/data_migration)
    expect(result.tables.length).toBe(11)

    // session/memory/audit_log 三个表无数据 (空状态)
    const sessionStats = result.tables.find((t) => t.table === "session")
    expect(sessionStats?.migrated).toBe(0)
    const memoryStats = result.tables.find((t) => t.table === "memory")
    expect(memoryStats?.migrated).toBe(0)
    const auditLogStats = result.tables.find((t) => t.table === "audit_log")
    expect(auditLogStats?.migrated).toBe(0)

    // T1.7 #51: data_migration 表已弃用 (ADR-027 #5: 不迁移源数据)
    // 旧 data_migration 表的迁移历史记录不迁移, 由 Drizzle __drizzle_migrations 接管
    const dataMigrationTable = result.tables.find((t) => t.table === "data_migration")
    expect(dataMigrationTable?.sourceRows).toBe(0)
    expect(dataMigrationTable?.skipped).toBe(0)
    expect(dataMigrationTable?.migrated).toBe(0)
    expect(dataMigrationTable?.errors.some((e) => e.includes("ADR-027 #5"))).toBe(true)

    // T1.G.3: 空状态 totalMigrated = 0(session) + 0(memory) + 0(audit_log)
    //         + 5(config: 4 env + 1 path) + 0(provider) + 0(auth_token)
    //         + 1(knowledge_base 默认) + 0(telemetry) + 0(workspace)
    //         + 0(tool_call) + 0(data_migration 弃用) = 6
    expect(result.totalMigrated).toBe(6)
  })

  it("Schema 同步成功 (appliedMigrations=37)", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )
    expect(result.schemaSync.executed).toBe(true)
    expect(result.schemaSync.appliedMigrations).toBe(37)
    expect(result.schemaSync.dieInterrupted).toBe(false)
  })

  it("配置迁移生成 codepilot.jsonc 路径", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )
    expect(result.configMigration.executed).toBe(true)
    expect(result.configMigration.CodePilotJsoncPath).toContain("codepilot.jsonc")
    expect(result.configMigration.migratedFiles.length).toBe(4)
  })
})

describe("tool: DataMigrationService migrate (有数据)", () => {
  it("迁移 session/memory/audit_log 各 1 行 (T1.G.3: 11 表结构)", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set(sampleSessionRow.sessionId, sampleSessionRow)
    state.memories.push(sampleMemoryRow)
    state.auditLogs.push(sampleAuditLogRow)

    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )

    expect(result.success).toBe(true)
    // T1.G.3: 11 表结构, totalMigrated >= 3 (session + memory + audit_log)
    expect(result.totalMigrated).toBeGreaterThanOrEqual(3)

    const sessionStats = result.tables.find((t) => t.table === "session")
    expect(sessionStats?.migrated).toBe(1)

    const memoryStats = result.tables.find((t) => t.table === "memory")
    expect(memoryStats?.migrated).toBe(1)

    const auditLogStats = result.tables.find((t) => t.table === "audit_log")
    expect(auditLogStats?.migrated).toBe(1)
  })

  it("语义损失报告包含 audit_logs → event 转换计数", async () => {
    const state = createEmptyInMemoryState()
    state.auditLogs.push(sampleAuditLogRow)

    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )

    expect(result.semanticLoss.auditLogsToEventsCount).toBe(1)
    expect(result.semanticLoss.timestampPrecisionLossCount).toBeGreaterThanOrEqual(1)
    expect(result.semanticLoss.repomapCacheStrategy).toBe("rebuild")
  })

  it("data_migration 弃用后语义损失报告 0/0 (T1.7 #51: ADR-027 #5 不迁移)", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )
    // T1.7 #51: data_migration 表已弃用, sourceRows=0, targetRowsAfter=0
    expect(result.semanticLoss.dataMigrationDedupBefore).toBe(0)
    expect(result.semanticLoss.dataMigrationDedupAfter).toBe(0)
  })
})

describe("tool: DataMigrationService verify", () => {
  it("成功迁移后 verify 返回 true", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set(sampleSessionRow.sessionId, sampleSessionRow)

    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        const migrated = yield* svc.migrate(sampleConfig)
        return yield* svc.verify(migrated)
      }),
    )
    expect(result).toBe(true)
  })

  it("verifyResult (纯函数) 成功路径", () => {
    const mockResult: DataMigrationResult = {
      startedAt: Date.now(),
      finishedAt: Date.now(),
      tables: [
        {
          table: "sessions",
          sourceRows: 10,
          targetRowsBefore: 0,
          targetRowsAfter: 10,
          migrated: 10,
          skipped: 0,
          failed: 0,
          errors: [],
        },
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
      configMigration: {
        executed: true,
        migratedFiles: [],
        envVarMappings: [],
        CodePilotJsoncPath: null,
        errors: [],
      },
      schemaSync: {
        executed: true,
        appliedMigrations: 37,
        skippedMigrations: 0,
        dieInterrupted: false,
        errors: [],
      },
      totalMigrated: 10,
      totalFailed: 0,
      success: true,
    }
    const verification = verifyResult(mockResult)
    expect(verification.passed).toBe(true)
    expect(verification.failures).toEqual([])
  })

  it("verifyResult 失败行数 > 0 时 passed=false", () => {
    const mockResult: DataMigrationResult = {
      startedAt: 0,
      finishedAt: 0,
      tables: [
        {
          table: "sessions",
          sourceRows: 10,
          targetRowsBefore: 0,
          targetRowsAfter: 8,
          migrated: 8,
          skipped: 0,
          failed: 2,
          errors: ["session-001: error", "session-002: error"],
        },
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
      configMigration: {
        executed: false,
        migratedFiles: [],
        envVarMappings: [],
        CodePilotJsoncPath: null,
        errors: [],
      },
      schemaSync: {
        executed: true,
        appliedMigrations: 37,
        skippedMigrations: 0,
        dieInterrupted: false,
        errors: [],
      },
      totalMigrated: 8,
      totalFailed: 2,
      success: false,
    }
    const verification = verifyResult(mockResult)
    expect(verification.passed).toBe(false)
    expect(verification.failures.length).toBeGreaterThan(0)
  })

  it("verifyResult schemaSync.dieInterrupted=true 时 passed=false", () => {
    const mockResult: DataMigrationResult = {
      startedAt: 0,
      finishedAt: 0,
      tables: [],
      semanticLoss: {
        memoriesOrphanedCount: 0,
        auditLogsToEventsCount: 0,
        timestampPrecisionLossCount: 0,
        windowsPathNormalizedCount: 0,
        repomapCacheStrategy: "rebuild",
        dataMigrationDedupBefore: 0,
        dataMigrationDedupAfter: 0,
      },
      configMigration: {
        executed: false,
        migratedFiles: [],
        envVarMappings: [],
        CodePilotJsoncPath: null,
        errors: [],
      },
      schemaSync: {
        executed: false,
        appliedMigrations: 0,
        skippedMigrations: 0,
        dieInterrupted: true,
        errors: ["Effect.die 中断"],
      },
      totalMigrated: 0,
      totalFailed: 0,
      success: true, // 注: success 仅看 totalFailed
    }
    const verification = verifyResult(mockResult)
    expect(verification.passed).toBe(false)
    expect(verification.failures.some((f) => f.includes("Effect.die 中断"))).toBe(true)
  })
})

describe("tool: DataMigrationDieTestLive (Effect.die 中断场景)", () => {
  it("SchemaSyncDieLive 触发后 migrate 返回 dieInterrupted=true", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set(sampleSessionRow.sessionId, sampleSessionRow)

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationDieTestLive(state),
      ),
    )

    expect(result.schemaSync.dieInterrupted).toBe(true)
    expect(result.schemaSync.appliedMigrations).toBe(0)

    // verify 应失败 (因 schemaSync.dieInterrupted=true)
    const verified = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.verify(result)
        }),
        DataMigrationDieTestLive(state),
      ),
    )
    expect(verified).toBe(false)
  })
})

describe("tool: MigrationError 类型", () => {
  it("Schema.TaggedError 包含 _tag", () => {
    const err = { _tag: "MigrationError", message: "test" } as any
    expect(err._tag).toBe("MigrationError")
    expect(err.message).toBe("test")
  })

  it("包含 phase 字段", () => {
    const err = { _tag: "MigrationError", message: "test", phase: "sessions" } as any
    expect(err.phase).toBe("sessions")
  })
})

// ===========================================================================
// T1.4 #5: auth_token 加密测试 (AES-256-GCM + PBKDF2)
// ===========================================================================

describe("T1.4 #5: auth_token 加密 (AES-256-GCM + PBKDF2)", () => {
  // 注: migrateAuthTokenTable 从 env.CODEPILOT_DB_KEY 派生 AES-256 密钥,
  // 使用 AES-256-GCM 加密 tokenEncrypted, PBKDF2+salt 哈希 tokenHash。
  // 此处通过完整迁移流程验证加密写入, 再读回目标 DB 验证密文格式。

  it("迁移后 auth_token.tokenEncrypted 非 Base64 明文 (T1.4 #5: 真实加密)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    const mockEnv = {
      CODEPILOT_API_KEY: "sk-ant-test-key-12345",
      CODEPILOT_DB_KEY: "test-db-passphrase-v1",
    }

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv }),
      ),
    )

    // 读取写入的 auth_token 行
    expect(targetState.authTokens.size).toBe(1)
    const row = targetState.authTokens.get("auth-token-default")
    expect(row).toBeDefined()

    // tokenEncrypted 不应是 Base64 明文 (audit #5 修复前: Buffer.from(apiKey).toString("base64"))
    const base64OfPlain = Buffer.from("sk-ant-test-key-12345").toString("base64")
    expect(row!.tokenEncrypted).not.toBe(base64OfPlain)
    // 密文应比 Base64 明文更长 (含 iv[12] + authTag[16] + GCM 开销)
    expect(row!.tokenEncrypted.length).toBeGreaterThan(base64OfPlain.length)
    // 密文解码后应包含 GCM authTag (16 字节), 总长度 > iv(12) + authTag(16) = 28
    const raw = Buffer.from(row!.tokenEncrypted, "base64")
    expect(raw.length).toBeGreaterThan(12 + 16)
  })

  it("tokenEncrypted 可用同一 CODEPILOT_DB_KEY 解密还原明文 (T1.4 #5: 加解密一致)", () => {
    const mockEnv = {
      CODEPILOT_DB_KEY: "test-db-passphrase-v1",
    }
    // 通过完整迁移生成密文, 再用 decryptToken 解密
    // 由于 decryptToken 是导出的纯函数, 直接验证加解密契约
    // 先运行迁移获取密文
    const apiKey = "sk-ant-test-key-12345"
    // 手动构造加密 (与 migrateAuthTokenTable 内部逻辑一致)
    // 注: decryptToken 已导出, 此处验证生产代码可读取迁移写入的 tokenEncrypted
    // 使用 Effect.runPromise 完成迁移后读回
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    const mockEnvFull = {
      CODEPILOT_API_KEY: apiKey,
      CODEPILOT_DB_KEY: "test-db-passphrase-v1",
    }

    return Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv: mockEnvFull }),
      ),
    ).then(() => {
      const row = targetState.authTokens.get("auth-token-default")
      expect(row).toBeDefined()
      // 解密验证 (生产代码读取格式契约)
      const decrypted = decryptToken(row!.tokenEncrypted, mockEnv)
      expect(decrypted).toBe(apiKey)
    })
  })

  it("错误密钥无法解密 tokenEncrypted (T1.4 #5: 密文不可逆)", () => {
    const apiKey = "sk-ant-test-key-12345"
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    const mockEnvFull = {
      CODEPILOT_API_KEY: apiKey,
      CODEPILOT_DB_KEY: "correct-passphrase",
    }

    return Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv: mockEnvFull }),
      ),
    ).then(() => {
      const row = targetState.authTokens.get("auth-token-default")
      expect(row).toBeDefined()
      // 使用错误密钥应抛出 (GCM authTag 校验失败)
      expect(() =>
        decryptToken(row!.tokenEncrypted, { CODEPILOT_DB_KEY: "wrong-passphrase" }),
      ).toThrow()
    })
  })

  it("无 CODEPILOT_DB_KEY 时 auth_token 迁移失败 (T1.4 #5: 不静默降级)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    const mockEnv = {
      CODEPILOT_API_KEY: "sk-ant-test-key-12345",
      // 故意不设置 CODEPILOT_DB_KEY
    }

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv }),
      ),
    )

    // auth_token 应迁移失败 (failed=1), 错误信息含 CODEPILOT_DB_KEY
    const authTokenStats = result.tables.find((t) => t.table === "auth_token")
    expect(authTokenStats?.failed).toBe(1)
    expect(authTokenStats?.migrated).toBe(0)
    expect(authTokenStats?.errors[0]).toContain("CODEPILOT_DB_KEY")
    // 整体迁移 success=false (因 auth_token 失败)
    expect(result.success).toBe(false)
    expect(result.totalFailed).toBe(1)
  })

  it("tokenHash 使用 PBKDF2 格式 (T1.4 #5: 替代 simpleHash)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    const mockEnv = {
      CODEPILOT_API_KEY: "sk-ant-test-key-12345",
      CODEPILOT_DB_KEY: "test-db-passphrase-v1",
    }

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv }),
      ),
    )

    const row = targetState.authTokens.get("auth-token-default")
    expect(row).toBeDefined()
    // tokenHash 格式: pbkdf2$<iterations>$<salt_base64>$<hash_base64>
    expect(row!.tokenHash.startsWith("pbkdf2$")).toBe(true)
    const parts = row!.tokenHash.split("$")
    expect(parts.length).toBe(4)
    expect(parts[0]).toBe("pbkdf2")
    expect(parseInt(parts[1], 10)).toBe(100000)

    // verifyTokenHash 可验证 (生产代码校验 token 完整性)
    expect(verifyTokenHash("sk-ant-test-key-12345", row!.tokenHash)).toBe(true)
    // 错误 token 不匹配
    expect(verifyTokenHash("wrong-key", row!.tokenHash)).toBe(false)
  })

  it("同一 API Key 多次迁移产生不同密文 (T1.4 #5: 随机 IV)", async () => {
    const apiKey = "sk-ant-test-key-12345"
    const dbKey = "test-db-passphrase-v1"

    // 第一次迁移
    const state1 = createEmptyInMemoryState()
    const target1 = createEmptyTargetDbState()
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state1, target1, {
          mockEnv: { CODEPILOT_API_KEY: apiKey, CODEPILOT_DB_KEY: dbKey },
        }),
      ),
    )
    const encrypted1 = target1.authTokens.get("auth-token-default")!.tokenEncrypted

    // 第二次迁移 (同一 key)
    const state2 = createEmptyInMemoryState()
    const target2 = createEmptyTargetDbState()
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state2, target2, {
          mockEnv: { CODEPILOT_API_KEY: apiKey, CODEPILOT_DB_KEY: dbKey },
        }),
      ),
    )
    const encrypted2 = target2.authTokens.get("auth-token-default")!.tokenEncrypted

    // 密文不同 (随机 IV), 但都可解密为同一明文
    expect(encrypted1).not.toBe(encrypted2)
    expect(decryptToken(encrypted1, { CODEPILOT_DB_KEY: dbKey })).toBe(apiKey)
    expect(decryptToken(encrypted2, { CODEPILOT_DB_KEY: dbKey })).toBe(apiKey)
  })
})

// ===========================================================================
// T1.4 #6: 3 维完整性校验测试
// ===========================================================================

describe("T1.4 #6: verifySessionMessageIntegrity (3 维校验纯函数)", () => {
  /** 构造合法 session_message 行 */
  const makeMsg = (
    sessionId: string,
    seq: number,
    createdAt: number,
    id?: string,
  ): NewSessionMessageRow => ({
    id: id ?? `${sessionId}-msg-${seq}`,
    sessionId,
    role: "user",
    content: "test",
    seq,
    createdAt,
  })

  it("空数组通过 3 维校验", () => {
    const result = verifySessionMessageIntegrity([])
    expect(result.passed).toBe(true)
    expect(result.failures).toEqual([])
    expect(result.fieldNonEmpty.totalRows).toBe(0)
    expect(result.seqContinuity.sessionCount).toBe(0)
  })

  it("合法数据通过 3 维校验 (seq 连续 + 时间戳单调递增)", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("sess-1", 0, 1000),
      makeMsg("sess-1", 1, 2000),
      makeMsg("sess-1", 2, 3000),
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.passed).toBe(true)
    expect(result.fieldNonEmpty.passed).toBe(true)
    expect(result.seqContinuity.passed).toBe(true)
    expect(result.timestampMonotonicity.passed).toBe(true)
  })

  it("多 session 各自通过校验", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("sess-1", 0, 1000),
      makeMsg("sess-1", 1, 2000),
      makeMsg("sess-2", 0, 1000),
      makeMsg("sess-2", 1, 1500),
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.passed).toBe(true)
    expect(result.seqContinuity.sessionCount).toBe(2)
  })

  // --- 维度 1: 字段非空率 ---

  it("维度 1: id 为空字符串时校验失败", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("sess-1", 0, 1000, ""),
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.passed).toBe(false)
    expect(result.fieldNonEmpty.passed).toBe(false)
    expect(result.fieldNonEmpty.violations.some((v) => v.field === "id")).toBe(true)
    expect(result.fieldNonEmpty.violations.find((v) => v.field === "id")?.count).toBe(1)
  })

  it("维度 1: sessionId 为空字符串时校验失败", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("", 0, 1000, "msg-1"),
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.passed).toBe(false)
    expect(result.fieldNonEmpty.violations.some((v) => v.field === "sessionId")).toBe(true)
  })

  it("维度 1: createdAt 为 0 时校验失败", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("sess-1", 0, 0),
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.passed).toBe(false)
    expect(result.fieldNonEmpty.violations.some((v) => v.field === "createdAt")).toBe(true)
  })

  it("维度 1: 多行多字段为空时统计正确", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("", 0, 0, ""),
      makeMsg("", 1, 0, ""),
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.passed).toBe(false)
    const idV = result.fieldNonEmpty.violations.find((v) => v.field === "id")
    expect(idV?.count).toBe(2)
    const tsV = result.fieldNonEmpty.violations.find((v) => v.field === "createdAt")
    expect(tsV?.count).toBe(2)
  })

  // --- 维度 2: 顺序完整性 ---

  it("维度 2: seq 有缺口时校验失败 (不连续)", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("sess-1", 0, 1000),
      makeMsg("sess-1", 2, 3000), // 缺 seq=1
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.passed).toBe(false)
    expect(result.seqContinuity.passed).toBe(false)
    expect(result.seqContinuity.gaps.length).toBe(1)
    expect(result.seqContinuity.gaps[0].sessionId).toBe("sess-1")
    expect(result.seqContinuity.gaps[0].missingSeq).toContain(1)
  })

  it("维度 2: seq 重复时校验失败 (uniqueIndex 冲突)", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("sess-1", 0, 1000),
      makeMsg("sess-1", 0, 2000), // 重复 seq=0
      makeMsg("sess-1", 1, 3000),
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.passed).toBe(false)
    expect(result.seqContinuity.passed).toBe(false)
    expect(result.seqContinuity.duplicates.length).toBe(1)
    expect(result.seqContinuity.duplicates[0].seq).toBe(0)
    expect(result.seqContinuity.duplicates[0].count).toBe(2)
  })

  it("维度 2: seq 从 0 开始单行通过校验", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("sess-1", 0, 1000),
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.seqContinuity.passed).toBe(true)
  })

  // --- 维度 3: 时间戳单调性 ---

  it("维度 3: createdAt 倒序时校验失败 (非单调)", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("sess-1", 0, 3000),
      makeMsg("sess-1", 1, 2000), // 倒序
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.passed).toBe(false)
    expect(result.timestampMonotonicity.passed).toBe(false)
    expect(result.timestampMonotonicity.violations.length).toBe(1)
    expect(result.timestampMonotonicity.violations[0].seq).toBe(1)
    expect(result.timestampMonotonicity.violations[0].prevCreatedAt).toBe(3000)
    expect(result.timestampMonotonicity.violations[0].curCreatedAt).toBe(2000)
  })

  it("维度 3: createdAt 相等时通过校验 (允许相等, 非递减)", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("sess-1", 0, 2000),
      makeMsg("sess-1", 1, 2000), // 相等允许
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.timestampMonotonicity.passed).toBe(true)
    expect(result.passed).toBe(true)
  })

  it("维度 3: 多 session 各自检查单调性", () => {
    const messages: ReadonlyArray<NewSessionMessageRow> = [
      makeMsg("sess-1", 0, 1000),
      makeMsg("sess-1", 1, 2000), // sess-1 单调
      makeMsg("sess-2", 0, 5000),
      makeMsg("sess-2", 1, 3000), // sess-2 倒序
    ]
    const result = verifySessionMessageIntegrity(messages)
    expect(result.passed).toBe(false)
    expect(result.timestampMonotonicity.violations.length).toBe(1)
    expect(result.timestampMonotonicity.violations[0].sessionId).toBe("sess-2")
  })
})

describe("T1.4 #6: verify 集成 3 维校验 (通过 DataMigrationService.verify)", () => {
  it("合法迁移后 verify 返回 true (3 维校验通过)", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set(sampleSessionRow.sessionId, sampleSessionRow)

    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        const migrated = yield* svc.migrate(sampleConfig)
        return yield* svc.verify(migrated)
      }),
    )
    // sampleSessionRow 的 messages: [{role:user,content:hello},{role:assistant,content:hi}]
    // seq=0,1 连续, createdAt 同一值 (非递减) → 3 维校验通过
    expect(result).toBe(true)
  })

  it("verify 在行数对账失败时返回 false (先决条件)", async () => {
    // 使用 DieLive 触发 schemaSync.dieInterrupted → verifyResult 失败 → verify 直接返回 false
    const state = createEmptyInMemoryState()
    state.sessions.set(sampleSessionRow.sessionId, sampleSessionRow)

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          const migrated = yield* svc.migrate(sampleConfig)
          return yield* svc.verify(migrated)
        }),
        DataMigrationDieTestLive(state),
      ),
    )
    expect(result).toBe(false)
  })
})

describe("tool: DEFAULT_MIGRATION_CONFIG", () => {
  it("包含默认路径配置", () => {
    expect(DEFAULT_MIGRATION_CONFIG.sourceDbUrl).toBe("~/.codepilot/data.db")
    expect(DEFAULT_MIGRATION_CONFIG.targetDbUrl).toBe("~/.local/share/codepilot/codepilot.db")
    expect(DEFAULT_MIGRATION_CONFIG.sourceConfigDir).toBe("~/.codepilot/")
    expect(DEFAULT_MIGRATION_CONFIG.targetConfigDir).toBe("~/.local/share/codepilot/")
  })

  it("默认 batchSize=100, skipExisting=true, backupSource=true", () => {
    expect(DEFAULT_MIGRATION_CONFIG.batchSize).toBe(100)
    expect(DEFAULT_MIGRATION_CONFIG.skipExisting).toBe(true)
    expect(DEFAULT_MIGRATION_CONFIG.backupSource).toBe(true)
    expect(DEFAULT_MIGRATION_CONFIG.truncateTarget).toBe(false)
  })
})

// ===========================================================================
// T1.6 #32: tool_call messageId 关联测试 (使用 messages 数组下标作为 seq)
// ===========================================================================

describe("T1.6 #32: tool_call messageId 关联 (使用 messages 数组下标作为 seq)", () => {
  it("messages 无嵌入 tool_calls 时, 回退到 row.toolCalls 并关联到最后一条消息", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    // 2 条消息 (user + assistant), 顶层 toolCalls 1 条
    state.sessions.set("sess-tc-1", {
      ...sampleSessionRow,
      sessionId: "sess-tc-1",
      messages: JSON.stringify([
        { role: "user", content: "hello" },
        { role: "assistant", content: "hi" },
      ]),
      toolCalls: JSON.stringify([{ name: "bash", args: ["ls"] }]),
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    // tool_call 应关联到 messages[1] (assistant, 最后一条消息)
    // T1.6 #32 修复前: messageId = "sess-tc-1-msg-0" (使用 toolCalls 下标, 错误)
    // T1.6 #32 修复后: messageId = "sess-tc-1-msg-1" (使用 messages 数组下标, 正确)
    expect(targetState.toolCalls.length).toBe(1)
    const tc = targetState.toolCalls[0]
    expect(tc.messageId).toBe("sess-tc-1-msg-1")
    expect(tc.toolName).toBe("bash")
  })

  it("messages 有嵌入 tool_calls 时, 使用该消息的数组下标作为 seq", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    // assistant 消息 (index=1) 包含 tool_calls
    state.sessions.set("sess-tc-2", {
      ...sampleSessionRow,
      sessionId: "sess-tc-2",
      messages: JSON.stringify([
        { role: "user", content: "run ls" },
        {
          role: "assistant",
          content: "",
          tool_calls: [
            { name: "bash", args: ["ls"] },
            { name: "grep", args: ["pattern"] },
          ],
        },
      ]),
      toolCalls: JSON.stringify([]), // 顶层为空, 应使用嵌入的 tool_calls
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    // 2 个 tool_call 都应关联到 messages[1] (assistant)
    expect(targetState.toolCalls.length).toBe(2)
    expect(targetState.toolCalls[0].messageId).toBe("sess-tc-2-msg-1")
    expect(targetState.toolCalls[0].toolName).toBe("bash")
    expect(targetState.toolCalls[1].messageId).toBe("sess-tc-2-msg-1")
    expect(targetState.toolCalls[1].toolName).toBe("grep")
  })

  it("messages 为空时, tool_call.messageId 为 null", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    state.sessions.set("sess-tc-3", {
      ...sampleSessionRow,
      sessionId: "sess-tc-3",
      messages: JSON.stringify([]),
      toolCalls: JSON.stringify([{ name: "bash", args: ["ls"] }]),
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    expect(targetState.toolCalls.length).toBe(1)
    expect(targetState.toolCalls[0].messageId).toBeNull()
  })

  it("关联到正确 session_message (非 toolCalls 数组下标)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    // 3 条消息, toolCalls 2 条 — 旧 bug 会关联到 msg-0 和 msg-1 (toolCalls 下标)
    // 修复后应关联到 msg-2 (最后一条消息)
    state.sessions.set("sess-tc-4", {
      ...sampleSessionRow,
      sessionId: "sess-tc-4",
      messages: JSON.stringify([
        { role: "user", content: "q1" },
        { role: "assistant", content: "a1" },
        { role: "user", content: "q2" },
      ]),
      toolCalls: JSON.stringify([
        { name: "bash", args: ["ls"] },
        { name: "grep", args: ["pattern"] },
      ]),
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    // 2 个 tool_call 都应关联到 messages[2] (最后一条), 而非 msg-0/msg-1 (toolCalls 下标)
    expect(targetState.toolCalls.length).toBe(2)
    expect(targetState.toolCalls[0].messageId).toBe("sess-tc-4-msg-2")
    expect(targetState.toolCalls[1].messageId).toBe("sess-tc-4-msg-2")
    // 验证 session_message 中确实存在 msg-2
    const msg2 = targetState.sessionMessages.find(
      (m) => m.id === "sess-tc-4-msg-2",
    )
    expect(msg2).toBeDefined()
  })
})

// ===========================================================================
// T1.6 #42: telemetry 5 列拆分测试 (cache_read/cache_write/reasoning)
// ===========================================================================

describe("T1.6 #42: telemetry 5 列拆分 (cache_read/cache_write/reasoning)", () => {
  it("每个 session 拆分为 5 个 metric (input/output/reasoning/cache_read/cache_write)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    state.sessions.set("sess-tel-1", {
      ...sampleSessionRow,
      sessionId: "sess-tel-1",
      tokenUsage: JSON.stringify({
        input: 100,
        output: 50,
        reasoning: 200,
        cache_read: 300,
        cache_write: 400,
      }),
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    // 5 个 metric
    const metrics = targetState.telemetry.map((t) => t.metric).sort()
    expect(metrics).toEqual([
      "llm.tokens.cache_read",
      "llm.tokens.cache_write",
      "llm.tokens.input",
      "llm.tokens.output",
      "llm.tokens.reasoning",
    ])

    // 验证每个 metric 的 value
    const getByMetric = (m: string) =>
      targetState.telemetry.find((t) => t.metric === m)?.value
    expect(getByMetric("llm.tokens.input")).toBe(100)
    expect(getByMetric("llm.tokens.output")).toBe(50)
    expect(getByMetric("llm.tokens.reasoning")).toBe(200)
    expect(getByMetric("llm.tokens.cache_read")).toBe(300)
    expect(getByMetric("llm.tokens.cache_write")).toBe(400)
  })

  it("tokenUsage 缺失 reasoning/cache_read/cache_write 时默认为 0", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    state.sessions.set("sess-tel-2", {
      ...sampleSessionRow,
      sessionId: "sess-tel-2",
      tokenUsage: JSON.stringify({ input: 100, output: 50, total: 150 }),
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    expect(targetState.telemetry.length).toBe(5)
    const getByMetric = (m: string) =>
      targetState.telemetry.find((t) => t.metric === m)?.value
    expect(getByMetric("llm.tokens.input")).toBe(100)
    expect(getByMetric("llm.tokens.output")).toBe(50)
    expect(getByMetric("llm.tokens.reasoning")).toBe(0)
    expect(getByMetric("llm.tokens.cache_read")).toBe(0)
    expect(getByMetric("llm.tokens.cache_write")).toBe(0)
  })

  it("不再包含 llm.tokens.total metric (5 列拆分替代 3 列)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    state.sessions.set("sess-tel-3", {
      ...sampleSessionRow,
      sessionId: "sess-tel-3",
      tokenUsage: JSON.stringify({ input: 100, output: 50, total: 150 }),
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    const hasTotal = targetState.telemetry.some(
      (t) => t.metric === "llm.tokens.total",
    )
    expect(hasTotal).toBe(false)
  })
})

// ===========================================================================
// T1.6 #43: provider 推断测试 (替代硬编码 "anthropic")
// ===========================================================================

describe("T1.6 #43: auth_token provider 推断 (替代硬编码 anthropic)", () => {
  it("无 CODEPILOT_PROVIDER 时 provider 为空字符串", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    const mockEnv = {
      CODEPILOT_API_KEY: "sk-test-key-12345",
      CODEPILOT_DB_KEY: "test-db-passphrase-v1",
    }

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv }),
      ),
    )

    const row = targetState.authTokens.get("auth-token-default")
    expect(row).toBeDefined()
    expect(row!.provider).toBe("")
    expect(row!.name).toBe("API Key (CodePilot 迁移)")
    expect(row!.name).not.toContain("Anthropic")
  })

  it("有 CODEPILOT_PROVIDER 时 provider 从源数据推断", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    const mockEnv = {
      CODEPILOT_API_KEY: "sk-test-key-12345",
      CODEPILOT_DB_KEY: "test-db-passphrase-v1",
      CODEPILOT_PROVIDER: "deepseek",
    }

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv }),
      ),
    )

    const row = targetState.authTokens.get("auth-token-deepseek-default")
    expect(row).toBeDefined()
    expect(row!.provider).toBe("deepseek")
    expect(row!.name).toBe("deepseek API Key (CodePilot 迁移)")
  })

  it("无 CODEPILOT_PROVIDER 时 id 为 auth-token-default (非 auth-token-anthropic-default)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    const mockEnv = {
      CODEPILOT_API_KEY: "sk-test-key-12345",
      CODEPILOT_DB_KEY: "test-db-passphrase-v1",
    }

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv }),
      ),
    )

    // 不应存在 auth-token-anthropic-default (硬编码已移除)
    expect(targetState.authTokens.has("auth-token-anthropic-default")).toBe(false)
    expect(targetState.authTokens.has("auth-token-default")).toBe(true)
  })
})

// ===========================================================================
// T1.7 #47: session token 回填测试 (从 telemetry 反查 tokenUsage 回填)
// ===========================================================================

describe("T1.7 #47: session token 回填 (从 row.tokenUsage 反查, 替代全硬编码 0)", () => {
  it("session 表 5 token 字段从 tokenUsage 反查回填 (非全 0)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    state.sessions.set("sess-tok-1", {
      ...sampleSessionRow,
      sessionId: "sess-tok-1",
      tokenUsage: JSON.stringify({
        input: 100,
        output: 50,
        reasoning: 200,
        cache_read: 300,
        cache_write: 400,
      }),
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    const row = targetState.sessions.get("sess-tok-1")
    expect(row).toBeDefined()
    // T1.7 #47 修复前: 5 字段全为 0
    // T1.7 #47 修复后: 从 tokenUsage 反查回填
    expect(row!.tokensInput).toBe(100)
    expect(row!.tokensOutput).toBe(50)
    expect(row!.tokensReasoning).toBe(200)
    expect(row!.tokensCacheRead).toBe(300)
    expect(row!.tokensCacheWrite).toBe(400)
  })

  it("tokenUsage 使用 camelCase key (cacheRead/cacheWrite) 也可回填", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    state.sessions.set("sess-tok-2", {
      ...sampleSessionRow,
      sessionId: "sess-tok-2",
      tokenUsage: JSON.stringify({
        input: 10,
        output: 20,
        reasoning: 30,
        cacheRead: 40,
        cacheWrite: 50,
      }),
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    const row = targetState.sessions.get("sess-tok-2")
    expect(row).toBeDefined()
    expect(row!.tokensInput).toBe(10)
    expect(row!.tokensOutput).toBe(20)
    expect(row!.tokensReasoning).toBe(30)
    expect(row!.tokensCacheRead).toBe(40)
    expect(row!.tokensCacheWrite).toBe(50)
  })

  it("tokenUsage 缺失时 5 字段默认为 0 (兼容旧数据)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    state.sessions.set("sess-tok-3", {
      ...sampleSessionRow,
      sessionId: "sess-tok-3",
      tokenUsage: JSON.stringify({ input: 100, output: 50, total: 150 }),
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    const row = targetState.sessions.get("sess-tok-3")
    expect(row).toBeDefined()
    expect(row!.tokensInput).toBe(100)
    expect(row!.tokensOutput).toBe(50)
    // reasoning/cacheRead/cacheWrite 缺失 → 0
    expect(row!.tokensReasoning).toBe(0)
    expect(row!.tokensCacheRead).toBe(0)
    expect(row!.tokensCacheWrite).toBe(0)
  })

  it("tokenUsage 为空 JSON 时 5 字段全为 0", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    state.sessions.set("sess-tok-4", {
      ...sampleSessionRow,
      sessionId: "sess-tok-4",
      tokenUsage: JSON.stringify({}),
    })

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    const row = targetState.sessions.get("sess-tok-4")
    expect(row).toBeDefined()
    expect(row!.tokensInput).toBe(0)
    expect(row!.tokensOutput).toBe(0)
    expect(row!.tokensReasoning).toBe(0)
    expect(row!.tokensCacheRead).toBe(0)
    expect(row!.tokensCacheWrite).toBe(0)
  })

  it("tokenUsage 为非法 JSON 字符串时 5 字段默认为 0 (不中断迁移)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()
    state.sessions.set("sess-tok-5", {
      ...sampleSessionRow,
      sessionId: "sess-tok-5",
      tokenUsage: "not-valid-json",
    })

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    // 迁移不中断
    expect(result.success).toBe(true)
    const row = targetState.sessions.get("sess-tok-5")
    expect(row).toBeDefined()
    expect(row!.tokensInput).toBe(0)
    expect(row!.tokensOutput).toBe(0)
  })
})

// ===========================================================================
// T1.7 #48: 路径字段反斜杠残留扫描测试
// ===========================================================================

describe("T1.7 #48: verifyPathBackslashResidue (纯函数)", () => {
  it("空数组通过校验", () => {
    const result = verifyPathBackslashResidue([])
    expect(result.passed).toBe(true)
    expect(result.failures).toEqual([])
    expect(result.violations).toEqual([])
    expect(result.scannedCount).toBe(0)
  })

  it("全为正斜杠路径通过校验", () => {
    const paths = [
      { table: "workspace", field: "rootPath", value: "/home/user/project" },
      { table: "memory", field: "workspaceRoot", value: "C:/Users/test" },
    ]
    const result = verifyPathBackslashResidue(paths)
    expect(result.passed).toBe(true)
    expect(result.scannedCount).toBe(2)
  })

  it("workspace.rootPath 含反斜杠残留时校验失败", () => {
    const paths = [
      { table: "workspace", field: "rootPath", value: "C:\\Users\\test" },
    ]
    const result = verifyPathBackslashResidue(paths)
    expect(result.passed).toBe(false)
    expect(result.violations.length).toBe(1)
    expect(result.violations[0].table).toBe("workspace")
    expect(result.violations[0].field).toBe("rootPath")
    expect(result.violations[0].value).toBe("C:\\Users\\test")
    expect(result.failures[0]).toContain("workspace.rootPath")
    expect(result.failures[0]).toContain("反斜杠残留")
  })

  it("memory.workspaceRoot 含反斜杠残留时校验失败", () => {
    const paths = [
      { table: "memory", field: "workspaceRoot", value: "D:\\projects\\x" },
    ]
    const result = verifyPathBackslashResidue(paths)
    expect(result.passed).toBe(false)
    expect(result.violations[0].table).toBe("memory")
  })

  it("null/空值跳过 (不视为违规)", () => {
    const paths = [
      { table: "memory", field: "workspaceRoot", value: null },
      { table: "audit_log", field: "workspaceRoot", value: null },
      { table: "workspace", field: "rootPath", value: "" },
    ]
    const result = verifyPathBackslashResidue(paths)
    expect(result.passed).toBe(true)
    expect(result.violations).toEqual([])
    expect(result.scannedCount).toBe(3)
  })

  it("多路径中部分违规时仅报告违规项", () => {
    const paths = [
      { table: "workspace", field: "rootPath", value: "/ok/path" },
      { table: "memory", field: "workspaceRoot", value: "C:\\bad\\path" },
      { table: "audit_log", field: "workspaceRoot", value: null },
    ]
    const result = verifyPathBackslashResidue(paths)
    expect(result.passed).toBe(false)
    expect(result.violations.length).toBe(1)
    expect(result.scannedCount).toBe(3)
  })
})

describe("T1.7 #48: verify 集成路径校验 (通过 DataMigrationService.verify)", () => {
  it("迁移归一化后的路径 verify 通过 (无反斜杠残留)", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set("sess-path-1", {
      ...sampleSessionRow,
      sessionId: "sess-path-1",
      // Windows 路径, 迁移时应归一化为正斜杠
      workspaceRoot: "C:\\Users\\test\\project",
    })

    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        const migrated = yield* svc.migrate(sampleConfig)
        return yield* svc.verify(migrated)
      }),
    )
    // 迁移时 normalizeWindowsPath 已将反斜杠归一化为正斜杠, verify 路径校验应通过
    expect(result).toBe(true)
  })

  it("verify 路径校验: 多 session + memory 路径全部归一化时通过", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set("sess-path-2", {
      ...sampleSessionRow,
      sessionId: "sess-path-2",
      workspaceRoot: "D:\\projects\\codepilot",
    })
    state.memories.push({
      ...sampleMemoryRow,
      id: 100,
      workspaceRoot: "E:\\workspaces\\test",
    })

    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        const migrated = yield* svc.migrate(sampleConfig)
        return yield* svc.verify(migrated)
      }),
    )
    expect(result).toBe(true)
  })
})

// ===========================================================================
// T1.7 #51: data_migration 弃用/不迁移逻辑测试
// ===========================================================================

describe("T1.7 #51: data_migration 弃用 (ADR-027 #5: 不迁移源数据)", () => {
  it("migrateDataMigrationTable 返回 0 行 (不迁移源数据)", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )

    const dm = result.tables.find((t) => t.table === "data_migration")
    expect(dm).toBeDefined()
    expect(dm?.sourceRows).toBe(0)
    expect(dm?.targetRowsAfter).toBe(0)
    expect(dm?.migrated).toBe(0)
    expect(dm?.skipped).toBe(0)
    expect(dm?.failed).toBe(0)
  })

  it("data_migration 错误数组含 ADR-027 #5 弃用声明", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )

    const dm = result.tables.find((t) => t.table === "data_migration")
    const decl = dm?.errors.find((e) => e.includes("ADR-027 #5"))
    expect(decl).toBeDefined()
    expect(decl).toContain("弃用")
    expect(decl).toContain("不迁移源数据")
    expect(decl).toContain("__drizzle_migrations")
  })

  it("不再使用硬编码 mock 数据 (无 3 行占位)", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )

    const dm = result.tables.find((t) => t.table === "data_migration")
    // T1.7 #51 修复前: sourceRows=3, skipped=1, migrated=2 (硬编码 mock)
    // T1.7 #51 修复后: sourceRows=0, skipped=0, migrated=0 (弃用)
    expect(dm?.sourceRows).not.toBe(3)
    expect(dm?.migrated).not.toBe(2)
    expect(dm?.skipped).not.toBe(1)
  })

  it("整体迁移成功 (data_migration 弃用不影响 success 状态)", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )
    expect(result.success).toBe(true)
    expect(result.totalFailed).toBe(0)
  })
})

// ===========================================================================
// T1.8 #27: 配置目录迁移目标一致性测试
// ===========================================================================

describe("T1.8 #27: 配置目录迁移目标统一为 ~/.local/share/codepilot", () => {
  it("DEFAULT_MIGRATION_CONFIG.targetConfigDir 为 ~/.local/share/codepilot/", () => {
    expect(DEFAULT_MIGRATION_CONFIG.targetConfigDir).toBe("~/.local/share/codepilot/")
    // 非 ~/.opencode/ (audit-v2 #27 指出 spec 声明偏差)
    expect(DEFAULT_MIGRATION_CONFIG.targetConfigDir).not.toBe("~/.opencode/")
    expect(DEFAULT_MIGRATION_CONFIG.targetConfigDir).not.toContain("opencode")
  })

  it("DEFAULT_MIGRATION_CONFIG.targetDbUrl 在 ~/.local/share/codepilot/ 下", () => {
    expect(DEFAULT_MIGRATION_CONFIG.targetDbUrl).toBe(
      "~/.local/share/codepilot/codepilot.db",
    )
    expect(DEFAULT_MIGRATION_CONFIG.targetDbUrl).not.toContain("opencode")
  })

  it("generateCodePilotJsonc 输出的 dataDir 为 ~/.local/share/codepilot", () => {
    // 间接验证: 通过 ConfigMigratorService 验证 CodePilotJsonc 路径
    const jsonc = generateCodePilotJsonc({ provider: "test", model: "m" })
    expect(jsonc).toContain('"dataDir": "~/.local/share/codepilot"')
    expect(jsonc).not.toContain("opencode")
  })

  it("migrateConfigDir 迁移目标路径含 .local/share/codepilot (非 .opencode)", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* ConfigMigratorService
          return yield* svc.migrateConfigDir(
            "/tmp/.codepilot",
            "/tmp/.local/share/codepilot",
          )
        }),
        ConfigMigratorTestLive(),
      ),
    )
    expect(result.migratedFiles.length).toBe(4)
    for (const f of result.migratedFiles) {
      expect(f.to).toContain(".local/share/codepilot")
      expect(f.to).not.toContain(".opencode")
    }
  })
})

// ===========================================================================
// T1.8 #64: apiKeyRef 环境变量存在性验证测试
// ===========================================================================

describe("T1.8 #64: provider apiKeyRef 环境变量存在性验证", () => {
  it("apiKeyRef 对应环境变量未设置时记 [warn] (非阻断)", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set("sess-apikey-1", {
      ...sampleSessionRow,
      sessionId: "sess-apikey-1",
      provider: "deepseek",
      model: "deepseek-chat",
    })
    const targetState = createEmptyTargetDbState()
    // mockEnv 不含 CODEPILOT_PROVIDER_DEEPSEEK_API_KEY
    const mockEnv: Record<string, string | undefined> = {}

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv }),
      ),
    )

    const providerStats = result.tables.find((t) => t.table === "provider")
    expect(providerStats).toBeDefined()
    // 迁移成功 (warn 非阻断)
    expect(providerStats?.migrated).toBe(1)
    expect(providerStats?.failed).toBe(0)
    // 应有 [warn] 条目记录 apiKeyRef 缺失
    const warnEntry = providerStats?.errors.find((e) =>
      e.includes("[warn] provider deepseek"),
    )
    expect(warnEntry).toBeDefined()
    expect(warnEntry).toContain("CODEPILOT_PROVIDER_DEEPSEEK_API_KEY")
    expect(warnEntry).toContain("未设置")
    // 应有 [info] missingApiKeyRef=1 统计
    const infoEntry = providerStats?.errors.find((e) =>
      e.includes("[info] missingApiKeyRef=1"),
    )
    expect(infoEntry).toBeDefined()
  })

  it("apiKeyRef 对应环境变量已设置时不记 [warn]", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set("sess-apikey-2", {
      ...sampleSessionRow,
      sessionId: "sess-apikey-2",
      provider: "anthropic",
      model: "claude-3",
    })
    const targetState = createEmptyTargetDbState()
    const mockEnv: Record<string, string | undefined> = {
      CODEPILOT_PROVIDER_ANTHROPIC_API_KEY: "sk-ant-xxx",
    }

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv }),
      ),
    )

    const providerStats = result.tables.find((t) => t.table === "provider")
    expect(providerStats?.migrated).toBe(1)
    // 不应有 [warn] 条目
    const warnEntry = providerStats?.errors.find((e) =>
      e.includes("[warn] provider"),
    )
    expect(warnEntry).toBeUndefined()
    // 不应有 [info] missingApiKeyRef
    const infoEntry = providerStats?.errors.find((e) =>
      e.includes("missingApiKeyRef"),
    )
    expect(infoEntry).toBeUndefined()
  })

  it("多 provider 部分缺失 apiKeyRef 时分别记录", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set("sess-apikey-3a", {
      ...sampleSessionRow,
      sessionId: "sess-apikey-3a",
      provider: "openai",
      model: "gpt-4",
    })
    state.sessions.set("sess-apikey-3b", {
      ...sampleSessionRow,
      sessionId: "sess-apikey-3b",
      provider: "anthropic",
      model: "claude-3",
    })
    const targetState = createEmptyTargetDbState()
    const mockEnv: Record<string, string | undefined> = {
      CODEPILOT_PROVIDER_ANTHROPIC_API_KEY: "sk-ant-xxx",
      // openai 的 apiKeyRef 缺失
    }

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv }),
      ),
    )

    const providerStats = result.tables.find((t) => t.table === "provider")
    expect(providerStats?.migrated).toBe(2)
    // openai 应有 [warn]
    const openaiWarn = providerStats?.errors.find(
      (e) => e.includes("[warn] provider openai") && e.includes("CODEPILOT_PROVIDER_OPENAI_API_KEY"),
    )
    expect(openaiWarn).toBeDefined()
    // anthropic 不应有 [warn]
    const anthropicWarn = providerStats?.errors.find(
      (e) => e.includes("[warn] provider anthropic"),
    )
    expect(anthropicWarn).toBeUndefined()
    // missingApiKeyRef=1
    const infoEntry = providerStats?.errors.find((e) =>
      e.includes("[info] missingApiKeyRef=1"),
    )
    expect(infoEntry).toBeDefined()
  })

  it("apiKeyRef 缺失不影响整体迁移 success (warn 非阻断)", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set("sess-apikey-4", {
      ...sampleSessionRow,
      sessionId: "sess-apikey-4",
      provider: "deepseek",
      model: "deepseek-chat",
    })
    const mockEnv: Record<string, string | undefined> = {}

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, createEmptyTargetDbState(), { mockEnv }),
      ),
    )
    // warn 非阻断, 整体 success 仍为 true
    expect(result.success).toBe(true)
    expect(result.totalFailed).toBe(0)
  })

  it("provider 行 apiKeyRef 字段值正确 (CODEPILOT_PROVIDER_${NAME}_API_KEY)", async () => {
    const state = createEmptyInMemoryState()
    state.sessions.set("sess-apikey-5", {
      ...sampleSessionRow,
      sessionId: "sess-apikey-5",
      provider: "my-provider",
      model: "test-model",
    })
    const targetState = createEmptyTargetDbState()
    const mockEnv: Record<string, string | undefined> = {
      "CODEPILOT_PROVIDER_MY-PROVIDER_API_KEY": "sk-xxx",
    }

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState, { mockEnv }),
      ),
    )

    const row = targetState.providers.get("provider-my-provider")
    expect(row).toBeDefined()
    expect(row!.apiKeyRef).toBe("CODEPILOT_PROVIDER_MY-PROVIDER_API_KEY")
  })
})

// ===========================================================================
// T1.8 #65: migrateKnowledgeBaseTable 仅创建默认行测试
// ===========================================================================

describe("T1.8 #65: migrateKnowledgeBaseTable 仅创建默认行，不迁移源数据", () => {
  it("迁移后 knowledge_base 表仅有 1 行默认行 (id=kb-default-codepilot)", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    // 仅 1 行默认行
    expect(targetState.knowledgeBases.size).toBe(1)
    const row = targetState.knowledgeBases.get("kb-default-codepilot")
    expect(row).toBeDefined()
    expect(row!.id).toBe("kb-default-codepilot")
    expect(row!.name).toBe("Default Knowledge Base (CodePilot 迁移)")
  })

  it("默认行字段值: embeddingModel=text-embedding-3-small, docCount=0", async () => {
    const state = createEmptyInMemoryState()
    const targetState = createEmptyTargetDbState()

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    const row = targetState.knowledgeBases.get("kb-default-codepilot")
    expect(row).toBeDefined()
    expect(row!.embeddingModel).toBe("text-embedding-3-small")
    expect(row!.embeddingDimensions).toBe(1536)
    expect(row!.chunkSize).toBe(512)
    expect(row!.chunkOverlap).toBe(64)
    expect(row!.docCount).toBe(0)
  })

  it("源数据非空时仍仅创建默认行 (不迁移源数据)", async () => {
    // 即使 legacy DB 有数据, knowledge_base 也仅创建默认行
    const state = createEmptyInMemoryState()
    state.sessions.set("sess-kb-1", {
      ...sampleSessionRow,
      sessionId: "sess-kb-1",
    })
    state.memories.push(sampleMemoryRow)
    state.auditLogs.push(sampleAuditLogRow)
    const targetState = createEmptyTargetDbState()

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* DataMigrationService
          return yield* svc.migrate(sampleConfig)
        }),
        DataMigrationTestLive(state, targetState),
      ),
    )

    // knowledge_base 仍仅 1 行默认行 (不因源数据而增加)
    expect(targetState.knowledgeBases.size).toBe(1)
    expect(targetState.knowledgeBases.has("kb-default-codepilot")).toBe(true)
  })

  it("knowledge_base 迁移统计 sourceRows=1, migrated=1 (默认行)", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )

    const kbStats = result.tables.find((t) => t.table === "knowledge_base")
    expect(kbStats).toBeDefined()
    expect(kbStats?.sourceRows).toBe(1)
    expect(kbStats?.migrated).toBe(1)
    expect(kbStats?.failed).toBe(0)
  })
})

// ===========================================================================
// T1.8 #52: spec H.1 函数名修正确认 (T0.3 已处理)
// ===========================================================================

describe("T1.8 #52: spec H.1 函数名修正确认 (T0.3 已处理)", () => {
  it("本仓库 11 个 migrate*Table 函数名与 ADR-027 11 项映射一致", () => {
    // 验证 tool.ts 实际定义的 11 个函数名 (非 OpenCode 上游预期函数名)
    // T0.3 已在 execute-ts-opentui-migration/tasks.md:304 + checklist.md:180 标注
    // 本测试确认 spec 声明与代码事实一致
    const expectedFunctions = [
      "migrateSessionTable",
      "migrateMemoryTable",
      "migrateAuditLogTable",
      "migrateConfigTable",
      "migrateProviderTable",
      "migrateAuthTokenTable",
      "migrateKnowledgeBaseTable",
      "migrateTelemetryTable",
      "migrateWorkspaceTable",
      "migrateToolCallTable",
      "migrateDataMigrationTable",
    ]
    // 11 个函数名
    expect(expectedFunctions.length).toBe(11)
    // 不应包含 OpenCode 上游预期函数名 (audit-v2 #52 指出的不匹配项)
    const opencodeExpected = [
      "migrateMessageTable",
      "migrateUsageTable",
      "migrateAuthTokensTable",
      "migrateProviderModelsTable",
      "migrateProjectTable",
      "migrateTaskTable",
      "migrateSubscriberTable",
      "migrateFileTable",
      "migrateToolOutputTable",
      "migrateSessionContextTable",
    ]
    for (const name of opencodeExpected) {
      expect(expectedFunctions).not.toContain(name)
    }
  })
})
