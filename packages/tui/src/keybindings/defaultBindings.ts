// @codepilot/tui — keybindings 默认绑定 (Task 28 / P1-1 基础版)
//
// 内置默认 bindings, 覆盖 spec 要求的 10 个常用快捷键 + 几个补充:
// - Ctrl+C 退出 / Ctrl+P 命令面板 / Ctrl+S 保存 / Ctrl+Z 撤销 / Ctrl+/ 切换注释
// - Esc 取消 / Enter 确认 / Up/Down 导航 / Tab 下一项 / Shift+Tab 上一项
// - 补充: Ctrl+N 新建会话 / Ctrl+L 清屏 / Ctrl+F 查找 / Ctrl+Shift+P 命令面板 (备选)
//
// 命令名与现有 keymap/commands.ts 的 PALETTE_COMMANDS 保持一致, 便于 Task 29 改造时迁移.
// 键序列采用小写格式 (与 keymap/keybindings.ts 风格一致).

import type { KeyBinding } from './schema';

/**
 * 内置默认 keybindings.
 *
 * 设计原则:
 * - 与现有 keymap/DEFAULT_KEYBINDINGS 命令名对齐 (便于 Task 29 迁移)
 * - 新增 when 字段示例: editorFocus / inputFocus / dialogFocus
 * - 不包含 leader 键 (留待 P1-4 mode-stack 实现)
 */
export const DEFAULT_BINDINGS: ReadonlyArray<KeyBinding> = [
  // ---- spec 明确要求的 10 个常用快捷键 ----
  { key: 'ctrl+c', command: 'app.exit', when: 'baseFocus' },
  { key: 'ctrl+p', command: 'command.palette.show', when: 'baseFocus' },
  { key: 'ctrl+s', command: 'session.save', when: 'baseFocus' },
  { key: 'ctrl+z', command: 'input.undo', when: 'inputFocus' },
  { key: 'ctrl+/', command: 'editor.action.comment', when: 'editorFocus' },
  { key: 'escape', command: 'app.cancel', when: 'dialogFocus' },
  { key: 'enter', command: 'input.submit', when: 'inputFocus' },
  { key: 'up', command: 'input.move.up', when: 'inputFocus' },
  { key: 'down', command: 'input.move.down', when: 'inputFocus' },
  { key: 'tab', command: 'input.next', when: 'inputFocus' },
  { key: 'shift+tab', command: 'input.previous', when: 'inputFocus' },

  // ---- 补充常用快捷键 (与 keymap/DEFAULT_KEYBINDINGS 对齐) ----
  { key: 'ctrl+n', command: 'session.new', when: 'baseFocus' },
  { key: 'ctrl+l', command: 'app.clear', when: 'baseFocus' },
  { key: 'ctrl+f', command: 'find.show', when: 'baseFocus' },
  { key: 'ctrl+shift+p', command: 'command.palette.show', when: 'baseFocus' },
];
