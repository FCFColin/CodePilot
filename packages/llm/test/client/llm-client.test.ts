// packages/llm/test/client/llm-client.test.ts
// Task 12.1/12.2: LLMClient.generate / stream 集成测试
//
// 验证点：
// - generate: mock fetch 返回非流式 OpenAI 响应 → LLMResponse
// - generate: 解析 tool_calls → LLMResponse.toolCalls
// - generate: bearer 认证头注入到 fetch 请求
// - generate: HTTP 非 2xx → LLMError
// - generate: fetch 抛错 → LLMError
// - stream: SSE 流解析为 text-delta + finish
// - stream: [DONE] 触发 finish
// - stream: tool-call part
//
// Task 4.6 批次 4 / P6 补强：
// - openai-responses: generate + stream 端到端
// - gemini: generate + stream 端到端

import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';
import { Effect, Stream, Layer } from 'effect';
import { makeLLMClient } from '../../src/client/client';
import { LLM, LLMLive, RouteConfig } from '../../src/client/service';
import {
  makeRoute,
  bearerAuth,
  xApiKeyAuth,
  apiKeyAuth,
  makeEndpoint,
  openaiFraming,
  anthropicFraming,
  geminiFraming,
} from '../../src/route';

// ── 辅助：构造 openai-chat Route ──
const buildRoute = () =>
  Effect.runPromise(
    makeRoute({
      protocol: 'openai-chat',
      endpoint: makeEndpoint({ baseUrl: 'https://api.openai.com' }),
      auth: bearerAuth('test-token'),
      framing: openaiFraming,
    }),
  );

const baseReq = {
  model: 'gpt-4',
  messages: [{ role: 'user', content: 'hello' }],
};

const originalFetch = globalThis.fetch;

beforeEach(() => {
  globalThis.fetch = originalFetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** 构造 JSON Response */
const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// ============================================================================
// LLMClient.generate
// ============================================================================

describe('LLMClient.generate', () => {
  it('解析非流式 OpenAI 响应返回 LLMResponse', async () => {
    const route = await buildRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        jsonResponse({
          choices: [{ message: { content: 'hi there' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 8, completion_tokens: 3 },
        }),
      ),
    ) as unknown as typeof fetch;

    const res = await Effect.runPromise(client.generate(baseReq));
    expect(res.content).toBe('hi there');
    expect(res.finishReason).toBe('stop');
    expect(res.usage.promptTokens).toBe(8);
    expect(res.usage.completionTokens).toBe(3);
    expect(res.toolCalls).toEqual([]);
  });

  it('解析 tool_calls 响应', async () => {
    const route = await buildRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        jsonResponse({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    id: 'call_1',
                    function: { name: 'f', arguments: '{"a":1}' },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        }),
      ),
    ) as unknown as typeof fetch;

    const res = await Effect.runPromise(client.generate(baseReq));
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls[0].name).toBe('f');
    expect(res.toolCalls[0].args).toEqual({ a: 1 });
    expect(res.finishReason).toBe('tool-calls');
  });

  it('bearer 认证头注入到 fetch 请求', async () => {
    const route = await buildRoute();
    const client = makeLLMClient(route);
    const fetchMock = mock((_url: string, _init?: RequestInit) =>
      Promise.resolve(
        jsonResponse({
          choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
        }),
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await Effect.runPromise(client.generate(baseReq));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0];
    const url = call[0] as string;
    const init = call[1] as RequestInit;
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const headers = init.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer test-token');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('HTTP 非 2xx 返回 LLMError', async () => {
    const route = await buildRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response('err', { status: 500, statusText: 'Internal' })),
    ) as unknown as typeof fetch;

    await expect(Effect.runPromise(client.generate(baseReq))).rejects.toThrow(/HTTP 500/);
  });

  it('fetch 抛错时返回 LLMError', async () => {
    const route = await buildRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.reject(new Error('failed to fetch')),
    ) as unknown as typeof fetch;

    await expect(Effect.runPromise(client.generate(baseReq))).rejects.toThrow(
      /generate\.fetch failed/,
    );
  });
});

// ============================================================================
// LLMClient.stream
// ============================================================================

/** 构造 SSE ReadableStream（模块级 helper，供多个 describe 块复用） */
const sseBody = (chunks: unknown[]): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        const line = c === '[DONE]' ? 'data: [DONE]' : `data: ${JSON.stringify(c)}`;
        controller.enqueue(encoder.encode(`${line}\n\n`));
      }
      controller.close();
    },
  });
};

