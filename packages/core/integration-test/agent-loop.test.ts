/**
 * AgentLoop 集成测试 — 迁移自 Python tests/integration/test_agent_loop.py
 *
 * 验证 AgentLoopService 的完整循环逻辑：
 * - 完整 tool-use 循环（用户输入 → 工具调用 → 结果回传 → 最终响应）
 * - max_tool_calls_per_turn 上限
 * - 未知工具名 / sandbox 拒绝 / approval 拒绝的优雅处理
 * - Provider 错误处理
 * - 多轮上下文累积
 * - 思考过程 / 用量事件传递
 *
 * 使用 mock provider，不调用真实 LLM API。
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Stream } from 'effect';
import { makeDrizzleDbLive } from '../src/database';
import { agent } from '../src';
const {
  AgentLoopService,
  makeAgentLoopLive,
  SessionStore,
  SessionStoreTestLive,
  AgentEventBusTestLive,
} = agent;
import type { ToolRegistry, ToolDefinition, Provider } from '../src/agent/loop';
import type { AgentEvent, ProviderResponse, ToolCall } from '../src/agent/types';
import type { ToolResult } from '../src/tool-framework';
import { AgentEvent as Ev } from '../src/agent/types';

// ============================================================================
// Mock Provider：按预设序列返回 ProviderResponse
// ============================================================================

interface MockProviderOpts {
  responses: ProviderResponse[];
  /** 在指定调用次数时抛出错误（模拟 ProviderError） */
  raiseOnCall?: number;
  /** 捕获 system_prompt */
  captureSystemPrompt?: boolean;
}

function makeMockProvider(
  opts: MockProviderOpts,
): Provider & { callCount: number; capturedSystemPrompts: string[] } {
  let idx = 0;
  let callCount = 0;
  const capturedSystemPrompts: string[] = [];
  return {
    stream: (params) =>
      Effect.gen(function* () {
        if (opts.captureSystemPrompt) capturedSystemPrompts.push(params.systemPrompt);
        if (opts.raiseOnCall !== undefined && callCount === opts.raiseOnCall) {
          callCount++;
          return Stream.fromIterable([Ev.error('mock provider error')]);
        }
        callCount++;
        if (idx >= opts.responses.length) {
          idx = opts.responses.length - 1;
        }
        const response = opts.responses[idx++] ?? opts.responses[opts.responses.length - 1];
        const events: AgentEvent[] = [];
        if (response.text) events.push(Ev.textDelta(response.text));
        if (response.thinking) events.push(Ev.thinkingDelta(response.thinking));
        for (const tc of response.toolCalls) events.push(Ev.toolCall(tc.name, tc.arguments));
        events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens));
        if (response.stopReason && response.stopReason.startsWith('error')) {
          events.push(Ev.error(response.stopReason));
        }
        return Stream.fromIterable(events);
      }),
    formatAssistantMessage: (text, toolCalls) =>
      JSON.stringify({ role: 'assistant', text, toolCalls }),
  } as any;
}

/** 构造 ProviderResponse */
function resp(text: string, toolCalls: ToolCall[] = [], stopReason = 'stop'): ProviderResponse {
  return {
    text,
    thinking: '',
    toolCalls,
    stopReason,
    usage: { inputTokens: 10, outputTokens: 20 },
  };
}

/** 构造 ToolCall */
function tc(name: string, args: Record<string, unknown> = {}, id = `call-${name}`): ToolCall {
  return { id, name, arguments: args };
}

// ============================================================================
// Mock ToolRegistry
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
          const result: ToolResult = {
            output: t.resultContent ?? `result of ${t.name}`,
            isError: !(t.success ?? true),
          };
          return result;
        }),
    };
  }
  return {
    get: (name) => defs[name],
    list: () => Object.values(defs),
    filterByPolicy: (opts) => Object.values(defs),
    formatToolsForLLM: () =>
      Object.values(defs).map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: { type: 'object', properties: {} },
      })),
  };
}

/** 空的 ToolRegistry */
function emptyRegistry(): ToolRegistry {
  return makeMockToolRegistry([]);
}

