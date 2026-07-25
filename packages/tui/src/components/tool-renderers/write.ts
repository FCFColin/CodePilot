// tool-renderers/write.ts — Write / write_file / create_file 工具渲染器
import type { ToolRenderer } from './types';
import { truncatePath, pickPath } from './shared';

export const writeRenderer: ToolRenderer = {
  dotColor: (colors) => colors.text,
  brief: (call) => {
    const path = pickPath(call.args);
    return path ? `Wrote ${truncatePath(path)}` : 'Wrote file';
  },
};
