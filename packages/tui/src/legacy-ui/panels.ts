// Legacy UI 面板构建纯函数 (对应 Python: codepilot/ui/_panels.py)
// 全盘 Effect-TS (ADR-024): 纯函数, 不引入 IO 副作用
// 用途: 面板构建接口骨架 (实际渲染归 Phase 4)
//
// 设计原则:
// - 全部为纯函数 (无 Effect 包装, 无 IO), 输入 → 输出 RichPanel
// - 与 Python _panels.py 1:1 对应 (函数签名 + 行为)
// - 不实际调用 console.print (由 DisplayManager 调用 RichConsole.print)
// - 行截断逻辑与 Python 一致 (max_lines 截断 + "... [N more lines omitted]" 提示)

import {
  makePanel,
  plainText,
  styledText,
  assembleText,
  type RichPanel,
  type RichText,
} from "./types"

// ---------------------------------------------------------------------------
// format_arguments (对应 Python _panels.format_arguments)
// ---------------------------------------------------------------------------

/**
 * 将工具参数字典格式化为紧凑字符串。
 * 对应 Python codepilot/ui/_panels.py:format_arguments。
 *
 * 规则:
 * - 空 dict → ""
 * - string: 长度 ≤ 80 → key="value"; 超过 → key="value[:77]..."
 * - int/float/bool: key=value
 * - null: key=None
 * - 其他 (dict/list): JSON 序列化, 长度 > 100 截断为 [:97] + "..."
 * - 多个参数用 ", " 连接
 */
export function formatArguments(
  args: Readonly<Record<string, unknown>>,
): string {
  if (!args || Object.keys(args).length === 0) return ""

  const parts: string[] = []
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string") {
      const display = value.length <= 80 ? value : value.slice(0, 77) + "..."
      parts.push(`${key}="${display}"`)
    } else if (typeof value === "number" || typeof value === "boolean") {
      parts.push(`${key}=${value}`)
    } else if (value === null || value === undefined) {
      parts.push(`${key}=None`)
    } else {
      let jsonStr: string
      try {
        jsonStr = JSON.stringify(value)
      } catch {
        jsonStr = String(value)
      }
      if (jsonStr.length > 100) {
        jsonStr = jsonStr.slice(0, 97) + "..."
      }
      parts.push(`${key}=${jsonStr}`)
    }
  }
  return parts.join(", ")
}

// ---------------------------------------------------------------------------
// mask_api_key (对应 Python _panels.mask_api_key)
// ---------------------------------------------------------------------------

/**
 * 掩码 API Key, 仅显示后 4 位。
 * 对应 Python codepilot/ui/_panels.py:mask_api_key。
 *
 * 规则:
 * - 空 → "(未设置)"
 * - 长度 ≤ 4 → "****"
 * - 否则 → "***" + 末 4 位
 */
export function maskApiKey(apiKey: string): string {
  if (!apiKey) return "(未设置)"
  if (apiKey.length <= 4) return "****"
  return "***" + apiKey.slice(-4)
}

// ---------------------------------------------------------------------------
// build_tool_call_panel (对应 Python _panels.build_tool_call_panel)
// ---------------------------------------------------------------------------

/**
 * 构建工具调用面板。
 * 对应 Python _panels.build_tool_call_panel。
 *
 * 边框: yellow, 标题: "工具调用", 内容: 🔧 name(args_str)
 */
