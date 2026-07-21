// diff/DiffViewer.tsx — DOM 版 Diff 展示组件 (P1-3, 供 desktop 使用)
//
// 对应 tui/src/components/DiffViewer.tsx 的 DOM 版本:
// - 使用共享逻辑 (generateUnifiedDiff + detectDiffLineType) 来自 @codepilot/shared
// - SolidJS DOM 渲染 (div/pre/span), 非 OpenTUI 终端元素
// - 折叠/展开 (默认展开, maxLines 截断)
// - CSS 类名着色 (diff-line--added/removed/hunk/file-header/context)
//
// Task 4.2: 共享类型 + 工具函数 (DiffViewerProps / LINE_PREFIX /
// createDiffViewerController / DiffViewerController / DIFF_MAX_LINES) 统一从
// @codepilot/shared 导入。本地保留 LINE_CLASS (CSS 类名) + DiffLineRender (无 color)。
//
// tui 保留自己的终端版 DiffViewer (使用 <box>/<text>), 共享 @codepilot/shared 中的纯逻辑。

import { createSignal, For, Show, createMemo, type Component } from 'solid-js';
import {
  generateUnifiedDiff,
  detectDiffLineType,
  DEFAULT_DIFF_MAX_LINES,
  type DiffLineType,
  type DiffViewerProps,
  type DiffViewerController,
  createDiffViewerController,
  DIFF_MAX_LINES,
  LINE_PREFIX,
} from '@codepilot/shared';

// 重新导出共享符号 (向后兼容 desktop shared/diff/index.ts 现有 re-export)
export {
  DIFF_MAX_LINES,
  LINE_PREFIX,
  createDiffViewerController,
  type DiffViewerProps,
  type DiffViewerController,
};

// ---------------------------------------------------------------------------
// Desktop 本地渲染常量 (不共享, CSS 类名)
// ---------------------------------------------------------------------------

/** Diff 行类型 → CSS 类名。 */
const LINE_CLASS: Record<DiffLineType, string> = {
  added: 'diff-line--added',
  removed: 'diff-line--removed',
  hunk: 'diff-line--hunk',
  fileHeader: 'diff-line--file-header',
  context: 'diff-line--context',
};

// ---------------------------------------------------------------------------
// Desktop 本地 DiffLineRender (无 color 字段, 与 TUI 不同)
// ---------------------------------------------------------------------------

/** 渲染数据: 每行含类型 + 前缀 + 文本 (Desktop DOM 版, 无 color)。 */
export interface DiffLineRender {
  readonly type: DiffLineType;
  readonly text: string;
  readonly prefix: string;
}

// ---------------------------------------------------------------------------
// DiffViewer 组件 (DOM 版)
// ---------------------------------------------------------------------------

export const DiffViewer: Component<DiffViewerProps> = (props) => {
  const [expanded, setExpanded] = createSignal(true);

  const diffLines = createMemo(() => generateUnifiedDiff(props.oldText, props.newText));
  const renderLines = createMemo<ReadonlyArray<DiffLineRender>>(() => {
    const lines = diffLines();
    return lines.map((line) => {
      const type = detectDiffLineType(line);
      return {
        type,
        text: line,
        prefix: LINE_PREFIX[type] ?? '',
      };
    });
  });

  const visibleLines = createMemo(() => {
    const max = props.maxLines ?? DEFAULT_DIFF_MAX_LINES;
    return renderLines().slice(0, max);
  });

  const omittedCount = createMemo(() => {
    const max = props.maxLines ?? DEFAULT_DIFF_MAX_LINES;
    return Math.max(0, renderLines().length - max);
  });

  const hasDiff = createMemo(() => diffLines().length > 0);

  return (
    <Show when={hasDiff()}>
      <div class="diff-viewer">
        <div class="diff-viewer__header">
          <div class="diff-viewer__title">{props.title ?? 'Diff'}</div>
          <button
            type="button"
            class="diff-viewer__toggle"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded()}
          >
            {expanded() ? '[折叠]' : '[展开]'}
          </button>
        </div>
        <Show when={expanded()}>
          <div class="diff-viewer__body">
            <For each={visibleLines()}>
              {(line) => (
                <pre class={`diff-line ${LINE_CLASS[line.type] ?? ''}`}>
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
  );
};
