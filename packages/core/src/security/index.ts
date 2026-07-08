// Security 模块入口 (DP-08: 全盘自研三层安全)
// 三层架构: Sandbox(L1) + Approval(L2) + OutputFilter(L3) + SSRF
// 规则引擎: Ruleset + PermissionEvaluator (连接 Approval 与 Ruleset)
//
// index.ts 是 security 模块的唯一公开入口 (P2-D4.2.1 模块边界修复)。
// 外部消费方应一律从 "../security" 导入，禁止深路径访问子模块
// (如 "../security/filter"、"./security/types")。
export {
  SandboxService,
  SandboxLive,
  type SandboxConfig,
  ApprovalService,
  ApprovalLive,
  type ApprovalConfig,
  type PromptFn,
  consolePrompt,
  OutputFilterService,
  OutputFilterLive,
  PinnedDnsService,
  PinnedDnsLive,
  PinnedDnsNoResolveLive, // 测试专用: 禁止在生产环境使用，会绕过 DNS 解析
  RulesetService,
  RulesetLive,
  type PermissionRule,
  type PermissionRuleset,
  PermissionEvaluatorService,
  PermissionEvaluatorLive,
  SecurityService,
  SecurityServiceLive,
  SecurityLive,
  type SecurityConfig,
  type ValidationResult,
  type ApprovalError,
  type SsrfError,
  type PermissionAction,
  type OperationDetails,
} from "./layer"

// 脱敏工具函数 (filter.ts → redact.ts)
// 注: OutputFilterService / OutputFilterLive 已由 layer.ts 导出，此处仅补齐纯函数。
export {
  redactSensitiveValues,
  redactEnvVars,
  redactPaths,
  sanitizeText,
} from "./filter"

// SSRF 工具函数
export { isPrivateHost } from "./ssrf"

// 类型与常量定义 (types.ts)
// 注: ValidationResult / ApprovalError / SsrfError / OperationDetails 已由 layer.ts
// 导出，此处仅补齐 layer.ts 未导出的符号，避免重复导出冲突。
export {
  SandboxError,
  type ApprovalChoice,
  type OperationType,
  REDACTED_PLACEHOLDER,
  SENSITIVE_KEY_PATTERNS,
  DEFAULT_BLOCKED_PATHS,
  DEFAULT_COMMAND_BLACKLIST,
  DEFAULT_COMMAND_WHITELIST,
  INTERACTIVE_COMMANDS,
  PRIVILEGE_PREFIXES,
  COMMAND_EXECUTOR_PREFIXES,
  UNCONDITIONAL_EXECUTOR_PREFIXES,
  DANGEROUS_RM_TARGETS,
  MAX_CONTENT_PREVIEW,
  MAX_TOOL_RESULT_LENGTH,
  DEFAULT_YOLO_TIMEOUT_MINUTES,
  YOLO_CONFIRMATION_TEXT,
} from "./types"