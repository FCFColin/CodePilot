// components/DiffViewer.tsx - Diff 展示组件 (TUI 终端版)
// 设计:
// - 共享类型 + 工具函数 (DiffViewerProps / LINE_PREFIX / createDiffViewerController /
//   DiffViewerController / DIFF_MAX_LINES / generateUnifiedDiff / detectDiffLineType)
//   统一从 @codepilot/shared 导入 (Task 4.2)
// - SolidJS <text> 渲染着色 diff (绿增 / 红删 / 青 hunk / 黄文件头)
// - 折叠/展开 (默认展开, maxLines 截断)
// - 本地保留: LINE_COLOR (OpenTUI 颜色字符串) + 扩展 DiffLineRender (含 color 字段)

import { createSignal, For, Show, createMemo, type Accessor } from 'solid-js';
import { useTheme } from './context';
import {
  generateUnifiedDiff,
  detectDiffLineType,
  type DiffLineType,
  type DiffViewerProps,
  type DiffViewerController,
  createDiffViewerController,
  DIFF_MAX_LINES,
  LINE_PREFIX,
} from '@codepilot/shared';

// 重新导出共享符号 (向后兼容 TUI components/index.ts 现有 re-export)
export {
  DIFF_MAX_LINES,
  LINE_PREFIX,
  createDiffViewerController,
  type DiffViewerProps,
  type DiffViewerController,
};

// ---------------------------------------------------------------------------
// TUI 本地 DiffLineRender (扩展 shared 基础结构, 增加 color 字段)
// ---------------------------------------------------------------------------

/** 渲染数据: 每行含类型 + 前缀 + 文本 + OpenTUI 颜色 (TUI 特有)。 */
export interface DiffLineRender {
  readonly type: DiffLineType;
  readonly text: string;
  readonly color: string;
  readonly prefix: string;
}

// ---------------------------------------------------------------------------
// DiffViewer 组件 (OpenTUI 终端版)
// ---------------------------------------------------------------------------

export function DiffViewer(props: DiffViewerProps) {
  const [expanded, setExpanded] = createSignal(true);
  const theme = useTheme();

  const getLineColor = (type: DiffLineType): string => {
    switch (type) {
      case 'added':
        return theme.colors().diffAdded;
      case 'removed':
        return theme.colors().diffRemoved;
      case 'hunk':
        return theme.colors().primary;
      case 'fileHeader':
        return theme.colors().warning;
      case 'context':
      default:
        return theme.colors().text;
    }
  };

  const diffLines = createMemo(() => generateUnifiedDiff(props.oldText, props.newText));
  const renderLines = createMemo<ReadonlyArray<DiffLineRender>>(() => {
    const lines = diffLines();
    return lines.map((line) => {
      const type = detectDiffLineType(line);
      return {
        type,
        text: line,
        color: getLineColor(type),
        prefix: LINE_PREFIX[type] ?? '',
      };
    });
  });

  const visibleLines = createMemo(() => {
    const max = props.maxLines ?? DIFF_MAX_LINES;
    return renderLines().slice(0, max);
  });

  const omittedCount = createMemo(() => {
    const max = props.maxLines ?? DIFF_MAX_LINES;
    return Math.max(0, renderLines().length - max);
  });

  const hasDiff = createMemo(() => diffLines().length > 0);

  return (
    <Show when={hasDiff()}>
      <box flexDirection="column" borderStyle="single" borderColor={theme.colors().border} paddingX={1}>
        <box flexDirection="row">
          <text fg={theme.colors().primary}>{props.title ?? 'Diff'}</text>
          <text fg={theme.colors().textMuted} onMouseDown={() => setExpanded((v) => !v)}>
            {' '}
            {expanded() ? '[折叠]' : '[展开]'}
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
            <text fg={theme.colors().textMuted}>... [{omittedCount()} more lines omitted]</text>
          </Show>
        </Show>
      </box>
    </Show>
  );
}

export type { Accessor };
