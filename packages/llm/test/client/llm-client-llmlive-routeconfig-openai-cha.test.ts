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

/** 构造 JSON Response */
const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// ============================================================================
// LLMClient.generate
// ============================================================================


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

