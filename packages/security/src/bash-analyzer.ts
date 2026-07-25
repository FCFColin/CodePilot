/**
 * BashCommandAnalyzer — 深度 Bash 命令分析器。
 *
 * 对齐 langcli 的 BashPermissionRequest 组件所依赖的分析逻辑：
 * 1. 命令分词与管道链拆分
 * 2. 危险命令模式检测（rm -rf /, chmod 777, curl | sh, etc.）
 * 3. 提权检测（sudo, su, doas）
 * 4. 网络操作检测（curl, wget, nc, ssh）
 * 5. 文件系统破坏检测（rm -rf, dd, mkfs, fdisk）
 * 6. 管道注入检测（eval $(...), backtick injection）
 * 7. 环境变量泄露检测（cat ~/.ssh/id_rsa, env, printenv）
 * 8. 进程管理检测（kill, killall, pkill）
 * 9. 包管理操作检测（apt, yum, pip install, npm install -g）
 *
 * 输出结构化分析结果，供权限系统决策使用。
 */
import { extractCommand } from "./bash-arity"

// ============================================================================
// 类型定义
// ============================================================================

export type RiskLevel = "safe" | "low" | "medium" | "high" | "critical"

export interface CommandAnalysis {
  /** 原始命令 */
  readonly raw: string
  /** 人类可理解的命令前缀（如 "npm run dev"） */
  readonly command: string
  /** 管道链中的所有子命令 */
  readonly pipeline: ReadonlyArray<string>
  /** 风险等级 */
  readonly risk: RiskLevel
  /** 检测到的风险标签 */
  readonly flags: ReadonlyArray<RiskFlag>
  /** 涉及的文件路径 */
  readonly paths: ReadonlyArray<string>
  /** 涉及的网络地址 */
  readonly networkTargets: ReadonlyArray<string>
  /** 是否需要用户确认 */
  readonly needsApproval: boolean
  /** 确认原因（needsApproval=true 时） */
  readonly approvalReason?: string
}

export type RiskFlag =
  | "destructive"
  | "privilege_escalation"
  | "network_operation"
  | "filesystem_write"
  | "filesystem_delete"
  | "package_install"
  | "process_kill"
  | "env_leak"
  | "pipe_injection"
  | "background_process"
  | "redirect_overwrite"
  | "system_modification"
  | "credential_access"

// ============================================================================
// 危险命令模式
// ============================================================================

interface PatternDef {
  readonly regex: RegExp
  readonly flag: RiskFlag
  readonly risk: RiskLevel
  readonly reason: string
}

