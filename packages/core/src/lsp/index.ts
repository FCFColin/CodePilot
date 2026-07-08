// @codepilot/core — lsp 子模块入口
// 对应 Python: src/codepilot/lsp/__init__.py
//
// 模块结构:
// - types.ts — LSPDiagnostic / LSPLocation / LSPSymbol / LSPHover / LspError
//              + LspBackend 接口 + LANGUAGE_MAP / DEFAULT_LSP_REQUEST_TIMEOUT_MS
// - service.ts — LspService (Context.Tag) + LspLive + LspDegradedLive + MockLspBackendLive
//                + getLanguage() 工具函数
//
// ADR-024 (全盘 Effect-TS): 所有 LSP I/O 通过 Effect 表达。
// 设计要点：
// - LSP 集成范式转换（🟡 重新设计）：Python multilspy → 抽象 LspBackend（Context.Tag）
// - 默认 LspDegradedLive 始终降级（与 Python multilspy 不可用时的行为一致）
// - 实际 LSP 集成由调用方注入自定义 LspBackendLive（vscode-languageclient 等）
//
// ⚠️ 永久降级声明（audit-v2 #35 / Phase 7 T7.1）：
// 本模块默认 `LspDegradedLive` 永远降级，不注入真实 LSP 后端。
// 详见 `docs/degradation-notice.md` §一。

export * from "./types"
export * from "./service"
