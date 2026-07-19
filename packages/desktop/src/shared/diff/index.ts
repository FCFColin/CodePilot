/**
 * diff 模块 — Diff 查看器共享逻辑 + DOM 组件。
 *
 * 导出:
 * - logic: generateUnifiedDiff, detectDiffLineType, DEFAULT_DIFF_MAX_LINES (纯函数, 无渲染依赖)
 *   现统一从 @codepilot/shared (hunk-based 策略) 导入
 * - component: DiffViewer (DOM 版, 供 desktop 使用)
 * - controller: createDiffViewerController (测试用, 无 SolidJS mount 依赖)
 *
 * tui 的终端版 DiffViewer 从此模块导入 logic, 保留自己的 OpenTUI 渲染层。
 */
export {
  generateUnifiedDiff,
  detectDiffLineType,
  classifyDiffLine,
  DEFAULT_DIFF_MAX_LINES,
  type DiffLineType,
  type DiffLine,
} from "@codepilot/shared"

export {
  DiffViewer,
  DIFF_MAX_LINES,
  createDiffViewerController,
  type DiffViewerProps,
  type DiffViewerController,
  type DiffLineRender,
} from "./DiffViewer"
