// packages/llm/src/__tests__/protocols.test.ts
// Task P0-6：测试 2 个新 protocol 实现
// - openai-responses: OpenAI Responses API（/v1/responses）
// - gemini: Google Gemini API（streamGenerateContent）

import { describe, expect, it } from 'bun:test';
import { makeOpenAIResponsesProtocol, makeGeminiProtocol, makeOpenAICompatibleChatProtocol } from '../route/protocols';
import { resolveProtocol, type ProtocolType } from '../route/protocol';
import type { LLMRequest } from '../types';

// ============================================================================
// 辅助：构造最小 LLMRequest
// ============================================================================

function makeRequest(overrides: Partial<LLMRequest> = {}): LLMRequest {
  return {
    model: { provider: 'test', model: 'test-model' },
    messages: [{ role: 'user', content: 'Hello' }],
    systemPrompt: '',
    tools: [],
    stream: true,
    maxTokens: 1024,
    temperature: 0.7,
    ...overrides,
  } as unknown as LLMRequest;
}

// ============================================================================
// OpenAI Responses Protocol 测试
// ============================================================================

describe('makeOpenAIResponsesProtocol', () => {
  describe('formatRequest', () => {
    it('system prompt → 顶层 instructions 字段', () => {
      const p = makeOpenAIResponsesProtocol();
      const body = p.formatRequest(makeRequest({ systemPrompt: 'Be helpful' })) as Record<
        string,
        unknown
      >;
      expect(body.instructions).toBe('Be helpful');
      expect(body.messages).toBeUndefined();
    });

    it('用户消息 → input items 数组（input_text content part）', () => {
      const p = makeOpenAIResponsesProtocol();
      const body = p.formatRequest(makeRequest()) as {
        input: Array<{
          type: string;
          role: string;
          content: Array<{ type: string; text: string }>;
        }>;
      };
      expect(body.input).toHaveLength(1);
      expect(body.input[0].type).toBe('message');
      expect(body.input[0].role).toBe('user');
      expect(body.input[0].content[0].type).toBe('input_text');
      expect(body.input[0].content[0].text).toBe('Hello');
    });

    it('assistant 消息 → output_text content part', () => {
      const p = makeOpenAIResponsesProtocol();
      const body = p.formatRequest(
        makeRequest({
          messages: [
            { role: 'user', content: 'Hi' },
            { role: 'assistant', content: 'Hello back' },
          ],
        }),
      ) as { input: Array<{ role: string; content: Array<{ type: string }> }> };
      expect(body.input[1].role).toBe('assistant');
      expect(body.input[1].content[0].type).toBe('output_text');
    });

    it('max_output_tokens 字段名（非 max_tokens）', () => {
      const p = makeOpenAIResponsesProtocol();
      const body = p.formatRequest(makeRequest({ maxTokens: 256 })) as Record<string, unknown>;
      expect(body.max_output_tokens).toBe(256);
      expect(body.max_tokens).toBeUndefined();
    });

    it('tools 转为扁平格式（无 function 嵌套）', () => {
      const p = makeOpenAIResponsesProtocol();
      const body = p.formatRequest(
        makeRequest({
          tools: [
            {
              type: 'function',
              function: {
                name: 'read_file',
                description: 'Read a file',
                parameters: { type: 'object' },
              },
            },
          ],
        }),
      ) as {
        tools: Array<{ type: string; name: string; description: string; parameters: unknown }>;
      };
      expect(body.tools).toHaveLength(1);
      expect(body.tools[0].type).toBe('function');
      expect(body.tools[0].name).toBe('read_file');
      expect(body.tools[0].description).toBe('Read a file');
      expect(body.tools[0].parameters).toEqual({ type: 'object' });
    });

    it('system 消息从 messages 中被跳过', () => {
      const p = makeOpenAIResponsesProtocol();
      const body = p.formatRequest(
        makeRequest({
          systemPrompt: 'You are helpful',
          messages: [
            { role: 'system', content: 'should be skipped' },
            { role: 'user', content: 'Hi' },
          ],
        }),
      ) as { input: unknown[]; instructions: string };
      expect(body.input).toHaveLength(1);
      expect(body.instructions).toBe('You are helpful');
    });
  });

  describe('parseStreamChunk', () => {
    it('response.output_text.delta → text 增量', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.output_text.delta',
        delta: 'Hello',
      });
      expect(partials).toHaveLength(1);
      expect(partials[0].text).toBe('Hello');
    });

    it('response.reasoning_text.delta → thinking 增量', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.reasoning_text.delta',
        delta: 'thinking...',
      });
      expect(partials).toHaveLength(1);
      expect(partials[0].thinking).toBe('thinking...');
    });

    it('完整 tool call 流程：output_item.added + args.delta + args.done + completed', () => {
      const p = makeOpenAIResponsesProtocol();
      // 1. output_item.added (function_call)
      p.parseStreamChunk({
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'function_call', call_id: 'call_1', name: 'read_file' },
      });
      // 2. args delta (累积)
      p.parseStreamChunk({
        type: 'response.function_call_arguments.delta',
        output_index: 0,
        delta: '{"path":"',
      });
      p.parseStreamChunk({
        type: 'response.function_call_arguments.delta',
        output_index: 0,
        delta: '/tmp/test"}',
      });
      // 3. completed → flush
      const partials = p.parseStreamChunk({
        type: 'response.completed',
        response: {
          status: 'completed',
          usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 },
        },
      });

      // 应包含 toolCalls + usage + stopReason
      const toolCallPartial = partials.find((p) => p.toolCalls);
      expect(toolCallPartial?.toolCalls).toEqual([
        {
          id: 'call_1',
          name: 'read_file',
          arguments: { path: '/tmp/test' },
        },
      ]);
      const usagePartial = partials.find((p) => p.usage);
      expect(usagePartial?.usage).toEqual({ inputTokens: 10, outputTokens: 20 });
      const stopPartial = partials.find((p) => p.stopReason);
      expect(stopPartial?.stopReason).toBe('tool_calls');
    });

    it('无 tool call 的 completed → stopReason=stop', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.completed',
        response: { status: 'completed' },
      });
      const stopPartial = partials.find((p) => p.stopReason);
      expect(stopPartial?.stopReason).toBe('stop');
    });

    it('response.incomplete → stopReason=length', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({
        type: 'response.incomplete',
        response: { status: 'incomplete' },
      });
      const stopPartial = partials.find((p) => p.stopReason);
      expect(stopPartial?.stopReason).toBe('length');
    });

    it('未知事件类型 → 空数组', () => {
      const p = makeOpenAIResponsesProtocol();
      const partials = p.parseStreamChunk({ type: 'response.unknown_event' });
      expect(partials).toHaveLength(0);
    });
  });

  describe('parseToolCall', () => {
    it('解析 function_call item', () => {
      const p = makeOpenAIResponsesProtocol();
      const tcs = p.parseToolCall({
        type: 'function_call',
        call_id: 'call_abc',
        name: 'search',
        arguments: '{"q":"test"}',
      });
      expect(tcs).toEqual([{ id: 'call_abc', name: 'search', arguments: { q: 'test' } }]);
    });

    it('无效 JSON arguments → 携带 _error 标记', () => {
      const p = makeOpenAIResponsesProtocol();
      const tcs = p.parseToolCall({
        type: 'function_call',
        call_id: 'call_x',
        name: 'tool',
        arguments: '{invalid',
      });
      expect(tcs[0].arguments).toHaveProperty('_error');
    });
  });
});

