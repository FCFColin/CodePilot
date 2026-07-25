// tool-renderers/types.ts — 工具渲染器注册表的类型定义
//
// Task 7.1: 将 ToolCallView.tsx 中按 toolCall.name 分发的大型 switch (CC=63)
// 拆分为独立渲染器文件 + 注册表查询，将 CC 降至 ≤20。
//
// 设计说明:
// - ToolCall 类型从 ToolCallView.tsx 迁移至此 (单一事实来源)
// - ToolView.tsx 通过 re-export 保持向后兼容 (现有 import 路径不变)
// - ToolRenderer 为对象接口 (dotColor + brief)，非 Solid 组件
//   原因: ToolCallView 折叠态只需「圆点颜色 + 简短描述」两个字符串，
//   展开态的 per-tool UI 由 PerToolViews.tsx 独立处理，不在此注册表职责内。

import type { ThemeColors } from '../../store';

/** 单条工具调用数据 (从 ToolCallView.tsx 迁移至此作为单一事实来源) */
export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly result?: string;
  readonly success?: boolean;
  readonly status: 'pending' | 'running' | 'completed' | 'failed';
}

/**
 * 工具渲染器接口 — 每个工具名对应一个渲染器实例。
 *
 * - `dotColor`: 返回折叠态圆点 ● 的颜色 (基于 theme colors)
 * - `brief`: 返回折叠态简短描述文本 (例: "Read src/foo.ts", "Ran npm test")
 *
 * 渲染器应为纯函数对象，无副作用，不依赖 Solid 响应式原语。
 */
export interface ToolRenderer {
  readonly dotColor: (colors: ThemeColors) => string;
  readonly brief: (call: ToolCall) => string;
}
