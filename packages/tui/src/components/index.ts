// TUI components — Context Providers + core UI components
export * from './helper';
export * from './context';

// 核心组件 (12 个)
export { App, PROVIDER_COUNT, PROVIDER_NAMES, type AppProps } from './App';
export { ChatPanel, CHAT_STREAM_THROTTLE_MS, type ChatPanelProps } from './ChatPanel';
export { HomePage } from './HomePage';
export {
  MessageList,
  createMessageListController,
  type MessageListProps,
  type MessageListController,
  type ChatMessage,
  type MessageRole,
} from './MessageList';
export {
  InputBar,
  createInputBarController,
  type InputBarProps,
  type InputBarController,
} from './InputBar';
export { StatusBar, createStatusBarController, type StatusBarController } from './StatusBar';
export {
  ToolCallView,
  ToolCallProvider,
  useToolCallController,
  formatArgs,
  createToolCallController,
  type ToolCall,
  type ToolCallController,
  type ToolCallViewProps,
} from './ToolCallView';
export {
  CommandPalette,
  fuzzyMatch,
  fuzzyScore,
  countVisiblePaletteCommands,
  getTotalCommandCount,
  type CommandPaletteProps,
} from './CommandPalette';
export {
  Spinner,
  SPINNER_FRAMES,
  SPINNER_INTERVAL_MS,
  createSpinnerController,
  type SpinnerProps,
  type SpinnerController,
} from './Spinner';
export {
  DiffViewer,
  DIFF_MAX_LINES,
  createDiffViewerController,
  type DiffViewerProps,
  type DiffViewerController,
  type DiffLineRender,
} from './DiffViewer';
export {
  MarkdownRenderer,
  parseMarkdown,
  parseInline,
  type MarkdownRendererProps,
  type MarkdownToken,
  type MarkdownTokenType,
  type InlineSegment,
} from './MarkdownRenderer';

// 输入历史 Provider (文件持久化版, 替代 context.tsx 中的内存骨架)
// Note: PromptInfo 已在 context.tsx 中导出，此处仅导出 HistoryProvider 特有内容
export {
  MAX_HISTORY_ENTRIES,
  parsePromptHistory,
  isDuplicateEntry,
  usePromptHistoryFile,
  PromptHistoryFileProvider,
} from './HistoryProvider';

// 新增组件 (Phase 3 T3.1 MVP): ConfirmDialog / Toast / SessionList
export {
  ConfirmDialog,
  DEFAULT_CONFIRM_OPTIONS,
  type ConfirmChoice,
  type ConfirmDialogProps,
  type ConfirmDialogController,
  createConfirmDialogController,
} from './ConfirmDialog';
export {
  Toast,
  TOAST_DEFAULT_TTL_MS,
  TOAST_MAX_VISIBLE,
  TOAST_VARIANT_ICON,
  createToastController,
  type ToastController,
} from './Toast';
export {
  SessionList,
  SESSION_TITLE_MAX_LENGTH,
  SESSION_LIST_MAX_VISIBLE,
  createSessionListController,
  type SessionEntry,
  type SessionListProps,
  type SessionListController,
} from './SessionList';

// Per-tool UI 组件 (对齐 langcli 的 per-tool 渲染)
export { PerToolView, TOOL_ICONS } from './PerToolViews';
