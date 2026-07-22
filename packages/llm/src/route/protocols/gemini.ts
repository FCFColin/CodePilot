// packages/llm/src/route/protocols/gemini.ts
// Route Protocol：Google Gemini API（generateContent / streamGenerateContent）
//
// 与 OpenAI Chat 的关键差异：
// - URL 嵌入 model id：/v1beta/models/{model}:streamGenerateContent
// - 请求体用 `contents`（{role, parts} 数组）而非 `messages`
// - system prompt 通过顶层 `systemInstruction: { parts: [{text}] }` 字段传递
// - tools 包装为 `{ functionDeclarations: [{name, description, parameters}] }`
// - 推理参数在 `generationConfig`（camelCase，非 snake_case）
// - Part 模型：{text} / {functionCall:{name,args}} / {functionResponse:{name,response}} / {inlineData}
// - role：user / model / function（无 "assistant" / "tool"）
// - 流式响应是 SSE，每个 chunk 是 `{ candidates: [{content, finishReason}], usageMetadata }`
//
// tool call 语义：Gemini 不流式增量 arguments —— functionCall part 一旦出现就是完整的
// （args 已是对象，非 JSON 字符串）。多个 functionCall 可在一个 chunk 内并列。
//
// finishReason 映射：STOP→stop / MAX_TOKENS→length / SAFETY|RECITATION|OTHER→content_filter

import type { LLMRequest, ProviderResponse, ToolCall } from '../../types';
import type { Protocol } from '../protocol';

// ============================================================================
// 流式响应类型
// ============================================================================

interface GeminiPart {
  readonly text?: string;
  readonly functionCall?: { readonly name?: string; readonly args?: unknown };
  readonly functionResponse?: {
    readonly name?: string;
    readonly response?: { readonly content?: unknown };
  };
  readonly thought?: boolean;
  readonly thoughtSummary?: { readonly text?: string };
}

interface GeminiCandidate {
  readonly content?: { readonly role?: string; readonly parts?: ReadonlyArray<GeminiPart> };
  readonly finishReason?: string;
  readonly index?: number;
}

interface GeminiStreamChunk {
  readonly candidates?: ReadonlyArray<GeminiCandidate>;
  readonly usageMetadata?: {
    readonly promptTokenCount?: number;
    readonly candidatesTokenCount?: number;
    readonly totalTokenCount?: number;
  };
  readonly promptFeedback?: { readonly blockReason?: string };
}

// ============================================================================
// 辅助
// ============================================================================

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null;

/** 把通用 Message 转为 Gemini content（{role, parts}）。 */
const messageToContent = (msg: {
  readonly role: string;
  readonly content: unknown;
}): Record<string, unknown> | null => {
  if (msg.role === 'system') return null; // system 走 systemInstruction
  const content = msg.content;
  // provider-native 对象透传（已是 Gemini content 格式，含 parts 字段）
  if (isPlainObject(content) && 'parts' in content) {
    return content as Record<string, unknown>;
  }
  // 文本消息
  const role = msg.role === 'assistant' ? 'model' : msg.role === 'tool' ? 'function' : msg.role;
  return { role, parts: [{ text: content }] };
};

/** 将通用 tools 转为 Gemini functionDeclarations。 */
const buildGeminiTools = (tools: ReadonlyArray<unknown>): unknown[] => {
  const decls: unknown[] = [];
  for (const t of tools) {
    const tool = t as {
      readonly type?: string;
      readonly function?: {
        readonly name?: string;
        readonly description?: string;
        readonly parameters?: unknown;
      };
      readonly name?: string;
      readonly description?: string;
      readonly input_schema?: unknown;
      readonly parameters?: unknown;
    };
    // OpenAI Chat 格式：{type:"function", function:{name, description, parameters}}
    if (tool.type === 'function' && tool.function) {
      decls.push({
        name: tool.function.name ?? '',
        description: tool.function.description ?? '',
        parameters: tool.function.parameters,
      });
      continue;
    }
    // Anthropic 格式：{name, description, input_schema}
    if (typeof tool.name === 'string') {
      decls.push({
        name: tool.name,
        description: tool.description ?? '',
        parameters: tool.input_schema ?? tool.parameters,
      });
      continue;
    }
    // 已是 Gemini 格式 → 透传
    decls.push(t);
  }
  return decls;
};

/** Gemini finishReason → 通用 stopReason。 */
const mapFinishReason = (reason: string | undefined): string => {
  switch (reason) {
    case 'STOP':
      return 'stop';
    case 'MAX_TOKENS':
      return 'length';
    case 'SAFETY':
    case 'RECITATION':
    case 'OTHER':
      return 'content_filter';
    case undefined:
    case '':
      return '';
    default:
      return reason.toLowerCase();
  }
};

