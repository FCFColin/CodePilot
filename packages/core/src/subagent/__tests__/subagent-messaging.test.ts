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

describe('SubTask 27.2: 消息传递', () => {
  it('sendMessage: 点对点消息（from → to）写入目标 agent inbox', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'p2p',
          leader: 'leader-1',
          members: ['worker-1'],
        });

        const msg = yield* svc.sendMessage({
          from: 'leader-1',
          to: 'worker-1',
          teamId: team.id,
          content: 'hello worker',
        });

        // 返回的消息快照
        expect(msg.from).toBe('leader-1');
        expect(msg.to).toBe('worker-1');
        expect(msg.teamId).toBe(team.id);
        expect(msg.content).toBe('hello worker');
        expect(msg.delivered).toBe(true);
        expect(typeof msg.id).toBe('string');
        expect(msg.timestamp).toBeGreaterThan(0);

        // worker-1 的 inbox 应有该消息
        const inbox = yield* svc.getMessages('worker-1');
        expect(inbox.length).toBe(1);
        expect(inbox[0].content).toBe('hello worker');
        expect(inbox[0].from).toBe('leader-1');
        expect(inbox[0].to).toBe('worker-1');
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('sendMessage: 点对点消息不写入发送者自己的 inbox', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'p2p-self',
          leader: 'A',
          members: ['B'],
        });

        yield* svc.sendMessage({
          from: 'A',
          to: 'B',
          teamId: team.id,
          content: 'to B only',
        });

        const aInbox = yield* svc.getMessages('A');
        expect(aInbox).toEqual([]);

        const bInbox = yield* svc.getMessages('B');
        expect(bInbox.length).toBe(1);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // sendMessage 广播
  // --------------------------------------------------------------------------

  it("sendMessage: 广播消息（to='broadcast'）投递到所有成员（不含发送者）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'broadcast',
          leader: 'L',
          members: ['W1', 'W2', 'W3'],
        });

        const msg = yield* svc.sendMessage({
          from: 'L',
          to: 'broadcast',
          teamId: team.id,
          content: 'team announcement',
        });

        expect(msg.to).toBe('broadcast');
        expect(msg.delivered).toBe(true);

        // 发送者 L 不应收到自己的广播
        const lInbox = yield* svc.getMessages('L');
        expect(lInbox).toEqual([]);

        // 三个 worker 都应收到
        for (const w of ['W1', 'W2', 'W3']) {
          const inbox = yield* svc.getMessages(w);
          expect(inbox.length).toBe(1);
          expect(inbox[0].content).toBe('team announcement');
          expect(inbox[0].from).toBe('L');
          expect(inbox[0].to).toBe('broadcast');
        }
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('sendMessage: 广播消息由 member 发送时，leader 和其他成员都收到（不含发送者）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'broadcast-from-member',
          leader: 'L',
          members: ['W1', 'W2'],
        });

        yield* svc.sendMessage({
          from: 'W1',
          to: 'broadcast',
          teamId: team.id,
          content: 'from W1',
        });

        // W1 自己不应收到
        const w1Inbox = yield* svc.getMessages('W1');
        expect(w1Inbox).toEqual([]);

        // L 和 W2 都应收到
        const lInbox = yield* svc.getMessages('L');
        expect(lInbox.length).toBe(1);
        expect(lInbox[0].from).toBe('W1');

        const w2Inbox = yield* svc.getMessages('W2');
        expect(w2Inbox.length).toBe(1);
        expect(w2Inbox[0].from).toBe('W1');
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('sendMessage: 广播消息到无成员团队（仅 leader），leader 不收到自己', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'solo-broadcast',
          leader: 'only-leader',
          members: [],
        });

        const msg = yield* svc.sendMessage({
          from: 'only-leader',
          to: 'broadcast',
          teamId: team.id,
          content: 'anyone there?',
        });

        // 消息成功返回（即使无接收者）
        expect(msg.delivered).toBe(true);

        // leader 自己 inbox 仍为空
        const inbox = yield* svc.getMessages('only-leader');
        expect(inbox).toEqual([]);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  // --------------------------------------------------------------------------
  // getMessages 查询
  // --------------------------------------------------------------------------

  it('getMessages: 返回 agent 的完整 inbox（peek 语义，不删除）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'peek',
          leader: 'A',
          members: ['B'],
        });

        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'msg-1' });
        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'msg-2' });
        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'msg-3' });

        // 第一次读取
        const inbox1 = yield* svc.getMessages('B');
        expect(inbox1.length).toBe(3);
        expect(inbox1.map((m) => m.content)).toEqual(['msg-1', 'msg-2', 'msg-3']);

        // 第二次读取（peek 语义，消息仍在）
        const inbox2 = yield* svc.getMessages('B');
        expect(inbox2.length).toBe(3);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('getMessages: 按 teamId 过滤', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team1 = yield* svc.createTeam({
          name: 't1',
          leader: 'L',
          members: ['W'],
        });
        const team2 = yield* svc.createTeam({
          name: 't2',
          leader: 'L',
          members: ['W'],
        });

        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: team1.id, content: 'from-t1' });
        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: team2.id, content: 'from-t2' });
        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: team1.id, content: 'from-t1-again' });

        // 全部 inbox（无过滤）
        const all = yield* svc.getMessages('W');
        expect(all.length).toBe(3);

        // 仅 team1
        const t1Only = yield* svc.getMessages('W', { teamId: team1.id });
        expect(t1Only.length).toBe(2);
        expect(t1Only.every((m) => m.teamId === team1.id)).toBe(true);
        expect(t1Only.map((m) => m.content)).toEqual(['from-t1', 'from-t1-again']);

        // 仅 team2
        const t2Only = yield* svc.getMessages('W', { teamId: team2.id });
        expect(t2Only.length).toBe(1);
        expect(t2Only[0].content).toBe('from-t2');
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  // ── getMessages 过滤 ──

  it('getMessages: 按 since 时间戳过滤', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'since',
          leader: 'A',
          members: ['B'],
        });

        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'old' });
        yield* Effect.sleep('5 millis');
        const midTimestamp = Date.now();
        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'new-1' });
        yield* svc.sendMessage({ from: 'A', to: 'B', teamId: team.id, content: 'new-2' });

        const after = yield* svc.getMessages('B', { since: midTimestamp });
        expect(after.length).toBe(2);
        expect(after.map((m) => m.content)).toEqual(['new-1', 'new-2']);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('getMessages: 不存在的 agent 返回空数组（不抛错）', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const inbox = yield* svc.getMessages('nonexistent-agent');
        expect(inbox).toEqual([]);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('getMessages: 组合 teamId + since 过滤', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const t1 = yield* svc.createTeam({ name: 't1', leader: 'L', members: ['W'] });
        const t2 = yield* svc.createTeam({ name: 't2', leader: 'L', members: ['W'] });

        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: t1.id, content: 't1-old' });
        yield* Effect.sleep('5 millis');
        const ts = Date.now();
        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: t1.id, content: 't1-new' });
        yield* svc.sendMessage({ from: 'L', to: 'W', teamId: t2.id, content: 't2-new' });

        const filtered = yield* svc.getMessages('W', { teamId: t1.id, since: ts });
        expect(filtered.length).toBe(1);
        expect(filtered[0].content).toBe('t1-new');
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  // ── 错误场景 ──

  it('sendMessage: 团队不存在时抛 SubAgentError', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const result = yield* Effect.either(
          svc.sendMessage({
            from: 'A',
            to: 'B',
            teamId: 'nonexistent-team',
            content: 'x',
          }),
        );
        expect(result._tag).toBe('Left');
        if (result._tag === 'Left') {
          expect(result.left).toBeInstanceOf(SubAgentError);
          expect(result.left.message).toContain('Team not found');
          expect(result.left.teamId).toBe('nonexistent-team');
        }
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('sendMessage: 团队已解散时抛 SubAgentError', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'disbanded',
          leader: 'A',
          members: ['B'],
        });
        yield* svc.deleteTeam(team.id);

        const result = yield* Effect.either(
          svc.sendMessage({
            from: 'A',
            to: 'B',
            teamId: team.id,
            content: 'after disband',
          }),
        );
        expect(result._tag).toBe('Left');
        if (result._tag === 'Left') {
          expect(result.left).toBeInstanceOf(SubAgentError);
          expect(result.left.message).toContain('disbanded');
        }
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  // ── 综合场景 ──

  it('综合: 多 agent 多消息混合场景', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'mixed',
          leader: 'L',
          members: ['W1', 'W2'],
        });

        yield* svc.sendMessage({ from: 'L', to: 'W1', teamId: team.id, content: 'task for W1' });
        yield* svc.sendMessage({ from: 'L', to: 'broadcast', teamId: team.id, content: 'team sync' });
        yield* svc.sendMessage({ from: 'W1', to: 'W2', teamId: team.id, content: 'W1 to W2' });

        const w1Inbox = yield* svc.getMessages('W1');
        expect(w1Inbox.length).toBe(2);
        expect(w1Inbox.map((m) => m.content).sort()).toEqual(['task for W1', 'team sync']);

        const w2Inbox = yield* svc.getMessages('W2');
        expect(w2Inbox.length).toBe(2);
        expect(w2Inbox.map((m) => m.content).sort()).toEqual(['W1 to W2', 'team sync']);

        const lInbox = yield* svc.getMessages('L');
        expect(lInbox).toEqual([]);
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });

  it('综合: 消息时间戳单调递增', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService;
        const team = yield* svc.createTeam({
          name: 'ts',
          leader: 'A',
          members: ['B'],
        });

        for (let i = 0; i < 5; i++) {
          yield* svc.sendMessage({
            from: 'A',
            to: 'B',
            teamId: team.id,
            content: `msg-${i}`,
          });
        }

        const inbox = yield* svc.getMessages('B');
        expect(inbox.length).toBe(5);
        for (let i = 1; i < inbox.length; i++) {
          expect(inbox[i].timestamp).toBeGreaterThanOrEqual(inbox[i - 1].timestamp);
        }
      }).pipe(Effect.provide(messageSubAgentLive)),
    );
  });
});
