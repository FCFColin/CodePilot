// config Schema 定义（Pydantic BaseModel → Effect Schema）
// 对应 Python: codepilot/config/_models.py + providers/_config.py
import { Schema } from "effect"

// 默认值辅助：required 字段 + 构造与解码默认值（对应 Pydantic Field(default=...)）
const req = <A, I, R>(schema: Schema.Schema<A, I, R>, def: () => A) =>
  schema.pipe(
    Schema.optional,
    Schema.withDefaults({ constructor: def, decoding: def }),
  )

// ============================================================================
// SecretStr: 对应 pydantic.SecretStr
// branded 字符串，防止意外日志泄露；仅可通过 makeSecretStr 构造、getSecretValue 取明文
// ============================================================================

export const SecretStr = Schema.String.pipe(Schema.brand("SecretStr"))
export type SecretStr = Schema.Schema.Type<typeof SecretStr>

/** 构造 SecretStr（任何字符串均为合法值，brand 仅用于类型层面区分明文与密文） */
export const makeSecretStr = (value: string): SecretStr => value as unknown as SecretStr

/** 取出 SecretStr 的明文（对应 SecretStr.get_secret_value()） */
export const getSecretValue = (s: SecretStr | undefined): string =>
  (s as unknown as string) ?? ""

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
  type: req(Schema.Literal("openai", "anthropic"), () => "openai"),
  api_key: Schema.optional(SecretStr),
  base_url: req(Schema.String, () => ""),
  model: req(Schema.String, () => ""),
  max_tokens: req(Schema.Int.pipe(Schema.positive()), () => 8192),
  temperature: req(Schema.Number.pipe(Schema.between(0, 2)), () => 0.7),
  top_p: req(Schema.Number.pipe(Schema.between(0, 1)), () => 1.0),
  stream: req(Schema.Boolean, () => true),
  thinking: req(ThinkingConfig, () => new ThinkingConfig({})),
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
  providers: req(ContextProviderConfig, () => new ContextProviderConfig({})),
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
  commit_message_style: req(Schema.Literal("rules", "llm"), () => "rules"),
}) {}

export class HooksConfig extends Schema.Class<HooksConfig>("HooksConfig")({
  auto_lint: req(Schema.Boolean, () => true),
  auto_git_commit: req(Schema.Boolean, () => true),
  max_lint_retries: req(Schema.Int.pipe(Schema.positive()), () => 3),
}) {}

export class RepoMapConfig extends Schema.Class<RepoMapConfig>("RepoMapConfig")({
  enabled: req(Schema.Boolean, () => true),
  max_tokens: req(Schema.Int.pipe(Schema.positive()), () => 1024),
  languages: req(Schema.Array(Schema.String), () => ["python"]),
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
  }),
  xunfei: new ProviderConfig({
    type: "openai",
    base_url: "https://maas-coding-api.cn-huabei-1.xf-yun.com/v2",
    model: "astron-code-latest",
    temperature: 1.0,
  }),
  deepseek: new ProviderConfig({
    type: "openai",
    base_url: "https://api.deepseek.com",
    model: "deepseek-reasoner",
  }),
}

export class Config extends Schema.Class<Config>("Config")({
  providers: req(
    Schema.Record({ key: Schema.String, value: ProviderConfig }),
    () => ({ ...DEFAULT_PROVIDERS }),
  ),
  provider: req(Schema.String, () => "sensenova"),
  security: req(SecurityConfig, () => new SecurityConfig({})),
  context: req(ContextConfig, () => new ContextConfig({})),
  ui: req(UIConfig, () => new UIConfig({})),
  git: req(GitConfig, () => new GitConfig({})),
  hooks: req(HooksConfig, () => new HooksConfig({})),
  repomap: req(RepoMapConfig, () => new RepoMapConfig({})),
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
}) {}