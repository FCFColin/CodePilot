import { BashToolV2 } from "./shell"
import { EditToolV2 } from "./edit"
import { FetchToolV2 } from "./fetch"
import { GlobToolV2 } from "./glob"
import { GrepToolV2 } from "./grep"
import { ReadToolV2 } from "./read"
import { WriteToolV2 } from "./write"
import { LspToolV2 } from "../lsp"

/**
 * Built-in tools index. Each tool is a ToolService value exported by name.
 * V2 工具注册 Layer 由 tools/index.ts 的 BuiltinToolsV2Layer 提供。
 */

export { BashTool, BashToolV2 } from "./shell"
export { EditTool, EditToolV2 } from "./edit"
export { FetchTool, FetchToolV2 } from "./fetch"
export { GlobTool, GlobToolV2 } from "./glob"
export { GrepTool, GrepToolV2 } from "./grep"
export { ReadTool, ReadToolV2 } from "./read"
export { WriteTool, WriteToolV2 } from "./write"
export { LspTool, LspToolV2 } from "../lsp"

/**
 * V2 built-in tools — 通过 Tool.make 工厂构造的 opaque ToolV2（Task 16）。
 *
 * Task 4.2 (codebase-deep-slim-v2): 已删除重复的 BuiltinToolsLayer 定义，
 * 调用方统一使用 tools/index.ts 的 BuiltinToolsV2Layer。
 */
export const allBuiltinsV2 = [
  BashToolV2,
  EditToolV2,
  FetchToolV2,
  GlobToolV2,
  GrepToolV2,
  ReadToolV2,
  WriteToolV2,
  LspToolV2,
] as const