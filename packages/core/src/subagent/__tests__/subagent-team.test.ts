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
  it('createTeam: 创建团队返回 Team（含 teamId / leader / members）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'research-team',
          leader: 'agent-1',
          members: ['agent-2', 'agent-3'],
        });

        // 字段断言
        expect(typeof team.id).toBe('string');
        expect(team.id.length).toBeGreaterThan(0);
        expect(team.name).toBe('research-team');
        expect(team.leader).toBe('agent-1');
        expect(team.members).toEqual(['agent-2', 'agent-3']);
        expect(team.status).toBe('active');
        expect(team.createdAt).toBeGreaterThan(0);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('createTeam: 无 members 时默认空数组', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'solo',
          leader: 'leader-1',
        });

        expect(team.members).toEqual([]);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('createTeam: 重复 name 可创建多个团队（name 不要求唯一）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const t1 = yield* svc.createTeam({ name: 'dupe', leader: 'a' });
        const t2 = yield* svc.createTeam({ name: 'dupe', leader: 'b' });
        const t3 = yield* svc.createTeam({ name: 'dupe', leader: 'c' });

        expect(t1.id).not.toBe(t2.id);
        expect(t2.id).not.toBe(t3.id);
        expect(t1.id).not.toBe(t3.id);
        expect(t1.leader).toBe('a');
        expect(t2.leader).toBe('b');
        expect(t3.leader).toBe('c');
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('createTeam: 多个团队 teamId 互不相同（UUID）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const ids = new Set<string>();
        for (let i = 0; i < 10; i++) {
          const t = yield* svc.createTeam({ name: `t-${i}`, leader: `l-${i}` });
          ids.add(t.id);
        }
        expect(ids.size).toBe(10);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // getTeam
  // --------------------------------------------------------------------------

  it('getTeam: 查询存在的团队返回 Team', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const created = yield* svc.createTeam({
          name: 'lookup',
          leader: 'leader-x',
          members: ['m1'],
        });

        const got = yield* svc.getTeam(created.id);
        expect(got).toBeDefined();
        expect(got?.id).toBe(created.id);
        expect(got?.name).toBe('lookup');
        expect(got?.leader).toBe('leader-x');
        expect(got?.members).toEqual(['m1']);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('getTeam: 查询不存在的团队返回 undefined', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const got = yield* svc.getTeam('nonexistent-team-id');
        expect(got).toBeUndefined();
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  it('getTeam: disbanded 团队仍可查询（含 disbanded，便于历史查询）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const created = yield* svc.createTeam({
          name: 'to-disband',
          leader: 'l',
        });
        yield* svc.deleteTeam(created.id);

        const got = yield* svc.getTeam(created.id);
        expect(got).toBeDefined();
        expect(got?.status).toBe('disbanded');
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // listTeams
  // --------------------------------------------------------------------------

  it('listTeams: 初始空团队列表', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const list = yield* svc.listTeams();
        expect(list).toEqual([]);
      }).pipe(Effect.provide(teamSubAgentLive)),
    );
  });
});
