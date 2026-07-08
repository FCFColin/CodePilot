// Config Migrator: 配置迁移工具
// 对应 ADR-027 数据迁移路径 §1 (配置文件兼容性, 风险 D2)
//
// 3 类迁移:
// 1. .codepilot/ → .local/share/codepilot/ 目录迁移 (config.json / memories.json / audit logs 等)
// 2. OPENCODE_ → CODEPILOT_ 环境变量前缀切换 (如 OPENCODE_API_KEY → CODEPILOT_API_KEY)
// 3. codepilot.jsonc 配置生成 (从 CodePilot config.json 转换)
//
// 设计要点:
// - 文件迁移采用"复制不删除"策略 (源数据保留, 风险 B2 不可逆迁移前置条件)
// - 环境变量映射为静态清单 (避免动态扫描带来的安全风险)
// - codepilot.jsonc 生成时保留 CodePilot 原有配置项作为 metadata
//
// T1.G.4 修复 (P1-G04):
// - ENV_VAR_MIGRATIONS 真实映射 (from != to, OPENCODE_ → CODEPILOT_)
// - Windows 路径处理 (normalizeWindowsPath 应用到 sourceDir/targetDir)
// - 配置文件路径迁移 (实际文件复制, 非仅记录映射)

import { Context, Effect, Layer } from "effect"
import { copyFile, mkdir, stat } from "node:fs/promises"
import { dirname, join } from "node:path"
import {
  ConfigMigrationError,
  type ConfigMigrationResult,
} from "./types"
import { normalizeWindowsPath } from "./semantic-loss"

// ---------------------------------------------------------------------------
// 配置目录与文件迁移清单 (.codepilot/ → .local/share/codepilot/)
// ---------------------------------------------------------------------------

/**
 * CodePilot 配置文件迁移清单 (源 → 目标)。
 *
 * 来源: ADR-027 §1 CodePilot 存储架构 + Python 端实际文件路径
 * - ~/.codepilot/data.db (主 SQLite, 4 表)
 * - ~/.codepilot/memories.json (全局 JSON fallback)
 * - ~/.codepilot/config.json (用户配置)
 * - ~/.codepilot/audit.jsonl (审计日志 fallback)
 * - <workspace>/.codepilot/memories.json (项目级 JSON fallback)
 * - <workspace>/.codepilot/repomap_cache.db (RepoMap 缓存, 独立 SQLite)
 *
 * 目标: ~/.local/share/codepilot/ (CodePilot 标准路径)
 */
export const CONFIG_FILE_MIGRATIONS: ReadonlyArray<{
  readonly source: string
  readonly target: string
  readonly description: string
}> = [
  {
    source: "data.db",
    target: "codepilot.db",
    description: "主 SQLite 数据库 (4 表 → 19 表 schema 迁移)",
  },
  {
    source: "memories.json",
    target: "memories.json.bak",
    description: "全局 memories JSON fallback (迁入 Drizzle memories 表后保留备份)",
  },
  {
    source: "config.json",
    target: "config.json.bak",
    description: "CodePilot 用户配置 (转换为 codepilot.jsonc 后保留备份)",
  },
  {
    source: "audit.jsonl",
    target: "audit.jsonl.bak",
    description: "审计日志 JSONL fallback (迁入 event 表后保留备份)",
  },
] as const

// ---------------------------------------------------------------------------
// 环境变量前缀切换 (OPENCODE_ → CODEPILOT_)
// ---------------------------------------------------------------------------

/**
 * OpenCode → CodePilot 环境变量映射清单 (T1.G.4 修复: from != to)。
 *
 * 设计原因:
 * - 不动态扫描 process.env (避免误迁移用户自定义的 OPENCODE_ 变量)
 * - 仅迁移白名单中的已知变量
 * - 保留原值, 不修改 (切换由调用方在新代码中读取 CODEPILOT_ 变量)
 *
 * 映射方向: OPENCODE_ 前缀 → CODEPILOT_ 前缀
 * 来源: risk-register.md 风险 D2 + T2.11 配置迁移文档
 */
