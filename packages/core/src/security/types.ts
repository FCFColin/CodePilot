// Security 模块类型定义 (DP-08: 全盘自研三层安全)
// 来源: packages/codepilot-security/src/codepilot_security/* 迁移
// 三层架构: Sandbox(Layer1) + ApprovalManager(Layer2) + OutputFilter(Layer3) + SSRF
import { Schema } from "effect"

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

export class SandboxError extends Schema.TaggedError<SandboxError>()("SandboxError", {
  message: Schema.String,
}) {
  constructor(message: string) {
    super({ message })
  }
}

export class ApprovalError extends Schema.TaggedError<ApprovalError>()("ApprovalError", {
  message: Schema.String,
}) {
  constructor(message: string) {
    super({ message })
  }
}

export class SsrfError extends Schema.TaggedError<SsrfError>()("SsrfError", {
  message: Schema.String,
}) {
  constructor(message: string) {
    super({ message })
  }
}

// ---------------------------------------------------------------------------
// 校验结果
// ---------------------------------------------------------------------------

/** 路径/命令校验结果 */
export interface ValidationResult {
  readonly isSafe: boolean
  readonly reason: string
}

// ---------------------------------------------------------------------------
// 审批相关类型 (Y/N/A/! 四态 + YOLO)
// ---------------------------------------------------------------------------

/**
 * 审批四态选择 + YOLO:
 * - "yes"   : 本次批准 (Y)
 * - "no"    : 本次拒绝 (N)
 * - "always": 本会话自动批准同类操作 (A)
 * - "never" : 本会话自动拒绝同类操作
 * - "yolo"  : YOLO 模式，后续全部放行 (!)
 */
export type ApprovalChoice = "yes" | "no" | "always" | "never" | "yolo"

/** 操作类型 */
export type OperationType =
  | "file_write"
  | "file_edit"
  | "shell_exec"
  | "mcp_tool"
  | "read"

/** 操作详情 */
export interface OperationDetails {
  readonly path?: string
  readonly content?: string
  readonly diff?: string
  readonly command?: string
  readonly toolName?: string
  readonly arguments?: Record<string, unknown>
  readonly sessionID?: string
}

// ---------------------------------------------------------------------------
// 默认配置常量 (迁移自 defaults.py)
// ---------------------------------------------------------------------------

export const REDACTED_PLACEHOLDER = "[REDACTED]"

/** 敏感 key 模式 (用于脱敏) */
export const SENSITIVE_KEY_PATTERNS: ReadonlySet<string> = new Set([
  "api_key",
  "apikey",
  "secret",
  "password",
  "token",
  "authorization",
  "credential",
  "private_key",
])

/** 默认阻止路径 (迁移自 default_blocked_paths) */
export const DEFAULT_BLOCKED_PATHS: ReadonlyArray<string> = [
  "/",
  "/etc",
  "/usr",
  "/var",
  "/sys",
  "/proc",
  "/boot",
  "/root",
  "~",
]

/** 默认命令黑名单 (迁移自 default_command_blacklist) */
export const DEFAULT_COMMAND_BLACKLIST: ReadonlyArray<string> = [
  "rm -rf /",
  "rm -rf ~",
  "rm -rf /*",
  "mkfs",
  "dd if=",
  ":(){:|:&};:",
  "chmod -R 777 /",
  "wget * | bash",
  "curl * | sh",
  "shutdown",
  "reboot",
  "init 0",
  "systemctl",
]

/** 默认命令白名单 (迁移自 default_command_whitelist) */
export const DEFAULT_COMMAND_WHITELIST: ReadonlyArray<string> = [
  "echo",
  "python",
  "python3",
  "node",
  "npm",
  "pip",
  "git",
  "go",
  "cargo",
  "ls",
  "cat",
  "grep",
  "find",
  "make",
]

/** 交互式命令集合 */
export const INTERACTIVE_COMMANDS: ReadonlySet<string> = new Set([
  "vim",
  "vi",
  "nano",
  "emacs",
  "less",
  "more",
  "top",
  "htop",
  "man",
  "ssh",
  "telnet",
  "ftp",
])

/** 提权命令前缀 (禁止) */
export const PRIVILEGE_PREFIXES: ReadonlySet<string> = new Set([
  "sudo",
  "su",
])

/** 命令执行器前缀 (带 -c/-e 时禁止) */
export const COMMAND_EXECUTOR_PREFIXES: ReadonlySet<string> = new Set([
  "bash",
  "sh",
  "zsh",
  "fish",
  "dash",
  "python",
  "python3",
  "node",
  "ruby",
  "perl",
])

/** 无条件禁止的命令执行器 */
export const UNCONDITIONAL_EXECUTOR_PREFIXES: ReadonlySet<string> = new Set([
  "eval",
  "exec",
])

/** 破坏性 rm 的危险目标 */
export const DANGEROUS_RM_TARGETS: ReadonlySet<string> = new Set([
  "/",
  "~",
  "/*",
  "~/*",
  "~/",
])

/** 内容预览最大长度 */
export const MAX_CONTENT_PREVIEW = 2000

/** 工具结果最大长度 */
export const MAX_TOOL_RESULT_LENGTH = 4000

/** YOLO 模式默认超时 (分钟) */
export const DEFAULT_YOLO_TIMEOUT_MINUTES = 30

/** YOLO 确认文本 */
export const YOLO_CONFIRMATION_TEXT = "I UNDERSTAND THE RISKS"