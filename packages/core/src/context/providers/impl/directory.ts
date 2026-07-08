// DirectoryContextProvider — 目录上下文提供者
// 对应 Python: codepilot/context/providers/impl/repo_map_provider.py（目录结构概览）
// 提供：目录树 + 文件列表（带忽略规则）
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + 工厂函数
import { Context, Effect, Layer } from "effect"
import { readdir, stat } from "node:fs/promises"
import { join, relative, basename } from "node:path"
import { ContextError, type SystemContextProvider } from "../../types"
import { isIgnored, truncateLines, tryPromise } from "../helpers"

// ============================================================================
// 选项与服务接口
// ============================================================================

export interface DirectoryProviderOptions {
  /** 工作区根目录。 */
  readonly workspaceRoot: string
  /** 目录树最大深度，默认 3。 */
  readonly maxDepth?: number
  /** 额外忽略的目录/文件名（叠加在 DEFAULT_IGNORE_NAMES 之上）。 */
  readonly extraIgnoreNames?: ReadonlyArray<string>
  /** 输出最大行数（超出截断），默认 200。 */
  readonly maxLines?: number
}

/**
 * DirectoryContextProvider — Effect Context.Tag Service。
 *
 * 提供工作区目录树概览，由 SystemContext 聚合渲染。
 * 使用 node:fs/promises 递归遍历（Bun/Node 兼容）。
 */
export class DirectoryContextProvider extends Context.Tag("DirectoryContextProvider")<
  DirectoryContextProvider,
  {
    readonly getContent: () => Effect.Effect<string, ContextError>
    readonly shouldRefresh: () => Effect.Effect<boolean, ContextError>
  }
>() {}

// ============================================================================
// 内部实现
// ============================================================================

interface TreeEntry {
  readonly name: string
  readonly path: string
  readonly isDir: boolean
  readonly size: number
  readonly children: TreeEntry[]
}

const buildTree = async (
  dirPath: string,
  depth: number,
  maxDepth: number,
  ignoreSet: ReadonlySet<string>,
): Promise<TreeEntry[]> => {
  if (depth > maxDepth) return []
  let entries: import("node:fs").Dirent[]
  try {
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch {
    return []
  }
  const result: TreeEntry[] = []
  for (const entry of entries) {
    if (isIgnored(entry.name, ignoreSet)) continue
    const fullPath = join(dirPath, entry.name)
    const isDir = entry.isDirectory()
    let size = 0
    if (!isDir) {
      try {
        const s = await stat(fullPath)
        size = s.size
      } catch {
        size = 0
      }
    }
    const children: TreeEntry[] = isDir
      ? await buildTree(fullPath, depth + 1, maxDepth, ignoreSet)
      : []
    result.push({ name: entry.name, path: fullPath, isDir, size, children })
  }
  // 目录优先，再按名称排序
  result.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  return result
}

const renderTree = (
  entries: ReadonlyArray<TreeEntry>,
  prefix: string,
  lines: string[],
  rootPath: string,
): void => {
  for (const entry of entries) {
    const relPath = relative(rootPath, entry.path) || entry.name
    const marker = entry.isDir ? "📁" : "📄"
    const sizeStr = entry.isDir ? "" : ` (${formatSize(entry.size)})`
    lines.push(`${prefix}${marker} ${entry.name}${sizeStr}`)
    if (entry.isDir && entry.children.length > 0) {
      renderTree(entry.children, `${prefix}  `, lines, rootPath)
    }
  }
}

const formatSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

const countFiles = (entries: ReadonlyArray<TreeEntry>): number => {
  let count = 0
  for (const e of entries) {
    if (!e.isDir) count++
    else count += countFiles(e.children)
  }
  return count
}

const makeDirectoryProviderService = (options: DirectoryProviderOptions) => {
  const {
    workspaceRoot,
    maxDepth = 3,
    extraIgnoreNames = [],
    maxLines = 200,
  } = options
  const ignoreSet = new Set(extraIgnoreNames)

  return {
    getContent: (): Effect.Effect<string, ContextError> =>
      Effect.gen(function* () {
        const exists = yield* tryPromise(() =>
          stat(workspaceRoot).then(() => true).catch(() => false),
        )
        if (!exists) return ""
        const tree = yield* tryPromise(() =>
          buildTree(workspaceRoot, 0, maxDepth, ignoreSet),
          "目录树构建失败",
        )
        if (tree.length === 0) return ""
        const lines: string[] = []
        renderTree(tree, "", lines, workspaceRoot)
        const fileCount = countFiles(tree)
        const header = `## Directory Tree\n\`${basename(workspaceRoot) || workspaceRoot}\` (${fileCount} files, depth=${maxDepth})`
        const body = truncateLines(lines.join("\n"), maxLines)
        return `${header}\n${body}`
      }),
    shouldRefresh: () => Effect.succeed(true),
  }
}

// ============================================================================
// Layer + 工厂
// ============================================================================

export const DirectoryProviderLive = (
  options: DirectoryProviderOptions,
): Layer.Layer<DirectoryContextProvider> =>
  Layer.succeed(DirectoryContextProvider, makeDirectoryProviderService(options))

export const makeDirectoryProvider = (
  options: DirectoryProviderOptions,
): SystemContextProvider => {
  const service = makeDirectoryProviderService(options)
  return {
    name: "directory",
    description: "Directory tree and file listing (with ignore rules)",
    getContent: service.getContent,
    shouldRefresh: service.shouldRefresh,
  }
}
