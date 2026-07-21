// diff/DiffViewer.tsx — 跨端共享的 DiffViewer 类型 + 工具函数 (Task 4.2)
//
// 设计原则 (D3 选项 A 保守抽取):
// - 仅抽取两端完全相同的类型 / 常量 / 纯函数
// - 不抽取渲染原语 (TUI 用 OpenTUI <text>/<box>, Desktop 用 DOM <div>/<pre>)
// - 不抽取 LINE_COLOR (TUI 颜色字符串) / LINE_CLASS (Desktop CSS 类名)
// - 不抽取 DiffLineRender (TUI 含 color 字段, Desktop 不含 → 字段不同)
//
// 共享内容:
// - DiffViewerProps 接口 (两端完全相同)
// - LINE_PREFIX 常量 (两端完全相同)
// - createDiffViewerController 工厂函数 (依赖 shared 的 generateUnifiedDiff + detectDiffLineType)
// - DiffViewerController 类型
// - DIFF_MAX_LINES 别名 (向后兼容两端现有导出)
//
// 渲染层 (TUI/Desktop 各自保留):
// - TUI: OpenTUI <text>/<box> + LINE_COLOR + 扩展 DiffLineRender (含 color)
// - Desktop: SolidJS DOM <div>/<pre> + LINE_CLASS + 基础 DiffLineRender (无 color)

import {
  generateUnifiedDiff,
  detectDiffLineType,
  DEFAULT_DIFF_MAX_LINES,
  type DiffLineType,
} from './hunk-based';

// ---------------------------------------------------------------------------
// 常量 (向后兼容两端现有导出)
// ---------------------------------------------------------------------------

/** Diff 最大显示行数别名 (与 DEFAULT_DIFF_MAX_LINES 同值, 向后兼容两端导出)。 */
export const DIFF_MAX_LINES = DEFAULT_DIFF_MAX_LINES;

// ---------------------------------------------------------------------------
// DiffViewerProps (两端完全相同)
// ---------------------------------------------------------------------------

/** DiffViewer 组件 props (TUI 与 Desktop 共用)。 */
export interface DiffViewerProps {
  /** 原始文本。 */
  readonly oldText: string;
  /** 新文本。 */
  readonly newText: string;
  /** 最大显示行数 (默认 50)。 */
  readonly maxLines?: number;
  /** 标题 (默认 "Diff")。 */
  readonly title?: string;
}

// ---------------------------------------------------------------------------
// LINE_PREFIX (两端完全相同)
// ---------------------------------------------------------------------------

/** Diff 行类型 → 行首前缀 (TUI 与 Desktop 一致)。 */
export const LINE_PREFIX: Readonly<Record<DiffLineType, string>> = {
  added: '+ ',
  removed: '- ',
  hunk: '',
  fileHeader: '',
  context: '  ',
};

// ---------------------------------------------------------------------------
// createDiffViewerController (两端完全相同, 依赖 shared 的 LCS generateUnifiedDiff)
// ---------------------------------------------------------------------------

/**
 * 创建 DiffViewer 控制器 (用于测试, 不依赖 SolidJS mount)。
 *
 * 内部调用 shared 的 `generateUnifiedDiff` (LCS 算法) + `detectDiffLineType`。
 */
export function createDiffViewerController(oldText: string, newText: string) {
  const lines = generateUnifiedDiff(oldText, newText);
  return {
    lines,
    hasDiff: lines.length > 0,
    lineCount: lines.length,
    lineAt: (i: number) => lines[i],
    typeAt: (i: number) => detectDiffLineType(lines[i] ?? ''),
  };
}

/** DiffViewer 控制器类型 (TUI 与 Desktop 共用)。 */
export type DiffViewerController = ReturnType<typeof createDiffViewerController>;
