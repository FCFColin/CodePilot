// components/index.ts - TUI 组件层入口
// 对应 OpenCode packages/tui/src/index.tsx
//
// 设计:
// - 28 层 Context Provider (context.tsx)
// - 核心组件 (App, ChatPanel, MessageList, InputBar, StatusBar, ToolCallView, CommandPalette)
// - 输入历史 Provider (HistoryProvider.tsx, 文件持久化版)
// - 顶层导出方便 App.tsx 引用

// 28 层 Provider + createSimpleContext 工具
export * from "./helper"
export * from "./context"

// 核心组件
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
  formatArgs,
  createToolCallController,
  type ToolCall,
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

// 输入历史 Provider (文件持久化版, 替代 context.tsx 中的内存骨架)
export * from "./HistoryProvider"