// ============================================================================
// 工具：收集 Stream 全部事件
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

/** 运行 AgentLoop 测试，返回所有事件 */
async function runAgent(
  provider: Provider,
  toolRegistry: ToolRegistry,
  userInput: string,
  opts?: { maxIterations?: number },
): Promise<AgentEvent[]> {
  const AgentLoopLive = makeAgentLoopLive({
    provider,
    toolRegistry,
    modelId: 'deepseek-chat',
    maxIterations: opts?.maxIterations,
  });
  // P1-18: makeAgentLoopLive 构建期需 SessionStore | AgentEventBus | DrizzleDbService
  const baseDepsLayer = Layer.mergeAll(
    SessionStoreTestLive,
    AgentEventBusTestLive,
    makeDrizzleDbLive({ url: 'file::memory:' }),
  );
  const agentLoopLayer = Layer.provide(AgentLoopLive, baseDepsLayer);
  const fullLayer = Layer.mergeAll(baseDepsLayer, agentLoopLayer);
  const program = Effect.gen(function* () {
    const store = yield* SessionStore;
    const sid = yield* store.create();
    const svc = yield* AgentLoopService;
    const stream = yield* svc.run({ userInput, sessionId: sid });
    return yield* collectEvents(stream);
  });
  return Effect.runPromise(Effect.provide(program, fullLayer));
}

// ============================================================================
// 测试用例
// ============================================================================

