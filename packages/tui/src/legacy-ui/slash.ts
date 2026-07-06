// Legacy UI Slash 命令渲染接口骨架 (对应 Python: codepilot/ui/_slash.py)
// 全盘 Effect-TS (ADR-024): 接口骨架 + 默认纯函数实现
// 用途: Slash 命令渲染接口 (实际渲染归 Phase 4)
//
// 设计原则:
// - 提供 SlashCommandService Context.Tag 接口契约
// - 默认实现 SlashCommandLive 基于 RichConsole.print 输出 Panel
// - 与 Python _slash.py 1:1 对应 (show_stats / show_config / show_history / show_help / show_sessions)
// - 不依赖实际 SolidJS 渲染 (归 Phase 4)

import { Context, Effect, Layer } from "effect"
import {
  assembleText,
  makePanel,
  plainText,
  styledText,
  type RichConsole,
  type RichPanel,
  type RichText,
  type TokenUsageDisplay,
} from "./types"
import { LegacyUiError } from "./types"
import { maskApiKey } from "./panels"

// ---------------------------------------------------------------------------
// show_stats (对应 Python _slash.show_stats)
// ---------------------------------------------------------------------------

/**
 * 构建统计面板 (/stats 命令)。
 * 对应 Python codepilot/ui/_slash.py:show_stats。
 */
