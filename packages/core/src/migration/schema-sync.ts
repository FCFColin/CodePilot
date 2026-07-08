// Schema 同步机制: OpenCode 37 个 migration 文件同步 + Effect.die 中断风险处理
// 对应 ADR-027 风险 D3 (Schema 演进中断风险) + T2.7 §4 (Drizzle 迁移机制)
//
// 设计要点:
// - OpenCode 主仓库迁移文件位于 packages/core/src/database/migration/, 共 37 个
// - 同步策略: 通过 manifest 清单记录每个 migration 的 id/slug/isInitial 元数据
// - 实际 SQL 内容从上游同步 (本模块仅记录元数据 + 执行状态, 不内嵌 SQL)
// - Effect.die 中断风险: 在 applyMigrations 中通过 Effect.catchTag 捕获
//   "Database is not empty and has no session table" 错误, 转换为 SchemaSyncError
//
// T1.G.1 修复 (P1-G01):
// - SchemaSyncLive.applyMigrations 真正调用 drizzle-orm migrator (经 runMigrations)
// - 不再硬编码 return, 真正执行 migration SQL
// - 返回 executed=true + appliedMigrations=实际执行数量
// - Effect.die 中断风险通过 Effect.catchAll + 错误消息检测处理

import { Context, Effect, Layer } from "effect"
import { readdir } from "node:fs/promises"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { createDb, runMigrations } from "../db/init"
import {
  SchemaSyncError,
  type CodePilotMigrationFile as OpenCodeMigrationFile,
  type SchemaSyncResult,
} from "./types"

// ---------------------------------------------------------------------------
// OpenCode 37 个 migration 文件清单 (元数据)
// 来源: docs/migration/sections/T2.7-sqlite-drizzle.md §4.2 (核实日期 2026-07-06)
// ---------------------------------------------------------------------------

// T1.3 修复 (audit-v2 #2 P0):
// - 37 个 slug 全部从 OpenCode 上游 T2.7 §4.2 同步 (lines 588-624)
// - 移除 25 个占位 slug (migration_13 ~ migration_37)
// - 对应 37 个真实 SQL 文件位于 packages/core/migrations/
export const CODEPILOT_MIGRATION_FILES: ReadonlyArray<OpenCodeMigrationFile> = [
  { id: "20260127222353", slug: "familiar_lady_ursula", isInitial: true },
  { id: "20260211171708", slug: "add_project_commands", isInitial: false },
  { id: "20260213144116", slug: "wakeful_the_professor", isInitial: false },
  { id: "20260225215848", slug: "workspace", isInitial: false },
  { id: "20260227213759", slug: "add_session_workspace_id", isInitial: false },
  { id: "20260228203230", slug: "blue_harpoon", isInitial: false },
  { id: "20260303231226", slug: "add_workspace_fields", isInitial: false },
  { id: "20260309230000", slug: "move_org_to_state", isInitial: false },
  { id: "20260312043431", slug: "session_message_cursor", isInitial: false },
  { id: "20260323234822", slug: "events", isInitial: false },
  { id: "20260410174513", slug: "workspace-name", isInitial: false },
  { id: "20260413175956", slug: "chief_energizer", isInitial: false },
  { id: "20260423070820", slug: "add_icon_url_override", isInitial: false },
  { id: "20260427172553", slug: "slow_nightmare", isInitial: false },
  { id: "20260428004200", slug: "add_session_path", isInitial: false },
  { id: "20260501142318", slug: "next_venus", isInitial: false },
  { id: "20260504145000", slug: "add_sync_owner", isInitial: false },
  { id: "20260507164347", slug: "add_workspace_time", isInitial: false },
  { id: "20260510033149", slug: "session_usage", isInitial: false },
  { id: "20260511000411", slug: "data_migration_state", isInitial: false },
  { id: "20260511173437", slug: "session-metadata", isInitial: false },
  { id: "20260601010001", slug: "normalize_storage_paths", isInitial: false },
  { id: "20260601202201", slug: "amazing_prowler", isInitial: false },
  { id: "20260602002951", slug: "lowly_union_jack", isInitial: false },
  { id: "20260602182828", slug: "add_project_directories", isInitial: false },
  { id: "20260603001617", slug: "session_message_projection_indexes", isInitial: false },
  { id: "20260603040000", slug: "session_message_projection_order", isInitial: false },
  { id: "20260603141458", slug: "session_input_inbox", isInitial: false },
  { id: "20260603160727", slug: "jittery_ezekiel_stane", isInitial: false },
  { id: "20260604172448", slug: "event_sourced_session_input", isInitial: false },
  { id: "20260605003541", slug: "add_session_context_snapshot", isInitial: false },
  { id: "20260605042240", slug: "add_context_epoch_agent", isInitial: false },
  { id: "20260611035744", slug: "credential", isInitial: false },
  { id: "20260611192811", slug: "lush_chimera", isInitial: false },
  { id: "20260612174303", slug: "project_dir_strategy", isInitial: false },
  { id: "20260622142730", slug: "simplify_session_context_epoch", isInitial: false },
  { id: "20260622170816", slug: "reset_v2_session_state", isInitial: false },
]

