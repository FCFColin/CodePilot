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


describe('Route 四轴组合 makeRoute', () => {
  it('openai-chat 协议组合四轴', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'openai-chat',
        endpoint: makeEndpoint({ baseUrl: 'https://api.openai.com' }),
        auth: bearerAuth('test-token'),
        framing: openaiFraming,
      }),
    );
    expect(route.protocol.type).toBe('openai-chat');
    expect(route.endpoint.baseUrl).toBe('https://api.openai.com');
    expect(route.auth.type).toBe('bearer');
    expect(route.framing).toBe(openaiFraming);
  });

  it('anthropic-messages 协议组合四轴', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'anthropic-messages',
        endpoint: makeEndpoint({ baseUrl: 'https://api.anthropic.com' }),
        auth: xApiKeyAuth('test-key'),
        framing: anthropicFraming,
      }),
    );
    expect(route.protocol.type).toBe('anthropic-messages');
    expect(route.auth.type).toBe('x-api-key');
  });

  it('openai-compatible-chat 协议组合四轴', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'openai-compatible-chat',
        endpoint: makeEndpoint({ baseUrl: 'https://api.deepseek.com' }),
        auth: bearerAuth('ds-token'),
        framing: openaiFraming,
      }),
    );
    expect(route.protocol.type).toBe('openai-compatible-chat');
  });

  it('resolveProtocol 对 5 种类型均成功', async () => {
    const types = [
      'openai-chat',
      'openai-responses',
      'anthropic-messages',
      'gemini',
      'openai-compatible-chat',
    ] as const;
    for (const t of types) {
      const p = await Effect.runPromise(resolveProtocol(t));
      expect(p.type).toBe(t);
    }
  });

  it('makeRoute 每次返回新 Protocol 实例（流式状态隔离）', async () => {
    const mk = () =>
      makeRoute({
        protocol: 'openai-chat',
        endpoint: makeEndpoint({ baseUrl: 'https://x.com' }),
        auth: noAuth(),
        framing: openaiFraming,
      });
    const r1 = await Effect.runPromise(mk());
    const r2 = await Effect.runPromise(mk());
    expect(r1.protocol).not.toBe(r2.protocol);
  });
});

// ============================================================================
// Endpoint 轴
// ============================================================================

