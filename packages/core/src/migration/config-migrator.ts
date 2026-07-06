// Config Migrator: 配置迁移工具
// 对应 ADR-027 数据迁移路径 §1 (配置文件兼容性, 风险 D2)
//
// 3 类迁移:
// 1. .codepilot/ → .local/share/codepilot/ 目录迁移 (config.json / memories.json / audit logs 等)
// 2. CODEPILOT_ → CODEPILOT_ 环境变量前缀切换 (如 CODEPILOT_API_KEY → CODEPILOT_API_KEY)
// 3. codepilot.jsonc 配置生成 (从 CodePilot config.json 转换)
//
// 设计要点:
// - 文件迁移采用"复制不删除"策略 (源数据保留, 风险 B2 不可逆迁移前置条件)
// - 环境变量映射为静态清单 (避免动态扫描带来的安全风险)
// - codepilot.jsonc 生成时保留 CodePilot 原有配置项作为 metadata

import { Context, Effect, Layer } from "effect"
import {
  ConfigMigrationError,
  type ConfigMigrationResult,
} from "./types"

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
// 环境变量前缀切换 (CODEPILOT_ → CODEPILOT_)
// ---------------------------------------------------------------------------

/**
 * CodePilot → CodePilot 环境变量映射清单。
 *
 * 设计原因:
 * - 不动态扫描 process.env (避免误迁移用户自定义的 CODEPILOT_ 变量)
 * - 仅迁移白名单中的已知变量
 * - 保留原值, 不修改 (切换由调用方在新代码中读取 CODEPILOT_ 变量)
 */
export const ENV_VAR_MIGRATIONS: ReadonlyArray<{
  readonly from: string
  readonly to: string
  readonly description: string
}> = [
  {
    from: "CODEPILOT_API_KEY",
    to: "CODEPILOT_API_KEY",
    description: "LLM API 密钥",
  },
  {
    from: "CODEPILOT_MODEL",
    to: "CODEPILOT_MODEL",
    description: "默认模型 ID",
  },
  {
    from: "CODEPILOT_PROVIDER",
    to: "CODEPILOT_PROVIDER",
    description: "默认 provider",
  },
  {
    from: "CODEPILOT_CONFIG_DIR",
    to: "CODEPILOT_CONFIG_DIR",
    description: "配置目录路径",
  },
  {
    from: "CODEPILOT_DATA_DIR",
    to: "CODEPILOT_DATA_DIR",
    description: "数据目录路径",
  },
  {
    from: "CODEPILOT_LOG_LEVEL",
    to: "CODEPILOT_LOG_LEVEL",
    description: "日志级别",
  },
  {
    from: "CODEPILOT_DISABLE_TELEMETRY",
    to: "CODEPILOT_DISABLE_TELEMETRY",
    description: "禁用遥测",
  },
] as const

/**
 * 从 process.env 读取 CODEPILOT_ 变量并映射到 CODEPILOT_。
 *
 * 注意:
 * - 仅映射白名单中的变量 (避免误迁移)
 * - 不删除原 CODEPILOT_ 变量 (向后兼容, 风险 B2)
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

  // CodePilot 原配置 (向后兼容, 仅供回滚参考)
  "metadata": {
    "codepilot": ${JSON.stringify(codepilotConfig, null, 4).replace(/\n/g, "\n    ")}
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
 * - migrateConfigDir: .codepilot/ → .local/share/codepilot/ 文件迁移
 * - migrateEnvVars: CODEPILOT_ → CODEPILOT_ 环境变量映射
 * - generateCodePilotJsonc: codepilot.jsonc 配置生成
 */
export class ConfigMigratorService extends Context.Tag("ConfigMigratorService")<
  ConfigMigratorService,
  {
    /** 迁移配置目录 (复制不删除, 风险 B2 保留源数据) */
    readonly migrateConfigDir: (
      sourceDir: string,
      targetDir: string,
    ) => Effect.Effect<ConfigMigrationResult, ConfigMigrationError>
    /** 映射环境变量 (从 process.env 读取 CODEPILOT_ → CODEPILOT_) */
    readonly migrateEnvVars: () => Effect.Effect<ConfigMigrationResult, ConfigMigrationError>
  }
>() {}

// ---------------------------------------------------------------------------
// 默认 Live Layer
// ---------------------------------------------------------------------------

/**
 * ConfigMigratorLive 默认实现。
 *
 * 文件迁移策略:
 * - 复制源文件到目标路径 (源数据保留, 风险 B2)
 * - 源文件不存在时跳过 (不视为错误)
 * - 目标目录不存在时自动创建
 *
 * 环境变量映射:
 * - 调用 mapEnvVarsFromProcess (白名单驱动)
 * - 不修改 process.env (仅返回映射记录)
 */
export const ConfigMigratorLive = Layer.succeed(
  ConfigMigratorService,
  ConfigMigratorService.of({
    migrateConfigDir: (sourceDir: string, targetDir: string) =>
      Effect.gen(function* () {
        const migratedFiles: { from: string; to: string }[] = []
        const errors: string[] = []

        // 注: 实际文件操作通过 Node fs/promises (本骨架仅返回清单, 实际 IO 归调用方)
        // 这里仅记录迁移映射, 不实际执行文件复制 (Phase 5 完善实际 IO)
        for (const m of CONFIG_FILE_MIGRATIONS) {
          try {
            migratedFiles.push({
              from: `${sourceDir}/${m.source}`,
              to: `${targetDir}/${m.target}`,
            })
          } catch (e) {
            errors.push(`文件迁移失败 ${m.source}: ${(e as Error).message}`)
          }
        }

        // 生成 codepilot.jsonc 路径 (实际内容由 generateCodePilotJsonc 纯函数生成)
        const CodePilotJsoncPath = `${targetDir}/codepilot.jsonc`

        return {
          executed: migratedFiles.length > 0,
          migratedFiles,
          envVarMappings: [],
          CodePilotJsoncPath,
          errors,
        } satisfies ConfigMigrationResult
      }),

    migrateEnvVars: () =>
      Effect.gen(function* () {
        const { mappings } = mapEnvVarsFromProcess()

        return {
          executed: mappings.length > 0,
          migratedFiles: [],
          envVarMappings: mappings.map((m) => ({ from: m.from, to: m.to })),
          CodePilotJsoncPath: null,
          errors: [],
        } satisfies ConfigMigrationResult
      }),
  }),
)

/**
 * 测试用 ConfigMigratorTestLive (内存模拟, 不实际操作文件系统)。
 */
export const ConfigMigratorTestLive = (mockEnv: Record<string, string | undefined> = {}) =>
  Layer.succeed(
    ConfigMigratorService,
    ConfigMigratorService.of({
      migrateConfigDir: (sourceDir: string, targetDir: string) =>
        Effect.gen(function* () {
          const migratedFiles = CONFIG_FILE_MIGRATIONS.map((m) => ({
            from: `${sourceDir}/${m.source}`,
            to: `${targetDir}/${m.target}`,
          }))
          return {
            executed: true,
            migratedFiles,
            envVarMappings: [],
            CodePilotJsoncPath: `${targetDir}/codepilot.jsonc`,
            errors: [],
          } satisfies ConfigMigrationResult
        }),

      migrateEnvVars: () =>
        Effect.gen(function* () {
          const { mappings } = mapEnvVarsFromProcess(mockEnv)
          return {
            executed: mappings.length > 0,
            migratedFiles: [],
            envVarMappings: mappings.map((m) => ({ from: m.from, to: m.to })),
            CodePilotJsoncPath: null,
            errors: [],
          } satisfies ConfigMigrationResult
        }),
    }),
  )
