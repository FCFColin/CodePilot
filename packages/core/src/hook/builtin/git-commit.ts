// @codepilot/core — GitCommitHook plugin transform
// 对应 Python: src/codepilot/hooks/commit.py(GitCommitHook)
// ADR-024 (全盘 Effect-TS): 重写为 HookDef plugin transform
//
// 设计要点:
// - Python GitCommitHook 监听 TOOL_CALL_AFTER，对 write_file/edit_file 操作调用 GitManager.auto_commit
// - TS 重写为工厂函数 gitCommitHook(git: GitService) 返回 HookDef
//   （需要 GitService 依赖，因此为工厂函数而非单例常量）
// - domain="tool", events=[ToolCallAfter]
// - 提交成功 → { action: pass, output: commit_hash }（对应 Python success=True + output=commit_hash）
// - 提交失败/无变更 → { action: pass }（与 Python success=False 一致，但 TS 不区分 success，统一 pass）

import { Context, Effect, pipe } from "effect"
import { GitService } from "../../git/service"
import type { HookDef, HookInput, HookResult, HookError } from "../types"
import { HookAction, HookEvent } from "../types"

type GitServiceShape = Context.Tag.Service<typeof GitService>

// ============================================================================
// 常量（对应 Python commit.py _COMMIT_TOOL_NAMES）
// ============================================================================

/** 触发自动提交的工具名（对应 Python _COMMIT_TOOL_NAMES）。 */
const COMMIT_TOOL_NAMES: ReadonlySet<string> = new Set([
  "write_file",
  "edit_file",
  "write",
  "edit",
])

// ============================================================================
// GitCommitHook — 工厂函数（依赖 GitService）
// ============================================================================

/**
 * 创建 GitCommitHook plugin transform。
 *
 * 工厂函数形态（非单例）因为需要 GitService 依赖:
 * ```ts
 * const hook = gitCommitHook(gitService)
 * HookService.register(hook)
 * ```
 *
 * 触发条件: TOOL_CALL_AFTER + tool_name in {write_file, edit_file, write, edit}
 * 行为: 调用 GitService.autoCommit 提交，返回 pass 结果
 *
 * 与 Python 的差异:
 * - Python: success=True/False 区分；TS: 统一为 pass（提交失败仅记 output 文本）
 * - Python: 直接持有 GitManager 实例；TS: 通过 Effect 上下文注入 GitService
 */
export function gitCommitHook(git: GitServiceShape): HookDef {
  return {
    name: "auto_git_commit",
    domain: "tool",
    events: [HookEvent.ToolCallAfter],
    priority: 100,
    timeoutMs: 30_000,
    execute: (input: HookInput): Effect.Effect<HookResult, HookError> =>
      Effect.gen(function* () {
        if (input.event !== HookEvent.ToolCallAfter) {
          return {
            hookName: "auto_git_commit" as const,
            event: input.event,
            domain: input.domain,
            action: HookAction.pass(),
          } satisfies HookResult
        }
        const toolName = input.toolName
        if (toolName === undefined || !COMMIT_TOOL_NAMES.has(toolName)) {
          return {
            hookName: "auto_git_commit" as const,
            event: input.event,
            domain: input.domain,
            action: HookAction.pass(),
          } satisfies HookResult
        }
        const path = input.path
        if (path === undefined) {
          return {
            hookName: "auto_git_commit" as const,
            event: input.event,
            domain: input.domain,
            action: HookAction.pass(),
          } satisfies HookResult
        }
        if (typeof input.result === "string" && input.result.startsWith("Error")) {
          return {
            hookName: "auto_git_commit" as const,
            event: input.event,
            domain: input.domain,
            action: HookAction.pass(),
          } satisfies HookResult
        }
        // 提交失败/无变更 → 统一 pass（与 Python success=False 一致，TS 不区分 success）
        // autoCommit 失败（如 GitError）转 null，走下方 pass 分支，避免错误向上传播
        const commitResult = yield* pipe(
          git.autoCommit(`auto commit by hook: ${toolName} ${path}`, [path]),
          Effect.catchAllCause((cause) =>
            Effect.logWarning("[GitCommitHook] autoCommit 失败（降级：pass）", { toolName, path, cause }).pipe(
              Effect.andThen(Effect.succeed(null as string | null)),
            ),
          ),
        )
        if (commitResult === null) {
          return {
            hookName: "auto_git_commit" as const,
            event: input.event,
            domain: input.domain,
            action: HookAction.pass(),
          } satisfies HookResult
        }
        return {
          hookName: "auto_git_commit" as const,
          event: input.event,
          domain: input.domain,
          action: HookAction.pass(commitResult),
        } satisfies HookResult
      }),
  }
}

/**
 * 兼容旧名（与 Python class GitCommitHook 对齐）。
 *
 * 用法: `new GitCommitHook(gitService)` → TS 中改为 `GitCommitHook(gitService)`
 */
export const GitCommitHook = gitCommitHook
