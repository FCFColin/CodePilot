// config Schema 定义（Pydantic BaseModel → Effect Schema）
// 对应 Python: codepilot/config/_models.py + providers/_config.py
import { Effect, Schema } from "effect"
import type { Brand } from "effect/Brand"

// 默认值辅助：required 字段 + 构造与解码默认值（对应 Pydantic Field(default=...)）
const req = <A, I, R>(schema: Schema.Schema<A, I, R>, def: () => A) =>
  schema.pipe(
    Schema.optional,
    Schema.withDefaults({ constructor: def as any, decoding: def as any }),
  ) as unknown as Schema.Schema<A, I, R>

// ============================================================================
// SecretStr: 对应 pydantic.SecretStr
// 运行时保护：使用 Symbol 包装敏感值，强制通过 getSecret() 方法访问明文
// toString()/toJSON()/util.inspect 均返回 [REDACTED]，防止日志/错误信息泄露
// ============================================================================

/** Symbol key 用于存放敏感明文（外部代码无法通过字符串属性访问读取） */
const SECRET_SYMBOL = Symbol("SecretStr")

/**
 * SafeSecret — SecretStr 的运行时载体（对应 pydantic.SecretStr）。
 *
 * 设计要点：
 * - 敏感值由 Symbol 包装，外部代码无法通过字符串属性访问读取
 * - 仅可通过 `getSecret()` 方法访问明文
 * - `toString()` / `toJSON()` / `util.inspect` 均返回 `[REDACTED]`
 *   覆盖以下泄露路径：
 *   - 字符串拼接（`"key=" + secret`）触发 toString()
 *   - 模板字符串（`` `key=${secret}` ``）触发 toString()
 *   - JSON.stringify(secret) 触发 toJSON()
 *   - console.log(secret) / util.inspect 触发 inspect custom symbol
 */
export class SafeSecret {
  private [SECRET_SYMBOL]: string
  private constructor(value: string) {
    this[SECRET_SYMBOL] = value
  }
  /** 内部构造路径（仅限本模块使用；外部请用 makeSecretStr） */
  static __internalMake(value: string): SafeSecret {
    return new SafeSecret(value)
  }
  /** 合法访问明文（对应 pydantic SecretStr.get_secret_value()） */
  getSecret(): string {
    return this[SECRET_SYMBOL]
  }
  /** 拦截字符串拼接 / String() 强制转换 */
  toString(): string {
    return "[REDACTED]"
  }
  /** 拦截 JSON.stringify（返回值会被 JSON.stringify 二次序列化为字符串字面量） */
  toJSON(): string {
    return "[REDACTED]"
  }
  /** 拦截 console.log / util.inspect（Node 自定义 inspect symbol） */
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "[REDACTED]"
  }
}

/**
 * SecretStr Schema：string ↔ SafeSecret 双向 transform。
 *
 * - 解码（decode）：string → SafeSecret（运行时保护生效）
 * - 编码（encode）：SafeSecret → string（用于序列化原值，仅限内部持久化路径）
 *
 * T2.3 (#18) 设计说明：SafeSecret 类本身在运行时已强制保护
 * （toString/toJSON/inspect 返回 [REDACTED]），类型层面 SafeSecret 已是与
 * string 不兼容的独立类型。T2.3 阶段曾据此判定 Schema.brand 非必需。
 *
 * T2.5 (#66) 复评：audit-v2 要求 ProviderConfig.api_key 显式落地 Secret brand，
 * 以提供编译期类型标记（误将 api_key 传给 string 参数时编译失败）。
 * 故在 SecretStr 基础上派生 SecretBranded（附加 Schema.brand("Secret")），
 * 与 T2.3 SafeSecret 运行时保护并存：brand 提供编译期标记，SafeSecret 提供运行时拦截。
 *
 * 实现细节：使用 `Schema.declare(is)` 类型守卫形式而非 `Schema.declare(SafeSecret)`，
 * 因为后者会以无 `new` 方式调用 constructor 进行内部 arity 检测，触发
 * `Cannot call a class constructor without |new|` 错误。
 */
const SafeSecretSchema: Schema.Schema<SafeSecret, SafeSecret> = Schema.declare(
  (u): u is SafeSecret => u instanceof SafeSecret,
)

export const SecretStr: Schema.Schema<SafeSecret, string, never> = Schema.String.pipe(
  Schema.transformOrFail(
    SafeSecretSchema,
    {
      decode: (s) => Effect.succeed(SafeSecret.__internalMake(s)),
      encode: (a) => Effect.succeed(a.getSecret()),
    },
  ),
)

export type SecretStr = SafeSecret

/** 构造 SecretStr（任何字符串均为合法值，运行时由 SafeSecret 包装保护） */
export const makeSecretStr = (value: string): SecretStr => SafeSecret.__internalMake(value)

/**
 * SecretBranded：在 SecretStr（SafeSecret 运行时保护）基础上附加 `Schema.brand("Secret")`
 * 编译期类型标记（T2.5 #66）。
 *
 * 双层保护：
 * - 编译期：`SafeSecret & Brand<"Secret">` 与 string 不兼容，误传 string 给 api_key 字段编译失败
 * - 运行时：SafeSecret 类的 toString()/toJSON()/inspect() 拦截返回 [REDACTED]（T2.3）
 *
 * 运行时值仍为 SafeSecret 实例，brand 仅类型层面，故 getSecretValue() / getSecret()
 * 等访问路径不受影响。
 */
export const SecretBranded = SecretStr.pipe(Schema.brand("Secret"))
export type SecretBranded = SafeSecret & Brand<"Secret">

/** 构造 SecretBranded（与 makeSecretStr 等价，附加 brand 标记） */
export const makeSecretBranded = (value: string): SecretBranded =>
  SafeSecret.__internalMake(value) as SecretBranded

/**
 * 取出 SecretStr 的明文（对应 SecretStr.get_secret_value()）。
 *
 * 兼容旧调用路径；推荐直接使用 `secret.getSecret()` 方法访问明文。
 */
export const getSecretValue = (s: SecretStr | undefined): string =>
  s?.getSecret() ?? ""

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

export const COMPRESSION_STRATEGIES = ["summary", "truncate", "hybrid", "layered"] as const
export type CompressionStrategy = (typeof COMPRESSION_STRATEGIES)[number]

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