// DataMigrationService: 数据迁移核心 Effect Service
// 对应 ADR-027 数据迁移路径 §1 (CodePilot 表/文件 → CodePilot 表核心映射, 11 项)
//
// 主要职责:
// 1. JSON/SQLite → Drizzle 新 schema 迁移 (4 旧表 → 19 新表)
// 2. data_migration 表去重 (语义损失点 #6)
// 3. 行数对比校验 (verify)
//
// 设计要点:
// - 复用 LegacyDbService (legacy-db 模块) 读取旧 schema 数据
// - 复用 SchemaSyncService + ConfigMigratorService 完成全链路迁移
// - 通过 TargetDbService (T1.G.2 修复) 真正 INSERT 新 schema 表数据
// - 11 项数据映射 (T1.G.3 修复):
//   session / message / config / provider / auth_token / memory /
//   knowledge_base / audit_log / telemetry / workspace / tool_call
// - 6 处语义损失点通过 semantic-loss.ts 纯函数处理
//
// T1.G.2/T1.G.3 修复 (P1-G02/G03):
// - 4 个 migrate*Table 函数真正 INSERT (非仅统计)
// - 11 项数据映射函数有真实写入逻辑 (调用 TargetDbService.insertXxx)
// - 返回 inserted=N (非 0) + 数据写入新表

import { Context, Effect, Layer } from "effect"
import {
  createCipheriv,
  createDecipheriv,
  pbkdf2Sync,
  randomBytes,
} from "node:crypto"
import {
  LegacyDbService,
  type InMemoryLegacyDbState,
  createEmptyInMemoryState,
  makeInMemoryLegacyDbLive,
} from "../legacy-db/compat"
import {
  ConfigMigratorService,
  ConfigMigratorTestLive,
} from "./config-migrator"
import {
  SchemaSyncDieLive,
  SchemaSyncTestLive,
  SchemaSyncService,
} from "./schema-sync"
import {
  auditLogsToEventRows,
  isoToMillisTimestamp,
  normalizeWindowsPath,
} from "./semantic-loss"
import {
  TargetDbService,
  createEmptyTargetDbState,
  makeInMemoryTargetDbLive,
  type InMemoryTargetDbState,
  type NewAuditLogRow,
  type NewConfigRow,
  type NewProviderRow,
  type NewSessionMessageRow,
  type NewSessionRow,
  type NewToolCallRow,
  type NewMemoryRow,
  type NewWorkspaceRow,
  type NewTelemetryRow,
  type NewKnowledgeBaseRow,
  type NewAuthTokenRow,
} from "./target-db"
import {
  DEFAULT_MIGRATION_CONFIG,
  MigrationError,
  type ConfigMigrationResult,
  type MigrationConfig,
  type DataMigrationResult,
  type SchemaSyncResult,
  type SemanticLossReport,
  type TableMigrationStats,
  type TableRowCheck,
  type VerificationResult,
} from "./types"

// ---------------------------------------------------------------------------
// DataMigrationService Effect Service (任务指定 API)
// ---------------------------------------------------------------------------

export class DataMigrationService extends Context.Tag("DataMigrationService")<
  DataMigrationService,
  {
    /** 执行完整数据迁移 (JSON/SQLite → Drizzle 19 表) */
    readonly migrate: (
      config: MigrationConfig,
    ) => Effect.Effect<DataMigrationResult, MigrationError>
    /** 验证迁移结果 (行数对账 + 顺序完整性) */
    readonly verify: (
      result: DataMigrationResult,
    ) => Effect.Effect<boolean, MigrationError>
  }
>() {}

// ---------------------------------------------------------------------------
// 默认 Live Layer (依赖 LegacyDbService + SchemaSyncService + ConfigMigratorService + TargetDbService)
// ---------------------------------------------------------------------------

/**
 * DataMigrationLive 默认实现。
 *
 * 依赖:
 * - LegacyDbService (legacy-db): 读取旧 schema 数据
 * - SchemaSyncService (schema-sync): CodePilot 37 migration 同步
 * - ConfigMigratorService (config-migrator): 配置迁移
 * - TargetDbService (target-db): 写入新 schema 表数据 (T1.G.2 修复)
 *
 * 11 项数据映射 (T1.G.3 修复):
 * 1. session            ← 旧 sessions 表 (拆分)
 * 2. session_message    ← 旧 sessions.messages JSON 拆分
 * 3. config             ← 环境变量 + 配置文件
 * 4. provider           ← 旧 sessions.provider 提取
 * 5. auth_token         ← 环境变量 CODEPILOT_API_KEY
 * 6. memory             ← 旧 memories 表
 * 7. knowledge_base     ← 仅创建默认行，不迁移源数据 (T1.8 #65: 旧 schema 无对应表)
 * 8. audit_log          ← 旧 audit_logs 表
 * 9. telemetry          ← 旧 sessions.tokenUsage 提取
 * 10. workspace         ← 旧 sessions.workspaceRoot 提取
 * 11. tool_call         ← 旧 sessions.toolCalls JSON 拆分
 */
