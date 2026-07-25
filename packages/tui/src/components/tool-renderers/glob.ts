// tool-renderers/glob.ts — Glob 工具渲染器
import type { ToolRenderer } from './types';
import { truncateMid, countResultLines } from './shared';

export const globRenderer: ToolRenderer = {
  dotColor: (colors) => colors.secondary,
  brief: (call) => {
    const pattern = String(call.args.pattern ?? '');
    const files = countResultLines(call.result);
    return `Globbed ${truncateMid(pattern, 30)} (${files} files)`;
  },
};
