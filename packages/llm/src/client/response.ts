// packages/llm/src/client/response.ts
// 响应合并与 finishReason 归一化
//
// 从 client/client.ts 拆出（Task 6.2）。职责：
// - normalizeFinishReason：provider stopReason → LLMResponse.finishReason
// - mergePartials：合并 Partial<ProviderResponse>[] → LLMResponse
//
// mergePartials 包含防御性去重：某些 OpenAI 兼容 provider 可能在同一响应中
// 同时返回 finish_reason='tool_calls' 和 message.tool_calls，导致重复的
// toolCalls。使用 id 去重，避免合并后产生重复的 tool call。

import type { ProviderResponse } from '../types';
import type { LLMResponse, LLMToolCall } from './types';

// ============================================================================
// normalizeFinishReason — provider stopReason → LLMResponse.finishReason
// ============================================================================

export const normalizeFinishReason = (
  reason: string | undefined,
): 'stop' | 'length' | 'tool-calls' | 'content-filter' => {
  switch (reason) {
    case 'stop':
      return 'stop';
    case 'length':
    case 'max_tokens':
      return 'length';
    case 'tool_calls':
      return 'tool-calls';
    case 'content_filter':
      return 'content-filter';
    default:
      return 'stop';
  }
};

// ============================================================================
// mergePartials — 合并 Partial<ProviderResponse>[] → LLMResponse
// ============================================================================

export const mergePartials = (partials: readonly Partial<ProviderResponse>[]): LLMResponse => {
  let content = '';
  const toolCalls: LLMToolCall[] = [];
  const seenToolCallIds = new Set<string>();
  let promptTokens = 0;
  let completionTokens = 0;
  let finishReason: 'stop' | 'length' | 'tool-calls' | 'content-filter' = 'stop';

  for (const p of partials) {
    if (typeof p.text === 'string') content += p.text;
    if (p.toolCalls) {
      for (const tc of p.toolCalls) {
        // 防御性去重：某些 OpenAI 兼容 provider 可能在同一响应中同时返回
        // finish_reason='tool_calls' 和 message.tool_calls，导致重复的 toolCalls。
        // 使用 id 去重，避免合并后产生重复的 tool call。
        if (tc.id && !seenToolCallIds.has(tc.id)) {
          seenToolCallIds.add(tc.id);
          toolCalls.push({
            id: tc.id,
            name: tc.name,
            args: tc.arguments,
          });
        }
      }
    }
    if (p.usage) {
      promptTokens += p.usage.inputTokens;
      completionTokens += p.usage.outputTokens;
    }
    if (typeof p.stopReason === 'string' && p.stopReason) {
      finishReason = normalizeFinishReason(p.stopReason);
    }
  }

  return {
    content,
    toolCalls,
    usage: { promptTokens, completionTokens },
    finishReason,
  };
};
