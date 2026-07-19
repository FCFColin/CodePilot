// diff/DiffViewer.tsx — DOM 版 Diff 展示组件 (P1-3, 供 desktop 使用)
//
// 对应 tui/src/components/DiffViewer.tsx 的 DOM 版本:
// - 使用共享逻辑 (generateUnifiedDiff + detectDiffLineType) 来自 @codepilot/shared
// - SolidJS DOM 渲染 (div/pre/span), 非 OpenTUI 终端元素
// - 折叠/展开 (默认展开, maxLines 截断)
// - CSS 类名着色 (diff-line--added/removed/hunk/file-header/context)
//
// tui 保留自己的终端版 DiffViewer (使用 <box>/<text>), 共享 @codepilot/shared 中的纯逻辑。

import { createSignal, For, Show, createMemo, type Component } from "solid-js"
import {
  generateUnifiedDiff,
  detectDiffLineType,
  DEFAULT_DIFF_MAX_LINES,
  type DiffLineType,
} from "@codepilot/shared"

export { DEFAULT_DIFF_MAX_LINES as DIFF_MAX_LINES } from "@codepilot/shared"

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface DiffViewerProps {
  /** 原始文本。 */
  readonly oldText: string
  /** 新文本。 */
  readonly newText: string
  /** 最大显示行数 (默认 50)。 */
  readonly maxLines?: number
  /** 标题 (默认 "Diff")。 */
  readonly title?: string
}

// ---------------------------------------------------------------------------
// 渲染辅助
// ---------------------------------------------------------------------------

/** Diff 行类型 → CSS 类名。 */
const LINE_CLASS: Record<DiffLineType, string> = {
  added: "diff-line--added",
  removed: "diff-line--removed",
  hunk: "diff-line--hunk",
  fileHeader: "diff-line--file-header",
  context: "diff-line--context",
}

/** Diff 行类型 → 行首前缀。 */
const LINE_PREFIX: Record<DiffLineType, string> = {
  added: "+ ",
  removed: "- ",
  hunk: "",
  fileHeader: "",
  context: "  ",
}

/** 渲染数据: 每行含类型 + 前缀 + 文本。 */
export interface DiffLineRender {
  readonly type: DiffLineType
  readonly text: string
  readonly prefix: string
}

// ---------------------------------------------------------------------------
// DiffViewer 组件 (DOM 版)
// ---------------------------------------------------------------------------

export const DiffViewer: Component<DiffViewerProps> = (props) => {
  const [expanded, setExpanded] = createSignal(true)

  const diffLines = createMemo(() => generateUnifiedDiff(props.oldText, props.newText))
  const renderLines = createMemo<ReadonlyArray<DiffLineRender>>(() => {
    const lines = diffLines()
    return lines.map((line) => {
      const type = detectDiffLineType(line)
      return {
        type,
        text: line,
        prefix: LINE_PREFIX[type] ?? "",
      }
    })
  })

  const visibleLines = createMemo(() => {
    const max = props.maxLines ?? DEFAULT_DIFF_MAX_LINES
    return renderLines().slice(0, max)
  })

  const omittedCount = createMemo(() => {
    const max = props.maxLines ?? DEFAULT_DIFF_MAX_LINES
    return Math.max(0, renderLines().length - max)
  })

  const hasDiff = createMemo(() => diffLines().length > 0)

  return (
    <Show when={hasDiff()}>
      <div class="diff-viewer">
        <div class="diff-viewer__header">
          <div class="diff-viewer__title">{props.title ?? "Diff"}</div>
          <button
            type="button"
            class="diff-viewer__toggle"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded()}
          >
            {expanded() ? "[折叠]" : "[展开]"}
          </button>
        </div>
        <Show when={expanded()}>
          <div class="diff-viewer__body">
            <For each={visibleLines()}>
              {(line) => (
                <pre class={`diff-line ${LINE_CLASS[line.type] ?? ""}`}>
                  {line.prefix}
                  {line.text}
                </pre>
              )}
            </For>
            <Show when={omittedCount() > 0}>
              <pre class="diff-line diff-line--omitted">
                ... [{omittedCount()} more lines omitted]
              </pre>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  )
}

// ---------------------------------------------------------------------------
// 控制器 (用于测试, 不依赖 SolidJS mount)
// ---------------------------------------------------------------------------

export function createDiffViewerController(oldText: string, newText: string) {
  const lines = generateUnifiedDiff(oldText, newText)
  return {
    lines,
    hasDiff: lines.length > 0,
    lineCount: lines.length,
    lineAt: (i: number) => lines[i],
    typeAt: (i: number) => detectDiffLineType(lines[i] ?? ""),
  }
}

export type DiffViewerController = ReturnType<typeof createDiffViewerController>
