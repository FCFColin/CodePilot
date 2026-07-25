// tool-renderers/grep.ts — Grep / search_code 工具渲染器
import type { ToolRenderer } from './types';
import { truncateMid, countResultLines } from './shared';

export const grepRenderer: ToolRenderer = {
  dotColor: (colors) => colors.secondary,
  brief: (call) => {
    const pattern = String(call.args.pattern ?? call.args.query ?? '');
    const matches = countResultLines(call.result);
    return `Searched for ${truncateMid(pattern, 30)} (${matches} matches)`;
  },
};
