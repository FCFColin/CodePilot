// tool-renderers/fetch.ts — fetch / web_fetch 工具渲染器
import type { ToolRenderer } from './types';
import { truncateMid } from './shared';

export const fetchRenderer: ToolRenderer = {
  dotColor: (colors) => colors.warning,
  brief: (call) => {
    const url = String(call.args.url ?? '');
    return `Fetched ${truncateMid(url, 50)}`;
  },
};
