// @codepilot/core — context 子模块入口
// 对应 Python: codepilot/context/__init__.py
//
// 对外暴露：
// - ContextService（核心服务，Effect Context.Tag）
// - ContextLive / ContextTestLive（Layer 实现）
// - ContextProviderRegistry（provider 注册表，T1.D.9）
// - CompressLLM（LLM 摘要 Context.Tag，T1.D.6）
// - Tokenizer（Token 计数器）
// - 类型契约（types.ts）
// - 压缩策略与分层压缩常量
//
// 设计文档：docs/migration/adr/ADR-024-effect-ts.md（全盘 Effect-TS）
//         docs/migration/adr/ADR-027-drizzle.md（全盘 Drizzle）
export * from "./types"
export * from "./tokenizer"
export * from "./service"
export * from "./compress-llm"
export * from "./provider-registry"
export * from "./strategies"
export * from "./layer"
export * from "./providers"