describe('LLMClient.stream', () => {
  it('解析 SSE 流为 text-delta + finish', async () => {
    const route = await buildRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          sseBody([
            { choices: [{ delta: { content: 'hel' } }] },
            { choices: [{ delta: { content: 'lo' } }] },
            { choices: [{ finish_reason: 'stop' }] },
            '[DONE]',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
      ),
    ) as unknown as typeof fetch;

    const stream = await Effect.runPromise(client.stream(baseReq));
    const chunk = await Effect.runPromise(Stream.runCollect(stream));
    const parts = Array.from(chunk as Iterable<unknown>);
    const texts = parts
      .filter((p) => (p as { type: string }).type === 'text-delta')
      .map((p) => (p as { text: string }).text);
    expect(texts.join('')).toBe('hello');
    expect(parts.some((p) => (p as { type: string }).type === 'finish')).toBe(true);
  });

  it('[DONE] 帧触发 finish part', async () => {
    const route = await buildRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(sseBody(['[DONE]']), { status: 200 })),
    ) as unknown as typeof fetch;

    const stream = await Effect.runPromise(client.stream(baseReq));
    const chunk = await Effect.runPromise(Stream.runCollect(stream));
    const parts = Array.from(chunk as Iterable<unknown>);
    expect((parts[parts.length - 1] as { type: string }).type).toBe('finish');
  });

  it('流式 tool-call part', async () => {
    const route = await buildRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          sseBody([
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'c1',
                        function: { name: 'f', arguments: '{"x":1}' },
                      },
                    ],
                  },
                },
              ],
            },
            { choices: [{ finish_reason: 'tool_calls' }] },
            '[DONE]',
          ]),
          { status: 200 },
        ),
      ),
    ) as unknown as typeof fetch;

    const stream = await Effect.runPromise(client.stream(baseReq));
    const chunk = await Effect.runPromise(Stream.runCollect(stream));
    const parts = Array.from(chunk as Iterable<unknown>);
    const tc = parts.find((p) => (p as { type: string }).type === 'tool-call') as {
      toolCall: { name: string; args: unknown };
    };
    expect(tc).toBeDefined();
    expect(tc.toolCall.name).toBe('f');
    expect(tc.toolCall.args).toEqual({ x: 1 });
  });

  it('HTTP 非 2xx 返回 LLMError', async () => {
    const route = await buildRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response('err', { status: 429 })),
    ) as unknown as typeof fetch;

    await expect(Effect.runPromise(client.stream(baseReq))).rejects.toThrow(/HTTP 429/);
  });
});

// ============================================================================
// LLMClient — OpenAI Responses protocol 端到端（Task 4.6 批次 4 / P6）
// ============================================================================
//
// 验证 openai-responses protocol 在 client.generate / client.stream 完整路径
// （formatRequest → fetch → parseStreamChunk → LLMResponse / LLMStreamPart）
// 上的行为。当前 client.test.ts 仅 openai-chat 走完整路径。

