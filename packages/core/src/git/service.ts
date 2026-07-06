// GitService Effect Service
// 对应 Python: codepilot/git/manager.py(GitManager) + _protocols.py(GitManagerProtocol)
// 全盘 Effect-TS (ADR-024): Context.Tag Service + Layer.effect + simple-git
//
// 迁移要点：
// - Python 通过 asyncio.create_subprocess_exec 调用真实 git 命令
// - TS 通过 simple-git 包装的 git subprocess 调用（等价语义）
// - Python 静默失败（返回 None/False/[]），TS 保留为 GitError 标签化失败
//   非仓库场景以 `isGitRepo()` 显式判定，操作失败时返回失败结果（不抛异常）
// - Worktree 内容寻址快照对接：保留 createWorktree / listWorktrees / deleteWorktree
import simpleGit, { type SimpleGit } from "simple-git"
import { Context, Effect, Layer } from "effect"
import * as nodePath from "node:path"
import * as nodeFs from "node:fs/promises"
import {
  CODEPILOT_PREFIX,
  DEFAULT_GIT_TIMEOUT_MS,
  WORKTREE_DIR,
  type AutoCommitResult,
  type CreateWorktreeInput,
  type GitError,
  type GitStatus,
  type GitStatusEntry,
  type UndoResult,
  type WorktreeInfo,
} from "./types"

// ============================================================================
// 配置（对应 Python GitManager.__init__ 参数）
// ============================================================================

export interface GitConfig {
  /** 工作区根目录（对应 Python workspace_root）。 */
  readonly workspaceRoot: string
  /** 子进程超时毫秒，默认 DEFAULT_GIT_TIMEOUT_MS。 */
  readonly timeoutMs?: number
}

// ============================================================================
// 内部辅助：包装 simple-git Promise 为 Effect
// ============================================================================

/**
 * 执行 git 命令，返回 stdout（已 trim），失败返回 null。
 * 对应 Python GitManager._run_git：returncode != 0 → None；否则返回 stdout.strip()。
 *
 * 注意：空字符串（""）是合法的成功输出（git add / git commit 无 stdout），
 * 不可转为 null，否则会被误判为失败。
 */
function runGit(
  git: SimpleGit,
  args: ReadonlyArray<string>,
  cwd?: string,
): Effect.Effect<string | null, never, never> {
  return Effect.tryPromise({
    try: async () => {
      // simple-git 的 cwd 由实例构造时决定；如需切换 cwd，重新实例化
      const target = cwd ? simpleGit(cwd) : git
      const result = await target.raw(Array.from(args) as string[])
      return result.trim()
    },
    catch: () => null as unknown as string,
  }).pipe(
    Effect.catchAll(() => Effect.succeed<string | null>(null)),
  )
}

/**
 * 执行 git 命令并返回 stdout（不 trim），失败返回 null。
 */
function runGitRaw(
  git: SimpleGit,
  args: ReadonlyArray<string>,
  cwd?: string,
): Effect.Effect<string | null, never, never> {
  return Effect.tryPromise({
    try: async () => {
      const target = cwd ? simpleGit(cwd) : git
      return await target.raw(Array.from(args) as string[])
    },
    catch: () => null as unknown as string,
  }).pipe(
    Effect.catchAll(() => Effect.succeed<string | null>(null)),
  )
}

/**
 * 检测 workspace_root 是否在 git 仓库中。
 * 对应 Python GitManager._detect_repo。空输出视为非仓库。
 */
function detectRepo(
  git: SimpleGit,
  workspaceRoot: string,
): Effect.Effect<string | null, never, never> {
  return runGit(git, ["rev-parse", "--show-toplevel"], workspaceRoot).pipe(
    Effect.map((s) => (s === null || s === "" ? null : s)),
  )
}

// ============================================================================
// GitService — Effect Context Service
// 对应 Python GitManager（不含 commit-gen，commit-gen 在 commit-gen.ts）
// ============================================================================

