import { Effect, Layer, Schema } from 'effect';
import { ActiveTrackerService, SubAgentService } from '../subagent/service';
import { DEFAULT_MAX_TOOL_CALLS, DEFAULT_SUBAGENT_SYSTEM_PROMPT } from '../subagent/types';
import { SubagentInput } from '../schema';
import {
  Tool,
  ToolContext,
  ToolError,
  ToolResult,
  textResult,
  type ToolRequirements,
} from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';
import type { ToolV2 } from '../tool-framework';

/**
 * subagent tool — 派发子代理执行任务（迁移自 Python spawn_subagent.py）。
 *
 * 对应 Python: codepilot_tools/_impl/spawn_subagent.py
 *
 * 设计要点（与 Python 版对齐）:
 * - 输入: task/system_prompt/tool_names/parallel_tasks（Python 字段名）
 * - TS 改为 camelCase: task/systemPrompt/toolNames/parallelTasks
 * - 单任务: 调用 SubAgentService.spawn（Python: orchestrator.spawn）
 * - 并行多任务: 调用 SubAgentService.spawnParallel（Python: orchestrator.spawn_parallel）
 * - 结果格式: 任务列表 + 状态 + 输出（Python 一致）
 *
 * 与 Python 版差异:
 * - Python 使用 SubAgentOrchestrator；TS 使用 SubAgentService (Context.Tag)
 * - Python 在 spawn_subagent.py 内部 import SubAgentTask；TS 直接构造 SubAgentTask 字面量
 * - Python SubAgentTask 字段 task/system_prompt/tool_names → TS task/systemPrompt/toolNames
 *
 * 依赖: SubAgentService + ActiveTrackerService（spawn 的 R 包含 ActiveTrackerService）
 */

export const name = 'subagent';

type SubagentInputType = typeof SubagentInput.Type;

export const description = `Dispatch a subagent to execute an independent task. Subagents have their own context window and restricted tool pool. Supports parallel execution via parallelTasks. Useful for splitting complex tasks or delegating read-only research. Each subagent has limited tool calls (default ${DEFAULT_MAX_TOOL_CALLS}).`;

const decodeInput = makeDecoder(name, SubagentInput);

export interface SubagentToolDeps {
  readonly subagent: typeof SubAgentService.Service;
  /** ActiveTrackerService 实例（spawn 的 R 依赖）。 */
  readonly tracker: typeof ActiveTrackerService.Service;
}

/**
 * subagent 工具核心执行逻辑（接收已解码输入，供 V1 wrapper + V2 原生共用）。
 *
 * @param deps.subagent SubAgentService 实例
 * @param deps.tracker ActiveTrackerService 实例（spawn 运行时依赖）
 * @param input 已解码的工具输入
 */
const runSubagent = (
  deps: SubagentToolDeps,
  input: SubagentInputType,
): Effect.Effect<ToolResult, ToolError, ToolRequirements> =>
  Effect.gen(function* () {
    if (!input.task || !input.task.trim()) {
      return yield* Effect.fail(ToolError.validation(name, 'task parameter is required'));
    }

    const baseTask = {
      task: input.task,
      systemPrompt: input.systemPrompt ?? DEFAULT_SUBAGENT_SYSTEM_PROMPT,
      toolNames: input.toolNames,
      maxToolCalls: input.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS,
    };

    const parallelTasks = (input.parallelTasks ?? []).filter((t) => t.trim());
    const allTasks = [baseTask, ...parallelTasks.map((t) => ({ ...baseTask, task: t }))];

    // 提供 ActiveTrackerService 给 spawn（spawn 的 R 包含 ActiveTrackerService）
    const trackerLayer = Layer.succeed(ActiveTrackerService, deps.tracker);

    if (allTasks.length === 1) {
      const result = yield* deps.subagent.spawn(baseTask).pipe(
        Effect.provide(trackerLayer),
        Effect.mapError((err) =>
          ToolError.execution(name, `Subagent failed: ${err.message}`, err),
        ),
      );
      if (result.success) {
        return textResult(`Subagent task completed.\n--- Result ---\n${result.output}`, {
          metadata: { taskCount: 1, success: true },
        });
      }
      return textResult(`Subagent task failed: ${result.error ?? 'unknown'}`, {
        isError: true,
        metadata: { taskCount: 1, success: false, error: result.error },
      });
    }
    // 并行多任务
    const results = yield* deps.subagent.spawnParallel(allTasks).pipe(
      Effect.provide(trackerLayer),
      Effect.mapError((err) =>
        ToolError.execution(name, `Parallel subagents failed: ${err.message}`, err),
      ),
    );
    const parts = results.map((r, i) => {
      const status = r.success ? 'success' : `failed (${r.error ?? 'unknown'})`;
      const output = r.success ? r.output : '';
      return `Task ${i + 1}: ${r.task.slice(0, 100)}${r.task.length > 100 ? '...' : ''} [${status}]\n${output}`;
    });
    const successCount = results.filter((r) => r.success).length;
    return textResult(
      `Parallel subagents completed (${successCount}/${results.length} succeeded).\n\n${parts.join('\n\n---\n\n')}`,
      {
        isError: successCount === 0,
        metadata: {
          taskCount: results.length,
          successCount,
          success: successCount === results.length,
        },
      },
    );
  }) as Effect.Effect<ToolResult, ToolError, ToolRequirements>;

/**
 * subagent 工具执行函数（从 V1 factory 提取，供 V2 + 测试共用）。
 *
 * @param deps.subagent SubAgentService 实例
 * @param deps.tracker ActiveTrackerService 实例（spawn 运行时依赖）
 * @param rawInput 工具输入（待解码）
 * @param _ctx 工具上下文
 */
export const executeSubagentTool = (
  deps: SubagentToolDeps,
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, ToolRequirements> =>
  Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    return yield* runSubagent(deps, input);
  });

// ============================================================================
// V2 Tool Definition（P2-C-1: 原生 Tool.make 构造，不再经 makeV2FromLegacy）
// ============================================================================

/**
 * 创建 subagent 工具 V2 实例（opaque ToolV2）。
 *
 * 原生 V2 实现：execute 接收已解码输入（SubagentInput.Type）+ V2 ToolCallContext，
 * 内部调用 runSubagent（保留业务逻辑）。
 * - 暂不集成 ManagedFiles（V2 原生 ManagedFiles API 待落地，参考 glob pilot 决策）；
 *   并行多任务 output 由 spawnParallel 结果拼接，后续随 V2 ManagedFiles API 一并接入。
 */
export const makeSubagentToolV2 = (
  deps: SubagentToolDeps,
): ToolV2<typeof SubagentInput.Type, unknown> =>
  Tool.make({
    name,
    description,
    input: SubagentInput,
    output: Schema.Unknown,
    execute: (input, _ctx) => runSubagent(deps, input),
  });
