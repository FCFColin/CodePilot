// @codepilot/core/lsp — LSP server 管理与 JSON-RPC 通信（Task P0-3）
//
// 模块组织：
// - types.ts: LSP 协议类型（手写最小子集，对齐 vscode-languageserver-types）+ LspError
// - manager.ts: LspManagerService (Context.Tag) + LspManagerLive (Layer) +
//               默认 server 配置（typescript-language-server / pylsp / gopls / rust-analyzer）
//
// 设计决策：
// - 不引入 vscode-languageserver-protocol 运行时依赖（仅类型，手写最小子集）
// - Service 通过 Effect.serviceOption 在工具侧优雅降级
// - server 进程通过 spawn + stdio + Content-Length JSON-RPC 分帧通信
// - 30s 请求超时 / 60s initialize 握手超时
export * from "./types"
export * from "./manager/index"
