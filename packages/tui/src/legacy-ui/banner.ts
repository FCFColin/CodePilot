// Legacy UI Banner 渲染纯函数 (对应 Python: codepilot/ui/banner.py)
// 全盘 Effect-TS (ADR-024): 纯函数, 不引入 IO 副作用
// 用途: Banner 渲染接口骨架 (实际渲染归 Phase 4)
//
// 设计原则:
// - 全部为纯函数, 输入 BannerInfo → 输出 RichPanel
// - 与 Python banner.py 1:1 对应
// - ASCII art + 版本号 + Provider/Workspace/Security/Context 信息 + slash 命令列表
// - 主题色 monokai 风格 (绿色/青色为主)

import {
  assembleText,
  DEFAULT_BANNER_ASCII,
  DEFAULT_SLASH_COMMANDS,
  makePanel,
  plainText,
  styledText,
  type BannerInfo,
  type RichPanel,
  type RichText,
} from "./types"

// ---------------------------------------------------------------------------
// _get_provider_display (对应 Python banner.py _get_provider_display)
// ---------------------------------------------------------------------------

/** 常见 provider 名称映射 (与 Python banner.py _display_names 一致) */
const PROVIDER_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  xunfei: "Xunfei",
  deepseek: "DeepSeek",
  anthropic: "Anthropic",
  openai: "OpenAI",
}

/**
 * 获取 Provider 显示文本 (如 "DeepSeek (deepseek-chat)")。
 * 对应 Python codepilot/ui/banner.py:_get_provider_display。
 */
export function getProviderDisplay(
  provider: string,
  model: string,
): string {
  const displayName =
    PROVIDER_DISPLAY_NAMES[provider] ??
    (provider.charAt(0).toUpperCase() + provider.slice(1))
  return `${displayName} (${model})`
}

// ---------------------------------------------------------------------------
// _get_security_display (对应 Python banner.py _get_security_display)
// ---------------------------------------------------------------------------

/**
 * 获取安全状态显示文本。
 * 对应 Python codepilot/ui/banner.py:_get_security_display。
 *
 * 规则:
 * - Sandbox 始终为 ON
 * - Approval: requireApprovalFor 为空 → OFF (YOLO 模式), 否则 ON
 */
export function getSecurityDisplay(
  requireApprovalFor: ReadonlyArray<string>,
): string {
  const sandboxStatus = "ON"
  const approvalStatus = requireApprovalFor.length > 0 ? "ON" : "OFF"
  return `Sandbox ${sandboxStatus} | Approval ${approvalStatus}`
}

// ---------------------------------------------------------------------------
// _get_context_display (对应 Python banner.py _get_context_display)
// ---------------------------------------------------------------------------

/**
 * 获取上下文配置显示文本 (如 "120K tokens max | Auto-compress at 70%")。
 * 对应 Python codepilot/ui/banner.py:_get_context_display。
 */
export function getContextDisplay(
  maxTokens: number,
  compressionThreshold: number,
): string {
  const maxTokensK = Math.floor(maxTokens / 1000)
  const compressPct = Math.floor(compressionThreshold * 100)
  return `${maxTokensK}K tokens max | Auto-compress at ${compressPct}%`
}

// ---------------------------------------------------------------------------
// show_banner (对应 Python banner.py show_banner)
// ---------------------------------------------------------------------------

/**
 * 构建启动 banner Panel。
 * 对应 Python codepilot/ui/banner.py:show_banner。
 *
 * 内容:
 * - ASCII art (青色)
 * - 版本标题 (绿色加粗)
 * - Provider / Workspace / Security / Context 信息 (绿色)
 * - slash 命令列表 (黄色)
 *
 * @param info BannerInfo 数据
 * @returns RichPanel (边框 green, padding (1, 2), 内容居中)
 */
export function buildBanner(info: BannerInfo): RichPanel {
  const lines: RichText[] = []

  // ASCII art (青色)
  lines.push(styledText(info.asciiArt.trimEnd(), "cyan"))
  lines.push(plainText(""))

  // 版本标题行 (绿色加粗)
  lines.push(styledText(`AI Coding Agent CLI v${info.version}`, "bold green"))
  lines.push(plainText(""))

  // Provider 信息
  lines.push(styledText(`Provider:  ${info.providerDisplay}`, "green"))
  // Workspace 路径
  lines.push(styledText(`Workspace: ${info.workspaceRoot}`, "green"))
  // 安全状态
  lines.push(styledText(`Security:  ${info.securityDisplay}`, "green"))
  // 上下文配置
  lines.push(styledText(`Context:   ${info.contextDisplay}`, "green"))
  lines.push(plainText(""))

  // slash 命令列表
  lines.push(styledText("Commands:", "yellow"))
  lines.push(styledText(`  ${info.slashCommands}`, "yellow"))

  // 拼接 (每行间加 \n)
  const parts: RichText[] = []
  lines.forEach((line, i) => {
    parts.push(line)
    if (i < lines.length - 1) {
      parts.push(plainText("\n"))
    }
  })

  return makePanel(assembleText(...parts), {
    borderStyle: "green",
    padding: { vertical: 1, horizontal: 2 },
    align: "center",
  })
}

/**
 * 便捷入口: 从配置字段构建 banner。
 * 等价 Python show_banner(config, console) 中的 Panel 构建逻辑 (不含 console.print)。
 */
export function showBanner(config: {
  version: string
  provider: string
  model: string
  workspaceRoot: string
  requireApprovalFor: ReadonlyArray<string>
  maxTokens: number
  compressionThreshold: number
}): RichPanel {
  return buildBanner({
    version: config.version,
    providerDisplay: getProviderDisplay(config.provider, config.model),
    workspaceRoot: config.workspaceRoot,
    securityDisplay: getSecurityDisplay(config.requireApprovalFor),
    contextDisplay: getContextDisplay(
      config.maxTokens,
      config.compressionThreshold,
    ),
    asciiArt: DEFAULT_BANNER_ASCII,
    slashCommands: DEFAULT_SLASH_COMMANDS,
  })
}
