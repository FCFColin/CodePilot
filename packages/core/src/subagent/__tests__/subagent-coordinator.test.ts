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

describe('SubTask 27.3: Coordinator 协调模式', () => {
  describe('decompose: 任务分解', () => {
    it('单任务（无标点）分解为 1 个子任务', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'research the codebase',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(1);
      expect(subtasks[0].id).toBe('subtask-1');
      expect(subtasks[0].goal).toBe('research the codebase');
      expect(subtasks[0].assignedAgentId).toBe('a1');
      expect(subtasks[0].dependsOn).toEqual([]);
    });

    it('按句号分割为多个子任务', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: '分析模块A。重构模块B。编写文档',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(3);
      expect(subtasks[0].goal).toBe('分析模块A');
      expect(subtasks[1].goal).toBe('重构模块B');
      expect(subtasks[2].goal).toBe('编写文档');
      // 子任务 ID 递增
      expect(subtasks[0].id).toBe('subtask-1');
      expect(subtasks[1].id).toBe('subtask-2');
      expect(subtasks[2].id).toBe('subtask-3');
    });

    it('按换行符分割子任务', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: '第一步\n第二步\n第三步',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(3);
      expect(subtasks.map((s) => s.goal)).toEqual(['第一步', '第二步', '第三步']);
    });

    it('按分号分割子任务', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'task A; task B; task C',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(3);
    });

    it('availableAgents 为空时返回空数组', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'anything',
        availableAgents: [],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks).toEqual([]);
    });

    it('能力匹配：test 关键词匹配 test-generation 能力的 agent', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const tester = makeAgent('tester', { capabilities: ['test-generation'] });
      const reviewer = makeAgent('reviewer', { capabilities: ['code-review'] });
      const input: TaskDecompositionInput = {
        task: '编写单元测试',
        availableAgents: [tester, reviewer],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(1);
      expect(subtasks[0].assignedAgentId).toBe('tester');
    });

    it('能力匹配：review 关键词匹配 code-review 能力的 agent', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const tester = makeAgent('tester', { capabilities: ['test-generation'] });
      const reviewer = makeAgent('reviewer', { capabilities: ['code-review'] });
      const input: TaskDecompositionInput = {
        task: '审查代码 quality',
        availableAgents: [tester, reviewer],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks[0].assignedAgentId).toBe('reviewer');
    });

    it('能力匹配：doc 关键词匹配 documentation 能力', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const writer = makeAgent('writer', { capabilities: ['documentation'] });
      const input: TaskDecompositionInput = {
        task: '编写 README 文档',
        availableAgents: [writer],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks[0].assignedAgentId).toBe('writer');
    });

    it('能力匹配：refactor 关键词匹配 refactoring 能力', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const refactorer = makeAgent('ref', { capabilities: ['refactoring'] });
      const input: TaskDecompositionInput = {
        task: '重构模块X',
        availableAgents: [refactorer],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks[0].assignedAgentId).toBe('ref');
    });

    it('能力匹配：无匹配时 fallback 到 worker 角色的 agent', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const leader = makeAgent('leader', {
        teamRole: 'leader',
        canCoordinate: true,
        capabilities: ['coordination'],
      });
      const worker = makeAgent('worker', { teamRole: 'worker' });
      const input: TaskDecompositionInput = {
        task: '未知能力任务',
        availableAgents: [leader, worker],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks[0].assignedAgentId).toBe('worker');
    });

    it('能力匹配：无匹配且无 worker 时 fallback 到第一个 agent', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const a1 = makeAgent('a1', { teamRole: 'leader', canCoordinate: true });
      const input: TaskDecompositionInput = {
        task: '未知任务',
        availableAgents: [a1],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks[0].assignedAgentId).toBe('a1');
    });

    it("依赖检测：含 'then' 关键词的子任务依赖前一个", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'do step A. then do step B',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(2);
      expect(subtasks[0].dependsOn).toEqual([]);
      expect(subtasks[1].dependsOn).toEqual(['subtask-1']);
    });

    it("依赖检测：含 '然后' 关键词的子任务依赖前一个", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: '执行步骤A。然后执行步骤B',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(2);
      expect(subtasks[1].dependsOn).toEqual(['subtask-1']);
    });

    it('依赖检测：无依赖关键词的子任务 dependsOn 为空', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: '任务A。任务B。任务C',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(3);
      for (const st of subtasks) {
        expect(st.dependsOn).toEqual([]);
      }
    });

    it('依赖检测：连续依赖关键词形成链式依赖', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'step 1. then step 2. then step 3. finally step 4',
        availableAgents: [makeAgent('a1')],
      };

      const subtasks = await Effect.runPromise(coordinator.decompose(input));
      expect(subtasks.length).toBe(4);
      expect(subtasks[0].dependsOn).toEqual([]);
      expect(subtasks[1].dependsOn).toEqual(['subtask-1']);
      expect(subtasks[2].dependsOn).toEqual(['subtask-2']);
      expect(subtasks[3].dependsOn).toEqual(['subtask-3']);
    });
  });

  // ── aggregate: 结果汇总 ──

  describe('aggregate: 结果汇总', () => {
    it("空结果列表生成 '无子任务执行' summary", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const report = await Effect.runPromise(coordinator.aggregate([], []));

      expect(report.totalSubTasks).toBe(0);
      expect(report.successCount).toBe(0);
      expect(report.failureCount).toBe(0);
      expect(report.skippedCount).toBe(0);
      expect(report.summary).toBe('无子任务执行');
    });

    it("全部成功生成 '全部成功：N/N 子任务完成' summary", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 's1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 's2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
      ];
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: 's1', status: 'success', output: 'o1' },
        { subTaskId: 's2', status: 'success', output: 'o2' },
      ];

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks));
      expect(report.totalSubTasks).toBe(2);
      expect(report.successCount).toBe(2);
      expect(report.failureCount).toBe(0);
      expect(report.skippedCount).toBe(0);
      expect(report.summary).toBe('全部成功：2/2 子任务完成');
    });

    it("部分失败生成 '协调完成：共 N 子任务，...' summary", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 's1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 's2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
        { id: 's3', goal: 'C', assignedAgentId: 'a1', dependsOn: [] },
      ];
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: 's1', status: 'success', output: 'o1' },
        { subTaskId: 's2', status: 'failure', error: 'err' },
        { subTaskId: 's3', status: 'skipped', error: 'upstream fail' },
      ];

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks));
      expect(report.totalSubTasks).toBe(3);
      expect(report.successCount).toBe(1);
      expect(report.failureCount).toBe(1);
      expect(report.skippedCount).toBe(1);
      expect(report.summary).toContain('协调完成');
      expect(report.summary).toContain('成功 1');
      expect(report.summary).toContain('失败 1');
      expect(report.summary).toContain('跳过 1');
    });

    it('全部失败 summary 仅含失败统计', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 's1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
        { id: 's2', goal: 'B', assignedAgentId: 'a1', dependsOn: [] },
      ];
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: 's1', status: 'failure', error: 'e1' },
        { subTaskId: 's2', status: 'failure', error: 'e2' },
      ];

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks));
      expect(report.successCount).toBe(0);
      expect(report.failureCount).toBe(2);
      expect(report.skippedCount).toBe(0);
      expect(report.summary).toContain('失败 2');
      expect(report.summary).not.toContain('成功');
    });

    it('report 包含完整 subtasks 和 results 字段', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const subtasks: ReadonlyArray<SubTask> = [
        { id: 's1', goal: 'A', assignedAgentId: 'a1', dependsOn: [] },
      ];
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: 's1', status: 'success', output: 'o1' },
      ];

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks));
      expect(report.subtasks).toBe(subtasks);
      expect(report.results).toBe(results);
    });
  });

  // ── coordinate: 组合三步 ──

  describe('coordinate: 组合三步（decompose → schedule → aggregate）', () => {
    it('空 availableAgents 返回空报告', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'anything',
        availableAgents: [],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(0);
      expect(report.results).toEqual([]);
      expect(report.summary).toBe('无子任务执行');
    });

    it('单任务单 agent 全流程成功', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'research the codebase',
        availableAgents: [makeAgent('a1')],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(1);
      expect(report.successCount).toBe(1);
      expect(report.failureCount).toBe(0);
      expect(report.summary).toBe('全部成功：1/1 子任务完成');
      expect(report.subtasks[0].assignedAgentId).toBe('a1');
      expect(report.results[0].output).toBe('output-subtask-1');
    });

    it('多任务全流程：分解 → 并行执行 → 汇总', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const tester = makeAgent('tester', { capabilities: ['test-generation'] });
      const writer = makeAgent('writer', { capabilities: ['documentation'] });
      const input: TaskDecompositionInput = {
        task: '编写单元测试。编写文档',
        availableAgents: [tester, writer],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(2);
      expect(report.successCount).toBe(2);
      const testTask = report.subtasks.find((s) => s.goal.includes('测试'));
      const docTask = report.subtasks.find((s) => s.goal.includes('文档'));
      expect(testTask?.assignedAgentId).toBe('tester');
      expect(docTask?.assignedAgentId).toBe('writer');
      expect(report.summary).toBe('全部成功：2/2 子任务完成');
    });

    it('含依赖的全流程：分解 → 串行执行 → 汇总', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'step A. then step B. finally step C',
        availableAgents: [makeAgent('a1')],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(3);
      expect(report.successCount).toBe(3);
      expect(report.subtasks[0].dependsOn).toEqual([]);
      expect(report.subtasks[1].dependsOn).toEqual(['subtask-1']);
      expect(report.subtasks[2].dependsOn).toEqual(['subtask-2']);
      expect(report.summary).toBe('全部成功：3/3 子任务完成');
    });

    it('含失败的全流程：分解 → 执行（部分失败 + 跳过）→ 汇总', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ failures: ['subtask-1'] }),
      });
      const input: TaskDecompositionInput = {
        task: 'step A. then step B. finally step C',
        availableAgents: [makeAgent('a1')],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(3);
      expect(report.successCount).toBe(1);
      expect(report.failureCount).toBe(1);
      expect(report.skippedCount).toBe(1);
      expect(report.summary).toContain('失败 1');
      expect(report.summary).toContain('跳过 1');
    });

    it('全流程保持 subtasks 与 results 一一对应', async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      });
      const input: TaskDecompositionInput = {
        task: 'A。B。C。D',
        availableAgents: [makeAgent('a1')],
      };

      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.subtasks.length).toBe(4);
      expect(report.results.length).toBe(4);
      for (const st of report.subtasks) {
        const r = report.results.find((r) => r.subTaskId === st.id);
        expect(r).toBeDefined();
        expect(r?.status).toBe('success');
      }
    });
  });

  // ── makeCoordinatorLive（Layer 装配）──

  describe('makeCoordinatorLive: Layer 装配', () => {
    it('通过 Layer 装配可用（Coordinator Tag 解析）', async () => {
      const { Layer, Effect } = await import('effect');
      const { Coordinator, makeCoordinatorLive } = await import('../coordinator');
      const CoordinatorLive = makeCoordinatorLive({
        executor: makeMockExecutor(),
      });

      await Effect.runPromise(
        Effect.gen(function* () {
          const coord = yield* Coordinator;
          const subtasks = yield* coord.decompose({
            task: 'simple task',
            availableAgents: [makeAgent('a1')],
          });
          expect(subtasks.length).toBe(1);
        }).pipe(Effect.provide(CoordinatorLive)),
      );
    });
  });
});
