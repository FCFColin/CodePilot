// @codepilot/tui — keymap mode stack (P1-4 基础版) — 模块入口
//
// 范围（基础版，不追求完整 mode stack）：
// - ModeStackService：mode 栈管理（current / push / pop / reset / stack）
// - LeaderKeyService：leader key 状态机 + 订阅接口（acceptKey / cancel / subscribe）
// - WhichKeyService：候选 bindings 查询（registerProvider / getEntries）
// - CommandPaletteService：palette 显示状态 + 命令注册 + 模糊过滤 + 派发
//
// 从原单文件拆分（Task 6.4）：
// - mode-stack-types.ts:    常量、类型、错误、Service Tag 定义（公共契约）
// - mode-stack-internal.ts: 内部辅助函数（模糊匹配 / 键序列比较）
// - mode-stack-live.ts:     4 个 Service Live 工厂 + 组合 Layer
// 本文件 re-export 全部公共 API，并保留 parseLeaderBinding 工具函数。

export * from './mode-stack-types';
export * from './mode-stack-live';

import { LEADER_KEY_TOKEN } from './mode-stack-types';

// ============================================================================
// 工具函数：解析 "leader>h>s" 形式的键序列
// ============================================================================

/**
 * 解析 "leader>h" / "leader>h>s" 形式的键序列为按键数组（去除 leader token）。
 *
 * 用于将 DEFAULT_KEYBINDINGS 中 "leader>h" 这种字符串转换为
 * LeaderBinding.keys = ["h"]。
 *
 * 非法输入（不以 leader 开头）返回空数组。
 */
export function parseLeaderBinding(keysStr: string): ReadonlyArray<string> {
  if (typeof keysStr !== 'string' || keysStr.length === 0) return [];
  const segments = keysStr.split('>').map((s) => s.trim());
  if (segments.length === 0) return [];
  if (segments[0] !== LEADER_KEY_TOKEN) return [];
  return segments.slice(1).filter((s) => s.length > 0);
}
