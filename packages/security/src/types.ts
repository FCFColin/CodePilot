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

/**
 * UnsupportedError — 功能未实现 / 不支持的统一错误。
 *
 * 用于 stub 实现明确告知调用方"此能力尚未实现"，
 * 避免静默返回默认值（null / true / void）掩盖未实现状态。
 * 调用方可通过 catchAll / either 选择回退或传播。
 */
export class UnsupportedError extends Schema.TaggedError<UnsupportedError>()("UnsupportedError", {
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

/** 默认命令黑名单 (迁移自 default_command_blacklist + 增强) */
export const DEFAULT_COMMAND_BLACKLIST: ReadonlyArray<string> = [
  "rm -rf /",
  "rm -rf ~",
  "rm -rf /*",
  "rm -rf .",
  "rm -rf ..",
  "mkfs",
  "dd if=",
  ":(){:|:&};:",
  "chmod -R 777 /",
  "chmod -R 777 ~",
  "wget * | bash",
  "wget * | sh",
  "curl * | bash",
  "curl * | sh",
  "shutdown",
  "reboot",
  "init 0",
  "systemctl",
  "service * restart",
  ":(){ :|:& };:",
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
  "tmux",
  "screen",
  "gdb",
  "lldb",
  "pdb",
  "ipython",
  "jupyter",
  "mysql",
  "psql",
  "redis-cli",
  "mongo",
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
  "source",
  ".",  // shell source 简写
])

/** PowerShell 危险模式 (需要检测的注入向量) */
export const POWERSHELL_DANGEROUS_PATTERNS: ReadonlyArray<RegExp> = [
  /Invoke-Expression\s/gi,          // IEX — PowerShell eval
  /-EncodedCommand\s/gi,           // Base64 编码命令执行
  /-Enc\s/gi,                       // -EncodedCommand 简写
  /Start-Process\s/gi,             // 启动新进程
  /\bIEX\s/gi,                      // IEX alias
  /\bInvoke-WebRequest\s.*\|\s*Invoke-Expression/gi,  // IWR | IEX 管道
  /\biwr\s.*\|\s*iex/gi,           // 小写别名
  /\birm\s.*\|\s*iex/gi,           // irm | iex
  /\[System\.Net\./gi,            // .NET API 调用
  /\[System\.Diagnostics\.Process/gi, // 进程创建
  /New-Object\s+System\.Net\.WebClient/gi,  // 下载执行
  /Out-File.*-Force/gi,            // 强制覆盖文件
  /Set-Content.*-Force/gi,         // 强制写入
  /Add-Content.*-Force/gi,         // 强制追加
  /Remove-Item.*-Recurse.*-Force/gi, // 强制递归删除
  /Set-ExecutionPolicy/gi,         // 修改执行策略
  /\bGet-Content.*-Raw.*\|.*Invoke-Expression/gi, // GC -raw | IEX
]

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