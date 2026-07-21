// Legacy UI 模块类型定义
// 对应 Python: codepilot/ui/ 全部 7 个 .py 文件的类型定义部分
// 全盘 Effect-TS (ADR-024): 错误用 Schema.TaggedErrorClass, 数据用 readonly interface
// 用途: Python Rich/prompt_toolkit 实现的 TS 等价类型骨架 (实际组件迁移归 Phase 4)
//
// 设计原则:
// - 本模块仅定义"类型契约" + "纯函数实现", 不引入实际渲染依赖 (@opentui/solid)
// - 实际组件渲染 (SolidJS <Panel>/<text>/<diff>) 归 Phase 4 (T4.3 Rich→OpenTUI)
// - 当前类型对齐 Python rich.panel.Panel / rich.text.Text / rich.live.Live 的语义
//   - Panel: 边框 + 标题 + 内容 + padding
//   - Text: 富文本片段 (可拼装 + 风格)
//   - Live: 实时刷新句柄
// - 错误类型用 Schema.TaggedErrorClass (ADR-024 全盘 Effect-TS)

import { Schema, Effect } from 'effect';

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

export class LegacyUiError extends Schema.TaggedError<LegacyUiError>()('LegacyUiError', {
  message: Schema.String,
}) {
  constructor(message: string) {
    super({ message });
  }
}

// ---------------------------------------------------------------------------
// Rich 样式相关类型 (对应 Python rich.style.Style 字符串)
// ---------------------------------------------------------------------------

/** Rich 样式字符串字面量 (与 Python rich style="bold yellow" 等价) */
export type RichStyle =
  | 'default'
  | 'bold'
  | 'dim'
  | 'italic'
  | 'underline'
  | 'blink'
  | 'reverse'
  | 'hidden'
  | 'strikethrough'
  | 'bold cyan'
  | 'bold green'
  | 'bold yellow'
  | 'bold red'
  | 'bold magenta'
  | 'dim italic'
  | 'green'
  | 'yellow'
  | 'red'
  | 'cyan'
  | 'magenta'
  | 'blue'
  | 'white'
  | (string & {}); // 允许任意组合字符串 (运行时校验由渲染器负责)

/** Rich 边框样式字面量 (与 Python Panel(border_style=...) 一致) */
export type RichBorderStyle = RichStyle;

/** Rich 对齐方式 (对应 Python rich.align.Align 的 align 参数) */
export type RichAlign = 'left' | 'center' | 'right';

/** Rich padding (对应 Python Panel(padding=(vertical, horizontal))) */
export interface RichPadding {
  readonly vertical: number;
  readonly horizontal: number;
}

// ---------------------------------------------------------------------------
// Rich Text 相关类型 (对应 Python rich.text.Text)
// ---------------------------------------------------------------------------

/** 单个文本片段 (style + text, 对应 Python rich.text.Text 的 parts 元素) */
export interface TextPart {
  readonly text: string;
  readonly style?: RichStyle;
}

/**
 * 富文本 (对应 Python rich.text.Text)。
 * 由多个 TextPart 拼接而成 (Python 端用 Text.assemble(*parts))。
 */
export interface RichText {
  readonly parts: ReadonlyArray<TextPart>;
}

/** 创建纯文本 RichText (无样式) */
export function plainText(text: string): RichText {
  return { parts: [{ text }] };
}

/** 创建带样式的 RichText (单段) */
export function styledText(text: string, style: RichStyle): RichText {
  return { parts: [{ text, style }] };
}

/** 拼接多个 RichText (对应 Python Text.assemble(*parts)) */
export function assembleText(...texts: ReadonlyArray<RichText>): RichText {
  const parts: TextPart[] = [];
  for (const t of texts) {
    parts.push(...t.parts);
  }
  return { parts };
}

// ---------------------------------------------------------------------------
// Rich Panel 相关类型 (对应 Python rich.panel.Panel)
// ---------------------------------------------------------------------------

