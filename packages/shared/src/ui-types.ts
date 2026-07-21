/**
 * 共享 UI 基础类型定义（TUI 与 Desktop 的单一数据源）。
 *
 * 此文件合并了原 tui/src/shared/ui-types.ts 与 desktop/src/ui/types.ts 中
 * 被 shared 模块（types/props/utils）消费的基础类型。
 *
 * 合并策略：对两端定义不一致的枚举取并集，以同时满足 TUI（OpenTUI 渲染）
 * 与 Desktop（DOM 渲染）的状态空间需求，避免任一端功能受损。
 *
 * 注意：desktop/src/ui/types.ts 仍保留其独有的类型（ThemeMode / PlatformType /
 * RenderTarget / SessionStatus 等），此处仅收录 shared 模块所需的 9 个基础类型。
 */

// ============================================================================
// ID 类型（plain string，避免 brand 导致的赋值兼容性问题）
// ============================================================================

export type SessionId = string;
export type MessageId = string;
export type ToolCallId = string;

// ============================================================================
// 消息 / 工具调用 / Agent 状态枚举
// ============================================================================

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export type ToolCallStatus = 'pending' | 'running' | 'completed' | 'failed';

/**
 * Agent 状态（并集：tui 8 态 ⊇ desktop 3 态）。
 * tui 使用完整生命周期（thinking/tool_calling/waiting_approval 等），
 * desktop 仅使用简化 3 态（idle/streaming/error），取 tui 的超集。
 */
export type AgentStatus =
  | 'idle'
  | 'thinking'
  | 'streaming'
  | 'tool_calling'
  | 'tool_executing'
  | 'waiting_approval'
  | 'error'
  | 'cancelled';

/**
 * 流式状态（并集：desktop 6 态 ⊇ tui 5 态，desktop 多 "connecting"）。
 */
export type StreamStatus = 'idle' | 'connecting' | 'streaming' | 'done' | 'error' | 'aborted';

// ============================================================================
// UI 设计令牌
// ============================================================================

export type Size = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

/**
 * 严重级别（并集：tui 5 态 ⊇ desktop 4 态，tui 多 "debug"）。
 */
export type SeverityLevel = 'info' | 'success' | 'warning' | 'error' | 'debug';
