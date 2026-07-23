// packages/llm/src/route/protocols/openai-chat.ts
// Route Protocol：OpenAI Chat Completions API（/v1/chat/completions）
//
// 提取自 packages/llm/src/openai.ts + openai-compat.ts + stream.ts:parseOpenAIStream
// wire format: { model, messages:[{role,content}], tools, stream, max_tokens, temperature }
// stream chunk: { choices:[{ delta:{content,reasoning_content,tool_calls}, finish_reason }], usage }
// non-stream resp: { choices:[{ message:{content,tool_calls}, finish_reason }], usage }
//
// openai-chat 与 openai-compatible-chat 共用同一份实现（makeOpenAIChatProtocolImpl），
// wire format 完全一致，区别仅在 endpoint（不同 baseUrl）与 auth scheme。
// 工厂模式：流式 tool call 累积需要 per-stream 状态，每次 make* 返回新实例，
// 避免并发流互相污染。

import type { LLMRequest, ProviderResponse, ToolCall } from '../../types';
import type { Protocol, ProtocolType } from '../protocol';
import { parseToolArguments } from '../utils/tool-stream';

// ============================================================================
// 流式 / 非流式响应类型
// ============================================================================

interface OpenAIPendingToolCall {
  id: string;
  name: string;
  arguments: string;
}

interface OpenAIToolCallDelta {
  readonly index?: number;
  readonly id?: string;
  readonly function?: { readonly name?: string; readonly arguments?: string };
}

interface OpenAIDelta {
  readonly content?: string;
  readonly reasoning_content?: string;
  readonly reasoning?: string;
  readonly tool_calls?: ReadonlyArray<OpenAIToolCallDelta>;
}

interface OpenAIChoice {
  readonly delta?: OpenAIDelta;
  readonly message?: {
    readonly content?: string;
    readonly tool_calls?: ReadonlyArray<{
      readonly id?: string;
      readonly function?: { readonly name?: string; readonly arguments?: string };
    }>;
  };
  readonly finish_reason?: string | null;
}

interface OpenAIChunk {
  readonly choices?: ReadonlyArray<OpenAIChoice>;
  readonly usage?: { readonly prompt_tokens?: number; readonly completion_tokens?: number } | null;
}

// ============================================================================
// 工厂
// ============================================================================

/**
 * 创建 OpenAI Chat 协议实例（含 per-instance 流式 tool call 累积状态）。
 * openai-chat 与 openai-compatible-chat 共用此实现，wire format 完全一致，
 * 区别仅在 endpoint（不同 baseUrl）与 auth scheme。
 */