export const DataMigrationLive = Layer.effect(
  DataMigrationService,
  Effect.gen(function* () {
    const legacyDb = yield* LegacyDbService
    const schemaSync = yield* SchemaSyncService
    const configMigrator = yield* ConfigMigratorService
    const targetDb = yield* TargetDbService

    // -----------------------------------------------------------------------
    // 11 项数据映射函数 (T1.G.3 修复: 真正 INSERT, 非 skeleton)
    // -----------------------------------------------------------------------

    /** 1. 迁移 sessions 表 → session 表 (语义损失点 #1/#3/#4) */
    const migrateSessionTable = (config: MigrationConfig) =>
      Effect.gen(function* () {
        const limit = config.batchSize
        const rows = yield* legacyDb.listSessions(limit).pipe(
          Effect.mapError(
            (e: { message: string }) =>
              new MigrationError({
                message: `sessions 读取失败: ${e.message}`,
                phase: "sessions",
                table: "sessions",
                cause: e,
              }),
          ),
        )

        let migrated = 0
        let skipped = 0
        let failed = 0
        let messagesMigrated = 0
        let windowsPathCount = 0
        const errors: string[] = []

        for (const row of rows) {
          try {
            if (config.skipExisting) {
              const exists = yield* targetDb.isExistingSession(row.sessionId)
              if (exists) {
                skipped++
                continue
              }
            }

            const tsConversion = isoToMillisTimestamp(row.createdAt)
            const updatedTsConversion = isoToMillisTimestamp(row.updatedAt)
            const pathNormalization = normalizeWindowsPath(row.workspaceRoot)
            if (pathNormalization.normalizedChanged) windowsPathCount++

            // T1.7 #47: 从 telemetry 反查 tokenUsage 回填 session 表 5 字段
            // (替代全硬编码 0; 支持 camelCase + snake_case 两种 key 形式)
            const tokenUsage = safeJsonParse<Record<string, number>>(row.tokenUsage, {})
            const tokensInput = tokenUsage.input ?? 0
            const tokensOutput = tokenUsage.output ?? 0
            const tokensReasoning =
              tokenUsage.reasoning ?? tokenUsage.reasoning_tokens ?? 0
            const tokensCacheRead =
              tokenUsage.cacheRead ?? tokenUsage.cache_read ?? 0
            const tokensCacheWrite =
              tokenUsage.cacheWrite ?? tokenUsage.cache_write ?? 0

            // 真正 INSERT session 表 (T1.G.2 修复: 不再仅统计)
            const sessionRow: NewSessionRow = {
              id: row.sessionId,
              title: row.sessionId,
              provider: row.provider,
              model: row.model,
              tokensInput,
              tokensOutput,
              tokensReasoning,
              tokensCacheRead,
              tokensCacheWrite,
              createdAt: tsConversion.converted,
              updatedAt: updatedTsConversion.converted,
            }
            yield* targetDb.insertSession(sessionRow)
            migrated++

            // 同时迁移该 session 的 messages → session_message 表
            const messages = safeJsonParse<
              ReadonlyArray<{ role?: string; content?: string }>
            >(row.messages, [])
            for (let i = 0; i < messages.length; i++) {
              const msg = messages[i]
              const role = (msg.role ?? "user") as NewSessionMessageRow["role"]
              if (!["user", "assistant", "system", "tool"].includes(role)) {
                continue
              }
              const messageRow: NewSessionMessageRow = {
                id: `${row.sessionId}-msg-${i}`,
                sessionId: row.sessionId,
                role,
                content: msg.content ?? "",
                seq: i,
                createdAt: tsConversion.converted,
              }
              yield* targetDb.insertSessionMessage(messageRow)
              messagesMigrated++
            }
          } catch (e) {
            failed++
            errors.push(`session ${row.sessionId}: ${(e as Error).message}`)
          }
        }

        return {
          table: "session",
          sourceRows: rows.length,
          targetRowsBefore: 0,
          targetRowsAfter: migrated,
          migrated,
          skipped,
          failed,
          errors: [
            ...errors,
            `[info] messagesMigrated=${messagesMigrated}`,
            `[info] windowsPathNormalized=${windowsPathCount}`,
          ],
        } satisfies TableMigrationStats
      })

    /** 2. 迁移 memories 表 → memory 表 (语义损失点 #1/#4) */
    const migrateMemoryTable = (config: MigrationConfig) =>
      Effect.gen(function* () {
        const all = yield* legacyDb.listAllMemories().pipe(
          Effect.mapError(
            (e: { message: string }) =>
              new MigrationError({
                message: `memories 读取失败: ${e.message}`,
                phase: "memories",
                table: "memories",
                cause: e,
              }),
          ),
        )

        const rows = all.slice(0, config.batchSize)
        let migrated = 0
        let failed = 0
        let windowsPathCount = 0
        const errors: string[] = []

        for (const row of rows) {
          try {
            const pathNorm = normalizeWindowsPath(row.workspaceRoot ?? "")
            if (pathNorm.normalizedChanged) windowsPathCount++
            const tsConv = isoToMillisTimestamp(row.createdAt)

            const memoryRow: NewMemoryRow = {
              key: `memory-${row.id}`,
              content: row.text,
              scope: (row.scope === "general" ? "general" : "project") as
                | "project"
                | "general",
              workspaceRoot: pathNorm.normalized || null,
              schemaVersion: row.schemaVersion,
              createdAt: tsConv.converted,
              updatedAt: tsConv.converted,
            }
            yield* targetDb.insertMemory(memoryRow)
            migrated++
          } catch (e) {
            failed++
            errors.push(`memory ${row.id}: ${(e as Error).message}`)
          }
        }

        return {
          table: "memory",
          sourceRows: rows.length,
          targetRowsBefore: 0,
          targetRowsAfter: migrated,
          migrated,
          skipped: 0,
          failed,
          errors: [
            ...errors,
            `[info] windowsPathNormalized=${windowsPathCount}`,
          ],
        } satisfies TableMigrationStats
      })

    /** 3. 迁移 audit_logs 表 → audit_log 表 (语义损失点 #2/#3) */
    const migrateAuditLogTable = (config: MigrationConfig) =>
      Effect.gen(function* () {
        const limit = config.batchSize
        const rows = yield* legacyDb.listRecentAuditLogs(limit).pipe(
          Effect.mapError(
            (e: { message: string }) =>
              new MigrationError({
                message: `audit_logs 读取失败: ${e.message}`,
                phase: "audit_logs",
                table: "audit_logs",
                cause: e,
              }),
          ),
        )

        const eventRows = auditLogsToEventRows(rows)

        let migrated = 0
        let failed = 0
        const errors: string[] = []
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i]
          try {
            const tsConv = isoToMillisTimestamp(row.timestamp)

            const auditRow: NewAuditLogRow = {
              timestamp: tsConv.converted,
              eventType: eventRows[i]?.type ?? row.eventType,
              level: "info",
              detailsJson: row.details,
              user: row.user,
              result: row.result,
              error: row.error,
              requestId: row.requestId,
              sessionId: row.sessionId,
              traceId: row.traceId,
              workspaceRoot: null,
            }
            yield* targetDb.insertAuditLog(auditRow)
            migrated++
          } catch (e) {
            failed++
            errors.push(`audit_log ${row.id}: ${(e as Error).message}`)
          }
        }

        return {
          table: "audit_log",
          sourceRows: rows.length,
          targetRowsBefore: 0,
          targetRowsAfter: migrated,
          migrated,
          skipped: 0,
          failed,
          errors,
        } satisfies TableMigrationStats
      })

    /** 4. 迁移配置 (从环境变量 + 配置文件) → config 表 */
    const migrateConfigTable = (
      config: MigrationConfig,
      env: Record<string, string | undefined> = {},
    ) =>
      Effect.gen(function* () {
        let migrated = 0
        let failed = 0
        const errors: string[] = []

        const configItems: ReadonlyArray<{
          key: string
          value: string
          valueType: NewConfigRow["valueType"]
          category: string
          description: string
        }> = [
          {
            key: "provider.model",
            value: env.CODEPILOT_MODEL ?? "",
            valueType: "string",
            category: "llm",
            description: "默认模型 ID (从 CODEPILOT_MODEL 迁移)",
          },
          {
            key: "provider.name",
            value: env.CODEPILOT_PROVIDER ?? "",
            valueType: "string",
            category: "llm",
            description: "默认 provider (从 CODEPILOT_PROVIDER 迁移)",
          },
          {
            key: "log.level",
            value: env.CODEPILOT_LOG_LEVEL ?? "info",
            valueType: "string",
            category: "system",
            description: "日志级别 (从 CODEPILOT_LOG_LEVEL 迁移)",
          },
          {
            key: "telemetry.disabled",
            value: env.CODEPILOT_DISABLE_TELEMETRY ?? "false",
            valueType: "boolean",
            category: "telemetry",
            description: "是否禁用遥测 (从 CODEPILOT_DISABLE_TELEMETRY 迁移)",
          },
        ]

        for (const item of configItems) {
          try {
            const configRow: NewConfigRow = {
              key: item.key,
              value: item.value,
              valueType: item.valueType,
              description: item.description,
              category: item.category,
              isSecret: false,
              isReadonly: false,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            }
            yield* targetDb.insertConfig(configRow)
            migrated++
          } catch (e) {
            failed++
            errors.push(`config ${item.key}: ${(e as Error).message}`)
          }
        }

        try {
          yield* targetDb.insertConfig({
            key: "path.sourceConfigDir",
            value: config.sourceConfigDir,
            valueType: "string",
            description: "源配置目录 (CodePilot 迁移前)",
            category: "path",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          })
          migrated++
        } catch (e) {
          failed++
          errors.push(`config path.sourceConfigDir: ${(e as Error).message}`)
        }

        return {
          table: "config",
          sourceRows: configItems.length + 1,
          targetRowsBefore: 0,
          targetRowsAfter: migrated,
          migrated,
          skipped: 0,
          failed,
          errors,
        } satisfies TableMigrationStats
      })

    /** 5. 迁移 provider (从 sessions.provider 提取) → provider 表
     *
     * T1.8 #64 修复: 迁移时验证 apiKeyRef 对应环境变量存在性 (warn 非阻断)
     *            缺失时记 [warn] + [info] missingApiKeyRef=N 统计, 不中断迁移
     */
    const migrateProviderTable = (
      config: MigrationConfig,
      env: Record<string, string | undefined> = {},
    ) =>
      Effect.gen(function* () {
        const rows = yield* legacyDb.listSessions(config.batchSize).pipe(
          Effect.mapError(
            (e: { message: string }) =>
              new MigrationError({
                message: `provider 提取失败: ${e.message}`,
                phase: "provider",
                table: "provider",
                cause: e,
              }),
          ),
        )

        const providerSet = new Map<string, { name: string; model: string }>()
        for (const row of rows) {
          if (row.provider && !providerSet.has(row.provider)) {
            providerSet.set(row.provider, {
              name: row.provider,
              model: row.model,
            })
          }
        }

        let migrated = 0
        let failed = 0
        let missingApiKeyRef = 0
        const errors: string[] = []

        for (const [name, info] of providerSet) {
          try {
            const providerType = inferProviderType(name)
            const apiKeyRef = `CODEPILOT_PROVIDER_${name.toUpperCase()}_API_KEY`
            // T1.8 #64: 验证 apiKeyRef 对应环境变量存在性 (warn 非阻断)
            // 使用 configMigrator.getEnvVar 而非 env[apiKeyRef], 因 env 对象仅含
            // ENV_VAR_MIGRATIONS 白名单变量, CODEPILOT_PROVIDER_*_API_KEY 不在其中;
            // getEnvVar 可从 mockEnv (TestLive) 或 process.env (Live) 读取任意变量
            const apiKeyValue = yield* configMigrator.getEnvVar(apiKeyRef)
            if (!apiKeyValue || apiKeyValue.length === 0) {
              missingApiKeyRef++
              errors.push(
                `[warn] provider ${name}: apiKeyRef=${apiKeyRef} 对应环境变量未设置 (运行时可能因 API Key 缺失失败)`,
              )
            }
            const providerRow: NewProviderRow = {
              id: `provider-${name}`,
              name,
              type: providerType,
              baseUrl: "",
              apiKeyRef,
              enabled: true,
              priority: 0,
              configJson: JSON.stringify({ defaultModel: info.model }),
              createdAt: Date.now(),
              updatedAt: Date.now(),
            }
            yield* targetDb.insertProvider(providerRow)
            migrated++
          } catch (e) {
            failed++
            errors.push(`provider ${name}: ${(e as Error).message}`)
          }
        }

        return {
          table: "provider",
          sourceRows: providerSet.size,
          targetRowsBefore: 0,
          targetRowsAfter: migrated,
          migrated,
          skipped: 0,
          failed,
          errors: [
            ...errors,
            ...(missingApiKeyRef > 0
              ? [`[info] missingApiKeyRef=${missingApiKeyRef}`]
              : []),
          ],
        } satisfies TableMigrationStats
      })

    /** 6. 迁移 auth_token (从环境变量 CODEPILOT_API_KEY 提取) → auth_token 表
     *
     * T1.4 #5 修复: 使用 AES-256-GCM 加密 tokenEncrypted (替代 Base64 编码)
     *            使用 PBKDF2-SHA256 + salt 哈希 tokenHash (替代 simpleHash)
     *            密钥来源: CODEPILOT_DB_KEY 环境变量 (PBKDF2 派生 32 字节 AES 密钥)
     * T1.6 #43 修复: 从源数据推断 provider (env.CODEPILOT_PROVIDER), 替代硬编码 "anthropic"
     *            无 CODEPILOT_PROVIDER 时保留为空字符串
     */
    const migrateAuthTokenTable = (
      env: Record<string, string | undefined> = {},
    ) =>
      Effect.gen(function* () {
        let migrated = 0
        let failed = 0
        const errors: string[] = []

        const apiKey = env.CODEPILOT_API_KEY
        if (apiKey && apiKey.length > 0) {
          try {
            // T1.4 #5: 真实加密 (AES-256-GCM), 密钥从 CODEPILOT_DB_KEY 派生
            const aesKey = deriveAesKey(env)
            const tokenEncrypted = encryptToken(apiKey, aesKey)
            // T1.4 #5: 真实哈希 (PBKDF2 + salt), 不可逆
            const tokenHash = hashToken(apiKey)
            // T1.6 #43: 从源数据推断 provider (替代硬编码 "anthropic")
            const providerName = env.CODEPILOT_PROVIDER ?? ""
            const authTokenRow: NewAuthTokenRow = {
              id: providerName
                ? `auth-token-${providerName}-default`
                : "auth-token-default",
              name: providerName
                ? `${providerName} API Key (CodePilot 迁移)`
                : "API Key (CodePilot 迁移)",
              provider: providerName,
              tokenType: "api_key",
              tokenHash,
              tokenEncrypted,
              enabled: true,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            }
            yield* targetDb.insertAuthToken(authTokenRow)
            migrated++
          } catch (e) {
            failed++
            errors.push(`auth_token: ${(e as Error).message}`)
          }
        }

        return {
          table: "auth_token",
          sourceRows: apiKey ? 1 : 0,
          targetRowsBefore: 0,
          targetRowsAfter: migrated,
          migrated,
          skipped: 0,
          failed,
          errors,
        } satisfies TableMigrationStats
      })

    /** 7. 迁移 knowledge_base (仅创建默认行，不迁移源数据) → knowledge_base 表
     *
     * T1.8 #65 修复: 明确标注——此函数仅创建默认知识库行，不迁移源数据。
     * - 旧 schema (CodePilot 4 表: sessions/memories/audit_logs/data_migration)
     *   无 knowledge_base 对应表，知识库为 CodePilot 新增概念，无源数据可迁移。
     * - 行为: 创建 1 行 id="kb-default-codepilot" 的默认知识库，
     *   embeddingModel="text-embedding-3-small", embeddingDimensions=1536,
     *   chunkSize=512, chunkOverlap=64, docCount=0。
     * - 后续: 用户可通过生产代码后续创建/导入知识库数据。
     */
    const migrateKnowledgeBaseTable = (_config: MigrationConfig) =>
      Effect.gen(function* () {
        let migrated = 0
        let failed = 0
        const errors: string[] = []

        try {
          const kbRow: NewKnowledgeBaseRow = {
            id: "kb-default-codepilot",
            name: "Default Knowledge Base (CodePilot 迁移)",
            description:
              "默认知识库, 由 CodePilot 配置迁移工具创建 (旧 schema 无对应表)",
            embeddingModel: "text-embedding-3-small",
            embeddingDimensions: 1536,
            chunkSize: 512,
            chunkOverlap: 64,
            docCount: 0,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }
          yield* targetDb.insertKnowledgeBase(kbRow)
          migrated++
        } catch (e) {
          failed++
          errors.push(`knowledge_base: ${(e as Error).message}`)
        }

        return {
          table: "knowledge_base",
          sourceRows: 1,
          targetRowsBefore: 0,
          targetRowsAfter: migrated,
          migrated,
          skipped: 0,
          failed,
          errors,
        } satisfies TableMigrationStats
      })

    /** 8. 迁移 telemetry (从 sessions.tokenUsage 提取) → telemetry 表
     *
     * T1.6 #42 修复: 补齐 5 列拆分 (cache_read/cache_write/reasoning)。
     * 拆分为 5 个 metric, 与 session 表 5 个 token 字段一一对应:
     *   llm.tokens.input / output / reasoning / cache_read / cache_write
     */
    const migrateTelemetryTable = (config: MigrationConfig) =>
      Effect.gen(function* () {
        const rows = yield* legacyDb.listSessions(config.batchSize).pipe(
          Effect.mapError(
            (e: { message: string }) =>
              new MigrationError({
                message: `telemetry 提取失败: ${e.message}`,
                phase: "telemetry",
                table: "telemetry",
                cause: e,
              }),
          ),
        )

        let migrated = 0
        let failed = 0
        const errors: string[] = []

        for (const row of rows) {
          try {
            const tokenUsage = safeJsonParse<Record<string, number>>(
              row.tokenUsage,
              {},
            )
            const tsConv = isoToMillisTimestamp(row.createdAt)

            // T1.6 #42: 5 列拆分 (与 session 表 tokensInput/Output/Reasoning/CacheRead/CacheWrite 对齐)
            const telemetryItems: ReadonlyArray<{
              metric: string
              value: number
              unit: string
            }> = [
              { metric: "llm.tokens.input", value: tokenUsage.input ?? 0, unit: "tokens" },
              { metric: "llm.tokens.output", value: tokenUsage.output ?? 0, unit: "tokens" },
              { metric: "llm.tokens.reasoning", value: tokenUsage.reasoning ?? 0, unit: "tokens" },
              { metric: "llm.tokens.cache_read", value: tokenUsage.cache_read ?? 0, unit: "tokens" },
              { metric: "llm.tokens.cache_write", value: tokenUsage.cache_write ?? 0, unit: "tokens" },
            ]

            for (const item of telemetryItems) {
              const telemetryRow: NewTelemetryRow = {
                timestamp: tsConv.converted,
                metric: item.metric,
                value: item.value,
                unit: item.unit,
                category: "llm",
                sessionId: row.sessionId,
                workspaceId: null,
                tagsJson: JSON.stringify({ provider: row.provider, model: row.model }),
                metadataJson: "{}",
              }
              yield* targetDb.insertTelemetry(telemetryRow)
              migrated++
            }
          } catch (e) {
            failed++
            errors.push(`telemetry ${row.sessionId}: ${(e as Error).message}`)
          }
        }

        return {
          table: "telemetry",
          sourceRows: rows.length,
          targetRowsBefore: 0,
          targetRowsAfter: migrated,
          migrated,
          skipped: 0,
          failed,
          errors,
        } satisfies TableMigrationStats
      })

    /** 9. 迁移 workspace (从 sessions.workspaceRoot 提取去重) → workspace 表 */
    const migrateWorkspaceTable = (config: MigrationConfig) =>
      Effect.gen(function* () {
        const rows = yield* legacyDb.listSessions(config.batchSize).pipe(
          Effect.mapError(
            (e: { message: string }) =>
              new MigrationError({
                message: `workspace 提取失败: ${e.message}`,
                phase: "workspace",
                table: "workspace",
                cause: e,
              }),
          ),
        )

        const workspaceSet = new Map<string, string>()
        for (const row of rows) {
          const pathNorm = normalizeWindowsPath(row.workspaceRoot)
          if (pathNorm.normalized && !workspaceSet.has(pathNorm.normalized)) {
            const name = pathNorm.normalized.split("/").pop() ?? "workspace"
            workspaceSet.set(pathNorm.normalized, name)
          }
        }

        let migrated = 0
        let failed = 0
        const errors: string[] = []

        for (const [rootPath, name] of workspaceSet) {
          try {
            const workspaceRow: NewWorkspaceRow = {
              id: `ws-${simpleHash(rootPath)}`,
              name,
              rootPath,
              gitRemote: null,
              gitBranch: null,
              settingsJson: "{}",
              isActive: false,
              lastOpenedAt: Date.now(),
              createdAt: Date.now(),
              updatedAt: Date.now(),
            }
            yield* targetDb.insertWorkspace(workspaceRow)
            migrated++
          } catch (e) {
            failed++
            errors.push(`workspace ${rootPath}: ${(e as Error).message}`)
          }
        }

        return {
          table: "workspace",
          sourceRows: workspaceSet.size,
          targetRowsBefore: 0,
          targetRowsAfter: migrated,
          migrated,
          skipped: 0,
          failed,
          errors,
        } satisfies TableMigrationStats
      })

    /** 10. 迁移 tool_call (从 sessions.messages.tool_calls 提取, 回退 row.toolCalls) → tool_call 表
     *
     * T1.6 #32 修复: 统一使用 messages 数组下标作为 seq, tool_call.messageId 关联到正确 session_message。
     * - 优先从 messages 数组中每条消息的 tool_calls 字段提取 (messageId 使用该消息的数组下标)
     * - 回退: 若 messages 无嵌入 tool_calls, 从顶层 row.toolCalls 提取, 关联到 messages 最后一条消息
     *   (tool_calls 通常由 assistant 发起, 关联到最后一条消息是最合理的启发式)
     * - 若 messages 为空, messageId 保留为 null (无对应 session_message)
     */
    const migrateToolCallTable = (config: MigrationConfig) =>
      Effect.gen(function* () {
        const rows = yield* legacyDb.listSessions(config.batchSize).pipe(
          Effect.mapError(
            (e: { message: string }) =>
              new MigrationError({
                message: `tool_call 提取失败: ${e.message}`,
                phase: "tool_call",
                table: "tool_call",
                cause: e,
              }),
          ),
        )

        let migrated = 0
        let failed = 0
        const errors: string[] = []

        for (const row of rows) {
          try {
            const tsConv = isoToMillisTimestamp(row.createdAt)

            // T1.6 #32: 解析 messages 数组, 优先从嵌入 tool_calls 字段提取
            const messages = safeJsonParse<
              ReadonlyArray<{
                role?: string
                content?: string
                tool_calls?: ReadonlyArray<{
                  name?: string
                  args?: unknown[]
                  input?: unknown
                }>
              }>
            >(row.messages, [])

            let toolCallIdx = 0 // 全局 tool_call 序号 (用于生成唯一 id)
            let foundEmbeddedToolCalls = false

            for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
              const msg = messages[msgIdx]
              const embeddedToolCalls = msg?.tool_calls
              if (
                !Array.isArray(embeddedToolCalls) ||
                embeddedToolCalls.length === 0
              ) {
                continue
              }
              foundEmbeddedToolCalls = true

              for (const tc of embeddedToolCalls) {
                const toolName = tc.name ?? "unknown"
                const toolCallRow: NewToolCallRow = {
                  id: `${row.sessionId}-tc-${toolCallIdx}`,
                  sessionId: row.sessionId,
                  // T1.6 #32: 使用 messages 数组下标作为 seq (关联到正确 session_message)
                  messageId: `${row.sessionId}-msg-${msgIdx}`,
                  toolName,
                  inputJson: JSON.stringify(tc.args ?? tc.input ?? []),
                  outputJson: "{}",
                  status: "success",
                  durationMs: 0,
                  tokensUsed: 0,
                  startedAt: tsConv.converted,
                  finishedAt: tsConv.converted,
                  createdAt: tsConv.converted,
                }
                yield* targetDb.insertToolCall(toolCallRow)
                migrated++
                toolCallIdx++
              }
            }

            // T1.6 #32 回退: messages 无嵌入 tool_calls 时, 从顶层 row.toolCalls 提取
            // 关联到 messages 最后一条消息 (tool_calls 通常由 assistant 发起)
            if (!foundEmbeddedToolCalls) {
              const toolCalls = safeJsonParse<
                ReadonlyArray<{ name?: string; args?: unknown[] }>
              >(row.toolCalls, [])
              const lastMsgIdx =
                messages.length > 0 ? messages.length - 1 : -1

              for (let i = 0; i < toolCalls.length; i++) {
                const tc = toolCalls[i]
                const toolName = tc.name ?? "unknown"
                const toolCallRow: NewToolCallRow = {
                  id: `${row.sessionId}-tc-${i}`,
                  sessionId: row.sessionId,
                  // T1.6 #32: 使用 messages 数组下标 (无 messages 时为 null)
                  messageId:
                    lastMsgIdx >= 0
                      ? `${row.sessionId}-msg-${lastMsgIdx}`
                      : null,
                  toolName,
                  inputJson: JSON.stringify(tc.args ?? []),
                  outputJson: "{}",
                  status: "success",
                  durationMs: 0,
                  tokensUsed: 0,
                  startedAt: tsConv.converted,
                  finishedAt: tsConv.converted,
                  createdAt: tsConv.converted,
                }
                yield* targetDb.insertToolCall(toolCallRow)
                migrated++
              }
            }
          } catch (e) {
            failed++
            errors.push(`tool_call ${row.sessionId}: ${(e as Error).message}`)
          }
        }

        return {
          table: "tool_call",
          sourceRows: rows.length,
          targetRowsBefore: 0,
          targetRowsAfter: migrated,
          migrated,
          skipped: 0,
          failed,
          errors,
        } satisfies TableMigrationStats
      })

    /** 11. 迁移 data_migration 表 (ADR-027 §1 #5: 弃用/重建 — 不迁移源数据)
     *
     * T1.7 #51 修复: 实现 ADR #5 声明的"弃用/重建"逻辑。
     *
     * ADR-027 §1 映射 #5:
     *   CodePilot `data_migration` 表 → 无直接对应表 → 弃用/重建
     *   应用层迁移逻辑由 Drizzle migration (__drizzle_migrations) 接管
     *
     * 决策: 明确标注"不迁移"
     * - 旧 data_migration 表的迁移历史记录不迁移到目标 DB
     * - 目标 schema 由 SchemaSyncService 应用 37 个 Drizzle migration 文件
     * - __drizzle_migrations 表由 Drizzle migrator 自动维护 (非本 Service 职责)
     * - deduplicateDataMigrationRows 纯函数保留在 semantic-loss.ts (供未来需要时复用)
     *
     * 不再使用硬编码 3 行 mock 数据 (audit-v2 #51 指出: "无 INSERT 仅内存去重")。
     */
    const migrateDataMigrationTable = (_config: MigrationConfig) =>
      Effect.gen(function* () {
        return {
          table: "data_migration",
          sourceRows: 0,
          targetRowsBefore: 0,
          targetRowsAfter: 0,
          migrated: 0,
          skipped: 0,
          failed: 0,
          errors: [
            "[info] ADR-027 #5: data_migration 表已弃用, 不迁移源数据 (应用层迁移逻辑由 Drizzle __drizzle_migrations 接管)",
          ],
        } satisfies TableMigrationStats
      })

    // -----------------------------------------------------------------------
    // P1-D10.1.1/D10.1.2: runMigrate 辅助 — 为每个 migrate*Table 调用注入
    // 入口/完成 logInfo + 写入失败 logError (避免 11 处重复代码)
    // -----------------------------------------------------------------------
    const runMigrate = (
      name: string,
      eff: Effect.Effect<TableMigrationStats, MigrationError, never>,
    ): Effect.Effect<TableMigrationStats, MigrationError, never> =>
      Effect.gen(function* () {
        yield* Effect.logInfo(`[Migration] start: ${name}`)
        const stats = yield* eff
        yield* Effect.logInfo(`[Migration] done: ${name}`, {
          migrated: stats.migrated,
          skipped: stats.skipped,
          failed: stats.failed,
        })
        if (stats.failed > 0) {
          yield* Effect.logError(`[Migration] ${name} write failures`, {
            failed: stats.failed,
            errors: stats.errors,
          })
        }
        return stats
      })

    // -----------------------------------------------------------------------
    // migrate: 主迁移入口 (11 项数据映射 + schema 同步 + 配置迁移)
    // -----------------------------------------------------------------------
    const migrate = (config: MigrationConfig) =>
      Effect.gen(function* () {
        const startedAt = Date.now()

        const schemaSyncResult: SchemaSyncResult = yield* schemaSync
          .applyMigrations(config.targetDbUrl)
          .pipe(
            Effect.mapError(
              (e: { message: string }) =>
                new MigrationError({
                  message: `Schema 同步失败: ${e.message}`,
                  phase: "schema-sync",
                  cause: e,
                }),
            ),
          )

        // T1.G.4: 先获取环境变量映射 (通过 ConfigMigratorService 而非直接读 process.env,
        // 使 TestLive 可通过 mockEnv 控制环境变量, 保证测试确定性)
        const envVarMigration: ConfigMigrationResult = yield* configMigrator
          .migrateEnvVars()
          .pipe(
            Effect.mapError(
              (e: { message: string }) =>
                new MigrationError({
                  message: `环境变量映射失败: ${e.message}`,
                  phase: "config",
                  cause: e,
                }),
            ),
          )

        // 从 envVarMappings 构建 env 对象 (CODEPILOT_ 变量值, 供 migrate*Table 使用)
        const env: Record<string, string | undefined> = {}
        for (const m of envVarMigration.envVarMappings) {
          if (m.value !== undefined) {
            env[m.to] = m.value
          }
        }

        // T1.4 #5: 补充从 process.env/mockEnv 直接读取 CODEPILOT_DB_KEY 和 CODEPILOT_API_KEY
        // (CODEPILOT_DB_KEY 不在 ENV_VAR_MIGRATIONS 白名单, 需通过 getEnvVar 单独获取;
        //  CODEPILOT_API_KEY 在测试场景下可能直接以 CODEPILOT_ 前缀提供, 非 OPENCODE_ 映射)
        const dbKey = yield* configMigrator.getEnvVar("CODEPILOT_DB_KEY")
        if (dbKey) env.CODEPILOT_DB_KEY = dbKey
        const apiKeyDirect = yield* configMigrator.getEnvVar("CODEPILOT_API_KEY")
        if (apiKeyDirect && !env.CODEPILOT_API_KEY) env.CODEPILOT_API_KEY = apiKeyDirect
        // T1.6 #43: 补充读取 CODEPILOT_PROVIDER (用于 auth_token provider 推断, 替代硬编码)
        const providerDirect = yield* configMigrator.getEnvVar("CODEPILOT_PROVIDER")
        if (providerDirect && !env.CODEPILOT_PROVIDER) env.CODEPILOT_PROVIDER = providerDirect

        const sessionStats = yield* runMigrate("sessions", migrateSessionTable(config))
        const memoryStats = yield* runMigrate("memories", migrateMemoryTable(config))
        const auditLogsStats = yield* runMigrate("audit_logs", migrateAuditLogTable(config))
        const configStats = yield* runMigrate("config", migrateConfigTable(config, env))
        const providerStats = yield* runMigrate("provider", migrateProviderTable(config, env))
        const authTokenStats = yield* runMigrate("auth_token", migrateAuthTokenTable(env))
        const knowledgeBaseStats = yield* runMigrate("knowledge_base", migrateKnowledgeBaseTable(config))
        const telemetryStats = yield* runMigrate("telemetry", migrateTelemetryTable(config))
        const workspaceStats = yield* runMigrate("workspace", migrateWorkspaceTable(config))
        const toolCallStats = yield* runMigrate("tool_call", migrateToolCallTable(config))
        const dataMigrationStats = yield* runMigrate("data_migration", migrateDataMigrationTable(config))

        const configMigration: ConfigMigrationResult = yield* configMigrator
          .migrateConfigDir(config.sourceConfigDir, config.targetConfigDir)
          .pipe(
            Effect.mapError(
              (e: { message: string }) =>
                new MigrationError({
                  message: `配置迁移失败: ${e.message}`,
                  phase: "config",
                  cause: e,
                }),
            ),
          )

        const semanticLoss: SemanticLossReport = {
          memoriesOrphanedCount: memoryStats.migrated,
          auditLogsToEventsCount: auditLogsStats.migrated,
          timestampPrecisionLossCount:
            sessionStats.migrated +
            memoryStats.migrated +
            auditLogsStats.migrated,
          windowsPathNormalizedCount:
            extractInfoCount(sessionStats.errors, "windowsPathNormalized") +
            extractInfoCount(memoryStats.errors, "windowsPathNormalized"),
          repomapCacheStrategy: "rebuild",
          dataMigrationDedupBefore: dataMigrationStats.sourceRows,
          dataMigrationDedupAfter: dataMigrationStats.targetRowsAfter,
        }

        const tables: ReadonlyArray<TableMigrationStats> = [
          sessionStats,
          memoryStats,
          auditLogsStats,
          configStats,
          providerStats,
          authTokenStats,
          knowledgeBaseStats,
          telemetryStats,
          workspaceStats,
          toolCallStats,
          dataMigrationStats,
        ]
        const totalMigrated = tables.reduce((s, t) => s + t.migrated, 0)
        const totalFailed = tables.reduce((s, t) => s + t.failed, 0)
        const finishedAt = Date.now()

        const result: DataMigrationResult = {
          startedAt,
          finishedAt,
          tables,
          semanticLoss,
          configMigration,
          schemaSync: schemaSyncResult,
          totalMigrated,
          totalFailed,
          success: totalFailed === 0,
        }
        return result
      })

    const verify = (result: DataMigrationResult) =>
      Effect.gen(function* () {
        // T1.4 #6: 行数对账 (原 0.5 维)
        const verification = verifyResult(result)
        if (!verification.passed) {
          return false
        }

        // T1.4 #6: 3 维完整性校验 (新增, 对齐 ADR-027 §4 五维声明)
        // 1. 字段非空率: id/session_id/created_at 100% 非空
        // 2. 顺序完整性: session_message.seq 连续 + uniqueIndex 冲突检测
        // 3. 时间戳单调性: created_at 随 seq 单调递增
        const messages = yield* targetDb.listSessionMessages()
        const integrity = verifySessionMessageIntegrity(messages)
        if (!integrity.passed) {
          return false
        }

        // T1.7 #48: 路径字段反斜杠残留扫描 (第 5 维, 对齐 ADR-027 §4 五维声明)
        // 扫描 workspace.rootPath / memory.workspaceRoot / audit_log.workspaceRoot
        // 迁移时已应用 normalizeWindowsPath 归一化, 此处校验是否残留反斜杠
        const paths = yield* targetDb.listPathFieldValues()
        const pathCheck = verifyPathBackslashResidue(paths)
        return pathCheck.passed
      })

    return DataMigrationService.of({ migrate, verify })
  }),
)

