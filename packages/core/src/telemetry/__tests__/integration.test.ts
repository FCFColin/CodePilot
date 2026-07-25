// Telemetry 集成测试 (Task 1.3.7, S3 可观测性修复)
//
// 验证 AgentLoop 业务路径正确消费 TelemetryService:
// 1. recordLlmCall 在 LLM 调用后被触发, 携带 inputTokens/outputTokens/latencyMs
// 2. recordToolCall 在工具执行后被触发 (含未知工具 error 场景)
// 3. requestId 通过 FiberRef 传播, 整轮迭代共享同一非空 requestId
// 4. 对抗测试: TelemetryService 未装配时 loop 正常工作 (Effect.serviceOption 返回 None, no-op)
//
// 装配: TestTelemetryLive (内存记录数组) + AgentLoopLive + SessionStoreTestLive
// 对应自检 V1 P0-D10.4.1 + P0-D10.5.1 修复验证。
import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Stream } from 'effect';
import { makeDrizzleDbLive } from '../../database';
import {
  AgentLoopService,
  makeAgentLoopLive,
  type Provider,
  type ToolRegistry,
  type ToolDefinition,
} from '../../agent/loop';
import { AgentEventBusTestLive } from '../../agent/event-bus';
import { SessionStore, SessionStoreTestLive } from '../../session';
import type { AgentEvent, ProviderResponse, ToolCall, ToolResult } from '../../agent/types';
import { AgentEvent as Ev } from '../../agent/types';
import { TelemetryService } from '../service';
import { noopSpan } from '../types';
import { getRequestId, withRequestId } from '../trace-context';

// ============================================================================
// 测试辅助: Mock Provider / Mock ToolRegistry / collectEvents (同 loop.test.ts 风格)
// ============================================================================

function makeMockProvider(responses: ProviderResponse[]): Provider {
  let idx = 0;
  return {
    stream: () =>
      Effect.gen(function* () {
        if (idx >= responses.length) idx = responses.length - 1;
        const response = responses[idx++] ?? responses[responses.length - 1];
        const events: AgentEvent[] = [];
        if (response.text) events.push(Ev.textDelta(response.text));
        if (response.thinking) events.push(Ev.thinkingDelta(response.thinking));
        for (const tc of response.toolCalls) events.push(Ev.toolCall(tc.name, tc.arguments));
        events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens));
        return Stream.fromIterable(events);
      }),
    formatAssistantMessage: (text, toolCalls) =>
      JSON.stringify({ role: 'assistant', text, toolCalls }),
  };
}

function resp(text: string, toolCalls: ToolCall[] = []): ProviderResponse {
  return {
    text,
    thinking: '',
    toolCalls,
    stopReason: 'stop',
    usage: { inputTokens: 10, outputTokens: 20 },
  };
}

function makeMockToolRegistry(tools: Array<{ name: string; success?: boolean }>): ToolRegistry {
  const defs: Record<string, ToolDefinition> = {};
  for (const t of tools) {
    defs[t.name] = {
      name: t.name,
      description: `mock ${t.name}`,
      idempotent: false,
      execute: () =>
        Effect.gen(function* () {
          // ToolResult 运行时为 @codepilot/tool.ToolResult (output/isError)，非 agent/types (content/success)
          const result = {
            output: `result of ${t.name}`,
            isError: !(t.success ?? true),
          } as unknown as ToolResult;
          return result;
        }),
    };
  }
  return {
    get: (name) => defs[name],
    list: () => Object.values(defs),
    filterByPolicy: () => Object.values(defs),
    formatToolsForLLM: () =>
      Object.values(defs).map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: { type: 'object' },
      })),
  };
}

function collectEvents(
  stream: Stream.Stream<AgentEvent>,
): Effect.Effect<AgentEvent[], never, SessionStore> {
  return Effect.gen(function* () {
    const acc: AgentEvent[] = [];
    yield* stream.pipe(
      Stream.runForEach((ev) =>
        Effect.sync(() => {
          acc.push(ev);
        }),
      ),
    );
    return acc;
  });
}

// ============================================================================
// TestTelemetryLive — 内存记录所有 recordLlmCall/recordToolCall 调用,
// 并通过 getRequestId() 捕获当前 requestId (验证 FiberRef 传播)
// ============================================================================

interface RecordedLlmCall {
  readonly type: 'llm';
  readonly requestId: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly latencyMs?: number;
}

interface RecordedToolCall {
  readonly type: 'tool';
  readonly requestId: string;
  readonly name: string;
  readonly durationMs?: number;
  readonly error?: boolean;
}

