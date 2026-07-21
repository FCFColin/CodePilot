// Task 运行时工具 — task_output（查询 agent 输出）+ task_stop（停止 agent/team）。
// V2 Tool.make 工厂；委托 SubAgentService。
import { Effect, Schema } from 'effect';
import { Tool, type ToolV2 } from '@codepilot/tool';
import { SubAgentService } from '../../subagent/service';
import { TaskStopRegistryService } from '../../subagent/teammate';
import { getTeamOrFail, mapSubAgentError, type V2Effect } from './helpers';

// --- task_output ---

const TaskOutputInput = Schema.Struct({
  teamId: Schema.String.annotations({ description: '团队 ID' }),
  agentId: Schema.optional(Schema.String).annotations({
    description: '要查询的 agent ID（省略时返回团队所有成员的输出）',
  }),
}).annotations({ identifier: 'TaskOutputInput' });

const AgentOutputEntry = Schema.Struct({
  agentId: Schema.String.annotations({ description: 'Agent ID' }),
  output: Schema.String.annotations({ description: 'Agent 的消息/输出摘要' }),
  status: Schema.String.annotations({ description: '状态：idle（无消息）/ active（有消息）' }),
});

const TaskOutputOutput = Schema.Struct({
  outputs: Schema.Array(AgentOutputEntry).annotations({
    description: '各 agent 的输出列表',
  }),
}).annotations({ identifier: 'TaskOutputOutput' });

// --- task_stop ---

const TaskStopInput = Schema.Struct({
  teamId: Schema.String.annotations({ description: '团队 ID' }),
  agentId: Schema.optional(Schema.String).annotations({
    description: '要停止的 agent ID（省略时停止整个团队）',
  }),
}).annotations({ identifier: 'TaskStopInput' });

const StoppedEntry = Schema.Struct({
  agentId: Schema.String.annotations({ description: 'Agent ID' }),
  status: Schema.String.annotations({
    description: '停止状态：stopped / already-stopped / not-running / not-found / not-implemented',
  }),
});

const TaskStopOutput = Schema.Struct({
  teamId: Schema.String.annotations({ description: '团队 ID' }),
  stopped: Schema.Array(StoppedEntry).annotations({
    description: '各 agent 的停止结果列表',
  }),
}).annotations({ identifier: 'TaskStopOutput' });

/** 将 agent 的消息列表整理为输出摘要（最近 20 条，无消息时 status=idle）。 */
function summarizeMessages(
  messages: ReadonlyArray<{
    from: string;
    to: string | 'broadcast';
    content: string;
    timestamp: number;
  }>,
): { output: string; status: string } {
  if (messages.length === 0) return { output: '', status: 'idle' };
  const recent = messages.slice(-20);
  const lines = recent.map((m) => `[${m.from} → ${m.to}] ${m.content}`);
  const prefix = messages.length > 20 ? `(显示最近 20 条，共 ${messages.length} 条)\n` : '';
  return { output: prefix + lines.join('\n'), status: 'active' };
}

/** TaskOutput 工具：agentId 指定返回该 agent 输出，省略返回团队所有成员。 */
export const taskOutputTool: ToolV2<
  Schema.Schema.Type<typeof TaskOutputInput>,
  Schema.Schema.Type<typeof TaskOutputOutput>
> = Tool.make({
  name: 'task_output',
  description:
    '查询团队中 agent 的当前输出。agentId 省略时返回团队所有成员（leader + members）的输出。' +
    '输出为 agent 的 inbox 消息摘要。',
  input: TaskOutputInput,
  output: TaskOutputOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const team = yield* getTeamOrFail(svc, input.teamId, 'task_output');
      const targetAgents: string[] =
        input.agentId !== undefined ? [input.agentId] : [team.leader, ...team.members];
      const results = yield* Effect.all(
        targetAgents.map((agentId) =>
          svc.getMessages(agentId, { teamId: input.teamId }).pipe(
            Effect.map((messages) => ({ agentId, ...summarizeMessages(messages) })),
          ),
        ),
        { concurrency: 'unbounded' },
      );
      return { outputs: Array.from(results) };
    }) as V2Effect<Schema.Schema.Type<typeof TaskOutputOutput>>,
});

/**
 * TaskStop 工具 — 停止 agent 或整个团队。
 * - agentId 省略：停止整个 team（deleteTeam，标记 disbanded）
 * - agentId 指定：通过 TaskStopRegistryService 中断（registry 中断 Fiber 或仅状态标记）
 * 幂等：team 不存在返回 stopped=[]；agent 已停止返回 "already-stopped"。
 */
export const taskStopTool: ToolV2<
  Schema.Schema.Type<typeof TaskStopInput>,
  Schema.Schema.Type<typeof TaskStopOutput>
> = Tool.make({
  name: 'task_stop',
  description:
    '停止团队中指定 agent，或停止整个团队（agentId 省略时）。' +
    '停止团队会标记为 disbanded，无法再发送消息。' +
    '停止单个 agent 会中断其运行（若正在运行）。',
  input: TaskStopInput,
  output: TaskStopOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const registry = yield* TaskStopRegistryService;

      const team = yield* svc
        .getTeam(input.teamId)
        .pipe(Effect.mapError(mapSubAgentError('task_stop')));

      // 幂等：团队不存在，返回空 stopped
      if (team === undefined) return { teamId: input.teamId, stopped: [] };

      // 停止单个 agent（registry 中断）
      if (input.agentId !== undefined) {
        const isMember =
          team.leader === input.agentId || team.members.includes(input.agentId);
        if (!isMember) {
          return {
            teamId: input.teamId,
            stopped: [{ agentId: input.agentId, status: 'not-found' }],
          };
        }
        const result = yield* registry
          .interrupt(input.teamId, input.agentId)
          .pipe(Effect.mapError(mapSubAgentError('task_stop')));
        return {
          teamId: input.teamId,
          stopped: [{ agentId: input.agentId, status: result.status }],
        };
      }

      // 停止整个 team（委托 deleteTeam）
      yield* svc
        .deleteTeam(input.teamId)
        .pipe(Effect.mapError(mapSubAgentError('task_stop')));

      const allMembers = [team.leader, ...team.members];
      return {
        teamId: input.teamId,
        stopped: allMembers.map((agentId) => ({ agentId, status: 'stopped' })),
      };
    }) as V2Effect<Schema.Schema.Type<typeof TaskStopOutput>>,
});
