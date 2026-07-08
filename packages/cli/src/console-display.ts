// packages/cli/src/console-display.ts
// 控制台 DisplayManager — UICallback 的终端实现
// 对应 Python: codepilot.ui.display.DisplayManager

import { agent } from "@codepilot/core"
type UICallback = agent.UICallback

// ============================================================================
// ConsoleDisplayOptions
// ============================================================================

export interface ConsoleDisplayOptions {
  /** verbose 模式：显示 usage 和 thinking */
  readonly verbose?: boolean
  /** 是否禁用颜色（CI 环境） */
  readonly noColor?: boolean
  /** stdout 写入流（默认 process.stdout） */
  readonly stdout?: { write: (s: string) => void }
  /** stderr 写入流（默认 process.stderr） */
  readonly stderr?: { write: (s: string) => void }
}

// ============================================================================
// ANSI 颜色码
// ============================================================================

const RED = "\x1b[31m"
const GREEN = "\x1b[32m"
const YELLOW = "\x1b[33m"
const CYAN = "\x1b[36m"
const GRAY = "\x1b[90m"
const RESET = "\x1b[0m"
const BOLD = "\x1b[1m"

// ============================================================================
// createConsoleDisplay — 返回 UICallback
// ============================================================================

/**
 * 创建控制台 DisplayManager。
 *
 * 渲染策略:
 * - onTextDelta → stdout（直接输出文本）
 * - onThinkingDelta → stderr（灰色，仅 verbose 模式）
 * - onToolCall → stderr（带 ⚙ 图标）
 * - onToolResult → stderr（带 ✅/❌ 图标）
 * - onError → stderr（红色）
 * - onUsage → stderr（灰色，仅 verbose 模式）
 * - onTurnEnd → stdout 换行
 */
export function createConsoleDisplay(opts: ConsoleDisplayOptions = {}): UICallback {
  const verbose = opts.verbose ?? false
  const noColor = opts.noColor ?? false
  const stdout = opts.stdout ?? process.stdout
  const stderr = opts.stderr ?? process.stderr

  const color = (code: string, text: string): string =>
    noColor ? text : `${code}${text}${RESET}`

  return {
    onTextDelta(text: string): void {
      stdout.write(text)
    },

    onThinkingDelta(text: string): void {
      if (verbose) {
        stderr.write(color(GRAY, `💭 ${text}`) + "\n")
      }
    },

    onToolCall(name: string, args: Readonly<Record<string, unknown>>): void {
      const argStr = Object.keys(args).length > 0 ? JSON.stringify(args) : ""
      stderr.write(color(CYAN, `⚙ ${name}`) + (argStr ? ` ${color(GRAY, argStr)}` : "") + "\n")
    },

    onToolResult(name: string, result: string, success: boolean): void {
      const icon = success ? "✅" : "❌"
      const resultPreview = result.length > 200 ? result.slice(0, 200) + "..." : result
      const colored = success
        ? color(GREEN, `${icon} ${name}`)
        : color(RED, `${icon} ${name}`)
      stderr.write(`${colored} ${color(GRAY, resultPreview)}` + "\n")
    },

    onError(error: string): void {
      stderr.write(color(RED, `✗ ${error}`) + "\n")
    },

    onUsage(inputTokens: number, outputTokens: number): void {
      if (verbose) {
        stderr.write(color(GRAY, `📊 tokens: ${inputTokens} in / ${outputTokens} out`) + "\n")
      }
    },

    onTurnEnd(): void {
      stdout.write("\n")
    },
  }
}
