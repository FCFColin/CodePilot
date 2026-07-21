// packages/llm/src/route/protocol.ts
// Route 四轴之 Protocol：LLM API 协议抽象（5 种 protocol）
//
// 一个 Protocol 拥有 "这个 API 长什么样" 的内在语义：
// 如何把通用 LLMRequest 变成 provider-native 请求体、如何把流式 chunk
// 解码回通用 ProviderResponse、如何解析 tool calls。
//
// Protocol 不是 deployment：它不知道 URL / headers / auth scheme。
// 这些 deployment 关注点由 Route.make(...) 持有的 Endpoint / Auth / Framing 决定。
// 正是这种分离让 DeepSeek / Together / Groq 等都能复用 openai-chat 协议而无需
// 为每个 provider fork 一份 300 行的代码。
//
// Task P3-9：4 个高频 protocol（openai-chat / anthropic-messages /
// openai-compatible-chat）已迁入 ./protocols/ 子目录，
// 与 Task P0-6 拆出的 2 个新 protocol（openai-responses / gemini）共置一处。
// 本文件仅保留 Protocol 契约、protocolRegistry 工厂表与 resolveProtocol 解析器。
// bedrock-converse / bedrock-event-stream 已删除（bedrock 不再支持）。
//
// 工厂模式：流式 tool call 累积需要 per-stream 状态。registry 持有工厂函数，
// resolveProtocol 每次返回新实例，避免并发流互相污染。

import { Effect, Schema } from 'effect';
import type { LLMRequest, ProviderResponse, ToolCall } from '../types';
import {
  makeOpenAIChatProtocol,
  makeOpenAICompatibleChatProtocol,
  makeAnthropicMessagesProtocol,
  makeOpenAIResponsesProtocol,
  makeGeminiProtocol,
} from './protocols';

// ============================================================================
// ProtocolError — TaggedError
// ============================================================================

export class ProtocolError extends Schema.TaggedError<ProtocolError>()('ProtocolError', {
  message: Schema.String,
  protocol: Schema.String,
}) {}

// ============================================================================
// ProtocolType — 5 种 protocol 标识
// ============================================================================

export type ProtocolType =
  'openai-chat' | 'openai-responses' | 'anthropic-messages' | 'gemini' | 'openai-compatible-chat';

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

// ============================================================================
// 5 个 Protocol 单例 — 通过工厂创建（便于直接引用 / 测试）
// ----------------------------------------------------------------------------
// 注意：单例适合无状态访问（如 formatRequest）。涉及流式 tool call 累积的
// 场景应通过 resolveProtocol 拿到独立实例，避免并发流互相污染。
// ============================================================================

/** OpenAI Chat Completions API（/v1/chat/completions） */
export const openaiChatProtocol: Protocol = makeOpenAIChatProtocol();

/** OpenAI Responses API（/v1/responses，stateful）— 实现在 ./protocols/openai-responses.ts */
export const openaiResponsesProtocol: Protocol = makeOpenAIResponsesProtocol();

/** Anthropic Messages API（/v1/messages） */
export const anthropicMessagesProtocol: Protocol = makeAnthropicMessagesProtocol();

/** Google Gemini generateContent API — 实现在 ./protocols/gemini.ts */
export const geminiProtocol: Protocol = makeGeminiProtocol();

/** OpenAI 兼容 Chat Completions API（DeepSeek / Groq / Together / Mistral 等） */
export const openaiCompatibleChatProtocol: Protocol = makeOpenAICompatibleChatProtocol();

// ============================================================================
// Protocol 工厂注册表 — makeRoute 通过 ProtocolType 查找工厂创建 Protocol 实例
// ----------------------------------------------------------------------------
// 工厂模式：每次 resolveProtocol 调用返回新实例，使流式 tool call 累积状态
// 在每条 Route（即每个请求）间隔离，避免并发流互相污染。
// ============================================================================

export const protocolRegistry: Readonly<Record<ProtocolType, () => Protocol>> = {
  'openai-chat': makeOpenAIChatProtocol,
  'openai-responses': makeOpenAIResponsesProtocol,
  'anthropic-messages': makeAnthropicMessagesProtocol,
  gemini: makeGeminiProtocol,
  'openai-compatible-chat': makeOpenAICompatibleChatProtocol,
};

/** 通过 ProtocolType 查找 Protocol 工厂并创建新实例，失败返回 ProtocolError */
export const resolveProtocol = (type: ProtocolType): Effect.Effect<Protocol, ProtocolError> => {
  const factory = protocolRegistry[type];
  if (factory === undefined) {
    return Effect.fail(
      new ProtocolError({
        message: `unknown protocol type: ${type}`,
        protocol: type,
      }),
    );
  }
  return Effect.succeed(factory());
};