export function buildStatsPanel(stats: TokenUsageDisplay): RichPanel {
  const total = stats.cumulativeInput + stats.cumulativeOutput
  const usagePercent = stats.utilization * 100

  const parts: RichText[] = [
    styledText("=== 会话统计 ===\n\n", "bold cyan"),
    styledText("Token 用量:\n", "bold yellow"),
    plainText(`  累计 Input:  ${stats.cumulativeInput.toLocaleString()}\n`),
    plainText(`  累计 Output: ${stats.cumulativeOutput.toLocaleString()}\n`),
    plainText(`  总计:        ${total.toLocaleString()}\n\n`),
    styledText("上下文:\n", "bold yellow"),
    plainText(`  当前 token:  ${stats.contextTokens.toLocaleString()}\n`),
    plainText(`  最大 token:  ${stats.maxTokens.toLocaleString()}\n`),
    plainText(`  使用率:      ${usagePercent.toFixed(1)}%\n\n`),
    styledText("费用:\n", "bold yellow"),
    plainText(`  估算费用:    $${stats.estimatedCost.toFixed(4)}\n`),
  ]

  return makePanel(assembleText(...parts), {
    title: "Stats",
    borderStyle: "cyan",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// show_config (对应 Python _slash.show_config)
// ---------------------------------------------------------------------------

/** 配置摘要 (用于 /config 显示, 字段与 Python Config 对齐) */
export interface ConfigSummary {
  readonly provider: string
  readonly model: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly maxTokens: number
  readonly temperature: number
  readonly thinkingEnabled: boolean
  readonly workspaceRoot: string
  readonly allowedDirs: ReadonlyArray<string>
  readonly requireApprovalFor: ReadonlyArray<string>
  readonly autoApproveRead: boolean
  readonly commandWhitelistMode: string
  readonly contextMaxTokens: number
  readonly compressionThreshold: number
  readonly criticalThreshold: number
  readonly preserveRecentTurns: number
  readonly compressionStrategy: string
  readonly saveFullHistory: boolean
  readonly theme: string
  readonly showTokenUsage: boolean
  readonly showCostEstimate: boolean
  readonly showToolCalls: boolean
  readonly showThinking: boolean
  readonly maxDiffLines: number
}

/**
 * 构建配置面板 (/config 命令)。
 * 对应 Python codepilot/ui/_slash.py:show_config。
 */
export function buildConfigPanel(config: ConfigSummary): RichPanel {
  const parts: RichText[] = [
    styledText("=== 当前配置 ===\n\n", "bold cyan"),
    styledText("Provider:\n", "bold yellow"),
    plainText(`  provider: ${config.provider}\n`),
    plainText(`  model:    ${config.model}\n`),
    plainText(`  base_url: ${config.baseUrl}\n`),
    plainText(`  api_key:  ${maskApiKey(config.apiKey)}\n`),
    plainText(`  max_tokens: ${config.maxTokens}\n`),
    plainText(`  temperature: ${config.temperature}\n`),
    plainText(`  thinking: enabled=${config.thinkingEnabled}\n\n`),
    styledText("Security:\n", "bold yellow"),
    plainText(`  workspace_root: ${config.workspaceRoot}\n`),
    plainText(`  allowed_dirs:   ${JSON.stringify(config.allowedDirs)}\n`),
    plainText(
      `  require_approval_for: ${JSON.stringify(config.requireApprovalFor)}\n`,
    ),
    plainText(`  auto_approve_read: ${config.autoApproveRead}\n`),
    plainText(
      `  command_whitelist_mode: ${config.commandWhitelistMode}\n\n`,
    ),
    styledText("Context:\n", "bold yellow"),
    plainText(`  max_tokens:            ${config.contextMaxTokens}\n`),
    plainText(
      `  compression_threshold: ${config.compressionThreshold}\n`,
    ),
    plainText(
      `  critical_threshold:    ${config.criticalThreshold}\n`,
    ),
    plainText(
      `  preserve_recent_turns: ${config.preserveRecentTurns}\n`,
    ),
    plainText(
      `  compression_strategy:  ${config.compressionStrategy}\n`,
    ),
    plainText(
      `  save_full_history:     ${config.saveFullHistory}\n\n`,
    ),
    styledText("UI:\n", "bold yellow"),
    plainText(`  theme:            ${config.theme}\n`),
    plainText(`  show_token_usage: ${config.showTokenUsage}\n`),
    plainText(`  show_cost_estimate: ${config.showCostEstimate}\n`),
    plainText(`  show_tool_calls:  ${config.showToolCalls}\n`),
    plainText(`  show_thinking:    ${config.showThinking}\n`),
    plainText(`  max_diff_lines:   ${config.maxDiffLines}\n`),
  ]

  return makePanel(assembleText(...parts), {
    title: "Config",
    borderStyle: "cyan",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// show_history (对应 Python _slash.show_history)
// ---------------------------------------------------------------------------

/** 简化的消息结构 (对应 Python Message) */
export interface MessageSummary {
  readonly role: string
  readonly content: string | ReadonlyArray<unknown> | Readonly<Record<string, unknown>>
}

/**
 * 构建对话历史概要面板 (/history 命令)。
 * 对应 Python codepilot/ui/_slash.py:show_history。
 */
export function buildHistoryPanel(
  messages: ReadonlyArray<MessageSummary>,
): RichPanel {
  if (messages.length === 0) {
    return makePanel(styledText("(无对话历史)", "dim italic"), {
      title: "History",
      borderStyle: "cyan",
      padding: { vertical: 0, horizontal: 1 },
    })
  }

  const parts: RichText[] = [
    styledText(
      `=== 对话历史 (${messages.length} 条消息) ===\n\n`,
      "bold cyan",
    ),
  ]

  messages.forEach((msg, i) => {
    const role = msg.role
    let text: string
    if (typeof msg.content === "string") {
      text = msg.content
    } else if (Array.isArray(msg.content)) {
      const segs: string[] = []
      for (const block of msg.content) {
        if (typeof block === "string") {
          segs.push(block)
        } else if (block && typeof block === "object" && "type" in block) {
          const b = block as { type: string; text?: string; name?: string }
          if (b.type === "text") segs.push(b.text ?? "")
          else if (b.type === "tool_use") segs.push(`[tool_use: ${b.name ?? ""}]`)
          else if (b.type === "tool_result") segs.push("[tool_result]")
          else segs.push(`[${b.type}]`)
        }
      }
      text = segs.join(" ")
    } else if (msg.content && typeof msg.content === "object") {
      try {
        text = JSON.stringify(msg.content).slice(0, 200)
      } catch {
        text = String(msg.content)
      }
    } else {
      text = String(msg.content)
    }

    if (text.length > 100) text = text.slice(0, 97) + "..."

    let roleStyle: string = "cyan"
    if (role === "user") roleStyle = "bold cyan"
    else if (role === "assistant") roleStyle = "bold green"
    else if (role === "tool") roleStyle = "yellow"
    else if (role === "system") roleStyle = "dim"

    parts.push(styledText(`${i + 1}. [${role}] `, roleStyle))
    parts.push(plainText(text))
    if (i < messages.length - 1) parts.push(plainText("\n"))
  })

  return makePanel(assembleText(...parts), {
    title: "History",
    borderStyle: "cyan",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// show_help (对应 Python _slash.show_help)
// ---------------------------------------------------------------------------

/** 帮助命令条目 */
export interface HelpEntry {
  readonly command: string
  readonly description: string
}

/** 默认帮助命令列表 (与 Python _slash.show_help 内 commands 列表一致) */
export const DEFAULT_HELP_ENTRIES: ReadonlyArray<HelpEntry> = [
  { command: "/help", description: "显示此帮助信息" },
  { command: "/config", description: "显示当前配置" },
  { command: "/stats", description: "显示详细统计（token、工具调用、费用）" },
  { command: "/clear", description: "清空对话历史" },
  { command: "/compact", description: "手动触发上下文压缩" },
  { command: "/history", description: "显示对话历史概要" },
  { command: "/model <name>", description: "切换模型" },
  { command: "/provider <p>", description: "切换 provider（见 /providers）" },
  { command: "/providers", description: "显示所有已配置的 provider" },
  { command: "/approve", description: "切换自动批准模式（YOLO 模式）" },
  { command: "/undo", description: "撤销最近的文件操作（可连续执行多步）" },
  { command: "/rollback <N>", description: "回退到第 N 轮对话" },
  { command: "/plan", description: "显示当前执行计划" },
  { command: "/code", description: "切换到编码模式（全部工具可用）" },
  { command: "/ask", description: "切换到问答模式（仅只读）" },
  { command: "/mode [code|ask|plan]", description: "切换 Agent 模式" },
  { command: "/sessions", description: "显示最近 10 个会话" },
  { command: "/export [md|json]", description: "导出当前会话到文件" },
  { command: "/debug [on|off|context|tools]", description: "调试模式控制" },
  { command: "/cost", description: "显示本次会话费用估算" },
  { command: "/quit 或 /exit", description: "退出" },
]

/**
 * 构建帮助面板 (/help 命令)。
 * 对应 Python codepilot/ui/_slash.py:show_help。
 */
export function buildHelpPanel(
  entries: ReadonlyArray<HelpEntry> = DEFAULT_HELP_ENTRIES,
): RichPanel {
  const parts: RichText[] = [styledText("=== 可用命令 ===\n\n", "bold cyan")]
  for (const e of entries) {
    parts.push(styledText(`  ${e.command.padEnd(20)}`, "bold yellow"))
    parts.push(plainText(` ${e.description}\n`))
  }

  return makePanel(assembleText(...parts), {
    title: "Help",
    borderStyle: "cyan",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// show_sessions (对应 Python _slash.show_sessions)
// ---------------------------------------------------------------------------

/** 会话摘要 (对应 Python /sessions 显示的 record) */
export interface SessionSummary {
  readonly sessionId: string
  readonly startTime: string
  readonly messages: ReadonlyArray<{ role: string }>
  readonly tokenUsage: Readonly<Record<string, number>>
}

/**
 * 构建会话列表面板 (/sessions 命令)。
 * 对应 Python codepilot/ui/_slash.py:show_sessions。
 */
export function buildSessionsPanel(
  sessions: ReadonlyArray<SessionSummary>,
): RichPanel {
  if (sessions.length === 0) {
    return makePanel(styledText("(无历史会话)", "dim italic"), {
      title: "Sessions",
      borderStyle: "cyan",
      padding: { vertical: 0, horizontal: 1 },
    })
  }

  const parts: RichText[] = [
    styledText(
      `=== 最近 ${sessions.length} 个会话 ===\n\n`,
      "bold cyan",
    ),
    styledText(
      `${"#".padEnd(4)} ${"Session ID".padEnd(24)} ${"时间".padEnd(26)} ${"轮次".padEnd(6)} Token\n`,
      "bold yellow",
    ),
  ]

  sessions.forEach((record, i) => {
    const sessionId = record.sessionId ?? ""
    const startTime = (record.startTime ?? "").slice(0, 19)
    const turns = record.messages.filter((m) => m.role === "user").length
    const totalTokens = record.tokenUsage?.total ?? 0
    parts.push(
      plainText(
        `${String(i + 1).padEnd(4)} ${sessionId.padEnd(24)} ${startTime.padEnd(26)} ${String(turns).padEnd(6)} ${totalTokens}\n`,
      ),
    )
  })

  return makePanel(assembleText(...parts), {
    title: "Sessions",
    borderStyle: "cyan",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// SlashCommandService Effect Service
// ---------------------------------------------------------------------------

/**
 * Slash 命令渲染 Service。
 * 对应 Python codepilot/ui/_slash.py 的 5 个 show_* 函数。
 *
 * 所有方法接收 RichConsole 参数, 直接打印到终端 (Python 行为一致)。
 * 内部使用 build*Panel 纯函数构建 Panel, 然后调用 console.print。
 */
export class SlashCommandService extends Context.Tag("SlashCommandService")<
  SlashCommandService,
  {
    readonly showStats: (
      stats: TokenUsageDisplay,
      console_: RichConsole,
    ) => Effect.Effect<void, LegacyUiError>
    readonly showConfig: (
      config: ConfigSummary,
      console_: RichConsole,
    ) => Effect.Effect<void, LegacyUiError>
    readonly showHistory: (
      messages: ReadonlyArray<MessageSummary>,
      console_: RichConsole,
    ) => Effect.Effect<void, LegacyUiError>
    readonly showHelp: (
      console_: RichConsole,
    ) => Effect.Effect<void, LegacyUiError>
    readonly showSessions: (
      sessions: ReadonlyArray<SessionSummary>,
      console_: RichConsole,
    ) => Effect.Effect<void, LegacyUiError>
  }
>() {}

/**
 * SlashCommandLive 默认实现。
 * 基于 build*Panel 纯函数 + console.print 完成渲染。
 */
export const SlashCommandLive = Layer.succeed(
  SlashCommandService,
  SlashCommandService.of({
    showStats: (stats, console_) =>
      Effect.sync(() => {
        console_.print(buildStatsPanel(stats))
      }),

    showConfig: (config, console_) =>
      Effect.sync(() => {
        console_.print(buildConfigPanel(config))
      }),

    showHistory: (messages, console_) =>
      Effect.sync(() => {
        console_.print(buildHistoryPanel(messages))
      }),

    showHelp: (console_) =>
      Effect.sync(() => {
        console_.print(buildHelpPanel())
      }),

    showSessions: (sessions, console_) =>
      Effect.sync(() => {
        console_.print(buildSessionsPanel(sessions))
      }),
  }),
)
