/**
 * 会话 UI 共享类型（对齐 OpenCode session-ui + Desktop Agent context + TUI MessageList）。
 *
 * 统一 TUI 和 Desktop 的消息/工具调用/Agent 状态类型，
 * 消除两端的重复定义（Desktop Agent.tsx vs TUI MessageList.tsx）。
 */

import type {
  MessageRole,
  ToolCallStatus,
  AgentStatus,
  StreamStatus,
  SessionId,
  MessageId,
  ToolCallId,
} from './ui-types';

// ============================================================================
// 消息类型（统一 Desktop Message 和 TUI ChatMessage）
// ============================================================================

/** 聊天消息（统一 Desktop Message 和 TUI ChatMessage）。 */
export interface ChatMessage {
  /** 消息唯一 ID。 */
  readonly id: MessageId;
  /** 消息角色。 */
  readonly role: MessageRole;
  /** 消息文本内容。 */
  readonly content: string;
  /** 思考过程（assistant 可选，对齐 OpenCode reasoning）。 */
  readonly thinking?: string;
  /** 工具调用列表。 */
  readonly toolCalls?: ReadonlyArray<ToolCallInfo>;
  /** 时间戳（Unix ms）。 */
  readonly timestamp: number;
  /** 是否正在流式输出。 */
  readonly isStreaming?: boolean;
  /** Token 用量（assistant 可选）。 */
  readonly usage?: TokenUsage;
  /** 错误信息（streaming 失败时）。 */
  readonly error?: string;
}

/** Token 用量。 */
export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens?: number;
}

// ============================================================================
// 工具调用类型（统一 Desktop ToolCallInfo）
// ============================================================================

/** 工具调用信息（对齐 Desktop ToolCallInfo + TUI 渲染需求）。 */
export interface ToolCallInfo {
  /** 工具调用唯一 ID。 */
  readonly id: ToolCallId;
  /** 工具名称。 */
  readonly name: string;
  /** 工具参数。 */
  readonly args: Record<string, unknown>;
  /** 执行状态。 */
  readonly status: ToolCallStatus;
  /** 执行输出。 */
  readonly output?: string;
  /** 执行耗时（ms）。 */
  readonly durationMs?: number;
  /** 错误信息（status=failed 时）。 */
  readonly error?: string;
}

// ============================================================================
// Agent 上下文（统一 Desktop AgentContextValue）
// ============================================================================

/** Agent 上下文值（对齐 Desktop AgentContextValue）。 */
export interface AgentContextValue {
  /** 所有消息（user + assistant）。 */
  readonly messages: () => ReadonlyArray<ChatMessage>;
  /** Agent 状态。 */
  readonly status: () => AgentStatus;
  /** 是否正在流式输出。 */
  readonly isStreaming: () => boolean;
  /** 错误信息（无错误时为 null）。 */
  readonly error: () => string | null;
  /** 发送消息：追加 user 消息并触发流式 AI 回复。 */
  readonly send: (prompt: string) => Promise<void>;
  /** 中止当前流式输出。 */
  readonly abort?: () => void;
}

// ============================================================================
// 会话信息
// ============================================================================

/** 会话摘要信息。 */
export interface SessionSummary {
  readonly id: SessionId;
  readonly title: string;
  readonly messageCount: number;
  readonly lastActivity: number;
  readonly status: 'active' | 'archived';
}

// ============================================================================
// Diff 类型（对齐 OpenCode session-ui session-diff）
// ============================================================================

/** 文件变更类型。 */
export type FileChangeType = 'created' | 'modified' | 'deleted';

/** 文件变更。 */
export interface FileChange {
  readonly path: string;
  readonly type: FileChangeType;
  readonly additions: number;
  readonly deletions: number;
  readonly diff?: string;
}

// ============================================================================
// Markdown 渲染类型
// ============================================================================

/** Markdown 渲染选项。 */
export interface MarkdownRenderOptions {
  /** 是否启用代码高亮。 */
  readonly highlight?: boolean;
  /** 是否启用流式模式。 */
  readonly streaming?: boolean;
  /** 主题模式。 */
  readonly theme?: 'dark' | 'light';
  /** 是否启用数学公式渲染。 */
  readonly math?: boolean;
}

/** 代码块信息。 */
export interface CodeBlock {
  readonly language: string;
  readonly code: string;
  readonly highlighted?: string;
}
