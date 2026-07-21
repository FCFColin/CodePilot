// Multi-agent 工具共享 helper（Task 3.9）。
//
// 提取 send-message / task / team 三个文件中重复的样板：
// - V2Effect<O>: V2 Tool.make execute 签名要求的 Effect 类型（R=unknown）
// - mapSubAgentError(toolName): SubAgentError → ToolExecutionError 的 mapError 回调
// - getTeamOrFail: getTeam + 校验存在性（task_output 使用）
//
// 运行时 SubAgentService 由 MultiAgentToolsLayer 装配保证。
import { Effect } from 'effect';
import { ToolError } from '@codepilot/tool';
import { SubAgentService, type Team } from '../../subagent/service';
import { SubAgentError } from '../../subagent/types';

/** V2 Tool.make execute 签名要求的 R 通道类型（unknown 而非 never，靠 Layer 装配保证）。 */
export type V2Effect<O> = Effect.Effect<O, ToolError, unknown>;

/** SubAgentService 实例类型（供 helper 形参引用，避免重复 typeof 断言）。 */
export type SubAgentServiceImpl = typeof SubAgentService.Service;

/** 将 SubAgentError 映射为 ToolExecutionError，附 toolName 上下文。 */
export const mapSubAgentError =
  (toolName: string) =>
  (err: SubAgentError): ToolError =>
    ToolError.execution(toolName, err.message, err);

/**
 * 获取团队并校验存在性。
 * - SubAgentError → ToolExecutionError
 * - team === undefined → ToolValidationError（团队不存在）
 *
 * task_stop / team_delete 走幂等路径（team 不存在不报错），不应使用此 helper。
 */
export const getTeamOrFail = (
  svc: SubAgentServiceImpl,
  teamId: string,
  toolName: string,
): V2Effect<Team> =>
  svc.getTeam(teamId).pipe(
    Effect.mapError(mapSubAgentError(toolName)),
    Effect.flatMap((team) =>
      team === undefined
        ? Effect.fail(ToolError.validation(toolName, `团队不存在: ${teamId}`))
        : Effect.succeed(team),
    ),
  );
