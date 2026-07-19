// config Schema 定义（Pydantic BaseModel → Effect Schema）
import { Schema } from "effect"

// 默认值辅助：required 字段 + 构造与解码默认值（对应 Pydantic Field(default=...)）
const req = <A, I, R>(schema: Schema.Schema<A, I, R>, def: () => A) =>
  schema.pipe(
    Schema.optional,
    Schema.withDefaults({ constructor: def as any, decoding: def as any }),
  ) as unknown as Schema.Schema<A, I, R>

// ============================================================================
// SecretStr / SafeSecret — 已统一到 @codepilot/security (canonical source)
// Import for local use + re-export for downstream consumers (config/__tests__, config/layer.ts, etc.)
// ============================================================================
import {
  SafeSecret,
  SecretStr,
  makeSecretStr,
  SecretBranded,
  makeSecretBranded,
  getSecretValue,
} from "@codepilot/security"
// Re-export for downstream consumers
export {
  SafeSecret,
  SecretStr,
  makeSecretStr,
  SecretBranded,
  makeSecretBranded,
  getSecretValue,
}
// ============================================================================
// ThinkingConfig（对应 providers/_config.py ThinkingConfig）
// ============================================================================

export class ThinkingConfig extends Schema.Class<ThinkingConfig>("ThinkingConfig")({
  enabled: req(Schema.Boolean, () => false),
  reasoning_effort: req(Schema.String, () => "high"),
}) {}

// ============================================================================
// ProviderConfig（对应 providers/_config.py ProviderConfig）
// ============================================================================

export class ProviderConfig extends Schema.Class<ProviderConfig>("ProviderConfig")({
  type: req(Schema.Literal("openai", "anthropic") as Schema.Schema<string, "openai" | "anthropic">, () => "openai"),
  // T2.5 (#66): api_key 使用 SecretBranded = SecretStr + Schema.brand("Secret")
  //   - 编译期: SafeSecret & Brand<"Secret"> 与 string 不兼容，防止误传
  //   - 运行时: SafeSecret 类 toString/toJSON/inspect 返回 [REDACTED]（T2.3）
  api_key: Schema.optional(SecretBranded),
  base_url: req(Schema.String, () => ""),
  model: req(Schema.String, () => ""),
  max_tokens: req(Schema.Int.pipe(Schema.positive()), () => 8192),
  temperature: req(Schema.Number.pipe(Schema.between(0, 2)), () => 0.7),
  top_p: req(Schema.Number.pipe(Schema.between(0, 1)), () => 1.0),
  stream: req(Schema.Boolean, () => true),
  thinking: req(ThinkingConfig, () => new ThinkingConfig({ enabled: false, reasoning_effort: "high" })),
  connect_timeout: req(Schema.Number.pipe(Schema.positive()), () => 10.0),
  request_timeout: req(Schema.Number.pipe(Schema.positive()), () => 60.0),
}) {}

// ============================================================================
// SecurityConfig（对应 _models.py SecurityConfig）
// 安全默认值来自外部 codepilot_security 包；此处内置常用默认，安全模块迁移后由其提供
// ============================================================================

const DEFAULT_BLOCKED_PATHS: ReadonlyArray<string> = [
  ".git", ".env", ".ssh", "node_modules", "*.pem", "*.key",
]

const DEFAULT_COMMAND_BLACKLIST: ReadonlyArray<string> = [
  "rm -rf /", "rm -rf ~", "mkfs", "dd if=/dev/zero",
  ":(){:|:&};:", "chmod -R 777 /", "format", "del /f /s /q",
]

const DEFAULT_COMMAND_WHITELIST: ReadonlyArray<string> = [
  "ls", "cat", "pwd", "echo", "git status", "git diff",
  "git log", "git branch", "grep", "find", "head", "tail", "wc",
]

/** 默认需审批的工具操作（对应 tools.registry.DEFAULT_APPROVAL_OPS） */
export const DEFAULT_APPROVAL_OPS: ReadonlyArray<string> = [
  "file_write", "file_delete", "bash", "git_commit", "git_push",
]

