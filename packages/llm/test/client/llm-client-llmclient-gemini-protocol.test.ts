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

