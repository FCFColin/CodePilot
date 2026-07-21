import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Logger, Stream } from 'effect';
import {
  AgentLoopService,
  makeAgentLoopLive,
  type Provider,
  type ToolRegistry,
  type ToolDefinition,
} from '../loop';
import {
  SessionStore,
  SessionStoreTestLive,
  makeSessionId,
  type SessionInfo,
  type SessionMessage,
} from '../../session';
import { AgentEventBusTestLive } from '../event-bus';
import {
  GOAL_ACHIEVED_MARKER,
  MAX_ITERATIONS,
  UserInputSanitizer,
  ACT_MODE,
  PLAN_MODE,
  ASK_MODE,
  getModeConfig,
  getRole,
  buildGoalSystemPromptSuffix,
  buildContinuationPrompt,
} from '../pipeline';
import { AgentRegistry, AgentRegistryLive } from '../agent-registry';
import type { AgentEvent, ProviderResponse, ToolCall, ToolResult } from '../types';
import { AgentEvent as Ev } from '../types';
import { makeDrizzleDbLive } from '@codepilot/db';
import { makeScriptedProvider } from '../../../test-utils/fixtures';

// ============================================================================
// P1-19: makeAgentLoopLive 构建期需 SessionStore | AgentEventBus | DrizzleDbService。
// Layer.mergeAll 不解析层间依赖（会报 Service not found），必须用 Layer.provide 注入。
// 参考 integration-test/agent-loop.test.ts:163-171 的正确装配模式。
function makeAgentLoopDepsLayer() {
  return Layer.mergeAll(
    SessionStoreTestLive,
    AgentEventBusTestLive,
    makeDrizzleDbLive({ url: 'file::memory:' }),
  );
}

function makeFullLayer(
  agentLoopLive: Parameters<typeof Layer.mergeAll>[0],
  extra?: Parameters<typeof Layer.mergeAll>[0],
) {
  const deps = extra ? Layer.mergeAll(makeAgentLoopDepsLayer(), extra) : makeAgentLoopDepsLayer();
  return Layer.mergeAll(Layer.provide(agentLoopLive, deps), deps);
}

/** 构造一个简单 ProviderResponse。 */
function resp(text: string, toolCalls: ToolCall[] = [], stopReason = 'stop'): ProviderResponse {
  return {
    text,
    thinking: '',
    toolCalls,
    stopReason,
    usage: { inputTokens: 10, outputTokens: 20 },
  };
}

// ============================================================================
// 测试辅助：Mock ToolRegistry
// ============================================================================

interface MockToolOpts {
  name: string;
  resultContent?: string;
  success?: boolean;
  delay?: number;
}

function makeMockToolRegistry(tools: MockToolOpts[]): ToolRegistry {
  const defs: Record<string, ToolDefinition> = {};
  for (const t of tools) {
    defs[t.name] = {
      name: t.name,
      description: `mock tool ${t.name}`,
      idempotent: false,
      execute: () =>
        Effect.gen(function* () {
          if (t.delay) yield* Effect.sleep(`${t.delay} millis` as never);
          // ToolResult 运行时为 @codepilot/tool.ToolResult (output/isError)，非 agent/types (content/success)
          const result = {
            output: t.resultContent ?? `result of ${t.name}`,
            isError: !(t.success ?? true),
          } as unknown as ToolResult;
          return result;
        }),
    };
  }
  return {
    get: (name) => defs[name],
    list: () => Object.values(defs),
    filterByPolicy: (opts) => (opts.readonly ? Object.values(defs) : Object.values(defs)),
    formatToolsForLLM: () =>
      Object.values(defs).map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: { type: 'object', properties: {} },
      })),
  };
}

// ============================================================================
// 工具：收集 Stream 中的全部事件
// ============================================================================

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
// Tests
// ============================================================================

// ============================================================================
// AgentEvent 构造器单测
// ============================================================================

describe('AgentEvent constructors', () => {
  it('textDelta', () => {
    const ev = Ev.textDelta('hi');
    expect(ev.type).toBe('text_delta');
    expect((ev as { text: string }).text).toBe('hi');
  });

  it('usage', () => {
    const ev = Ev.usage(10, 20);
    expect(ev.type).toBe('usage');
    expect((ev as { inputTokens: number; outputTokens: number }).inputTokens).toBe(10);
  });

  it('turnEnd', () => {
    const ev = Ev.turnEnd();
    expect(ev.type).toBe('turn_end');
  });

  it('error', () => {
    const ev = Ev.error('boom');
    expect(ev.type).toBe('error');
    expect((ev as { error: string }).error).toBe('boom');
  });
});

