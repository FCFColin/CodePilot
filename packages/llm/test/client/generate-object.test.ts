// packages/llm/test/client/generate-object.test.ts
// Task 12.2: generateObject 强制 tool call 结构化输出测试
//
// 验证点：
// - generateObjectImpl 成功解码 tool call args 为 A
// - 构造的 LLMRequest 含 __generateObject__ tool + 强制 toolChoice
// - 模型未调用强制 tool → LLMError
// - Schema 解码失败 → LLMError
// - 通过 LLM Service (Layer.succeed stub) 端到端
// - 通过 LLMLive + RouteConfig + mock fetch 完整端到端

import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';
import { Effect, Layer, Schema, Stream } from 'effect';
import { generateObjectImpl, GENERATE_OBJECT_TOOL_NAME } from '../../src/client/generate-object';
import { LLM, LLMError, LLMLive, RouteConfig } from '../../src/client/service';
import type { LLMRequest, LLMResponse } from '../../src/client/types';
import { makeRoute, bearerAuth, makeEndpoint, openaiFraming } from '../../src/route';

const Point = Schema.Struct({ x: Schema.Number, y: Schema.Number });

/** 构造含 __generateObject__ tool call 的成功响应 */
const okResponse = (args: unknown): LLMResponse => ({
  content: '',
  toolCalls: [{ id: 'call_1', name: GENERATE_OBJECT_TOOL_NAME, args }],
  usage: { promptTokens: 0, completionTokens: 0 },
  finishReason: 'tool-calls',
});

const originalFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = originalFetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ============================================================================
// generateObjectImpl — 单元测试（stub generate dep）
// ============================================================================

describe('generateObjectImpl — 强制 tool call', () => {
  it('成功解码 tool call args 为 A', async () => {
    const generate = (_req: LLMRequest) => Effect.succeed(okResponse({ x: 1, y: 2 }));
    const result = await Effect.runPromise(
      generateObjectImpl(
        {
          model: 'gpt-4',
          messages: [{ role: 'user', content: 'give point' }],
          schema: Point,
        },
        { generate },
      ),
    );
    expect(result).toEqual({ x: 1, y: 2 });
  });

  it('构造的 LLMRequest 含 __generateObject__ tool 与强制 toolChoice', async () => {
    let captured: LLMRequest | null = null;
    const generate = (req: LLMRequest) => {
      captured = req;
      return Effect.succeed(okResponse({ x: 0, y: 0 }));
    };
    await Effect.runPromise(
      generateObjectImpl(
        {
          model: 'gpt-4',
          messages: [{ role: 'user', content: 'p' }],
          schema: Point,
        },
        { generate },
      ),
    );
    expect(captured).not.toBeNull();
    const req = captured as unknown as LLMRequest;
    expect(req.tools).toBeDefined();
    expect(req.tools![0].name).toBe(GENERATE_OBJECT_TOOL_NAME);
    expect(req.toolChoice).toEqual({
      type: 'tool',
      name: GENERATE_OBJECT_TOOL_NAME,
    });
  });

  it('tool inputSchema 为 JSON Schema（含 type）', async () => {
    let capturedTool: unknown = null;
    const generate = (req: LLMRequest) => {
      capturedTool = req.tools![0];
      return Effect.succeed(okResponse({ x: 0, y: 0 }));
    };
    await Effect.runPromise(
      generateObjectImpl(
        {
          model: 'gpt-4',
          messages: [{ role: 'user', content: 'p' }],
          schema: Point,
        },
        { generate },
      ),
    );
    const tool = capturedTool as { inputSchema: Record<string, unknown> };
    expect(tool.inputSchema).toHaveProperty('type');
  });

  it('模型未调用强制 tool 时返回 LLMError', async () => {
    const generate = (_req: LLMRequest) =>
      Effect.succeed({
        content: 'no tool',
        toolCalls: [],
        usage: { promptTokens: 0, completionTokens: 0 },
        finishReason: 'stop' as const,
      });
    await expect(
      Effect.runPromise(
        generateObjectImpl(
          {
            model: 'gpt-4',
            messages: [{ role: 'user', content: 'p' }],
            schema: Point,
          },
          { generate },
        ),
      ),
    ).rejects.toThrow(/did not call the forced/);
  });

  it('Schema 解码失败返回 LLMError', async () => {
    const generate = (_req: LLMRequest) => Effect.succeed(okResponse({ x: 'not-a-number', y: 2 }));
    await expect(
      Effect.runPromise(
        generateObjectImpl(
          {
            model: 'gpt-4',
            messages: [{ role: 'user', content: 'p' }],
            schema: Point,
          },
          { generate },
        ),
      ),
    ).rejects.toThrow(/schema decode failed/);
  });

  it('从多个 toolCalls 中找到 __generateObject__', async () => {
    const generate = (_req: LLMRequest) =>
      Effect.succeed({
        content: '',
        toolCalls: [
          { id: 'other', name: 'other_tool', args: {} },
          { id: 'go', name: GENERATE_OBJECT_TOOL_NAME, args: { x: 3, y: 4 } },
        ],
        usage: { promptTokens: 0, completionTokens: 0 },
        finishReason: 'tool-calls' as const,
      });
    const result = await Effect.runPromise(
      generateObjectImpl(
        {
          model: 'gpt-4',
          messages: [{ role: 'user', content: 'p' }],
          schema: Point,
        },
        { generate },
      ),
    );
    expect(result).toEqual({ x: 3, y: 4 });
  });
});

