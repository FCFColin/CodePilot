// ContextProvider 共享辅助函数
// 对应 Python: codepilot/context/providers/impl/ 各 provider 中重复的缓存/截断/错误处理逻辑
// 全盘 Effect-TS（ADR-024）
import { Effect } from "effect"
import { ContextError } from "../types"

/** 将可能抛错的同步操作包装为 Effect（失败时映射为 ContextError）。 */
export const trySync = <A>(thunk: () => A): Effect.Effect<A, ContextError> =>
  Effect.try({
    try: thunk,
    catch: (e) => new ContextError({ message: "同步操作失败", cause: e }),
  })

/** 将可能抛错的 Promise 包装为 Effect（失败时映射为 ContextError）。 */
export const tryPromise = <A>(
  promise: () => Promise<A>,
  message = "异步操作失败",
): Effect.Effect<A, ContextError> =>
  Effect.tryPromise({
    try: promise,
    catch: (e) => new ContextError({ message, cause: e }),
  })

/** 截断文本到最大行数（超出则在末尾追加截断提示）。 */
export const truncateLines = (text: string, maxLines: number): string => {
  if (maxLines <= 0 || text.length === 0) return text
  const lines = text.split("\n")
  if (lines.length <= maxLines) return text
  const head = lines.slice(0, maxLines).join("\n")
  return `${head}\n[... ${lines.length - maxLines} more lines truncated ...]`
}

/** 截断文本到最大字符数（超出则在末尾追加截断提示）。 */
export const truncateChars = (text: string, maxChars: number): string => {
  if (maxChars <= 0 || text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n[... ${text.length - maxChars} chars truncated ...]`
}

/** 默认忽略的目录/文件名（与 Python GitStatusProvider/EnvironmentProvider 一致）。 */
export const DEFAULT_IGNORE_NAMES: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".svn",
  ".hg",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".cache",
  ".turbo",
  "__pycache__",
  ".venv",
  "venv",
  ".DS_Store",
  "Thumbs.db",
])

/** 判断路径名是否应被忽略。 */
export const isIgnored = (name: string, extra?: ReadonlySet<string>): boolean => {
  if (DEFAULT_IGNORE_NAMES.has(name)) return true
  if (extra && extra.has(name)) return true
  return false
}
