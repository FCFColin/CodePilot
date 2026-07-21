// @codepilot/tui — keymap ↔ keybindings 适配层 (Task 29 / P1-1 基础版)
//
// 职责:
// - 桥接现有 keymap/ 系统 (硬编码命令 + DEFAULT_KEYBINDINGS) 与 Task 28 新增的
//   keybindings/ 系统 (DEFAULT_BINDINGS + loadUserBindings + match + resolver + validate)
// - 不删除任何现有 keymap 代码 (向后兼容), 仅在新增的适配层中调用新 bindings 系统
// - 保留现有快捷键机制 (DEFAULT_KEYBINDINGS / PALETTE_COMMANDS / KeymapState.dispatchCommand)
//
// 设计要点:
// - 现有 keymap/KeyBinding 字段: command / keys(复数) / mode? / when?
// - 新 keybindings/KeyBinding 字段: key(单数) / command / when? / args?
// - 字段差异由 keyBindingToKeymapBinding / keymapBindingToKeyBinding 双向转换
// - mode ↔ when 转换: mode="input" ↔ when="inputFocus" (基础映射, 复杂 when 表达式原样保留)
// - 命令名格式 (namespace.action) 两个系统完全对齐, 无需映射表
//
// AGENTS.md 约束:
// - 所有 errors 用 Schema.TaggedError ✓ (复用 keybindings/ 的错误类型)
// - 使用 effect 3.21.4 的 API ✓
// - strict mode + ESM ✓

import { Effect } from 'effect';
import {
  DEFAULT_BINDINGS,
  loadUserBindings,
  matchBinding,
  resolveCommand,
  validateBindingsCollecting,
  type KeyBinding as NewKeyBinding,
  type KeyBindingContext,
  type CommandResult,
} from '../keybindings';
import type { KeyBinding as KeymapBinding } from './keybindings';
import type { KeymapState } from './state';

// ============================================================================
// mode ↔ when 映射 (基础版)
// ============================================================================

/**
 * 已知 mode 与 when 焦点字段的映射表.
 *
 * 用于 keyBindingToKeymapBinding / keymapBindingToKeyBinding 双向转换:
 * - mode="base"   ↔ when="baseFocus"
 * - mode="input"  ↔ when="inputFocus"
 * - mode="dialog" ↔ when="dialogFocus"
 *
 * 未列出的 mode 原样保留 (不强制映射, 调用方可在 when 表达式中使用自定义字段).
 */
const MODE_TO_WHEN: Readonly<Record<string, string>> = {
  base: 'baseFocus',
  input: 'inputFocus',
  dialog: 'dialogFocus',
};

const WHEN_TO_MODE: Readonly<Record<string, string>> = {
  baseFocus: 'base',
  inputFocus: 'input',
  dialogFocus: 'dialog',
};

/**
 * 将 mode 字段转换为 when 表达式 (基础映射).
 *
 * @param mode - 现有 keymap KeyBinding.mode (如 "base" / "input" / "dialog")
 * @returns when 表达式 (如 "baseFocus"); 未知 mode 返回 undefined
 */
export function modeToWhen(mode: string | undefined): string | undefined {
  if (mode === undefined) return undefined;
  return MODE_TO_WHEN[mode];
}

/**
 * 从 when 表达式中提取 mode (基础映射, 仅识别单字段 when).
 *
 * 复杂 when 表达式 (含 && / = / !=) 不解析, 返回 undefined.
 *
 * @param when - when 表达式 (如 "inputFocus" / "editorFocus && mode=input")
 * @returns mode 字符串 (如 "input"); 无法提取返回 undefined
 */
export function whenToMode(when: string | undefined): string | undefined {
  if (when === undefined) return undefined;
  const trimmed = when.trim();
  // 仅当 when 是单个已知焦点字段时才映射 (避免误解析复合表达式)
  return WHEN_TO_MODE[trimmed];
}

// ============================================================================
// 双向类型转换
// ============================================================================

