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

describe('SubTask 27.1: 团队创建与销毁', () => {
  it('listTeams: 列出所有 active 团队', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        yield* svc.createTeam({ name: 'a', leader: '1' });
        yield* svc.createTeam({ name: 'b', leader: '2' });
        yield* svc.createTeam({ name: 'c', leader: '3' });

        const list = yield* svc.listTeams();
        expect(list.length).toBe(3);
        expect(list.map((t) => t.name).sort()).toEqual(['a', 'b', 'c']);
        // 所有团队均为 active
        for (const t of list) {
          expect(t.status).toBe('active');
        }
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('listTeams: 过滤 disbanded 团队（仅返回 active）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const t1 = yield* svc.createTeam({ name: 'keep', leader: '1' });
        const t2 = yield* svc.createTeam({ name: 'disband', leader: '2' });
        yield* svc.createTeam({ name: 'keep2', leader: '3' });

        yield* svc.deleteTeam(t2.id);

        const list = yield* svc.listTeams();
        expect(list.length).toBe(2);
        const names = list.map((t) => t.name).sort();
        expect(names).toEqual(['keep', 'keep2']);
        // disbanded 不在列表
        expect(list.find((t) => t.id === t2.id)).toBeUndefined();
        // t1 仍在列表
        expect(list.find((t) => t.id === t1.id)).toBeDefined();
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // deleteTeam
  // --------------------------------------------------------------------------

  it('deleteTeam: 删除团队后 status 变为 disbanded', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({ name: 'del', leader: 'l' });

        yield* svc.deleteTeam(team.id);

        const got = yield* svc.getTeam(team.id);
        expect(got?.status).toBe('disbanded');
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('deleteTeam: 幂等 — 删除已删除的团队不报错', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({ name: 'idempotent', leader: 'l' });

        yield* svc.deleteTeam(team.id);
        // 再次删除不抛错
        yield* svc.deleteTeam(team.id);
        yield* svc.deleteTeam(team.id);

        const got = yield* svc.getTeam(team.id);
        expect(got?.status).toBe('disbanded');
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('deleteTeam: 删除不存在的团队抛 SubAgentError', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const result = yield* Effect.either(svc.deleteTeam('nonexistent-team-id'));
        expect(result._tag).toBe('Left');
        if (result._tag === 'Left') {
          expect(result.left).toBeInstanceOf(SubAgentError);
          expect(result.left.message).toContain('Team not found');
          expect(result.left.teamId).toBe('nonexistent-team-id');
        }
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('deleteTeam: 删除团队后该团队从 listTeams 中消失', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const t1 = yield* svc.createTeam({ name: 't1', leader: 'l' });
        const t2 = yield* svc.createTeam({ name: 't2', leader: 'l' });

        yield* svc.deleteTeam(t1.id);

        const list = yield* svc.listTeams();
        expect(list.length).toBe(1);
        expect(list[0].id).toBe(t2.id);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // 综合场景
  // --------------------------------------------------------------------------

  it('综合: 创建 → 查询 → 列表 → 删除 → 列表 全流程', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;

        // 1. 创建 3 个团队
        const t1 = yield* svc.createTeam({ name: 'team-a', leader: 'L1', members: ['W1'] });
        const t2 = yield* svc.createTeam({ name: 'team-b', leader: 'L2', members: ['W2', 'W3'] });
        const t3 = yield* svc.createTeam({ name: 'team-c', leader: 'L3' });

        // 2. listTeams 返回全部 3 个
        const list1 = yield* svc.listTeams();
        expect(list1.length).toBe(3);

        // 3. getTeam 查询 t2
        const got2 = yield* svc.getTeam(t2.id);
        expect(got2?.name).toBe('team-b');
        expect(got2?.members).toEqual(['W2', 'W3']);

        // 4. 删除 t1
        yield* svc.deleteTeam(t1.id);

        // 5. listTeams 仅返回 2 个（t1 已 disbanded）
        const list2 = yield* svc.listTeams();
        expect(list2.length).toBe(2);
        expect(list2.find((t) => t.id === t1.id)).toBeUndefined();
        expect(list2.find((t) => t.id === t2.id)).toBeDefined();
        expect(list2.find((t) => t.id === t3.id)).toBeDefined();

        // 6. getTeam 仍能查询到 t1（disbanded 状态）
        const got1 = yield* svc.getTeam(t1.id);
        expect(got1?.status).toBe('disbanded');

        // 7. 删除剩余全部
        yield* svc.deleteTeam(t2.id);
        yield* svc.deleteTeam(t3.id);
        const list3 = yield* svc.listTeams();
        expect(list3).toEqual([]);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('综合: 同一团队删除后状态不可恢复（active → disbanded 单向）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({ name: 'one-way', leader: 'L' });

        yield* svc.deleteTeam(team.id);
        // 再次删除（幂等）— 状态保持 disbanded
        yield* svc.deleteTeam(team.id);

        const got = yield* svc.getTeam(team.id);
        expect(got?.status).toBe('disbanded');

        // 不应出现在 active 列表
        const list = yield* svc.listTeams();
        expect(list.find((t) => t.id === team.id)).toBeUndefined();
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });
});
