// @codepilot/shared — TUI 与 Desktop 共享的会话 UI 类型与工具函数。
//
// 提取自原 packages/tui/src/shared/ 与 packages/desktop/src/shared/ 中
// 完全重复的 4 个文件（stream/types/props/utils）+ 统一的基础类型（ui-types）。
//
// diff 逻辑现已统一收归 ./diff：unified diff 字符串生成由 hunk-based 的
// generateUnifiedDiff 提供；simple-lcs 的 computeDiff 提供结构化 diff 数据
// （含 additions/deletions 计数）。tui 与 desktop 均从此处导入。

export * from './ui-types';
export * from './types';
export * from './props';
export * from './utils';
export * from './stream';
export * from './diff';
// Task P1-9: 跨端共享的图像处理纯函数与类型（validation / resizer / store / types）
export * as image from './image';
// Task 4.4: 跨端共享的命令面板类型 + filter/score/sort 纯函数（不含渲染原语）
export * from './ui/CommandPalette';
// Task 4.1: 跨端共享的 Markdown 类型与纯函数（TUI 自研解析器 + Desktop tokensToHtml/escapeHtml）
// 渲染组件本身保留在 tui/desktop 各自包 (D3 选项 A 保守抽取)
export * from './markdown/MarkdownRenderer';
