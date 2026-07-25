// tool-renderers/subagent.ts — Subagent 工具渲染器
import type { ToolRenderer } from './types';
import { truncateMid } from './shared';

export const subagentRenderer: ToolRenderer = {
  dotColor: (colors) => colors.textMuted,
  brief: (call) => {
    const task = String(call.args.task ?? call.args.prompt ?? '');
    return `Subagent: ${truncateMid(task, 50)}`;
  },
};