function makeTestTelemetryLive(): {
  readonly layer: Layer.Layer<TelemetryService>;
  readonly llmCalls: RecordedLlmCall[];
  readonly toolCalls: RecordedToolCall[];
} {
  const llmCalls: RecordedLlmCall[] = [];
  const toolCalls: RecordedToolCall[] = [];
  const layer = Layer.succeed(
    TelemetryService,
    TelemetryService.of({
      isEnabled: () => Effect.succeed(true),
      startSpan: () => Effect.succeed(noopSpan),
      setSpanAttribute: () => Effect.void,
      recordException: () => Effect.void,
      incrementCounter: () => Effect.void,
      recordHistogram: () => Effect.void,
      recordMetric: () => Effect.void,
      recordEvent: () => Effect.void,
      recordLlmCall: (input) =>
        Effect.gen(function* () {
          const rid = yield* getRequestId();
          llmCalls.push({
            type: 'llm',
            requestId: rid,
            inputTokens: input.inputTokens,
            outputTokens: input.outputTokens,
            latencyMs: input.latencyMs,
          });
        }),
      recordToolCall: (input) =>
        Effect.gen(function* () {
          const rid = yield* getRequestId();
          toolCalls.push({
            type: 'tool',
            requestId: rid,
            name: input.name,
            durationMs: input.durationMs,
            error: input.error,
          });
        }),
      recordSecurityBlock: () => Effect.void,
      recordSession: () => Effect.void,
      shutdown: () => Effect.void,
    }),
  );
  return { layer, llmCalls, toolCalls };
}

// ============================================================================
// P1-18: makeAgentLoopLive 构建期需 SessionStore | AgentEventBus | DrizzleDbService
// 辅助函数：装配 AgentLoop + 三个 baseDeps，返回完整 Layer
// ============================================================================

function makeAgentLoopWithDeps(provider: Provider, toolRegistry: ToolRegistry) {
  const AgentLoopLive = makeAgentLoopLive({ provider, toolRegistry, modelId: 'deepseek-chat' });
  const baseDepsLayer = Layer.mergeAll(
    SessionStoreTestLive,
    AgentEventBusTestLive,
    makeDrizzleDbLive({ url: 'file::memory:' }),
  );
  const agentLoopLayer = Layer.provide(AgentLoopLive, baseDepsLayer);
  return Layer.mergeAll(baseDepsLayer, agentLoopLayer);
}

// ============================================================================
// Tests
// ============================================================================

