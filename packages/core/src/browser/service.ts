// BrowserService Effect Service
// 对应 Python: src/codepilot/browser/session.py(BrowserSession)
// 全盘 Effect-TS (ADR-024): Context.Tag Service + Layer.effect + BrowserBackend 注入
//
// 迁移要点（🟡 重新设计）：
// - Python BrowserSession 直接持有 playwright _playwright / _browser / _page 三件套，
//   并通过 _ensure_browser 惰性启动；TS 改为通过 BrowserBackend（Context.Tag）抽象层注入。
// - 操作计数器（action_count）与会话开始时间（session_start_time）保留 Python 行为。
// - 默认 BrowserDegradedLive 始终降级（与 Python playwright 不可用时的行为一致）。
// - 操作结果使用 BrowserActionResult 结构（success + message），保留 Python 字符串描述语义。
//
// 设计文档：docs/migration/adr/ADR-024-effect-ts.md

import { Context, Effect, Layer, Ref } from "effect"
import {
  DEFAULT_BROWSER_TIMEOUT_MS,
  type BrowserActionResult,
  type BrowserBackend,
  type BrowserError,
  type BrowserSessionState,
  type BrowserType,
  type ScrollDirection,
} from "./types"

// ============================================================================
// 配置（对应 Python BrowserSession.__init__ 参数）
// ============================================================================

export interface BrowserConfig {
  /** 是否使用无头模式（对应 Python headless，默认 true）。 */
  readonly headless?: boolean
  /** 浏览器类型（对应 Python browser_type，默认 chromium）。 */
  readonly browserType?: BrowserType
  /** 默认超时（毫秒，对应 Python _DEFAULT_TIMEOUT）。 */
  readonly timeoutMs?: number
}

// ============================================================================
// BrowserBackendTag — 抽象 LSP 客户端实现
// ============================================================================

export class BrowserBackendTag extends Context.Tag("BrowserBackend")<
  BrowserBackendTag,
  BrowserBackend
>() {}

// ============================================================================
// BrowserService — Effect Context Service
// 对应 Python BrowserSession
// ============================================================================

export class BrowserService extends Context.Tag("BrowserService")<
  BrowserService,
  {
    /** 返回 Browser 功能是否可用（对应 Python available 属性）。 */
    readonly available: () => Effect.Effect<boolean>

    /** 导航到指定 URL（对应 Python navigate）。 */
    readonly navigate: (url: string) => Effect.Effect<BrowserActionResult, BrowserError>

    /** 点击页面元素（对应 Python click）。 */
    readonly click: (selector: string) => Effect.Effect<BrowserActionResult, BrowserError>

    /** 输入文本（对应 Python type_text）。 */
    readonly typeText: (
      selector: string,
      text: string,
    ) => Effect.Effect<BrowserActionResult, BrowserError>

    /** 截取页面截图（对应 Python screenshot）。 */
    readonly screenshot: (
      fullPage?: boolean,
    ) => Effect.Effect<BrowserActionResult, BrowserError>

    /** 滚动页面（对应 Python scroll）。 */
    readonly scroll: (
      direction: ScrollDirection,
      amount?: number,
    ) => Effect.Effect<BrowserActionResult, BrowserError>

    /** 在页面中执行 JavaScript 表达式（对应 Python evaluate）。 */
    readonly evaluate: (
      expression: string,
    ) => Effect.Effect<BrowserActionResult, BrowserError>

    /** 获取页面文本内容（对应 Python get_text）。 */
    readonly getText: (
      selector?: string,
    ) => Effect.Effect<BrowserActionResult, BrowserError>

    /** 获取会话状态（对应 Python session_start_time / action_count）。 */
    readonly getState: () => Effect.Effect<BrowserSessionState>

    /** 关闭浏览器会话（对应 Python close）。 */
    readonly close: () => Effect.Effect<void, BrowserError>
  }
>() {}

// ============================================================================
// 默认降级返回（与 Python _require_browser 装饰器返回的字符串语义一致）
// ============================================================================

