// DiffContextProvider — 差异上下文提供者
// 基于 Git diff 输出解析（staged/unstaged/commit 范围）
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + 工厂函数
// 使用 simple-git diff API
import { Context, Effect, Layer } from "effect"
import simpleGit from "simple-git"
import { ContextError, type SystemContextProvider } from "../../types"
import { truncateLines, tryPromise } from "../helpers"

// ============================================================================
// 选项与服务接口
// ============================================================================

/** Diff 类型。 */
export type DiffType = "staged" | "unstaged" | "commit" | "all"

export interface DiffProviderOptions {
  /** Git 仓库根目录。 */
  readonly workspaceRoot: string
  /** Diff 类型，默认 "unstaged"。 */
  readonly diffType?: DiffType
  /** commit 类型时的对比范围（如 "HEAD~1..HEAD"），其他类型忽略。 */
  readonly commitRange?: string
  /** diff 输出最大行数，默认 100。 */
  readonly maxLines?: number
  /** 是否生成 stat 摘要（--stat），默认 true。 */
  readonly includeStat?: boolean
}

/**
 * DiffContextProvider — Effect Context.Tag Service。
 *
 * 提供工作区差异摘要（staged/unstaged/commit 范围），
 * 由 SystemContext 聚合渲染。
 */
export class DiffContextProvider extends Context.Tag("DiffContextProvider")<
  DiffContextProvider,
  {
    readonly getContent: () => Effect.Effect<string, ContextError>
    readonly shouldRefresh: () => Effect.Effect<boolean, ContextError>
  }
>() {}

// ============================================================================
// 内部实现
// ============================================================================

const buildDiffArgs = (diffType: DiffType, commitRange?: string): string[] => {
  switch (diffType) {
    case "staged":
      return ["--cached"]
    case "unstaged":
      return []
    case "commit":
      return commitRange ? commitRange.split("..").filter(Boolean).length === 2
        ? [commitRange]
        : ["HEAD~1..HEAD"]
      : ["HEAD~1..HEAD"]
    case "all":
      return ["HEAD"]
  }
}

const makeDiffProviderService = (options: DiffProviderOptions) => {
  const {
    workspaceRoot,
    diffType = "unstaged",
    commitRange,
    maxLines = 100,
    includeStat = true,
  } = options

  return {
    getContent: (): Effect.Effect<string, ContextError> =>
      Effect.gen(function* () {
        const git = simpleGit(workspaceRoot)
        const isRepo = yield* tryPromise(
          () => git.checkIsRepo().then((r) => r),
          "git checkIsRepo 失败",
        ).pipe(Effect.catchAll(() => Effect.succeed(false as boolean)))
        if (!isRepo) return ""

        const diffArgs = buildDiffArgs(diffType, commitRange)
        const lines: string[] = [`## Git Diff (${diffType})`]

        // stat 摘要
        if (includeStat) {
          const stat = yield* tryPromise(
            () => git.diffSummary([...diffArgs]).then((s) => s),
            "git diffSummary 失败",
          ).pipe(Effect.catchAll(() => Effect.succeed(null)))
          if (stat) {
            lines.push(`- Files changed: ${stat.files.length}`)
            lines.push(
              `- Insertions: +${stat.insertions}, Deletions: -${stat.deletions}`,
            )
            if (stat.files.length > 0) {
              const fileList = stat.files
                .map((f) => {
                  const tf = f as { file: string; insertions?: number; deletions?: number }
                  return `  ${f.file}: +${tf.insertions ?? 0} -${tf.deletions ?? 0}`
                })
                .join("\n")
              lines.push("```")
              lines.push(truncateLines(fileList, 20))
              lines.push("```")
            }
          }
        }

        // 完整 diff（截断）
        const diff = yield* tryPromise(
          () => git.diff(diffArgs).then((d) => d),
          "git diff 失败",
        ).pipe(Effect.catchAll(() => Effect.succeed("")))
        if (diff.trim()) {
          lines.push("```diff")
          lines.push(truncateLines(diff.trim(), maxLines))
          lines.push("```")
        } else if (!includeStat) {
          // 无 stat 且无 diff，返回空
          return ""
        }
        return lines.join("\n")
      }),
    shouldRefresh: () => Effect.succeed(true),
  }
}

// ============================================================================
// Layer + 工厂
// ============================================================================

export const DiffProviderLive = (
  options: DiffProviderOptions,
): Layer.Layer<DiffContextProvider> =>
  Layer.succeed(DiffContextProvider, makeDiffProviderService(options))

export const makeDiffProvider = (
  options: DiffProviderOptions,
): SystemContextProvider => {
  const service = makeDiffProviderService(options)
  return {
    name: "diff",
    description: "Git diff (staged/unstaged/commit range, with stat)",
    getContent: service.getContent,
    shouldRefresh: service.shouldRefresh,
  }
}