export class SecurityConfig extends Schema.Class<SecurityConfig>("SecurityConfig")({
  workspace_root: req(Schema.String, () => "."),
  allowed_dirs: req(Schema.Array(Schema.String), () => []),
  blocked_paths: req(Schema.Array(Schema.String), () => [...DEFAULT_BLOCKED_PATHS]),
  command_blacklist: req(Schema.Array(Schema.String), () => [...DEFAULT_COMMAND_BLACKLIST]),
  // BREAKING CHANGE: 白名单模式默认启用（与 Python 源码一致）
  command_whitelist_mode: req(Schema.Boolean, () => true),
  command_whitelist: req(Schema.Array(Schema.String), () => [...DEFAULT_COMMAND_WHITELIST]),
  require_approval_for: req(Schema.Array(Schema.String), () => [...DEFAULT_APPROVAL_OPS]),
  auto_approve_read: req(Schema.Boolean, () => true),
}) {}

// ============================================================================
// ContextConfig（对应 _models.py ContextConfig / ContextProviderConfig）
// ============================================================================

const DEFAULT_ENABLED_PROVIDERS: ReadonlyArray<string> = [
  "environment", "date", "instructions", "memories",
]

export class ContextProviderConfig extends Schema.Class<ContextProviderConfig>(
  "ContextProviderConfig",
)({
  enabled_providers: req(Schema.Array(Schema.String), () => [...DEFAULT_ENABLED_PROVIDERS]),
  use_repo_map_as_provider: req(Schema.Boolean, () => true),
  use_git_status: req(Schema.Boolean, () => true),
}) {}

export class ContextConfig extends Schema.Class<ContextConfig>("ContextConfig")({
  max_tokens: req(Schema.Int.pipe(Schema.positive()), () => 120000),
  compression_threshold: req(Schema.Number.pipe(Schema.between(0, 1)), () => 0.7),
  critical_threshold: req(Schema.Number.pipe(Schema.between(0, 1)), () => 0.85),
  preserve_recent_turns: req(Schema.Int.pipe(Schema.positive()), () => 4),
  preserve_system_prompt: req(Schema.Boolean, () => true),
  compression_strategy: req(Schema.String, () => "summary"),
  save_full_history: req(Schema.Boolean, () => true),
  history_file: req(Schema.String, () => ".codepilot_history.jsonl"),
  max_session_tokens: req(Schema.Int.pipe(Schema.positive()), () => 500000),
  max_iterations: req(Schema.Int.pipe(Schema.positive()), () => 100),
  providers: req(ContextProviderConfig, () => new ContextProviderConfig({ enabled_providers: [...DEFAULT_ENABLED_PROVIDERS], use_repo_map_as_provider: true, use_git_status: true })),
}) {}

// ============================================================================
// UIConfig / GitConfig / HooksConfig / RepoMapConfig
// ============================================================================

export class UIConfig extends Schema.Class<UIConfig>("UIConfig")({
  theme: req(Schema.String, () => "monokai"),
  show_token_usage: req(Schema.Boolean, () => true),
  show_cost_estimate: req(Schema.Boolean, () => true),
  show_tool_calls: req(Schema.Boolean, () => true),
  show_thinking: req(Schema.Boolean, () => true),
  spinner_style: req(Schema.String, () => "dots"),
  max_diff_lines: req(Schema.Int.pipe(Schema.positive()), () => 50),
}) {}

export class GitConfig extends Schema.Class<GitConfig>("GitConfig")({
  auto_commit: req(Schema.Boolean, () => true),
  commit_message_style: req(Schema.Literal("rules", "llm") as Schema.Schema<string, "llm" | "rules">, () => "rules"),
}) {}

export class HooksConfig extends Schema.Class<HooksConfig>("HooksConfig")({
  auto_lint: req(Schema.Boolean, () => true),
  auto_git_commit: req(Schema.Boolean, () => true),
  max_lint_retries: req(Schema.Int.pipe(Schema.positive()), () => 3),
  /** 启用/禁用 PreToolUse/PostToolUse 等 lifecycle hooks */
  enabled: req(Schema.Boolean, () => true),
  /** hook 超时（毫秒） */
  timeout_ms: req(Schema.Int.pipe(Schema.positive()), () => 3000),
}) {}

export class RepoMapConfig extends Schema.Class<RepoMapConfig>("RepoMapConfig")({
  enabled: req(Schema.Boolean, () => true),
  max_tokens: req(Schema.Int.pipe(Schema.positive()), () => 1024),
  languages: req(Schema.Array(Schema.String), () => ["python"]),
}) {}

// ============================================================================
// CompactionConfig — 上下文压缩配置（新增）
// ============================================================================