/**
 * 将新 keybindings/KeyBinding 转换为现有 keymap/KeyBinding.
 *
 * 字段映射:
 * - binding.key    → keymapBinding.keys
 * - binding.command → keymapBinding.command
 * - binding.when   → 若可识别为单字段焦点 (如 "inputFocus"), 提取 mode; 否则保留 when 原值
 * - binding.args   → 丢弃 (现有 keymap/KeyBinding 不支持 args, 仅 resolver 使用)
 *
 * @param binding - 新 KeyBinding (keybindings/schema.ts)
 * @returns 现有 keymap KeyBinding (keymap/keybindings.ts)
 */
export function keyBindingToKeymapBinding(binding: NewKeyBinding): KeymapBinding {
  const mode = whenToMode(binding.when);
  if (mode !== undefined) {
    // when 可识别为 mode, 填 mode 字段
    return { command: binding.command, keys: binding.key, mode };
  }
  // when 不可识别为 mode: 若 when 存在则保留原值, 否则不设置 (避免 when: undefined 污染)
  if (binding.when !== undefined) {
    return { command: binding.command, keys: binding.key, when: binding.when };
  }
  return { command: binding.command, keys: binding.key };
}

/**
 * 将现有 keymap/KeyBinding 转换为新 keybindings/KeyBinding.
 *
 * 字段映射:
 * - keymapBinding.keys    → binding.key
 * - keymapBinding.command → binding.command
 * - keymapBinding.mode    → 转换为 when 表达式 (如 "input" → "inputFocus")
 * - keymapBinding.when    → 若 mode 未提供, 透传 when 字段
 *
 * @param keymapBinding - 现有 keymap KeyBinding
 * @returns 新 KeyBinding (keybindings/schema.ts)
 */
export function keymapBindingToKeyBinding(keymapBinding: KeymapBinding): NewKeyBinding {
  const when =
    keymapBinding.mode !== undefined ? modeToWhen(keymapBinding.mode) : keymapBinding.when;
  return {
    key: keymapBinding.keys,
    command: keymapBinding.command,
    ...(when !== undefined ? { when } : {}),
  };
}

// ============================================================================
// 批量转换
// ============================================================================

/**
 * 批量将新 KeyBinding 数组转换为现有 keymap KeyBinding 数组.
 */
export function keyBindingsToKeymapBindings(
  bindings: ReadonlyArray<NewKeyBinding>,
): ReadonlyArray<KeymapBinding> {
  return bindings.map(keyBindingToKeymapBinding);
}

/**
 * 批量将现有 keymap KeyBinding 数组转换为新 KeyBinding 数组.
 */
export function keymapBindingsToKeyBindings(
  keymapBindings: ReadonlyArray<KeymapBinding>,
): ReadonlyArray<NewKeyBinding> {
  return keymapBindings.map(keymapBindingToKeyBinding);
}

// ============================================================================
// 合并默认 + 用户自定义 bindings
// ============================================================================

/**
 * 合并 DEFAULT_BINDINGS 与用户自定义 bindings (用户优先).
 *
 * 合并策略:
 * - 同 key + 同 when 的 binding, 用户版本覆盖默认版本 (用户优先)
 * - 仅出现在默认中的 binding 保留
 * - 仅出现在用户中的 binding 追加
 *
 * 注意: 此函数执行同步合并, 不读取文件. 文件读取由 loadKeyBindings 负责.
 *
 * @param userBindings - 用户自定义 bindings (已加载, 可为空数组)
 * @param defaults     - 默认 bindings, 默认使用 DEFAULT_BINDINGS
 * @returns 合并后的 KeyBinding 数组 (用户优先)
 */
export function mergeBindingsWithDefaults(
  userBindings: ReadonlyArray<NewKeyBinding>,
  defaults: ReadonlyArray<NewKeyBinding> = DEFAULT_BINDINGS,
): ReadonlyArray<NewKeyBinding> {
  // 构造去重 key: normalize(key) + "||" + (when ?? "")
  // 与 keybindings/validate.ts dedupKey 风格一致
  const seen = new Map<string, NewKeyBinding>();
  const merged: NewKeyBinding[] = [];

  const dedup = (b: NewKeyBinding): string => {
    const k = b.key
      .toLowerCase()
      .replace(/\s*>\s*/g, '>')
      .replace(/\s*\+\s*/g, '+')
      .trim();
    const w = (b.when ?? '').trim();
    return `${k}||${w}`;
  };

  // 先放入默认 (低优先级)
  for (const b of defaults) {
    const dk = dedup(b);
    seen.set(dk, b);
    merged.push(b);
  }

  // 再用用户覆盖 (高优先级)
  for (const ub of userBindings) {
    const dk = dedup(ub);
    const existingIdx = merged.findIndex((b) => dedup(b) === dk);
    if (existingIdx >= 0) {
      merged[existingIdx] = ub;
    } else {
      merged.push(ub);
    }
    seen.set(dk, ub);
  }

  return merged;
}

