// @codepilot/core — Hook 模块入口
// 对应 Python: src/codepilot/hooks/__init__.py
//
// 模块结构:
// - types.ts      — HookEvent (14) / HookDomain (8) / HookResult / HookAction / HookDef / HookError
// - service.ts    — HookService (Context.Tag) 接口定义
// - registry.ts   — HookServiceLive (Layer.effect 实现)
// - builtin/      — LintHook / GitCommitHook（plugin transform）
//
// ADR-024 (全盘 Effect-TS): 所有 hook I/O 通过 Effect 表达。
//
// 14 事件 → 8 域映射:
//   tool (2) | session (3) | compact (2) | turn (1) | prompt (1) | agent (4) | error (1) | transform (通用)

export * from "./types"
export * from "./service"
export * from "./registry"
export * from "./builtin/lint"
export * from "./builtin/git-commit"
