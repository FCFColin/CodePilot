// tool-renderers/default.ts — 兜底渲染器 (未知工具名)
//
// 对应原 briefToolDescription 的 default 分支:
// - 若首个 args 值为字符串，显示 "<ToolName> <截断的首个参数>"
// - 否则仅显示工具名
import type { ToolRenderer } from './types';
import { truncateMid } from './shared';

export const defaultRenderer: ToolRenderer = {
  dotColor: (colors) => colors.textMuted,
  brief: (call) => {
    const firstArg = Object.values(call.args ?? {})[0];
    if (typeof firstArg === 'string') return `${call.name} ${truncateMid(firstArg, 50)}`;
    return call.name;
  },
};
