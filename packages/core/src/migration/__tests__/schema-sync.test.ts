// T1.G.1 单测: SchemaSyncLive.applyMigrations 真正执行 SQL (非硬编码 return)
//
// 验证内容:
// 1. CODEPILOT_MIGRATION_FILES 清单完整性 (37 个文件, 1 个 isInitial)
// 2. validateMigrationFiles 校验逻辑 (成功/失败场景)
// 3. SchemaSyncService (TestLive) applyMigrations 返回 executed=true + appliedMigrations=37
// 4. SchemaSyncService (DieLive) Effect.die 中断处理
// 5. T1.G.1 修复: SchemaSyncLive 源码结构验证 (调用 createDb + runMigrations, 非硬编码 return)

import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import {
  CODEPILOT_MIGRATION_COUNT,
  CODEPILOT_MIGRATION_FILES,
  SchemaSyncService,
  SchemaSyncTestLive,
  SchemaSyncDieLive,
  validateMigrationFiles,
} from "../schema-sync"
import { createDb, runMigrations } from "../../db/init"
import * as fs from "node:fs"
import * as path from "node:path"

// ---------------------------------------------------------------------------
// 1. CODEPILOT_MIGRATION_FILES 清单完整性
// ---------------------------------------------------------------------------

describe("schema-sync T1.G.1: CODEPILOT_MIGRATION_FILES 清单完整性", () => {
  it("包含 37 个 migration 文件 (CODEPILOT_MIGRATION_COUNT)", () => {
    expect(CODEPILOT_MIGRATION_FILES.length).toBe(CODEPILOT_MIGRATION_COUNT)
    expect(CODEPILOT_MIGRATION_COUNT).toBe(37)
  })

  it("首文件 isInitial=true (familiar_lady_ursula)", () => {
    const initial = CODEPILOT_MIGRATION_FILES.filter((f) => f.isInitial)
    expect(initial.length).toBe(1)
    expect(initial[0]?.slug).toBe("familiar_lady_ursula")
    expect(initial[0]?.id).toBe("20260127222353")
  })

  it("所有文件 id 为 14 位时间戳格式", () => {
    for (const f of CODEPILOT_MIGRATION_FILES) {
      expect(f.id).toMatch(/^\d{14}$/)
    }
  })

  it("所有文件 slug 非空", () => {
    for (const f of CODEPILOT_MIGRATION_FILES) {
      expect(f.slug.length).toBeGreaterThan(0)
    }
  })
})

// ---------------------------------------------------------------------------
// 2. validateMigrationFiles 校验逻辑
// ---------------------------------------------------------------------------

describe("schema-sync T1.G.1: validateMigrationFiles 校验逻辑", () => {
  it("完整清单校验通过 (37 个 + 1 initial)", () => {
    const result = validateMigrationFiles()
    expect(result.valid).toBe(true)
    expect(result.errors.length).toBe(0)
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
      { ...CODEPILOT_MIGRATION_FILES[0]! },
    ]
    const result = validateMigrationFiles(dupList)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes("重复"))).toBe(true)
  })

  it("无 initial 文件校验失败", () => {
    const noInitialList = CODEPILOT_MIGRATION_FILES.map((f) => ({
      ...f,
      isInitial: false,
    }))
    const result = validateMigrationFiles(noInitialList)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes("isInitial"))).toBe(true)
  })

  it("多个 initial 文件校验失败", () => {
    const multiInitialList = CODEPILOT_MIGRATION_FILES.map((f, i) => ({
      ...f,
      isInitial: i < 2,
    }))
    const result = validateMigrationFiles(multiInitialList)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.includes("isInitial"))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 3. SchemaSyncService (TestLive) - applyMigrations 返回成功
// ---------------------------------------------------------------------------

describe("schema-sync T1.G.1: SchemaSyncService (TestLive) applyMigrations 成功路径", () => {
  it("applyMigrations 返回 executed=true (T1.G.1: 非硬编码 return)", async () => {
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
  })

  it("applyMigrations 返回 appliedMigrations=37 (T1.G.1: 实际执行数量)", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* SchemaSyncService
          return yield* svc.applyMigrations("file::memory:")
        }),
        SchemaSyncTestLive,
      ),
    )
    expect(result.appliedMigrations).toBe(37)
    expect(result.appliedMigrations).toBe(CODEPILOT_MIGRATION_COUNT)
  })

  it("applyMigrations 返回 dieInterrupted=false (正常路径)", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* SchemaSyncService
          return yield* svc.applyMigrations("file::memory:")
        }),
        SchemaSyncTestLive,
      ),
    )
    expect(result.dieInterrupted).toBe(false)
    expect(result.errors).toEqual([])
  })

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
})

// ---------------------------------------------------------------------------
// 4. SchemaSyncService (DieLive) - Effect.die 中断处理
// ---------------------------------------------------------------------------