export class CompactionConfigSchema extends Schema.Class<CompactionConfigSchema>("CompactionConfigSchema")({
  /** 启用自动压缩 */
  enabled: req(Schema.Boolean, () => true),
  /** 触发阈值（占总上下文窗口比例） */
  threshold: req(Schema.Number.pipe(Schema.between(0, 1)), () => 0.7),
  /** 压缩后目标 token 占比 */
  target_ratio: req(Schema.Number.pipe(Schema.between(0, 1)), () => 0.3),
  /** 保留最近 N 轮对话原文 */
  preserve_recent_turns: req(Schema.Int.pipe(Schema.positive()), () => 4),
  /** 压缩策略 */
  strategy: req(Schema.Literal("summary", "truncate", "hybrid"), (): "summary" => "summary"),
}) {}

// ============================================================================
// PermissionsConfig — 权限配置（新增，对应 OpenCode permissions）
// ============================================================================

/** 单条权限规则 */
export class PermissionRuleSchema extends Schema.Class<PermissionRuleSchema>("PermissionRuleSchema")({
  /** 工具/操作名称（支持通配符） */
  permission: req(Schema.String, () => "*"),
  /** glob 模式 */
  pattern: req(Schema.String, () => "*"),
  /** 动作 */
  action: req(Schema.Literal("allow", "ask", "deny"), (): "ask" => "ask"),
}) {}

export class PermissionsConfig extends Schema.Class<PermissionsConfig>("PermissionsConfig")({
  /** 权限规则列表 */
  rules: req(Schema.Array(PermissionRuleSchema), () => []),
  /** 自动批准只读操作 */
  auto_approve_read: req(Schema.Boolean, () => true),
  /** 自动模式（跳过所有权限检查，对应 Claude Code --dangerously-skip-permissions） */
  auto_mode: req(Schema.Boolean, () => false),
}) {}

// ============================================================================
// PluginConfig — 插件配置
// ============================================================================

export class PluginConfigItem extends Schema.Class<PluginConfigItem>("PluginConfigItem")({
  /** Plugin path: local file path, npm package name, or URL */
  path: Schema.String,
  /** Whether this plugin is enabled (default: true) */
  enabled: req(Schema.Boolean, () => true),
  /** Plugin-specific configuration */
  config: req(Schema.Record({ key: Schema.String, value: Schema.Unknown }), () => ({})),
}) {}

export class PluginConfig extends Schema.Class<PluginConfig>("PluginConfig")({
  /** Master switch for plugin system */
  enabled: req(Schema.Boolean, () => true),
  /** Plugin definitions */
  plugins: req(Schema.Array(PluginConfigItem), () => []),
}) {}

// ============================================================================
// AgentConfig（对应 _models.py AgentConfig）
// ============================================================================

export class AgentConfig extends Schema.Class<AgentConfig>("AgentConfig")({
  description: req(Schema.String, () => ""),
  mode: req(Schema.String, () => "primary"),
  prompt: req(Schema.String, () => ""),
  permission: req(
    Schema.Record({
      key: Schema.String,
      value: Schema.Union(
        Schema.String,
        Schema.Record({ key: Schema.String, value: Schema.String }),
      ),
    }),
    () => ({}),
  ),
  model: Schema.optional(Schema.String),
  max_tool_calls: req(Schema.Int.pipe(Schema.positive()), () => 25),
}) {}

// ============================================================================
// 顶层 Config（对应 _models.py Config(BaseSettings)）
// ============================================================================

/** 内置默认 providers（对应 _DEFAULT_PROVIDERS） */
export const DEFAULT_PROVIDERS: Record<string, ProviderConfig> = {
  sensenova: new ProviderConfig({
    type: "openai",
    base_url: "https://token.sensenova.cn/v1",
    model: "sensenova-6.7-flash-lite",
    temperature: 0.7,
    max_tokens: 8192,
    top_p: 1.0,
    stream: true,
    thinking: new ThinkingConfig({ enabled: false, reasoning_effort: "high" }),
    connect_timeout: 10.0,
    request_timeout: 60.0,
  }),
  xunfei: new ProviderConfig({
    type: "openai",
    base_url: "https://maas-coding-api.cn-huabei-1.xf-yun.com/v2",
    model: "astron-code-latest",
    temperature: 1.0,
    max_tokens: 8192,
    top_p: 1.0,
    stream: true,
    thinking: new ThinkingConfig({ enabled: false, reasoning_effort: "high" }),
    connect_timeout: 10.0,
    request_timeout: 60.0,
  }),
  deepseek: new ProviderConfig({
    type: "openai",
    base_url: "https://api.deepseek.com",
    model: "deepseek-reasoner",
    max_tokens: 8192,
    temperature: 0.7,
    top_p: 1.0,
    stream: true,
    thinking: new ThinkingConfig({ enabled: false, reasoning_effort: "high" }),
    connect_timeout: 10.0,
    request_timeout: 60.0,
  }),
}

