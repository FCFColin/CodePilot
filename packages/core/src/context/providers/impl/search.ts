// SearchContextProvider — 搜索上下文提供者
// 提供：基于正则/glob 的文件内容搜索结果（grep 风格）
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + 工厂函数
// 使用 node:fs 递归遍历 + 正则匹配（Bun/Node 兼容，无需 ripgrep）
import { Context, Effect, Layer } from "effect"
import { readdir, readFile, stat } from "node:fs/promises"
import { join, relative, extname } from "node:path"
import { ContextError, type SystemContextProvider } from "../../types"
import { isIgnored, truncateLines, tryPromise } from "../helpers"

// ============================================================================
// 选项与服务接口
// ============================================================================

export interface SearchQuery {
  /** 搜索关键词或正则表达式。 */
  readonly pattern: string
  /** 是否作为正则表达式匹配（默认 false，即字面量匹配）。 */
  readonly isRegex?: boolean
  /** 是否大小写敏感（默认 true）。 */
  readonly caseSensitive?: boolean
  /** 限定文件后缀（如 ["ts", "tsx"]），空表示不限。 */
  readonly fileExtensions?: ReadonlyArray<string>
}

export interface SearchProviderOptions {
  /** 工作区根目录。 */
  readonly workspaceRoot: string
  /** 搜索查询列表（支持多个 pattern 合并结果）。 */
  readonly queries: ReadonlyArray<SearchQuery>
  /** 搜索最大深度，默认 5。 */
  readonly maxDepth?: number
  /** 每个查询最大匹配行数，默认 30。 */
  readonly maxMatchesPerQuery?: number
  /** 输出最大行数，默认 100。 */
  readonly maxLines?: number
  /** 单文件最大读取字节数，默认 512000（~500KB）。 */
  readonly maxFileBytes?: number
}

/**
 * SearchContextProvider — Effect Context.Tag Service。
 *
 * 提供基于正则/glob 的文件内容搜索结果（grep 风格），
 * 由 SystemContext 聚合渲染。
 */
export class SearchContextProvider extends Context.Tag("SearchContextProvider")<
  SearchContextProvider,
  {
    readonly getContent: () => Effect.Effect<string, ContextError>
    readonly shouldRefresh: () => Effect.Effect<boolean, ContextError>
  }
>() {}

// ============================================================================
// 内部实现
// ============================================================================

interface CompiledQuery {
  readonly raw: SearchQuery
  readonly regex: RegExp
  matchCount: number
}

const compileQuery = (q: SearchQuery): CompiledQuery => {
  const flags = q.caseSensitive === false ? "g" : "gi"
  const source = q.isRegex ? q.pattern : q.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return {
    raw: q,
    regex: new RegExp(source, flags),
    matchCount: 0,
  }
}

const matchesExtension = (
  filePath: string,
  extensions?: ReadonlyArray<string>,
): boolean => {
  if (!extensions || extensions.length === 0) return true
  const ext = extname(filePath).slice(1).toLowerCase()
  return extensions.some((e) => e.toLowerCase().replace(/^\./, "") === ext)
}

const walkAndCollect = async (
  dirPath: string,
  depth: number,
  maxDepth: number,
  rootPath: string,
  queries: CompiledQuery[],
  maxMatchesPerQuery: number,
  maxFileBytes: number,
  results: string[],
): Promise<void> => {
  if (depth > maxDepth || queries.every((q) => q.matchCount >= maxMatchesPerQuery)) return
  let entries: import("node:fs").Dirent[]
  try {
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (isIgnored(entry.name)) continue
    const fullPath = join(dirPath, entry.name)
    if (entry.isDirectory()) {
      await walkAndCollect(
        fullPath,
        depth + 1,
        maxDepth,
        rootPath,
        queries,
        maxMatchesPerQuery,
        maxFileBytes,
        results,
      )
    } else if (entry.isFile()) {
      // 所有查询已满，跳过
      if (queries.every((q) => q.matchCount >= maxMatchesPerQuery)) continue
      if (!queries.some((q) => matchesExtension(fullPath, q.raw.fileExtensions))) continue
      let content: string
      try {
        const s = await stat(fullPath)
        if (s.size > maxFileBytes) continue
        content = await readFile(fullPath, "utf8")
      } catch {
        continue
      }
      const relPath = relative(rootPath, fullPath) || entry.name
      const lines = content.split("\n")
      for (const q of queries) {
        if (q.matchCount >= maxMatchesPerQuery) continue
        if (!matchesExtension(fullPath, q.raw.fileExtensions)) continue
        for (let i = 0; i < lines.length; i++) {
          if (q.matchCount >= maxMatchesPerQuery) break
          q.regex.lastIndex = 0
          if (q.regex.test(lines[i])) {
            q.matchCount++
            const lineNo = i + 1
            const trimmed = lines[i].length > 200 ? lines[i].slice(0, 200) + "..." : lines[i]
            results.push(`${relPath}:${lineNo}: ${trimmed}`)
          }
        }
      }
    }
  }
}

const makeSearchProviderService = (options: SearchProviderOptions) => {
  const {
    workspaceRoot,
    queries,
    maxDepth = 5,
    maxMatchesPerQuery = 30,
    maxLines = 100,
    maxFileBytes = 512000,
  } = options

  return {
    getContent: (): Effect.Effect<string, ContextError> =>
      Effect.gen(function* () {
        if (queries.length === 0) return ""
        const exists = yield* tryPromise(() =>
          stat(workspaceRoot).then(() => true).catch(() => false),
        )
        if (!exists) return ""
        const compiled = queries.map(compileQuery)
        const results: string[] = []
        yield* tryPromise(() =>
          walkAndCollect(
            workspaceRoot,
            0,
            maxDepth,
            workspaceRoot,
            compiled,
            maxMatchesPerQuery,
            maxFileBytes,
            results,
          ),
          "搜索遍历失败",
        )
        if (results.length === 0) return ""
        const sections: string[] = ["## Search Results"]
        for (const q of compiled) {
          sections.push(
            `- pattern: \`${q.raw.pattern}\` (${q.matchCount} matches)`,
          )
        }
        sections.push("```")
        sections.push(truncateLines(results.join("\n"), maxLines))
        sections.push("```")
        return sections.join("\n")
      }),
    shouldRefresh: () => Effect.succeed(true),
  }
}

// ============================================================================
// Layer + 工厂
// ============================================================================

export const SearchProviderLive = (
  options: SearchProviderOptions,
): Layer.Layer<SearchContextProvider> =>
  Layer.succeed(SearchContextProvider, makeSearchProviderService(options))

export const makeSearchProvider = (
  options: SearchProviderOptions,
): SystemContextProvider => {
  const service = makeSearchProviderService(options)
  return {
    name: "search",
    description: "File content search results (grep-style, multi-query)",
    getContent: service.getContent,
    shouldRefresh: service.shouldRefresh,
  }
}
