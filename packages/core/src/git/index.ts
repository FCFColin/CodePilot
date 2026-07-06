// @codepilot/core — git 子模块入口
// 对应 Python: codepilot/git/__init__.py
//
// 对外暴露：
// - GitService（核心服务，Effect Context.Tag）
// - GitLive / GitTestLive（Layer 实现，基于 simple-git）
// - CommitMessageGenerator（提交信息生成器，Effect Context.Tag）
// - CommitGenLive / CommitGenTestLive（Layer 实现）
// - 类型契约（types.ts）
// - porcelain / worktree 解析工具（service.ts 导出）
//
// 设计文档：docs/migration/adr/ADR-024-effect-ts.md（全盘 Effect-TS）
export * from "./types"
export * from "./service"
export * from "./commit-gen"