const degradedResult = (operation: string): BrowserActionResult => ({
  success: false,
  message: `错误: playwright 不可用（${operation} 操作降级）`,
})

// ============================================================================
// BrowserLive — 默认 Layer（通过 BrowserBackend 注入）
// ============================================================================

export const BrowserLive = (
  config: BrowserConfig = {},
): Layer.Layer<BrowserService, never, BrowserBackendTag> =>
  Layer.effect(
    BrowserService,
    Effect.gen(function* () {
      const timeoutMs = config.timeoutMs ?? DEFAULT_BROWSER_TIMEOUT_MS
      const actionCountRef = yield* Ref.make<number>(0)
      const sessionStartRef = yield* Ref.make<number>(0)

      // 计数器自增（对应 Python self.action_count += 1）
      const incAction = Ref.update(actionCountRef, (n) => n + 1)

      // 后端调用包装：自增计数 + 错误转换（对应 Python 各操作中的 try/except）
      const runAction = <A extends BrowserActionResult>(
        operation: string,
        effect: Effect.Effect<A, BrowserError, BrowserBackendTag>,
      ): Effect.Effect<A, BrowserError, never> =>
        Effect.gen(function* () {
          yield* incAction
          const backend = yield* BrowserBackendTag
          if (!backend.available) {
            return degradedResult(operation) as A
          }
          return yield* effect.pipe(
            Effect.timeoutFail({
              duration: timeoutMs,
              onTimeout: () => ({
                _tag: "BrowserError",
                message: `${operation} 操作超时`,
                operation,
              }) as unknown as BrowserError,
            }),
          )
        })

      return BrowserService.of({
        available: () =>
          Effect.gen(function* () {
            const backend = yield* BrowserBackendTag
            return backend.available
          }).pipe(Effect.catchAll(() => Effect.succeed(false))),

        navigate: (url) =>
          runAction(
            "navigate",
            Effect.gen(function* () {
              const backend = yield* BrowserBackendTag
              // 设置会话开始时间（首次操作时，对应 Python session_start_time = time.time()）
              yield* Ref.update(sessionStartRef, (t) => (t === 0 ? Date.now() : t))
              return yield* backend.navigate(url)
            }),
          ),

        click: (selector) =>
          runAction(
            "click",
            Effect.gen(function* () {
              const backend = yield* BrowserBackendTag
              return yield* backend.click(selector)
            }),
          ),

        typeText: (selector, text) =>
          runAction(
            "typeText",
            Effect.gen(function* () {
              const backend = yield* BrowserBackendTag
              return yield* backend.typeText(selector, text)
            }),
          ),

        screenshot: (fullPage = false) =>
          runAction(
            "screenshot",
            Effect.gen(function* () {
              const backend = yield* BrowserBackendTag
              return yield* backend.screenshot(fullPage)
            }),
          ),

        scroll: (direction, amount = 500) =>
          runAction(
            "scroll",
            Effect.gen(function* () {
              const backend = yield* BrowserBackendTag
              return yield* backend.scroll(direction, amount)
            }),
          ),

        evaluate: (expression) =>
          runAction(
            "evaluate",
            Effect.gen(function* () {
              const backend = yield* BrowserBackendTag
              return yield* backend.evaluate(expression)
            }),
          ),

        getText: (selector = "body") =>
          runAction(
            "getText",
            Effect.gen(function* () {
              const backend = yield* BrowserBackendTag
              return yield* backend.getText(selector)
            }),
          ),

        getState: () =>
          Effect.gen(function* () {
            const actionCount = yield* Ref.get(actionCountRef)
            const sessionStartTime = yield* Ref.get(sessionStartRef)
            return { sessionStartTime, actionCount }
          }),

        close: () =>
          Effect.gen(function* () {
            const backend = yield* BrowserBackendTag
            yield* backend.close()
          }).pipe(Effect.catchAll(() => Effect.void)),
      })
    }),
  )

// ============================================================================
// BrowserDegradedLive — 始终降级的 Layer（对应 Python playwright 不可用时）
// ============================================================================