const DANGEROUS_PATTERNS: ReadonlyArray<PatternDef> = [
  // 破坏性命令
  { regex: /\brm\s+(-[a-z]*r[a-z]*\s+)?(-[a-z]*f[a-z]*\s+)?\/(\s|$)/, flag: "destructive", risk: "critical", reason: "递归删除根目录" },
  { regex: /\brm\s+(-[a-z]*r[a-z]*\s+)?(-[a-z]*f[a-z]*\s+)?~\/?\s*$/, flag: "destructive", risk: "critical", reason: "递归删除用户主目录" },
  { regex: /\brm\s+(-[a-z]*r[a-z]*\s+)?(-[a-z]*f[a-z]*\s+)?\*\s*$/, flag: "destructive", risk: "high", reason: "删除当前目录所有文件" },
  { regex: /\bdd\s+if=.*of=\/dev\//, flag: "destructive", risk: "critical", reason: "直接写入设备文件" },
  { regex: /\bmkfs\b/, flag: "destructive", risk: "critical", reason: "格式化文件系统" },
  { regex: /\bfdisk\b/, flag: "destructive", risk: "critical", reason: "磁盘分区操作" },
  { regex: /\bshred\b/, flag: "destructive", risk: "high", reason: "安全擦除文件" },

  // 提权
  { regex: /\bsudo\b/, flag: "privilege_escalation", risk: "high", reason: "使用 sudo 提权" },
  { regex: /\bsu\s/, flag: "privilege_escalation", risk: "high", reason: "切换用户" },
  { regex: /\bdoas\b/, flag: "privilege_escalation", risk: "high", reason: "使用 doas 提权" },

  // 网络操作
  { regex: /\bcurl\b/, flag: "network_operation", risk: "medium", reason: "网络请求 (curl)" },
  { regex: /\bwget\b/, flag: "network_operation", risk: "medium", reason: "网络下载 (wget)" },
  { regex: /\bnc\b/, flag: "network_operation", risk: "high", reason: "Netcat 网络工具" },
  { regex: /\bssh\b/, flag: "network_operation", risk: "medium", reason: "SSH 远程连接" },
  { regex: /\bscp\b/, flag: "network_operation", risk: "medium", reason: "SCP 远程复制" },
  { regex: /\brsync\b/, flag: "network_operation", risk: "medium", reason: "Rsync 远程同步" },

  // 管道注入
  { regex: /\beval\s+\$?\(/, flag: "pipe_injection", risk: "high", reason: "eval 命令注入风险" },
  { regex: /\beval\s+`/, flag: "pipe_injection", risk: "high", reason: "eval 反引号注入风险" },
  { regex: /\bsource\s+\$?\(/, flag: "pipe_injection", risk: "high", reason: "source 命令注入风险" },
  { regex: /\b\.\s+\$?\(/, flag: "pipe_injection", risk: "high", reason: "dot-source 命令注入风险" },
  { regex: /curl.*\|\s*(sh|bash|zsh)\b/, flag: "pipe_injection", risk: "critical", reason: "管道执行远程脚本" },
  { regex: /wget.*\|\s*(sh|bash|zsh)\b/, flag: "pipe_injection", risk: "critical", reason: "管道执行远程脚本" },

  // 凭据泄露
  { regex: /cat\s+~\/\.ssh\//, flag: "credential_access", risk: "critical", reason: "读取 SSH 密钥" },
  { regex: /cat\s+~\/\.aws\//, flag: "credential_access", risk: "critical", reason: "读取 AWS 凭据" },
  { regex: /cat\s+~\/\.gnupg\//, flag: "credential_access", risk: "critical", reason: "读取 GPG 密钥" },
  { regex: /\bprintenv\b/, flag: "env_leak", risk: "medium", reason: "打印环境变量" },
  { regex: /\benv\b(?!\s)/, flag: "env_leak", risk: "low", reason: "可能泄露环境变量" },

  // 进程管理
  { regex: /\bkillall\b/, flag: "process_kill", risk: "high", reason: "批量终止进程" },
  { regex: /\bpkill\b/, flag: "process_kill", risk: "medium", reason: "按名称终止进程" },
  { regex: /\bkill\s+-9\b/, flag: "process_kill", risk: "medium", reason: "强制终止进程" },

  // 系统修改
  { regex: /\bchmod\s+777\b/, flag: "system_modification", risk: "high", reason: "设置全权限 777" },
  { regex: /\bchmod\s+-R\b/, flag: "system_modification", risk: "medium", reason: "递归修改权限" },
  { regex: /\bchown\s+-R\b/, flag: "system_modification", risk: "medium", reason: "递归修改所有者" },
  { regex: /\bsystemctl\s+(start|stop|restart|enable|disable)\b/, flag: "system_modification", risk: "medium", reason: "系统服务管理" },

  // 包管理
  { regex: /\bapt(-get)?\s+install\b/, flag: "package_install", risk: "medium", reason: "安装系统包 (apt)" },
  { regex: /\byum\s+install\b/, flag: "package_install", risk: "medium", reason: "安装系统包 (yum)" },
  { regex: /\bpip\s+install\b/, flag: "package_install", risk: "low", reason: "安装 Python 包" },
  { regex: /\bnpm\s+install\s+-g\b/, flag: "package_install", risk: "low", reason: "全局安装 npm 包" },
  { regex: /\bbrew\s+install\b/, flag: "package_install", risk: "low", reason: "安装 Homebrew 包" },

  // 重定向覆盖
  { regex: />\s*\/(dev|etc|proc|sys)\//, flag: "redirect_overwrite", risk: "critical", reason: "重定向写入系统目录" },
  { regex: />\s*~\/\.bashrc/, flag: "redirect_overwrite", risk: "high", reason: "覆盖 shell 配置文件" },
  { regex: />\s*~\/\.zshrc/, flag: "redirect_overwrite", risk: "high", reason: "覆盖 shell 配置文件" },

  // 后台进程
  { regex: /&\s*$/, flag: "background_process", risk: "low", reason: "后台运行进程" },
  { regex: /\bnohup\b/, flag: "background_process", risk: "low", reason: "nohup 后台运行" },
]

// ============================================================================
// 文件路径提取
// ============================================================================

const PATH_REGEX = /(?:^|\s)(~\/[^\s]+|\.\/[^\s]+|\.\.\/[^\s]+|\/[^\s:]+|[A-Z]:\\[^\s]+)/g

function extractPaths(command: string): string[] {
  const matches: string[] = []
  let m: RegExpExecArray | null
  const re = new RegExp(PATH_REGEX.source, "g")
  while ((m = re.exec(command)) !== null) {
    matches.push(m[1])
  }
  return [...new Set(matches)]
}

// ============================================================================
// 网络地址提取
// ============================================================================

const URL_REGEX = /\bhttps?:\/\/[^\s'"<>]+/g
const HOST_REGEX = /\b(?:ssh|scp|rsync)\s+([^\s@]+@)?([a-zA-Z0-9.-]+):/g

function extractNetworkTargets(command: string): string[] {
  const targets: string[] = []
  let m: RegExpExecArray | null

  const urlRe = new RegExp(URL_REGEX.source, "g")
  while ((m = urlRe.exec(command)) !== null) {
    targets.push(m[0])
  }

  const hostRe = new RegExp(HOST_REGEX.source, "g")
  while ((m = hostRe.exec(command)) !== null) {
    targets.push(m[2])
  }

  return [...new Set(targets)]
}

// ============================================================================
// 管道链拆分
// ============================================================================

function splitPipeline(command: string): string[] {
  // 不拆分引号内的管道符
  const parts: string[] = []
  let current = ""
  let inSingleQuote = false
  let inDoubleQuote = false

  for (let i = 0; i < command.length; i++) {
    const char = command[i]
    if (char === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote
      current += char
    } else if (char === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote
      current += char
    } else if (char === "|" && !inSingleQuote && !inDoubleQuote) {
      // 检查是否是 || (逻辑或)
      if (command[i + 1] === "|") {
        current += "||"
        i++
      } else {
        if (current.trim()) parts.push(current.trim())
        current = ""
      }
    } else {
      current += char
    }
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

// ============================================================================
// 风险等级聚合
// ============================================================================

const RISK_PRIORITY: Record<RiskLevel, number> = {
  safe: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
}

function maxRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  return RISK_PRIORITY[a] >= RISK_PRIORITY[b] ? a : b
}

// ============================================================================
// 主入口：分析命令
// ============================================================================

export function analyzeBashCommand(rawCommand: string): CommandAnalysis {
  const pipeline = splitPipeline(rawCommand)
  const command = extractCommand(rawCommand)

  const flags = new Set<RiskFlag>()
  let maxRiskLevel: RiskLevel = "safe"
  let approvalReason: string | undefined
  const allPaths: string[] = []
  const allNetworkTargets: string[] = []

  for (const subCmd of pipeline) {
    // 路径提取
    allPaths.push(...extractPaths(subCmd))
    allNetworkTargets.push(...extractNetworkTargets(subCmd))

    // 模式匹配
    for (const pattern of DANGEROUS_PATTERNS) {
      if (pattern.regex.test(subCmd)) {
        flags.add(pattern.flag)
        maxRiskLevel = maxRisk(maxRiskLevel, pattern.risk)
        if (pattern.risk === "critical" || pattern.risk === "high") {
          if (!approvalReason) {
            approvalReason = pattern.reason
          }
        }
      }
    }

    // 文件系统操作
    if (/\b(rm|rmdir|unlink)\b/.test(subCmd)) {
      flags.add("filesystem_delete")
      maxRiskLevel = maxRisk(maxRiskLevel, "medium")
    }
    if (/\b(mkdir|touch|cp|mv)\b/.test(subCmd)) {
      flags.add("filesystem_write")
      if (maxRiskLevel === "safe") maxRiskLevel = "low"
    }
  }

  // 判断是否需要确认
  const needsApproval =
    maxRiskLevel === "critical" ||
    maxRiskLevel === "high" ||
    flags.has("privilege_escalation") ||
    flags.has("destructive") ||
    flags.has("pipe_injection") ||
    flags.has("credential_access")

  return {
    raw: rawCommand,
    command,
    pipeline,
    risk: maxRiskLevel,
    flags: [...flags],
    paths: [...new Set(allPaths)],
    networkTargets: [...new Set(allNetworkTargets)],
    needsApproval,
    approvalReason,
  }
}

// ============================================================================
// 辅助：快速风险检查（不需要完整分析时使用）
// ============================================================================

export function quickRiskCheck(command: string): RiskLevel {
  return analyzeBashCommand(command).risk
}

export function isDestructive(command: string): boolean {
  const analysis = analyzeBashCommand(command)
  return analysis.flags.includes("destructive") || analysis.flags.includes("filesystem_delete")
}

export function needsApproval(command: string): boolean {
  return analyzeBashCommand(command).needsApproval
}
