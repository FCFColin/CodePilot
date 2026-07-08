// @codepilot/core — browser 子模块类型定义
// 对应 Python: src/codepilot/browser/session.py(BrowserSession + _DEFAULT_TIMEOUT / _MAX_SCREENSHOT_WIDTH)
// 全盘 Effect-TS (ADR-024): Schema.TaggedErrorClass + readonly interface + 常量
//
// 设计要点：
// - 浏览器集成范式转换（🟡 重新设计）：Python 直接调用 playwright async API；
//   TS 改为 BrowserBackend 抽象（Context.Tag），默认 BrowserDegradedLive 始终降级。
// - 默认超时与最大截图宽度常量保留 Python 行为。
// - 操作返回值保留 Python 字符串风格（success 携带描述文本，error 携带失败原因）。
//
// ⚠️ browser 永远降级（audit-v2 #36 / T7.2 已接受）：
// - CodePilot 默认装配 BrowserDegradedLive，不注入真实 Playwright 后端
// - BrowserBackendTag 抽象层保留，调用方可自行注入（非默认装配）
// - 详见 docs/degradation-notice.md（降级理由 / 影响 / 重新评估条件）

import { Schema, Effect } from "effect"

// ============================================================================
// 常量（对应 Python _MAX_SCREENSHOT_WIDTH / _DEFAULT_TIMEOUT）
// ============================================================================

/** 截图最大宽度（像素，对应 Python _MAX_SCREENSHOT_WIDTH=1280）。 */
export const MAX_SCREENSHOT_WIDTH = 1280

/** 默认操作超时（毫秒，对应 Python _DEFAULT_TIMEOUT=30000）。 */
export const DEFAULT_BROWSER_TIMEOUT_MS = 30_000

/** 截图返回文本最大长度（get_text 截断阈值，对应 Python 10000）。 */
export const MAX_TEXT_RETURN_LENGTH = 10_000

// ============================================================================
// 浏览器类型
// ============================================================================

/** 浏览器类型（对应 Python browser_type 参数）。 */
export type BrowserType = "chromium" | "firefox" | "webkit"

/** 滚动方向（对应 Python scroll(direction) 参数）。 */
export type ScrollDirection = "up" | "down"

// ============================================================================
// 操作结果（对应 Python 各方法返回的字符串）
// ============================================================================

/** 浏览器操作结果（对应 Python 各方法返回的字符串描述）。 */
export interface BrowserActionResult {
  /** 是否成功（Python 中通过字符串内容区分；TS 显式标记）。 */
  readonly success: boolean
  /** 操作结果描述或错误信息（对应 Python 返回的字符串）。 */
  readonly message: string
  /** 截图场景下的 base64 数据 URL（仅 screenshot 填充）。 */
  readonly data?: string
}

// ============================================================================
// 错误类型
// ============================================================================

export class BrowserError extends Schema.TaggedError<BrowserError>()("BrowserError", {
  message: Schema.String,
  operation: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}

/** 浏览器后端不可用时的降级错误。 */
export class BrowserUnavailableError extends Schema.TaggedError<BrowserUnavailableError>()("BrowserUnavailableError", {
  message: Schema.String,
  operation: Schema.optional(Schema.String),
}) {}

// ============================================================================
// 后端接口：BrowserBackend（抽象 playwright，便于注入测试 Mock / 实际实现）
// ============================================================================

/**
 * 浏览器后端契约（抽象 playwright 的 Page/Browser 调用）。
 *
 * 实现方负责管理浏览器进程生命周期，并提供 navigate/click/type/screenshot/
 * scroll/evaluate/get_text/close 等异步操作。
 *
 * 注意：与 Python 不同，TS 不直接依赖 playwright；调用方需通过 provide
 * 自定义 BrowserBackendLive（如 playwright-core / puppeteer-core 等适配）。
 */
export interface BrowserBackend {
  /** 后端可用性（对应 Python BrowserSession.available）。 */
  readonly available: boolean
  /** 导航到 URL（对应 Python navigate）。 */
  readonly navigate: (url: string) => Effect.Effect<BrowserActionResult, BrowserError>
  /** 点击元素（对应 Python click）。 */
  readonly click: (selector: string) => Effect.Effect<BrowserActionResult, BrowserError>
  /** 输入文本（对应 Python type_text）。 */
  readonly typeText: (
    selector: string,
    text: string,
  ) => Effect.Effect<BrowserActionResult, BrowserError>
  /** 截图（对应 Python screenshot）。 */
  readonly screenshot: (
    fullPage: boolean,
  ) => Effect.Effect<BrowserActionResult, BrowserError>
  /** 滚动页面（对应 Python scroll）。 */
  readonly scroll: (
    direction: ScrollDirection,
    amount: number,
  ) => Effect.Effect<BrowserActionResult, BrowserError>
  /** 执行 JavaScript 表达式（对应 Python evaluate）。 */
  readonly evaluate: (
    expression: string,
  ) => Effect.Effect<BrowserActionResult, BrowserError>
  /** 获取页面文本（对应 Python get_text）。 */
  readonly getText: (
    selector: string,
  ) => Effect.Effect<BrowserActionResult, BrowserError>
  /** 关闭会话（对应 Python close）。 */
  readonly close: () => Effect.Effect<void, BrowserError>
}

// ============================================================================
// 会话状态（对应 Python BrowserSession.session_start_time / action_count）
// ============================================================================

/** 浏览器会话状态（对应 Python BrowserSession 公开属性）。 */
export interface BrowserSessionState {
  /** 会话开始时间（Unix ms，对应 Python session_start_time）。 */
  readonly sessionStartTime: number
  /** 已执行操作数（对应 Python action_count）。 */
  readonly actionCount: number
}