describe('Endpoint 轴', () => {
  it('defaultPathFor 各 protocol 路径', () => {
    expect(defaultPathFor('openai-chat')).toBe('/v1/chat/completions');
    expect(defaultPathFor('openai-responses')).toBe('/v1/responses');
    expect(defaultPathFor('anthropic-messages')).toBe('/v1/messages');
    expect(defaultPathFor('gemini')).toContain('{model}');
    expect(defaultPathFor('openai-compatible-chat')).toBe('/v1/chat/completions');
  });

  it('resolve 推断默认 path 并拼接 baseUrl', () => {
    const ep = makeEndpoint({ baseUrl: 'https://api.openai.com' });
    expect(ep.resolve('openai-chat', 'gpt-4')).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('resolve 替换 {model} 占位符（URL-encoded）', () => {
    const ep = makeEndpoint({ baseUrl: 'https://gemini.example.com' });
    const url = ep.resolve('gemini', 'gemini-1.5-pro');
    expect(url).toContain('/models/gemini-1.5-pro:streamGenerateContent');
  });

  it('resolve 支持自定义 path 与 queryParams', () => {
    const ep = makeEndpoint({
      baseUrl: 'https://api.x.com',
      path: '/custom',
      queryParams: { version: '2' },
    });
    expect(ep.resolve('openai-chat', 'm')).toBe('https://api.x.com/custom?version=2');
  });

  it('resolve 去除 baseUrl 尾部斜杠', () => {
    const ep = makeEndpoint({ baseUrl: 'https://api.openai.com/' });
    expect(ep.resolve('openai-chat', 'm')).toBe('https://api.openai.com/v1/chat/completions');
  });
});

// ============================================================================
// Auth 轴
// ============================================================================

describe('Auth 轴', () => {
  it('bearerAuth 注入 Authorization 头', async () => {
    const headers = await Effect.runPromise(
      bearerAuth('tok123').apply({ 'Content-Type': 'application/json' }),
    );
    expect(headers['Authorization']).toBe('Bearer tok123');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('xApiKeyAuth 注入 x-api-key 头', async () => {
    const headers = await Effect.runPromise(xApiKeyAuth('key456').apply({}));
    expect(headers['x-api-key']).toBe('key456');
  });

  it('noAuth 透传 headers', async () => {
    const headers = await Effect.runPromise(noAuth().apply({ 'X-Custom': 'v' }));
    expect(headers['X-Custom']).toBe('v');
  });
});

// ============================================================================
// Framing 轴
// ============================================================================

describe('Framing 轴', () => {
  it('openaiFraming.wrapSystemPrompt 生成 system message', () => {
    expect(openaiFraming.wrapSystemPrompt('be nice')).toEqual({
      role: 'system',
      content: 'be nice',
    });
  });

  it('anthropicFraming.wrapSystemPrompt 返回纯字符串', () => {
    expect(anthropicFraming.wrapSystemPrompt('be nice')).toBe('be nice');
  });

  it('openaiFraming.wrapToolResult 生成 tool role message', () => {
    expect(openaiFraming.wrapToolResult('tc1', 'ok')).toEqual({
      role: 'tool',
      tool_call_id: 'tc1',
      content: 'ok',
    });
  });

  it('openaiFraming.extractToolCalls 解析 tool_calls 数组', () => {
    const msg = {
      role: 'assistant',
      tool_calls: [
        {
          id: 'tc1',
          type: 'function',
          function: { name: 'f', arguments: '{"a":1}' },
        },
      ],
    };
    const tcs = openaiFraming.extractToolCalls(msg);
    expect(tcs).toHaveLength(1);
    expect(tcs[0].name).toBe('f');
    expect(tcs[0].arguments).toEqual({ a: 1 });
  });

  it('anthropicFraming.extractToolCalls 解析 tool_use blocks', () => {
    const msg = {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'tu1', name: 'g', input: { b: 2 } }],
    };
    const tcs = anthropicFraming.extractToolCalls(msg);
    expect(tcs).toHaveLength(1);
    expect(tcs[0].name).toBe('g');
    expect(tcs[0].arguments).toEqual({ b: 2 });
  });
});

// ============================================================================
// Framing 轴 — Gemini（Task 4.6 批次 4 / P6 补强）
// ============================================================================
//
// geminiFraming 在 framing.ts 中实现，但原 route.test.ts 仅覆盖 openai /
// anthropic 两族 framing。此处补充 Gemini framing 的 wrap / extract 各项，
// 确保函数签名与行为不回归。

describe('Framing 轴 (Gemini)', () => {
  it('wrapSystemPrompt 返回 {systemInstruction:{parts:[{text}]}}', () => {
    expect(geminiFraming.wrapSystemPrompt('be nice')).toEqual({
      systemInstruction: { parts: [{ text: 'be nice' }] },
    });
  });

  it("wrapUserMessage 返回 {role:'user', parts:[{text}]}", () => {
    expect(geminiFraming.wrapUserMessage('hi')).toEqual({
      role: 'user',
      parts: [{ text: 'hi' }],
    });
  });

  it("wrapAssistantMessage 无 toolCalls 时返回 {role:'model', parts:[{text}]}", () => {
    expect(geminiFraming.wrapAssistantMessage('hello')).toEqual({
      role: 'model',
      parts: [{ text: 'hello' }],
    });
  });

  it('wrapAssistantMessage 含 toolCalls 时追加 functionCall parts', () => {
    const msg = geminiFraming.wrapAssistantMessage('text', [
      { id: 'f1', name: 'f', arguments: { a: 1 } },
    ]) as { role: string; parts: ReadonlyArray<Record<string, unknown>> };
    expect(msg.role).toBe('model');
    expect(msg.parts[0]).toEqual({ text: 'text' });
    expect(msg.parts[1]).toEqual({
      functionCall: { name: 'f', args: { a: 1 } },
    });
  });

  it("wrapToolResult 返回 {role:'function', parts:[{functionResponse}]}", () => {
    const msg = geminiFraming.wrapToolResult('fc1', 'ok') as {
      role: string;
      parts: ReadonlyArray<{
        functionResponse: { name: string; response: { content: string } };
      }>;
    };
    expect(msg.role).toBe('function');
    expect(msg.parts[0].functionResponse.name).toBe('fc1');
    expect(msg.parts[0].functionResponse.response.content).toBe('ok');
  });

  it('wrapToolResult 非字符串 result 序列化为 JSON', () => {
    const msg = geminiFraming.wrapToolResult('fc1', { k: 1 }) as {
      parts: ReadonlyArray<{
        functionResponse: { name: string; response: { content: string } };
      }>;
    };
    expect(msg.parts[0].functionResponse.response.content).toBe('{"k":1}');
  });

  it('extractTextContent 拼接 parts 中的 text 字段', () => {
    const msg = { parts: [{ text: 'a' }, { text: 'b' }, { other: 'x' }] };
    expect(geminiFraming.extractTextContent(msg)).toBe('ab');
  });

  it('extractTextContent 非 parts 对象返回空字符串', () => {
    expect(geminiFraming.extractTextContent('plain')).toBe('');
    expect(geminiFraming.extractTextContent(null)).toBe('');
    expect(geminiFraming.extractTextContent({})).toBe('');
  });

  it('extractToolCalls 解析 parts 中的 functionCall', () => {
    const msg = {
      role: 'model',
      parts: [
        { text: 'thinking...' },
        { functionCall: { name: 'f', args: { x: 1 } } },
        { functionCall: { name: 'g', args: { y: 2 } } },
      ],
    };
    const tcs = geminiFraming.extractToolCalls(msg);
    expect(tcs).toHaveLength(2);
    expect(tcs[0].name).toBe('f');
    expect(tcs[0].arguments).toEqual({ x: 1 });
    // Gemini 无独立 tool call id，framing 用 name 作 id
    expect(tcs[0].id).toBe('f');
    expect(tcs[1].name).toBe('g');
    expect(tcs[1].arguments).toEqual({ y: 2 });
  });

  it('extractToolCalls 无 parts 字段时返回空数组', () => {
    expect(geminiFraming.extractToolCalls({})).toEqual([]);
    expect(geminiFraming.extractToolCalls(null)).toEqual([]);
  });

  it('extractToolCalls functionCall.args 非对象时回退为空对象', () => {
    const msg = { parts: [{ functionCall: { name: 'f', args: 'not-obj' } }] };
    const tcs = geminiFraming.extractToolCalls(msg);
    expect(tcs).toHaveLength(1);
    expect(tcs[0].arguments).toEqual({});
  });
});

// ============================================================================
// Protocol formatRequest
// ============================================================================

describe('Protocol formatRequest', () => {
  it('openaiChatProtocol: system 作为首条 message', () => {
    const p = makeOpenAIChatProtocol();
    const body = p.formatRequest(makeProviderReq({ systemPrompt: 'be nice' })) as Record<
      string,
      unknown
    >;
    expect(body.model).toBe('gpt-4');
    expect(body.stream).toBe(false);
    const messages = body.messages as Array<Record<string, unknown>>;
    expect(messages[0]).toEqual({ role: 'system', content: 'be nice' });
    expect(messages[1]).toEqual({ role: 'user', content: 'hello' });
  });

  it('openaiChatProtocol: 无 systemPrompt 时 messages 仅含用户消息', () => {
    const body = openaiChatProtocol.formatRequest(makeProviderReq()) as Record<string, unknown>;
    expect(body.messages).toEqual([{ role: 'user', content: 'hello' }]);
  });

  it('openaiChatProtocol: tools 非空时写入 body.tools', () => {
    const body = openaiChatProtocol.formatRequest(
      makeProviderReq({ tools: [{ name: 'f' }] }),
    ) as Record<string, unknown>;
    expect(body.tools).toEqual([{ name: 'f' }]);
  });

  it('anthropicMessagesProtocol: system 作为顶层字段，messages 跳过 system 角色', () => {
    const p = makeAnthropicMessagesProtocol();
    const body = p.formatRequest(makeProviderReq({ systemPrompt: 'be nice' })) as Record<
      string,
      unknown
    >;
    expect(body.system).toBe('be nice');
    const messages = body.messages as Array<Record<string, unknown>>;
    expect(messages.every((m) => m.role !== 'system')).toBe(true);
  });

  it('openaiCompatibleChatProtocol: 与 openai-chat 同构', () => {
    const body = openaiCompatibleChatProtocol.formatRequest(makeProviderReq()) as Record<
      string,
      unknown
    >;
    expect(body.model).toBe('gpt-4');
    expect(body.messages).toEqual([{ role: 'user', content: 'hello' }]);
  });
});

// ============================================================================
// Protocol parseStreamChunk — OpenAI Chat
// ============================================================================

describe('Protocol parseStreamChunk (OpenAI)', () => {
  it('解析非流式响应 message.content + finish_reason + usage', () => {
    const p = makeOpenAIChatProtocol();
    const partials = p.parseStreamChunk({
      choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
    const merged: Record<string, unknown> = {};
    for (const part of partials) Object.assign(merged, part);
    expect(merged.text).toBe('hi');
    expect(merged.stopReason).toBe('stop');
    expect(merged.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
  });

  it('解析流式 delta.content 增量', () => {
    const p = makeOpenAIChatProtocol();
    const partials = p.parseStreamChunk({
      choices: [{ delta: { content: 'hello' } }],
    });
    expect(partials).toEqual([{ text: 'hello' }]);
  });

  it('解析 reasoning_content / reasoning 为 thinking', () => {
    const p = makeOpenAIChatProtocol();
    const r1 = p.parseStreamChunk({ choices: [{ delta: { reasoning_content: 'th1' } }] });
    expect(r1).toEqual([{ thinking: 'th1' }]);
    const p2 = makeOpenAIChatProtocol();
    const r2 = p2.parseStreamChunk({ choices: [{ delta: { reasoning: 'th2' } }] });
    expect(r2).toEqual([{ thinking: 'th2' }]);
  });

  it('流式 tool_calls 跨 chunk 累积，finish_reason=tool_calls 时 flush', () => {
    const p = makeOpenAIChatProtocol();
    p.parseStreamChunk({
      choices: [
        {
          delta: {
            tool_calls: [{ index: 0, id: 'call_1', function: { name: 'f', arguments: '{"a":' } }],
          },
        },
      ],
    });
    p.parseStreamChunk({
      choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '1}' } }] } }],
    });
    const partials = p.parseStreamChunk({
      choices: [{ finish_reason: 'tool_calls' }],
    });
    const tcPart = partials.find((x) => x.toolCalls);
    expect(tcPart?.toolCalls).toEqual([{ id: 'call_1', name: 'f', arguments: { a: 1 } }]);
    expect(tcPart?.stopReason).toBe('tool_calls');
  });

  it('parseToolCall 解析 OpenAI tool_call 结构', () => {
    const p = makeOpenAIChatProtocol();
    const tcs = p.parseToolCall({
      id: 'x',
      type: 'function',
      function: { name: 'f', arguments: '{"k":"v"}' },
    });
    expect(tcs).toEqual([{ id: 'x', name: 'f', arguments: { k: 'v' } }]);
  });

  it('parseToolCall 容错无效 JSON arguments', () => {
    const p = makeOpenAIChatProtocol();
    const tcs = p.parseToolCall({
      id: 'x',
      function: { name: 'f', arguments: 'not-json' },
    });
    expect(tcs).toHaveLength(1);
    expect(tcs[0].arguments).toHaveProperty('_error');
  });
});

// ============================================================================
// Protocol parseStreamChunk — Anthropic Messages
// ============================================================================

