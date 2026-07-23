// packages/llm/src/v2-adapter/metadata.ts
// V1 service 元数据：formatToolResult / formatAssistantMessage / nativeTools
//
// 从 v2-adapter.ts 拆出（Task 6.2）。职责：
// - AdapterOptions 接口：adaptLLMClientToProvider 的 V1 元数据入参
// - 按 provider family（openai/anthropic/gemini）实现消息格式化函数
// - METADATA_BY_FAMILY 配置表 + metadataForConfig 查表 + 注入 id
//
// 不同 provider family 的消息格式差异（3 个 family 的 formatToolResult /
// formatAssistantMessage 逻辑差异较大，独立实现，不强行合并为单一函数）：
// - OpenAI family（openai/groq/deepseek/.../azure/ollama/mock/openai-compat）：
//   - tool result: { role, tool_call_id, content }
//   - assistant: { role: "assistant", content, tool_calls: [{id, type, function:{name, arguments}}] }
// - Anthropic family：
//   - tool result: { role: "user", content: [{ type: "tool_result", tool_use_id, content }] }
//   - assistant: { role: "assistant", content: [{ type: "text", text }, { type: "tool_use", id, name, input }] }
// - Google family（gemini）：
//   - tool result: { role: "function", parts: [{ functionResponse: { name, response: { content } } }] }
//   - assistant: { role: "model", parts: [{ text }, { functionCall: { name, args } }] }

import {
  OPENAI_TOOL_RESULT_ROLE,
  type LLMProviderService,
} from '../provider';
import { OPENAI_COMPAT_PRESETS } from '../openai-compat';
import type { ProviderConfig } from '../types';

// ============================================================================
// AdapterOptions — adaptLLMClientToProvider 的 V1 元数据入参
// ============================================================================

export interface AdapterOptions {
  /** V1 service id（如 "openai" / "groq" / "deepseek" / "anthropic" / "google-ai"） */
  readonly id: string;
  /** V1 service apiVersion（默认 "v1"） */
  readonly apiVersion?: string;
  /** V1 service toolResultRole（默认 "tool"，OpenAI 兼容 provider 标准） */
  readonly toolResultRole?: string;
  /** 工具格式化函数（OpenAI 兼容 provider 透传数组 + toOpenAIFormat 检测） */
  readonly nativeTools?: LLMProviderService['nativeTools'];
  /** V1 工具结果格式化（OpenAI 风格：{ role, tool_call_id, content }） */
  readonly formatToolResult: LLMProviderService['formatToolResult'];
  /** V1 assistant 消息格式化（OpenAI 风格：含 tool_calls 数组） */
  readonly formatAssistantMessage: LLMProviderService['formatAssistantMessage'];
}

// ============================================================================
// 工具调用数组类型 + makeNativeTools 工厂
// ============================================================================

type ToolCallsArray = ReadonlyArray<{
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}>;

/** 工厂：按 registry 上的格式化方法名构造 nativeTools（OpenAI/Anthropic/Google 三种格式）。 */
const makeNativeTools =
  (methodName: 'toOpenAIFormat' | 'toAnthropicFormat' | 'toGoogleFormat') =>
  (registry?: unknown): ReadonlyArray<unknown> => {
    const r = registry as { [k: string]: (() => ReadonlyArray<unknown>) | undefined } | undefined;
    const fn = r?.[methodName];
    if (typeof fn === 'function') return fn();
    return Array.isArray(registry) ? registry : [];
  };

// ============================================================================
// OpenAI family format
// ============================================================================

const openaiFormatToolResult = (role: string, toolCallId: string, content: string) => ({
  role,
  tool_call_id: toolCallId,
  content,
});
const openaiFormatAssistantMessage = (text: string, toolCalls: ToolCallsArray) => {
  if (toolCalls.length === 0) return { role: 'assistant', content: text || '' };
  return {
    role: 'assistant',
    content: text || '',
    tool_calls: toolCalls.map((tc) => ({
      id: tc.id,
      type: 'function',
      function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
    })),
  };
};