describe('LLMClient — OpenAI Responses protocol', () => {
  const buildResponsesRoute = () =>
    Effect.runPromise(
      makeRoute({
        protocol: 'openai-responses',
        endpoint: makeEndpoint({ baseUrl: 'https://api.openai.com' }),
        auth: bearerAuth('resp-token'),
        framing: openaiFraming,
      }),
    );

  it('generate: response.completed 一次性返回 content + usage', async () => {
    const route = await buildResponsesRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        jsonResponse({
          type: 'response.completed',
          response: {
            status: 'completed',
            usage: { input_tokens: 12, output_tokens: 6 },
          },
          // 非流式响应可能直接含 output（这里用 candidates 形态模拟）
          // 实际 Responses API 非流式响应结构更复杂，但 parseStreamChunk 只
          // 关心 type 字段，所以这里用最小结构验证 usage / stopReason 路径
        }),
      ),
    ) as unknown as typeof fetch;

    const res = await Effect.runPromise(client.generate(baseReq));
    expect(res.finishReason).toBe('stop');
    expect(res.usage.promptTokens).toBe(12);
    expect(res.usage.completionTokens).toBe(6);
  });

  it('stream: response.output_text.delta 流式累积 → text-delta + finish', async () => {
    const route = await buildResponsesRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          sseBody([
            { type: 'response.output_text.delta', delta: 'hel' },
            { type: 'response.output_text.delta', delta: 'lo' },
            {
              type: 'response.completed',
              response: { status: 'completed' },
            },
            '[DONE]',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
      ),
    ) as unknown as typeof fetch;

    const stream = await Effect.runPromise(client.stream(baseReq));
    const chunk = await Effect.runPromise(Stream.runCollect(stream));
    const parts = Array.from(chunk as Iterable<unknown>);
    const texts = parts
      .filter((p) => (p as { type: string }).type === 'text-delta')
      .map((p) => (p as { text: string }).text);
    expect(texts.join('')).toBe('hello');
    expect(parts.some((p) => (p as { type: string }).type === 'finish')).toBe(true);
  });

  it('stream: function_call 累积 → tool-call part', async () => {
    const route = await buildResponsesRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          sseBody([
            {
              type: 'response.output_item.added',
              output_index: 0,
              item: { type: 'function_call', call_id: 'rc1', name: 'rf' },
            },
            {
              type: 'response.function_call_arguments.delta',
              output_index: 0,
              delta: '{"k":',
            },
            {
              type: 'response.function_call_arguments.delta',
              output_index: 0,
              delta: '9}',
            },
            {
              type: 'response.completed',
              response: { status: 'completed' },
            },
            '[DONE]',
          ]),
          { status: 200 },
        ),
      ),
    ) as unknown as typeof fetch;

    const stream = await Effect.runPromise(client.stream(baseReq));
    const chunk = await Effect.runPromise(Stream.runCollect(stream));
    const parts = Array.from(chunk as Iterable<unknown>);
    const tc = parts.find((p) => (p as { type: string }).type === 'tool-call') as {
      toolCall: { name: string; args: unknown };
    };
    expect(tc).toBeDefined();
    expect(tc.toolCall.name).toBe('rf');
    expect(tc.toolCall.args).toEqual({ k: 9 });
    // finishReason 应映射为 tool-calls（有 toolCalls 且 status=completed）
    const finishPart = parts.find((p) => (p as { type: string }).type === 'finish') as {
      finishReason: string;
    };
    expect(finishPart.finishReason).toBe('tool-calls');
  });

  it('bearer 认证头注入到 fetch 请求（openai-responses）', async () => {
    const route = await buildResponsesRoute();
    const client = makeLLMClient(route);
    const fetchMock = mock((_url: string, _init?: RequestInit) =>
      Promise.resolve(
        jsonResponse({
          type: 'response.completed',
          response: { status: 'completed' },
        }),
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await Effect.runPromise(client.generate(baseReq));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0];
    const url = call[0] as string;
    const init = call[1] as RequestInit;
    // openai-responses 的默认 path 是 /v1/responses
    expect(url).toBe('https://api.openai.com/v1/responses');
    const headers = init.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer resp-token');
    expect(headers['Content-Type']).toBe('application/json');
  });
});

// ============================================================================
// LLMClient — Gemini protocol 端到端（Task 4.6 批次 4 / P6）
// ============================================================================

