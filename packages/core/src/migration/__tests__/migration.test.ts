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
} from "../tool"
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
      DataMigrationTestLive(state, { mockEnv: options?.mockEnv }),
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
  it("CODEPILOT_API_KEY → CODEPILOT_API_KEY", () => {
    const apiMapping = ENV_VAR_MIGRATIONS.find((m) => m.from === "CODEPILOT_API_KEY")
    expect(apiMapping?.to).toBe("CODEPILOT_API_KEY")
  })

  it("包含 7 个环境变量映射", () => {
    expect(ENV_VAR_MIGRATIONS.length).toBe(7)
  })
})

describe("config-migrator: mapEnvVarsFromProcess", () => {
  it("从 process.env 提取 CODEPILOT_ 变量", () => {
    const { mappings, unmapped } = mapEnvVarsFromProcess({
      CODEPILOT_API_KEY: "sk-xxx",
      CODEPILOT_MODEL: "deepseek-chat",
      OTHER_VAR: "ignored",
    })
    expect(mappings.length).toBe(2)
    expect(mappings.find((m) => m.to === "CODEPILOT_API_KEY")?.value).toBe("sk-xxx")
    expect(mappings.find((m) => m.to === "CODEPILOT_MODEL")?.value).toBe("deepseek-chat")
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
      CODEPILOT_UNKNOWN_VAR: "value",
      CODEPILOT_API_KEY: "sk-xxx",
    })
    // 仅 CODEPILOT_API_KEY 在白名单内
    expect(mappings.length).toBe(1)
    expect(mappings[0].from).toBe("CODEPILOT_API_KEY")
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

  it("migrateEnvVars 返回映射记录", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* ConfigMigratorService
          return yield* svc.migrateEnvVars()
        }),
        ConfigMigratorTestLive({
          CODEPILOT_API_KEY: "sk-xxx",
          CODEPILOT_MODEL: "deepseek-chat",
        }),
      ),
    )
    expect(result.executed).toBe(true)
    expect(result.envVarMappings.length).toBe(2)
    expect(result.envVarMappings.find((m) => m.from === "CODEPILOT_API_KEY")?.to).toBe("CODEPILOT_API_KEY")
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
  it("空 DB 迁移返回成功状态 (仅 data_migration 占位数据)", async () => {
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
    expect(result.tables.length).toBe(4) // sessions + memories + audit_logs + data_migration

    // sessions/memories/audit_logs 三个表无数据 (空状态)
    const sessionsStats = result.tables.find((t) => t.table === "sessions")
    expect(sessionsStats?.migrated).toBe(0)
    const memoriesStats = result.tables.find((t) => t.table === "memories")
    expect(memoriesStats?.migrated).toBe(0)
    const auditLogsStats = result.tables.find((t) => t.table === "audit_logs")
    expect(auditLogsStats?.migrated).toBe(0)

    // data_migration 表占位数据 3 行 (含 1 重复) → 去重后 2 行
    // 注: migrateDataMigrationTable 使用占位 mock 数据 (CodePilot 表清单中无此表)
    const dataMigrationTable = result.tables.find((t) => t.table === "data_migration")
    expect(dataMigrationTable?.sourceRows).toBe(3)
    expect(dataMigrationTable?.skipped).toBe(1)
    expect(dataMigrationTable?.migrated).toBe(2)
    // totalMigrated = 0 (sessions) + 0 (memories) + 0 (audit_logs) + 2 (data_migration) = 2
    expect(result.totalMigrated).toBe(2)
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
  it("迁移 sessions/memories/audit_logs 各 1 行", async () => {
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
    expect(result.totalMigrated).toBeGreaterThanOrEqual(3) // sessions + memories + audit_logs

    const sessionsStats = result.tables.find((t) => t.table === "sessions")
    expect(sessionsStats?.migrated).toBe(1)

    const memoriesStats = result.tables.find((t) => t.table === "memories")
    expect(memoriesStats?.migrated).toBe(1)

    const auditLogsStats = result.tables.find((t) => t.table === "audit_logs")
    expect(auditLogsStats?.migrated).toBe(1)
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

  it("data_migration 去重计入语义损失报告", async () => {
    const state = createEmptyInMemoryState()
    const result = await runWithMigration(
      state,
      Effect.gen(function* () {
        const svc = yield* DataMigrationService
        return yield* svc.migrate(sampleConfig)
      }),
    )
    // 占位数据 3 行 → 去重后 2 行
    expect(result.semanticLoss.dataMigrationDedupBefore).toBe(3)
    expect(result.semanticLoss.dataMigrationDedupAfter).toBe(2)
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
  it("Data.TaggedError 包含 _tag", () => {
    const err = new MigrationError({ message: "test" })
    expect(err._tag).toBe("MigrationError")
    expect(err.message).toBe("test")
  })

  it("包含 phase 字段", () => {
    const err = new MigrationError({ message: "test", phase: "sessions" })
    expect(err.phase).toBe("sessions")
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
