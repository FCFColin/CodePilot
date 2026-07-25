// packages/llm/src/route/protocols/types.ts
// P1-2-1: 提取 protocol 共享类型到独立文件，消除循环依赖。
//
// 循环路径（修复前）:
//   protocols/index.ts → anthropic-messages.ts → ../protocol.ts → ./protocols/index.ts
//
// 修复后: 各 protocol 文件从 ./types.ts 导入类型，不再经过 ../protocol.ts。
// protocol.ts 也从此处导入类型，保持单一来源。

import type { LLMRequest, ProviderResponse, ToolCall } from '../../types';

// ============================================================================
// ProtocolType — 5 种 protocol 标识
// ============================================================================

export type ProtocolType =
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'gemini'
  | 'openai-compatible-chat';

// ============================================================================
// Protocol interface — 语义契约
// ============================================================================

export interface Protocol {
  /** 稳定的 protocol 类型标识 */
  readonly type: ProtocolType;
  /** 将通用 LLMRequest 转为 provider-native 请求体（JSON-encodable） */
  readonly formatRequest: (req: LLMRequest) => unknown;
  /** 解析流式 chunk 为部分 ProviderResponse 数组（一个 chunk 可产出多个增量） */
  readonly parseStreamChunk: (chunk: unknown) => readonly Partial<ProviderResponse>[];
  /** 解析 tool calls（从 provider-native 格式转回通用 ToolCall） */
  readonly parseToolCall: (raw: unknown) => readonly ToolCall[];
  /** 是否支持流式输出 */
  readonly supportsStreaming: boolean;
  /** 是否支持 tool calls */
  readonly supportsToolCalls: boolean;
  /** 是否支持图片输入 */
  readonly supportsImages: boolean;
}
