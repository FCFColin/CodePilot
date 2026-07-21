// __test_utils__.ts — TUI 测试公共辅助
// 重新导出 store/keymap 的工厂, 让 plugin 测试可在统一路径引用

export { createTuiState, createDialogState } from './store';
export { createKeymapState } from './keymap/state';

import { createKeymapState } from './keymap/state';

/**
 * 测试用 keymap: 不带初始 palette commands, 让测试自己控制命令集
 * (避免与 PALETTE_COMMANDS 冲突, 影响计数断言)
 */
export function createKeymapStateForTest(): ReturnType<typeof createKeymapState> {
  return createKeymapState([]);
}
