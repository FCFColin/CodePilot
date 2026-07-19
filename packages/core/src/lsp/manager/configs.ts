/**
 * LSP server 配置表 + 合并工具（从 manager.ts 拆分）。
 *
 * 用户需预装对应 server 二进制。未安装时 startServer 返回 ServerNotInstalled 错误。
 * 调用方可通过 LspManagerLive({ extraConfigs }) 扩展或覆盖默认配置。
 */
import type { LspServerConfig } from "../types"

// ============================================================================
// 默认 LSP server 配置（按语言映射）
// ============================================================================

/**
 * 默认 LSP server 配置表。
 *
 * 用户需预装对应 server 二进制。未安装时 startServer 返回 ServerNotInstalled 错误。
 * 调用方可通过 LspManagerLive({ extraConfigs }) 扩展或覆盖默认配置。
 */
export const DEFAULT_SERVER_CONFIGS: ReadonlyArray<LspServerConfig> = [
  {
    languageId: "typescript",
    command: "typescript-language-server",
    args: ["--stdio"],
    extensions: [".ts", ".tsx", ".mts", ".cts"],
  },
  {
    languageId: "javascript",
    command: "typescript-language-server",
    args: ["--stdio"],
    extensions: [".js", ".jsx", ".mjs", ".cjs"],
  },
  {
    languageId: "python",
    command: "pylsp",
    args: [],
    extensions: [".py", ".pyi"],
  },
  {
    languageId: "go",
    command: "gopls",
    args: [],
    extensions: [".go"],
  },
  {
    languageId: "rust",
    command: "rust-analyzer",
    args: [],
    extensions: [".rs"],
  },
]

// ============================================================================
// 配置合并
// ============================================================================

/** 合并默认配置与额外配置（按 languageId 去重，后者覆盖前者）。 */
export function mergeConfigs(
  defaults: ReadonlyArray<LspServerConfig>,
  extra: ReadonlyArray<LspServerConfig>,
): ReadonlyArray<LspServerConfig> {
  const map = new Map<string, LspServerConfig>()
  for (const c of defaults) map.set(c.languageId, c)
  for (const c of extra) map.set(c.languageId, c)
  return [...map.values()]
}