export const ENV_VAR_MIGRATIONS: ReadonlyArray<{
  readonly from: string
  readonly to: string
  readonly description: string
}> = [
  {
    from: "OPENCODE_API_KEY",
    to: "CODEPILOT_API_KEY",
    description: "LLM API 密钥",
  },
  {
    from: "OPENCODE_MODEL",
    to: "CODEPILOT_MODEL",
    description: "默认模型 ID",
  },
  {
    from: "OPENCODE_PROVIDER",
    to: "CODEPILOT_PROVIDER",
    description: "默认 provider",
  },
  {
    from: "OPENCODE_CONFIG_DIR",
    to: "CODEPILOT_CONFIG_DIR",
    description: "配置目录路径",
  },
  {
    from: "OPENCODE_DATA_DIR",
    to: "CODEPILOT_DATA_DIR",
    description: "数据目录路径",
  },
  {
    from: "OPENCODE_LOG_LEVEL",
    to: "CODEPILOT_LOG_LEVEL",
    description: "日志级别",
  },
  {
    from: "OPENCODE_DISABLE_TELEMETRY",
    to: "CODEPILOT_DISABLE_TELEMETRY",
    description: "禁用遥测",
  },
] as const

/**
 * 从 process.env 读取 OPENCODE_ 变量并映射到 CODEPILOT_。
 *
 * 注意:
 * - 仅映射白名单中的变量 (避免误迁移)
 * - 不删除原 OPENCODE_ 变量 (向后兼容, 风险 B2)
 * - 返回映射记录, 供迁移结果展示
 */
export function mapEnvVarsFromProcess(
  env: Record<string, string | undefined> = process.env,
): { mappings: ReadonlyArray<{ from: string; to: string; value: string }>; unmapped: ReadonlyArray<string> } {
  const mappings: { from: string; to: string; value: string }[] = []
  const unmapped: string[] = []

  for (const m of ENV_VAR_MIGRATIONS) {
    const value = env[m.from]
    if (value !== undefined && value !== "") {
      mappings.push({ from: m.from, to: m.to, value })
    } else {
      unmapped.push(m.from)
    }
  }

  return { mappings, unmapped }
}

// ---------------------------------------------------------------------------
// codepilot.jsonc 生成
// ---------------------------------------------------------------------------

/**
 * 从 CodePilot config.json 内容生成 codepilot.jsonc 配置文本。
 *
 * 转换规则:
 * - CodePilot config.json 的 provider/model 字段直接迁移
 * - 新增 CodePilot 必需字段: schemaVersion / dataDir
 * - 保留 CodePilot 原配置作为 metadata.codepilot 字段 (向后兼容)
 * - JSONC 格式 (含注释, 便于用户阅读)
 *
 * @param codepilotConfig CodePilot config.json 解析后的对象
 * @returns codepilot.jsonc 文本内容
 */
export function generateCodePilotJsonc(codepilotConfig: Record<string, unknown>): string {
  const provider = (codepilotConfig.provider as string) ?? ""
  const model = (codepilotConfig.model as string) ?? ""
  const workspace = (codepilotConfig.workspace_root as string) ?? ""

  // A-05: 序列化前剥离敏感字段, 避免 API key 泄漏到输出文件
  const sanitized = { ...codepilotConfig }
  const sensitiveKeys = [
    "api_key",
    "apiKey",
    "API_KEY",
    "ApiKey",
    "apikey",
    "api-key",
    "secret",
    "secret_key",
    "secretKey",
    "token",
    "auth_token",
    "authToken",
    "password",
    "passwd",
  ]
  for (const key of sensitiveKeys) {
    delete sanitized[key]
  }

  return `{
  // CodePilot 配置 (由 codepilot-migrate 从 .codepilot/config.json 转换生成)
  // 生成时间: ${new Date().toISOString()}
  "$schema": "https://codepilot.ai/schema.json",
  "schemaVersion": 1,
  "dataDir": "~/.local/share/codepilot",

  // LLM provider 配置 (从 CodePilot 迁移)
  "provider": ${JSON.stringify(provider)},
  "model": ${JSON.stringify(model)},

  // 工作区根路径
  "workspaceRoot": ${JSON.stringify(workspace)},

  // CodePilot 原配置 (向后兼容, 仅供回滚参考, 敏感字段已剥离)
  "metadata": {
    "codepilot": ${JSON.stringify(sanitized, null, 4).replace(/\n/g, "\n    ")}
  }
}
`
}

// ---------------------------------------------------------------------------
// ConfigMigratorService Effect Service
// ---------------------------------------------------------------------------

/**
 * 配置迁移 Service。
 *
 * 提供 3 类迁移能力:
 * - migrateConfigDir: .codepilot/ → .local/share/codepilot/ 文件迁移 (T1.G.4: 实际文件 IO)
 * - migrateEnvVars: OPENCODE_ → CODEPILOT_ 环境变量映射
 * - generateCodePilotJsonc: codepilot.jsonc 配置生成
 */
