// GitContextProvider — Git 上下文提供者
// 对应 Python: codepilot/context/providers/impl/git_status_provider.py
// 提供：当前分支、短哈希、工作区状态、最近提交
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + 工厂函数
// 使用 simple-git（已声明依赖 ^3.36.0）
import { Context, Effect, Layer } from "effect"
import simpleGit from "simple-git"
import { ContextError, type SystemContextProvider } from "../../types"
import { truncateLines, tryPromise } from "../helpers"

// ============================================================================
// 选项与服务接口
// ============================================================================

export interface GitProviderOptions {
  /** Git 仓库根目录。 */
  readonly workspaceRoot: string
  /** 最近提交显示数量，默认 5。 */
  readonly recentCommits?: number
  /** 状态输出最大行数，默认 50。 */
  readonly maxLines?: number
}

/**
 * GitContextProvider — Effect Context.Tag Service。
 *
 * 提供当前 Git 状态摘要（分支/短哈希/工作区状态/最近提交），
 * 由 SystemContext 聚合渲染。
 */
export class GitContextProvider extends Context.Tag("GitContextProvider")<
  GitContextProvider,
  {
    readonly getContent: () => Effect.Effect<string, ContextError>
    readonly shouldRefresh: () => Effect.Effect<boolean, ContextError>
  }
>() {}

// ============================================================================
// 内部实现
// ============================================================================

const formatCommit = (line: {
  readonly hash: string
  readonly date: string
  readonly message: string
  readonly author_name?: string
}): string => {
  const hash = (line.hash || "").slice(0, 7)
  const msg = (line.message || "").split("\n")[0]
  const author = line.author_name ? ` [${line.author_name}]` : ""
  return `- ${hash} ${msg}${author}`
}

const makeGitProviderService = (options: GitProviderOptions) => {
  const {
    workspaceRoot,
    recentCommits = 5,
    maxLines = 50,
  } = options

  return {
    getContent: (): Effect.Effect<string, ContextError> =>
      Effect.gen(function* () {
        const git = simpleGit(workspaceRoot)
        // 检查是否为 git 仓库
        const isRepo = yield* tryPromise(
          () => git.checkIsRepo().then((r) => r),
          "git checkIsRepo 失败",
        ).pipe(Effect.catchAll(() => Effect.succeed(false as boolean)))
        if (!isRepo) return ""

        const lines: string[] = ["## Git Status"]

        // 分支 + 短哈希
        const branch = yield* tryPromise(
          () => git.revparse(["--abbrev-ref", "HEAD"]).then((s) => s.trim()),
          "git revparse 失败",
        ).pipe(Effect.catchAll(() => Effect.succeed("")))
        const shortHash = yield* tryPromise(
          () => git.revparse(["--short", "HEAD"]).then((s) => s.trim()),
          "git revparse --short 失败",
        ).pipe(Effect.catchAll(() => Effect.succeed("")))
        if (branch) {
          lines.push(`- Branch: ${branch} (${shortHash})`)
        }

        // 工作区状态
        const status = yield* tryPromise(
          () => git.status().then((s) => s),
          "git status 失败",
        ).pipe(Effect.catchAll(() => Effect.succeed(null)))
        if (status) {
          const changed = status.files.length
          if (changed > 0) {
            lines.push(`- Uncommitted changes: ${changed} file(s)`)
            const statusLines = status.files.map(
              (f) => `${f.index !== " " ? f.index : "?"}${f.working_dir !== " " ? f.working_dir : "?"} ${f.path}`,
            )
            lines.push("```")
            lines.push(truncateLines(statusLines.join("\n"), 20))
            lines.push("```")
          } else {
            lines.push("- Working tree clean")
          }
        }

        // 最近提交
        const log = yield* tryPromise(
          () => git.log({ maxCount: recentCommits }).then((l) => l),
          "git log 失败",
        ).pipe(Effect.catchAll(() => Effect.succeed(null)))
        if (log && log.all.length > 0) {
          lines.push(`- Recent commits (${Math.min(recentCommits, log.all.length)}):`)
          for (const c of log.all) {
            lines.push(formatCommit(c))
          }
        }

        return truncateLines(lines.join("\n"), maxLines)
      }),
    shouldRefresh: () => Effect.succeed(true),
  }
}

// ============================================================================
// Layer + 工厂
// ============================================================================

export const GitProviderLive = (
  options: GitProviderOptions,
): Layer.Layer<GitContextProvider> =>
  Layer.succeed(GitContextProvider, makeGitProviderService(options))

export const makeGitProvider = (
  options: GitProviderOptions,
): SystemContextProvider => {
  const service = makeGitProviderService(options)
  return {
    name: "git",
    description: "Git status (branch, dirty files, recent commits)",
    getContent: service.getContent,
    shouldRefresh: service.shouldRefresh,
  }
}