export class GitService extends Context.Tag("GitService")<
  GitService,
  {
    /** 返回当前工作区是否在 git 仓库中（对应 Python is_git_repo）。 */
    readonly isGitRepo: () => Effect.Effect<boolean, GitError>

    /** 仓库根路径，非 git 仓库返回 null。 */
    readonly repoRoot: () => Effect.Effect<string | null, GitError>

    /** 获取 git status 解析结果（对应 Python get_dirty_files + porcelain）。 */
    readonly status: () => Effect.Effect<GitStatus, GitError>

    /** 获取已修改（含未跟踪）文件路径列表（对应 Python get_dirty_files）。 */
    readonly getDirtyFiles: () => Effect.Effect<ReadonlyArray<string>, GitError>

    /** 自动提交指定路径的修改，返回 short hash（对应 Python auto_commit）。 */
    readonly autoCommit: (
      message: string,
      paths: ReadonlyArray<string>,
    ) => Effect.Effect<AutoCommitResult, GitError>

    /** 撤销最近一次 codepilot 提交（对应 Python undo_last_commit）。 */
    readonly undoLastCommit: () => Effect.Effect<UndoResult, GitError>

    /** 获取 HEAD 短 hash（前 8 字符）。 */
    readonly headShort: () => Effect.Effect<string | null, GitError>

    /** 获取 diff 文本（对应 ADR-024 任务规范中的 diff）。 */
    readonly diff: () => Effect.Effect<string, GitError>

    // ------------------------------------------------------------------------
    // Worktree 隔离操作（对应 Python create_worktree / list_worktrees / delete_worktree / switch_worktree）
    // ------------------------------------------------------------------------

    /** 创建新的 git worktree（对应 Python create_worktree）。 */
    readonly createWorktree: (
      input: CreateWorktreeInput,
    ) => Effect.Effect<WorktreeInfo | null, GitError>

    /** 列出所有 git worktree（对应 Python list_worktrees）。 */
    readonly listWorktrees: () => Effect.Effect<ReadonlyArray<WorktreeInfo>, GitError>

    /** 删除 git worktree（对应 Python delete_worktree）。 */
    readonly deleteWorktree: (
      worktreePath: string,
    ) => Effect.Effect<boolean, GitError>

    /** 切换到指定 worktree（更新 GitService 内部 workspaceRoot 指向）。 */
    readonly switchWorktree: (
      worktreePath: string,
    ) => Effect.Effect<boolean, GitError>

    /** 返回当前 workspaceRoot（受 switchWorktree 影响）。 */
    readonly currentWorkspaceRoot: () => string
  }
>() {}

// ============================================================================
// GitLive — 生产 Layer（用 simple-git）
// ============================================================================

/**
 * 创建 GitLive Layer。
 *
 * 状态用闭包可变变量（与 ContextService/SecurityService 一致）。
 * workspaceRoot 可由 switchWorktree 动态更新。
 */
