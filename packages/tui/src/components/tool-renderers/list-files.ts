// tool-renderers/list-files.ts — list_files / ls 工具渲染器
import type { ToolRenderer } from './types';
import { truncatePath, countResultLines } from './shared';

export const listFilesRenderer: ToolRenderer = {
  dotColor: (colors) => colors.textMuted,
  brief: (call) => {
    const path = String(call.args.path ?? call.args.directory ?? '.');
    const items = countResultLines(call.result);
    return `Listed ${truncatePath(path)} (${items} items)`;
  },
};
