/**
 * diff 模块 — Diff 查看器共享逻辑 + DOM 组件。
 *
 * Task 4.2 后的导出划分:
 * - logic (来自 @codepilot/shared, 纯函数, 无渲染依赖):
 *   generateUnifiedDiff, detectDiffLineType, classifyDiffLine,
 *   DEFAULT_DIFF_MAX_LINES, DiffLineType, DiffLine
 * - viewer 共享类型 + 工具函数 (来自 @codepilot/shared, Task 4.2 抽取):
 *   DiffViewerProps, DiffViewerController, createDiffViewerController,
 *   DIFF_MAX_LINES, LINE_PREFIX
 * - component (来自 ./DiffViewer, Desktop DOM 版):
 *   DiffViewer, DiffLineRender
 *
 * tui 的终端版 DiffViewer 从 @codepilot/shared 直接导入 logic + 共享类型,
 * 保留自己的 OpenTUI 渲染层 (LINE_COLOR + 含 color 的 DiffLineRender)。
 */
export {
  generateUnifiedDiff,
  detectDiffLineType,
  classifyDiffLine,
  DEFAULT_DIFF_MAX_LINES,
  type DiffLineType,
  type DiffLine,
  // Task 4.2: 共享 DiffViewer 类型 + 工具函数
  DIFF_MAX_LINES,
  LINE_PREFIX,
  createDiffViewerController,
  type DiffViewerProps,
  type DiffViewerController,
} from '@codepilot/shared';

export { DiffViewer, type DiffLineRender } from './DiffViewer';
