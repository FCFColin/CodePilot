// @codepilot/tui — keybindings 模块入口 (Task 28 / P1-1 基础版)
//
// 模块结构:
// - schema.ts:          KeyBinding / KeyBindingsConfig Schema + 错误类型
// - defaultBindings.ts: DEFAULT_BINDINGS 内置默认绑定
// - loadUserBindings.ts: 用户配置加载 (~/.codepilot/keybindings.json)
// - match.ts:           KeyBindingContext + matchBinding (按 when 过滤)
// - resolver.ts:        resolveCommand (binding → CommandResult)
// - validate.ts:        validateBindings (字段格式 + 重复检测)
//
// 设计原则:
// - 基础版, 不追求 langcli 15 文件完整系统 (spec P1-1)
// - 与现有 keymap/ 模块并存, Task 29 改造时由 keymap/ 桥接
// - 所有错误用 Schema.TaggedError (AGENTS.md 约束)
// - 使用 effect 3.21.4 的 Schema API

export * from './schema';
export * from './defaultBindings';
export * from './loadUserBindings';
export * from './match';
export * from './resolver';
export * from './validate';
