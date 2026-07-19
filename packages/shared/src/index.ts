// @codepilot/shared — TUI 与 Desktop 共享的会话 UI 类型与工具函数。
//
// 提取自原 packages/tui/src/shared/ 与 packages/desktop/src/shared/ 中
// 完全重复的 4 个文件（stream/types/props/utils）+ 统一的基础类型（ui-types）。
//
// diff 逻辑现已统一收归 ./diff：unified diff 字符串生成由 hunk-based 的
// generateUnifiedDiff 提供；simple-lcs 的 computeDiff 提供结构化 diff 数据
// （含 additions/deletions 计数）。tui 与 desktop 均从此处导入。

export * from "./ui-types"
export * from "./types"
export * from "./props"
export * from "./utils"
export * from "./stream"
export * from "./diff"
// Task P1-9: 跨端共享的图像处理纯函数与类型（validation / resizer / store / types）
export * as image from "./image"
