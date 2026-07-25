// tool-renderers/todo.ts — Todo 工具渲染器
import type { ToolRenderer } from './types';

export const todoRenderer: ToolRenderer = {
  dotColor: (colors) => colors.textMuted,
  brief: (call) => {
    try {
      const todos = JSON.parse(call.result ?? '') as Array<{ status: string }>;
      const done = todos.filter((t) => t.status === 'completed').length;
      return `Todo (${done}/${todos.length} done)`;
    } catch {
      return 'Todo updated';
    }
  },
};