describe('LLMClient — Gemini protocol', () => {
  const buildGeminiRoute = () =>
    Effect.runPromise(
      makeRoute({
        protocol: 'gemini',
        endpoint: makeEndpoint({ baseUrl: 'https://generativelanguage.googleapis.com' }),
        auth: bearerAuth('gem-token'),
        framing: geminiFraming,
      }),
    );

  it('generate: candidates 文本 + finishReason STOP + usageMetadata', async () => {
    const route = await buildGeminiRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        jsonResponse({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'hi from gemini' }] },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: {
            promptTokenCount: 7,
            candidatesTokenCount: 3,
            totalTokenCount: 10,
          },
        }),
      ),
    ) as unknown as typeof fetch;

    const res = await Effect.runPromise(client.generate(baseReq));
    expect(res.content).toBe('hi from gemini');
    expect(res.finishReason).toBe('stop');
    expect(res.usage.promptTokens).toBe(7);
    expect(res.usage.completionTokens).toBe(3);
  });

  it("generate: functionCall part → toolCalls + finishReason='tool-calls'", async () => {
    const route = await buildGeminiRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        jsonResponse({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'gf', args: { p: 42 } } }],
              },
              finishReason: 'STOP',
            },
          ],
        }),
      ),
    ) as unknown as typeof fetch;

    const res = await Effect.runPromise(client.generate(baseReq));
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls[0].name).toBe('gf');
    expect(res.toolCalls[0].args).toEqual({ p: 42 });
    expect(res.finishReason).toBe('tool-calls');
  });

  it('stream: candidates.content.parts.text 流式累积', async () => {
    const route = await buildGeminiRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          sseBody([
            {
              candidates: [{ content: { role: 'model', parts: [{ text: 'hel' }] } }],
            },
            {
              candidates: [{ content: { role: 'model', parts: [{ text: 'lo' }] } }],
            },
            {
              candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }],
              usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 2 },
            },
            '[DONE]',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
      ),
    ) as unknown as typeof fetch;

    const stream = await Effect.runPromise(client.stream(baseReq));
    const chunk = await Effect.runPromise(Stream.runCollect(stream));
    const parts = Array.from(chunk as Iterable<unknown>);
    const texts = parts
      .filter((p) => (p as { type: string }).type === 'text-delta')
      .map((p) => (p as { text: string }).text);
    expect(texts.join('')).toBe('hello');
    expect(parts.some((p) => (p as { type: string }).type === 'finish')).toBe(true);
  });

  it('stream: functionCall part → tool-call part', async () => {
    const route = await buildGeminiRoute();
    const client = makeLLMClient(route);
    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          sseBody([
            {
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ functionCall: { name: 'gf', args: { q: 5 } } }],
                  },
                  finishReason: 'STOP',
                },
              ],
            },
            '[DONE]',
          ]),
          { status: 200 },
        ),
      ),
    ) as unknown as typeof fetch;

    const stream = await Effect.runPromise(client.stream(baseReq));
    const chunk = await Effect.runPromise(Stream.runCollect(stream));
    const parts = Array.from(chunk as Iterable<unknown>);
    const tc = parts.find((p) => (p as { type: string }).type === 'tool-call') as {
      toolCall: { name: string; args: unknown };
    };
    expect(tc).toBeDefined();
    expect(tc.toolCall.name).toBe('gf');
    expect(tc.toolCall.args).toEqual({ q: 5 });
  });

  it('URL 包含 /v1beta/models/{model}:streamGenerateContent（gemini endpoint）', async () => {
    const route = await buildGeminiRoute();
    const client = makeLLMClient(route);
    const fetchMock = mock((_url: string, _init?: RequestInit) =>
      Promise.resolve(
        jsonResponse({
          candidates: [{ content: { parts: [{ text: 'x' }] }, finishReason: 'STOP' }],
        }),
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await Effect.runPromise(client.generate({ ...baseReq, model: 'gemini-1.5-pro' }));
    const call = fetchMock.mock.calls[0];
    const url = call[0] as string;
    expect(url).toContain('/v1beta/models/gemini-1.5-pro:streamGenerateContent');
  });
});

// ============================================================================
// LLMLive + RouteConfig + 非 openai-chat protocol 组合测试（Task 4.6 批次 4 / P6 步骤 6.3）
// ============================================================================
//
// 已有 generate-object.test.ts 覆盖 LLMLive + RouteConfig + openai-chat + generateObject
// 路径，此处补齐 LLMLive（高层 LLM Service）+ RouteConfig 解析 4 种非 openai-chat protocol
// 的 Route + generate / stream 完整端到端。验证 LLMLive 通过 RouteConfig 解析 Route、
// makeLLMClient 执行 fetch、protocol.parseStreamChunk 合并 LLMResponse / LLMStreamPart
// 的端到端链路（用 mock fetch，不真实调用 API）。