export class Config extends Schema.Class<Config>("Config")({
  providers: req(
    Schema.Record({ key: Schema.String, value: ProviderConfig }),
    () => ({ ...DEFAULT_PROVIDERS }),
  ),
  provider: req(Schema.String, () => "sensenova"),
  security: req(SecurityConfig, () => new SecurityConfig({
    workspace_root: ".",
    allowed_dirs: [],
    blocked_paths: [...DEFAULT_BLOCKED_PATHS],
    command_blacklist: [...DEFAULT_COMMAND_BLACKLIST],
    command_whitelist_mode: true,
    command_whitelist: [...DEFAULT_COMMAND_WHITELIST],
    require_approval_for: [...DEFAULT_APPROVAL_OPS],
    auto_approve_read: true,
  })),
  context: req(ContextConfig, () => new ContextConfig({
    max_tokens: 120000,
    compression_threshold: 0.7,
    critical_threshold: 0.85,
    preserve_recent_turns: 4,
    preserve_system_prompt: true,
    compression_strategy: "summary",
    save_full_history: true,
    history_file: ".codepilot_history.jsonl",
    max_session_tokens: 500000,
    max_iterations: 100,
    providers: new ContextProviderConfig({ enabled_providers: [...DEFAULT_ENABLED_PROVIDERS], use_repo_map_as_provider: true, use_git_status: true }),
  })),
  ui: req(UIConfig, () => new UIConfig({
    theme: "monokai",
    show_token_usage: true,
    show_cost_estimate: true,
    show_tool_calls: true,
    show_thinking: true,
    spinner_style: "dots",
    max_diff_lines: 50,
  })),
  git: req(GitConfig, () => new GitConfig({
    auto_commit: true,
    commit_message_style: "rules",
  })),
  hooks: req(HooksConfig, () => new HooksConfig({
    auto_lint: true,
    auto_git_commit: true,
    max_lint_retries: 3,
    enabled: true,
    timeout_ms: 3000,
  })),
  repomap: req(RepoMapConfig, () => new RepoMapConfig({
    enabled: true,
    max_tokens: 1024,
    languages: ["python"],
  })),
  agent: req(Schema.String, () => "code"),
  agents: req(
    Schema.Record({ key: Schema.String, value: AgentConfig }),
    () => ({}),
  ),
  mcp_servers: req(
    Schema.Record({
      key: Schema.String,
      value: Schema.Record({ key: Schema.String, value: Schema.Unknown }),
    }),
    () => ({}),
  ),
  // 新增配置节
  compaction: req(CompactionConfigSchema, () => new CompactionConfigSchema({
    enabled: true,
    threshold: 0.7,
    target_ratio: 0.3,
    preserve_recent_turns: 4,
    strategy: "summary",
  })),
  permissions: req(PermissionsConfig, () => new PermissionsConfig({
    rules: [],
    auto_approve_read: true,
    auto_mode: false,
  })),
  plugins: req(PluginConfig, () => new PluginConfig({ enabled: true, plugins: [] })),
}) {}

// ============================================================================
// 配置常量和类型（原 types.ts）
// ============================================================================

export const ENV_PREFIX = "CODEPILOT_" as const
export const ENV_NESTED_DELIMITER = "__" as const
export const DEFAULT_ENV_FILE = ".codepilot.env" as const
export const USER_CONFIG_PATH = "~/.config/codepilot/config.yml" as const
export const LOCAL_CONFIG_FILE = ".codepilot.yml" as const

export const PROVIDER_TYPES = ["openai", "anthropic"] as const
export type ProviderType = (typeof PROVIDER_TYPES)[number]

// COMPRESSION_STRATEGIES / CompressionStrategy 已在 context/types.ts 定义，此处不再重复
// 避免与 ./context 模块的导出冲突

export const COMMIT_MESSAGE_STYLES = ["rules", "llm"] as const
export type CommitMessageStyle = (typeof COMMIT_MESSAGE_STYLES)[number]

export const AGENT_MODES = ["primary", "subagent", "all"] as const
export type AgentMode = (typeof AGENT_MODES)[number]

export interface CliArgs {
  readonly provider?: string
  readonly model?: string
  readonly api_key?: string
  readonly workspace?: string
  readonly no_approve?: boolean
  readonly no_auto_commit?: boolean
}