export class ConfigMigratorService extends Context.Tag("ConfigMigratorService")<
  ConfigMigratorService,
  {
    /** 迁移配置目录 (复制不删除, 风险 B2 保留源数据, T1.G.4: 实际文件 IO) */
    readonly migrateConfigDir: (
      sourceDir: string,
      targetDir: string,
    ) => Effect.Effect<ConfigMigrationResult, ConfigMigrationError>
    /** 映射环境变量 (从 process.env 读取 OPENCODE_ → CODEPILOT_) */
    readonly migrateEnvVars: () => Effect.Effect<ConfigMigrationResult, ConfigMigrationError>
    /** 读取单个环境变量 (T1.4 #5: 供 migrateAuthTokenTable 获取 CODEPILOT_DB_KEY, 非 OPENCODE_ 映射变量) */
    readonly getEnvVar: (name: string) => Effect.Effect<string | undefined, never>
  }
>() {}

// ---------------------------------------------------------------------------
// 默认 Live Layer (T1.G.4 修复: 实际文件 IO + Windows 路径处理)
// ---------------------------------------------------------------------------

/**
 * ConfigMigratorLive 默认实现 (T1.G.4 修复)。
 *
 * 文件迁移策略:
 * - 复制源文件到目标路径 (源数据保留, 风险 B2)
 * - 源文件不存在时跳过 (不视为错误)
 * - 目标目录不存在时自动创建 (递归 mkdir)
 * - Windows 路径归一化 (反斜杠 → 正斜杠, 语义损失点 #4)
 *
 * 环境变量映射:
 * - 调用 mapEnvVarsFromProcess (白名单驱动, OPENCODE_ → CODEPILOT_)
 * - 不修改 process.env (仅返回映射记录)
 */
export const ConfigMigratorLive = Layer.succeed(
  ConfigMigratorService,
  ConfigMigratorService.of({
    migrateConfigDir: (sourceDir: string, targetDir: string) =>
      Effect.gen(function* () {
        const migratedFiles: { from: string; to: string }[] = []
        const errors: string[] = []
        let windowsPathNormalized = 0

        // T1.G.4: Windows 路径归一化 (语义损失点 #4)
        const sourceNorm = normalizeWindowsPath(sourceDir)
        const targetNorm = normalizeWindowsPath(targetDir)
        if (sourceNorm.normalizedChanged) windowsPathNormalized++
        if (targetNorm.normalizedChanged) windowsPathNormalized++
        const sourceDirNorm = sourceNorm.normalized
        const targetDirNorm = targetNorm.normalized

        // T1.G.4: 实际文件复制 (非仅记录映射)
        // 1. 确保目标目录存在 (递归创建)
        try {
          yield* Effect.tryPromise({
            try: async () => {
              await mkdir(targetDirNorm, { recursive: true })
            },
            catch: (e) =>
              new ConfigMigrationError({
                message: `目标目录创建失败 ${targetDirNorm}: ${(e as Error).message}`,
                sourcePath: targetDirNorm,
                cause: e,
              }),
          })
        } catch (e) {
          // mkdir 失败不中断流程, 记录错误后继续尝试文件迁移
          errors.push(
            `目标目录创建失败: ${e instanceof Error ? e.message : String(e)}`,
          )
        }

        // 2. 逐个复制配置文件 (源不存在则跳过)
        for (const m of CONFIG_FILE_MIGRATIONS) {
          const fromPath = join(sourceDirNorm, m.source)
          const toPath = join(targetDirNorm, m.target)
          try {
            // 检查源文件是否存在
            const exists = yield* Effect.tryPromise({
              try: async () => {
                try {
                  await stat(fromPath)
                  return true
                } catch {
                  return false
                }
              },
              catch: () => new ConfigMigrationError({ message: `stat失败: ${fromPath}` }),
            }).pipe(Effect.catchAll(() => Effect.succeed(false)))

            if (!exists) {
              // 源文件不存在时跳过 (不视为错误)
              continue
            }

            // 确保目标文件的父目录存在 (如 backup/ 子目录)
            yield* Effect.tryPromise({
              try: async () => {
                await mkdir(dirname(toPath), { recursive: true })
              },
              catch: (e) =>
                new ConfigMigrationError({
                  message: `目标父目录创建失败 ${dirname(toPath)}: ${(e as Error).message}`,
                  sourcePath: toPath,
                  cause: e,
                }),
            })

            // 实际复制文件 (复制不删除策略)
            yield* Effect.tryPromise({
              try: async () => {
                await copyFile(fromPath, toPath)
              },
              catch: (e) =>
                new ConfigMigrationError({
                  message: `文件复制失败 ${m.source} → ${m.target}: ${(e as Error).message}`,
                  sourcePath: fromPath,
                  cause: e,
                }),
            })

            migratedFiles.push({ from: fromPath, to: toPath })
          } catch (e) {
            if (e instanceof ConfigMigrationError) {
              errors.push(e.message)
            } else {
              errors.push(
                `文件迁移失败 ${m.source}: ${e instanceof Error ? e.message : String(e)}`,
              )
            }
          }
        }

        // 生成 codepilot.jsonc 路径 (实际内容由 generateCodePilotJsonc 纯函数生成)
        const CodePilotJsoncPath = join(targetDirNorm, "codepilot.jsonc")

        return {
          executed: migratedFiles.length > 0,
          migratedFiles,
          envVarMappings: [],
          CodePilotJsoncPath,
          errors:
            windowsPathNormalized > 0
              ? [...errors, `[info] windowsPathNormalized=${windowsPathNormalized}`]
              : errors,
        } satisfies ConfigMigrationResult
      }),

    migrateEnvVars: () =>
      Effect.gen(function* () {
        const { mappings } = mapEnvVarsFromProcess()

        return {
          executed: mappings.length > 0,
          migratedFiles: [],
          envVarMappings: mappings.map((m) => ({ from: m.from, to: m.to, value: m.value })),
          CodePilotJsoncPath: null,
          errors: [],
        } satisfies ConfigMigrationResult
      }),

    // T1.4 #5: 读取单个环境变量 (供 migrateAuthTokenTable 获取 CODEPILOT_DB_KEY,
    // 该变量不在 ENV_VAR_MIGRATIONS 白名单, 需单独从 process.env 读取)
    getEnvVar: (name: string) => Effect.succeed(process.env[name]),
  }),
)