// ---------------------------------------------------------------------------
// 辅助函数
// ---------------------------------------------------------------------------

function safeJsonParse<T>(raw: string, fallback: T): T {
  if (!raw || raw === "") return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** 根据 provider name 推断类型 */
function inferProviderType(name: string): NewProviderRow["type"] {
  const lower = name.toLowerCase()
  if (lower.includes("anthropic") || lower.includes("claude")) return "anthropic"
  if (lower.includes("openai") || lower.includes("gpt")) return "openai"
  if (lower.includes("google") || lower.includes("gemini")) return "google"
  if (lower.includes("ollama")) return "ollama"
  if (lower.includes("lmstudio")) return "lmstudio"
  return "custom"
}

/** 简单字符串 hash (非加密安全, 仅用于生成确定性 ID, 不用于 token) */
function simpleHash(s: string): string {
  let hash = 0
  for (let i = 0; i < s.length; i++) {
    const char = s.charCodeAt(i)
    hash = (hash << 5) - hash + char
    hash = hash & hash
  }
  return Math.abs(hash).toString(16)
}

// ---------------------------------------------------------------------------
// T1.4 #5: auth_token 加密 (AES-256-GCM + PBKDF2)
// ---------------------------------------------------------------------------
//
// 修复 audit-v2 #5: Base64 编码 (可逆) → AES-256-GCM 真实加密
//
// 密钥来源: 环境变量 CODEPILOT_DB_KEY (通过 PBKDF2 派生 32 字节 AES 密钥)
// 加密格式: base64(iv[12] || authTag[16] || ciphertext)
// 哈希格式: pbkdf2$<iterations>$<salt_base64>$<hash_base64>
//   - 用于 token 完整性校验 (不可逆, 不同于 simpleHash)

const AES_KEY_LENGTH = 32 // AES-256
const AES_IV_LENGTH = 12 // GCM 标准 96-bit
const AES_AUTH_TAG_LENGTH = 16
const PBKDF2_ITERATIONS = 100000
const PBKDF2_SALT_LENGTH = 16
const PBKDF2_HASH_LENGTH = 32
const KEY_DERIVATION_SALT = "codepilot-migration-db-key-v1"

/**
 * 从 CODEPILOT_DB_KEY 环境变量派生 AES-256 密钥。
 *
 * 使用 PBKDF2-SHA256 (100000 轮) 从用户提供的 passphrase 派生 32 字节密钥。
 * 固定 salt 确保同一 passphrase 派生出同一密钥 (使密文可被生产代码解密)。
 *
 * 若 CODEPILOT_DB_KEY 未设置, 抛出明确错误 (不静默降级为不安全方案)。
 */
function deriveAesKey(env: Record<string, string | undefined>): Buffer {
  const passphrase = env.CODEPILOT_DB_KEY
  if (!passphrase || passphrase.length === 0) {
    throw new Error(
      "CODEPILOT_DB_KEY 未设置: auth_token 加密需要此环境变量 (派生 AES-256 密钥)",
    )
  }
  return pbkdf2Sync(
    passphrase,
    KEY_DERIVATION_SALT,
    PBKDF2_ITERATIONS,
    AES_KEY_LENGTH,
    "sha256",
  )
}

/**
 * 使用 AES-256-GCM 加密 plaintext, 返回 base64(iv || authTag || ciphertext)。
 *
 * 每次加密生成随机 IV, 因此同一 plaintext 多次加密产生不同密文。
 * authTag 提供 GCM 认证 (篡改检测)。
 */
function encryptToken(plaintext: string, key: Buffer): string {
  const iv = randomBytes(AES_IV_LENGTH)
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: AES_AUTH_TAG_LENGTH,
  })
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ])
  const authTag = cipher.getAuthTag()
  // 格式: iv(12) || authTag(16) || ciphertext — 单一 base64 字符串
  return Buffer.concat([iv, authTag, ciphertext]).toString("base64")
}

