// packages/llm/src/__tests__/generate-object.test.ts
// Task P1-18: runGenerateObject 测试 — 强制 tool call 结构化输出 + 重试机制
//
// 测试策略：
// - 通过注入 GenerateObjectDeps（mock generate 函数）避免真实 HTTP 调用
// - 覆盖核心场景：成功 / toolCall 缺失重试 / schema 解码失败重试 / 重试耗尽 / maxRetries=0
// - 验证 toolChoice 强制、systemPrompt/temperature 传递、usage 与 finishReason 透传

import { describe, expect, it } from 'bun:test';
import { Effect, Schema } from 'effect';
import {
  runGenerateObject,
  GenerateObjectError,
  GENERATE_OBJECT_TOOL_NAME,
  type GenerateObjectDeps,
} from '../client/generate-object';
import type { LLMRequest, LLMResponse } from '../client/types';

// ============================================================================
// 辅助：构造 mock GenerateObjectDeps
// ----------------------------------------------------------------------------
// 依序返回预设的 LLMResponse；超出数组时返回最后一个（便于"始终失败"场景）
// 同时可捕获请求以验证 toolChoice / messages / systemPrompt / temperature
// ============================================================================

function makeMockDeps(
  responses: ReadonlyArray<LLMResponse>,
  onGenerate?: (req: LLMRequest) => void,
): GenerateObjectDeps {
  let idx = 0;
  return {
    generate: (req) => {
      onGenerate?.(req);
      const r = responses[idx] ?? responses[responses.length - 1];
      idx++;
      return Effect.succeed(r);
    },
  };
}

function makeTrackingDeps(responder: (callIdx: number) => LLMResponse): {
  deps: GenerateObjectDeps;
  calls: LLMRequest[];
} {
  const calls: LLMRequest[] = [];
  let idx = 0;
  return {
    calls,
    deps: {
      generate: (req) => {
        calls.push(req);
        return Effect.succeed(responder(idx++));
      },
    },
  };
}

/** 构造 mock LLMResponse（含 __generateObject__ toolCall）。 */
function makeToolCallResponse(
  args: unknown,
  usage: { promptTokens: number; completionTokens: number } = {
    promptTokens: 5,
    completionTokens: 10,
  },
  finishReason: LLMResponse['finishReason'] = 'tool-calls',
): LLMResponse {
  return {
    content: '',
    toolCalls: [{ id: 'tc1', name: GENERATE_OBJECT_TOOL_NAME, args }],
    usage,
    finishReason,
  };
}

/** 测试用 Schema：Person { name: string, age: number } */
const PersonSchema = Schema.Struct({
  name: Schema.String,
  age: Schema.Number,
});

// ============================================================================
// SubTask 18.1 + 18.2 + 18.3: 核心成功路径
// ============================================================================

describe('runGenerateObject - 成功路径', () => {
  it('成功解码 schema 并返回 object + usage + finishReason', async () => {
    const deps = makeMockDeps([
      makeToolCallResponse({ name: 'Alice', age: 30 }, { promptTokens: 8, completionTokens: 12 }),
    ]);

    const result = await Effect.runPromise(
      runGenerateObject(
        {
          schema: PersonSchema,
          prompt: 'Generate a person',
          model: 'test-model',
        },
        deps,
      ),
    );

    expect(result.object).toEqual({ name: 'Alice', age: 30 });
    expect(result.usage.inputTokens).toBe(8);
    expect(result.usage.outputTokens).toBe(12);
    expect(result.finishReason).toBe('stop');
  });

  it("finishReason='length' 透传为 'length'", async () => {
    const deps = makeMockDeps([
      makeToolCallResponse(
        { name: 'Bob', age: 25 },
        { promptTokens: 1, completionTokens: 2 },
        'length',
      ),
    ]);

    const result = await Effect.runPromise(
      runGenerateObject(
        {
          schema: PersonSchema,
          prompt: 'Generate a person',
          model: 'test-model',
        },
        deps,
      ),
    );

    expect(result.finishReason).toBe('length');
  });

  it("finishReason='content-filter' 透传为 'content_filter'", async () => {
    const deps = makeMockDeps([
      makeToolCallResponse(
        { name: 'Bob', age: 25 },
        { promptTokens: 1, completionTokens: 2 },
        'content-filter',
      ),
    ]);

    const result = await Effect.runPromise(
      runGenerateObject(
        {
          schema: PersonSchema,
          prompt: 'Generate a person',
          model: 'test-model',
        },
        deps,
      ),
    );

    expect(result.finishReason).toBe('content_filter');
  });
});

