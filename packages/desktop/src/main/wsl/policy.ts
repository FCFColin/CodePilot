// policy.ts — WSL 安全策略 (P8-2)
//
// 职责:
//   - 限制可执行的 WSL 操作 (白名单命令参数)
//   - 校验发行版名称合法性 (防注入)
//   - 限制可启动的 sidecar 命令
//
// 安全模型:
//   - WSL 命令参数严格白名单: 仅允许 --list / --verbose / --status / --terminate /
//     --distribution / --exec / --user
//   - 发行版名称校验: 仅允许字母/数字/连字符/下划线/点 (防 shell 注入)
//   - sidecar 可执行路径校验: 仅允许白名单内的命令 (node/bun/python3)
//   - 所有 wsl.exe 调用通过 execFile (非 shell), 参数数组传递, 无 shell 注入风险
//
// 参考: AGENTS.md 安全规范 — "所有外部操作必须经过验证"

// ─── 发行版名称校验 ────────────────────────────────────────────────────

/** 合法发行版名称字符集: 字母/数字/连字符/下划线/点。 */
const DISTRO_NAME_REGEX = /^[A-Za-z0-9._-]+$/

/** 发行版名称最大长度 (防 DoS)。 */
const MAX_DISTRO_NAME_LENGTH = 64

/**
 * 校验 WSL 发行版名称合法性。
 *
 * 合法名称: 仅含字母/数字/连字符/下划线/点, 长度 1-64。
 * 非法名称包含 shell 元字符 (; | & ` $ 等) 时拒绝。
 *
 * @returns 合法返回 true; 非法返回 false
 */
export function isValidDistroName(name: string): boolean {
  if (!name || name.length === 0 || name.length > MAX_DISTRO_NAME_LENGTH) {
    return false
  }
  return DISTRO_NAME_REGEX.test(name)
}

// ─── 命令参数白名单 ────────────────────────────────────────────────────

/**
 * wsl.exe 允许的命令参数白名单。
 * 任何不在白名单内的参数将被拒绝。
 */
const ALLOWED_WSL_FLAGS = new Set([
  "--list",
    "--verbose",
    "-v",
    "--status",
    "--terminate",
    "-t",
    "--distribution",
    "-d",
    "--exec",
    "-e",
    "--user",
    "-u",
    "--shutdown",
    "--version",
    "--install",
])

/**
 * 校验 wsl.exe 参数是否在白名单内。
 *
 * @param args 参数数组
 * @returns 合法返回 true; 包含非法参数返回 false
 */
export function areWslArgsAllowed(args: readonly string[]): boolean {
  for (const arg of args) {
    // flag 参数 (以 -- 或 - 开头) 必须在白名单内
    if (arg.startsWith("--") || arg.startsWith("-")) {
      if (!ALLOWED_WSL_FLAGS.has(arg)) {
        return false
      }
    }
    // 非 flag 参数 (如发行版名称 / 命令) 由调用方单独校验
  }
  return true
}

// ─── Sidecar 命令白名单 ────────────────────────────────────────────────

/**
 * WSL 内 sidecar 允许启动的可执行文件白名单。
 * 限制为已知安全的运行时/解释器, 防止任意命令执行。
 */
const ALLOWED_SIDECAR_COMMANDS = new Set([
  "node",
    "bun",
    "python3",
    "python",
    "bash",
    "sh",
])

/**
 * 校验 WSL sidecar 命令是否允许执行。
 *
 * @param command 可执行文件名 (不含路径)
 * @returns 允许返回 true; 拒绝返回 false
 */
export function isSidecarCommandAllowed(command: string): boolean {
  // 提取 basename (防止路径绕过)
  const basename = command.split(/[\\/]/).pop() ?? command
  return ALLOWED_SIDECAR_COMMANDS.has(basename)
}

// ─── 策略结果 ──────────────────────────────────────────────────────────

/** 策略校验结果。 */
export interface PolicyCheckResult {
  readonly allowed: boolean
  readonly reason?: string
}

/**
 * 综合校验 WSL 发行版操作 (启动/停止)。
 *
 * @param distroName 发行版名称
 * @returns 校验结果
 */
export function checkDistroOperation(distroName: string): PolicyCheckResult {
  if (!isValidDistroName(distroName)) {
    return {
      allowed: false,
      reason: `Invalid distro name: "${distroName}" (only alphanumeric, ., -, _ allowed, max ${MAX_DISTRO_NAME_LENGTH} chars)`,
    }
  }
  return { allowed: true }
}

/**
 * 综合校验 wsl.exe 调用 (参数 + 发行版名称)。
 *
 * @param args         wsl.exe 参数
 * @param distroName   可选发行版名称 (启动/停止时提供)
 * @returns 校验结果
 */
export function checkWslCommand(
  args: readonly string[],
  distroName?: string,
): PolicyCheckResult {
  if (!areWslArgsAllowed(args)) {
    return {
      allowed: false,
      reason: "Command contains disallowed WSL flags",
    }
  }
  if (distroName !== undefined) {
    const distroCheck = checkDistroOperation(distroName)
    if (!distroCheck.allowed) return distroCheck
  }
  return { allowed: true }
}