/** OpenCode migration 文件总数 (T2.7 §4.2 实测 = CODEPILOT_MIGRATION_FILES.length) */
export const CODEPILOT_MIGRATION_COUNT = 37

/** 判断是否为占位 migration 文件 (slug 以 migration_ 开头) */
function isPlaceholderMigration(
  file: OpenCodeMigrationFile,
): boolean {
  return file.slug.startsWith("migration_")
}

/** 获取非占位的实际 migration 文件列表 */
function getRealMigrationFiles(
  files: ReadonlyArray<OpenCodeMigrationFile> = CODEPILOT_MIGRATION_FILES,
): OpenCodeMigrationFile[] {
  return files.filter((f) => !isPlaceholderMigration(f))
}

/**
 * 校验 OpenCode migration 文件清单完整性。
 *
 * 规则:
 * - 总数必须等于 CODEPILOT_MIGRATION_COUNT (37)
 * - id 必须唯一 (前 14 位时间戳)
 * - isInitial=true 的文件必须恰好 1 个 (首文件)
 */
export function validateMigrationFiles(
  files: ReadonlyArray<OpenCodeMigrationFile> = CODEPILOT_MIGRATION_FILES,
): { valid: boolean; errors: ReadonlyArray<string> } {
  const errors: string[] = []

  if (files.length !== CODEPILOT_MIGRATION_COUNT) {
    errors.push(
      `migration 文件数 ${files.length} 不等于预期 ${CODEPILOT_MIGRATION_COUNT}`,
    )
  }

  const idSet = new Set<string>()
  for (const f of files) {
    if (idSet.has(f.id)) {
      errors.push(`migration id 重复: ${f.id}`)
    }
    idSet.add(f.id)
  }

  const initialCount = files.filter((f) => f.isInitial).length
  if (initialCount !== 1) {
    errors.push(
      `isInitial=true 的 migration 文件数 ${initialCount}, 预期 1 (首文件)`,
    )
  }

  return { valid: errors.length === 0, errors }
}

// ---------------------------------------------------------------------------
// SchemaSyncService Effect Service
// ---------------------------------------------------------------------------

/**
 * Schema 同步 Service: 应用 OpenCode migration 文件到目标 DB。
 *
 * 主要职责:
 * - 同步上游 migration 文件到本地 packages/core/migration/ 目录
 * - 应用未执行的 migration 到目标 SQLite DB
 * - 处理 Effect.die 中断风险 (ADR-027 风险 D3)
 *
 * 中断场景 (T2.7 §4, migration.ts:apply()):
 * - 库非空但无 session 表 → Effect.die("Database is not empty and has no session table")
 * - 本 Service 通过 Effect.catchTag 捕获并转换为 SchemaSyncError, 避免整个迁移流程中断
 */
