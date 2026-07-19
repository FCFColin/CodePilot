// @codepilot/security — Security domain package
// Extracted from @codepilot/core (split-core-god-package spec)
//
// Two concerns:
// 1. SecretStr utility (safe secret handling, consumed by llm + cli)
// 2. Three-layer security (Sandbox + Approval + OutputFilter + SSRF + Ruleset + PermissionEvaluator)
//
// index.ts is the sole public entry point for the security module.
// External consumers should import from "@codepilot/security", not deep paths.

// SecretStr utility
export * from "./secret"

// Security domain barrel (same structure as original core/src/security/index.ts)
export {
  SandboxService,
  SandboxLive,
  type SandboxConfig,
  ApprovalService,
  ApprovalLive,
  type ApprovalConfig,
  type PromptFn,
  consolePrompt,
  queuePrompt,
  OutputFilterService,
  OutputFilterLive,
  PinnedDnsService,
  PinnedDnsLive,
  PinnedDnsNoResolveLive,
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
  SsrfError,
  type OperationDetails,
} from "./layer"

// PermissionEvaluator 工厂与工具函数 (evaluator.ts)
export {
  makePermissionEvaluator,
  evaluatePermission,
  evaluatePermissionRule,
  type PermissionEvaluator,
} from "./evaluator"

// Ruleset 工具函数与常量 (ruleset.ts)
export {
  makeRule,
  evaluate,
  evaluateAction,
  merge,
  fromConfig,
  BUILTIN_DENY_RULES,
  getBuiltinDenyRules,
  matchGlob,
  ALLOW,
  ASK,
  DENY,
} from "./ruleset"

// 脱敏工具函数 (filter.ts → redact.ts)
export {
  redactSensitiveValues,
  redactEnvVars,
  redactPaths,
  sanitizeText,
} from "./filter"

// SSRF 工具函数
export { isPrivateHost } from "./ssrf"

// Bash 命令分析 (bash-analyzer.ts)
export {
  analyzeBashCommand,
  quickRiskCheck,
  isDestructive,
  needsApproval as bashNeedsApproval,
  type CommandAnalysis,
  type RiskLevel,
  type RiskFlag,
} from "./bash-analyzer"

// Bash arity (bash-arity.ts)
export { extractCommand, prefix } from "./bash-arity"

// 类型与常量定义 (types.ts)
export {
  SandboxError,
  UnsupportedError,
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
