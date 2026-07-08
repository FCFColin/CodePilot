// components/DiffViewer.tsx - Diff 展示组件
// 对应 OpenCode packages/tui/src/component/diff-viewer.tsx
// 设计:
// - 集成 legacy-ui/diff-view.ts 的纯函数 (generateUnifiedDiff + colorizeDiffLine)
// - SolidJS <text> 渲染着色 diff (绿增 / 红删 / 青 hunk / 黄文件头)
// - 折叠/展开 (默认展开, maxLines 截断)
// - 复用 legacy-ui 的着色规则, 保证与 Python rich 一致

import { createSignal, For, Show, createMemo, type Accessor } from "solid-js"
import {
  generateUnifiedDiff,
  DEFAULT_DIFF_MAX_LINES,
} from "../legacy-ui/diff-view"
import { detectDiffLineType } from "../legacy-ui/types"

// ---------------------------------------------------------------------------
// 常量 (与 legacy-ui/types.ts DIFF_LINE_STYLE_MAP 对齐)
// ---------------------------------------------------------------------------

export const DIFF_MAX_LINES = DEFAULT_DIFF_MAX_LINES

const LINE_COLOR: Record<string, string> = {
  added: "green",
  removed: "red",
  hunk: "cyan",
  fileHeader: "yellow",
  context: "default",
}

const LINE_PREFIX: Record<string, string> = {
  added: "+ ",
  removed: "- ",
  hunk: "",
  fileHeader: "",
  context: "  ",
}

// ---------------------------------------------------------------------------
// DiffViewer 组件
// ---------------------------------------------------------------------------

export interface DiffViewerProps {
  /** 原始文本 */
  readonly oldText: string
  /** 新文本 */
  readonly newText: string
  /** 最大显示行数 (默认 50) */
  readonly maxLines?: number
  /** 标题 (默认 "Diff") */
  readonly title?: string
}

export interface DiffLineRender {
  readonly type: ReturnType<typeof detectDiffLineType>
  readonly text: string
  readonly color: string
  readonly prefix: string
}

export function DiffViewer(props: DiffViewerProps) {
  const [expanded, setExpanded] = createSignal(true)

  const diffLines = createMemo(() => generateUnifiedDiff(props.oldText, props.newText))
  const renderLines = createMemo<ReadonlyArray<DiffLineRender>>(() => {
    const lines = diffLines()
    return lines.map((line) => {
      const type = detectDiffLineType(line)
      return {
        type,
        text: line,
        color: LINE_COLOR[type] ?? "default",
        prefix: LINE_PREFIX[type] ?? "",
      }
    })
  })

  const visibleLines = createMemo(() => {
    const max = props.maxLines ?? DIFF_MAX_LINES
    return renderLines().slice(0, max)
  })

  const omittedCount = createMemo(() => {
    const max = props.maxLines ?? DIFF_MAX_LINES
    return Math.max(0, renderLines().length - max)
  })

  const hasDiff = createMemo(() => diffLines().length > 0)

  return (
    <Show when={hasDiff()}>
      <box flexDirection="column" borderStyle="single" borderColor="blue" paddingX={1}>
        <box flexDirection="row">
          <text fg="blue">
            {props.title ?? "Diff"}
          </text>
          <text onMouseDown={() => setExpanded((v) => !v)}>
            {" "}
            {expanded() ? "[折叠]" : "[展开]"}
          </text>
        </box>
        <Show when={expanded()}>
          <For each={visibleLines()}>
            {(line) => (
              <text fg={line.color}>
                {line.prefix}
                {line.text}
              </text>
            )}
          </For>
          <Show when={omittedCount() > 0}>
            <text>
              ... [{omittedCount()} more lines omitted]
            </text>
          </Show>
        </Show>
      </box>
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
export type { Accessor }
