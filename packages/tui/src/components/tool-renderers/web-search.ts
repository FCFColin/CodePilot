// tool-renderers/web-search.ts — web_search / web_browser 工具渲染器
import type { ToolRenderer } from './types';
import { truncateMid } from './shared';

export const webSearchRenderer: ToolRenderer = {
  dotColor: (colors) => colors.warning,
  brief: (call) => {
    const query = String(call.args.query ?? call.args.url ?? '');
    return `Searched ${truncateMid(query, 50)}`;
  },
};