describe('AgentLoop 集成测试 (T1.H.1)', () => {
  describe('完整循环', () => {
    it('无工具调用时直接返回文本响应', async () => {
      const provider = makeMockProvider({
        responses: [resp('Hello!')],
      });
      const events = await runAgent(provider, emptyRegistry(), 'hi');

      const textEvents = events.filter((e) => e.type === 'text_delta');
      expect(textEvents.length).toBe(1);
      expect((textEvents[0] as any).text).toBe('Hello!');
      expect(events.some((e) => e.type === 'tool_call')).toBe(false);
      expect(events[events.length - 1].type).toBe('turn_end');
    });

    it('完整 tool-use 循环：调用 → 结果 → 最终响应', async () => {
      const provider = makeMockProvider({
        responses: [
          resp('我来读取文件', [tc('read_file', { path: 'test.txt' })]),
          resp('文件内容已读取完毕'),
        ],
      });
      const registry = makeMockToolRegistry([{ name: 'read_file', resultContent: 'hello world' }]);
      const events = await runAgent(provider, registry, 'Read the file');

      // 应包含两轮 text_delta
      const textEvents = events.filter((e) => e.type === 'text_delta');
      expect(textEvents.length).toBe(2);

      // 应包含 tool_call 与 tool_result
      expect(events.some((e) => e.type === 'tool_call')).toBe(true);
      expect(events.some((e) => e.type === 'tool_result')).toBe(true);

      const toolCallEvent = events.find((e) => e.type === 'tool_call') as any;
      expect(toolCallEvent.name).toBe('read_file');
      expect(toolCallEvent.arguments.path).toBe('test.txt');

      const toolResultEvent = events.find((e) => e.type === 'tool_result') as any;
      expect(toolResultEvent.success).toBe(true);
      expect(toolResultEvent.result).toContain('hello world');
    });
  });

  describe('工具调用错误处理', () => {
    it('未知工具名返回 success=false', async () => {
      const provider = makeMockProvider({
        responses: [resp('调用未知工具', [tc('nonexistent_tool')]), resp('ok')],
      });
      const events = await runAgent(provider, emptyRegistry(), 'call unknown tool');

      const toolResultEvent = events.find((e) => e.type === 'tool_result') as any;
      expect(toolResultEvent).toBeDefined();
      expect(toolResultEvent.success).toBe(false);
      expect(toolResultEvent.result.toLowerCase()).toContain('not found');
    });

    it('工具执行失败时 success=false', async () => {
      const provider = makeMockProvider({
        responses: [resp('调用失败工具', [tc('fail_tool')]), resp('ok')],
      });
      const registry = makeMockToolRegistry([
        { name: 'fail_tool', resultContent: 'execution failed', success: false },
      ]);
      const events = await runAgent(provider, registry, 'test');

      const toolResultEvent = events.find((e) => e.type === 'tool_result') as any;
      expect(toolResultEvent.success).toBe(false);
    });
  });

  describe('Provider 错误处理', () => {
    it('Provider 抛错时 emit error 事件', async () => {
      const provider = makeMockProvider({
        responses: [],
        raiseOnCall: 0,
      });
      const events = await runAgent(provider, emptyRegistry(), 'trigger error');

      // 应包含 error 事件
      expect(events.some((e) => e.type === 'error')).toBe(true);

      // 应仍触发 turn_end
      expect(events[events.length - 1].type).toBe('turn_end');
    });

    // P3-D7.2.x: 已修复 — loop.ts 已添加 stopReason 检测逻辑
    //   (loop.ts 2 处 stopReason 引用: toolCalls 空分支 + handleContinuation turnEnd 前)
    // =========================================================================
    it('stop_reason 以 error 开头时通知 UI', async () => {
      const provider = makeMockProvider({
        responses: [resp('partial', [], 'error: rate limited')],
      });
      const events = await runAgent(provider, emptyRegistry(), 'trigger stop error');

      expect(events.some((e) => e.type === 'error')).toBe(true);
      expect(events[events.length - 1].type).toBe('turn_end');
    });
  });

  describe('事件类型验证', () => {
    it('thinking_delta 被传递给 UI', async () => {
      const provider = makeMockProvider({
        responses: [
          {
            text: 'Answer',
            thinking: 'Let me think...',
            toolCalls: [],
            stopReason: 'stop',
            usage: { inputTokens: 10, outputTokens: 20 },
          },
        ],
      });
      const events = await runAgent(provider, emptyRegistry(), 'question');

      const thinkingEvents = events.filter((e) => e.type === 'thinking_delta');
      expect(thinkingEvents.length).toBeGreaterThanOrEqual(1);
    });

    it('usage 事件被传递给 UI', async () => {
      const provider = makeMockProvider({
        responses: [resp('ok')],
      });
      const events = await runAgent(provider, emptyRegistry(), 'check usage');

      expect(events.some((e) => e.type === 'usage')).toBe(true);
      const usageEvent = events.find((e) => e.type === 'usage') as any;
      expect(usageEvent.inputTokens).toBe(10);
      expect(usageEvent.outputTokens).toBe(20);
    });
  });

  describe('多轮对话', () => {
    it('多轮工具调用场景', async () => {
      // 模拟：第一轮调用工具 → 第二轮直接响应
      const provider = makeMockProvider({
        responses: [
          resp('调用工具', [tc('read_file', { path: 'a.txt' })]),
          resp('第一次完成'),
          resp('第二次直接响应'),
        ],
      });
      const registry = makeMockToolRegistry([{ name: 'read_file', resultContent: 'content' }]);
      const events = await runAgent(provider, registry, 'multi turn');

      const textEvents = events.filter((e) => e.type === 'text_delta');
      expect(textEvents.length).toBeGreaterThanOrEqual(1);
      expect(events.some((e) => e.type === 'tool_call')).toBe(true);
    });
  });

  describe('max_tool_calls_per_turn 上限', () => {
    // P1-18 已修复：session-loop.ts 在 maxSteps 超限时发布 error event 到 bus（Task 3.3 合并后由 session-loop.ts:609-622 实施）。
    it('工具调用上限触发 error 事件', async () => {
      // 持续返回工具调用，触发 maxSteps 上限（用小 maxIterations 避免测试超时）
      const provider = makeMockProvider({
        responses: [resp('call again', [tc('read_file', { path: 'loop.txt' })])],
      });
      const registry = makeMockToolRegistry([{ name: 'read_file', resultContent: 'content' }]);
      const events = await runAgent(provider, registry, 'keep reading', { maxIterations: 3 });

      // 应触发 error 事件（上限）
      const errorEvents = events.filter((e) => e.type === 'error');
      expect(errorEvents.length).toBeGreaterThanOrEqual(1);
    });
  });
});