/** Panel 标题位置 (对应 Python Panel(title_align=...)) */
export type PanelTitleAlign = 'left' | 'center' | 'right';

/** Panel 内容类型: RichText 或纯字符串 */
export type PanelContent = RichText | string;

/** Rich Panel (对应 Python rich.panel.Panel) */
export interface RichPanel {
  /** 内容 (RichText 或纯字符串) */
  readonly content: PanelContent;
  /** 标题 (可选) */
  readonly title?: string;
  /** 标题位置 (默认 left) */
  readonly titleAlign?: PanelTitleAlign;
  /** 边框样式 (如 "green" / "red") */
  readonly borderStyle?: RichBorderStyle;
  /** 内边距 (vertical, horizontal) */
  readonly padding?: RichPadding;
  /** 内容对齐方式 (默认 left) */
  readonly align?: RichAlign;
  /** 副标题 (可选) */
  readonly subtitle?: string;
}

/** 创建 Panel (便捷构造器) */
export function makePanel(
  content: PanelContent,
  options: {
    title?: string;
    titleAlign?: PanelTitleAlign;
    borderStyle?: RichBorderStyle;
    padding?: RichPadding;
    align?: RichAlign;
    subtitle?: string;
  } = {},
): RichPanel {
  return { content, ...options };
}

// ---------------------------------------------------------------------------
// Console 相关类型 (对应 Python rich.console.Console)
// ---------------------------------------------------------------------------

/**
 * Rich Console 接口 (对应 Python rich.console.Console 的 print 方法)。
 * 本接口为类型契约, 实际渲染实现归 Phase 4 (基于 @opentui/solid)。
 */
export interface RichConsole {
  /** 是否为 TTY 终端 (Python Console.is_terminal) */
  readonly isTerminal: boolean;
  /** 输出 Panel / Text / 字符串到终端 */
  readonly print: (content: RichPanel | RichText | string) => void;
  /** 输出换行 */
  readonly println: () => void;
}

/** 创建一个内存式 RichConsole (仅用于测试, 不实际渲染到终端) */
export function makeMemoryConsole(): {
  console: RichConsole;
  outputs: () => ReadonlyArray<RichPanel | RichText | string>;
} {
  const buffer: Array<RichPanel | RichText | string> = [];
  return {
    console: {
      isTerminal: false,
      print: (content) => {
        buffer.push(content);
      },
      println: () => {
        buffer.push('');
      },
    },
    outputs: () => [...buffer],
  };
}

// ---------------------------------------------------------------------------
// Live 相关类型 (对应 Python rich.live.Live)
// ---------------------------------------------------------------------------

/**
 * Rich Live 接口 (对应 Python rich.live.Live 的 start/stop/update)。
 * 本接口为类型契约, 实际实时刷新实现归 Phase 4 (基于 SolidJS signal + OpenTUI render)。
 */
export interface RichLive {
  /** 启动实时显示 (Python Live.start) */
  readonly start: () => void;
  /** 更新显示内容 (Python Live.update) */
  readonly update: (panel: RichPanel) => void;
  /** 停止实时显示 (Python Live.stop) */
  readonly stop: () => void;
}

/** Live 刷新频率 (Python Live(refresh_per_second=15)) */
export const DEFAULT_REFRESH_PER_SECOND = 15;

// ---------------------------------------------------------------------------
// Diff 相关类型 (对应 Python diff_view.py)
// ---------------------------------------------------------------------------

/** Diff 行类型 (按行首前缀分类, 对应 Python _colorize_diff_line) */
export type DiffLineType =
  | 'added' // "+xxx" (非 "+++")
  | 'removed' // "-xxx" (非 "---")
  | 'hunk' // "@@ ..."
  | 'fileHeader' // "+++ / ---"
  | 'context'; // " xxx" 或其他

/** Diff 行 (含类型 + 原文 + 对应样式) */
export interface DiffLine {
  readonly type: DiffLineType;
  readonly text: string;
  readonly style: RichStyle;
}