// ============================================================================
// Anthropic family format
// ============================================================================

const anthropicFormatToolResult = (_role: string, toolCallId: string, content: string) => ({
  role: 'user',
  content: [{ type: 'tool_result', tool_use_id: toolCallId, content }],
});
const anthropicFormatAssistantMessage = (text: string, toolCalls: ToolCallsArray) => {
  const parts: unknown[] = [];
  if (text) parts.push({ type: 'text', text });
  for (const tc of toolCalls) {
    parts.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments });
  }
  return { role: 'assistant', content: parts };
};

// ============================================================================
// Google family (gemini) format
// ============================================================================

const geminiFormatToolResult = (_role: string, toolCallId: string, content: string) => ({
  role: 'function',
  parts: [{ functionResponse: { name: toolCallId, response: { content } } }],
});
const geminiFormatAssistantMessage = (text: string, toolCalls: ToolCallsArray) => {
  const parts: unknown[] = [];
  if (text) parts.push({ text });
  for (const tc of toolCalls) {
    parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
  }
  return { role: 'model', parts };
};

// ============================================================================
// FamilyMetadata 配置表（不含 id；id 由 metadataForConfig 注入）
// ============================================================================

export interface FamilyMetadata {
  readonly apiVersion: string;
  readonly toolResultRole: string;
  readonly nativeTools: LLMProviderService['nativeTools'];
  readonly formatToolResult: LLMProviderService['formatToolResult'];
  readonly formatAssistantMessage: LLMProviderService['formatAssistantMessage'];
}

export const METADATA_BY_FAMILY: Record<'openai' | 'anthropic' | 'gemini', FamilyMetadata> = {
  openai: {
    apiVersion: 'v1',
    toolResultRole: OPENAI_TOOL_RESULT_ROLE,
    nativeTools: makeNativeTools('toOpenAIFormat'),
    formatToolResult: openaiFormatToolResult,
    formatAssistantMessage: openaiFormatAssistantMessage,
  },
  anthropic: {
    apiVersion: 'v1',
    toolResultRole: 'user',
    nativeTools: makeNativeTools('toAnthropicFormat'),
    formatToolResult: anthropicFormatToolResult,
    formatAssistantMessage: anthropicFormatAssistantMessage,
  },
  gemini: {
    apiVersion: 'v1',
    toolResultRole: 'user',
    nativeTools: makeNativeTools('toGoogleFormat'),
    formatToolResult: geminiFormatToolResult,
    formatAssistantMessage: geminiFormatAssistantMessage,
  },
};

// ============================================================================
// metadataForConfig — 根据 ProviderType 查表 + 注入 id
// ============================================================================
//
// 为每个 provider type 返回对应的 AdapterOptions（id + formatToolResult +
// formatAssistantMessage + nativeTools + toolResultRole）。
// mock 的 id 固定为 "mock"，走 OpenAI family 格式（与 V1 mock.ts 一致）。

export function metadataForConfig(config: ProviderConfig): AdapterOptions | null {
  let family: 'openai' | 'anthropic' | 'gemini';
  let id: string;
  switch (config.type) {
    case 'openai':
    case 'groq':
    case 'deepseek':
    case 'mistral':
    case 'together':
    case 'lmstudio':
    case 'grok':
    case 'openrouter':
    case 'sensenova':
    case 'azure':
    case 'ollama':
    case 'mock':
    case 'openai-compat': {
      family = 'openai';
      const preset = OPENAI_COMPAT_PRESETS[config.type];
      id = preset?.id ?? config.type;
      break;
    }
    case 'anthropic':
      family = 'anthropic';
      id = 'anthropic';
      break;
    case 'google-ai':
      family = 'gemini';
      id = 'google-ai';
      break;
    case 'google':
      family = 'gemini';
      id = 'google';
      break;
    default:
      // bedrock/vertex 已删除，不应到达
      return null;
  }
  return { id, ...METADATA_BY_FAMILY[family] };
}
