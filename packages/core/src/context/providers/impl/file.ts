// FileContextProvider — 文件上下文提供者
// 对应 Python: codepilot/context/providers/impl/instructions_provider.py（读取文件内容模式）
// 扩展：支持多文件 + 元数据（行数/字节数/mtime）
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + 工厂函数返回 SystemContextProvider
import { Context, Effect, Layer } from "effect"
import { stat, readFile } from "node:fs/promises"
import { extname, relative, resolve, isAbsolute } from "node:path"
import { ContextError, type SystemContextProvider } from "../../types"
import { truncateChars, tryPromise } from "../helpers"

// ============================================================================
// 选项与服务接口
// ============================================================================

export interface FileProviderOptions {
  /** 工作区根目录，用于将相对路径解析为绝对路径。 */
  readonly workspaceRoot: string
  /** 要读取的文件路径列表（相对或绝对）。 */
  readonly filePaths: ReadonlyArray<string>
  /** 单个文件最大字符数（超出截断），默认 8000。 */
  readonly maxCharsPerFile?: number
  /** 是否包含文件元数据（行数/字节数/mtime），默认 true。 */
  readonly includeMetadata?: boolean
}

/**
 * FileContextProvider — Effect Context.Tag Service。
 *
 * 提供文件内容与元数据，由 SystemContext 聚合渲染。
 * 使用 node:fs/promises API（Bun/Node 兼容）。
 */
export class FileContextProvider extends Context.Tag("FileContextProvider")<
  FileContextProvider,
  {
    /** 返回渲染后的文件上下文文本。 */
    readonly getContent: () => Effect.Effect<string, ContextError>
    /** 文件可能被修改，默认每次刷新。 */
    readonly shouldRefresh: () => Effect.Effect<boolean, ContextError>
  }
>() {}

// ============================================================================
// 内部实现
// ============================================================================

interface ResolvedFile {
  readonly absPath: string
  readonly relPath: string
}

const resolveFilePaths = (
  filePaths: ReadonlyArray<string>,
  workspaceRoot: string,
): ReadonlyArray<ResolvedFile> =>
  filePaths.map((fp) => {
    const absPath = isAbsolute(fp) ? fp : resolve(workspaceRoot, fp)
    return { absPath, relPath: relative(workspaceRoot, absPath) || fp }
  })

const formatFileSection = (
  relPath: string,
  content: string,
  size: number,
  mtime: Date,
  maxChars: number,
  includeMeta: boolean,
): string => {
  const truncated = truncateChars(content, maxChars)
  const lines = content.split("\n").length
  const lang = extname(relPath).slice(1)
  const meta = includeMeta
    ? ` (${lines} lines, ${size} bytes, mtime: ${mtime.toISOString()})`
    : ""
  return `### ${relPath}${meta}\n\`\`\`${lang}\n${truncated}\n\`\`\``
}

const makeFileProviderService = (options: FileProviderOptions) => {
  const {
    workspaceRoot,
    filePaths,
    maxCharsPerFile = 8000,
    includeMetadata = true,
  } = options
  const resolved = resolveFilePaths(filePaths, workspaceRoot)

  return {
    getContent: (): Effect.Effect<string, ContextError> =>
      Effect.gen(function* () {
        if (resolved.length === 0) return ""
        const sections: string[] = []
        for (const { absPath, relPath } of resolved) {
          const statResult = yield* tryPromise(
            () => stat(absPath),
            `读取文件状态失败: ${relPath}`,
          ).pipe(Effect.catchAll(() => Effect.succeed(null)))
          if (statResult === null) {
            sections.push(`### ${relPath}\n[file not found or inaccessible]`)
            continue
          }
          if (!statResult.isFile()) {
            sections.push(`### ${relPath}\n[not a regular file]`)
            continue
          }
          const content = yield* tryPromise(
            () => readFile(absPath, "utf8"),
            `读取文件内容失败: ${relPath}`,
          ).pipe(Effect.catchAll(() => Effect.succeed("")))
          sections.push(
            formatFileSection(
              relPath,
              content,
              statResult.size,
              statResult.mtime,
              maxCharsPerFile,
              includeMetadata,
            ),
          )
        }
        return `## Files\n${sections.join("\n\n")}`
      }),
    shouldRefresh: () => Effect.succeed(true),
  }
}

// ============================================================================
// Layer + 工厂
// ============================================================================

/** FileProviderLive — 生产 Layer，将服务注入 Context。 */
export const FileProviderLive = (
  options: FileProviderOptions,
): Layer.Layer<FileContextProvider> =>
  Layer.succeed(FileContextProvider, makeFileProviderService(options))

/**
 * makeFileProvider — 工厂函数，返回 SystemContextProvider 实例。
 *
 * 用于注册到 ContextService.registerProvider：
 * ```ts
 * yield* svc.registerProvider(makeFileProvider({ workspaceRoot, filePaths: ["src/index.ts"] }))
 * ```
 */
export const makeFileProvider = (
  options: FileProviderOptions,
): SystemContextProvider => {
  const service = makeFileProviderService(options)
  return {
    name: "file",
    description: "File contents and metadata (multi-file, with size/mtime)",
    getContent: service.getContent,
    shouldRefresh: service.shouldRefresh,
  }
}
