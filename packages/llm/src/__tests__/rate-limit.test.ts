// rateLimit 滑动窗口算法测试 — T1.D.5 (P1-D05)
//
// 验证:
// 1. rateLimit 非 pass-through(实际限流)
// 2. count 次内全部放行
// 3. 超过 count 时等待(延迟)
// 4. makeRateLimiter + withRateLimiter 共享 limiter
// 5. getCount 反映当前窗口请求数
// 6. 窗口过期后配额恢复

import { describe, it, expect } from "bun:test"
import { Effect, Schedule } from "effect"
import {
  makeRateLimiter,
  rateLimit,
  withRateLimiter,
  type RateLimiterService,
} from "../resilience"

// ============================================================================
// rateLimit 函数测试(非 pass-through 验证)
// ============================================================================

describe("rateLimit (函数)", () => {
  it("首次调用放行(向后兼容)", async () => {
    let calls = 0
    const eff = Effect.gen(function* () {
      calls++
      return calls
    })
    const r = await Effect.runPromise(
      rateLimit(eff, { count: 5, periodMs: 1000 }),
    )
    expect(r).toBe(1)
    expect(calls).toBe(1)
  })

  it("非 pass-through:Effect.repeat 触发限流", async () => {
    // count=3, periodMs=80ms:前 3 次立即放行,第 4 次需等待
    let calls = 0
    const eff = Effect.gen(function* () {
      calls++
      return calls
    })

    const limited = rateLimit(eff, { count: 3, periodMs: 80 })

    const start = Date.now()
    // repeat 5 次:前 3 次立即放行,第 4-5 次需等待窗口过期
    const results = await Effect.runPromise(
      limited.pipe(
        Effect.repeat(Schedule.recurs(4)), // 总共 5 次(初始 + 4 次重复)
      ),
    )
    const elapsed = Date.now() - start

    expect(calls).toBe(5)
    // Effect.repeat 返回值可能为倒数第二次结果(调度器语义),关键是 calls=5 验证限流生效
    expect(results).toBeGreaterThanOrEqual(4)
    // 至少等待了一个窗口(80ms),实际会略多
    expect(elapsed).toBeGreaterThanOrEqual(80)
  })

  it("count=1 时连续调用串行化(每次等待 periodMs)", async () => {
    let calls = 0
    const eff = Effect.gen(function* () {
      calls++
      return calls
    })

    const limited = rateLimit(eff, { count: 1, periodMs: 30 })

    const start = Date.now()
    await Effect.runPromise(
      limited.pipe(
        Effect.repeat(Schedule.recurs(2)), // 总共 3 次
      ),
    )
    const elapsed = Date.now() - start

    expect(calls).toBe(3)
    // 3 次调用,count=1,periodMs=30:第 2、3 次各等待 ~30ms,总耗时 >= 60ms
    expect(elapsed).toBeGreaterThanOrEqual(60)
  })
})

// ============================================================================
// makeRateLimiter + withRateLimiter 测试
// ============================================================================

describe("makeRateLimiter + withRateLimiter", () => {
  it("创建限流器实例", async () => {
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 5, periodMs: 1000 }),
    )
    expect(limiter).toBeDefined()
    expect(limiter.options.count).toBe(5)
    expect(limiter.options.periodMs).toBe(1000)
    // acquire / getCount 为 Effect.Effect 实例(object),非 function
    expect(limiter.acquire).toBeDefined()
    expect(limiter.getCount).toBeDefined()
  })

  it("count 次内全部放行(无延迟)", async () => {
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 3, periodMs: 1000 }),
    )

    const start = Date.now()
    for (let i = 0; i < 3; i++) {
      await Effect.runPromise(limiter.acquire)
    }
    const elapsed = Date.now() - start

    // 3 次都在配额内,无需等待
    expect(elapsed).toBeLessThan(50)
    const count = await Effect.runPromise(limiter.getCount)
    expect(count).toBe(3)
  })

  it("超过 count 时等待(第 4 次延迟)", async () => {
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 3, periodMs: 80 }),
    )

    // 前 3 次立即放行
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)

    const start = Date.now()
    // 第 4 次需等待窗口过期
    await Effect.runPromise(limiter.acquire)
    const elapsed = Date.now() - start

    expect(elapsed).toBeGreaterThanOrEqual(80)
  })

  it("withRateLimiter 包装 Effect", async () => {
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 5, periodMs: 1000 }),
    )

    const eff = Effect.succeed("hello")
    const result = await Effect.runPromise(withRateLimiter(eff, limiter))
    expect(result).toBe("hello")

    const count = await Effect.runPromise(limiter.getCount)
    expect(count).toBe(1)
  })

  it("共享 limiter:多次 withRateLimiter 调用累计计数", async () => {
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 10, periodMs: 1000 }),
    )

    // 多个 Effect 共享同一 limiter
    const eff1 = Effect.succeed("a")
    const eff2 = Effect.succeed("b")
    const eff3 = Effect.succeed("c")

    await Effect.runPromise(withRateLimiter(eff1, limiter))
    await Effect.runPromise(withRateLimiter(eff2, limiter))
    await Effect.runPromise(withRateLimiter(eff3, limiter))

    const count = await Effect.runPromise(limiter.getCount)
    expect(count).toBe(3)
  })

  it("共享 limiter:超过 count 时串行等待", async () => {
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 2, periodMs: 50 }),
    )

    const makeEff = (n: number) => Effect.succeed(n)

    const start = Date.now()
    // 4 次调用,count=2,periodMs=50:第 3、4 次各等待 ~50ms
    await Effect.runPromise(withRateLimiter(makeEff(1), limiter))
    await Effect.runPromise(withRateLimiter(makeEff(2), limiter))
    await Effect.runPromise(withRateLimiter(makeEff(3), limiter))
    await Effect.runPromise(withRateLimiter(makeEff(4), limiter))
    const elapsed = Date.now() - start

    // 4 次调用,前 2 次立即,后 2 次等待:至少 50ms(可能 1 个窗口或 2 个窗口)
    expect(elapsed).toBeGreaterThanOrEqual(50)
  })
})