export const GitLive = (config: GitConfig): Layer.Layer<GitService, never> =>
  Layer.effect(
    GitService,
    Effect.gen(function* () {
      const timeoutMs = config.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS
      // 闭包可变状态（对应 Python self.workspace_root）
      let workspaceRoot = config.workspaceRoot
      const git = simpleGit(workspaceRoot, { timeout: { block: timeoutMs } })

      // 探测仓库根（对应 Python __init__ 中 self.repo 赋值）
      let repo: string | null = yield* detectRepo(git, workspaceRoot)

      const ensureRepo: <A, E>(
        ok: Effect.Effect<A, E, never>,
        fallback: A,
      ) => Effect.Effect<A, E, GitService> = (ok, fallback) =>
        repo === null ? Effect.succeed(fallback) : ok

      return {
        isGitRepo: () => Effect.succeed(repo !== null),

        repoRoot: () => Effect.succeed(repo),

        status: () =>
          ensureRepo(
            Effect.gen(function* () {
              const out = yield* runGitRaw(git, ["status", "--porcelain"], workspaceRoot)
              const raw = out ?? ""
              const entries = parsePorcelain(raw)
              const dirtyFiles = entries.map((e) => e.path)
              return { entries, dirtyFiles, raw }
            }),
            { entries: [], dirtyFiles: [], raw: "" } as GitStatus,
          ),

        getDirtyFiles: () =>
          ensureRepo(
            Effect.gen(function* () {
              const out = yield* runGitRaw(git, ["status", "--porcelain"], workspaceRoot)
              return parsePorcelain(out ?? "").map((e) => e.path)
            }),
            [] as ReadonlyArray<string>,
          ),

        autoCommit: (message: string, paths: ReadonlyArray<string>) =>
          Effect.gen(function* () {
            if (repo === null || paths.length === 0) return null
            const commitMessage = message.startsWith(CODEPILOT_PREFIX)
              ? message
              : `${CODEPILOT_PREFIX} ${message}`
            const strPaths = Array.from(paths)

            const addOk = yield* runGit(git, ["add", ...strPaths], workspaceRoot)
            if (addOk === null) return null

            const commitOk = yield* runGit(
              git,
              ["commit", "--only", "-m", commitMessage, "--", ...strPaths],
              workspaceRoot,
            )
            if (commitOk === null) return null

            const head = yield* runGit(git, ["rev-parse", "HEAD"], workspaceRoot)
            if (head === null) return null
            return head.slice(0, 8)
          }),

        undoLastCommit: () =>
          Effect.gen(function* () {
            if (repo === null) return { success: false, message: "非 git 仓库，无法撤销提交" }
            const logLine = yield* runGit(git, ["log", "--oneline", "-1"], workspaceRoot)
            if (logLine === null) return { success: false, message: "无法读取 git log（可能无提交）" }

            // oneline 格式: "<hash> <message>"
            const spaceIdx = logLine.indexOf(" ")
            if (spaceIdx < 0 || spaceIdx === logLine.length - 1) {
              return { success: false, message: "无法解析提交信息" }
            }
            const commitMessage = logLine.slice(spaceIdx + 1)

            if (!commitMessage.startsWith(CODEPILOT_PREFIX)) {
              return { success: false, message: "最近一次提交不是 codepilot 提交，拒绝回滚" }
            }

            const hasParent = yield* runGit(
              git,
              ["rev-parse", "--verify", "HEAD~1"],
              workspaceRoot,
            )
            const resetOk = hasParent !== null
              ? yield* runGit(git, ["reset", "--soft", "HEAD~1"], workspaceRoot)
              : yield* runGit(git, ["update-ref", "-d", "HEAD"], workspaceRoot)

            if (resetOk === null) return { success: false, message: "git reset 失败" }
            return { success: true, message: commitMessage }
          }),

        headShort: () =>
          ensureRepo(
            Effect.gen(function* () {
              const head = yield* runGit(git, ["rev-parse", "HEAD"], workspaceRoot)
              return head === null ? null : head.slice(0, 8)
            }),
            null,
          ),

        diff: () =>
          ensureRepo(
            Effect.gen(function* () {
              const out = yield* runGitRaw(git, ["diff", "HEAD"], workspaceRoot)
              return out ?? ""
            }),
            "",
          ),

        // ----------------------------------------------------------------------
        // Worktree
        // ----------------------------------------------------------------------

        createWorktree: (input: CreateWorktreeInput) =>
          Effect.gen(function* () {
            if (repo === null) return null
            const branchName = input.branch ?? `codepilot/${input.name}`
            const baseRef = input.base ?? "HEAD"
            const worktreePath = nodePath.join(repo, WORKTREE_DIR, input.name)

            // 确保父目录存在（对应 Python worktree_path.parent.mkdir）
            yield* Effect.tryPromise({
              try: async () => {
                await nodeFs.mkdir(nodePath.dirname(worktreePath), { recursive: true })
              },
              catch: () => null as unknown as null,
            }).pipe(Effect.catchAll(() => Effect.succeed(undefined)))

            const result = yield* runGit(
              git,
              ["worktree", "add", "-b", branchName, worktreePath, baseRef],
              repo,
            )
            if (result === null) return null

            const head = yield* runGit(git, ["rev-parse", "HEAD"], worktreePath)
            return {
              path: worktreePath,
              branch: branchName,
              head: head ?? "",
              isMain: false,
            }
          }),

        listWorktrees: () =>
          ensureRepo(
            Effect.gen(function* () {
              const out = yield* runGitRaw(git, ["worktree", "list", "--porcelain"], repo)
              if (out === null) return []
              return parseWorktreeList(out)
            }),
            [] as ReadonlyArray<WorktreeInfo>,
          ),

        deleteWorktree: (worktreePath: string) =>
          Effect.gen(function* () {
            if (repo === null) return false
            const ok = yield* runGit(
              git,
              ["worktree", "remove", worktreePath],
              repo,
            )
            if (ok !== null) return true
            // 强制删除
            const forceOk = yield* runGit(
              git,
              ["worktree", "remove", "--force", worktreePath],
              repo,
            )
            return forceOk !== null
          }),

        switchWorktree: (worktreePath: string) =>
          Effect.gen(function* () {
            // nodeFs.access 失败表示路径不存在；用 catchAll 转换为 false 值
            const exists = yield* Effect.tryPromise({
              try: async () => {
                await nodeFs.access(worktreePath)
                return true
              },
              catch: () => null as unknown as null,
            }).pipe(Effect.catchAll(() => Effect.succeed(false)))
            if (!exists) return false
            workspaceRoot = worktreePath
            // 重新探测仓库（worktree 自身可能是仓库根）
            repo = yield* detectRepo(git, workspaceRoot)
            return true
          }),

        currentWorkspaceRoot: () => workspaceRoot,
      }
    }),
  )

