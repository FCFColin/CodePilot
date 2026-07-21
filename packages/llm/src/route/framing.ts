// packages/llm/src/route/framing.ts
// Route 四轴之 Framing：消息分帧与重组
//
// Framing 决定 request 如何分帧与 response 如何重组：
// - openai 用 {role: "system"} 消息，anthropic 用 top-level system 字段
// - openai 的 tool_calls 在 assistant message 内，anthropic 的 tool_use 在 content blocks 内
// - gemini 用 parts 结构
//
// Framing 与 Protocol 解耦：
// - Protocol 负责 wire-format 编解码（formatRequest / parseStreamChunk）
// - Framing 负责消息结构转换（wrap / extract）
// 两者共同构成 provider 的完整消息模型。

import { Schema } from 'effect';
import type { ToolCall } from '../types';

// ============================================================================
// FramingError — TaggedError
// ============================================================================

export class FramingError extends Schema.TaggedError<FramingError>()('FramingError', {
  message: Schema.String,
}) {}

// ============================================================================
// Framing interface
// ============================================================================

export interface Framing {
  /** 包装 system prompt（openai: {role:"system"} message；anthropic: top-level string；gemini: systemInstruction） */
  readonly wrapSystemPrompt: (systemPrompt: string) => unknown;
  /** 包装用户消息 */
  readonly wrapUserMessage: (content: string) => unknown;
  /** 包装 assistant 消息（含可选 tool calls） */
  readonly wrapAssistantMessage: (content: string, toolCalls?: readonly ToolCall[]) => unknown;
  /** 包装工具结果 */
  readonly wrapToolResult: (toolCallId: string, result: unknown) => unknown;
  /** 从消息中提取文本内容 */
  readonly extractTextContent: (message: unknown) => string;
  /** 从消息中提取 tool calls */
  readonly extractToolCalls: (message: unknown) => readonly ToolCall[];
}

// ============================================================================
// 辅助：从 unknown 安全读取字段
// ============================================================================

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

// ============================================================================
// OpenAI family framing
// 适用 protocol: openai-chat / openai-responses / openai-compatible-chat
// ============================================================================

export const openaiFraming: Framing = {
  // OpenAI: system 作为 role="system" 的 message
  wrapSystemPrompt: (systemPrompt) => ({ role: 'system', content: systemPrompt }),

  wrapUserMessage: (content) => ({ role: 'user', content }),

  wrapAssistantMessage: (content, toolCalls) => {
    if (toolCalls && toolCalls.length > 0) {
      return {
        role: 'assistant',
        content,
        tool_calls: toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
        })),
      };
    }
    return { role: 'assistant', content };
  },

  // OpenAI: tool 结果是 role="tool" 的 message
  wrapToolResult: (toolCallId, result) => ({
    role: 'tool',
    tool_call_id: toolCallId,
    content: typeof result === 'string' ? result : JSON.stringify(result),
  }),

  extractTextContent: (message) => {
    if (!isObject(message)) return '';
    const content = message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .filter((p): p is { text?: string } => isObject(p) && 'text' in p)
        .map((p) => p.text ?? '')
        .join('');
    }
    return '';
  },

  extractToolCalls: (message) => {
    if (!isObject(message)) return [];
    const tcs = message.tool_calls;
    if (!Array.isArray(tcs)) return [];
    return tcs.map((tc) => {
      const fn = isObject(tc) ? tc.function : undefined;
      const fnObj = isObject(fn) ? fn : {};
      const name = typeof fnObj.name === 'string' ? fnObj.name : '';
      const argsStr = typeof fnObj.arguments === 'string' ? fnObj.arguments : '{}';
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(argsStr) as Record<string, unknown>;
      } catch {
        args = {};
      }
      const id = isObject(tc) && typeof tc.id === 'string' ? tc.id : '';
      return { id, name, arguments: args };
    });
  },
};

