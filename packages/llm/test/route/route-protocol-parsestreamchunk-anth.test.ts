// packages/llm/test/route/route.test.ts
// Task 12.1: Route 四轴集成测试 — Protocol + Endpoint + Auth + Framing
//
// 验证点：
// - makeRoute 从四轴组合 Route（4 个高频 protocol）
// - resolveProtocol 对 7 种类型均成功
// - Endpoint 轴：defaultPathFor / resolve / {model} 占位符 / queryParams
// - Auth 轴：bearerAuth / xApiKeyAuth / noAuth
// - Framing 轴：openai / anthropic wrap & extract
// - 4 个高频 protocol 的 formatRequest / parseStreamChunk / parseToolCall

import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import {
  makeRoute,
  resolveProtocol,
  openaiChatProtocol,
  openaiCompatibleChatProtocol,
  anthropicMessagesProtocol,
  makeOpenAIChatProtocol,
  makeAnthropicMessagesProtocol,
  makeOpenAIResponsesProtocol,
  makeGeminiProtocol,
  bearerAuth,
  xApiKeyAuth,
  noAuth,
  makeEndpoint,
  defaultPathFor,
  openaiFraming,
  anthropicFraming,
  geminiFraming,
} from '../../src/route';

// ── 辅助：构造 provider LLMRequest（供 Protocol.formatRequest 消费）──
const makeProviderReq = (overrides: Record<string, unknown> = {}) =>
  ({
    model: { provider: 'test', model: 'gpt-4' },
    messages: [{ role: 'user', content: 'hello' }],
    systemPrompt: '',
    tools: [],
    stream: false,
    maxTokens: 0,
    temperature: 0,
    ...overrides,
  }) as never;

// ============================================================================
// Route 四轴组合 makeRoute
// ============================================================================


describe('Protocol parseStreamChunk (Anthropic)', () => {
  it('message_start 解析 usage', () => {
    const p = makeAnthropicMessagesProtocol();
    const partials = p.parseStreamChunk({
      type: 'message_start',
      message: { usage: { input_tokens: 8, output_tokens: 2 } },
    });
    expect(partials).toEqual([{ usage: { inputTokens: 8, outputTokens: 2 } }]);
  });

  it('content_block_delta text_delta → text', () => {
    const p = makeAnthropicMessagesProtocol();
    const partials = p.parseStreamChunk({
      type: 'content_block_delta',
      delta: { type: 'text_delta', text: 'hi' },
    });
    expect(partials).toEqual([{ text: 'hi' }]);
  });

  it('content_block_delta thinking_delta → thinking', () => {
    const p = makeAnthropicMessagesProtocol();
    const partials = p.parseStreamChunk({
      type: 'content_block_delta',
      delta: { type: 'thinking_delta', thinking: 'hmm' },
    });
    expect(partials).toEqual([{ thinking: 'hmm' }]);
  });

  it('tool_use block 累积 input_json_delta 并在 stop 时 flush', () => {
    const p = makeAnthropicMessagesProtocol();
    p.parseStreamChunk({
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id: 'tu1', name: 'g' },
    });
    p.parseStreamChunk({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'input_json_delta', partial_json: '{"x":' },
    });
    p.parseStreamChunk({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'input_json_delta', partial_json: '9}' },
    });
    const partials = p.parseStreamChunk({ type: 'content_block_stop', index: 0 });
    const tcPart = partials.find((x) => x.toolCalls);
    expect(tcPart?.toolCalls).toEqual([{ id: 'tu1', name: 'g', arguments: { x: 9 } }]);
  });

  it('message_stop emit stopReason', () => {
    const p = makeAnthropicMessagesProtocol();
    const partials = p.parseStreamChunk({ type: 'message_stop' });
    expect(partials).toEqual([{ stopReason: 'stop' }]);
  });

  it('parseToolCall 解析 Anthropic tool_use block', () => {
    const p = makeAnthropicMessagesProtocol();
    const tcs = p.parseToolCall({ id: 'tu1', name: 'g', input: { y: 7 } });
    expect(tcs).toEqual([{ id: 'tu1', name: 'g', arguments: { y: 7 } }]);
  });
});

// ============================================================================
// Protocol formatRequest / parseStreamChunk — OpenAI Responses（Task 4.6 批次 4 / P6）
// ============================================================================
//
// OpenAI Responses API（/v1/responses）wire format 与 Chat Completions 差异较大：
// - input items 数组（非 messages）
// - system 在顶层 instructions 字段
// - tools 扁平结构（无 function 嵌套）
// - 流式事件命名空间 response.* （output_text.delta / function_call_arguments.delta 等）

