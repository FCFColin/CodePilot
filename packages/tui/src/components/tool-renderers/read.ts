// tool-renderers/read.ts — Read / read_file 工具渲染器
import type { ToolRenderer } from './types';
import { truncatePath, pickPath, countResultLines } from './shared';

export const readRenderer: ToolRenderer = {
  dotColor: (colors) => colors.text,
  brief: (call) => {
    const path = pickPath(call.args);
    const lineCount = countResultLines(call.result);
    return path
      ? `Read ${truncatePath(path)}`
      : lineCount > 0
        ? `Read 1 file (${lineCount} lines)`
        : 'Read 1 file';
  },
};