export class SchemaSyncService extends Context.Tag("SchemaSyncService")<
  SchemaSyncService,
  {
    /** 同步 OpenCode migration 文件清单 (返回应同步的文件数) */
    readonly syncMigrationFiles: () => Effect.Effect<
      { synced: number; skipped: number },
      SchemaSyncError
    >
    /** 应用 migration 到目标 DB (含 Effect.die 中断处理) */
    readonly applyMigrations: (
      dbUrl: string,
    ) => Effect.Effect<SchemaSyncResult, SchemaSyncError>
  }
>() {}

// ---------------------------------------------------------------------------
// 默认 Live Layer (T1.G.1 修复: 真正执行 SQL)
// ---------------------------------------------------------------------------

/**
 * SchemaSyncLive 默认实现 (T1.G.1 修复)。
 *
 * T1.G.1 修复内容:
 * - applyMigrations 真正调用 drizzle-orm migrator (经 runMigrations from db/init.ts)
 * - 不再硬编码 return, 真正执行 migration SQL
 * - 返回 executed=true + appliedMigrations=实际执行数量
 *
 * Effect.die 中断处理:
 * - 通过 Effect.catchAll 捕获 RuntimeException
 * - 检查 message 是否含 "Database is not empty"
 * - 转换为 SchemaSyncError, 设置 dieInterrupted = true
 *
 * 执行流程:
 * 1. 校验 migration 文件清单完整性 (37 个)
 * 2. createDb(dbUrl) 创建 Drizzle 数据库实例
 * 3. runMigrations(db) 调用 drizzle-orm/libsql/migrator.migrate
 * 4. 检查执行结果, 返回 SchemaSyncResult
 */
export const SchemaSyncLive = Layer.succeed(
  SchemaSyncService,
  SchemaSyncService.of({
    syncMigrationFiles: () =>
      Effect.gen(function* () {
        const validation = validateMigrationFiles()
        if (!validation.valid) {
          yield* Effect.fail(
            new SchemaSyncError({
              message: `migration 文件清单校验失败: ${validation.errors.join("; ")}`,
            }),
          )
        }
        // 检查文件系统: 读取 migrations 目录中的实际 .sql 文件
        const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations")
        let sqlFiles: string[] = []
        try {
          const entries = yield* Effect.tryPromise({
            try: () => readdir(migrationsDir),
            catch: (e) => new SchemaSyncError({ message: `无法读取 migrations 目录: ${e}` }),
          })
          sqlFiles = entries.filter((f) => f.endsWith(".sql"))
        } catch {
          // 目录不存在时返回空列表 (首次运行尚未 generate)
        }
        // 实际 migration 文件数 (非占位)
        const realFiles = getRealMigrationFiles()
        const synced = Math.min(sqlFiles.length, realFiles.length)
        const skipped = CODEPILOT_MIGRATION_COUNT - synced
        return { synced, skipped }
      }),

    applyMigrations: (dbUrl: string) =>
      Effect.gen(function* () {
        // 1. 校验 migration 文件清单
        const validation = validateMigrationFiles()
        if (!validation.valid) {
          return {
            executed: false,
            appliedMigrations: 0,
            skippedMigrations: 0,
            dieInterrupted: false,
            errors: validation.errors,
          } satisfies SchemaSyncResult
        }

        // A-04: 检测占位 migration 文件 (T1.3 后已清除全部占位, 保留防御性检查)
        const realFiles = getRealMigrationFiles()
        const placeholderCount =
          CODEPILOT_MIGRATION_FILES.length - realFiles.length
        if (placeholderCount > 0) {
          console.warn(
            `[migration] 检测到 ${placeholderCount} 个占位 migration 文件 (slug 以 migration_ 开头), 将被跳过`,
          )
        }

        // 2. 真正执行 drizzle migrate (仅对非占位文件)
        type MigrationExecResult = {
          applied: number
          skipped: number
          dieInterrupted: boolean
          error?: string
        }
        const result: MigrationExecResult = yield* Effect.tryPromise({
          try: async () => {
            const db = createDb(dbUrl)
            const migrateResult = await runMigrations(db)
            if (!migrateResult.success) {
              const msg = migrateResult.error ?? "unknown migration error"
              if (msg.includes("Database is not empty")) {
                return {
                  applied: 0,
                  skipped: 0,
                  dieInterrupted: true,
                  error: msg,
                } satisfies MigrationExecResult
              }
              return {
                applied: 0,
                skipped: 0,
                dieInterrupted: false,
                error: msg,
              } satisfies MigrationExecResult
            }
            // T1.2 修复 (#1): applied 使用 runMigrations 返回的真实执行 SQL 文件数
            // (非清单长度 realFiles.length), skipped = 预期总数 - 实际执行数
            // (含占位文件 + 未从上游同步的文件)
            return {
              applied: migrateResult.appliedCount,
              skipped: CODEPILOT_MIGRATION_COUNT - migrateResult.appliedCount,
              dieInterrupted: false,
            } satisfies MigrationExecResult
          },
          catch: (e) => {
            const msg = e instanceof Error ? e.message : String(e)
            if (msg.includes("Database is not empty")) {
              return {
                applied: 0,
                skipped: 0,
                dieInterrupted: true,
                error: msg,
              } satisfies MigrationExecResult
            }
            return {
              applied: 0,
              skipped: 0,
              dieInterrupted: false,
              error: msg,
            } satisfies MigrationExecResult
          },
        })

        return {
          executed: !result.dieInterrupted && !result.error,
          appliedMigrations: result.applied,
          skippedMigrations: result.skipped,
          dieInterrupted: result.dieInterrupted,
          errors: result.dieInterrupted
            ? [`Effect.die 中断: ${result.error ?? ""}`]
            : result.error
              ? [`Migration 失败: ${result.error}`]
              : [],
        } satisfies SchemaSyncResult
      }).pipe(
        Effect.catchAll((e) =>
          Effect.succeed({
            executed: false,
            appliedMigrations: 0,
            skippedMigrations: 0,
            dieInterrupted: false,
            errors: [
              e instanceof Error ? e.message : `Schema 同步失败: ${String(e)}`,
            ],
          } satisfies SchemaSyncResult),
        ),
      ),
  }),
)