describe('Protocol formatRequest (OpenAI Responses)', () => {
  it('systemPrompt 写入顶层 instructions 字段', () => {
    const p = makeOpenAIResponsesProtocol();
    const body = p.formatRequest(makeProviderReq({ systemPrompt: 'be nice' })) as Record<
      string,
      unknown
    >;
    expect(body.instructions).toBe('be nice');
    // input 数组中不应含 role:"system" 的消息
    const input = body.input as Array<Record<string, unknown>>;
    expect(input.every((m) => m.role !== 'system')).toBe(true);
  });

  it('无 systemPrompt 时 body 不含 instructions 字段', () => {
    const p = makeOpenAIResponsesProtocol();
    const body = p.formatRequest(makeProviderReq()) as Record<string, unknown>;
    expect(body.instructions).toBeUndefined();
  });

  it("input 数组中 user 消息 content 为 [{type:'input_text', text}]", () => {
    const p = makeOpenAIResponsesProtocol();
    const body = p.formatRequest(makeProviderReq()) as Record<string, unknown>;
    const input = body.input as Array<Record<string, unknown>>;
    expect(input[0]).toEqual({
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: 'hello' }],
    });
  });

  it('assistant 消息 content 使用 output_text 类型', () => {
    const p = makeOpenAIResponsesProtocol();
    const body = p.formatRequest(
      makeProviderReq({
        messages: [
          { role: 'user', content: 'q' },
          { role: 'assistant', content: 'a' },
        ],
      }),
    ) as Record<string, unknown>;
    const input = body.input as Array<Record<string, unknown>>;
    const assistantMsg = input.find((m) => m.role === 'assistant');
    expect(assistantMsg).toBeDefined();
    expect(assistantMsg!.content).toEqual([{ type: 'output_text', text: 'a' }]);
  });

  it('max_output_tokens 字段名（非 max_tokens）', () => {
    const p = makeOpenAIResponsesProtocol();
    const body = p.formatRequest(makeProviderReq({ maxTokens: 256 })) as Record<string, unknown>;
    expect(body.max_output_tokens).toBe(256);
    expect(body.max_tokens).toBeUndefined();
  });

  it('maxTokens=0 或未设置时不包含 max_output_tokens 字段', () => {
    const p = makeOpenAIResponsesProtocol();
    const body = p.formatRequest(makeProviderReq()) as Record<string, unknown>;
    expect(body.max_output_tokens).toBeUndefined();
    expect(body.max_tokens).toBeUndefined();
  });

  it('tools 转为扁平结构（无 function 嵌套）', () => {
    const p = makeOpenAIResponsesProtocol();
    const body = p.formatRequest(
      makeProviderReq({
        tools: [
          {
            type: 'function',
            function: { name: 'f', description: 'd', parameters: { type: 'object' } },
          },
        ],
      }),
    ) as Record<string, unknown>;
    const tools = body.tools as Array<Record<string, unknown>>;
    expect(tools[0]).toEqual({
      type: 'function',
      name: 'f',
      description: 'd',
      parameters: { type: 'object' },
    });
  });
});