// ============================================================================
// generateObject via LLM Service (Layer.succeed stub)
// ============================================================================

describe('generateObject via LLM Service (stub Layer)', () => {
  it('通过 stub LLM Service 委托 generateObjectImpl', async () => {
    const stubGenerate = (_req: LLMRequest) => Effect.succeed(okResponse({ x: 5, y: 6 }));
    const stubLLM = LLM.of({
      request: () => ({ model: 'gpt-4', messages: [] }),
      generate: stubGenerate,
      stream: () => Effect.succeed(Stream.empty()),
      generateObject: (opts) => generateObjectImpl(opts, { generate: stubGenerate }),
    });
    const layer = Layer.succeed(LLM, stubLLM);

    const program = Effect.gen(function* () {
      const llm = yield* LLM;
      return yield* llm.generateObject({
        model: 'gpt-4',
        messages: [{ role: 'user', content: 'p' }],
        schema: Point,
      });
    });
    const result = await Effect.runPromise(Effect.provide(program, layer));
    expect(result).toEqual({ x: 5, y: 6 });
  });
});

// ============================================================================
// generateObject via LLMLive — 完整端到端
// ============================================================================

describe('generateObject via LLMLive (RouteConfig + mock fetch)', () => {
  it('完整路径：RouteConfig 解析 Route → makeLLMClient → fetch → 解码', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'openai-chat',
        endpoint: makeEndpoint({ baseUrl: 'https://api.openai.com' }),
        auth: bearerAuth('tok'),
        framing: openaiFraming,
      }),
    );
    const routeConfigLayer = Layer.succeed(
      RouteConfig,
      RouteConfig.of({
        resolve: (_model: string) => Effect.succeed(route),
      }),
    );
    const llmLayer = Layer.provide(LLMLive, routeConfigLayer);

    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  tool_calls: [
                    {
                      id: 'c1',
                      function: {
                        name: GENERATE_OBJECT_TOOL_NAME,
                        arguments: '{"x":7,"y":8}',
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    ) as unknown as typeof fetch;

    const program = Effect.gen(function* () {
      const llm = yield* LLM;
      return yield* llm.generateObject({
        model: 'gpt-4',
        messages: [{ role: 'user', content: 'p' }],
        schema: Point,
      });
    });
    const result = await Effect.runPromise(Effect.provide(program, llmLayer));
    expect(result).toEqual({ x: 7, y: 8 });
  });

  it('模型未调用 tool 时 LLMLive 传播 LLMError', async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: 'openai-chat',
        endpoint: makeEndpoint({ baseUrl: 'https://api.openai.com' }),
        auth: bearerAuth('tok'),
        framing: openaiFraming,
      }),
    );
    const routeConfigLayer = Layer.succeed(
      RouteConfig,
      RouteConfig.of({
        resolve: (_model: string) => Effect.succeed(route),
      }),
    );
    const llmLayer = Layer.provide(LLMLive, routeConfigLayer);

    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'no tool' }, finish_reason: 'stop' }],
          }),
          { status: 200 },
        ),
      ),
    ) as unknown as typeof fetch;

    const program = Effect.gen(function* () {
      const llm = yield* LLM;
      return yield* llm.generateObject({
        model: 'gpt-4',
        messages: [{ role: 'user', content: 'p' }],
        schema: Point,
      });
    });
    await expect(Effect.runPromise(Effect.provide(program, llmLayer))).rejects.toThrow(
      /did not call the forced/,
    );
  });
});