// ============================================================================
// Gemini Protocol 测试
// ============================================================================

describe('makeGeminiProtocol', () => {
  describe('formatRequest', () => {
    it('system prompt → systemInstruction 顶层字段', () => {
      const p = makeGeminiProtocol();
      const body = p.formatRequest(makeRequest({ systemPrompt: 'Be helpful' })) as Record<
        string,
        unknown
      >;
      expect(body.systemInstruction).toEqual({ parts: [{ text: 'Be helpful' }] });
      expect(body.messages).toBeUndefined();
    });

    it('用户消息 → contents 数组（{role, parts}）', () => {
      const p = makeGeminiProtocol();
      const body = p.formatRequest(makeRequest()) as {
        contents: Array<{ role: string; parts: Array<{ text: string }> }>;
      };
      expect(body.contents).toHaveLength(1);
      expect(body.contents[0].role).toBe('user');
      expect(body.contents[0].parts[0].text).toBe('Hello');
    });

    it('assistant 角色 → model 角色', () => {
      const p = makeGeminiProtocol();
      const body = p.formatRequest(
        makeRequest({
          messages: [
            { role: 'user', content: 'Hi' },
            { role: 'assistant', content: 'Hello back' },
          ],
        }),
      ) as { contents: Array<{ role: string }> };
      expect(body.contents[1].role).toBe('model');
    });

    it('generationConfig 使用 camelCase', () => {
      const p = makeGeminiProtocol();
      const body = p.formatRequest(makeRequest({ maxTokens: 512, temperature: 0.5 })) as {
        generationConfig: { maxOutputTokens: number; temperature: number };
      };
      expect(body.generationConfig.maxOutputTokens).toBe(512);
      expect(body.generationConfig.temperature).toBe(0.5);
    });

    it('tools 包装为 functionDeclarations', () => {
      const p = makeGeminiProtocol();
      const body = p.formatRequest(
        makeRequest({
          tools: [
            {
              type: 'function',
              function: {
                name: 'search',
                description: 'Search the web',
                parameters: { type: 'object' },
              },
            },
          ],
        }),
      ) as {
        tools: Array<{
          functionDeclarations: Array<{ name: string; description: string; parameters: unknown }>;
        }>;
      };
      expect(body.tools).toHaveLength(1);
      expect(body.tools[0].functionDeclarations[0].name).toBe('search');
      expect(body.tools[0].functionDeclarations[0].description).toBe('Search the web');
    });

    it('system 消息从 contents 中被跳过', () => {
      const p = makeGeminiProtocol();
      const body = p.formatRequest(
        makeRequest({
          systemPrompt: 'sys',
          messages: [
            { role: 'system', content: 'skip' },
            { role: 'user', content: 'Hi' },
          ],
        }),
      ) as { contents: unknown[]; systemInstruction: { parts: Array<{ text: string }> } };
      expect(body.contents).toHaveLength(1);
      expect(body.systemInstruction.parts[0].text).toBe('sys');
    });
  });

  describe('parseStreamChunk', () => {
    it('text part → text 增量', () => {
      const p = makeGeminiProtocol();
      const partials = p.parseStreamChunk({
        candidates: [{ content: { role: 'model', parts: [{ text: 'Hello' }] } }],
      });
      expect(partials).toHaveLength(1);
      expect(partials[0].text).toBe('Hello');
    });

    it('functionCall part → toolCalls', () => {
      const p = makeGeminiProtocol();
      const partials = p.parseStreamChunk({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { name: 'search', args: { q: 'test' } } }],
            },
          },
        ],
      });
      const tcPartial = partials.find((p) => p.toolCalls);
      expect(tcPartial?.toolCalls).toEqual([
        { id: 'search', name: 'search', arguments: { q: 'test' } },
      ]);
    });

    it('finishReason STOP → stopReason=stop', () => {
      const p = makeGeminiProtocol();
      const partials = p.parseStreamChunk({
        candidates: [{ content: { parts: [{ text: 'hi' }] }, finishReason: 'STOP' }],
      });
      const stopPartial = partials.find((p) => p.stopReason);
      expect(stopPartial?.stopReason).toBe('stop');
    });

    it('finishReason MAX_TOKENS → stopReason=length', () => {
      const p = makeGeminiProtocol();
      const partials = p.parseStreamChunk({
        candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }],
      });
      const stopPartial = partials.find((p) => p.stopReason);
      expect(stopPartial?.stopReason).toBe('length');
    });

    it('finishReason SAFETY → stopReason=content_filter', () => {
      const p = makeGeminiProtocol();
      const partials = p.parseStreamChunk({
        candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }],
      });
      const stopPartial = partials.find((p) => p.stopReason);
      expect(stopPartial?.stopReason).toBe('content_filter');
    });

    it('functionCall + STOP → stopReason=tool_calls', () => {
      const p = makeGeminiProtocol();
      const partials = p.parseStreamChunk({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { name: 'search', args: {} } }],
            },
            finishReason: 'STOP',
          },
        ],
      });
      const stopPartial = partials.find((p) => p.stopReason);
      expect(stopPartial?.stopReason).toBe('tool_calls');
    });

    it('usageMetadata → usage', () => {
      const p = makeGeminiProtocol();
      const partials = p.parseStreamChunk({
        candidates: [{ content: { parts: [] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
      });
      const usagePartial = partials.find((p) => p.usage);
      expect(usagePartial?.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    });

    it('promptFeedback.blockReason → stopReason=content_filter', () => {
      const p = makeGeminiProtocol();
      const partials = p.parseStreamChunk({
        promptFeedback: { blockReason: 'SAFETY' },
      });
      const stopPartial = partials.find((p) => p.stopReason);
      expect(stopPartial?.stopReason).toBe('content_filter');
    });

    it('thoughtSummary part → thinking', () => {
      const p = makeGeminiProtocol();
      const partials = p.parseStreamChunk({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ thoughtSummary: { text: 'reasoning here' } }],
            },
          },
        ],
      });
      const thinkingPartial = partials.find((p) => p.thinking);
      expect(thinkingPartial?.thinking).toBe('reasoning here');
    });
  });

  describe('parseToolCall', () => {
    it('解析 functionCall part', () => {
      const p = makeGeminiProtocol();
      const tcs = p.parseToolCall({
        functionCall: { name: 'search', args: { q: 'test' } },
      });
      expect(tcs).toEqual([{ id: 'search', name: 'search', arguments: { q: 'test' } }]);
    });

    it('args 非对象时返回空对象', () => {
      const p = makeGeminiProtocol();
      const tcs = p.parseToolCall({
        functionCall: { name: 'tool', args: 'invalid' },
      });
      expect(tcs[0].arguments).toEqual({});
    });
  });
});