/** Diff 行类型 → Rich 样式映射 (对应 Python _colorize_diff_line) */
export const DIFF_LINE_STYLE_MAP: Readonly<Record<DiffLineType, RichStyle>> = {
  added: 'green',
  removed: 'red',
  hunk: 'cyan',
  fileHeader: 'yellow',
  context: 'default',
};

/** 检测 diff 行类型 (对应 Python _colorize_diff_line 的逻辑) */
export function detectDiffLineType(line: string): DiffLineType {
  if (line.startsWith('+++') || line.startsWith('---')) return 'fileHeader';
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'added';
  if (line.startsWith('-')) return 'removed';
  return 'context';
}

/** 将单行 diff 文本转换为 DiffLine (含类型 + 样式) */
export function colorizeDiffLine(line: string): DiffLine {
  const type = detectDiffLineType(line);
  return { type, text: line, style: DIFF_LINE_STYLE_MAP[type] };
}

// ---------------------------------------------------------------------------
// Banner 相关类型 (对应 Python banner.py)
// ---------------------------------------------------------------------------

/** Banner 信息 (Python show_banner 接收 Config 后构造的展示信息) */
export interface BannerInfo {
  /** 版本号 (Python __version__) */
  readonly version: string;
  /** Provider 显示文本 (如 "DeepSeek (deepseek-chat)") */
  readonly providerDisplay: string;
  /** Workspace 路径 */
  readonly workspaceRoot: string;
  /** 安全状态显示 (如 "Sandbox ON | Approval ON") */
  readonly securityDisplay: string;
  /** 上下文配置显示 (如 "120K tokens max | Auto-compress at 70%") */
  readonly contextDisplay: string;
  /** ASCII art (多行字符串) */
  readonly asciiArt: string;
  /** slash 命令列表 (单行字符串) */
  readonly slashCommands: string;
}

/** 默认 ASCII art (与 Python banner.py _BANNER_ASCII 一致) */
export const DEFAULT_BANNER_ASCII = `
   ██████╗ ██████╗ ██████╗ ███████╗██████╗ ██╗██╗
  ██╔════╝██╔═══██╗██╔══██╗██╔════╝██╔══██╗██║██║
  ██║     ██║   ██║██║  ██║█████╗  ██████╔╝██║██║
  ██║     ██║   ██║██║  ██║██╔══╝  ██╔═══╝ ██║██║
  ╚██████╗╚██████╔╝██████╔╝███████╗██║     ██║███████╗
   ╚═════╝ ╚═════╝ ╚═════╝ ╚══════╝╚═╝     ╚═╝╚══════╝
`;

/** 默认 slash 命令列表 (与 Python banner.py _SLASH_COMMANDS 一致) */
export const DEFAULT_SLASH_COMMANDS = '/help  /config  /clear  /stats  /undo  /history  /quit';

// ---------------------------------------------------------------------------
// Token 用量显示 (对应 Python display.py _print_usage_panel)
// ---------------------------------------------------------------------------

/** Token 用量统计 (Python DisplayManager._print_usage_panel 接收的累计统计) */
export interface TokenUsageDisplay {
  /** 累计 input tokens */
  readonly cumulativeInput: number;
  /** 累计 output tokens */
  readonly cumulativeOutput: number;
  /** 当前上下文 token 数 */
  readonly contextTokens: number;
  /** 最大上下文 token 数 */
  readonly maxTokens: number;
  /** 上下文使用率 (0-1) */
  readonly utilization: number;
  /** 估算费用 (USD) */
  readonly estimatedCost: number;
}

// ---------------------------------------------------------------------------
// 压缩通知 (对应 Python display.py on_compression + _panels.build_compression_panel)
// ---------------------------------------------------------------------------

/** 压缩统计 (Python on_compression 接收的 stats 字典) */
export interface CompressionStats {
  readonly beforeTokens: number;
  readonly afterTokens: number;
  readonly strategy: string;
  readonly messagesCompressed: number;
}