describe('LLMLive + RouteConfig — 非 openai-chat protocol 组合', () => {
  /** 构造 RouteConfig Layer，固定返回指定 Route */
  const routeConfigLayer = (route: Awaited<ReturnType<typeof buildRoute>>) =>
    Layer.succeed(
      RouteConfig,
      RouteConfig.of({
        resolve: (_model: string) => Effect.succeed(route),
      }),
    );

  /** 用 Layer.provide(LLMLive, routeConfigLayer) 注入 RouteConfig */
  const provideLLM = (route: Awaited<ReturnType<typeof buildRoute>>) =>
    Layer.provide(LLMLive, routeConfigLayer(route));

  // ── openai-responses ──
  it('LLMLive + openai-responses RouteConfig → generate → LLMResponse', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'openai-responses',
        endpoint: makeEndpoint({ baseUrl: 'https://api.openai.com' }),
        auth: bearerAuth('resp-svc-token'),
        framing: openaiFraming,
      }),
    );
    const llmLayer = provideLLM(route);

    globalThis.fetch = mock(() =>
      Promise.resolve(
        jsonResponse({
          type: 'response.completed',
          response: {
            status: 'completed',
            usage: { input_tokens: 10, output_tokens: 4 },
          },
        }),
      ),
    ) as unknown as typeof fetch;

    const program = Effect.gen(function* () {
      const llm = yield* LLM;
      return yield* llm.generate({
        model: 'gpt-4o',
        messages: [{ role: 'user', content: 'hi' }],
      });
    });
    const res = await Effect.runPromise(Effect.provide(program, llmLayer));
    expect(res.finishReason).toBe('stop');
    expect(res.usage.promptTokens).toBe(10);
    expect(res.usage.completionTokens).toBe(4);
  });

  it('LLMLive + openai-responses RouteConfig → stream → text-delta parts', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'openai-responses',
        endpoint: makeEndpoint({ baseUrl: 'https://api.openai.com' }),
        auth: bearerAuth('resp-svc-token'),
        framing: openaiFraming,
      }),
    );
    const llmLayer = provideLLM(route);

    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          sseBody([
            { type: 'response.output_text.delta', delta: 'he' },
            { type: 'response.output_text.delta', delta: 'y' },
            { type: 'response.completed', response: { status: 'completed' } },
            '[DONE]',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
      ),
    ) as unknown as typeof fetch;

    const program = Effect.gen(function* () {
      const llm = yield* LLM;
      const stream = yield* llm.stream({
        model: 'gpt-4o',
        messages: [{ role: 'user', content: 'hi' }],
      });
      return yield* Stream.runCollect(stream);
    });
    const chunk = await Effect.runPromise(Effect.provide(program, llmLayer));
    const parts = Array.from(chunk as Iterable<unknown>);
    const texts = parts
      .filter((p) => (p as { type: string }).type === 'text-delta')
      .map((p) => (p as { text: string }).text);
    expect(texts.join('')).toBe('hey');
    expect(parts.some((p) => (p as { type: string }).type === 'finish')).toBe(true);
  });

  // ── anthropic-messages ──
  //
  // 注：V2 anthropic-messages protocol 的 parseStreamChunk 仅处理流式事件
  // （message_start / content_block_delta / message_delta / message_stop 等），
  // 不处理非流式响应的 { id, content: [...], stop_reason, usage } 整体 message
  // 结构。这是 V2 protocol 实现的设计限制（与 openai-chat 的 parseStreamChunk
  // 同时支持流式 chunk 与非流式 message 不同）。因此此处只验证 stream 路径，
  // generate 路径的端到端测试留给后续 protocol 层补全后再补。

  it('LLMLive + anthropic-messages RouteConfig → stream → text-delta + finish', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'anthropic-messages',
        endpoint: makeEndpoint({ baseUrl: 'https://api.anthropic.com' }),
        auth: xApiKeyAuth('anthropic-key'),
        framing: anthropicFraming,
      }),
    );
    const llmLayer = provideLLM(route);

    const fetchMock = mock((_url: string, _init?: RequestInit) =>
      Promise.resolve(
        new Response(
          sseBody([
            {
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: 'hel' },
            },
            {
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: 'lo' },
            },
            { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
            { type: 'message_stop' },
            '[DONE]',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const program = Effect.gen(function* () {
      const llm = yield* LLM;
      const stream = yield* llm.stream({
        model: 'claude-3',
        messages: [{ role: 'user', content: 'hi' }],
      });
      return yield* Stream.runCollect(stream);
    });
    const chunk = await Effect.runPromise(Effect.provide(program, llmLayer));
    const parts = Array.from(chunk as Iterable<unknown>);
    const texts = parts
      .filter((p) => (p as { type: string }).type === 'text-delta')
      .map((p) => (p as { text: string }).text);
    expect(texts.join('')).toBe('hello');
    expect(parts.some((p) => (p as { type: string }).type === 'finish')).toBe(true);

    // 验证 x-api-key 认证头注入 + URL 路径
    const call = fetchMock.mock.calls[0];
    const url = call[0] as string;
    const init = call[1] as RequestInit;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('anthropic-key');
  });

  // ── gemini ──
  it('LLMLive + gemini RouteConfig → generate → LLMResponse', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'gemini',
        endpoint: makeEndpoint({ baseUrl: 'https://generativelanguage.googleapis.com' }),
        auth: apiKeyAuth('gemini-key'),
        framing: geminiFraming,
      }),
    );
    const llmLayer = provideLLM(route);

    const fetchMock = mock((_url: string, _init?: RequestInit) =>
      Promise.resolve(
        jsonResponse({
          candidates: [
            {
              content: { parts: [{ text: 'gemini hi' }], role: 'model' },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 3 },
        }),
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const program = Effect.gen(function* () {
      const llm = yield* LLM;
      return yield* llm.generate({
        model: 'gemini-1.5-pro',
        messages: [{ role: 'user', content: 'hi' }],
      });
    });
    const res = await Effect.runPromise(Effect.provide(program, llmLayer));
    expect(res.content).toBe('gemini hi');
    expect(res.finishReason).toBe('stop');
    expect(res.usage.promptTokens).toBe(6);
    expect(res.usage.completionTokens).toBe(3);

    // 验证 URL 路径 + x-goog-api-key header 注入（Gemini 推荐认证方式）
    const call = fetchMock.mock.calls[0];
    const url = call[0] as string;
    const init = call[1] as RequestInit;
    expect(url).toContain('/v1beta/models/gemini-1.5-pro:streamGenerateContent');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('gemini-key');
  });

  it('LLMLive + gemini RouteConfig → stream → text-delta + finish', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'gemini',
        endpoint: makeEndpoint({ baseUrl: 'https://generativelanguage.googleapis.com' }),
        auth: apiKeyAuth('gemini-key'),
        framing: geminiFraming,
      }),
    );
    const llmLayer = provideLLM(route);

    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          sseBody([
            {
              candidates: [
                {
                  content: { parts: [{ text: 'gem' }], role: 'model' },
                },
              ],
            },
            {
              candidates: [
                {
                  content: { parts: [{ text: 'ini' }], role: 'model' },
                  finishReason: 'STOP',
                },
              ],
            },
            '[DONE]',
          ]),
          { status: 200 },
        ),
      ),
    ) as unknown as typeof fetch;

    const program = Effect.gen(function* () {
      const llm = yield* LLM;
      const stream = yield* llm.stream({
        model: 'gemini-1.5-pro',
        messages: [{ role: 'user', content: 'hi' }],
      });
      return yield* Stream.runCollect(stream);
    });
    const chunk = await Effect.runPromise(Effect.provide(program, llmLayer));
    const parts = Array.from(chunk as Iterable<unknown>);
    const texts = parts
      .filter((p) => (p as { type: string }).type === 'text-delta')
      .map((p) => (p as { text: string }).text);
    expect(texts.join('')).toBe('gemini');
    expect(parts.some((p) => (p as { type: string }).type === 'finish')).toBe(true);
  });

  // ── openai-compatible-chat ──
  it('LLMLive + openai-compatible-chat RouteConfig → generate → LLMResponse', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'openai-compatible-chat',
        endpoint: makeEndpoint({ baseUrl: 'https://api.deepseek.com' }),
        auth: bearerAuth('ds-key'),
        framing: openaiFraming,
      }),
    );
    const llmLayer = provideLLM(route);

    const fetchMock = mock((_url: string, _init?: RequestInit) =>
      Promise.resolve(
        jsonResponse({
          choices: [{ message: { content: 'ds hi' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 4, completion_tokens: 2 },
        }),
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const program = Effect.gen(function* () {
      const llm = yield* LLM;
      return yield* llm.generate({
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'hi' }],
      });
    });
    const res = await Effect.runPromise(Effect.provide(program, llmLayer));
    expect(res.content).toBe('ds hi');
    expect(res.finishReason).toBe('stop');

    // 验证 URL 与 baseUrl 一致（openai-compatible-chat 走 /v1/chat/completions）
    const call = fetchMock.mock.calls[0];
    const url = call[0] as string;
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
    const init = call[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer ds-key');
  });

  // ── RouteConfig 解析失败传播 ──
  it('LLMLive + RouteConfig.resolve 失败 → 传播错误', async () => {
    // 构造一个 resolve 直接失败的 RouteConfig，验证 LLMLive 透传错误
    const routeConfigLayerFail = Layer.succeed(
      RouteConfig,
      RouteConfig.of({
        resolve: (_model: string) =>
          Effect.fail({
            _tag: 'LLMError',
            message: 'unknown model: unknown-model',
            model: 'unknown-model',
          } as never),
      }),
    );
    const llmLayer = Layer.provide(LLMLive, routeConfigLayerFail);

    globalThis.fetch = mock(() =>
      Promise.resolve(jsonResponse({ choices: [] })),
    ) as unknown as typeof fetch;

    const program = Effect.gen(function* () {
      const llm = yield* LLM;
      return yield* llm.generate({
        model: 'unknown-model',
        messages: [{ role: 'user', content: 'hi' }],
      });
    });
    await expect(Effect.runPromise(Effect.provide(program, llmLayer))).rejects.toThrow(
      /unknown model/,
    );
  });
});
