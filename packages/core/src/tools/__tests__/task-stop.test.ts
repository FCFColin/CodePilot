// task-stop.test.ts — P3-8: task_stop 工具测试
//
// 测试范围（覆盖 4 个核心场景 + 2 个边界场景）：
// 1. 正常停止：team 存在 + agent 在 registry 中标记为 running → status="stopped"
// 2. team 不存在：调用 task_stop 时 teamId 未注册 → stopped=[]（幂等）
// 3. agent 不在 team 中：agentId 不是 team 成员 → status="not-found"
// 4. agent 未运行（task 已完成）：team 成员但未在 registry 中 → status="not-running"
// 5. 停止已停止的 task：连续两次停止同一 agent → 第二次返回 "already-stopped"（幂等）
// 6. 停止整个 team（agentId 省略）：所有成员返回 "stopped"
//
// Layer 装配：
// - makeSubAgentOrchestratorLive（提供 createTeam/getTeam/deleteTeam，mock provider/toolRegistry）
// - TaskStopRegistryLive（P3-8 新增，提供 markRunning/interrupt/getStatus）
//
// 注意：setup + tool 调用必须在同一 Effect 上下文中（共享同一 Layer 实例的 Ref 状态），
// 否则每个 Effect.provide 会创建新的 Ref，导致 team 丢失。
import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import { Tool, type ToolCallContext } from '@codepilot/tool';
import { taskStopTool } from '../multi-agent/task';
import { SubAgentService } from '../../subagent/service';
import { makeSubAgentOrchestratorLive } from '../../subagent/coordinator';
import { TaskStopRegistryService, TaskStopRegistryLive } from '../../subagent/teammate';
import type { Provider, ToolRegistry } from '../../agent/loop';

// ============================================================================
// 测试辅助
// ============================================================================

const ctx: ToolCallContext = {
  sessionId: 'test-session-1',
  requestId: 'test-request-1',
};

// ============================================================================
// 测试辅助：minimal mock provider + toolRegistry
// task_stop 测试不触发 spawn，故 provider/toolRegistry 仅需满足类型签名。
// ============================================================================

const mockProvider: Provider = {
  stream: () => Effect.die('mockProvider.stream not used in task-stop tests'),
  formatAssistantMessage: () => 'mockProvider.formatAssistantMessage not used in task-stop tests',
};

const mockToolRegistry: ToolRegistry = {
  get: () => undefined,
  list: () => [],
  filterByPolicy: () => [],
  formatToolsForLLM: () => [],
};

/** 合并 SubAgentService + TaskStopRegistry 两个 Layer，供测试使用。 */
const testLayer = Layer.mergeAll(
  makeSubAgentOrchestratorLive({
    provider: mockProvider,
    toolRegistry: mockToolRegistry,
  }),
  TaskStopRegistryLive,
);

/**
 * task_stop 工具的输出类型（运行时断言用）。
 */
interface TaskStopOutput {
  readonly teamId: string;
  readonly stopped: ReadonlyArray<{
    readonly agentId: string;
    readonly status: string;
  }>;
}

/**
 * 调用 task_stop 工具，返回 Effect（需与 setup 在同一 Effect 上下文中使用）。
 *
 * 用法：
 * ```ts
 * const output = yield* callTaskStop({ teamId, agentId: "a1" })
 * ```
 */
function callTaskStop(input: { teamId: string; agentId?: string }) {
  return Tool.settle(taskStopTool, { input }, ctx).pipe(
    Effect.map((output) => output as TaskStopOutput),
  );
}

// ============================================================================
// 测试用例
// ============================================================================