// ============================================================================
// Protocol 工厂
// ============================================================================

/**
 * 创建 Google Gemini 协议实例。
 *
 * Gemini 的 functionCall part 是完整对象（非 JSON 字符串增量），
 * 故无需 per-instance 跨 chunk 累积状态；每次 parseStreamChunk 独立处理。
 * 工厂仍提供新实例以保持与其他 protocol 一致的语义。
 */
export const makeGeminiProtocol = (): Protocol => {
  return {
    type: 'gemini',

    formatRequest: (req) => {
      const contents: unknown[] = [];
      for (const msg of req.messages) {
        const c = messageToContent(msg);
        if (c !== null) contents.push(c);
      }
      const body: Record<string, unknown> = { contents, stream: req.stream };
      if (req.systemPrompt) {
        body.systemInstruction = { parts: [{ text: req.systemPrompt }] };
      }
      const generationConfig: Record<string, unknown> = {
        temperature: req.temperature,
      };
      if (req.maxTokens && req.maxTokens > 0) generationConfig.maxOutputTokens = req.maxTokens;
      body.generationConfig = generationConfig;
      if (req.tools.length > 0) {
        body.tools = [{ functionDeclarations: buildGeminiTools(req.tools) }];
      }
      return body;
    },

    parseStreamChunk: (chunk) => {
      const partials: Partial<ProviderResponse>[] = [];
      // 先对原始 unknown 做 isPlainObject 守卫，再 cast 为具体接口。
      // 若对 cast 后的变量做守卫，会得到 `GeminiStreamChunk & Record<string, unknown>`
      // 交集，导致 c.usageMetadata / c.candidates 等嵌套属性被解析为 {} 而丢失字段类型。
      if (!isPlainObject(chunk)) return partials;
      const c = chunk as unknown as GeminiStreamChunk;

      // ── usage metadata ──
      if (c.usageMetadata) {
        partials.push({
          usage: {
            inputTokens: c.usageMetadata.promptTokenCount ?? 0,
            outputTokens: c.usageMetadata.candidatesTokenCount ?? 0,
          },
        });
      }

      // ── prompt 被安全过滤阻断 ──
      if (c.promptFeedback?.blockReason) {
        partials.push({ stopReason: 'content_filter' });
        return partials;
      }

      // ── 候选内容 ──
      const candidate = c.candidates?.[0];
      if (!candidate) return partials;

      const parts = candidate.content?.parts;
      if (parts) {
        const toolCalls: ToolCall[] = [];
        for (const part of parts) {
          // 文本
          if (typeof part.text === 'string' && part.text) {
            partials.push({ text: part.text });
          }
          // 推理（thought/thoughtSummary，Gemini 2.0+ thinking 模型）
          if (typeof part.thoughtSummary?.text === 'string') {
            partials.push({ thinking: part.thoughtSummary.text });
          }
          // 工具调用（functionCall 是完整对象，无需累积）
          if (part.functionCall) {
            const fc = part.functionCall;
            const args = isPlainObject(fc.args) ? fc.args : {};
            toolCalls.push({
              id: fc.name ?? '', // Gemini 无独立 tool call id，用 name 作 id
              name: fc.name ?? '',
              arguments: args as Record<string, unknown>,
            });
          }
        }
        if (toolCalls.length > 0) {
          partials.push({ toolCalls });
        }
      }

      // ── finish reason ──
      if (candidate.finishReason) {
        const stopReason = mapFinishReason(candidate.finishReason);
        // 有 toolCalls 优先标记为 tool_calls
        const hasToolCalls = partials.some((p) => p.toolCalls && p.toolCalls.length > 0);
        partials.push({
          stopReason: hasToolCalls && stopReason === 'stop' ? 'tool_calls' : stopReason,
        });
      }

      return partials;
    },

    parseToolCall: (raw) => {
      // Gemini functionCall part: { functionCall: { name, args } }
      const part = raw as {
        readonly functionCall?: { readonly name?: string; readonly args?: unknown };
      };
      const fc = part.functionCall ?? {};
      const args = isPlainObject(fc.args) ? fc.args : {};
      return [
        {
          id: fc.name ?? '',
          name: fc.name ?? '',
          arguments: args as Record<string, unknown>,
        },
      ];
    },

    supportsStreaming: true,
    supportsToolCalls: true,
    supportsImages: true,
  };
};
