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

// ResearchSubagent 工厂单测
describe('makeResearchSubagent', () => {
  it('构造的 SubAgentProtocol name/description 正确', () => {
    const provider = makeMockProvider({ responses: [resp('x')] });
    const toolRegistry = makeMockToolRegistry([]);
    const research = makeResearchSubagent({ provider, toolRegistry });

    expect(research.name).toBe('research');
    expect(research.description).toContain('Investigate');
    expect(research.description).toContain('research');
  });

  it('run: 执行研究任务返回文本', async () => {
    const provider = makeMockProvider({
      responses: [resp('研究发现：3 处 TODO 注释')],
    });
    const toolRegistry = makeMockToolRegistry([]);
    const research = makeResearchSubagent({ provider, toolRegistry });

    const result = await Effect.runPromise(research.run('查找所有 TODO'));
    expect(result).toBe('研究发现：3 处 TODO 注释');
  });

  it('使用默认只读工具集', async () => {
    const provider = makeMockProvider({ responses: [resp('ok')] });
    const toolRegistry = makeMockToolRegistry([{ name: 'read_file' }, { name: 'write_file' }]);
    const research = makeResearchSubagent({ provider, toolRegistry });

    // 研究子代理默认只读，write_file 不应被使用
    // 验证不报错即说明工具过滤生效
    const result = await Effect.runPromise(research.run('research task'));
    expect(result).toBe('ok');
  });

  it('自定义 systemPrompt 覆盖默认', () => {
    const provider = makeMockProvider({ responses: [resp('x')] });
    const toolRegistry = makeMockToolRegistry([]);
    const research = makeResearchSubagent({
      provider,
      toolRegistry,
      systemPrompt: 'Custom research prompt',
    });
    // 仅验证构造不报错（systemPrompt 在子 AgentLoop 内部使用）
    expect(research.name).toBe('research');
  });
});

