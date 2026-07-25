// tool-renderers/edit.ts — Edit / edit_file / replace 工具渲染器
import type { ToolRenderer } from './types';
import { truncatePath, pickPath } from './shared';

export const editRenderer: ToolRenderer = {
  dotColor: (colors) => colors.text,
  brief: (call) => {
    const path = pickPath(call.args);
    return path ? `Edited ${truncatePath(path)}` : 'Edited file';
  },
};
