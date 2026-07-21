// @codepilot/tui — keymap 模块入口
export * from './commands';
export * from './state';
export * from './keybindings';
// Task 29 / P1-1: 适配层 — 桥接 keybindings/ (Task 28) 与现有 keymap 系统
export * from './bindings-adapter';

import { PALETTE_COMMANDS, INPUT_COMMANDS, type Command } from './commands';

export function getCommandCount(): { palette: number; input: number; total: number } {
  return {
    palette: PALETTE_COMMANDS.length,
    input: INPUT_COMMANDS.length,
    total: PALETTE_COMMANDS.length + INPUT_COMMANDS.length,
  };
}

export function filterByNamespace(
  commands: ReadonlyArray<Command>,
  namespace: string,
): ReadonlyArray<Command> {
  return commands.filter((c) => (c.namespace ?? 'palette') === namespace);
}

export function findBySlashName(
  commands: ReadonlyArray<Command>,
  slashName: string,
): Command | undefined {
  const trimmed = slashName.replace(/^\//, '');
  return commands.find((c) => c.slashName === trimmed || (c.slashAliases ?? []).includes(trimmed));
}
