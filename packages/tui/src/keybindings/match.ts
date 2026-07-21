// @codepilot/tui — keybindings 匹配 (Task 28 / P1-1 基础版)
//
// 设计:
// - matchBinding(key, context, bindings?) 按 when 条件过滤 bindings, 返回首个匹配
// - 支持 when 表达式基础语法: "key" / "key=value" / "a && b"
// - 键序列规范化 (小写 + 去空格), 与 keymap/normalizeKeys 风格一致
//
// when 表达式语法 (基础版, 不支持 OR / 括号):
// - "editorFocus"              → context.editorFocus === true
// - "mode=input"               → String(context.mode) === "input"
// - "editorFocus && mode=input" → 两个条件均满足
// - undefined / ""             → 总是匹配 (无上下文约束)

import { Effect } from 'effect';
import { DEFAULT_BINDINGS } from './defaultBindings';
import type { KeyBinding } from './schema';

// ============================================================================
// KeyBindingContext — 匹配上下文
// ============================================================================

/**
 * Keybinding 匹配上下文.
 *
 * 字段含义:
 * - mode:        当前 keymap 模式 (如 "base" / "input" / "dialog")
 * - editorFocus: 编辑器是否聚焦
 * - inputFocus:  输入框是否聚焦
 * - dialogFocus: 对话框是否聚焦
 * - baseFocus:   基础模式是否聚焦 (非 input/dialog)
 *
 * 支持索引签名扩展 (调用方可注入自定义上下文字段, 如 autocompleteVisible).
 */
export interface KeyBindingContext {
  readonly mode?: string;
  readonly editorFocus?: boolean;
  readonly inputFocus?: boolean;
  readonly dialogFocus?: boolean;
  readonly baseFocus?: boolean;
  readonly [key: string]: unknown;
}

// ============================================================================
// 键序列规范化
// ============================================================================

/**
 * 规范化键序列: 转小写 + 去除 + / > 两侧空格 + 去首尾空格.
 *
 * 与 keymap/normalizeKeys 风格一致:
 * - "Ctrl+C" → "ctrl+c"
 * - "Ctrl + Shift + P" → "ctrl+shift+p"
 * - "leader > q" → "leader>q"
 */
export function normalizeKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/\s*>\s*/g, '>')
    .replace(/\s*\+\s*/g, '+')
    .trim();
}

// ============================================================================
// when 表达式求值
// ============================================================================

/**
 * 求值单个 when 条件片段.
 *
 * 支持格式:
 * - "key"        → context[key] === true
 * - "key=value"  → String(context[key]) === value
 * - "!key"       → context[key] !== true (基础取反)
 * - "key!=value" → String(context[key]) !== value
 *
 * @returns true 表示条件满足
 */
function evalCondition(expr: string, context: KeyBindingContext): boolean {
  const trimmed = expr.trim();
  if (trimmed.length === 0) return true;

  // 取反: !key 或 key!=value
  if (trimmed.startsWith('!')) {
    const rest = trimmed.slice(1);
    const eqIdx = rest.indexOf('!=');
    if (eqIdx >= 0) {
      const k = rest.slice(0, eqIdx).trim();
      const v = rest.slice(eqIdx + 2).trim();
      return String(context[k] ?? '').trim() !== v;
    }
    return context[rest.trim()] !== true;
  }

  // 等值: key=value
  const eqIdx = trimmed.indexOf('!=');
  if (eqIdx >= 0) {
    const k = trimmed.slice(0, eqIdx).trim();
    const v = trimmed.slice(eqIdx + 2).trim();
    return String(context[k] ?? '').trim() !== v;
  }
  const assignIdx = trimmed.indexOf('=');
  if (assignIdx >= 0) {
    const k = trimmed.slice(0, assignIdx).trim();
    const v = trimmed.slice(assignIdx + 1).trim();
    return String(context[k] ?? '').trim() === v;
  }

  // 布尔: key (要求 === true)
  return context[trimmed] === true;
}

/**
 * 求值完整 when 表达式 (支持 && 分割).
 *
 * 不支持 OR / 括号 (基础版). 复杂表达式请扩展此函数.
 *
 * @param whenExpr - when 表达式字符串 (如 "editorFocus && mode=input")
 * @param context  - 当前上下文
 * @returns true 表示表达式求值为真
 */
export function evalWhen(whenExpr: string | undefined, context: KeyBindingContext): boolean {
  if (whenExpr === undefined || whenExpr.trim().length === 0) return true;
  const parts = whenExpr.split('&&');
  for (const part of parts) {
    if (!evalCondition(part, context)) return false;
  }
  return true;
}

// ============================================================================
// matchBinding — 主匹配函数
// ============================================================================

/**
 * 按当前按键 + 上下文匹配 keybinding.
 *
 * 行为:
 * - 规范化输入 key (小写 + 去空格)
 * - 遍历 bindings, 跳过 key 不匹配或 when 不满足的项
 * - 返回首个匹配的 KeyBinding; 无匹配返回 undefined
 *
 * @param key      - 用户按键序列 (如 "Ctrl+C" / "ctrl+c" / "leader>q")
 * @param context  - 当前上下文 (用于 when 过滤)
 * @param bindings - 可选 bindings 列表, 默认使用 DEFAULT_BINDINGS
 * @returns Effect<KeyBinding | undefined, never> — 同步返回, 错误通道为 never
 */
export function matchBinding(
  key: string,
  context: KeyBindingContext,
  bindings: ReadonlyArray<KeyBinding> = DEFAULT_BINDINGS,
): Effect.Effect<KeyBinding | undefined, never> {
  return Effect.sync(() => {
    const normalized = normalizeKey(key);
    for (const binding of bindings) {
      if (normalizeKey(binding.key) !== normalized) continue;
      if (!evalWhen(binding.when, context)) continue;
      return binding;
    }
    return undefined;
  });
}

/**
 * 返回所有匹配的 bindings (用于冲突检测 / which-key 面板).
 *
 * @param key      - 用户按键序列
 * @param context  - 当前上下文
 * @param bindings - 可选 bindings 列表, 默认使用 DEFAULT_BINDINGS
 * @returns Effect<ReadonlyArray<KeyBinding>, never>
 */
export function matchAllBindings(
  key: string,
  context: KeyBindingContext,
  bindings: ReadonlyArray<KeyBinding> = DEFAULT_BINDINGS,
): Effect.Effect<ReadonlyArray<KeyBinding>, never> {
  return Effect.sync(() => {
    const normalized = normalizeKey(key);
    const matched: KeyBinding[] = [];
    for (const binding of bindings) {
      if (normalizeKey(binding.key) !== normalized) continue;
      if (!evalWhen(binding.when, context)) continue;
      matched.push(binding);
    }
    return matched;
  });
}
