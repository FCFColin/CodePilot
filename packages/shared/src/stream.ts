/**
 * 流式渲染控制器（提取自 TUI MessageList.tsx StreamController）。
 *
 * 统一 TUI 和 Desktop 的流式渲染接口：
 * - appendText: 追加文本 delta
 * - appendThinking: 追加思考过程 delta
 * - finalize: 完成当前流式消息
 * - pushUserMessage: 推入用户消息
 *
 * TUI 和 Desktop 各自实现此接口，但共享相同的调用契约。
 */

import type { Accessor } from 'solid-js';
import type { ChatMessage } from './types';

// ============================================================================
// StreamController 接口（对齐 TUI StreamController）
// ============================================================================

/**
 * 流式控制器：流式追加 API。
 *
 * 由 StreamProvider 通过 SolidJS Context 注入，
 * 消费方调用 appendText/appendThinking/finalize。
 */
export interface StreamController {
  /** 追加文本 delta 到当前 assistant 消息。 */
  readonly appendText: (delta: string) => void;
  /** 追加思考过程 delta 到当前 assistant 消息。 */
  readonly appendThinking: (delta: string) => void;
  /** 完成当前流式消息（标记为非流式）。 */
  readonly finalize: () => void;
  /** 推入用户消息（立即显示）。 */
  readonly pushUserMessage: (text: string) => void;
  /** 当前消息列表（响应式）。 */
  readonly messages: Accessor<ReadonlyArray<ChatMessage>>;
  /** 当前流式文本（响应式）。 */
  readonly streamingText: Accessor<string>;
  /** 当前流式思考过程（响应式）。 */
  readonly streamingThinking: Accessor<string>;
}

// ============================================================================
// 流式事件类型（对齐 AgentEvent 但简化为 UI 层使用）
// ============================================================================

/** 流式事件类型（UI 层简化版，对齐 core AgentEvent）。 */
export type StreamEvent =
  | { readonly type: 'text_delta'; readonly delta: string }
  | { readonly type: 'thinking_delta'; readonly delta: string }
  | { readonly type: 'tool_call'; readonly name: string; readonly args: Record<string, unknown> }
  | {
      readonly type: 'tool_result';
      readonly name: string;
      readonly output: string;
      readonly success: boolean;
    }
  | { readonly type: 'usage'; readonly inputTokens: number; readonly outputTokens: number }
  | { readonly type: 'turn_end' }
  | { readonly type: 'error'; readonly message: string };

// ============================================================================
// 流式辅助函数
// ============================================================================

/** 流式节流默认间隔（~60 FPS）。 */
export const STREAM_THROTTLE_MS = 16;

/** 创建简单的流式状态（用于无 Provider 的降级场景）。 */
export function createStreamState() {
  let messages: ChatMessage[] = [];
  let streamingText = '';
  let streamingThinking = '';

  return {
    appendText: (delta: string) => {
      streamingText += delta;
    },
    appendThinking: (delta: string) => {
      streamingThinking += delta;
    },
    finalize: () => {
      if (streamingText || streamingThinking) {
        messages = [
          ...messages,
          {
            id: `msg-${Date.now()}`,
            role: 'assistant' as const,
            content: streamingText,
            thinking: streamingThinking || undefined,
            timestamp: Date.now(),
          },
        ];
      }
      streamingText = '';
      streamingThinking = '';
    },
    pushUserMessage: (text: string) => {
      messages = [
        ...messages,
        {
          id: `msg-${Date.now()}`,
          role: 'user' as const,
          content: text,
          timestamp: Date.now(),
        },
      ];
    },
    getMessages: () => messages,
    getStreamingText: () => streamingText,
    getStreamingThinking: () => streamingThinking,
  };
}