// ============================================================================
// loadKeyBindings — 主加载函数 (Effect)
// ============================================================================

/**
 * 加载并合并 keybindings (默认 + 用户自定义, 用户优先).
 *
 * 流程:
 * 1. 调用 loadUserBindings 读取 ~/.codepilot/keybindings.json (文件不存在返回空数组)
 * 2. 调用 mergeBindingsWithDefaults 合并默认 + 用户 (用户优先)
 * 3. 调用 validateBindingsCollecting 校验合并结果 (收集错误, 不 fail)
 * 4. 若有校验错误, logWarning 但仍返回 ok 部分 (不阻断启动)
 *
 * 错误处理:
 * - 用户文件读取失败: loadUserBindings 内部已降级为空数组, 此处不重复处理
 * - 校验错误: 收集到 errors 数组, logWarning + 返回 ok 部分
 *
 * @param filePath - 可选自定义用户配置路径
 * @returns Effect<{ bindings: ReadonlyArray<NewKeyBinding>; errors: ReadonlyArray<KeyBindingValidationError>; keymapBindings: ReadonlyArray<KeymapBinding> }, never>
 *          - bindings: 合并后的新 KeyBinding 数组
 *          - errors: 校验错误列表 (可能为空)
 *          - keymapBindings: 转换后的现有 keymap KeyBinding 数组 (便于直接注入 KeymapState)
 */
export function loadKeyBindings(filePath?: string): Effect.Effect<
  {
    readonly bindings: ReadonlyArray<NewKeyBinding>;
    readonly errors: ReadonlyArray<import('../keybindings/schema').KeyBindingValidationError>;
    readonly keymapBindings: ReadonlyArray<KeymapBinding>;
  },
  never
> {
  return Effect.gen(function* () {
    // 1. 加载用户 bindings (文件不存在 → 空数组)
    const userBindings = yield* loadUserBindings(filePath);

    // 2. 合并默认 + 用户 (用户优先)
    const merged = mergeBindingsWithDefaults(userBindings, DEFAULT_BINDINGS);

    // 3. 校验合并结果 (收集错误, 不 fail)
    const validationResult = yield* validateBindingsCollecting(merged);

    if (validationResult.errors.length > 0) {
      yield* Effect.logWarning(
        `[keymap/bindings-adapter] 检测到 ${validationResult.errors.length} 处 binding 校验错误, 已跳过非法项`,
      );
    }

    // 4. 转换为现有 keymap KeyBinding 格式 (便于直接注入 KeymapState)
    const keymapBindings = keyBindingsToKeymapBindings(validationResult.ok);

    return {
      bindings: validationResult.ok,
      errors: validationResult.errors,
      keymapBindings,
    };
  });
}

// ============================================================================
// 命令解析 + 派发
// ============================================================================

/**
 * 解析 KeyBinding 为 CommandResult, 然后委托给 KeymapState.dispatchCommand.
 *
 * 流程:
 * 1. resolveCommand(binding) 校验 command 格式 + 透传 args
 * 2. keymap.dispatchCommand(result.command) 执行命令 (现有硬编码命令派发)
 *
 * 设计说明:
 * - 保留现有 keymap 的快捷键机制 (dispatchCommand 仍是 KeymapState 的核心入口)
 * - resolver 仅负责校验 + 透传, 不执行命令 (执行由 keymap 负责)
 * - args 字段在基础版中由 keymap 自行消费 (现有 dispatchCommand 不接收 args,
 *   未来扩展时可在 KeymapState 中添加 dispatchCommandWithArgs)
 *
 * @param binding - 待解析的 KeyBinding
 * @param keymap  - 现有 KeymapState (用于派发命令)
 * @returns Effect<void, CommandResolveError>
 *          - 成功: 命令已派发 (是否实际执行由 keymap 决定)
 *          - 失败: CommandResolveError (command 为空 / 格式非法)
 */
