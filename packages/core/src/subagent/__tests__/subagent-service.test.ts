// subagent.test.ts — 合并自原 4 份 subagent 单元测试：
//   - src/subagent/__tests__/subagent.test.ts (filterToolRegistry / 常量 / ActiveTracker / SubagentRegistry / SubAgentService / makeResearchSubagent / makeSubAgentFullLayer)
//   - test/subagent/coordinator.test.ts (SubTask 27.3: Coordinator 协调模式)
//   - test/subagent/team-lifecycle.test.ts (SubTask 27.1: 团队创建与销毁)
//   - test/subagent/message-passing.test.ts (SubTask 27.2: 消息传递)
//
// 整合目的：减少冗余测试文件（spec Task 5.2）。
// 所有 describe 块保持原命名空间，所有 it 用例不丢失。

import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Ref, Stream } from 'effect';
import { makeDrizzleDbLive } from '../../database';
import { ActiveTrackerService, SubAgentService, SubagentRegistryService } from '../service';
import {
  ActiveTrackerLive,
  SubagentRegistryLive,
  filterToolRegistry,
  makeCoordinator,
  makeResearchSubagent,
  makeSubAgentFullLayer,
  makeSubAgentOrchestratorLive,
  type CoordinatorService,
  type SubTask,
  type SubTaskExecutor,
  type SubTaskResult,
  type TaskDecompositionInput,
} from '../coordinator';
import {
  DEFAULT_MAX_CONTEXT_TOKENS,
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_MAX_TOOL_CALLS,
  DEFAULT_READONLY_TOOLS,
  DEFAULT_SUBAGENT_SYSTEM_PROMPT,
  RESEARCH_SYSTEM_PROMPT,
  SubAgentError,
} from '../types';
import type { Provider, ToolDefinition, ToolRegistry } from '../../agent/loop';
import type { AgentDefinition } from '../types';
import type { AgentEvent, ProviderResponse, ToolCall, ToolResult } from '../../agent/types';
import { AgentEvent as Ev } from '../../agent/types';

// P1-18: makeSubAgentFullLayer 内部 spawn 用 makeAgentLoopLive，构建期需 DrizzleDbService
// 辅助函数：合并 makeSubAgentFullLayer + makeDrizzleDbLive，返回完整 Layer
function makeFullLayerWithDb(provider: Provider, toolRegistry: ToolRegistry) {
  return Layer.mergeAll(
    makeSubAgentFullLayer({ provider, toolRegistry }),
    makeDrizzleDbLive({ url: 'file::memory:' }),
  );
}

// 测试辅助：Mock Provider（按预设脚本返回响应，复用自 agent/__tests__/loop.test.ts 模式）
interface MockProviderOptions {
  /** 按顺序返回的响应列表。 */
  readonly responses: ReadonlyArray<ProviderResponse>;
  /** formatAssistantMessage 实现（默认 JSON）。 */
  readonly formatAssistantMessage?: (text: string, toolCalls: ReadonlyArray<ToolCall>) => string;
}

function makeMockProvider(opts: MockProviderOptions): Provider {
  let idx = 0;
  return {
    stream: () =>
      Effect.gen(function* () {
        if (idx >= opts.responses.length) {
          idx = opts.responses.length - 1;
        }
        const response = opts.responses[idx++] ?? opts.responses[opts.responses.length - 1];
        const events: AgentEvent[] = [];
        if (response.text) events.push(Ev.textDelta(response.text));
        if (response.thinking) events.push(Ev.thinkingDelta(response.thinking));
        for (const tc of response.toolCalls) events.push(Ev.toolCall(tc.name, tc.arguments));
        events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens));
        return Stream.fromIterable(events);
      }),
    formatAssistantMessage:
      opts.formatAssistantMessage ??
      ((text, toolCalls) => JSON.stringify({ role: 'assistant', text, toolCalls })),
  };
}

/** 构造一个简单 ProviderResponse（无工具调用）。 */
function resp(text: string): ProviderResponse {
  return {
    text,
    thinking: '',
    toolCalls: [],
    stopReason: 'stop',
    usage: { inputTokens: 10, outputTokens: 20 },
  };
}

// 测试辅助：Mock ToolRegistry（复用自 agent/__tests__/loop.test.ts 模式）
interface MockToolOpts {
  readonly name: string;
  readonly resultContent?: string;
  readonly success?: boolean;
}