// ============================================================================
// SubTask 18.2: 强制 toolChoice = named(__generateObject__)
// ============================================================================

describe('runGenerateObject - 强制 toolChoice', () => {
  it("设置 toolChoice = { type: 'tool', name: __generateObject__ }", async () => {
    const { deps, calls } = makeTrackingDeps(() =>
      makeToolCallResponse({ name: 'Alice', age: 30 }),
    );

    await Effect.runPromise(
      runGenerateObject({ schema: PersonSchema, prompt: 'Generate', model: 'm1' }, deps),
    );

    expect(calls[0].toolChoice).toEqual({
      type: 'tool',
      name: GENERATE_OBJECT_TOOL_NAME,
    });
  });

  it('注入合成 tool: name=__generateObject__，inputSchema 为 JSON Schema', async () => {
    const { deps, calls } = makeTrackingDeps(() =>
      makeToolCallResponse({ name: 'Alice', age: 30 }),
    );

    await Effect.runPromise(
      runGenerateObject({ schema: PersonSchema, prompt: 'Generate', model: 'm1' }, deps),
    );

    expect(calls[0].tools).toHaveLength(1);
    expect(calls[0].tools![0].name).toBe(GENERATE_OBJECT_TOOL_NAME);
    expect(calls[0].tools![0].description).toBeTruthy();
    expect(calls[0].tools![0].inputSchema).toBeDefined();
  });

  it('传递 systemPrompt / temperature / model 到 generate', async () => {
    const { deps, calls } = makeTrackingDeps(() =>
      makeToolCallResponse({ name: 'Alice', age: 30 }),
    );

    await Effect.runPromise(
      runGenerateObject(
        {
          schema: PersonSchema,
          prompt: 'Generate',
          model: 'm1',
          systemPrompt: 'Be helpful',
          temperature: 0.5,
        },
        deps,
      ),
    );

    expect(calls[0].model).toBe('m1');
    expect(calls[0].systemPrompt).toBe('Be helpful');
    expect(calls[0].temperature).toBe(0.5);
    expect(calls[0].messages).toEqual([{ role: 'user', content: 'Generate' }]);
  });
});

// ============================================================================
// 重试机制：toolCall 缺失 / schema 解码失败
// ============================================================================