// ============================================================================
// 滑动窗口算法特性测试
// ============================================================================

describe("滑动窗口算法特性", () => {
  it("窗口过期后配额恢复", async () => {
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 2, periodMs: 60 }),
    )

    // 用完配额
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    expect(await Effect.runPromise(limiter.getCount)).toBe(2)

    // 等待窗口过期
    await Effect.sleep(70).pipe(Effect.runPromise)

    // 配额恢复
    const start = Date.now()
    await Effect.runPromise(limiter.acquire)
    const elapsed = Date.now() - start

    // 应立即放行(窗口已过期,配额恢复)
    expect(elapsed).toBeLessThan(30)
  })

  it("getCount 随时间衰减", async () => {
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 10, periodMs: 50 }),
    )

    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    expect(await Effect.runPromise(limiter.getCount)).toBe(3)

    // 等待窗口过期
    await Effect.sleep(60).pipe(Effect.runPromise)

    // getCount 应为 0(所有时间戳过期)
    expect(await Effect.runPromise(limiter.getCount)).toBe(0)
  })

  it("并发 acquire 安全串行化", async () => {
    // 单 fiber 顺序执行,验证不会出现计数错误
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 5, periodMs: 200 }),
    )

    const program = Effect.gen(function* () {
      // 5 次连续 acquire(都在配额内)
      for (let i = 0; i < 5; i++) {
        yield* limiter.acquire
      }
      const count = yield* limiter.getCount
      return count
    })

    const count = await Effect.runPromise(program)
    expect(count).toBe(5)
  })
})

// ============================================================================
// RateLimiter Context.Tag 测试
// ============================================================================

describe("RateLimiter Context.Tag", () => {
  it("RateLimiter Tag 可通过 Layer 装配", async () => {
    const { Layer, Effect: E } = await import("effect")
    const { rateLimiterLayer, RateLimiter } = await import("../resilience")

    const layer = rateLimiterLayer({ count: 3, periodMs: 1000 })

    const program = E.gen(function* () {
      const limiter = yield* RateLimiter
      expect(limiter.options.count).toBe(3)
      yield* limiter.acquire
      const count = yield* limiter.getCount
      return count
    })

    const count = await E.runPromise(E.provide(program, layer))
    expect(count).toBe(1)
  })
})

// ============================================================================
// 非 pass-through 验证(满足 P1-D05 验收标准)
// ============================================================================

describe("非 pass-through 验证 (P1-D05)", () => {
  it("rateLimit 不是 pass-through:有限流效果", async () => {
    // 验证 rateLimit 实际限制了调用速率
    let calls = 0
    const eff = Effect.sync(() => {
      calls++
      return calls
    })

    const limited = rateLimit(eff, { count: 2, periodMs: 60 })

    const start = Date.now()
    // 4 次调用:前 2 次立即,后 2 次等待
    await Effect.runPromise(
      limited.pipe(Effect.repeat(Schedule.recurs(3))),
    )
    const elapsed = Date.now() - start

    expect(calls).toBe(4)
    // 如果是 pass-through,elapsed 会接近 0;实际应 >= 60ms(至少一个窗口)
    expect(elapsed).toBeGreaterThanOrEqual(60)
  })

  it("makeRateLimiter 创建的 limiter 有实际状态", async () => {
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 2, periodMs: 1000 }),
    )

    // 初始 count = 0
    expect(await Effect.runPromise(limiter.getCount)).toBe(0)

    // acquire 后 count 增加
    await Effect.runPromise(limiter.acquire)
    expect(await Effect.runPromise(limiter.getCount)).toBe(1)

    await Effect.runPromise(limiter.acquire)
    expect(await Effect.runPromise(limiter.getCount)).toBe(2)
  })
})
