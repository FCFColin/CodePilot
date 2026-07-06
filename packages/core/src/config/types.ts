// config 模块类型定义与常量
// 对应 Python: codepilot/config/_models.py 字段类型 + _loader.py 加载常量

/** 环境变量前缀（对应 BaseSettings env_prefix="CODEPILOT_"） */
export const ENV_PREFIX = "CODEPILOT_" as const

/** 嵌套分隔符（对应 env_nested_delimiter="__"） */
export const ENV_NESTED_DELIMITER = "__" as const

/** 默认 .env 文件名 */
export const DEFAULT_ENV_FILE = ".codepilot.env" as const

/** 用户级配置文件路径 */
export const USER_CONFIG_PATH = "~/.config/codepilot/config.yml" as const

/** 本地配置文件名 */
export const LOCAL_CONFIG_FILE = ".codepilot.yml" as const

/** Provider 类型联合（对应 ProviderConfig.type Literal） */
export const PROVIDER_TYPES = ["openai", "anthropic"] as const
export type ProviderType = (typeof PROVIDER_TYPES)[number]

/** 压缩策略联合（对应 ContextConfig.compression_strategy） */
export const COMPRESSION_STRATEGIES = ["summary", "truncate", "hybrid", "layered"] as const
export type CompressionStrategy = (typeof COMPRESSION_STRATEGIES)[number]

/** Git 提交消息风格联合（对应 GitConfig.commit_message_style） */
export const COMMIT_MESSAGE_STYLES = ["rules", "llm"] as const
export type CommitMessageStyle = (typeof COMMIT_MESSAGE_STYLES)[number]

/** Agent 模式联合（对应 AgentConfig.mode） */
export const AGENT_MODES = ["primary", "subagent", "all"] as const
export type AgentMode = (typeof AGENT_MODES)[number]

/** 命令行参数覆盖（对应 _overrides.py apply_cli_args 的 argparse.Namespace） */
export interface CliArgs {
  readonly provider?: string
  readonly model?: string
  readonly api_key?: string
  readonly workspace?: string
  readonly no_approve?: boolean
  readonly no_auto_commit?: boolean
}