describe('TelemetryService × AgentLoop 集成 (Task 1.3.7)', () => {
  // --------------------------------------------------------------------------
  // 1. recordLlmCall 在单轮 LLM 调用后被触发, requestId 非空
  // --------------------------------------------------------------------------
  it('recordLlmCall 在 LLM 调用后被触发, 携带 token/latency 且 requestId 非空', async () => {
    const provider = makeMockProvider([resp('你好，我是 CodePilot')]);
    const toolRegistry = makeMockToolRegistry([]);
    const tel = makeTestTelemetryLive();
    const fullLayer = Layer.mergeAll(makeAgentLoopWithDeps(provider, toolRegistry), tel.layer);

    const program = Effect.gen(function* () {
      const store = yield* SessionStore;
      const sid = yield* store.create();
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({ userInput: '你好', sessionId: sid });
      yield* collectEvents(stream);
    });

    await Effect.runPromise(Effect.provide(program as any, fullLayer));

    // 断言 recordLlmCall 被调用一次
    expect(tel.llmCalls.length).toBe(1);
    const call = tel.llmCalls[0];
    expect(call.inputTokens).toBe(10);
    expect(call.outputTokens).toBe(20);
    expect(call.latencyMs).toBeGreaterThanOrEqual(0);
    // requestId 通过 withRequestId FiberRef 传播, 应为非空 uuid
    expect(call.requestId).not.toBe('');
    expect(call.requestId.length).toBeGreaterThan(10);
  });

  // --------------------------------------------------------------------------
  // 2. recordToolCall 在工具执行后被触发 (含工具调用场景)
  // --------------------------------------------------------------------------
  it('recordToolCall 在工具执行后被触发, requestId 与 LLM 调用一致', async () => {
    const toolCall: ToolCall = {
      id: 'call-1',
      name: 'read_file',
      arguments: { path: '/tmp/test.txt' },
    };
    const provider = makeMockProvider([resp('我来读取文件', [toolCall]), resp('文件已读取完毕')]);
    const toolRegistry = makeMockToolRegistry([{ name: 'read_file' }]);
    const tel = makeTestTelemetryLive();
    const fullLayer = Layer.mergeAll(makeAgentLoopWithDeps(provider, toolRegistry), tel.layer);

    const program = Effect.gen(function* () {
      const store = yield* SessionStore;
      const sid = yield* store.create();
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({ userInput: '读文件', sessionId: sid });
      yield* collectEvents(stream);
    });

    await Effect.runPromise(Effect.provide(program as any, fullLayer));

    // 两轮 LLM 调用 (第一轮发工具, 第二轮总结)
    expect(tel.llmCalls.length).toBe(2);
    // 一次工具调用
    expect(tel.toolCalls.length).toBe(1);
    const tc = tel.toolCalls[0];
    expect(tc.name).toBe('read_file');
    expect(tc.error).toBeFalsy();
    expect(tc.durationMs).toBeGreaterThanOrEqual(0);
    // requestId 应与同轮 LLM 调用一致 (FiberRef 传播, 整轮共享)
    expect(tc.requestId).not.toBe('');
    expect(tc.requestId).toBe(tel.llmCalls[0].requestId);
  });

  // --------------------------------------------------------------------------
  // 3. 未知工具调用记为 tool error
  // --------------------------------------------------------------------------
  it('recordToolCall 记录未知工具调用为 error=true', async () => {
    const toolCall: ToolCall = { id: 'call-1', name: 'nonexistent', arguments: {} };
    const provider = makeMockProvider([resp('调用不存在的工具', [toolCall]), resp('抱歉')]);
    const toolRegistry = makeMockToolRegistry([]);
    const tel = makeTestTelemetryLive();
    const fullLayer = Layer.mergeAll(makeAgentLoopWithDeps(provider, toolRegistry), tel.layer);

    const program = Effect.gen(function* () {
      const store = yield* SessionStore;
      const sid = yield* store.create();
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({ userInput: 'test', sessionId: sid });
      yield* collectEvents(stream);
    });

    await Effect.runPromise(Effect.provide(program as any, fullLayer));

    expect(tel.toolCalls.length).toBe(1);
    expect(tel.toolCalls[0].name).toBe('nonexistent');
    expect(tel.toolCalls[0].error).toBe(true);
  });

  // --------------------------------------------------------------------------
  // 4. 对抗测试: TelemetryService 未装配时 loop 正常工作 (no crash)
  // --------------------------------------------------------------------------
  it('TelemetryService 未装配时 loop 正常工作 (Effect.serviceOption 返回 None)', async () => {
    const provider = makeMockProvider([resp('你好')]);
    const toolRegistry = makeMockToolRegistry([]);
    // 不合并 TelemetryLive — TelemetryService 缺失, serviceOption 应返回 None
    const fullLayer = makeAgentLoopWithDeps(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const store = yield* SessionStore;
      const sid = yield* store.create();
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({ userInput: '你好', sessionId: sid });
      const events = yield* collectEvents(stream);
      return events;
    });

    const events = await Effect.runPromise(Effect.provide(program as any, fullLayer));

    // loop 仍正常产出事件 (text_delta + usage + turn_end)
    const types = events.map((e) => e.type);
    expect(types).toContain('text_delta');
    expect(types).toContain('usage');
    expect(types[types.length - 1]).toBe('turn_end');
  });
});

// ============================================================================
// trace-context (withRequestId / getRequestId) 单元测试
// ============================================================================

describe('trace-context (Task 1.3.4)', () => {
  it('withRequestId 设置非空 requestId, 子 effect 可读取', async () => {
    const result = await Effect.runPromise(
      withRequestId(
        Effect.gen(function* () {
          const rid = yield* getRequestId();
          return rid;
        }),
      ),
    );
    expect(result).not.toBe('');
    expect(result.length).toBeGreaterThan(10);
  });

  it('未包裹 withRequestId 时 getRequestId 返回空串', async () => {
    const result = await Effect.runPromise(getRequestId());
    expect(result).toBe('');
  });

  it('withRequestId 执行后恢复原值 (不污染外层)', async () => {
    const program = Effect.gen(function* () {
      const before = yield* getRequestId();
      const inner = yield* withRequestId(
        Effect.gen(function* () {
          return yield* getRequestId();
        }),
      );
      const after = yield* getRequestId();
      return { before, inner, after };
    });
    const { before, inner, after } = await Effect.runPromise(program);
    expect(before).toBe('');
    expect(inner).not.toBe('');
    expect(after).toBe(''); // Effect.locally 恢复原值
  });
});
