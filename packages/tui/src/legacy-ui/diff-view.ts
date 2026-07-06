// Legacy UI Diff 渲染纯函数 (对应 Python: codepilot/ui/diff_view.py)
// 全盘 Effect-TS (ADR-024): 纯函数, 不引入 IO 副作用
// 用途: Diff 着色接口骨架 (实际渲染归 Phase 4)
//
// 设计原则:
// - 全部为纯函数 (无 Effect 包装, 无 IO), 输入 → 输出 RichPanel
// - 与 Python diff_view.py 1:1 对应
// - 行首前缀着色规则与 Python _colorize_diff_line 一致
//   - '+' (非 '+++') → green
//   - '-' (非 '---') → red
//   - '@@' → cyan (hunk 头)
//   - '+++' / '---' → yellow (文件头)
//   - 其他 → default

import {
  assembleText,
  colorizeDiffLine,
  detectDiffLineType,
  makePanel,
  plainText,
  styledText,
  type DiffLine,
  type RichPanel,
  type RichText,
} from "./types"

// ---------------------------------------------------------------------------
// 默认值 (与 Python diff_view.py 默认 max_lines=50 一致)
// ---------------------------------------------------------------------------

export const DEFAULT_DIFF_MAX_LINES = 50

// ---------------------------------------------------------------------------
// _build_diff_text (对应 Python diff_view.py _build_diff_text)
// ---------------------------------------------------------------------------

/**
 * 将 diff 行列表构建为着色的 RichText, 截断到 maxLines 行。
 * 对应 Python diff_view.py:_build_diff_text。
 *
 * 截断规则: 超过 maxLines 时, 末尾追加 "... [N more lines omitted]"
 */
export function buildDiffText(
  diffLines: ReadonlyArray<string>,
  maxLines: number = DEFAULT_DIFF_MAX_LINES,
): RichText {
  const truncated = diffLines.length > maxLines
  const visibleLines = diffLines.slice(0, maxLines)

  const parts: RichText[] = []
  visibleLines.forEach((line, _i) => {
    const dl: DiffLine = colorizeDiffLine(line)
    parts.push(styledText(dl.text, dl.style))
    // 行间换行 (Python 端 _build_diff_text 在 i<len-1 时 append "\n")
    parts.push(plainText("\n"))
  })

  // 移除最后一个换行 (与 Python 逻辑一致: i < len(visible_lines) - 1 才加 \n)
  // 上面循环中每个 visible line 后都加了 \n, 这里去掉最后一个
  if (parts.length > 0) {
    const last = parts[parts.length - 1]
    if (last.parts.length === 1 && last.parts[0].text === "\n") {
      parts.pop()
    }
  }

  if (truncated) {
    const omitted = diffLines.length - maxLines
    parts.push(plainText("\n"))
    parts.push(
      styledText(`... [${omitted} more lines omitted]`, "dim italic"),
    )
  }

  return assembleText(...parts)
}

// ---------------------------------------------------------------------------
// render_diff (对应 Python diff_view.py render_diff)
// ---------------------------------------------------------------------------

/**
 * 生成 unified diff 并用 Rich 渲染着色面板。
 * 对应 Python codepilot/ui/diff_view.py:render_diff。
 *
 * 实现: 使用简单的 LCS 算法生成 unified diff (Python difflib.unified_diff 等价)。
 * 注意: 此处用简化实现, 不保证与 difflib 字节一致; Phase 4 可替换为 diff-match-patch。
 *
 * @param oldText 原始文本
 * @param newText 新文本
 * @param maxLines 最多显示的 diff 行数 (超出截断)
 */
export function renderDiff(
  oldText: string,
  newText: string,
  maxLines: number = DEFAULT_DIFF_MAX_LINES,
): RichPanel {
  const diffLines = generateUnifiedDiff(oldText, newText)

  const content =
    diffLines.length === 0
      ? styledText("(无差异)", "dim italic")
      : buildDiffText(diffLines, maxLines)

  return makePanel(content, {
    title: "Diff",
    borderStyle: "blue",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// render_new_file (对应 Python diff_view.py render_new_file)
// ---------------------------------------------------------------------------

/**
 * 渲染新文件内容 (全部为新增行, 绿色 + 前缀)。
 * 对应 Python codepilot/ui/diff_view.py:render_new_file。
 */
export function renderNewFile(
  content: string,
  maxLines: number = DEFAULT_DIFF_MAX_LINES,
): RichPanel {
  const lines = content.split(/\r?\n/)
  const truncated = lines.length > maxLines
  const visibleLines = lines.slice(0, maxLines)

  const parts: RichText[] = []
  visibleLines.forEach((line) => {
    parts.push(styledText(`+ ${line}`, "green"))
    parts.push(plainText("\n"))
  })

  // 移除最后一个 \n
  if (parts.length > 0) {
    const last = parts[parts.length - 1]
    if (last.parts.length === 1 && last.parts[0].text === "\n") {
      parts.pop()
    }
  }

  if (truncated) {
    const omitted = lines.length - maxLines
    parts.push(plainText("\n"))
    parts.push(
      styledText(`... [${omitted} more lines omitted]`, "dim italic"),
    )
  }

  return makePanel(assembleText(...parts), {
    title: "New File",
    borderStyle: "green",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// 辅助: 生成 unified diff (简化版, 对应 Python difflib.unified_diff)
// ---------------------------------------------------------------------------

/**
 * 简化版 unified diff 生成器。
 *
 * 注意: 此实现为简化版, 仅做最简单的逐行对比 (无 LCS 算法):
 * - 旧文件全部行标记为 `-`
 * - 新文件全部行标记为 `+`
 * - 完全相同输入返回空数组 (与 Python 无差异行为一致)
 *
 * Phase 4 可替换为 diff-match-patch 或 node-diff 等成熟库, 保持函数签名不变。
 *
 * @returns unified diff 格式的字符串数组 (与 Python difflib.unified_diff 输出格式一致)
 */
export function generateUnifiedDiff(
  oldText: string,
  newText: string,
): string[] {
  if (oldText === newText) return []

  const oldLines = oldText.split(/\r?\n/)
  const newLines = newText.split(/\r?\n/)
  const result: string[] = []

  // 文件头 (Python difflib.unified_diff 默认 fromfile/tofile 为空)
  result.push("--- old")
  result.push("+++ new")

  // hunk 头 (简化: 单 hunk, 行号从 1 开始)
  result.push(`@@ -1,${oldLines.length} +1,${newLines.length} @@`)

  // 简化: 旧文件全部 -, 新文件全部 +
  for (const line of oldLines) result.push(`-${line}`)
  for (const line of newLines) result.push(`+${line}`)

  return result
}

// ---------------------------------------------------------------------------
// 辅导出 (供测试使用)
// ---------------------------------------------------------------------------

export { detectDiffLineType, colorizeDiffLine }
