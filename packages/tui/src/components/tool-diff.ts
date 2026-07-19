// tool-diff.ts — P2-4 edit/write 工具调用 diff 提取纯逻辑
//
// 从 ToolCallView 抽取, 避免 .tsx 依赖链 (tui DiffViewer → ui-data/diff-view
// → @codepilot/shared/diff index → shared DiffViewer.tsx) 在 bun test
// 环境触发 @opentui/solid 解析失败。
//
// 此文件为纯 .ts (无 JSX), computeDiff 直接从
// @codepilot/shared (纯逻辑模块, 无组件 re-export) 导入,
// 可安全在测试环境加载。
//
// ToolCallView.tsx 导入此文件用于渲染; 测试直接导入此文件验证逻辑。

import { computeDiff } from "@codepilot/shared"

// ---------------------------------------------------------------------------
// 工具调用最小接口 (ToolCallView.ToolCall 的结构子集)
// ---------------------------------------------------------------------------

/** 工具调用最小接口 (仅需 name + args 即可提取 diff)。 */
export interface ToolCallLike {
  readonly name: string
  readonly args: Record<string, unknown>
}

// ---------------------------------------------------------------------------
// edit/write 类工具名识别
// ---------------------------------------------------------------------------

/**
 * edit/write 类工具名集合 (小写匹配, 含常见别名)。
 *
 * 覆盖:
 * - 内置: edit, write
 * - 常见等价: replace, str_replace, str_replace_editor, write_file,
 *   create_file, multi_edit, multiedit, multi_replace, apply-patch, apply_patch
 */
export const EDIT_TOOL_NAMES: ReadonlySet<string> = new Set([
  "edit",
  "replace",
  "str_replace",
  "str_replace_editor",
  "write",
  "write_file",
  "create_file",
  "multi_edit",
  "multiedit",
  "multi_replace",
  "apply-patch",
  "apply_patch",
])

/** 判断工具名是否为 edit/write 类 (大小写不敏感)。 */
export function isEditTool(name: string): boolean {
  return EDIT_TOOL_NAMES.has(name.toLowerCase())
}

// ---------------------------------------------------------------------------
// diff 输入提取
// ---------------------------------------------------------------------------

/** 从工具 args 提取的 diff 输入。 */
export interface DiffInput {
  readonly filePath: string
  readonly oldText: string
  readonly newText: string
}

/** 从 args 中按优先级取首个字符串字段。 */
function pickString(
  args: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const k of keys) {
    const v = args[k]
    if (typeof v === "string") return v
  }
  return undefined
}

/**
 * 从工具调用 args 提取 diff 输入 (oldText / newText / filePath)。
 *
 * - edit/replace/str_replace*: oldString → oldText, newString → newText
 * - write/write_file/create_file: oldText="", content → newText
 * - multi_edit/multiedit: 合并各 edit 的 old/new (拼接, 近似展示)
 * - apply-patch/apply_patch: 仅含 patch 文本, 无法重建 old/new, 返回 null
 *   (收起时仍显示摘要, 展开时回退到 result 文本)
 *
 * 字段名兼容: 内置工具用 camelCase (path/oldString/newString/content),
 * 外部工具常用 snake_case (file_path/old_string/new_string), 两者均支持。
 *
 * @returns 提取失败 (缺少 old/new/content) 返回 null
 */
export function extractDiffInput(call: ToolCallLike): DiffInput | null {
  const args = call.args ?? {}
  const name = call.name.toLowerCase()
  const filePath =
    pickString(args, ["path", "file_path", "filePath", "file"]) ?? "(unknown)"

  if (name === "write" || name === "write_file" || name === "create_file") {
    const content = pickString(args, [
      "content",
      "newContent",
      "file_text",
      "fileText",
    ])
    if (content === undefined) return null
    return { filePath, oldText: "", newText: content }
  }

  if (
    name === "multi_edit" ||
    name === "multiedit" ||
    name === "multi_replace"
  ) {
    const edits = args["edits"]
    if (!Array.isArray(edits)) return null
    const oldParts: string[] = []
    const newParts: string[] = []
    for (const e of edits) {
      if (e && typeof e === "object") {
        const rec = e as Record<string, unknown>
        const o = pickString(rec, [
          "oldString",
          "old_string",
          "oldText",
          "old_text",
        ])
        const n = pickString(rec, [
          "newString",
          "new_string",
          "newText",
          "new_text",
        ])
        if (o !== undefined) oldParts.push(o)
        if (n !== undefined) newParts.push(n)
      }
    }
    if (oldParts.length === 0 && newParts.length === 0) return null
    return {
      filePath,
      oldText: oldParts.join("\n"),
      newText: newParts.join("\n"),
    }
  }

  if (name === "apply-patch" || name === "apply_patch") {
    return null
  }

  const oldText = pickString(args, [
    "oldString",
    "old_string",
    "oldText",
    "old_text",
    "search",
    "find",
  ])
  const newText = pickString(args, [
    "newString",
    "new_string",
    "newText",
    "new_text",
    "replacement",
    "replace",
  ])
  if (oldText === undefined && newText === undefined) return null
  return { filePath, oldText: oldText ?? "", newText: newText ?? "" }
}

// ---------------------------------------------------------------------------
// 收起摘要
// ---------------------------------------------------------------------------

/**
 * 生成 edit 类工具的收起摘要 (含 +/- 行数统计)。
 * 格式: "{toolName}: {shortPath} (+N -M)"
 *
 * 长路径 (>40 字符) 截断为 "..." + 末 37 字符。
 *
 * 使用 computeDiff 直接获取 additions/deletions, 避免 generateUnifiedDiff
 * 返回字符串后逐字符迭代 (for...of string 迭代字符而非行) 的 bug。
 */
export function summarizeEditCall(call: ToolCallLike, input: DiffInput): string {
  const result = computeDiff(input.oldText, input.newText)
  const added = result.additions
  const removed = result.deletions
  const path = input.filePath
  const shortPath = path.length > 40 ? "..." + path.slice(-37) : path
  return `${call.name}: ${shortPath} (+${added} -${removed})`
}
