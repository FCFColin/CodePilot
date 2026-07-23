// packages/llm/src/v2-adapter/converters.ts
// V2 ↔ V1 类型/事件/错误转换
//
// 从 v2-adapter.ts 拆出（Task 6.2）。职责：
// - mapV2Error：V2 LLMError → V1 LLMError（基于 message 中 HTTP 状态码模式匹配）
// - toV2Request：V1 LLMRequest → V2 LLMRequest（字段映射）
// - partToEvents：V2 LLMStreamPart → V1 LLMEvent[]（流式 part 转事件）
//
// 设计原则：
// - 保留 V1 错误语义：HTTP 401/403→AuthError，429→RateLimitError，其他→ProviderError
// - V2 LLMError 仅在流式 error part 与 fetch 失败时出现，统一映射为 V1 类型

import { LLMError as V2LLMError } from '../client/service';
import type { LLMRequest as V2LLMRequest, LLMStreamPart } from '../client/types';
import {
  AuthError,
  type LLMError as V1LLMError,
  type LLMEvent,
  type LLMRequest as V1LLMRequest,
  ProviderError,
  RateLimitError,
} from '../types';

// ============================================================================
// mapV2Error — V2 LLMError → V1 LLMError（基于 message 中 HTTP 状态码模式）
// ============================================================================
//
// V2 client 当前对 HTTP 非 2xx 响应统一构造
//   `LLMError({ message: "generate: HTTP 401 Unauthorized", model })`
// 不携带结构化 httpStatus 字段。本函数通过正则匹配 message 中的
// "HTTP <status>" 模式恢复 V1 的细粒度错误分类：
//   - 401 / 403 → AuthError（认证失败）
//   - 429       → RateLimitError（限流，retryAfterMs=5000 与 V1 openai-compat 一致）
//   - 其他      → ProviderError（兜底）
//
// 注意：此映射依赖于 V2 client 的 message 格式。若 V2 后续重构 message 文本，
// 需同步更新此处的正则模式（或更好地：在 V2 LLMError 上添加 httpStatus 字段）。

const HTTP_401_PATTERN = /HTTP 401/;
const HTTP_403_PATTERN = /HTTP 403/;
const HTTP_429_PATTERN = /HTTP 429/;

export function mapV2Error(e: V2LLMError): V1LLMError {
  const msg = e.message;
  if (HTTP_401_PATTERN.test(msg) || HTTP_403_PATTERN.test(msg)) {
    return new AuthError({ message: msg });
  }
  if (HTTP_429_PATTERN.test(msg)) {
    return new RateLimitError({ message: msg, retryAfterMs: 5000 });
  }
  return new ProviderError({ message: msg });
}

// ============================================================================
// toV2Request — V1 LLMRequest → V2 LLMRequest
// ============================================================================
//
// 字段映射：
// - model: V1 ProviderModel 对象 → V2 string（取 .model 字段，provider 信息
//   由 Route 持有，V2 protocol 不依赖 model.provider 字段）
// - messages: V1 Message[] → V2 LLMMessage[]（role/content 透传；V1 content
//   是 string | object[]，V2 content 是 string | LLMContentPart[]，运行时
//   结构兼容，V2 client.toProviderRequest 会把 content 透传给 protocol）
// - systemPrompt / tools / temperature / maxTokens / stream: 透传
// - signal: V1 不含此字段，V2 可选，不设置（取消由 Stream 中断处理）
//
// 类型断言说明：V1 与 V2 的 messages/tools 字段在 TypeScript 层面类型不同
// （V1 用 Schema.Struct 定义，V2 用 interface 定义），但运行时结构兼容。
// 使用 as unknown as 跳过编译期类型检查，保留运行时行为等价。

export function toV2Request(req: V1LLMRequest): V2LLMRequest {
  return {
    model: req.model.model,
    messages: req.messages as unknown as V2LLMRequest['messages'],
    systemPrompt: req.systemPrompt,
    tools: req.tools as unknown as V2LLMRequest['tools'],
    temperature: req.temperature,
    maxTokens: req.maxTokens,
    stream: req.stream,
  };
}

// ============================================================================
// partToEvents — V2 LLMStreamPart → V1 LLMEvent[]
// ============================================================================
//
// V2 LLMStreamPart 与 V1 LLMEvent 的对应关系：
// - text-delta  → TextDelta
// - tool-call   → ToolCall
// - finish      → Done
// - usage       → Usage（Task P2-4 新增）
// - error       → 返回空数组（由 streamFn 调用方单独处理为 Stream.fail）
//
// 已知差异：V2 不主动发射 Usage part（V1 在 chunk.usage 存在时发射 Usage event）。
// 此差异对 OpenAI 兼容 provider 实际无影响（V1 openai-compat 也不主动请求
// stream_options.include_usage，OpenAI 兼容 provider 默认不发送 usage chunk）。

export function partToEvents(part: LLMStreamPart): LLMEvent[] {
  switch (part.type) {
    case 'text-delta':
      return [{ _tag: 'TextDelta', text: part.text }];
    case 'tool-call':
      return [
        {
          _tag: 'ToolCall',
          id: part.toolCall.id,
          name: part.toolCall.name,
          arguments: part.toolCall.args as Record<string, unknown>,
        },
      ];
    case 'finish':
      return [{ _tag: 'Done', stopReason: part.finishReason }];
    case 'usage':
      return [
        {
          _tag: 'Usage',
          inputTokens: part.usage.promptTokens,
          outputTokens: part.usage.completionTokens,
        },
      ];
    case 'error':
      // 由 streamFn 调用方单独处理为 Stream.fail(mapV2Error(part.error))
      return [];
  }
}