// ---------------------------------------------------------------------------
// UICallback 接口 (对应 Python agent.loop.UICallback Protocol)
// ---------------------------------------------------------------------------

/**
 * UI 回调接口 (对应 Python agent.loop.UICallback Protocol)。
 * DisplayManager 实现此接口, AgentLoop 调用此接口完成 UI 交互。
 *
 * 设计: 所有方法返回 Effect.Effect<void, LegacyUiError>, 失败统一封装为 LegacyUiError。
 * (Python 端为 async def, TS 端为 Effect)
 */
export interface UICallback {
  /** 流式输出 assistant 文本增量 (Python on_text_delta) */
  readonly onTextDelta: (text: string) => Effect.Effect<void, LegacyUiError>;
  /** 流式输出思考过程 (Python on_thinking_delta) */
  readonly onThinkingDelta: (text: string) => Effect.Effect<void, LegacyUiError>;
  /** 显示工具调用面板 (Python on_tool_call) */
  readonly onToolCall: (
    name: string,
    arguments_: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<void, LegacyUiError>;
  /** 显示工具结果面板 (Python on_tool_result) */
  readonly onToolResult: (
    name: string,
    result: string,
    success: boolean,
  ) => Effect.Effect<void, LegacyUiError>;
  /** 显示 token 用量 (Python on_usage) */
  readonly onUsage: (
    inputTokens: number,
    outputTokens: number,
  ) => Effect.Effect<void, LegacyUiError>;
  /** 显示错误 (Python on_error) */
  readonly onError: (error: string) => Effect.Effect<void, LegacyUiError>;
  /** 单次 run 调用结束 (Python on_turn_end) */
  readonly onTurnEnd: () => Effect.Effect<void, LegacyUiError>;
}

/**
 * 扩展 UI 回调 (含非 async 方法, 对应 Python DisplayManager 的同步方法)。
 * DisplayManager 同时实现 UICallback + ExtendedUICallback。
 */
export interface ExtendedUICallback extends UICallback {
  /** 显示用户输入面板 (Python on_user_input) */
  readonly onUserInput: (text: string) => Effect.Effect<void, LegacyUiError>;
  /** 显示安全拒绝面板 (Python on_security_block) */
  readonly onSecurityBlock: (
    operation: string,
    reason: string,
  ) => Effect.Effect<void, LegacyUiError>;
  /** 显示上下文压缩通知 (Python on_compression) */
  readonly onCompression: (stats: CompressionStats) => Effect.Effect<void, LegacyUiError>;
}

// ---------------------------------------------------------------------------
// Slash 命令显示接口 (对应 Python _slash.py 的 5 个 show_* 函数)
// ---------------------------------------------------------------------------

/**
 * Slash 命令显示接口 (对应 Python _slash.py)。
 *
 * 所有方法接收 RichConsole 参数, 直接打印到终端 (不返回 Panel)。
 * 与 Python _slash.py 行为一致 (console.print(Panel(...)))。
 */
export interface SlashCommandRenderer {
  /** 显示详细统计 (Python show_stats) */
  readonly showStats: (
    stats: TokenUsageDisplay,
    console_: RichConsole,
  ) => Effect.Effect<void, LegacyUiError>;
  /** 显示当前配置 (Python show_config) */
  readonly showConfig: (console_: RichConsole) => Effect.Effect<void, LegacyUiError>;
  /** 显示对话历史概要 (Python show_history) */
  readonly showHistory: (
    messages: ReadonlyArray<unknown>,
    console_: RichConsole,
  ) => Effect.Effect<void, LegacyUiError>;
  /** 显示帮助信息 (Python show_help) */
  readonly showHelp: (console_: RichConsole) => Effect.Effect<void, LegacyUiError>;
  /** 显示最近会话列表 (Python show_sessions) */
  readonly showSessions: (
    sessions: ReadonlyArray<unknown>,
    console_: RichConsole,
  ) => Effect.Effect<void, LegacyUiError>;
}
