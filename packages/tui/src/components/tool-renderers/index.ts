// tool-renderers/index.ts — 工具渲染器注册表
//
// Task 7.1: 将 ToolCallView.tsx 中按 toolCall.name 分发的大型 switch (CC=63)
// 替换为注册表查询，将 CC 降至 ≤20。
//
// 注册表设计:
// - keys: 工具名 (小写)，兼容多种命名约定 (camelCase / snake_case / 别名)
// - values: ToolRenderer 实例 (dotColor + brief)
// - 未知名 fallback 到 defaultRenderer
//
// 新增工具时:
//   1. 在本目录新建 <tool>.ts 导出 ToolRenderer
//   2. 在下方 renderers 对象注册所有别名 → 渲染器映射
//   3. 在 __tests__/tool-renderers.test.ts 补充测试

import type { ToolRenderer } from './types';
import { readRenderer } from './read';
import { writeRenderer } from './write';
import { editRenderer } from './edit';
import { multiEditRenderer } from './multi-edit';
import { bashRenderer } from './bash';
import { grepRenderer } from './grep';
import { globRenderer } from './glob';
import { listFilesRenderer } from './list-files';
import { fetchRenderer } from './fetch';
import { webSearchRenderer } from './web-search';
import { todoRenderer } from './todo';
import { subagentRenderer } from './subagent';
import { defaultRenderer } from './default';

export type { ToolCall, ToolRenderer } from './types';

/**
 * 工具名 → 渲染器映射表。
 *
 * Key 一律小写 (查询时也小写化)，兼容:
 * - camelCase: read / write / edit / bash / grep / glob / fetch
 * - snake_case: read_file / write_file / create_file / edit_file / multi_edit / web_fetch / web_search / web_browser / search_code / power_shell / list_files
 * - 别名: replace / multiedit / shell / ls
 */
const renderers: Record<string, ToolRenderer> = {
  // Read 类
  read: readRenderer,
  read_file: readRenderer,

  // Write 类
  write: writeRenderer,
  write_file: writeRenderer,
  create_file: writeRenderer,

  // Edit 类 (单次替换)
  edit: editRenderer,
  edit_file: editRenderer,
  replace: editRenderer,

  // Multi-edit 类 (多次替换)
  multi_edit: multiEditRenderer,
  multiedit: multiEditRenderer,

  // Bash / Shell 类
  bash: bashRenderer,
  shell: bashRenderer,
  power_shell: bashRenderer,

  // Grep / 搜索类
  grep: grepRenderer,
  search_code: grepRenderer,

  // Glob 类
  glob: globRenderer,

  // 列目录类
  list_files: listFilesRenderer,
  ls: listFilesRenderer,

  // 网络抓取类
  fetch: fetchRenderer,
  web_fetch: fetchRenderer,

  // 网络搜索类
  web_search: webSearchRenderer,
  web_browser: webSearchRenderer,

  // Todo 类
  todo: todoRenderer,

  // Subagent 类
  subagent: subagentRenderer,
};

/**
 * 按工具名查询渲染器，未知名返回 defaultRenderer。
 *
 * 大小写不敏感 (内部统一小写化查询)。
 */
export function getRenderer(name: string): ToolRenderer {
  return renderers[name.toLowerCase()] ?? defaultRenderer;
}

export { defaultRenderer };