/** Browser 始终降级的 Layer：available=false，所有操作返回降级提示。 */
export const BrowserDegradedLive: Layer.Layer<BrowserService, never> = Layer.effect(
  BrowserService,
  Effect.gen(function* () {
    const actionCountRef = yield* Ref.make<number>(0)

    const degraded = (operation: string): BrowserActionResult => ({
      success: false,
      message: `错误: playwright 不可用（${operation} 操作降级）`,
    })

    return BrowserService.of({
      available: () => Effect.succeed(false),

      navigate: (url) =>
        Effect.gen(function* () {
          yield* Ref.update(actionCountRef, (n) => n + 1)
          return degraded(`navigate(${url.slice(0, 100)})`)
        }),

      click: (selector) =>
        Effect.gen(function* () {
          yield* Ref.update(actionCountRef, (n) => n + 1)
          return degraded(`click(${selector})`)
        }),

      typeText: (selector, text) =>
        Effect.gen(function* () {
          yield* Ref.update(actionCountRef, (n) => n + 1)
          return degraded(`typeText(${selector}, len=${text.length})`)
        }),

      screenshot: (fullPage = false) =>
        Effect.gen(function* () {
          yield* Ref.update(actionCountRef, (n) => n + 1)
          return degraded(`screenshot(fullPage=${fullPage})`)
        }),

      scroll: (direction, amount = 500) =>
        Effect.gen(function* () {
          yield* Ref.update(actionCountRef, (n) => n + 1)
          return degraded(`scroll(${direction}, ${amount})`)
        }),

      evaluate: (expression) =>
        Effect.gen(function* () {
          yield* Ref.update(actionCountRef, (n) => n + 1)
          return degraded(`evaluate(len=${expression.length})`)
        }),

      getText: (selector = "body") =>
        Effect.gen(function* () {
          yield* Ref.update(actionCountRef, (n) => n + 1)
          return degraded(`getText(${selector})`)
        }),

      getState: () =>
        Effect.gen(function* () {
          const actionCount = yield* Ref.get(actionCountRef)
          return { sessionStartTime: 0, actionCount }
        }),

      close: () => Effect.void,
    })
  }),
)

// ============================================================================
// 测试用 BrowserBackend Layer：内存 mock，用于单元测试
// ============================================================================

/** Mock BrowserBackend 配置：可注入预定义的返回值。 */
export interface MockBrowserBackendConfig {
  readonly available?: boolean
  readonly navigateResult?: BrowserActionResult
  readonly clickResult?: BrowserActionResult
  readonly typeTextResult?: BrowserActionResult
  readonly screenshotResult?: BrowserActionResult
  readonly scrollResult?: BrowserActionResult
  readonly evaluateResult?: BrowserActionResult
  readonly getTextResult?: BrowserActionResult
}

/** Mock BrowserBackend Live Layer（用于测试）。 */
export const MockBrowserBackendLive = (
  cfg: MockBrowserBackendConfig,
): Layer.Layer<BrowserBackendTag, never> =>
  Layer.succeed(BrowserBackendTag, {
    available: cfg.available ?? true,

    navigate: () => Effect.succeed(cfg.navigateResult ?? { success: true, message: "navigate ok" }),
    click: () => Effect.succeed(cfg.clickResult ?? { success: true, message: "click ok" }),
    typeText: () => Effect.succeed(cfg.typeTextResult ?? { success: true, message: "typeText ok" }),
    screenshot: () =>
      Effect.succeed(
        cfg.screenshotResult ?? {
          success: true,
          message: "screenshot ok",
          data: "data:image/jpeg;base64,mock",
        },
      ),
    scroll: () => Effect.succeed(cfg.scrollResult ?? { success: true, message: "scroll ok" }),
    evaluate: () =>
      Effect.succeed(cfg.evaluateResult ?? { success: true, message: "evaluate ok" }),
    getText: () => Effect.succeed(cfg.getTextResult ?? { success: true, message: "getText ok" }),
    close: () => Effect.void,
  })
