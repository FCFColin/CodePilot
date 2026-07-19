/**
 * 文件路径 / languageId 工具（从 manager.ts 拆分）。
 *
 * - filePath ↔ file:// URI 双向转换
 * - 文件扩展名 → languageId 推断（查配置表）
 * - 命令可用性检测（which/where）
 */
import { spawn } from "node:child_process"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Effect } from "effect"
import type { LspServerConfig } from "../types"

// ============================================================================
// 文件路径 ↔ URI 转换
// ============================================================================

/** 文件路径 → file:// URI。 */
export function filePathToUri(filePath: string): string {
  return pathToFileURL(path.resolve(filePath)).href
}

/** file:// URI → 文件路径。 */
export function uriToFilePath(uri: string): string {
  try {
    return fileURLToPath(uri)
  } catch {
    // 兜底：去除 file:// 前缀
    return uri.replace(/^file:\/\//, "")
  }
}

// ============================================================================
// 语言 ID 推断
// ============================================================================

/** 文件扩展名 → languageId（查 DEFAULT_SERVER_CONFIGS）。 */
export function inferLanguageId(
  filePath: string,
  configs: ReadonlyArray<LspServerConfig>,
): string | undefined {
  const ext = path.extname(filePath).toLowerCase()
  const match = configs.find((c) => c.extensions?.some((e) => e.toLowerCase() === ext))
  return match?.languageId
}

// ============================================================================
// 命令可用性检测
// ============================================================================

/** 检查命令是否可用（which/where）。 */
export function isCommandAvailable(command: string): Effect.Effect<boolean> {
  return Effect.async<boolean, never>((resume) => {
    const isWin = process.platform === "win32"
    const checker = isWin ? "where" : "which"
    const child = spawn(checker, [command], { stdio: ["ignore", "pipe", "pipe"] })
    child.on("error", () => resume(Effect.succeed(false)))
    child.on("close", (code) => resume(Effect.succeed(code === 0)))
    return Effect.sync(() => {
      try {
        child.kill()
      } catch {
        // ignore
      }
    })
  })
}