describe('Protocol parseStreamChunk (OpenAI Responses)', () => {
  it('response.output_text.delta → text 增量', () => {
    const p = makeOpenAIResponsesProtocol();
    const partials = p.parseStreamChunk({
      type: 'response.output_text.delta',
      delta: 'hi',
    });
    expect(partials).toEqual([{ text: 'hi' }]);
  });

  it('response.reasoning_text.delta → thinking 增量', () => {
    const p = makeOpenAIResponsesProtocol();
    const partials = p.parseStreamChunk({
      type: 'response.reasoning_text.delta',
      delta: 'hmm',
    });
    expect(partials).toEqual([{ thinking: 'hmm' }]);
  });

  it('function_call 跨 chunk 累积，response.completed 时 flush', () => {
    const p = makeOpenAIResponsesProtocol();
    p.parseStreamChunk({
      type: 'response.output_item.added',
      output_index: 0,
      item: { type: 'function_call', call_id: 'c1', name: 'f' },
    });
    p.parseStreamChunk({
      type: 'response.function_call_arguments.delta',
      output_index: 0,
      delta: '{"a":',
    });
    p.parseStreamChunk({
      type: 'response.function_call_arguments.delta',
      output_index: 0,
      delta: '1}',
    });
    const partials = p.parseStreamChunk({
      type: 'response.completed',
      response: { status: 'completed', usage: { input_tokens: 5, output_tokens: 3 } },
    });
    const tcPart = partials.find((x) => x.toolCalls);
    expect(tcPart?.toolCalls).toEqual([{ id: 'c1', name: 'f', arguments: { a: 1 } }]);
    const usagePart = partials.find((x) => x.usage);
    expect(usagePart?.usage).toEqual({ inputTokens: 5, outputTokens: 3 });
    const stopPart = partials.find((x) => x.stopReason);
    expect(stopPart?.stopReason).toBe('tool_calls');
  });

  it("response.completed 无 toolCalls 时 stopReason='stop'", () => {
    const p = makeOpenAIResponsesProtocol();
    const partials = p.parseStreamChunk({
      type: 'response.completed',
      response: { status: 'completed' },
    });
    const stopPart = partials.find((x) => x.stopReason);
    expect(stopPart?.stopReason).toBe('stop');
  });

  it("response.incomplete → stopReason='length'", () => {
    const p = makeOpenAIResponsesProtocol();
    const partials = p.parseStreamChunk({
      type: 'response.incomplete',
      response: { status: 'incomplete' },
    });
    const stopPart = partials.find((x) => x.stopReason);
    expect(stopPart?.stopReason).toBe('length');
  });

  it("response.failed → stopReason='stop'", () => {
    const p = makeOpenAIResponsesProtocol();
    const partials = p.parseStreamChunk({ type: 'response.failed' });
    expect(partials).toEqual([{ stopReason: 'stop' }]);
  });

  it('parseToolCall 解析 Responses API function_call item', () => {
    const p = makeOpenAIResponsesProtocol();
    const tcs = p.parseToolCall({
      type: 'function_call',
      call_id: 'c1',
      name: 'f',
      arguments: '{"k":"v"}',
    });
    expect(tcs).toEqual([{ id: 'c1', name: 'f', arguments: { k: 'v' } }]);
  });

  it('parseToolCall 容错无效 JSON arguments', () => {
    const p = makeOpenAIResponsesProtocol();
    const tcs = p.parseToolCall({
      type: 'function_call',
      call_id: 'c1',
      name: 'f',
      arguments: 'not-json',
    });
    expect(tcs).toHaveLength(1);
    // parseToolArguments 对无效 JSON 返回含 _error 的兜底对象
    expect(tcs[0].arguments).toHaveProperty('_error');
  });
});

// ============================================================================
// Protocol formatRequest / parseStreamChunk — Gemini（Task 4.6 批次 4 / P6）
// ============================================================================

describe('Protocol formatRequest (Gemini)', () => {
  it('contents 数组使用 {role, parts} 结构', () => {
    const p = makeGeminiProtocol();
    const body = p.formatRequest(makeProviderReq()) as Record<string, unknown>;
    const contents = body.contents as Array<Record<string, unknown>>;
    expect(contents[0]).toEqual({
      role: 'user',
      parts: [{ text: 'hello' }],
    });
  });

  it('systemPrompt 写入顶层 systemInstruction', () => {
    const p = makeGeminiProtocol();
    const body = p.formatRequest(makeProviderReq({ systemPrompt: 'be nice' })) as Record<
      string,
      unknown
    >;
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'be nice' }] });
    // contents 数组中不应含 role:"system" 的消息
    const contents = body.contents as Array<Record<string, unknown>>;
    expect(contents.every((m) => m.role !== 'system')).toBe(true);
  });

  it("assistant 消息映射为 role='model'", () => {
    const p = makeGeminiProtocol();
    const body = p.formatRequest(
      makeProviderReq({
        messages: [
          { role: 'user', content: 'q' },
          { role: 'assistant', content: 'a' },
        ],
      }),
    ) as Record<string, unknown>;
    const contents = body.contents as Array<Record<string, unknown>>;
    const modelMsg = contents.find((m) => m.role === 'model');
    expect(modelMsg).toBeDefined();
    expect(modelMsg!.parts).toEqual([{ text: 'a' }]);
  });

  it('generationConfig 使用 maxOutputTokens（camelCase）', () => {
    const p = makeGeminiProtocol();
    const body = p.formatRequest(makeProviderReq({ maxTokens: 512, temperature: 0.5 })) as Record<string, unknown>;
    expect(body.generationConfig).toEqual({ maxOutputTokens: 512, temperature: 0.5 });
  });

  it('maxTokens=0 或未设置时 generationConfig 不含 maxOutputTokens', () => {
    const p = makeGeminiProtocol();
    const body = p.formatRequest(makeProviderReq()) as Record<string, unknown>;
    expect(body.generationConfig).toEqual({ temperature: 0 });
  });

  it('tools 包装为 {functionDeclarations:[...]}', () => {
    const p = makeGeminiProtocol();
    const body = p.formatRequest(
      makeProviderReq({
        tools: [
          {
            type: 'function',
            function: { name: 'f', description: 'd', parameters: { type: 'object' } },
          },
        ],
      }),
    ) as Record<string, unknown>;
    const tools = body.tools as Array<Record<string, unknown>>;
    expect(tools[0]).toEqual({
      functionDeclarations: [{ name: 'f', description: 'd', parameters: { type: 'object' } }],
    });
  });
});

