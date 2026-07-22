// packages/llm/src/route/protocols/anthropic-messages.ts
// Route Protocol：Anthropic Messages API（/v1/messages）
//
// 提取自 packages/llm/src/anthropic.ts + stream.ts:parseAnthropicStream
// wire format: { model, max_tokens, temperature, system, messages, stream, tools }
//   system 是顶层字段（非 messages 数组项），system 角色消息被跳过
// stream event: message_start / content_block_start / content_block_delta /
//   content_block_stop / message_delta / message_stop
//
// 工厂模式：流式 tool call 累积需要 per-stream 状态机，每次 make* 返回新实例，
// 避免并发流互相污染。

import type { LLMRequest, ProviderResponse, ToolCall } from '../../types';
import type { Protocol } from '../protocol';
import { parseToolArguments } from '../utils/tool-stream';

// ============================================================================
// 流式事件类型
// ============================================================================

interface AnthropicPending {
  id: string;
  name: string;
  arguments: string;
}

interface AnthropicStreamEvent {
  readonly type: string;
  readonly message?: {
    readonly usage?: { readonly input_tokens?: number; readonly output_tokens?: number };
  };
  readonly content_block?: { readonly type: string; readonly id?: string; readonly name?: string };
  readonly index?: number;
  readonly delta?: {
    readonly type: string;
    readonly text?: string;
    readonly thinking?: string;
    readonly partial_json?: string;
    readonly stop_reason?: string;
  };
  readonly usage?: { readonly output_tokens?: number };
}

// ============================================================================
// 工厂
// ============================================================================

/** 创建 Anthropic Messages 协议实例（含 per-instance 流式状态机） */
export const makeAnthropicMessagesProtocol = (): Protocol => {
  const state = {
    currentBlockType: null as string | null,
    currentBlockIndex: null as number | null,
    pending: new Map<number, AnthropicPending>(),
    stopReason: '',
  };

  return {
    type: 'anthropic-messages',
    formatRequest: (req: LLMRequest) => {
      // Anthropic 格式：system 是顶层字段，messages 数组跳过 system 角色
      const messages: Record<string, unknown>[] = [];
      for (let i = 0; i < req.messages.length; i++) {
        const msg = req.messages[i];
        if (msg.role === 'system') continue;
        const content = msg.content;
        if (content !== null && typeof content === 'object' && 'role' in content) {
          messages.push(content as Record<string, unknown>);
          continue;
        }
        // Task P1-9: 最后一条 user 消息追加 vision 图像为 Anthropic image block
        // wire format: { type: "image", source: { type: "base64", media_type, data } }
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
              type: 'image',
              source: {
                type: 'base64',
                media_type: img.mediaType,
                data: img.data,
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
        max_tokens: req.maxTokens && req.maxTokens > 0 ? req.maxTokens : 8192,
        temperature: req.temperature,
        messages,
        stream: req.stream,
      };
      if (req.systemPrompt) body.system = req.systemPrompt;
      if (req.tools.length > 0) body.tools = req.tools;
      return body;
    },
    parseStreamChunk: (chunk: unknown) => {
      const partials: Partial<ProviderResponse>[] = [];
      const ev = chunk as AnthropicStreamEvent;
      switch (ev.type) {
        case 'message_start': {
          const usage = ev.message?.usage;
          if (usage) {
            partials.push({
              usage: {
                inputTokens: usage.input_tokens ?? 0,
                outputTokens: usage.output_tokens ?? 0,
              },
            });
          }
          break;
        }
        case 'content_block_start': {
          const block = ev.content_block;
          if (!block) break;
          state.currentBlockType = block.type;
          state.currentBlockIndex = ev.index ?? null;
          if (block.type === 'tool_use' && state.currentBlockIndex !== null) {
            state.pending.set(state.currentBlockIndex, {
              id: block.id ?? '',
              name: block.name ?? '',
              arguments: '',
            });
          }
          break;
        }
        case 'content_block_delta': {
          const delta = ev.delta;
          if (!delta) break;
          if (delta.type === 'text_delta' && delta.text) {
            partials.push({ text: delta.text });
          } else if (delta.type === 'thinking_delta' && delta.thinking) {
            partials.push({ thinking: delta.thinking });
          } else if (
            delta.type === 'input_json_delta' &&
            state.currentBlockIndex !== null &&
            state.pending.has(state.currentBlockIndex)
          ) {
            const cur = state.pending.get(state.currentBlockIndex)!;
            state.pending.set(state.currentBlockIndex, {
              ...cur,
              arguments: cur.arguments + (delta.partial_json ?? ''),
            });
          }
          break;
        }
        case 'content_block_stop': {
          if (state.currentBlockType === 'tool_use' && state.currentBlockIndex !== null) {
            const tc = state.pending.get(state.currentBlockIndex);
            if (tc) {
              partials.push({
                toolCalls: [
                  {
                    id: tc.id,
                    name: tc.name,
                    arguments: parseToolArguments(tc.arguments),
                  },
                ],
              });
            }
          }
          state.currentBlockType = null;
          state.currentBlockIndex = null;
          break;
        }
        case 'message_delta': {
          const delta = ev.delta;
          if (delta?.stop_reason) state.stopReason = delta.stop_reason;
          if (ev.usage) {
            partials.push({
              usage: { inputTokens: 0, outputTokens: ev.usage.output_tokens ?? 0 },
            });
          }
          break;
        }
        case 'message_stop': {
          partials.push({ stopReason: state.stopReason || 'stop' });
          break;
        }
      }
      return partials;
    },
    parseToolCall: (raw: unknown) => {
      // Anthropic tool_use block: { type:"tool_use", id, name, input }
      const block = raw as {
        readonly id?: string;
        readonly name?: string;
        readonly input?: unknown;
      };
      let args: Record<string, unknown> = {};
      if (block.input && typeof block.input === 'object') {
        args = block.input as Record<string, unknown>;
      }
      return [{ id: block.id ?? '', name: block.name ?? '', arguments: args }];
    },
    supportsStreaming: true,
    supportsToolCalls: true,
    supportsImages: true,
  };
};