describe('P3-8: task_stop 工具', () => {
  // --------------------------------------------------------------------------
  // 1. 正常停止
  // --------------------------------------------------------------------------

  it('场景1: 正常停止运行中的 agent（status=stopped）', async () => {
    const program = Effect.gen(function* () {
      // 准备：创建团队 + 标记 agent 为运行中
      const svc = yield* SubAgentService;
      const reg = yield* TaskStopRegistryService;
      const team = yield* svc.createTeam({
        name: 'test-team-1',
        leader: 'leader-1',
        members: ['worker-1', 'worker-2'],
      });
      yield* reg.markRunning(team.id, 'worker-1');

      // 执行：停止 worker-1
      return yield* callTaskStop({ teamId: team.id, agentId: 'worker-1' });
    });

    const output = await Effect.runPromise(program.pipe(Effect.provide(testLayer)));

    // 断言
    expect(output.stopped).toHaveLength(1);
    expect(output.stopped[0].agentId).toBe('worker-1');
    expect(output.stopped[0].status).toBe('stopped');
  });

  // --------------------------------------------------------------------------
  // 2. team 不存在
  // --------------------------------------------------------------------------

  it('场景2: team 不存在时返回空 stopped（幂等）', async () => {
    const program = callTaskStop({
      teamId: 'non-existent-team-id',
      agentId: 'any-agent',
    });

    const output = await Effect.runPromise(program.pipe(Effect.provide(testLayer)));

    expect(output.teamId).toBe('non-existent-team-id');
    expect(output.stopped).toEqual([]);
  });

  // --------------------------------------------------------------------------
  // 3. agent 不在 team 中
  // --------------------------------------------------------------------------

  it('场景3: agentId 不在 team 成员中返回 not-found', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const team = yield* svc.createTeam({
        name: 'test-team-2',
        leader: 'leader-2',
        members: ['member-2'],
      });
      return yield* callTaskStop({ teamId: team.id, agentId: 'stranger' });
    });

    const output = await Effect.runPromise(program.pipe(Effect.provide(testLayer)));

    expect(output.stopped).toHaveLength(1);
    expect(output.stopped[0].agentId).toBe('stranger');
    expect(output.stopped[0].status).toBe('not-found');
  });

  // --------------------------------------------------------------------------
  // 4. agent 未运行（task 已完成）
  // --------------------------------------------------------------------------

  it('场景4: agent 是 team 成员但未运行时返回 not-running（task 已完成）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const team = yield* svc.createTeam({
        name: 'test-team-3',
        leader: 'leader-3',
        members: ['member-3'],
      });
      // 不调用 markRunning，模拟 agent 已完成（不在 registry 中）
      return yield* callTaskStop({ teamId: team.id, agentId: 'member-3' });
    });

    const output = await Effect.runPromise(program.pipe(Effect.provide(testLayer)));

    expect(output.stopped).toHaveLength(1);
    expect(output.stopped[0].agentId).toBe('member-3');
    expect(output.stopped[0].status).toBe('not-running');
  });

  // --------------------------------------------------------------------------
  // 5. 停止已停止的 task（幂等性）
  // --------------------------------------------------------------------------

  it('场景5: 重复停止同一 agent 返回 already-stopped（幂等）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const reg = yield* TaskStopRegistryService;
      const team = yield* svc.createTeam({
        name: 'test-team-4',
        leader: 'leader-4',
        members: ['worker-4'],
      });
      yield* reg.markRunning(team.id, 'worker-4');

      // 第一次停止
      const output1 = yield* callTaskStop({ teamId: team.id, agentId: 'worker-4' });
      // 第二次停止（同一 agent）
      const output2 = yield* callTaskStop({ teamId: team.id, agentId: 'worker-4' });

      return { output1, output2 };
    });

    const { output1, output2 } = await Effect.runPromise(program.pipe(Effect.provide(testLayer)));

    // 第一次：应返回 "stopped"
    expect(output1.stopped).toHaveLength(1);
    expect(output1.stopped[0].status).toBe('stopped');

    // 第二次：应返回 "already-stopped"（幂等）
    expect(output2.stopped).toHaveLength(1);
    expect(output2.stopped[0].agentId).toBe('worker-4');
    expect(output2.stopped[0].status).toBe('already-stopped');
  });

  // --------------------------------------------------------------------------
  // 6. 停止整个 team（agentId 省略）
  // --------------------------------------------------------------------------

  it('场景6: agentId 省略时停止整个 team（所有成员返回 stopped）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const team = yield* svc.createTeam({
        name: 'test-team-5',
        leader: 'leader-5',
        members: ['member-5a', 'member-5b'],
      });
      // 不指定 agentId，停止整个 team
      return yield* callTaskStop({ teamId: team.id });
    });

    const output = await Effect.runPromise(program.pipe(Effect.provide(testLayer)));

    expect(output.stopped).toHaveLength(3);
    const agentIds = output.stopped.map((s) => s.agentId).sort();
    expect(agentIds).toEqual(['leader-5', 'member-5a', 'member-5b']);
    // 所有人都标记为 stopped
    for (const entry of output.stopped) {
      expect(entry.status).toBe('stopped');
    }
  });

  // --------------------------------------------------------------------------
  // 边界：停止 leader（leader 也是 team 成员）
  // --------------------------------------------------------------------------

  it('边界: 停止 leader 时应正常返回（leader 也是 team 成员）', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const reg = yield* TaskStopRegistryService;
      const team = yield* svc.createTeam({
        name: 'test-team-6',
        leader: 'leader-6',
        members: [],
      });
      yield* reg.markRunning(team.id, 'leader-6');
      return yield* callTaskStop({ teamId: team.id, agentId: 'leader-6' });
    });

    const output = await Effect.runPromise(program.pipe(Effect.provide(testLayer)));

    expect(output.stopped).toHaveLength(1);
    expect(output.stopped[0].agentId).toBe('leader-6');
    expect(output.stopped[0].status).toBe('stopped');
  });

  // --------------------------------------------------------------------------
  // 边界：停止未标记 running 的 leader（task 已完成）
  // --------------------------------------------------------------------------

  it('边界: 停止未运行的 leader 时返回 not-running', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const team = yield* svc.createTeam({
        name: 'test-team-7',
        leader: 'leader-7',
        members: [],
      });
      // 不调用 markRunning
      return yield* callTaskStop({ teamId: team.id, agentId: 'leader-7' });
    });

    const output = await Effect.runPromise(program.pipe(Effect.provide(testLayer)));

    expect(output.stopped).toHaveLength(1);
    expect(output.stopped[0].agentId).toBe('leader-7');
    expect(output.stopped[0].status).toBe('not-running');
  });
});