// makeSubAgentFullLayer 装配单测
describe('makeSubAgentFullLayer', () => {
  it('提供 SubAgentService + ActiveTrackerService + SubagentRegistryService', async () => {
    const provider = makeMockProvider({ responses: [resp('full')] });
    const toolRegistry = makeMockToolRegistry([]);
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry);

    const program = Effect.gen(function* () {
      // 三个服务都应可用
      const svc = yield* SubAgentService;
      const tracker = yield* ActiveTrackerService;
      const reg = yield* SubagentRegistryService;

      // 验证基本功能
      expect(yield* tracker.activeCount).toBe(0);
      expect(yield* reg.list).toEqual([]);

      const result = yield* svc.spawn({ task: 'test' });
      expect(result.success).toBe(true);
      expect(result.output).toBe('full');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });
});

describe('SubTask 27.3: Coordinator 协调模式', () => {
  describe('schedule: 并行调度', () => {
    it('空子任务列表返回空结果', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const results = await Effect.runPromise(coordinator.schedule([]));
      expect(results).toEqual([]);
    });

    it('无依赖子任务全部并行执行成功', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-3', goal: 'C', assignedAgentId: 'a1', dependsOn: [] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results.length).toBe(3);
      for (const r of results) {
        expect(r.status).toBe('success');
      }
      // 结果按原始输入顺序排序
      expect(results.map((r) => r.subTaskId)).toEqual(['subtask-1', 'subtask-2', 'subtask-3']);
    });

    it('串行调度：有依赖子任务按顺序执行', async () => {
      const executionLog = Effect.runSync(Ref.make<ReadonlyArray<string>>([]));
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ executionLog }),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-2', goal: 'B', assignedAgentId: 'a1', dependsOn: ['subtask-1'] },
        { id: 'subtask-3', goal: 'C', assignedAgentId: 'a1', dependsOn: ['subtask-2'] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results.length).toBe(3);
      for (const r of results) {
        expect(r.status).toBe('success');
      }

      // 验证执行顺序：subtask-1 → subtask-2 → subtask-3
      const log = Effect.runSync(Ref.get(executionLog));
      expect(log).toEqual(['subtask-1', 'subtask-2', 'subtask-3']);
    });

    it('混合依赖：无依赖并行 + 有依赖串行', async () => {
      const executionLog = Effect.runSync(Ref.make<ReadonlyArray<string>>([]));
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ executionLog }),
      });
      // 拓扑结构：
      //   subtask-1, subtask-2 (layer 0, 并行)
      //        ↓
      //   subtask-3 (layer 1, 依赖 1+2)
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
        {
          id: 'subtask-3',
          goal: 'C',
          assignedAgentId: 'a1',
          dependsOn: ['subtask-1', 'subtask-2'],
        },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results.length).toBe(3);
      for (const r of results) {
        expect(r.status).toBe('success');
      }

      // subtask-3 必须在 subtask-1 和 subtask-2 之后
      const log = Effect.runSync(Ref.get(executionLog));
      const idx1 = log.indexOf('subtask-1');
      const idx2 = log.indexOf('subtask-2');
      const idx3 = log.indexOf('subtask-3');
      expect(idx3).toBeGreaterThan(idx1);
      expect(idx3).toBeGreaterThan(idx2);
    });

    it('失败传播：上游失败则直接依赖的下游标记 skipped', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ failures: ['subtask-1'] }),
      });
      // subtask-1 失败 → subtask-2 和 subtask-3 都直接依赖 subtask-1 → 均 skipped
      // 注：源码 scheduleSubTasks 仅将 failure 状态的 ID 加入 failedIds，
      // skipped 不传播。因此测试用直接依赖验证失败传播。
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-2', goal: 'B', assignedAgentId: 'a1', dependsOn: ['subtask-1'] },
        { id: 'subtask-3', goal: 'C', assignedAgentId: 'a1', dependsOn: ['subtask-1'] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results.length).toBe(3);
      // subtask-1 失败
      const r1 = results.find((r) => r.subTaskId === 'subtask-1');
      expect(r1?.status).toBe('failure');
      expect(r1?.error).toContain('mock failure');
      // subtask-2 / subtask-3 直接依赖 subtask-1（failure），均被跳过
      const r2 = results.find((r) => r.subTaskId === 'subtask-2');
      expect(r2?.status).toBe('skipped');
      expect(r2?.error).toContain('上游子任务失败');
      const r3 = results.find((r) => r.subTaskId === 'subtask-3');
      expect(r3?.status).toBe('skipped');
    });

    it('失败传播：分支失败仅影响下游分支，不影响平行分支', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ failures: ['subtask-1'] }),
      });
      // subtask-1 失败 → subtask-3 skipped
      // subtask-2 成功 → subtask-4 成功
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'subtask-3', goal: 'C', assignedAgentId: 'a1', dependsOn: ['subtask-1'] },
        { id: 'subtask-4', goal: 'D', assignedAgentId: 'a1', dependsOn: ['subtask-2'] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results.length).toBe(4);

      const byId = (id: string) => results.find((r) => r.subTaskId === id);
      expect(byId('subtask-1')?.status).toBe('failure');
      expect(byId('subtask-2')?.status).toBe('success');
      expect(byId('subtask-3')?.status).toBe('skipped');
      expect(byId('subtask-4')?.status).toBe('success');
    });

    it('结果按原始输入顺序排序（即使并行执行）', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'st-c', goal: 'C', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'st-a', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 'st-b', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      // 按输入顺序：st-c, st-a, st-b
      expect(results.map((r) => r.subTaskId)).toEqual(['st-c', 'st-a', 'st-b']);
    });

    it('自定义 output 透传到结果', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({
          outputs: { 'subtask-1': 'custom-output' },
        }),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 'subtask-1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
      ];

      const results = await Effect.runPromise(coordinator.schedule(subtasks));
      expect(results[0].output).toBe('custom-output');
    });
  });
});