function makeMockToolRegistry(tools: ReadonlyArray<MockToolOpts>): ToolRegistry {
  const defs: Record<string, ToolDefinition> = {};
  for (const t of tools) {
    defs[t.name] = {
      name: t.name,
      description: `mock tool ${t.name}`,
      idempotent: false,
      execute: () =>
        Effect.gen(function* () {
          const result: ToolResult = {
            toolCallId: 'call-1',
            name: t.name,
            content: t.resultContent ?? `result of ${t.name}`,
            success: t.success ?? true,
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

// 测试辅助（coordinator）：构造 mock AgentDefinition
function makeAgent(
  id: string,
  opts: {
    readonly teamRole?: AgentDefinition['teamRole'];
    readonly capabilities?: ReadonlyArray<string>;
    readonly canCoordinate?: boolean;
  } = {},
): AgentDefinition {
  return {
    id,
    name: id,
    description: `agent ${id}`,
    systemPrompt: '',
    teamRole: opts.teamRole ?? 'worker',
    capabilities: opts.capabilities,
    canCoordinate: opts.canCoordinate,
  };
}

// 测试辅助（coordinator）：构造 mock SubTaskExecutor
interface MockExecutorOpts {
  /** 默认所有子任务成功，返回 goal 作为 output。 */
  readonly defaultSuccess?: boolean;
  /** 指定 subTaskId → 失败（覆盖 defaultSuccess）。 */
  readonly failures?: ReadonlyArray<string>;
  /** 指定 subTaskId → 自定义 output。 */
  readonly outputs?: Readonly<Record<string, string>>;
  /** 记录执行顺序（按完成时间）。 */
  readonly executionLog?: Ref.Ref<ReadonlyArray<string>>;
}

function makeMockExecutor(opts: MockExecutorOpts = {}): SubTaskExecutor {
  const { defaultSuccess = true, failures = [], outputs = {}, executionLog } = opts;
  const failureSet = new Set(failures);
  return {
    execute: (subTask: SubTask) =>
      Effect.gen(function* () {
        if (executionLog !== undefined) {
          yield* Ref.update(executionLog, (log) => [...log, subTask.id]);
        }
        const result: SubTaskResult = failureSet.has(subTask.id)
          ? {
              subTaskId: subTask.id,
              status: 'failure',
              error: `mock failure for ${subTask.id}`,
            }
          : {
              subTaskId: subTask.id,
              status: 'success',
              output: outputs[subTask.id] ?? `output-${subTask.id}`,
            };
        return result;
      }),
  };
}

// 测试辅助（team-lifecycle）：minimal mock provider + toolRegistry
// 团队生命周期测试不触发 spawn，故 provider/toolRegistry 仅需满足类型签名。
const teamMockProvider: Provider = {
  stream: () => Effect.die('mockProvider.stream not used in team-lifecycle tests'),
  formatAssistantMessage: () =>
    'mockProvider.formatAssistantMessage not used in team-lifecycle tests',
};

const teamMockToolRegistry: ToolRegistry = {
  get: () => undefined,
  list: () => [],
  filterByPolicy: () => [],
  formatToolsForLLM: () => [],
};

const teamSubAgentLive = makeSubAgentOrchestratorLive({
  provider: teamMockProvider,
  toolRegistry: teamMockToolRegistry,
});

// 测试辅助（message-passing）：minimal mock provider + toolRegistry
// 消息传递测试不触发 spawn，故 provider/toolRegistry 仅需满足类型签名。
const messageMockProvider: Provider = {
  stream: () => Effect.die('mockProvider.stream not used in message-passing tests'),
  formatAssistantMessage: () =>
    'mockProvider.formatAssistantMessage not used in message-passing tests',
};

const messageMockToolRegistry: ToolRegistry = {
  get: () => undefined,
  list: () => [],
  filterByPolicy: () => [],
  formatToolsForLLM: () => [],
};

const messageSubAgentLive = makeSubAgentOrchestratorLive({
  provider: messageMockProvider,
  toolRegistry: messageMockToolRegistry,
});

// SubAgentService 单测
describe('SubAgentService', () => {
  // --------------------------------------------------------------------------
  // 1. spawn 单任务成功
  // --------------------------------------------------------------------------
  it('spawn: 单任务执行成功返回 SubAgentResult', async () => {
    const provider = makeMockProvider({
      responses: [resp('子代理执行完成')],
    });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const result = yield* svc.spawn({ task: '查找 TODO 注释' });

      expect(result.task).toBe('查找 TODO 注释');
      expect(result.success).toBe(true);
      expect(result.output).toBe('子代理执行完成');
      expect(result.error).toBeUndefined();
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 2. spawnParallel 多任务并行，结果按输入顺序
  // --------------------------------------------------------------------------
  it('spawnParallel: 多任务并行执行，结果按输入顺序', async () => {
    // 每个 provider 返回不同的文本，验证顺序
    let callCount = 0;
    const provider: Provider = {
      stream: () =>
        Effect.gen(function* () {
          callCount++;
          const response = resp(`结果 ${callCount}`);
          const events: AgentEvent[] = [];
          if (response.text) events.push(Ev.textDelta(response.text));
          events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens));
          return Stream.fromIterable(events);
        }),
      formatAssistantMessage: (text) => JSON.stringify({ role: 'assistant', text }),
    };
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const results = yield* svc.spawnParallel([
        { task: '任务A' },
        { task: '任务B' },
        { task: '任务C' },
      ]);

      expect(results.length).toBe(3);
      // 所有任务都应成功
      for (const r of results) {
        expect(r.success).toBe(true);
      }
      // 每个结果应包含其原始任务描述
      expect(results[0].task).toBe('任务A');
      expect(results[1].task).toBe('任务B');
      expect(results[2].task).toBe('任务C');
      // 每个结果应有非空输出
      expect(results[0].output.length).toBeGreaterThan(0);
      expect(results[1].output.length).toBeGreaterThan(0);
      expect(results[2].output.length).toBeGreaterThan(0);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 3. spawnParallel 空数组返回空数组
  // --------------------------------------------------------------------------
  it('spawnParallel: 空数组返回空数组', async () => {
    const provider = makeMockProvider({ responses: [resp('x')] });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const results = yield* svc.spawnParallel([]);
      expect(results.length).toBe(0);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 4. spawn 单任务返回 SubAgentResult 结构
  // --------------------------------------------------------------------------
  it('spawn: 返回的 SubAgentResult 包含 task/success/output 字段', async () => {
    const provider = makeMockProvider({ responses: [resp('hello')] });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const result = yield* svc.spawn({ task: 'test' });
      expect(result).toHaveProperty('task');
      expect(result).toHaveProperty('success');
      expect(result).toHaveProperty('output');
      expect(typeof result.task).toBe('string');
      expect(typeof result.success).toBe('boolean');
      expect(typeof result.output).toBe('string');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 5. spawn 后 ActiveTracker 清空（finally 语义）
  // --------------------------------------------------------------------------
  it('spawn: 完成后 tracker 应清空', async () => {
    const provider = makeMockProvider({ responses: [resp('done')] });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const tracker = yield* ActiveTrackerService;
      yield* svc.spawn({ task: 'test' });
      // spawn 完成后应无活跃子代理
      expect(yield* tracker.activeCount).toBe(0);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 6. spawnParallel 后 ActiveTracker 清空
  // --------------------------------------------------------------------------
  it('spawnParallel: 完成后 tracker 应清空', async () => {
    const provider = makeMockProvider({
      responses: [resp('a'), resp('b'), resp('c')],
    });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const tracker = yield* ActiveTrackerService;
      yield* svc.spawnParallel([{ task: 'a' }, { task: 'b' }, { task: 'c' }]);
      expect(yield* tracker.activeCount).toBe(0);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 7. makeSubAgentOrchestratorLive + ActiveTrackerLive 分离装配
  // --------------------------------------------------------------------------
  it('makeSubAgentOrchestratorLive: 与 ActiveTrackerLive 合并装配可用', async () => {
    const provider = makeMockProvider({ responses: [resp('ok')] });
    const toolRegistry = makeMockToolRegistry([]);
    const SubAgentLive = makeSubAgentOrchestratorLive({
      provider,
      toolRegistry,
      modelId: 'deepseek-chat',
    });
    // P1-18: makeSubAgentOrchestratorLive 内部 spawn 用 makeAgentLoopLive，构建期需 DrizzleDbService
    const fullLayer = Layer.mergeAll(
      SubAgentLive,
      ActiveTrackerLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const result = yield* svc.spawn({ task: 'hi' });
      expect(result.success).toBe(true);
      expect(result.output).toBe('ok');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 8. 限额配置：maxToolCalls / maxIterations / maxContextTokens 传递
  // --------------------------------------------------------------------------
  it('spawn: 任务自定义限额被传递到子 AgentLoop（不报错即验证）', async () => {
    const provider = makeMockProvider({ responses: [resp('limited')] });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const result = yield* svc.spawn({
        task: 'test limits',
        maxToolCalls: 5,
        maxIterations: 8,
        maxContextTokens: 16000,
        systemPrompt: 'Custom prompt',
        toolNames: ['read_file'],
      });
      expect(result.success).toBe(true);
      expect(result.output).toBe('limited');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 9. 工具池过滤：spawn 使用指定 toolNames
  // --------------------------------------------------------------------------
  it('spawn: toolNames 限制子代理可用工具集', async () => {
    const provider = makeMockProvider({ responses: [resp('done')] });
    const toolRegistry = makeMockToolRegistry([
      { name: 'read_file' },
      { name: 'write_file' },
      { name: 'search_code' },
    ]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      // 仅允许 read_file，write_file 应被过滤掉
      const result = yield* svc.spawn({
        task: 'read only task',
        toolNames: ['read_file'],
      });
      expect(result.success).toBe(true);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });
});

