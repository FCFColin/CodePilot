/**
 * worktree tools — 进入/退出 git worktree（接通 GitService 真实操作）。
 *
 * enter_worktree:
 * - 调用 GitService.createWorktree 创建真实 git worktree
 * - 调用 GitService.switchWorktree 切换 workspaceRoot
 * - 在 Ref 中记录当前活跃 worktree（供 exit_worktree 使用）
 *
 * exit_worktree:
 * - 调用 GitService.deleteWorktree 删除 worktree
 * - 调用 GitService.switchWorktree 切回主工作区
 *
 * 依赖: GitService（通过 Context.Tag 注入）
 */
import { Effect, Ref, Context } from "effect"
import { EnterWorktreeInput, ExitWorktreeInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import { GitService } from "../git/service"
import type { WorktreeInfo } from "../git/types"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"

// ============================================================================
// 状态管理
// ============================================================================

interface WorktreeEntry {
  readonly branch: string
  readonly path: string
  readonly createdAt: number
}

let entriesRef: Ref.Ref<Map<string, WorktreeEntry>> | undefined
const getRef = (): Ref.Ref<Map<string, WorktreeEntry>> => {
  if (!entriesRef) {
    entriesRef = Ref.unsafeMake(new Map<string, WorktreeEntry>())
  }
  return entriesRef
}

/** 测试辅助：清空 worktree 注册表。 */
export const clearWorktrees = (): Effect.Effect<void> => Ref.set(getRef(), new Map())

/** 测试辅助：查询已注册 worktree。 */
export const listWorktrees = (): Effect.Effect<ReadonlyArray<WorktreeEntry>> =>
  Effect.gen(function* () {
    const map = yield* Ref.get(getRef())
    return Array.from(map.values())
  })

// ============================================================================
// enter_worktree
// ============================================================================

export const enterName = "enter_worktree"

export const enterDescription = `Create and enter a git worktree on the given branch. This isolates feature work from the main working tree. Pass 'branch' (required) and an optional 'path' (defaults to ../<branch>-worktree). The tool creates a real git worktree via 'git worktree add' and switches the agent's working directory to the new worktree.`

const decodeEnter = makeDecoder(enterName, EnterWorktreeInput)

function executeEnter(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, GitService> {
  return Effect.gen(function* () {
    const input = yield* decodeEnter(rawInput)
    const git = yield* GitService

    // 调用 GitService.createWorktree
    const wtInfo: WorktreeInfo | null = yield* git.createWorktree({
      name: input.branch,
      branch: input.branch,
    })

    if (!wtInfo) {
      return textResult(
        `Failed to create worktree for branch '${input.branch}'. Check if the branch already exists or if the repository is in a valid state.`,
        { isError: true, metadata: { action: "enter_worktree", branch: input.branch } },
      )
    }

    // 切换到新 worktree
    const switched = yield* git.switchWorktree(wtInfo.path)

    // 记录到 Ref
    const entry: WorktreeEntry = {
      branch: wtInfo.branch,
      path: wtInfo.path,
      createdAt: Date.now(),
    }
    yield* Ref.update(getRef(), (m) => {
      const next = new Map(m)
      next.set(input.branch, entry)
      return next
    })

    return textResult(
      `Worktree created and entered.\n  Branch: ${wtInfo.branch}\n  Path: ${wtInfo.path}\n  Head: ${wtInfo.head}\n  Switched: ${switched}\n\nThe agent's working directory is now the worktree. Use exit_worktree to return to the main working tree.`,
      {
        metadata: {
          action: "enter_worktree",
          branch: wtInfo.branch,
          path: wtInfo.path,
          head: wtInfo.head,
          switched,
        },
      },
    )
  })
}

export const EnterWorktreeTool: ToolDefinition = {
  name: enterName,
  description: enterDescription,
  inputSchema: toInputSchema(EnterWorktreeInput),
  execute: executeEnter,
  maxResultSizeChars: 2000,
  isReadOnly: () => false,
}

// ============================================================================
// exit_worktree
// ============================================================================

export const exitName = "exit_worktree"

export const exitDescription = `Exit a git worktree and optionally remove it. Pass 'branch' to exit a specific worktree (defaults to the most recently entered) and 'remove' (default true) to delete the worktree directory. The agent's working directory is switched back to the main working tree.`

const decodeExit = makeDecoder(exitName, ExitWorktreeInput)

function executeExit(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, GitService> {
  return Effect.gen(function* () {
    const input = yield* decodeExit(rawInput)
    const git = yield* GitService

    const ref = getRef()
    const map = yield* Ref.get(ref)

    // 确定要退出的 worktree
    const branch = input.branch ?? (map.size > 0 ? Array.from(map.values()).pop()!.branch : undefined)
    if (!branch) {
      return textResult("No active worktree to exit.", {
        metadata: { action: "exit_worktree", hadWorktree: false },
      })
    }

    const entry = map.get(branch)
    if (!entry) {
      return yield* Effect.fail(
        ToolError.execution(exitName, `Worktree not found for branch: ${branch}`),
      )
    }

    // 获取主仓库路径以切回
    const repoRoot = yield* git.repoRoot()
    const mainPath = repoRoot ?? process.cwd()

    // 删除 worktree（如果 requested）
    const remove = input.remove ?? true
    let removed = false
    if (remove) {
      removed = yield* git.deleteWorktree(entry.path)
    }

    // 切回主工作区
    yield* git.switchWorktree(mainPath)

    // 从 Ref 中移除
    yield* Ref.update(ref, (m) => {
      const next = new Map(m)
      next.delete(branch)
      return next
    })

    return textResult(
      `Exited worktree: branch='${branch}' path='${entry.path}' (removed=${removed})\nThe agent's working directory is now '${mainPath}'.`,
      {
        metadata: {
          action: "exit_worktree",
          branch,
          path: entry.path,
          removed,
          returnedTo: mainPath,
        },
      },
    )
  })
}

export const ExitWorktreeTool: ToolDefinition = {
  name: exitName,
  description: exitDescription,
  inputSchema: toInputSchema(ExitWorktreeInput),
  execute: executeExit,
  maxResultSizeChars: 2000,
  isReadOnly: () => false,
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * enter_worktree 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（output 为 worktree 状态摘要，不会超阈值）。
 */
export const EnterWorktreeToolV2: ToolV2<typeof EnterWorktreeInput.Type, unknown> =
  toolDefinitionToV2(EnterWorktreeTool, EnterWorktreeInput)

/**
 * exit_worktree 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（output 为 worktree 状态摘要，不会超阈值）。
 */
export const ExitWorktreeToolV2: ToolV2<typeof ExitWorktreeInput.Type, unknown> =
  toolDefinitionToV2(ExitWorktreeTool, ExitWorktreeInput)
