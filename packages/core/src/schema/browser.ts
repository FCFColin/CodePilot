// browser 模块 Schema 定义 (T3.5 #86)
// 对应 browser/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 BrowserService 操作结果 IPC 传输使用
import { Schema } from "effect"

/** 浏览器类型 (对应 browser/types.ts BrowserType)。 */
export const BrowserType = Schema.Literal("chromium", "firefox", "webkit")
export type BrowserType = Schema.Schema.Type<typeof BrowserType>

/** 滚动方向 (对应 browser/types.ts ScrollDirection)。 */
export const ScrollDirection = Schema.Literal("up", "down")
export type ScrollDirection = Schema.Schema.Type<typeof ScrollDirection>

/** 浏览器操作结果 (对应 browser/types.ts BrowserActionResult)。 */
export class BrowserActionResult extends Schema.Class<BrowserActionResult>("BrowserActionResult")({
  success: Schema.Boolean,
  message: Schema.String,
  data: Schema.optional(Schema.String),
}) {}

/** 浏览器会话状态 (对应 browser/types.ts BrowserSessionState)。 */
export class BrowserSessionState extends Schema.Class<BrowserSessionState>("BrowserSessionState")({
  session_start_time: Schema.Number,
  action_count: Schema.Int.pipe(Schema.nonNegative()),
}) {}