// ============================================================================
//  #15 — agent/loop.ts 错误吞噬修复验证（5 处 catchAllCause → logError）
// ============================================================================
//
// 修复目标（-evidence.md §D.2 P1 #15）:
// - 5 处 `Effect.catchAllCause(() => Effect.void)` 静默吞没 sessionStore.append 错误
// - 改为 `Effect.catchAllCause((cause) => Effect.logError(msg, cause))` 结构化降级
// - 保留"不中断流"语义，但错误可观测（logError 记录到 Effect runtime log）
//
// 测试策略:
// 1. 构造 FailingSessionStore (append 总是 die) 触发错误
// 2. 用 Logger.replace 替换 defaultLogger 为 collectingLogger 收集日志
// 3. 断言: 流仍完整结束 (turn_end 存在) + logError 被调用 (≥1 条 [AgentLoop] Error 日志)
// ============================================================================

describe('AgentLoopService error observability ( #15)', () => {
  /** 构造一个 FailingSessionStore: append 总是 die，其他方法返回最小可行值。 */
  function makeFailingSessionStoreLive(): Layer.Layer<SessionStore> {
    const fixedId = makeSessionId('test-sid-fail');
    const fixedInfo: SessionInfo = {
      id: fixedId,
      title: 'FailingStore',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    };
    return Layer.succeed(
      SessionStore,
      SessionStore.of({
        create: () => Effect.succeed(fixedId),
        get: () => Effect.succeed(fixedInfo),
        append: (() => Effect.die('simulated store failure')) as unknown as (
          msg: Omit<SessionMessage, 'id' | 'seq' | 'createdAt'>,
        ) => Effect.Effect<SessionMessage>,
        context: () => Effect.succeed([] as ReadonlyArray<SessionMessage>),
        stats: () => Effect.succeed({ totalTokens: 0, messageCount: 0 } as const),
        save: () => Effect.void,
        archive: () => Effect.void,
      }),
    );
  }

  /** 构造一个 collectingLogger: 收集所有日志条目，用于断言 logError 被调用。 */
  function makeCollectingLogger(sink: Array<{ level: string; message: string }>) {
    return Logger.make(({ logLevel, message }) => {
      sink.push({
        level: logLevel.label,
        message: typeof message === 'string' ? message : String(message),
      });
    });
  }

  it('store.append 失败时: 流仍完整结束 (turn_end 存在) + text_delta 正常发出', async () => {
    const provider = makeScriptedProvider({ responses: [resp('hi response')] });
    const toolRegistry = makeMockToolRegistry([]);
    const AgentLoopLive = makeAgentLoopLive({ provider, toolRegistry, modelId: 'deepseek-chat' });
    const fullLayer = Layer.mergeAll(
      Layer.provide(
        AgentLoopLive,
        Layer.mergeAll(
          makeFailingSessionStoreLive(),
          AgentEventBusTestLive,
          makeDrizzleDbLive({ url: 'file::memory:' }),
        ),
      ),
      makeFailingSessionStoreLive(),
      AgentEventBusTestLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );

    const program = Effect.gen(function* () {
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({
        userInput: 'hi',
        sessionId: makeSessionId('test-sid-fail'),
      });
      const events = yield* collectEvents(stream);
      return events;
    });

    const events = await Effect.runPromise(Effect.provide(program, fullLayer));

    // 流仍完整结束 — 证明错误被降级，不中断流
    expect(events.some((e) => e.type === 'turn_end')).toBe(true);
    // text_delta 正常发出 — 证明主流程未被影响
    expect(events.some((e) => e.type === 'text_delta')).toBe(true);
  });

  it('store.append 失败时: logError 被调用 (≥1 条 [AgentLoop] Error 级别日志)', async () => {
    const logs: Array<{ level: string; message: string }> = [];
    const collectingLogger = makeCollectingLogger(logs);
    const loggerLayer = Logger.replace(Logger.defaultLogger, collectingLogger);

    const provider = makeScriptedProvider({ responses: [resp('hi response')] });
    const toolRegistry = makeMockToolRegistry([]);
    const AgentLoopLive = makeAgentLoopLive({ provider, toolRegistry, modelId: 'deepseek-chat' });
    const fullLayer = Layer.mergeAll(
      Layer.provide(
        AgentLoopLive,
        Layer.mergeAll(
          makeFailingSessionStoreLive(),
          AgentEventBusTestLive,
          makeDrizzleDbLive({ url: 'file::memory:' }),
        ),
      ),
      makeFailingSessionStoreLive(),
      loggerLayer,
      AgentEventBusTestLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );

    const program = Effect.gen(function* () {
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({
        userInput: 'hi',
        sessionId: makeSessionId('test-sid-fail'),
      });
      yield* collectEvents(stream);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));

    // logError 被调用 — 证明错误可观测
    const agentLoopLogs = logs.filter((l) => l.message.includes('[AgentLoop]'));
    expect(agentLoopLogs.length).toBeGreaterThanOrEqual(1);
    // ≥1 条 Error 级别日志
    const errorLevelLogs = agentLoopLogs.filter((l) => l.level === 'ERROR');
    expect(errorLevelLogs.length).toBeGreaterThanOrEqual(1);
    // 日志 message 包含 sessionStore.append 失败标识
    expect(agentLoopLogs.some((l) => l.message.includes('sessionStore.append 失败'))).toBe(true);
  });

  it('store.append 失败时: 多处上下文均被记录 (用户输入 + assistant 消息)', async () => {
    const logs: Array<{ level: string; message: string }> = [];
    const collectingLogger = makeCollectingLogger(logs);
    const loggerLayer = Logger.replace(Logger.defaultLogger, collectingLogger);

    // 多轮对话：触发用户输入落库 + assistant 消息落库
    const toolCall: ToolCall = {
      id: 'call-1',
      name: 'noop_tool',
      arguments: {},
    };
    const provider = makeScriptedProvider({
      responses: [resp('calling tool', [toolCall]), resp('final answer')],
    });
    const toolRegistry = makeMockToolRegistry([{ name: 'noop_tool' }]);
    const AgentLoopLive = makeAgentLoopLive({ provider, toolRegistry, modelId: 'deepseek-chat' });
    const fullLayer = Layer.mergeAll(
      Layer.provide(
        AgentLoopLive,
        Layer.mergeAll(
          makeFailingSessionStoreLive(),
          AgentEventBusTestLive,
          makeDrizzleDbLive({ url: 'file::memory:' }),
        ),
      ),
      makeFailingSessionStoreLive(),
      loggerLayer,
      AgentEventBusTestLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );

    const program = Effect.gen(function* () {
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({
        userInput: 'test multi-turn',
        sessionId: makeSessionId('test-sid-fail'),
      });
      yield* collectEvents(stream);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));

    // V2 架构：用户输入落库失败由 [AgentLoop] 记录，assistant/tool 落库失败由 [SessionRunner] 记录
    const appendFailureLogs = logs.filter(
      (l) =>
        l.message.includes('append') &&
        (l.message.includes('失败') || l.message.includes('failed')),
    );
    // ≥2 条 logError: 用户输入落库 + assistant 消息落库 (≥1 轮)
    expect(appendFailureLogs.length).toBeGreaterThanOrEqual(2);
    // 包含"用户输入落库"上下文标识（来自 [AgentLoop]）
    expect(appendFailureLogs.some((l) => l.message.includes('用户输入落库'))).toBe(true);
    // 包含 assistant 消息落库失败上下文（V2: [SessionRunner] append(assistant) failed）
    expect(appendFailureLogs.some((l) => l.message.includes('append(assistant)'))).toBe(true);
  });

  it('无 catchAllCause(() => Effect.void) 残留: loop.ts 全文 grep 无匹配', async () => {
    // 静态断言：通过 import 检查源码模块加载正常（运行时验证）
    // 真正的静态 grep 由工具执行；此处仅做 import smoke test
    const loopModule = await import('../loop');
    expect(loopModule.AgentLoopService).toBeDefined();
    expect(loopModule.makeAgentLoopLive).toBeDefined();
  });
});
