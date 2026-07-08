// components/index.ts - TUI 组件层入口
// 对应 OpenCode packages/tui/src/index.tsx
//
// 设计:
// - 28 层 Context Provider (context.tsx)
// - 11 核心组件 (App/ChatPanel/MessageList/InputBar/StatusBar/ToolCallView/CommandPalette/HistoryProvider/Spinner/DiffViewer/MarkdownRenderer)
// - 输入历史 Provider (HistoryProvider.tsx, 文件持久化版)
// - 顶层导出方便 App.tsx 引用

// 28 层 Provider + createSimpleContext 工具
export * from "./helper"
export * from "./context"

// 核心组件 (11 个)
export { App, PROVIDER_COUNT, PROVIDER_NAMES, type AppProps } from "./App"
export { ChatPanel, CHAT_STREAM_THROTTLE_MS, type ChatPanelProps } from "./ChatPanel"
export {
  MessageList,
  createMessageListController,
  type MessageListProps,
  type MessageListController,
  type ChatMessage,
  type MessageRole,
} from "./MessageList"
export {
  InputBar,
  createInputBarController,
  type InputBarProps,
  type InputBarController,
} from "./InputBar"
export { StatusBar, createStatusBarController, type StatusBarController } from "./StatusBar"
export {
  ToolCallView,
  ToolCallProvider,
  useToolCallController,
  formatArgs,
  createToolCallController,
  type ToolCall,
  type ToolCallControllerValue,
  type ToolCallController,
  type ToolCallViewProps,
} from "./ToolCallView"
export {
  CommandPalette,
  fuzzyMatch,
  fuzzyScore,
  countVisiblePaletteCommands,
  getTotalCommandCount,
  type CommandPaletteProps,
} from "./CommandPalette"
export {
  Spinner,
  SPINNER_FRAMES,
  SPINNER_INTERVAL_MS,
  createSpinnerController,
  type SpinnerProps,
  type SpinnerController,
} from "./Spinner"
export {
  DiffViewer,
  DIFF_MAX_LINES,
  createDiffViewerController,
  type DiffViewerProps,
  type DiffViewerController,
  type DiffLineRender,
} from "./DiffViewer"
export {
  MarkdownRenderer,
  parseMarkdown,
  parseInline,
  type MarkdownRendererProps,
  type MarkdownToken,
  type MarkdownTokenType,
  type InlineSegment,
} from "./MarkdownRenderer"

// 输入历史 Provider (文件持久化版, 替代 context.tsx 中的内存骨架)
// Note: PromptInfo 已在 context.tsx 中导出，此处仅导出 HistoryProvider 特有内容
export {
  MAX_HISTORY_ENTRIES,
  parsePromptHistory,
  isDuplicateEntry,
  usePromptHistoryFile,
  PromptHistoryFileProvider,
} from "./HistoryProvider"

// 新增组件 (Phase 3 T3.1 MVP): HeaderBar / ConfirmDialog / Toast / SessionList
export {
  HeaderBar,
  HEADER_MAX_WIDTH,
  createHeaderBarController,
  type HeaderBarProps,
  type HeaderBarController,
} from "./HeaderBar"
export {
  ConfirmDialog,
  DEFAULT_CONFIRM_OPTIONS,
  type ConfirmChoice,
  type ConfirmDialogProps,
  type ConfirmDialogController,
  createConfirmDialogController,
} from "./ConfirmDialog"
export {
  Toast,
  TOAST_DEFAULT_TTL_MS,
  TOAST_MAX_VISIBLE,
  TOAST_VARIANT_COLOR,
  TOAST_VARIANT_ICON,
  createToastController,
  type ToastController,
} from "./Toast"
export {
  SessionList,
  SESSION_TITLE_MAX_LENGTH,
  SESSION_LIST_MAX_VISIBLE,
  createSessionListController,
  type SessionEntry,
  type SessionListProps,
  type SessionListController,
} from "./SessionList"

// 新增组件 (T6.1 audit-v2 #44/#91): 补齐 65+ 缺口 (优先核心)
// - Logo: 对应 OpenCode component/logo.tsx
// - StartupLoading: 启动加载动画
// - MessageDialog: 消息对话框 (info/warn/error)
// - InputDialog: 输入对话框
// - PromptAutocomplete: Prompt 自动完成
// - PromptHistoryView: Prompt 历史视图
export {
  Logo,
  LOGO_ASCII,
  LOGO_VERSION,
  LOGO_SUBTITLE,
  LOGO_DEFAULT_COLOR,
  createLogoController,
  type LogoProps,
  type LogoController,
} from "./Logo"
export {
  StartupLoading,
  STARTUP_STAGES,
  STARTUP_STAGE_INTERVAL_MS,
  createStartupLoadingController,
  type StartupLoadingProps,
  type StartupLoadingController,
} from "./StartupLoading"
export {
  MessageDialog,
  MESSAGE_VARIANT_COLOR,
  MESSAGE_VARIANT_ICON,
  MESSAGE_VARIANT_PREFIX,
  createMessageDialogController,
  type MessageDialogVariant,
  type MessageDialogProps,
  type MessageDialogController,
} from "./MessageDialog"
export {
  InputDialog,
  INPUT_DIALOG_MAX_WIDTH,
  INPUT_DIALOG_DEFAULT_PLACEHOLDER,
  createInputDialogController,
  type InputDialogProps,
  type InputDialogController,
} from "./InputDialog"
export {
  PromptAutocomplete,
  AUTOCOMPLETE_MAX_VISIBLE,
  AUTOCOMPLETE_MIN_SCORE,
  scoreCandidate,
  createPromptAutocompleteController,
  type AutocompleteCandidate,
  type PromptAutocompleteProps,
  type PromptAutocompleteController,
} from "./PromptAutocomplete"
export {
  PromptHistoryView,
  HISTORY_VIEW_MAX_VISIBLE,
  HISTORY_ENTRY_MAX_LENGTH,
  truncateHistoryEntry,
  formatHistoryTimestamp,
  searchHistory,
  createPromptHistoryViewController,
  type HistoryEntry,
  type PromptHistoryViewProps,
  type PromptHistoryViewController,
} from "./PromptHistoryView"