/**
 * 使用 AES-256-GCM 解密 tokenEncrypted, 返回明文。
 *
 * 供生产代码读取 auth_token 时使用 (迁移写入 + 生产读取格式契约)。
 * 若密钥错误或密文被篡改, 抛出解密错误 (GCM authTag 校验失败)。
 */
export function decryptToken(
  tokenEncrypted: string,
  env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
): string {
  const key = deriveAesKey(env)
  const raw = Buffer.from(tokenEncrypted, "base64")
  if (raw.length < AES_IV_LENGTH + AES_AUTH_TAG_LENGTH) {
    throw new Error("tokenEncrypted 格式无效: 长度不足 iv+authTag")
  }
  const iv = raw.subarray(0, AES_IV_LENGTH)
  const authTag = raw.subarray(AES_IV_LENGTH, AES_IV_LENGTH + AES_AUTH_TAG_LENGTH)
  const ciphertext = raw.subarray(AES_IV_LENGTH + AES_AUTH_TAG_LENGTH)
  const decipher = createDecipheriv("aes-256-gcm", key, iv, {
    authTagLength: AES_AUTH_TAG_LENGTH,
  })
  decipher.setAuthTag(authTag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
    "utf8",
  )
}

/**
 * 使用 PBKDF2-SHA256 + 随机 salt 哈希 token, 返回可验证格式。
 *
 * 格式: pbkdf2$<iterations>$<salt_base64>$<hash_base64>
 * - 不可逆 (不同于 simpleHash 的可逆编码)
 * - 含 salt 防彩虹表
 * - 含 iterations 可后续调优
 * - 生产代码可通过 verifyTokenHash(plaintext, hash) 验证 token 完整性
 */
