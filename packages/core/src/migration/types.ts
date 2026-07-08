// Migration 模块类型定义
// 对应 ADR-027: 全盘 Drizzle (CodePilot 19 表 + 事件溯源)
// 用途: Phase 5 数据迁移工具的类型契约 (JSON/SQLite 旧 schema → Drizzle 新 schema)
//
// 设计要点:
// - 复用 legacy-db 模块类型 (LegacyDbError, LegacySessionRow, LegacyMemoryRow, LegacyAuditLogRow)
// - 迁移结果按表分桶 (sessions / memories / audit_logs / data_migration)
// - 6 处语义损失点单独建模 (SemanticLossReport)
import { Schema } from "effect"
import type {
  LegacyAuditLogRow,
  LegacyMemoryRow,
  LegacySessionRow,
} from "../legacy-db/types"

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

/** 迁移过程错误 (含 phase / table / cause 三维度, 便于定位) */
export class MigrationError extends Schema.TaggedError<MigrationError>()("MigrationError", {
  message: Schema.String,
  phase: Schema.optional(Schema.String),
  table: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}

/** Schema 同步错误 (Effect.die 中断风险, ADR-027 风险 D3) */
export class SchemaSyncError extends Schema.TaggedError<SchemaSyncError>()("SchemaSyncError", {
  message: Schema.String,
  migrationId: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}

/** 配置迁移错误 */
export class ConfigMigrationError extends Schema.TaggedError<ConfigMigrationError>()("ConfigMigrationError", {
  message: Schema.String,
  sourcePath: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}

// ---------------------------------------------------------------------------
// 迁移阶段与配置
// ---------------------------------------------------------------------------

/** 迁移阶段 (按 ADR-027 数据迁移路径 11 项的核心阶段简化) */
export type MigrationPhase =
  | "schema-sync" // CodePilot 37 migration 文件同步
  | "sessions" // 旧 sessions 表 → session + session_message
  | "session_message"
  | "memories" // memories 表 → memory 表
  | "audit_logs" // audit_logs 12 事件 → event 表
  | "audit_log"
  | "data_migration" // data_migration 表去重
  | "config" // .codepilot → .local/share/codepilot
  | "provider"
  | "auth_token"
  | "knowledge_base"
  | "telemetry"
  | "workspace"
  | "tool_call"
  | "verify" // 行数对账

/** 迁移配置 */
export interface MigrationConfig {
  /** 旧 DB 文件路径 (CodePilot SQLite, 默认 ~/.codepilot/data.db) */
  readonly sourceDbUrl: string
  /** 新 DB 文件路径 (CodePilot SQLite, 默认 ~/.local/share/codepilot/codepilot.db) */
  readonly targetDbUrl: string
  /** 旧配置目录 (默认 ~/.codepilot/) */
  readonly sourceConfigDir: string
  /** 新配置目录 (默认 ~/.local/share/codepilot/) */
  readonly targetConfigDir: string
  /** 单表批量大小 (默认 100) */
  readonly batchSize: number
  /** 是否在迁移前清空目标表 (默认 false, 谨慎启用) */
  readonly truncateTarget: boolean
  /** 是否跳过已迁移记录 (基于 data_migration 表去重, 默认 true) */
  readonly skipExisting: boolean
  /** 是否在迁移前备份源数据 (默认 true, 不可逆迁移前置条件 ADR-027 风险 B2) */
  readonly backupSource: boolean
  /** 备份目录 (默认 sourceConfigDir + ".bak") */
  readonly backupDir?: string
}

/** 默认配置 (与 Python 端 ~/.codepilot/data.db 一致) */
export const DEFAULT_MIGRATION_CONFIG: Pick<
  MigrationConfig,
  "sourceDbUrl" | "targetDbUrl" | "sourceConfigDir" | "targetConfigDir" | "batchSize" | "truncateTarget" | "skipExisting" | "backupSource"
> = {
  sourceDbUrl: "~/.codepilot/data.db",
  targetDbUrl: "~/.local/share/codepilot/codepilot.db",
  sourceConfigDir: "~/.codepilot/",
  targetConfigDir: "~/.local/share/codepilot/",
  batchSize: 100,
  truncateTarget: false,
  skipExisting: true,
  backupSource: true,
}

// ---------------------------------------------------------------------------
// 迁移结果统计
// ---------------------------------------------------------------------------

/** 单表迁移统计 */
export interface TableMigrationStats {
  /** 表名 */
  readonly table: string
  /** 源表行数 */
  readonly sourceRows: number
  /** 目标表迁移前行数 */
  readonly targetRowsBefore: number
  /** 目标表迁移后行数 */
  readonly targetRowsAfter: number
  /** 成功迁移行数 */
  readonly migrated: number
  /** 跳过行数 (skipExisting 模式下命中去重) */
  readonly skipped: number
  /** 失败行数 */
  readonly failed: number
  /** 失败原因摘要 (前 N 条) */
  readonly errors: ReadonlyArray<string>
}

/** 整体数据迁移结果 (含语义损失报告)
 *
 * 命名为 DataMigrationResult 以避免与 legacy-db 的 MigrationResult (schema 迁移结果) 冲突。
 */
export interface DataMigrationResult {
  /** 迁移开始时间 (毫秒) */
  readonly startedAt: number
  /** 迁移结束时间 (毫秒) */
  readonly finishedAt: number
  /** 各表迁移统计 */
  readonly tables: ReadonlyArray<TableMigrationStats>
  /** 语义损失报告 (6 处点) */
  readonly semanticLoss: SemanticLossReport
  /** 配置迁移结果 */
  readonly configMigration: ConfigMigrationResult
  /** Schema 同步结果 */
  readonly schemaSync: SchemaSyncResult
  /** 总迁移行数 (各表 migrated 之和) */
  readonly totalMigrated: number
  /** 总失败行数 */
  readonly totalFailed: number
  /** 是否成功 (totalFailed === 0) */
  readonly success: boolean
}

/** 验证结果 (行数对账) */
export interface VerificationResult {
  /** 是否通过 */
  readonly passed: boolean
  /** 各表行数对账明细 */
  readonly tableChecks: ReadonlyArray<TableRowCheck>
  /** 失败明细 */
  readonly failures: ReadonlyArray<string>
}

/** 单表行数对账 */
export interface TableRowCheck {
  readonly table: string
  readonly sourceRows: number
  readonly targetRows: number
  /** 是否通过 (sourceRows === targetRows, 或在 skipExisting 下 targetRows >= sourceRows) */
  readonly passed: boolean
  readonly delta: number
}

// ---------------------------------------------------------------------------
// 6 处语义损失点报告 (ADR-027 §3)
// ---------------------------------------------------------------------------

export interface SemanticLossReport {
  /** 1. memories 表无对应 (已在 memory 模块创建 Drizzle memories 表) - 迁移行数 */
  readonly memoriesOrphanedCount: number
  /** 2. audit_logs 12 事件类型 → event 表行 - 转换计数 */
  readonly auditLogsToEventsCount: number
  /** 3. 时间戳精度 ISO 8601 微秒 → Date.now() 毫秒 - 转换计数 */
  readonly timestampPrecisionLossCount: number
  /** 4. Windows 路径归一化 - 转换计数 */
  readonly windowsPathNormalizedCount: number
  /** 5. RepoMap 缓存独立 SQLite 保留或迁入主库 - 决策记录 */
  readonly repomapCacheStrategy: "keep-separate" | "migrate-to-main" | "rebuild"
  /** 6. data_migration 表去重 - 去重前后行数 */
  readonly dataMigrationDedupBefore: number
  readonly dataMigrationDedupAfter: number
}

// ---------------------------------------------------------------------------
// 配置迁移 (config-migrator.ts)
// ---------------------------------------------------------------------------

export interface ConfigMigrationResult {
  /** 是否执行 */
  readonly executed: boolean
  /** 迁移的文件清单 (源 → 目标) */
  readonly migratedFiles: ReadonlyArray<{ from: string; to: string }>
  /** 环境变量前缀切换记录 (CODEPILOT_ → CODEPILOT_) */
  readonly envVarMappings: ReadonlyArray<{ from: string; to: string; value?: string }>
  /** 生成的 codepilot.jsonc 路径 */
  readonly CodePilotJsoncPath: string | null
  /** 失败明细 */
  readonly errors: ReadonlyArray<string>
}

// ---------------------------------------------------------------------------
// Schema 同步 (schema-sync.ts)
// ---------------------------------------------------------------------------

export interface SchemaSyncResult {
  /** 是否执行 */
  readonly executed: boolean
  /** 应用的 migration 文件数 (CodePilot 37 个) */
  readonly appliedMigrations: number
  /** 跳过的 migration 文件数 (已应用) */
  readonly skippedMigrations: number
  /** 是否触发 Effect.die 中断 (ADR-027 风险 D3) */
  readonly dieInterrupted: boolean
  /** 失败明细 */
  readonly errors: ReadonlyArray<string>
}

/** CodePilot 37 个 migration 文件的元数据 (id + 文件名, 内容从上游同步) */
export interface CodePilotMigrationFile {
  /** 文件名 (格式 {YYYYMMDDHHMMSS}_{slug}.ts) */
  readonly id: string
  /** slug 描述 */
  readonly slug: string
  /** 是否为初始 schema (首文件创建 8 张表) */
  readonly isInitial: boolean
}

// ---------------------------------------------------------------------------
// 语义损失处理 (semantic-loss.ts) - 转换函数的输入/输出契约
// ---------------------------------------------------------------------------

/** audit_logs 12 事件类型 → event 表行的转换结果 */
export interface AuditLogToEventRow {
  /** event.id (UUID 风格, 由 timestamp+sessionId 派生) */
  readonly id: string
  /** event.aggregate_id (按 sessionId 聚合, 无 sessionId 时按 timestamp 派生) */
  readonly aggregateId: string
  /** event.seq (聚合内单调递增, 由 timestamp 排序后下标生成) */
  readonly seq: number
  /** event.type (映射后的 CodePilot event type) */
  readonly type: string
  /** event.data (JSON 序列化, 含原 audit_log 全字段) */
  readonly data: Record<string, unknown>
}

/** 时间戳精度转换结果 (ISO 8601 微秒 → 毫秒整数) */
export interface TimestampConversion {
  readonly original: string
  readonly converted: number
  /** 是否发生精度损失 (原始精度 > 毫秒) */
  readonly precisionLost: boolean
}

/** Windows 路径归一化结果 */
export interface PathNormalization {
  readonly original: string
  readonly normalized: string
  /** 是否发生归一化 (含反斜杠) */
  readonly normalizedChanged: boolean
}

// ---------------------------------------------------------------------------
// 输入数据类型 (从 legacy-db 复用)
// ---------------------------------------------------------------------------

export type {
  LegacyAuditLogRow,
  LegacyMemoryRow,
  LegacySessionRow,
}