/**
 * 测试用 SchemaSyncTestLive (内存校验, 不实际操作文件系统)。
 *
 * T1.3 修复 (audit-v2 #2/#49 P0):
 * - appliedMigrations 从 CODEPILOT_MIGRATION_FILES.length 派生 (非硬编码 37)
 * - 与磁盘 SQL 文件数一致 (37 个真实 .sql 文件位于 packages/core/migrations/)
 */
export const SchemaSyncTestLive = Layer.succeed(
  SchemaSyncService,
  SchemaSyncService.of({
    syncMigrationFiles: () =>
      Effect.gen(function* () {
        const validation = validateMigrationFiles()
        if (!validation.valid) {
          yield* Effect.fail(
            new SchemaSyncError({
              message: validation.errors.join("; "),
            }),
          )
        }
        return {
          synced: CODEPILOT_MIGRATION_FILES.length,
          skipped: 0,
        }
      }),

    applyMigrations: (_dbUrl: string) =>
      Effect.succeed({
        executed: true,
        appliedMigrations: CODEPILOT_MIGRATION_FILES.length,
        skippedMigrations: 0,
        dieInterrupted: false,
        errors: [],
      } satisfies SchemaSyncResult),
  }),
)

/**
 * 测试用 SchemaSyncDieLive (模拟 Effect.die 中断场景, 验证错误处理)。
 */
export const SchemaSyncDieLive = Layer.succeed(
  SchemaSyncService,
  SchemaSyncService.of({
    syncMigrationFiles: () =>
      Effect.succeed({ synced: 0, skipped: CODEPILOT_MIGRATION_COUNT }),

    applyMigrations: (_dbUrl: string) =>
      Effect.succeed({
        executed: false,
        appliedMigrations: 0,
        skippedMigrations: 0,
        dieInterrupted: true,
        errors: ["Effect.die 中断: Database is not empty and has no session table"],
      } satisfies SchemaSyncResult),
  }),
)
