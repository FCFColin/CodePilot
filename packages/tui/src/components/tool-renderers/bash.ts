// tool-renderers/bash.ts — Bash / shell / power_shell 工具渲染器
import type { ToolRenderer } from './types';
import { truncateMid } from './shared';

export const bashRenderer: ToolRenderer = {
  dotColor: (colors) => colors.primary,
  brief: (call) => {
    const cmd = String(call.args.command ?? call.args.cmd ?? '');
    return `Ran ${truncateMid(cmd, 60)}`;
  },
};