/**
 * 测试用 ConfigMigratorTestLive (内存模拟, 不实际操作文件系统)。
 *
 * T1.G.4 修复: migrateConfigDir 返回的 from/to 路径应用 Windows 路径归一化,
 * 便于测试验证 Windows 路径处理逻辑。
 *
 * 注: TestLive 不涉及实际文件 IO, 路径用 "/" 拼接 (非 join) 保持跨平台测试可读性;
 *     Live 实现用 node:path.join (实际 IO 需要 platform 路径分隔符)。
 */
export const ConfigMigratorTestLive = (mockEnv: Record<string, string | undefined> = {}) =>
  Layer.succeed(
    ConfigMigratorService,
    ConfigMigratorService.of({
      migrateConfigDir: (sourceDir: string, targetDir: string) =>
        Effect.gen(function* () {
          // T1.G.4: Windows 路径归一化 (与 Live 行为一致)
          const sourceNorm = normalizeWindowsPath(sourceDir)
          const targetNorm = normalizeWindowsPath(targetDir)
          const windowsPathNormalized =
            (sourceNorm.normalizedChanged ? 1 : 0) +
            (targetNorm.normalizedChanged ? 1 : 0)

          // TestLive 用 "/" 拼接 (非 join), 保持跨平台测试断言可读性
          const migratedFiles = CONFIG_FILE_MIGRATIONS.map((m) => ({
            from: `${sourceNorm.normalized}/${m.source}`,
            to: `${targetNorm.normalized}/${m.target}`,
          }))
          return {
            executed: true,
            migratedFiles,
            envVarMappings: [],
            CodePilotJsoncPath: `${targetNorm.normalized}/codepilot.jsonc`,
            errors:
              windowsPathNormalized > 0
                ? [`[info] windowsPathNormalized=${windowsPathNormalized}`]
                : [],
          } satisfies ConfigMigrationResult
        }),

      migrateEnvVars: () =>
        Effect.gen(function* () {
          const { mappings } = mapEnvVarsFromProcess(mockEnv)
          return {
            executed: mappings.length > 0,
            migratedFiles: [],
            envVarMappings: mappings.map((m) => ({ from: m.from, to: m.to, value: m.value })),
            CodePilotJsoncPath: null,
            errors: [],
          } satisfies ConfigMigrationResult
        }),

      // T1.4 #5: 从 mockEnv 读取单个环境变量 (测试用, 与 Live 行为一致)
      getEnvVar: (name: string) => Effect.succeed(mockEnv[name]),
    }),
  )