// ============================================================================
// 测试用 Layer（与 GitLive 一致，便于测试覆盖）
// ============================================================================

export const GitTestLive = (config: GitConfig): Layer.Layer<GitService, never> =>
  GitLive(config)

// ============================================================================
// Porcelain 输出解析（对应 Python get_dirty_files 的字符串切分逻辑）
// ============================================================================

/** 解析 git status --porcelain 输出为条目列表。 */
export function parsePorcelain(raw: string): GitStatusEntry[] {
  const entries: GitStatusEntry[] = []
  for (const line of raw.split("\n")) {
    if (!line) continue
    if (line.length < 3) continue
    const status = line.slice(0, 2)
    let filePart = line.slice(3)
    let fromPath: string | undefined
    // 重命名格式: "R  old -> new"
    const arrowIdx = filePart.indexOf(" -> ")
    if (arrowIdx >= 0) {
      fromPath = filePart.slice(0, arrowIdx)
      filePart = filePart.slice(arrowIdx + 4)
    }
    // 去除首尾空白和引号
    filePart = filePart.trim().replace(/^"(.*)"$/, "$1")
    if (filePart) entries.push({ status, path: filePart, fromPath })
  }
  return entries
}

// ============================================================================
// Worktree list --porcelain 解析（对应 Python _parse_worktree_entry + list_worktrees）
// ============================================================================

/** 解析 git worktree list --porcelain 输出为 WorktreeInfo 列表。 */
export function parseWorktreeList(raw: string): WorktreeInfo[] {
  const worktrees: WorktreeInfo[] = []
  let current: Partial<WorktreeInfo> = {}

  const flush = () => {
    if (Object.keys(current).length > 0 && current.path !== undefined) {
      const p = current.path
      // 第一个 worktree 是主工作区（保留 Python 启发式判断）
      const isMain = !p.includes("codepilot") && !p.includes(".worktrees")
      worktrees.push({
        path: p,
        branch: current.branch ?? "",
        head: current.head ?? "",
        isMain,
      })
      current = {}
    }
  }

  for (const line of raw.split("\n")) {
    if (!line) {
      flush()
      continue
    }
    if (line.startsWith("worktree ")) {
      current.path = line.slice("worktree ".length)
    } else if (line.startsWith("HEAD ")) {
      current.head = line.slice("HEAD ".length)
    } else if (line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length)
    } else if (line === "detached") {
      current.branch = "(detached)"
    }
  }
  flush()
  return worktrees
}
