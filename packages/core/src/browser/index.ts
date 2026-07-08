// @codepilot/core — browser 子模块入口
// 对应 Python: src/codepilot/browser/__init__.py
//
// 模块结构:
// - types.ts — BrowserActionResult / BrowserError / BrowserBackend / BrowserType
//              + MAX_SCREENSHOT_WIDTH / DEFAULT_BROWSER_TIMEOUT_MS
// - service.ts — BrowserService (Context.Tag) + BrowserLive + BrowserDegradedLive
//                + MockBrowserBackendLive
//
// ADR-024 (全盘 Effect-TS): 所有 Browser I/O 通过 Effect 表达。
// 设计要点：
// - 浏览器集成范式转换（🟡 重新设计）：Python playwright → 抽象 BrowserBackend
// - 默认 BrowserDegradedLive 始终降级（与 Python playwright 不可用时一致）
// - 实际浏览器集成由调用方注入自定义 BrowserBackendLive（playwright-core 等）
//
// ⚠️ browser 永远降级（audit-v2 #36 / T7.2 已接受）：
// - CodePilot 默认装配 BrowserDegradedLive，不注入真实 Playwright 后端
// - 详见 docs/degradation-notice.md（降级理由 / 影响 / 重新评估条件）

export * from "./types"
export * from "./service"