export function buildToolCallPanel(
  name: string,
  args: Readonly<Record<string, unknown>>,
): RichPanel {
  const argsStr = formatArguments(args)
  const parts: RichText[] = [styledText(`🔧 ${name}`, "bold yellow")]
  if (argsStr) {
    parts.push(styledText(`(${argsStr})`, "yellow"))
  }
  return makePanel(assembleText(...parts), {
    title: "工具调用",
    borderStyle: "yellow",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// build_tool_result_panel (对应 Python _panels.build_tool_result_panel)
// ---------------------------------------------------------------------------

/**
 * 构建工具结果面板。
 * 对应 Python _panels.build_tool_result_panel。
 *
 * 边框: success ? blue : red, 标题: "工具结果"
 * 内容: {✅|❌} {name} 结果:\n{result_lines}
 * 超过 max_lines 截断, 末尾追加 "... [N more lines omitted]"
 */
export function buildToolResultPanel(
  name: string,
  result: string,
  success: boolean,
  maxLines: number,
): RichPanel {
  const lines = result.split(/\r?\n/)
  const truncated = lines.length > maxLines
  const visibleLines = lines.slice(0, maxLines)

  const statusIcon = success ? "✅" : "❌"
  const statusStyle = success ? "green" : "red"
  const parts: RichText[] = [
    styledText(`${statusIcon} ${name} 结果:\n`, `bold ${statusStyle}`),
  ]

  const lineParts: string[] = []
  visibleLines.forEach((line, i) => {
    lineParts.push(line)
    if (i < visibleLines.length - 1) lineParts.push("\n")
  })
  parts.push(plainText(lineParts.join("")))

  if (truncated) {
    const omitted = lines.length - maxLines
    parts.push(plainText("\n"))
    parts.push(styledText(`... [${omitted} more lines omitted]`, "dim italic"))
  }

  return makePanel(assembleText(...parts), {
    title: "工具结果",
    borderStyle: success ? "blue" : "red",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// build_error_panel (对应 Python _panels.build_error_panel)
// ---------------------------------------------------------------------------

/** 构建错误面板。对应 Python _panels.build_error_panel。 */
export function buildErrorPanel(error: string): RichPanel {
  return makePanel(styledText(`❌ ${error}`, "bold red"), {
    title: "Error",
    borderStyle: "red",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// build_security_block_panel (对应 Python _panels.build_security_block_panel)
// ---------------------------------------------------------------------------

/**
 * 构建安全拒绝面板。
 * 对应 Python _panels.build_security_block_panel。
 *
 * 内容: 🛑 \n Operation: {operation}\n Reason: {reason}
 */
export function buildSecurityBlockPanel(
  operation: string,
  reason: string,
): RichPanel {
  const parts: RichText[] = [
    styledText("🛑 ", "bold red"),
    styledText(`Operation: ${operation}\n`, "bold"),
    styledText(`Reason:    ${reason}`, "red"),
  ]
  return makePanel(assembleText(...parts), {
    title: "🛑 SECURITY BLOCK",
    borderStyle: "red",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// build_compression_panel (对应 Python _panels.build_compression_panel)
// ---------------------------------------------------------------------------

/**
 * 构建上下文压缩通知面板。
 * 对应 Python _panels.build_compression_panel。
 *
 * 内容:
 *   Strategy:   {strategy}
 *   Compressed: {messages_compressed} messages
 *   Before:     {before:,} tokens
 *   After:      {after:,} tokens ({reduction:.1f}% reduction)
 */
export function buildCompressionPanel(stats: {
  beforeTokens: number
  afterTokens: number
  strategy: string
  messagesCompressed: number
}): RichPanel {
  const before = stats.beforeTokens ?? 0
  const after = stats.afterTokens ?? 0
  const strategy = stats.strategy ?? "unknown"
  const messagesCompressed = stats.messagesCompressed ?? 0

  const reduction = before > 0 ? (1 - after / before) * 100 : 0

  const parts: RichText[] = [
    styledText(`Strategy:   ${strategy}\n`, "cyan"),
    styledText(`Compressed: ${messagesCompressed} messages\n`, "cyan"),
    styledText(
      `Before:     ${before.toLocaleString()} tokens\n`,
      "yellow",
    ),
    styledText(
      `After:      ${after.toLocaleString()} tokens `,
      "green",
    ),
    styledText(`(${reduction.toFixed(1)}% reduction)`, "bold green"),
  ]

  return makePanel(assembleText(...parts), {
    title: "📦 Context Compression",
    borderStyle: "magenta",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// build_user_input_panel (对应 Python _panels.build_user_input_panel)
// ---------------------------------------------------------------------------

/** 构建用户输入面板。对应 Python _panels.build_user_input_panel。 */
export function buildUserInputPanel(text: string): RichPanel {
  return makePanel(styledText(`You › ${text}`, "cyan"), {
    title: "用户输入",
    borderStyle: "cyan",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// build_token_usage_panel (对应 Python display.py _print_usage_panel)
// ---------------------------------------------------------------------------

/**
 * 构建 token 用量面板。
 * 对应 Python display.py:_print_usage_panel 中构造的 Panel。
 *
 * 内容:
 *   Input: {cumulativeInput:,} | Output: {cumulativeOutput:,} | Total: {cumulativeTotal:,}
 *   Context: {contextTokens:,} / {maxTokens:,} ({usagePercent:.1f}%) | Est. Cost: ${cost:.4f}
 */
export function buildTokenUsagePanel(display: {
  cumulativeInput: number
  cumulativeOutput: number
  contextTokens: number
  maxTokens: number
  utilization: number
  estimatedCost: number
  showCostEstimate: boolean
}): RichPanel {
  const cumulativeTotal = display.cumulativeInput + display.cumulativeOutput
  const usagePercent = display.utilization * 100

  const parts: RichText[] = [
    styledText(
      `   Input: ${display.cumulativeInput.toLocaleString()} | ` +
        `Output: ${display.cumulativeOutput.toLocaleString()} | ` +
        `Total: ${cumulativeTotal.toLocaleString()}\n`,
      "bold",
    ),
  ]

  if (display.maxTokens > 0) {
    parts.push(
      styledText(
        `   Context: ${display.contextTokens.toLocaleString()} / ${display.maxTokens.toLocaleString()} ` +
          `(${usagePercent.toFixed(1)}%)`,
        "cyan",
      ),
    )
  } else {
    parts.push(
      styledText(
        `   Context: ${display.contextTokens.toLocaleString()}`,
        "cyan",
      ),
    )
  }

  if (display.showCostEstimate) {
    parts.push(
      styledText(` | Est. Cost: $${display.estimatedCost.toFixed(4)}`, "green"),
    )
  }

  return makePanel(assembleText(...parts), {
    title: "Token Usage",
    borderStyle: "dim",
    padding: { vertical: 0, horizontal: 1 },
  })
}
