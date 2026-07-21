// @codepilot/tui — keybindings 校验 (Task 28 / P1-1 基础版)
//
// 设计:
// - validateBindings(bindings) => Effect<ReadonlyArray<KeyBinding>, KeyBindingValidationError>
// - 校验规则:
//   1. key 字段格式合法 (非空 + 修饰键在合法集合内 + 主键非空)
//   2. command 字段非空
//   3. 同 key + 同 when 不重复 (避免冲突)
//
// 参考 keymap/keybindings.ts 的 validateKeys 风格, 但用 Effect + Schema.TaggedError.

import { Effect } from 'effect';
import { KeyBindingValidationError, type KeyBinding } from './schema';
import { normalizeKey } from './match';

// ============================================================================
// 合法修饰键集合 (与 keymap/VALID_MODIFIERS 一致)
// ============================================================================

const VALID_MODIFIERS = new Set(['ctrl', 'alt', 'shift', 'meta', 'cmd', 'super', 'leader']);

// ============================================================================
// 单个 binding 字段校验
// ============================================================================

/**
 * 校验单个 KeyBinding 的字段格式.
 *
 * 检查项:
 * - command 非空字符串
 * - key 非空字符串
 * - key 序列格式合法 (修饰键集合 + 主键非空)
 *
 * @returns undefined 表示通过, 否则返回错误消息字符串
 */
function validateBindingFields(binding: KeyBinding): string | undefined {
  // command 校验
  if (typeof binding.command !== 'string' || binding.command.trim().length === 0) {
    return 'command 字段为空或非字符串';
  }

  // key 校验
  if (typeof binding.key !== 'string' || binding.key.length === 0) {
    return 'key 字段为空或非字符串';
  }

  const normalized = normalizeKey(binding.key);
  if (normalized === '<unbound>') return undefined;

  // 分段校验 (支持 "leader>q" 这种 leader 序列)
  const segments = normalized.split('>');
  for (const seg of segments) {
    const parts = seg.split('+');
    // 修饰键部分 (除最后一段外都应是修饰键)
    for (let i = 0; i < parts.length - 1; i++) {
      if (!VALID_MODIFIERS.has(parts[i]!)) {
        return `非法修饰键 "${parts[i]}" (合法: ctrl/alt/shift/meta/cmd/super/leader)`;
      }
    }
    // 主键 (最后一段) 不能为空
    const mainKey = parts[parts.length - 1]!;
    if (mainKey.length === 0) {
      return `按键序列 "${seg}" 缺少主键`;
    }
  }

  return undefined;
}

// ============================================================================
// 重复检测 (同 key + 同 when)
// ============================================================================

/**
 * 构造去重 key: normalize(key) + "||" + (when ?? "").
 *
 * 同 normalize(key) + 同 when 视为重复 (when 均为 undefined 也算同).
 */
function dedupKey(binding: KeyBinding): string {
  const k = normalizeKey(binding.key);
  const w = (binding.when ?? '').trim();
  return `${k}||${w}`;
}

// ============================================================================
// validateBindings — 主校验函数
// ============================================================================

/**
 * 校验 bindings 数组.
 *
 * 校验顺序:
 * 1. 字段格式 (command 非空 / key 格式合法)
 * 2. 重复检测 (同 key + 同 when)
 *
 * 遇到首个错误即 fail (短路语义). 调用方如需收集所有错误, 可参考 resolveAll 的批量模式自行扩展.
 *
 * @param bindings - 待校验的 KeyBinding 数组
 * @returns Effect<ReadonlyArray<KeyBinding>, KeyBindingValidationError>
 *          - 成功: 返回原 bindings (便于链式调用)
 *          - 失败: KeyBindingValidationError (含 binding + field 信息)
 */
export function validateBindings(
  bindings: ReadonlyArray<KeyBinding>,
): Effect.Effect<ReadonlyArray<KeyBinding>, KeyBindingValidationError> {
  return Effect.gen(function* () {
    // 1. 字段格式校验
    for (const binding of bindings) {
      const reason = validateBindingFields(binding);
      if (reason !== undefined) {
        yield* Effect.fail(
          new KeyBindingValidationError({
            message: reason,
            binding,
            field: reason.includes('command') ? 'command' : 'key',
          }),
        );
      }
    }

    // 2. 重复检测 (同 key + 同 when)
    const seen = new Map<string, KeyBinding>();
    for (const binding of bindings) {
      const dk = dedupKey(binding);
      const prev = seen.get(dk);
      if (prev !== undefined) {
        yield* Effect.fail(
          new KeyBindingValidationError({
            message: `重复 binding: key="${binding.key}" when="${binding.when ?? ''}" 已绑定 command "${prev.command}"`,
            binding,
            field: 'key',
          }),
        );
      }
      seen.set(dk, binding);
    }

    return bindings;
  });
}

// ============================================================================
// validateBindingsCollecting — 收集所有错误的变体
// ============================================================================

/**
 * 校验 bindings, 收集所有错误 (而非短路).
 *
 * 适用于启动时诊断: 一次性报告所有问题, 避免用户反复修复单个错误后才能看到下一个.
 *
 * @param bindings - 待校验的 KeyBinding 数组
 * @returns Effect<{ ok: ReadonlyArray<KeyBinding>; errors: ReadonlyArray<KeyBindingValidationError> }, never>
 *          错误通道为 never (错误收集到 errors 数组, 不 fail)
 */
export function validateBindingsCollecting(bindings: ReadonlyArray<KeyBinding>): Effect.Effect<
  {
    readonly ok: ReadonlyArray<KeyBinding>;
    readonly errors: ReadonlyArray<KeyBindingValidationError>;
  },
  never
> {
  return Effect.sync(() => {
    const errors: KeyBindingValidationError[] = [];

    // 字段格式校验
    for (const binding of bindings) {
      const reason = validateBindingFields(binding);
      if (reason !== undefined) {
        errors.push(
          new KeyBindingValidationError({
            message: reason,
            binding,
            field: reason.includes('command') ? 'command' : 'key',
          }),
        );
      }
    }

    // 重复检测 (仅在字段格式通过的 bindings 间检测, 避免误报)
    const validBindings = bindings.filter((b) => validateBindingFields(b) === undefined);
    const seen = new Map<string, KeyBinding>();
    for (const binding of validBindings) {
      const dk = dedupKey(binding);
      const prev = seen.get(dk);
      if (prev !== undefined) {
        errors.push(
          new KeyBindingValidationError({
            message: `重复 binding: key="${binding.key}" when="${binding.when ?? ''}" 已绑定 command "${prev.command}"`,
            binding,
            field: 'key',
          }),
        );
      } else {
        seen.set(dk, binding);
      }
    }

    return {
      ok: validBindings,
      errors,
    };
  });
}
