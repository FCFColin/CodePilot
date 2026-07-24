/**
 * 子智能体集成测试 — T1.H.1
 *
 * 验证 SubAgentService + ActiveTrackerService + SubagentRegistryService 完整管道:
 * - 常量: DEFAULT_MAX_TOOL_CALLS / DEFAULT_MAX_ITERATIONS / DEFAULT_READONLY_TOOLS
 * - SubagentRegistryService Live: register/get/list/names
 * - ActiveTrackerService Live: begin/active/activeCount/activeNames
 * - SubAgentService spawn: 成功 / 失败 / 错误捕获
 * - SubAgentService spawnParallel: 并行执行 + 顺序返回 + 空数组
 * - filterToolRegistry: 按名称过滤
 * - makeResearchSubagent: 构造 SubAgentProtocol
 *
 * 使用 mock provider + mock toolRegistry, 不调用真实 LLM API。
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Stream } from 'effect';
import { makeDrizzleDbLive } from '../src/database';
import { agent } from '../src';
import * as subagent from '../src/subagent';
const { AgentLoopService, makeAgentLoopLive, SessionStore, SessionStoreTestLive } = agent;
const {
  SubAgentService,
  ActiveTrackerService,
  SubagentRegistryService,
  ActiveTrackerLive,
  SubagentRegistryLive,
  makeSubAgentOrchestratorLive,
  makeSubAgentFullLayer,
  makeResearchSubagent,
  filterToolRegistry,
  SubAgentError,
} = subagent;
import {
  DEFAULT_MAX_TOOL_CALLS,
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_MAX_CONTEXT_TOKENS,
  DEFAULT_READONLY_TOOLS,
  DEFAULT_SUBAGENT_SYSTEM_PROMPT,
  RESEARCH_SYSTEM_PROMPT,
} from '../src/subagent/types';
import type { Provider, ToolRegistry, ToolDefinition } from '../src/agent/loop';
import type { AgentEvent, ProviderResponse, ToolCall, ToolResult } from '../src/agent/types';
import { AgentEvent as Ev } from '../src/agent/types';
import { makeScriptedProvider } from '../test-utils/fixtures';

function resp(text: string, toolCalls: ToolCall[] = [], stopReason = 'stop'): ProviderResponse {
  return {
    text,
    thinking: '',
    toolCalls,
    stopReason,
    usage: { inputTokens: 10, outputTokens: 20 },
  };
}

// Mock ToolRegistry
function makeMockToolRegistry(
  tools: Array<{ name: string; resultContent?: string }>,
): ToolRegistry {
  const defs: Record<string, ToolDefinition> = {};
  for (const t of tools) {
    defs[t.name] = {
      name: t.name,
      description: `mock tool ${t.name}`,
      idempotent: false,
      execute: () =>
        Effect.sync(() => {
          const result: ToolResult = {
            toolCallId: 'call-1',
            name: t.name,
            content: t.resultContent ?? `result of ${t.name}`,
            success: true,
            durationMs: 5,
          };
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
        input_schema: { type: 'object', properties: {} },
      })),
  };
}

function emptyRegistry(): ToolRegistry {
  return makeMockToolRegistry([]);
}

// 辅助: 装配 SubAgent Full Layer
function withSubagentLayer<R, A>(
  config: { provider: Provider; toolRegistry: ToolRegistry },
  program: Effect.Effect<
    A,
    never,
    R | SubAgentService | ActiveTrackerService | SubagentRegistryService
  >,
): Promise<A> {
  // P1-18: makeSubAgentFullLayer 内部 spawn 用 makeAgentLoopLive，构建期需 DrizzleDbService
  const layer = Layer.mergeAll(
    makeSubAgentFullLayer(config),
    makeDrizzleDbLive({ url: 'file::memory:' }),
  );
  return Effect.runPromise(Effect.provide(program, layer));
}

function withTrackerLayer<R, A>(
  program: Effect.Effect<A, never, R | ActiveTrackerService>,
): Promise<A> {
  return Effect.runPromise(Effect.provide(program, ActiveTrackerLive));
}

function withRegistryLayer<R, A>(
  program: Effect.Effect<A, never, R | SubagentRegistryService>,
): Promise<A> {
  return Effect.runPromise(Effect.provide(program, SubagentRegistryLive));
}

// 测试用例
  describe('makeResearchSubagent 工厂', () => {
    it('返回 name=research 的 SubAgentProtocol', () => {
      const provider = makeScriptedProvider({ responses: [resp('done')] });
      const toolRegistry = emptyRegistry();
      const research = makeResearchSubagent({ provider, toolRegistry });
      expect(research.name).toBe('research');
      expect(research.description.length).toBeGreaterThan(0);
      expect(typeof research.run).toBe('function');
    });

    it('run 返回最终文本 (mock provider)', async () => {
      const provider = makeScriptedProvider({ responses: [resp('research result')] });
      const toolRegistry = emptyRegistry();
      const research = makeResearchSubagent({ provider, toolRegistry });
      const result = await Effect.runPromise(research.run('investigate X'));
      expect(result).toBe('research result');
    });

    it('自定义 systemPrompt 与限额覆盖默认值', () => {
      const provider = makeScriptedProvider({ responses: [resp('ok')] });
      const toolRegistry = emptyRegistry();
      const research = makeResearchSubagent({
        provider,
        toolRegistry,
        systemPrompt: 'custom',
        maxToolCalls: 5,
        maxIterations: 10,
      });
      expect(research.name).toBe('research');
      // 验证可调用
      expect(typeof research.run).toBe('function');
    });
  });

  describe('SubAgentService spawn', () => {
    it('spawn 成功返回 SubAgentResult(success=true)', async () => {
      const provider = makeScriptedProvider({ responses: [resp('task done')] });
      const toolRegistry = emptyRegistry();
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        return yield* svc.spawn({ task: 'do something' });
      });
      const result = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(result.success).toBe(true);
      expect(result.task).toBe('do something');
      expect(result.output).toBe('task done');
      expect(result.error).toBeUndefined();
    });

    it('spawn 失败时返回 SubAgentResult(success=false)', async () => {
      const provider = makeScriptedProvider({
        responses: [],
        raiseOnCall: 0,
      });
      const toolRegistry = emptyRegistry();
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        return yield* svc.spawn({ task: 'will fail' });
      });
      const result = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(result.success).toBe(false);
      expect(result.output).toBe('');
      expect(result.error).toBeDefined();
    });

    it('spawn 自定义 systemPrompt 不影响结果返回', async () => {
      const provider = makeScriptedProvider({ responses: [resp('ok')] });
      const toolRegistry = emptyRegistry();
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        return yield* svc.spawn({
          task: 'x',
          systemPrompt: 'custom prompt',
        });
      });
      const result = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(result.success).toBe(true);
    });

    it('spawn 自定义 toolNames 限制工具池', async () => {
      const provider = makeScriptedProvider({ responses: [resp('done')] });
      const toolRegistry = makeMockToolRegistry([{ name: 'read_file' }, { name: 'write_file' }]);
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        return yield* svc.spawn({
          task: 'read-only task',
          toolNames: ['read_file'],
        });
      });
      const result = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(result.success).toBe(true);
    });

    it('spawn 后 ActiveTracker 计数归零', async () => {
      const provider = makeScriptedProvider({ responses: [resp('ok')] });
      const toolRegistry = emptyRegistry();
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const tracker = yield* ActiveTrackerService;
        yield* svc.spawn({ task: 'x' });
        return yield* tracker.activeCount;
      });
      const count = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(count).toBe(0);
    });
  });

  describe('SubAgentService spawnParallel', () => {
    it('空数组返回空数组', async () => {
      const provider = makeScriptedProvider({ responses: [] });
      const toolRegistry = emptyRegistry();
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        return yield* svc.spawnParallel([]);
      });
      const result = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(result.length).toBe(0);
    });

    it('多任务并行返回顺序结果', async () => {
      // 多个任务, 每个返回不同的文本
      const provider = makeScriptedProvider({
        responses: [resp('result-1'), resp('result-2'), resp('result-3')],
      });
      const toolRegistry = emptyRegistry();
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        return yield* svc.spawnParallel([
          { task: 'task-1' },
          { task: 'task-2' },
          { task: 'task-3' },
        ]);
      });
      const results = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(results.length).toBe(3);
      // 结果按输入顺序返回
      expect(results[0]!.task).toBe('task-1');
      expect(results[1]!.task).toBe('task-2');
      expect(results[2]!.task).toBe('task-3');
    });

    it('并行任务中部分失败不影响其他', async () => {
      // 第 1 个任务失败 (raiseOnCall=0), 后续成功
      const provider = makeScriptedProvider({
        responses: [resp('ok-2'), resp('ok-3')],
        raiseOnCall: 0,
      });
      const toolRegistry = emptyRegistry();
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        return yield* svc.spawnParallel([
          { task: 'fail-task' },
          { task: 'ok-task-2' },
          { task: 'ok-task-3' },
        ]);
      });
      const results = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(results.length).toBe(3);
      // 并行调度顺序不保证，仅校验“恰好 1 个失败 + 2 个成功”
      const successes = results.filter((r) => r.success).length;
      const failures = results.filter((r) => !r.success).length;
      expect(successes).toBe(2);
      expect(failures).toBe(1);
      const failed = results.find((r) => !r.success)!;
      expect(failed.error).toBeDefined();
    });

    it('并行任务完成后 ActiveTracker 归零', async () => {
      const provider = makeScriptedProvider({
        responses: [resp('a'), resp('b')],
      });
      const toolRegistry = emptyRegistry();
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const tracker = yield* ActiveTrackerService;
        yield* svc.spawnParallel([{ task: 'a' }, { task: 'b' }]);
        return yield* tracker.activeCount;
      });
      const count = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(count).toBe(0);
    });
  });

  describe('SubAgentService 自定义限额', () => {
    it('spawn 自定义 maxToolCalls / maxIterations', async () => {
      const provider = makeScriptedProvider({ responses: [resp('ok')] });
      const toolRegistry = emptyRegistry();
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        return yield* svc.spawn({
          task: 'x',
          maxToolCalls: 5,
          maxIterations: 10,
        });
      });
      const result = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(result.success).toBe(true);
    });

    it('spawn 自定义 maxContextTokens', async () => {
      const provider = makeScriptedProvider({ responses: [resp('ok')] });
      const toolRegistry = emptyRegistry();
      const program = Effect.gen(function* () {
        const svc = yield* SubAgentService;
        return yield* svc.spawn({
          task: 'x',
          maxContextTokens: 16000,
        });
      });
      const result = await withSubagentLayer({ provider, toolRegistry }, program);
      expect(result.success).toBe(true);
    });
  });
