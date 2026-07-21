// Team 生命周期工具 — team_create（创建）+ team_delete（幂等删除）。
// V2 Tool.make 工厂；委托 SubAgentService。
import { Effect, Schema } from 'effect';
import { Tool, ToolError, type ToolV2 } from '@codepilot/tool';
import { SubAgentService } from '../../subagent/service';
import { SubAgentError } from '../../subagent/types';
import { BUILTIN_COORDINATOR_AGENT } from '../../agent/agent-registry';
import { mapSubAgentError, type V2Effect } from './helpers';

// --- team_create ---

const TeamCreateInput = Schema.Struct({
  name: Schema.String.annotations({ description: '团队名称（用户可读，不要求唯一）' }),
  agents: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String.annotations({ description: 'Agent ID' }),
        role: Schema.optional(
          Schema.Literal('leader', 'worker', 'observer', 'standalone'),
        ).annotations({ description: '团队角色（默认 standalone）' }),
      }),
    ),
  ).annotations({
    description: '初始成员列表（可选，可含 leader/worker/observer 角色）',
  }),
  withCoordinator: Schema.optional(Schema.Boolean).annotations({
    description: '是否自动用内置 coordinator 作为 leader（默认 false）',
  }),
}).annotations({ identifier: 'TeamCreateInput' });

const TeamCreateOutput = Schema.Struct({
  teamId: Schema.String.annotations({ description: '新创建的团队 ID' }),
  createdAt: Schema.Number.annotations({ description: '创建时间戳（毫秒）' }),
}).annotations({ identifier: 'TeamCreateOutput' });

// --- team_delete ---

const TeamDeleteInput = Schema.Struct({
  teamId: Schema.String.annotations({ description: '要删除的团队 ID' }),
}).annotations({ identifier: 'TeamDeleteInput' });

const TeamDeleteOutput = Schema.Struct({
  teamId: Schema.String.annotations({ description: '团队 ID' }),
  deleted: Schema.Boolean.annotations({ description: '是否已删除（团队不存在时为 false）' }),
}).annotations({ identifier: 'TeamDeleteOutput' });

/**
 * TeamCreate 工具 — 创建多智能体团队。
 * leader 解析：withCoordinator=true → 内置 coordinator；否则从 agents 中找 role=leader。
 */
export const teamCreateTool: ToolV2<
  Schema.Schema.Type<typeof TeamCreateInput>,
  Schema.Schema.Type<typeof TeamCreateOutput>
> = Tool.make({
  name: 'team_create',
  description:
    '创建一个多智能体团队。可指定初始成员列表（含角色：leader/worker/observer）' +
    '和是否使用内置 coordinator 作为 leader。返回 teamId 和创建时间戳。',
  input: TeamCreateInput,
  output: TeamCreateOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService;

      const leader =
        input.withCoordinator === true
          ? BUILTIN_COORDINATOR_AGENT.id
          : input.agents?.find((a) => a.role === 'leader')?.id;

      if (leader === undefined) {
        return yield* Effect.fail(
          ToolError.validation(
            'team_create',
            '必须指定 leader：通过 agents 中 role=leader，或 withCoordinator=true',
          ),
        );
      }

      const members = (input.agents ?? [])
        .filter((a) => a.id !== leader)
        .map((a) => a.id);

      const team = yield* svc
        .createTeam({ name: input.name, leader, members })
        .pipe(Effect.mapError(mapSubAgentError('team_create')));

      return { teamId: team.id, createdAt: team.createdAt };
    }) as V2Effect<Schema.Schema.Type<typeof TeamCreateOutput>>,
});

/**
 * TeamDelete 工具 — 删除指定团队（幂等）。
 * - team 存在或已解散 → deleted=true
 * - team 不存在 → deleted=false（捕获 "Team not found" SubAgentError）
 */
export const teamDeleteTool: ToolV2<
  Schema.Schema.Type<typeof TeamDeleteInput>,
  Schema.Schema.Type<typeof TeamDeleteOutput>
> = Tool.make({
  name: 'team_delete',
  description:
    '删除指定团队（幂等）。团队不存在时返回 deleted=false，不报错。' +
    '已解散的团队再次删除返回 deleted=true。',
  input: TeamDeleteInput,
  output: TeamDeleteOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService;
      return yield* svc.deleteTeam(input.teamId).pipe(
        Effect.map(() => ({ teamId: input.teamId, deleted: true })),
        Effect.catchTag('SubAgentError', (err: SubAgentError) =>
          err.message.includes('Team not found')
            ? Effect.succeed({ teamId: input.teamId, deleted: false })
            : Effect.fail(ToolError.execution('team_delete', err.message, err)),
        ),
      );
    }) as V2Effect<Schema.Schema.Type<typeof TeamDeleteOutput>>,
});
