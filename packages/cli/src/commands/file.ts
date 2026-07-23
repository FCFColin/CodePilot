// packages/cli/src/commands/file.ts
// 文件 / 目录 / IDE 集成类命令: /files /add-dir /hooks /ide
//
// P2-04: /hooks — 查看/管理钩子（通过 HookService）
// P2-05: /files /add-dir /ide — 文件列表 / 添加目录 / IDE 集成
//
// 从原单文件拆分（Task 6.4）：
// - file-helpers.ts:    共享辅助（openInEditor / launchIDE / listWorkspaceFiles / detectIDE）
// - file-files-cmd.ts:  /files + /add-dir
// - file-hooks-cmd.ts:  /hooks
// - file-ide-cmd.ts:    /ide
// 本文件仅聚合 fileCommands 数组，保持公共 API 不变。

import type { SlashCommand } from './types';
import { filesCommand, addDirCommand } from './file-files-cmd';
import { hooksCommand } from './file-hooks-cmd';
import { ideCommand } from './file-ide-cmd';

// re-export openInEditor（保持 config.ts 的 `import { openInEditor } from './file'` 有效）
export { openInEditor } from './file-helpers';

// ============================================================================
// 命令聚合（顺序: /files, /add-dir, /hooks, /ide — 与原文件一致）
// ============================================================================

export const fileCommands: readonly SlashCommand[] = [
  filesCommand,
  addDirCommand,
  hooksCommand,
  ideCommand,
];