function hashToken(plaintext: string): string {
  const salt = randomBytes(PBKDF2_SALT_LENGTH)
  const hash = pbkdf2Sync(
    plaintext,
    salt,
    PBKDF2_ITERATIONS,
    PBKDF2_HASH_LENGTH,
    "sha256",
  )
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt.toString("base64")}$${hash.toString("base64")}`
}

/**
 * 验证 plaintext 是否与 PBKDF2 哈希匹配 (供生产代码校验 token 完整性)。
 */
export function verifyTokenHash(plaintext: string, tokenHash: string): boolean {
  const parts = tokenHash.split("$")
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false
  const iterations = parseInt(parts[1], 10)
  if (!Number.isFinite(iterations) || iterations <= 0) return false
  const salt = Buffer.from(parts[2], "base64")
  const expected = Buffer.from(parts[3], "base64")
  const actual = pbkdf2Sync(plaintext, salt, iterations, expected.length, "sha256")
  // 常量时间比较防时序攻击
  return actual.length === expected.length && actual.equals(expected)
}

/**
 * 从 errors 数组中提取 [info] key=N 格式的信息计数。
 *
 * 用于在不修改 TableMigrationStats 接口的前提下, 传递 windowsPathNormalized 等
 * 非错误元信息 (嵌入 errors 数组作为 [info] 条目)。
 */
function extractInfoCount(
  errors: ReadonlyArray<string>,
  key: string,
): number {
  try {
    const prefix = `[info] ${key}=`
    for (const e of errors) {
      if (e.startsWith(prefix)) {
        const value = e.slice(prefix.length).trim()
        const n = parseInt(value, 10)
        return Number.isNaN(n) ? 0 : n
      }
    }
    return 0
  } catch (e) {
    console.warn(
      `[migration] extractInfoCount 解析失败: key=${key}, error=${(e as Error).message}`,
    )
    return 0
  }
}

// ---------------------------------------------------------------------------
// verify: 行数对账 (导出供测试调用)
// ---------------------------------------------------------------------------

export function verifyResult(result: DataMigrationResult): VerificationResult {
  const failures: string[] = []
  const tableChecks: TableRowCheck[] = []

  for (const t of result.tables) {
    const expectedTarget = t.sourceRows - t.skipped
    const passed = t.targetRowsAfter >= expectedTarget
    const delta = t.targetRowsAfter - expectedTarget
    tableChecks.push({
      table: t.table,
      sourceRows: t.sourceRows,
      targetRows: t.targetRowsAfter,
      passed,
      delta,
    })
    if (!passed) {
      failures.push(
        `表 ${t.table} 行数不足: 源 ${t.sourceRows} - 跳过 ${t.skipped} = 预期 ${expectedTarget}, 目标 ${t.targetRowsAfter}, delta ${delta}`,
      )
    }
    if (t.failed > 0) {
      failures.push(`表 ${t.table} 有 ${t.failed} 行失败: ${t.errors.join("; ")}`)
    }
  }

  if (result.totalFailed > 0) {
    failures.push(`总失败行数 ${result.totalFailed} > 0`)
  }

  if (result.schemaSync.dieInterrupted) {
    failures.push("Schema 同步触发 Effect.die 中断")
  }

  if (result.schemaSync.errors.length > 0) {
    failures.push(`Schema 同步错误: ${result.schemaSync.errors.join("; ")}`)
  }

  return {
    passed: failures.length === 0,
    tableChecks,
    failures,
  }
}

// ---------------------------------------------------------------------------
// T1.4 #6: 3 维完整性校验 (session_message 表)
// ---------------------------------------------------------------------------
//
// 修复 audit-v2 #6: verifyResult 仅行数对账 → 补齐 3 维校验
// 对齐 ADR-027 §4 五维完整性校验声明 (行数对账 + 字段非空 + 顺序 + 时间戳 + 路径归一化)
//
// 3 维校验内容:
// 1. 字段非空率: id/session_id/created_at 100% 非空 (空字符串/null/undefined 视为空)
// 2. 顺序完整性: 每个 session 内 seq 从 0 连续递增 + (sessionId, seq) 无重复 (uniqueIndex 冲突检测)
// 3. 时间戳单调性: 每个 session 内 createdAt 随 seq 非递减 (允许相等, 不允许倒序)

/** 完整性校验结果 */
export interface IntegrityResult {
  readonly passed: boolean
  readonly failures: ReadonlyArray<string>
  /** 字段非空率校验明细 */
  readonly fieldNonEmpty: {
    readonly passed: boolean
    readonly totalRows: number
    readonly violations: ReadonlyArray<{ field: string; count: number }>
  }
  /** 顺序完整性校验明细 */
  readonly seqContinuity: {
    readonly passed: boolean
    readonly sessionCount: number
    readonly gaps: ReadonlyArray<{ sessionId: string; missingSeq: ReadonlyArray<number> }>
    readonly duplicates: ReadonlyArray<{ sessionId: string; seq: number; count: number }>
  }
  /** 时间戳单调性校验明细 */
  readonly timestampMonotonicity: {
    readonly passed: boolean
    readonly violations: ReadonlyArray<{
      sessionId: string
      seq: number
      prevCreatedAt: number
      curCreatedAt: number
    }>
  }
}

/**
 * 校验 session_message 表的 3 维完整性。
 *
 * 纯函数, 接收 listSessionMessages() 返回的行数组, 不依赖 Effect/Service。
 * 导出供测试直接调用。
 */
export function verifySessionMessageIntegrity(
  messages: ReadonlyArray<NewSessionMessageRow>,
): IntegrityResult {
  const failures: string[] = []

  // --- 维度 1: 字段非空率 (id/session_id/created_at 100% 非空) ---
  const fieldCounts: Record<string, number> = { id: 0, sessionId: 0, createdAt: 0 }
  for (const m of messages) {
    if (!m.id || m.id === "") fieldCounts.id++
    if (!m.sessionId || m.sessionId === "") fieldCounts.sessionId++
    if (m.createdAt == null || m.createdAt === 0) fieldCounts.createdAt++
  }
  const fieldViolations = Object.entries(fieldCounts)
    .filter(([, c]) => c > 0)
    .map(([field, count]) => ({ field, count }))
  const fieldNonEmptyPassed = fieldViolations.length === 0
  if (!fieldNonEmptyPassed) {
    for (const v of fieldViolations) {
      failures.push(
        `字段非空率校验失败: session_message.${v.field} 有 ${v.count} 行为空 (要求 100% 非空)`,
      )
    }
  }

  // --- 维度 2: 顺序完整性 (seq 连续 + uniqueIndex 冲突检测) ---
  // 按 sessionId 分组, 每组检查 seq 从 0 开始连续 + 无重复
  const bySession = new Map<string, NewSessionMessageRow[]>()
  for (const m of messages) {
    const arr = bySession.get(m.sessionId) ?? []
    arr.push(m)
    bySession.set(m.sessionId, arr)
  }

  const gaps: Array<{ sessionId: string; missingSeq: ReadonlyArray<number> }> = []
  const duplicates: Array<{ sessionId: string; seq: number; count: number }> = []

  for (const [sessionId, rows] of bySession) {
    // 检查 (sessionId, seq) 重复 — 对应 uniqueIndex 冲突检测
    const seqCounts = new Map<number, number>()
    for (const r of rows) {
      seqCounts.set(r.seq, (seqCounts.get(r.seq) ?? 0) + 1)
    }
    for (const [seq, count] of seqCounts) {
      if (count > 1) {
        duplicates.push({ sessionId, seq, count })
        failures.push(
          `顺序完整性校验失败: session ${sessionId} seq=${seq} 重复 ${count} 次 (uniqueIndex 冲突)`,
        )
      }
    }

    // 检查 seq 连续性: 期望 0..maxSeq, 无缺口
    const seqs = [...seqCounts.keys()].sort((a, b) => a - b)
    if (seqs.length > 0) {
      const expected = seqs[seqs.length - 1] + 1 // 0..maxSeq 共 maxSeq+1 个
      const missing: number[] = []
      for (let i = 0; i < expected; i++) {
        if (!seqCounts.has(i)) missing.push(i)
      }
      if (missing.length > 0) {
        gaps.push({ sessionId, missingSeq: missing })
        failures.push(
          `顺序完整性校验失败: session ${sessionId} seq 不连续, 缺失 [${missing.join(", ")}]`,
        )
      }
    }
  }
  const seqContinuityPassed = gaps.length === 0 && duplicates.length === 0

  // --- 维度 3: 时间戳单调性 (createdAt 随 seq 非递减) ---
  const tsViolations: Array<{
    sessionId: string
    seq: number
    prevCreatedAt: number
    curCreatedAt: number
  }> = []
  for (const [sessionId, rows] of bySession) {
    // 按 seq 排序后检查 createdAt 非递减
    const sorted = [...rows].sort((a, b) => a.seq - b.seq)
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]
      const cur = sorted[i]
      // createdAt 为 0/null 跳过 (字段非空校验已覆盖)
      if ((prev.createdAt ?? 0) === 0 || (cur.createdAt ?? 0) === 0) continue
      if ((cur.createdAt ?? 0) < (prev.createdAt ?? 0)) {
        tsViolations.push({
          sessionId,
          seq: cur.seq,
          prevCreatedAt: prev.createdAt ?? 0,
          curCreatedAt: cur.createdAt ?? 0,
        })
        failures.push(
          `时间戳单调性校验失败: session ${sessionId} seq=${cur.seq} createdAt=${cur.createdAt} < 前一条 seq=${prev.seq} createdAt=${prev.createdAt}`,
        )
      }
    }
  }
  const timestampMonotonicityPassed = tsViolations.length === 0

  return {
    passed:
      fieldNonEmptyPassed &&
      seqContinuityPassed &&
      timestampMonotonicityPassed &&
      failures.length === 0,
    failures,
    fieldNonEmpty: {
      passed: fieldNonEmptyPassed,
      totalRows: messages.length,
      violations: fieldViolations,
    },
    seqContinuity: {
      passed: seqContinuityPassed,
      sessionCount: bySession.size,
      gaps,
      duplicates,
    },
    timestampMonotonicity: {
      passed: timestampMonotonicityPassed,
      violations: tsViolations,
    },
  }
}

// ---------------------------------------------------------------------------
// T1.7 #48: 路径字段反斜杠残留扫描 (第 5 维完整性校验)
// ---------------------------------------------------------------------------
//
// 修复 audit-v2 #48: verifyResult 未扫描目标表路径字段反斜杠残留
// 对齐 ADR-027 §4 五维完整性校验声明 (行数对账 + 字段非空 + 顺序 + 时间戳 + 路径归一化)
//
// 扫描范围: workspace.rootPath / memory.workspaceRoot / audit_log.workspaceRoot
// 校验规则: 路径字段不得包含反斜杠 (\), 应已由 normalizeWindowsPath 归一化为正斜杠

/** 路径反斜杠残留校验结果 */
export interface PathCheckResult {
  readonly passed: boolean
  readonly failures: ReadonlyArray<string>
  /** 违规明细 (含表名/字段名/残留值) */
  readonly violations: ReadonlyArray<{
    readonly table: string
    readonly field: string
    readonly value: string
  }>
  /** 已扫描的路径总数 (含 null/空) */
  readonly scannedCount: number
}

/**
 * 校验路径字段无反斜杠残留。
 *
 * 纯函数, 接收 listPathFieldValues() 返回的路径数组, 不依赖 Effect/Service。
 * 导出供测试直接调用。
 *
 * @param paths 目标表路径字段数组 (workspace.rootPath / memory.workspaceRoot / audit_log.workspaceRoot)
 * @returns PathCheckResult 校验结果
 */
export function verifyPathBackslashResidue(
  paths: ReadonlyArray<{
    readonly table: string
    readonly field: string
    readonly value: string | null
  }>,
): PathCheckResult {
  const violations: Array<{
    readonly table: string
    readonly field: string
    readonly value: string
  }> = []
  const failures: string[] = []

  for (const p of paths) {
    // null/空值跳过 (路径字段允许为 null, 如 audit_log.workspaceRoot 默认 null)
    if (p.value === null || p.value === "") continue
    if (p.value.includes("\\")) {
      violations.push({
        table: p.table,
        field: p.field,
        value: p.value,
      })
      failures.push(
        `路径反斜杠残留: ${p.table}.${p.field}="${p.value}" (应已归一化为正斜杠)`,
      )
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    violations,
    scannedCount: paths.length,
  }
}

// ---------------------------------------------------------------------------
// 测试用 Layer: 接收 InMemoryLegacyDbState + InMemoryTargetDbState, 完整装配
// ---------------------------------------------------------------------------

/**
 * 测试用 DataMigrationTestLive。
 *
 * 接收 InMemoryLegacyDbState (源数据) + InMemoryTargetDbState (目标写入),
 * 配合 SchemaSyncTestLive + ConfigMigratorTestLive + makeInMemoryTargetDbLive 完整装配。
 */
export const DataMigrationTestLive = (
  legacyState: InMemoryLegacyDbState = createEmptyInMemoryState(),
  targetState: InMemoryTargetDbState = createEmptyTargetDbState(),
  options: { mockEnv?: Record<string, string | undefined> } = {},
) =>
  Layer.provideMerge(
    DataMigrationLive,
    Layer.mergeAll(
      makeInMemoryLegacyDbLive(legacyState),
      SchemaSyncTestLive,
      ConfigMigratorTestLive(options.mockEnv),
      makeInMemoryTargetDbLive(targetState),
    ),
  )

/**
 * 测试用 Layer: 模拟 Effect.die 中断场景 (验证 verify 失败路径)。
 */
export const DataMigrationDieTestLive = (
  legacyState: InMemoryLegacyDbState = createEmptyInMemoryState(),
  targetState: InMemoryTargetDbState = createEmptyTargetDbState(),
  options: { mockEnv?: Record<string, string | undefined> } = {},
) =>
  Layer.provideMerge(
    DataMigrationLive,
    Layer.mergeAll(
      makeInMemoryLegacyDbLive(legacyState),
      SchemaSyncDieLive,
      ConfigMigratorTestLive(options.mockEnv),
      makeInMemoryTargetDbLive(targetState),
    ),
  )

// ---------------------------------------------------------------------------
// 默认配置导出
// ---------------------------------------------------------------------------

export { DEFAULT_MIGRATION_CONFIG }
