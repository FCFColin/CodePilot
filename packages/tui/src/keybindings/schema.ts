// @codepilot/tui — keybindings schema 定义 (Task 28 / P1-1 基础版)
//
// 设计参考:
// - spec: bridge-benchmark-gaps-v1 P1-1 (用户自定义 keybindings + resolver + 保留快捷键)
// - OpenCode keybind.ts (简化版: 仅字符串 key, 不引入 KeyStroke/BindingObject 联合类型)
// - 现有 keymap/ 模块的小写键序列风格 (如 "ctrl+c", 便于 Task 29 改造时迁移)
//
// AGENTS.md 约束:
// - 所有 errors 用 Schema.TaggedError ✓
// - 使用 effect 3.21.4 的 Schema API ✓
// - strict mode + ESM ✓

import { Schema } from 'effect';

// ============================================================================
// KeyBinding — 单个 keybinding 定义
// ============================================================================

/**
 * 单个 keybinding 定义。
 *
 * 字段说明:
 * - key:      键序列字符串 (如 "ctrl+c" / "ctrl+shift+p" / "leader>q")
 *             小写格式, 与现有 keymap/ 模块一致, 便于 Task 29 改造时迁移
 * - command:  命令名 (如 "app.exit" / "command.palette.show" / "editor.action.format")
 * - when:     可选上下文条件 (如 "editorFocus" / "inputFocus && !autocompleteVisible")
 *             用于 match.ts 按当前上下文过滤 bindings
 * - args:     可选命令参数 (透传给 resolver, 用于 command.palette.show 等)
 */
export const KeyBinding = Schema.Struct({
  key: Schema.String,
  command: Schema.String,
  when: Schema.optional(Schema.String),
  args: Schema.optional(Schema.Unknown),
});

export type KeyBinding = Schema.Schema.Type<typeof KeyBinding>;

// ============================================================================
// KeyBindingsConfig — keybindings.json 配置文件 Schema
// ============================================================================

/**
 * 用户配置文件 (~/.codepilot/keybindings.json) 的 Schema.
 *
 * 顶层为对象, 包含 bindings 数组. 未来扩展字段 (version / extends) 可在此添加.
 */
export const KeyBindingsConfig = Schema.Struct({
  bindings: Schema.Array(KeyBinding),
});

export type KeyBindingsConfig = Schema.Schema.Type<typeof KeyBindingsConfig>;

// ============================================================================
// 错误类型 — 全部使用 Schema.TaggedError (AGENTS.md 约束)
// ============================================================================

/**
 * Keybinding 校验错误.
 *
 * 覆盖场景:
 * - key 字段格式非法 (空字符串 / 非法修饰键)
 * - command 字段为空
 * - 同 key + 同 when 重复绑定
 */
export class KeyBindingValidationError extends Schema.TaggedError<KeyBindingValidationError>()(
  'KeyBindingValidationError',
  {
    message: Schema.String,
    binding: Schema.optional(KeyBinding),
    field: Schema.optional(Schema.String),
  },
) {}

/**
 * 用户配置文件加载错误.
 *
 * 覆盖场景:
 * - 文件读取失败 (权限不足 / IO 错误)
 * - JSON 解析失败
 * - Schema 解码失败
 *
 * 注意: 文件不存在不算错误 (loadUserBindings 返回空数组, 向后兼容).
 */
export class KeyBindingsLoadError extends Schema.TaggedError<KeyBindingsLoadError>()(
  'KeyBindingsLoadError',
  {
    message: Schema.String,
    path: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Unknown),
  },
) {}

/**
 * 命令解析错误.
 *
 * 覆盖场景:
 * - binding.command 为空
 * - 命令未注册 (resolver 找不到对应 handler)
 */
export class CommandResolveError extends Schema.TaggedError<CommandResolveError>()(
  'CommandResolveError',
  {
    message: Schema.String,
    command: Schema.optional(Schema.String),
  },
) {}