const makeOpenAIChatProtocolImpl = (type: ProtocolType): Protocol => {
  // per-instance 状态：流式 tool call 跨 chunk 累积 arguments
  const pending = new Map<number, OpenAIPendingToolCall>();

  return {
    type,
    formatRequest: (req: LLMRequest) => {
      // OpenAI 格式：system 作为 messages 数组首条消息
      const messages: Record<string, unknown>[] = [];
      if (req.systemPrompt) {
        messages.push({ role: 'system', content: req.systemPrompt });
      }
      for (let i = 0; i < req.messages.length; i++) {
        const msg = req.messages[i];
        const content = msg.content;
        if (content !== null && typeof content === 'object' && 'role' in content) {
          const obj = content as Record<string, unknown>;
          if (Array.isArray(obj['tool_calls'])) {
            const validTc = (obj['tool_calls'] as Record<string, unknown>[]).filter(
              (tc) => {
                const fn = tc['function'] as Record<string, unknown> | undefined;
                return fn && fn['name'] && String(fn['name']).length > 0;
              },
            );
            if (validTc.length > 0) {
              messages.push({ ...obj, tool_calls: validTc });
            } else {
              messages.push({ role: obj['role'], content: obj['content'] ?? '' });
            }
          } else {
            messages.push(obj);
          }
          continue;
        }
        // Task P1-9: 最后一条 user 消息追加 vision 图像为 image_url content block
        if (
          i === req.messages.length - 1 &&
          msg.role === 'user' &&
          typeof content === 'string' &&
          req.images &&
          req.images.length > 0
        ) {
          const blocks: unknown[] = [{ type: 'text', text: content }];
          for (const img of req.images) {
            blocks.push({
              type: 'image_url',
              image_url: {
                url: `data:${img.mediaType};base64,${img.data}`,
              },
            });
          }
          messages.push({ role: msg.role, content: blocks });
        } else {
          messages.push({ role: msg.role, content });
        }
      }
      const body: Record<string, unknown> = {
        model: req.model.model,
        messages,
        stream: req.stream,
        temperature: req.temperature,
      };
      if (req.maxTokens && req.maxTokens > 0) body.max_tokens = req.maxTokens;
      if (req.tools.length > 0) body.tools = req.tools;
      return body;
    },
    parseStreamChunk: (chunk: unknown) => {
      const partials: Partial<ProviderResponse>[] = [];
      const c = chunk as OpenAIChunk;
      if (c?.usage) {
        partials.push({
          usage: {
            inputTokens: c.usage.prompt_tokens ?? 0,
            outputTokens: c.usage.completion_tokens ?? 0,
          },
        });
      }
      const choice = c?.choices?.[0];
      if (!choice) return partials;

      // 流式 delta
      const delta = choice.delta;
      if (delta?.content) partials.push({ text: delta.content });
      const reasoning = delta?.reasoning_content ?? delta?.reasoning;
      if (reasoning) partials.push({ thinking: reasoning });

      if (delta?.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          const cur = pending.get(idx) ?? { id: '', name: '', arguments: '' };
          pending.set(idx, {
            id: tc.id || cur.id,
            // 用 || 而非 ?? 防御空字符串 name：某些 provider 可能发送
            // function.name="" 的 delta，此时应回退到已累积的 name 而非覆盖为空
            name: tc.function?.name || cur.name,
            arguments: cur.arguments + (tc.function?.arguments ?? ''),
          });
        }
      }

      // finish_reason 到达时 flush 累积的 tool calls
      if (choice.finish_reason) {
        if (choice.finish_reason === 'tool_calls') {
          const indices = Array.from(pending.keys()).sort((a, b) => a - b);
          const toolCalls: ToolCall[] = [];
          for (const idx of indices) {
            const tc = pending.get(idx)!;
            toolCalls.push({
              id: tc.id,
              name: tc.name,
              arguments: parseToolArguments(tc.arguments),
            });
          }
          pending.clear();
          partials.push({ toolCalls, stopReason: 'tool_calls' });
        } else {
          partials.push({ stopReason: choice.finish_reason });
        }
      }

      // 非流式响应：choice.message 携带完整 content / tool_calls
      const message = choice.message;
      if (message?.tool_calls) {
        const toolCalls: ToolCall[] = message.tool_calls.map((tc) => ({
          id: tc.id ?? '',
          name: tc.function?.name ?? '',
          arguments: parseToolArguments(tc.function?.arguments ?? '{}'),
        }));
        partials.push({ toolCalls, stopReason: 'tool_calls' });
      }
      if (message?.content) {
        partials.push({ text: message.content });
      }

      return partials;
    },
    parseToolCall: (raw: unknown) => {
      // raw: { id, type:"function", function:{ name, arguments } }
      const tc = raw as {
        readonly id?: string;
        readonly function?: { readonly name?: string; readonly arguments?: string };
      };
      return [
        {
          id: tc.id ?? '',
          name: tc.function?.name ?? '',
          arguments: parseToolArguments(tc.function?.arguments ?? '{}'),
        },
      ];
    },
    supportsStreaming: true,
    supportsToolCalls: true,
    supportsImages: true,
  };
};

/** OpenAI Chat Completions API（/v1/chat/completions） */
export const makeOpenAIChatProtocol = (): Protocol => makeOpenAIChatProtocolImpl('openai-chat');

/** OpenAI 兼容 Chat Completions API（DeepSeek / Groq / Together / Mistral / Azure 等共用） */
export const makeOpenAICompatibleChatProtocol = (): Protocol =>
  makeOpenAIChatProtocolImpl('openai-compatible-chat');