// ============================================================================
// resolveProtocol 集成测试
// ====================================================================================

describe('resolveProtocol 集成（确保 2 个新 protocol 在 registry 中可用）', () => {
  const types: ProtocolType[] = ['openai-responses', 'gemini'];

  for (const type of types) {
    it(`type="${type}" 解析成功且 type 字段匹配`, async () => {
      const { Effect } = await import('effect');
      const protocol = await Effect.runPromise(
        (await import('../route/protocol')).resolveProtocol(type),
      );
      expect(protocol.type).toBe(type);
      // 不再抛 notImplemented
      expect(() => protocol.formatRequest(makeRequest())).not.toThrow();
      expect(() => protocol.parseStreamChunk({})).not.toThrow();
      expect(() => protocol.parseToolCall({})).not.toThrow();
    });
  }
});

// ============================================================================
// OpenAI Compatible Chat Protocol — tool_call name 提取测试（Task 3.3 / v7）
// ============================================================================
// 验证 SSE chunk 中 tool_calls[i].function.name 正确提取，
// 跨 chunk 累积不丢失 name，空字符串 name 回退到已累积值。

describe('makeOpenAICompatibleChatProtocol — tool_call name 提取', () => {
  it('单 chunk 含完整 tool_call → name 正确提取', () => {
    const p = makeOpenAICompatibleChatProtocol();
    // delta.tool_calls + finish_reason 在同一 chunk：parseStreamChunk 内先累积再 flush
    const partials = p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            id: 'call_abc',
            function: { name: 'bash', arguments: '{"command":"ls"}' },
          }],
        },
        finish_reason: 'tool_calls',
      }],
    });
    const tcPartial = partials.find((pp) => pp.toolCalls && pp.toolCalls.length > 0);
    expect(tcPartial?.toolCalls).toEqual([
      { id: 'call_abc', name: 'bash', arguments: { command: 'ls' } },
    ]);
  });

  it('跨 chunk 累积：name 在首 chunk，arguments 分散在后续 chunk', () => {
    const p = makeOpenAICompatibleChatProtocol();
    // chunk 1: id + name + 空 arguments
    p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            id: 'call_1',
            function: { name: 'read', arguments: '' },
          }],
        },
      }],
    });
    // chunk 2: 只有 arguments 片段（无 name）
    p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { arguments: '{"path":"' },
          }],
        },
      }],
    });
    // chunk 3: arguments 片段
    p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { arguments: '/tmp"}' },
          }],
        },
      }],
    });
    // chunk 4: finish_reason → flush
    const partials = p.parseStreamChunk({
      choices: [{ delta: {}, finish_reason: 'tool_calls' }],
    });
    const tcPartial = partials.find((pp) => pp.toolCalls);
    expect(tcPartial?.toolCalls).toHaveLength(1);
    expect(tcPartial?.toolCalls?.[0]?.name).toBe('read');
    expect(tcPartial?.toolCalls?.[0]?.id).toBe('call_1');
    expect(tcPartial?.toolCalls?.[0]?.arguments).toEqual({ path: '/tmp' });
  });

  it('空字符串 function.name 回退到已累积 name（v7 防御性 || 修复）', () => {
    const p = makeOpenAICompatibleChatProtocol();
    // chunk 1: 正常 name
    p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            id: 'call_x',
            function: { name: 'grep', arguments: '' },
          }],
        },
      }],
    });
    // chunk 2: 空 name="" — 应回退到已累积的 "grep"
    p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { name: '', arguments: '{"pattern":"test"}' },
          }],
        },
      }],
    });
    const partials = p.parseStreamChunk({
      choices: [{ delta: {}, finish_reason: 'tool_calls' }],
    });
    const tcPartial = partials.find((pp) => pp.toolCalls);
    expect(tcPartial?.toolCalls).toHaveLength(1);
    expect(tcPartial?.toolCalls?.[0]?.name).toBe('grep');
  });

  it('多个并发 tool_calls（不同 index）各自正确提取 name', () => {
    const p = makeOpenAICompatibleChatProtocol();
    const partials = p.parseStreamChunk({
      choices: [{
        delta: {
          tool_calls: [
            { index: 0, id: 'c1', function: { name: 'read', arguments: '{"path":"a"}' } },
            { index: 1, id: 'c2', function: { name: 'write', arguments: '{"path":"b"}' } },
          ],
        },
        finish_reason: 'tool_calls',
      }],
    });
    const tcPartial = partials.find((pp) => pp.toolCalls && pp.toolCalls.length > 0);
    expect(tcPartial?.toolCalls).toHaveLength(2);
    expect(tcPartial?.toolCalls?.[0]?.name).toBe('read');
    expect(tcPartial?.toolCalls?.[1]?.name).toBe('write');
  });

  it('非流式 message.tool_calls → name 正确提取', () => {
    const p = makeOpenAICompatibleChatProtocol();
    const partials = p.parseStreamChunk({
      choices: [{
        message: {
          tool_calls: [{
            id: 'call_msg',
            function: { name: 'bash', arguments: '{"command":"pwd"}' },
          }],
        },
        finish_reason: 'tool_calls',
      }],
    });
    // finish_reason=tool_calls 先 flush 空 pending（空 toolCalls），
    // 随后 message.tool_calls 产生实际 toolCalls；用 length>0 过滤
    const tcPartial = partials.find((pp) => pp.toolCalls && pp.toolCalls.length > 0);
    expect(tcPartial?.toolCalls).toEqual([
      { id: 'call_msg', name: 'bash', arguments: { command: 'pwd' } },
    ]);
  });
});