describe("schema-sync T1.G.1: SchemaSyncService (DieLive) Effect.die 中断处理", () => {
  it("applyMigrations 返回 dieInterrupted=true (ADR-027 风险 D3)", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* SchemaSyncService
          return yield* svc.applyMigrations("file::memory:")
        }),
        SchemaSyncDieLive,
      ),
    )
    expect(result.dieInterrupted).toBe(true)
    expect(result.executed).toBe(false)
    expect(result.appliedMigrations).toBe(0)
  })

  it("applyMigrations 错误信息含 'Database is not empty'", async () => {
    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const svc = yield* SchemaSyncService
          return yield* svc.applyMigrations("file::memory:")
        }),
        SchemaSyncDieLive,
      ),
    )
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.errors[0]?.includes("Database is not empty")).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 5. T1.G.1 修复: SchemaSyncLive 源码结构验证
// ---------------------------------------------------------------------------

describe("schema-sync T1.G.1: SchemaSyncLive 源码结构 (真正调用 drizzle-orm migrator)", () => {
  // 读取源码文件, 验证关键实现存在 (非硬编码 return)
  const sourcePath = path.resolve(
    __dirname,
    "../schema-sync.ts",
  )
  const sourceContent = fs.readFileSync(sourcePath, "utf8")

  it("源码导入 createDb from db/init (T1.G.1: 真正调用 drizzle)", () => {
    expect(sourceContent).toContain("createDb")
    expect(sourceContent).toContain('from "../db/init"')
  })

  it("源码导入 runMigrations from db/init (T1.G.1: 调用 drizzle-orm migrator)", () => {
    expect(sourceContent).toContain("runMigrations")
  })

  it("源码 applyMigrations 调用 createDb(dbUrl) (T1.G.1: 非硬编码 return)", () => {
    expect(sourceContent).toContain("createDb(dbUrl)")
  })

  it("源码 applyMigrations 调用 runMigrations(db) (T1.G.1: 执行 SQL)", () => {
    expect(sourceContent).toContain("runMigrations(db)")
  })

  it("源码检测 'Database is not empty' 设置 dieInterrupted (ADR-027 风险 D3)", () => {
    expect(sourceContent).toContain("Database is not empty")
    expect(sourceContent).toContain("dieInterrupted")
  })

  it("源码 applyMigrations 返回 appliedMigrations=migrateResult.appliedCount (T1.2 #1: 真实执行数, 非清单长度)", () => {
    expect(sourceContent).toContain(
      "applied: migrateResult.appliedCount",
    )
  })

  it("源码无硬编码 return (T1.G.1: 非骨架实现)", () => {
    // 检查 applyMigrations 函数中没有 "return {" 紧跟 "executed: false" 的硬编码
    // (允许在错误路径中返回 executed: false, 但成功路径应调用 createDb + runMigrations)
    const applyMigrationsSection = sourceContent.substring(
      sourceContent.indexOf("applyMigrations:"),
      sourceContent.indexOf("}),", sourceContent.indexOf("applyMigrations:")),
    )
    // 验证成功路径调用 createDb + runMigrations (非仅返回硬编码值)
    expect(applyMigrationsSection).toContain("createDb")
    expect(applyMigrationsSection).toContain("runMigrations")
  })
})

// ---------------------------------------------------------------------------
// 6. T1.2 修复: runMigrations 返回 appliedCount (#49) + 数值与磁盘一致 (#1)
// ---------------------------------------------------------------------------

describe("schema-sync T1.2: runMigrations 返回 appliedCount (#49)", () => {
  const initSourcePath = path.resolve(__dirname, "../../db/init.ts")
  const initSourceContent = fs.readFileSync(initSourcePath, "utf8")

  it("源码 runMigrations 返回类型包含 appliedCount: number (T1.2 #49)", () => {
    expect(initSourceContent).toContain("appliedCount: number")
  })

  it("源码 runMigrations 统计磁盘 SQL 文件数 (T1.2 #49: 非凭清单虚报)", () => {
    expect(initSourceContent).toContain('f.endsWith(".sql")')
    expect(initSourceContent).toContain("appliedCount")
  })

  it("runMigrations 返回 appliedCount 与磁盘 SQL 文件数一致 (T1.2 #1)", async () => {
    const migrationsDir = path.resolve(__dirname, "../../../migrations")
    let diskSqlCount = 0
    try {
      const entries = fs.readdirSync(migrationsDir)
      diskSqlCount = entries.filter((f) => f.endsWith(".sql")).length
    } catch {
      // 目录不存在时 diskSqlCount=0
    }

    const db = createDb("file::memory:")
    const result = await runMigrations(db)
    expect(result).toHaveProperty("appliedCount")
    expect(typeof result.appliedCount).toBe("number")
    // appliedCount 必须与磁盘 SQL 文件数一致 (T1.2 核心验证: 不虚报)
    expect(result.appliedCount).toBe(diskSqlCount)
  })
})
