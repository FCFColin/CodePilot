// tool-renderers/multi-edit.ts — multi_edit / multiedit 工具渲染器
import type { ToolRenderer } from './types';
import { truncatePath, pickPath } from './shared';

export const multiEditRenderer: ToolRenderer = {
  dotColor: (colors) => colors.text,
  brief: (call) => {
    const path = pickPath(call.args);
    const edits = Array.isArray(call.args.edits) ? call.args.edits.length : 0;
    return edits > 0
      ? `Edited ${truncatePath(path)} (${edits} edits)`
      : `Edited ${truncatePath(path)}`;
  },
};