describe('runGenerateObject - 重试机制', () => {
  it('模型未调用 tool 时重试并最终成功', async () => {
    const { deps, calls } = makeTrackingDeps((idx) => {
      if (idx === 0) {
        return {
          content: 'I cannot help with that',
          toolCalls: [],
          usage: { promptTokens: 1, completionTokens: 2 },
          finishReason: 'stop' as const,
        };
      }
      return makeToolCallResponse({ name: 'Bob', age: 25 });
    });

    const result = await Effect.runPromise(
      runGenerateObject(
        {
          schema: PersonSchema,
          prompt: 'Generate a person',
          model: 'm1',
          maxRetries: 3,
        },
        deps,
      ),
    );

    expect(result.object).toEqual({ name: 'Bob', age: 25 });
    expect(calls).toHaveLength(2);
  });

  it('schema 解码失败时重试并最终成功', async () => {
    const { deps, calls } = makeTrackingDeps((idx) => {
      if (idx === 0) {
        // age 不是 number，解码失败
        return makeToolCallResponse({ name: 'Alice', age: 'thirty' });
      }
      return makeToolCallResponse({ name: 'Bob', age: 25 });
    });

    const result = await Effect.runPromise(
      runGenerateObject(
        {
          schema: PersonSchema,
          prompt: 'Generate a person',
          model: 'm1',
          maxRetries: 3,
        },
        deps,
      ),
    );

    expect(result.object).toEqual({ name: 'Bob', age: 25 });
    expect(calls).toHaveLength(2);
  });

  it('重试时在 messages 中追加失败原因（assistant + user 提示）', async () => {
    const { deps, calls } = makeTrackingDeps((idx) => {
      if (idx === 0) {
        return makeToolCallResponse({ name: 'Alice', age: 'thirty' });
      }
      return makeToolCallResponse({ name: 'Bob', age: 25 });
    });

    await Effect.runPromise(
      runGenerateObject(
        {
          schema: PersonSchema,
          prompt: 'Generate a person',
          model: 'm1',
          maxRetries: 3,
        },
        deps,
      ),
    );

    // 第二次调用的 messages 应包含追加的失败原因
    expect(calls[1].messages.length).toBeGreaterThan(calls[0].messages.length);
    // 最后一条应是 user 消息，包含失败提示
    const lastMsg = calls[1].messages[calls[1].messages.length - 1];
    expect(lastMsg.role).toBe('user');
    if (typeof lastMsg.content === 'string') {
      expect(lastMsg.content).toMatch(/schema|tool|fail|retry/i);
    }
  });

  it('所有重试都失败时抛 GenerateObjectError', async () => {
    const { deps, calls } = makeTrackingDeps(() =>
      makeToolCallResponse({ name: 'Alice', age: 'thirty' }),
    );

    const effect = runGenerateObject(
      {
        schema: PersonSchema,
        prompt: 'Generate a person',
        model: 'm1',
        maxRetries: 3,
      },
      deps,
    );

    const result = await Effect.runPromise(Effect.either(effect));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(GenerateObjectError);
    }
    // 初始 + 3 次重试 = 4 次调用
    expect(calls).toHaveLength(4);
  });

  it('maxRetries=0 时只调用一次，失败立即抛错', async () => {
    const { deps, calls } = makeTrackingDeps(() =>
      makeToolCallResponse({ name: 'Alice', age: 'thirty' }),
    );

    const effect = runGenerateObject(
      {
        schema: PersonSchema,
        prompt: 'Generate a person',
        model: 'm1',
        maxRetries: 0,
      },
      deps,
    );

    const result = await Effect.runPromise(Effect.either(effect));
    expect(result._tag).toBe('Left');
    expect(calls).toHaveLength(1);
  });

  it('默认 maxRetries 为 3（共 4 次调用）', async () => {
    const { deps, calls } = makeTrackingDeps(() =>
      makeToolCallResponse({ name: 'Alice', age: 'thirty' }),
    );

    const effect = runGenerateObject(
      {
        schema: PersonSchema,
        prompt: 'Generate a person',
        model: 'm1',
      },
      deps,
    );

    await Effect.runPromise(Effect.either(effect));
    expect(calls).toHaveLength(4);
  });

  it('模型未调用 tool 与 schema 解码失败混合时也能重试成功', async () => {
    const { deps, calls } = makeTrackingDeps((idx) => {
      if (idx === 0) {
        // 第一次：没调用 tool
        return {
          content: 'I refuse',
          toolCalls: [],
          usage: { promptTokens: 1, completionTokens: 1 },
          finishReason: 'stop' as const,
        };
      }
      if (idx === 1) {
        // 第二次：调用 tool 但 args 不符合 schema
        return makeToolCallResponse({ name: 'Alice', age: 'thirty' });
      }
      // 第三次：成功
      return makeToolCallResponse({ name: 'Bob', age: 25 });
    });

    const result = await Effect.runPromise(
      runGenerateObject(
        {
          schema: PersonSchema,
          prompt: 'Generate a person',
          model: 'm1',
          maxRetries: 3,
        },
        deps,
      ),
    );

    expect(result.object).toEqual({ name: 'Bob', age: 25 });
    expect(calls).toHaveLength(3);
  });
});

// ============================================================================
// 错误类型与传播
// ============================================================================

describe('runGenerateObject - 错误类型', () => {
  it('deps.generate 失败时映射为 GenerateObjectError', async () => {
    const deps: GenerateObjectDeps = {
      generate: () =>
        Effect.fail({
          _tag: 'LLMError',
          message: 'network down',
          model: 'm1',
        } as never),
    };

    const effect = runGenerateObject(
      {
        schema: PersonSchema,
        prompt: 'Generate',
        model: 'm1',
        maxRetries: 0,
      },
      deps,
    );

    const result = await Effect.runPromise(Effect.either(effect));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(GenerateObjectError);
      expect(result.left.message).toContain('network down');
    }
  });

  it('错误中携带 model 字段', async () => {
    const { deps } = makeTrackingDeps(() => makeToolCallResponse({ name: 'Alice', age: 'thirty' }));

    const effect = runGenerateObject(
      {
        schema: PersonSchema,
        prompt: 'Generate',
        model: 'my-model',
        maxRetries: 0,
      },
      deps,
    );

    const result = await Effect.runPromise(Effect.either(effect));
    if (result._tag === 'Left') {
      expect(result.left.model).toBe('my-model');
    }
  });
});