// ============================================================================
// Anthropic family framing
// 适用 protocol: anthropic-messages
// ============================================================================

export const anthropicFraming: Framing = {
  // Anthropic: system 是顶层字段（非 message 数组），这里返回纯字符串
  wrapSystemPrompt: (systemPrompt) => systemPrompt,

  wrapUserMessage: (content) => ({
    role: 'user',
    content: [{ type: 'text', text: content }],
  }),

  wrapAssistantMessage: (content, toolCalls) => {
    const parts: unknown[] = [];
    if (content) parts.push({ type: 'text', text: content });
    if (toolCalls) {
      for (const tc of toolCalls) {
        parts.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        });
      }
    }
    return { role: 'assistant', content: parts };
  },

  // Anthropic: tool 结果放在 role="user" 的 message 中，content 含 tool_result block
  wrapToolResult: (toolCallId, result) => ({
    role: 'user',
    content: [
      {
        type: 'tool_result',
        tool_use_id: toolCallId,
        content: typeof result === 'string' ? result : JSON.stringify(result),
      },
    ],
  }),

  extractTextContent: (message) => {
    if (!isObject(message)) return '';
    const content = message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .filter((p): p is { text?: string } => isObject(p) && p.type === 'text')
        .map((p) => p.text ?? '')
        .join('');
    }
    return '';
  },

  extractToolCalls: (message) => {
    if (!isObject(message)) return [];
    const content = message.content;
    if (!Array.isArray(content)) return [];
    return content
      .filter((p): p is Record<string, unknown> => isObject(p) && p.type === 'tool_use')
      .map((p) => ({
        id: typeof p.id === 'string' ? p.id : '',
        name: typeof p.name === 'string' ? p.name : '',
        arguments: isObject(p.input) ? p.input : {},
      }));
  },
};

// ============================================================================
// Google family framing
// 适用 protocol: gemini
// ============================================================================

export const geminiFraming: Framing = {
  // Gemini: systemInstruction 是顶层字段
  wrapSystemPrompt: (systemPrompt) => ({
    systemInstruction: { parts: [{ text: systemPrompt }] },
  }),

  wrapUserMessage: (content) => ({
    role: 'user',
    parts: [{ text: content }],
  }),

  wrapAssistantMessage: (content, toolCalls) => {
    const parts: unknown[] = [];
    if (content) parts.push({ text: content });
    if (toolCalls) {
      for (const tc of toolCalls) {
        parts.push({
          functionCall: { name: tc.name, args: tc.arguments },
        });
      }
    }
    return { role: 'model', parts };
  },

  // Gemini: tool 结果是 role="function" 的 message，含 functionResponse part
  wrapToolResult: (toolCallId, result) => ({
    role: 'function',
    parts: [
      {
        functionResponse: {
          name: toolCallId,
          response: {
            content: typeof result === 'string' ? result : JSON.stringify(result),
          },
        },
      },
    ],
  }),

  extractTextContent: (message) => {
    if (!isObject(message)) return '';
    const parts = message.parts;
    if (!Array.isArray(parts)) return '';
    return parts
      .filter((p): p is { text?: string } => isObject(p) && 'text' in p)
      .map((p) => p.text ?? '')
      .join('');
  },

  extractToolCalls: (message) => {
    if (!isObject(message)) return [];
    const parts = message.parts;
    if (!Array.isArray(parts)) return [];
    return parts
      .filter(
        (p): p is { functionCall?: { name?: string; args?: unknown } } =>
          isObject(p) && 'functionCall' in p,
      )
      .map((p) => {
        const fc = p.functionCall;
        const fcObj = isObject(fc) ? fc : {};
        const name = typeof fcObj.name === 'string' ? fcObj.name : '';
        return {
          id: name,
          name,
          arguments: isObject(fcObj.args) ? fcObj.args : {},
        };
      });
  },
};

// ============================================================================
// AWS family framing — 已删除（bedrock 不再支持）
// ============================================================================
