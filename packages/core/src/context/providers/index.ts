// @codepilot/core — context providers 子模块入口
// 对应 Python: codepilot/context/providers/__init__.py
//
// 对外暴露：
// - 6 个 ContextProvider impl（File/Directory/Git/Diff/Search/Web）
// - 共享辅助函数（helpers）
//
// 设计文档：docs/migration/adr/ADR-024-effect-ts.md（全盘 Effect-TS）
export * from "./helpers"
export * from "./impl"
