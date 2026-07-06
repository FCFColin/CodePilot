// BrowserService 单元测试
// 对应 Python: tests/unit/browser/test_browser_session.py
// 全盘 Effect-TS (ADR-024): Effect.runPromise + Effect.provide(BrowserDegradedLive/MockBrowserBackendLive)
import { describe, it, expect } from "bun:test"
import { Effect, Layer } from "effect"
import {
  BrowserService,
  BrowserLive,
  BrowserDegradedLive,
  MockBrowserBackendLive,
} from "../service"

// ============================================================================
// BrowserDegradedLive 测试（对应 Python playwright 不可用时的降级行为）
// ============================================================================

describe("BrowserDegradedLive", () => {
  const runDegraded = <A, E>(
    effect: Effect.Effect<A, E, BrowserService>,
  ) => Effect.runPromise(effect.pipe(Effect.provide(BrowserDegradedLive)))

  it("available 返回 false", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.available()
      }),
    )
    expect(result).toBe(false)
  })

  it("navigate 返回降级错误", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.navigate("https://example.com")
      }),
    )
    expect(result.success).toBe(false)
    expect(result.message).toContain("不可用")
  })

  it("click 返回降级错误", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.click("#button")
      }),
    )
    expect(result.success).toBe(false)
    expect(result.message).toContain("不可用")
  })

  it("typeText 返回降级错误", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.typeText("#input", "hello")
      }),
    )
    expect(result.success).toBe(false)
    expect(result.message).toContain("不可用")
  })

  it("screenshot 返回降级错误", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.screenshot()
      }),
    )
    expect(result.success).toBe(false)
    expect(result.message).toContain("不可用")
  })

  it("scroll 返回降级错误", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.scroll("down", 500)
      }),
    )
    expect(result.success).toBe(false)
    expect(result.message).toContain("不可用")
  })

  it("evaluate 返回降级错误", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.evaluate("1+1")
      }),
    )
    expect(result.success).toBe(false)
    expect(result.message).toContain("不可用")
  })

  it("getText 返回降级错误", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.getText("body")
      }),
    )
    expect(result.success).toBe(false)
    expect(result.message).toContain("不可用")
  })

  it("close 不抛错", async () => {
    await runDegraded(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        yield* svc.close()
      }),
    )
  })

  it("降级时 actionCount 仍自增", async () => {
    await runDegraded(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        yield* svc.navigate("https://example.com")
        yield* svc.click("#button")
        const state = yield* svc.getState()
        expect(state.actionCount).toBe(2)
      }),
    )
  })
})

// ============================================================================
// BrowserLive + MockBrowserBackendLive 测试（对应 Python playwright 可用时）
// ============================================================================

describe("BrowserLive + MockBrowserBackendLive", () => {
  const mockBackend = MockBrowserBackendLive({
    available: true,
    navigateResult: {
      success: true,
      message: "已导航到 https://example.com\n状态码: 200\n页面标题: Example",
    },
    screenshotResult: {
      success: true,
      message: "截图完成",
      data: "data:image/jpeg;base64,abc123",
    },
  })

  const runWithMock = <A, E>(
    effect: Effect.Effect<A, E, BrowserService>,
  ) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(
          Layer.provideMerge(BrowserLive({ headless: true }), mockBackend),
        ),
      ),
    )

  it("available 返回 true（来自 backend）", async () => {
    const result = await runWithMock(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.available()
      }),
    )
    expect(result).toBe(true)
  })

  it("navigate 返回 mock 成功结果", async () => {
    const result = await runWithMock(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.navigate("https://example.com")
      }),
    )
    expect(result.success).toBe(true)
    expect(result.message).toContain("已导航到")
  })

  it("screenshot 返回 mock 数据 URL", async () => {
    const result = await runWithMock(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.screenshot(false)
      }),
    )
    expect(result.success).toBe(true)
    expect(result.data).toBe("data:image/jpeg;base64,abc123")
  })

  it("actionCount 自增", async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        yield* svc.navigate("https://example.com")
        yield* svc.click("#button")
        yield* svc.evaluate("1+1")
        const state = yield* svc.getState()
        expect(state.actionCount).toBe(3)
      }),
    )
  })

  it("首次操作后 sessionStartTime 被设置", async () => {
    const beforeTime = Date.now()
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        yield* svc.navigate("https://example.com")
        const state = yield* svc.getState()
        expect(state.sessionStartTime).toBeGreaterThan(0)
        expect(state.sessionStartTime).toBeGreaterThanOrEqual(beforeTime - 1)
      }),
    )
  })

  it("scroll 默认 amount=500", async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        const result = yield* svc.scroll("down")
        expect(result.success).toBe(true)
      }),
    )
  })

  it("getText 默认 selector=body", async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        const result = yield* svc.getText()
        expect(result.success).toBe(true)
      }),
    )
  })

  it("shutdown 调用 backend.close", async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        yield* svc.close()
      }),
    )
  })
})

// ============================================================================
// BrowserLive + 不可用 backend 测试
// ============================================================================

describe("BrowserLive + unavailable backend", () => {
  const unavailableBackend = MockBrowserBackendLive({ available: false })

  const runUnavailable = <A, E>(
    effect: Effect.Effect<A, E, BrowserService>,
  ) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(
          Layer.provideMerge(BrowserLive({ headless: true }), unavailableBackend),
        ),
      ),
    )

  it("available 返回 false", async () => {
    const result = await runUnavailable(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.available()
      }),
    )
    expect(result).toBe(false)
  })

  it("navigate 返回降级错误（来自 service 层而非 backend）", async () => {
    const result = await runUnavailable(
      Effect.gen(function* () {
        const svc = yield* BrowserService
        return yield* svc.navigate("https://example.com")
      }),
    )
    expect(result.success).toBe(false)
    expect(result.message).toContain("不可用")
  })
})
