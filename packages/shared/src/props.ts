/**
 * 会话组件 Prop 接口（对齐 OpenCode session-ui components/）。
 *
 * 定义 Desktop 和 TUI 共享的组件属性契约。
 * 各平台（DOM/OpenTUI）各自实现具体渲染，但遵循相同的 Props 接口。
 *
 * 注意: 已实现组件的 Props 接口定义在各组件模块内:
 * - ToolCallCardProps → ./tool-call-card
 * - MessageListProps → ./message-list
 * - InputBarProps → ./input-bar
 * - FileTreeProps → ./file-tree
 * - DiffViewerProps → ./diff
 * - MarkdownRendererProps → ./markdown/MarkdownRenderer
 * 本文件仅保留尚未实现组件的 Props 契约。
 */

import type { Size, SeverityLevel } from './ui-types';
import type { ChatMessage, ToolCallInfo, SessionSummary, FileChange } from './types';

// ============================================================================
// 消息气泡 Props (尚未实现独立组件)
// ============================================================================

/** 单条消息气泡 Props。 */
export interface MessageBubbleProps {
  readonly message: ChatMessage;
  /** 是否为最后一条消息（影响流式渲染）。 */
  readonly isLast?: boolean;
}

// ============================================================================
// Markdown 渲染器 Props
// ============================================================================
// MarkdownRenderer 的 Props 定义已迁移至 ./markdown/MarkdownRenderer.tsx
// (P1-2: MarkdownRenderer 实现从 desktop 迁移至 session-ui/markdown 模块,
//  原占位接口字段 content/streaming/options 与 desktop 实际实现 text 不一致,
//  现以 markdown/MarkdownRenderer.tsx 的 MarkdownRendererProps 为权威定义。)

// ============================================================================
// ChatPanel Props
// ============================================================================

/** ChatPanel 组件属性（统一 Desktop + TUI ChatPanelProps）。 */
export interface ChatPanelProps {
  /** 会话 ID（route 中提取，若为 home 则为 undefined）。 */
  readonly sessionID?: string;
  /** flush 触发回调（供外部同步状态）。 */
  readonly onFlush?: () => void;
  /** 用户提交输入回调。 */
  readonly onSendMessage?: (text: string) => void;
  /** 中止流式回调。 */
  readonly onAbort?: () => void;
  /** 是否正在流式输出。 */
  readonly isStreaming?: boolean;
}

// ============================================================================
// 会话侧边栏 Props
// ============================================================================

/** SessionSidebar 组件属性。 */
export interface SessionSidebarProps {
  /** 会话列表。 */
  readonly sessions: ReadonlyArray<SessionSummary>;
  /** 当前会话 ID。 */
  readonly currentSessionID?: string;
  /** 选择会话回调。 */
  readonly onSelect: (id: string) => void;
  /** 新建会话回调。 */
  readonly onNewSession?: () => void;
  /** 删除会话回调。 */
  readonly onDeleteSession?: (id: string) => void;
  /** 归档会话回调。 */
  readonly onArchiveSession?: (id: string) => void;
}

// ============================================================================
// 状态栏 Props
// ============================================================================

/** StatusBar 组件属性（对齐 TUI StatusBar）。 */
export interface StatusBarProps {
  /** 当前模型名称。 */
  readonly model?: string;
  /** 当前 Provider。 */
  readonly provider?: string;
  /** Agent 状态。 */
  readonly status?: string;
  /** Token 用量。 */
  readonly tokenUsage?: { input: number; output: number };
  /** 会话消息数。 */
  readonly messageCount?: number;
  /** 当前工作目录。 */
  readonly workdir?: string;
}

// ============================================================================
// Diff 查看器 Props
// ============================================================================
// DiffViewer 的 Props 定义已迁移至 ./diff/DiffViewer.tsx
// (P1-3: DiffViewer DOM 版实现 + 共享 diff 逻辑从 tui 迁移至 session-ui/diff 模块,
//  Props 接口以 ./diff/DiffViewer.tsx 的 DiffViewerProps 为权威定义。)

// ============================================================================
// 命令面板 Props
// ============================================================================

/** CommandPalette 组件属性（对齐 OpenCode command palette）。 */
export interface CommandPaletteProps {
  /** 是否打开。 */
  readonly open: boolean;
  /** 关闭回调。 */
  readonly onClose: () => void;
  /** 命令列表。 */
  readonly commands: ReadonlyArray<CommandEntry>;
  /** 执行命令回调。 */
  readonly onExecute: (command: CommandEntry) => void;
}

/** 命令条目。 */
export interface CommandEntry {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly shortcut?: string;
  readonly icon?: string;
  readonly category?: string;
}