describe('Protocol parseStreamChunk (Gemini)', () => {
  it('candidates.content.parts.text → text 增量', () => {
    const p = makeGeminiProtocol();
    const partials = p.parseStreamChunk({
      candidates: [{ content: { role: 'model', parts: [{ text: 'hi' }] } }],
    });
    expect(partials).toEqual([{ text: 'hi' }]);
  });

  it('thoughtSummary.text → thinking 增量', () => {
    const p = makeGeminiProtocol();
    const partials = p.parseStreamChunk({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ thoughtSummary: { text: 'reasoning...' } }],
          },
        },
      ],
    });
    expect(partials).toEqual([{ thinking: 'reasoning...' }]);
  });

  it('functionCall part → toolCalls（args 已是对象，非 JSON 字符串）', () => {
    const p = makeGeminiProtocol();
    const partials = p.parseStreamChunk({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ functionCall: { name: 'f', args: { a: 1 } } }],
          },
          finishReason: 'STOP',
        },
      ],
    });
    const tcPart = partials.find((x) => x.toolCalls);
    expect(tcPart?.toolCalls).toEqual([{ id: 'f', name: 'f', arguments: { a: 1 } }]);
    // 有 toolCalls 且 stopReason=STOP 时映射为 tool_calls
    const stopPart = partials.find((x) => x.stopReason);
    expect(stopPart?.stopReason).toBe('tool_calls');
  });

  it("finishReason=MAX_TOKENS → stopReason='length'", () => {
    const p = makeGeminiProtocol();
    const partials = p.parseStreamChunk({
      candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'MAX_TOKENS' }],
    });
    const stopPart = partials.find((x) => x.stopReason);
    expect(stopPart?.stopReason).toBe('length');
  });

  it("finishReason=SAFETY → stopReason='content_filter'", () => {
    const p = makeGeminiProtocol();
    const partials = p.parseStreamChunk({
      candidates: [{ finishReason: 'SAFETY' }],
    });
    const stopPart = partials.find((x) => x.stopReason);
    expect(stopPart?.stopReason).toBe('content_filter');
  });

  it('usageMetadata → usage 增量', () => {
    const p = makeGeminiProtocol();
    const partials = p.parseStreamChunk({
      candidates: [{ content: { parts: [{ text: 'x' }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 },
    });
    const usagePart = partials.find((x) => x.usage);
    expect(usagePart?.usage).toEqual({ inputTokens: 10, outputTokens: 4 });
  });

  it("promptFeedback.blockReason → stopReason='content_filter' 并提前返回", () => {
    const p = makeGeminiProtocol();
    const partials = p.parseStreamChunk({
      promptFeedback: { blockReason: 'SAFETY' },
    });
    expect(partials).toEqual([{ stopReason: 'content_filter' }]);
  });

  it('parseToolCall 解析 functionCall part', () => {
    const p = makeGeminiProtocol();
    const tcs = p.parseToolCall({ functionCall: { name: 'g', args: { y: 7 } } });
    expect(tcs).toEqual([{ id: 'g', name: 'g', arguments: { y: 7 } }]);
  });

  it('parseToolCall args 非对象时回退为空对象', () => {
    const p = makeGeminiProtocol();
    const tcs = p.parseToolCall({ functionCall: { name: 'g', args: 'not-obj' } });
    expect(tcs).toEqual([{ id: 'g', name: 'g', arguments: {} }]);
  });
});

// ============================================================================
// Protocol parseStreamChunk — Bedrock Converse（已删除，bedrock 不再支持）
// ============================================================================