export function resolveAndDispatch(
  binding: NewKeyBinding,
  keymap: KeymapState,
): Effect.Effect<void, import('../keybindings/schema').CommandResolveError> {
  return Effect.gen(function* () {
    const result: CommandResult = yield* resolveCommand(binding);
    // 委托给现有 keymap 的 dispatchCommand (保留快捷键机制)
    keymap.dispatchCommand(result.command);
  });
}

/**
 * 按当前按键 + 上下文匹配 binding, 若匹配则派发命令.
 *
 * 流程:
 * 1. matchBinding(key, context, bindings) 查找首个匹配的 KeyBinding
 * 2. 若匹配到, 调用 resolveAndDispatch 派发命令
 * 3. 若未匹配, 返回 { matched: false } (不视为错误)
 *
 * @param key      - 用户按键序列 (如 "ctrl+c" / "Ctrl+C")
 * @param context  - 当前上下文 (用于 when 过滤)
 * @param keymap   - 现有 KeymapState (用于派发命令)
 * @param bindings - 可选 bindings 列表, 默认使用 DEFAULT_BINDINGS
 * @returns Effect<{ matched: boolean; binding?: NewKeyBinding }, CommandResolveError>
 */
export function matchAndDispatch(
  key: string,
  context: KeyBindingContext,
  keymap: KeymapState,
  bindings: ReadonlyArray<NewKeyBinding> = DEFAULT_BINDINGS,
): Effect.Effect<
  { readonly matched: boolean; readonly binding?: NewKeyBinding },
  import('../keybindings/schema').CommandResolveError
> {
  return Effect.gen(function* () {
    const binding = yield* matchBinding(key, context, bindings);
    if (binding === undefined) {
      return { matched: false };
    }
    yield* resolveAndDispatch(binding, keymap);
    return { matched: true, binding };
  });
}

// ============================================================================
// 便捷工具: 同步加载 + 派发 (封装 Effect.runPromise)
// ============================================================================

/**
 * 同步派发按键 (封装 matchAndDispatch 的 Effect.runSync).
 *
 * 适用于 SolidJS 组件事件处理 (onClick / onKeyDown 等同步回调):
 * - matchBinding 内部为 Effect.sync, 可安全 runSync
 * - resolveCommand 内部为 Effect.gen + 纯校验, 可安全 runSync
 * - keymap.dispatchCommand 为同步函数
 *
 * 若涉及异步命令 (如 loadUserBindings 读文件), 请勿使用此函数, 改用 matchAndDispatch.
 *
 * @param key      - 用户按键序列
 * @param context  - 当前上下文
 * @param keymap   - 现有 KeymapState
 * @param bindings - 可选 bindings 列表, 默认使用 DEFAULT_BINDINGS
 * @returns { matched: boolean; binding?: NewKeyBinding }
 *          - matched: 是否匹配到 binding
 *          - binding: 匹配到的 KeyBinding (调试 / 日志用)
 */
export function matchAndDispatchSync(
  key: string,
  context: KeyBindingContext,
  keymap: KeymapState,
  bindings: ReadonlyArray<NewKeyBinding> = DEFAULT_BINDINGS,
): { readonly matched: boolean; readonly binding?: NewKeyBinding } {
  return Effect.runSync(matchAndDispatch(key, context, keymap, bindings));
}

// ============================================================================
// 便捷工具: 获取合并后的 keymap 格式 bindings (同步)
// ============================================================================

/**
 * 获取 DEFAULT_BINDINGS 转换为现有 keymap KeyBinding 格式 (不含用户自定义).
 *
 * 适用于:
 * - 启动时初始化 KeymapState (与现有 DEFAULT_KEYBINDINGS 并存)
 * - 不需要读文件的场景 (用户自定义需读文件, 应用 loadKeyBindings 异步加载)
 *
 * @returns 现有 keymap KeyBinding 数组 (从 DEFAULT_BINDINGS 转换)
 */
export function getDefaultKeymapBindings(): ReadonlyArray<KeymapBinding> {
  return keyBindingsToKeymapBindings(DEFAULT_BINDINGS);
}
