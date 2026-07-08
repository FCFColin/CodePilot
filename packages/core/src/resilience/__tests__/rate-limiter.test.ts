// rate-limiter.test.ts — T4.2.3: Rate Limiter 令牌桶单元测试
// 覆盖 aiolimiter AsyncLimiter(10, 60) 等价语义
//
// 测试策略:
// - 注入虚拟时钟（now 函数）避免真实 sleep
// - 注入虚拟 sleep（不阻塞，仅推进虚拟时钟）
// - 验证滑动窗口算法的边界

import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import {
  makeRateLimiter,
  rateLimit,
  rateLimiterLayer,
  RateLimiter,
  withRateLimiter,
} from "../rate-limiter"

// ============================================================================
// 虚拟时钟 + 虚拟 sleep 辅助
// ============================================================================

function virtualClock() {
  let t = 1000 // 起始非零避免边界歧义
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms
    },
    set: (ms: number) => {
      t = ms
    },
  }
}

/**
 * 创建一个虚拟时钟 + 配套 sleep
 * sleep 会自动推进虚拟时钟（与真实 Effect.sleep 行为一致）
 */
function virtualTime() {
  const clk = virtualClock()
  return {
    now: clk.now,
    advance: clk.advance,
    set: clk.set,
    sleep: (ms: number) =>
      Effect.sync(() => {
        clk.advance(ms)
      }),
  }
}

// ============================================================================
// 构造
// ============================================================================

describe("makeRateLimiter - 构造", () => {
  it("创建限流器实例", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 5, periodMs: 1000, now: vt.now, sleep: vt.sleep }),
    )
    expect(limiter).toBeDefined()
    expect(limiter.options.count).toBe(5)
    expect(limiter.options.periodMs).toBe(1000)
    expect(limiter.acquire).toBeDefined()
    expect(limiter.getCount).toBeDefined()
  })

  it("count <= 0 时抛 RangeError", () => {
    expect(() =>
      makeRateLimiter({ count: 0, periodMs: 1000 }),
    ).toThrow(RangeError)
  })

  it("periodMs <= 0 时抛 RangeError", () => {
    expect(() =>
      makeRateLimiter({ count: 5, periodMs: 0 }),
    ).toThrow(RangeError)
  })

  it("默认 (10, 60) 配置: AIOLimiter 等价语义", async () => {
    const vt = virtualTime()
    // 对应 Python AsyncLimiter(10, 60): 10 个令牌 / 60 秒补充
    const limiter = await Effect.runPromise(
      makeRateLimiter({
        count: 10,
        periodMs: 60_000,
        now: vt.now,
        sleep: vt.sleep,
      }),
    )
    expect(limiter.options.count).toBe(10)
    expect(limiter.options.periodMs).toBe(60_000)
  })
})

// ============================================================================
// 配额内立即放行
// ============================================================================

describe("配额内立即放行", () => {
  it("初始 getCount=0", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 5, periodMs: 1000, now: vt.now, sleep: vt.sleep }),
    )
    expect(await Effect.runPromise(limiter.getCount)).toBe(0)
  })

  it("count 次内全部立即放行（无需 sleep）", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 3, periodMs: 1000, now: vt.now, sleep: vt.sleep }),
    )
    const start = vt.now()
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    const elapsed = vt.now() - start
    expect(elapsed).toBe(0)
    expect(await Effect.runPromise(limiter.getCount)).toBe(3)
  })

  it("acquire 后 getCount 递增", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 10, periodMs: 1000, now: vt.now, sleep: vt.sleep }),
    )
    await Effect.runPromise(limiter.acquire)
    expect(await Effect.runPromise(limiter.getCount)).toBe(1)
    await Effect.runPromise(limiter.acquire)
    expect(await Effect.runPromise(limiter.getCount)).toBe(2)
    await Effect.runPromise(limiter.acquire)
    expect(await Effect.runPromise(limiter.getCount)).toBe(3)
  })
})

// ============================================================================
// 超过配额等待
// ============================================================================

describe("超过配额等待", () => {
  it("第 count+1 次调用等待至窗口过期", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 3, periodMs: 100, now: vt.now, sleep: vt.sleep }),
    )
    // 用完 3 个令牌
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)

    const before = vt.now()
    // 第 4 次应等待 ~100ms
    await Effect.runPromise(limiter.acquire)
    const elapsed = vt.now() - before
    expect(elapsed).toBeGreaterThanOrEqual(100)
  })

  it("等待后 getCount 反映新窗口状态", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 2, periodMs: 100, now: vt.now, sleep: vt.sleep }),
    )
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    expect(await Effect.runPromise(limiter.getCount)).toBe(2)
    await Effect.runPromise(limiter.acquire) // 触发 sleep + 推进时钟
    // 等待后最早的时间戳已过期，新窗口内有 1 个时间戳
    expect(await Effect.runPromise(limiter.getCount)).toBe(1)
  })
})

// ============================================================================
// 滑动窗口算法特性
// ============================================================================

describe("滑动窗口算法特性", () => {
  it("窗口过期后配额恢复", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 2, periodMs: 100, now: vt.now, sleep: vt.sleep }),
    )
    // 用完配额
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    expect(await Effect.runPromise(limiter.getCount)).toBe(2)

    // 推进时钟使所有时间戳过期
    vt.advance(101)
    expect(await Effect.runPromise(limiter.getCount)).toBe(0)

    // 应立即放行
    const start = vt.now()
    await Effect.runPromise(limiter.acquire)
    expect(vt.now() - start).toBe(0)
  })

  it("getCount 随时间衰减（部分时间戳过期）", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 10, periodMs: 100, now: vt.now, sleep: vt.sleep }),
    )
    await Effect.runPromise(limiter.acquire)
    vt.advance(40)
    await Effect.runPromise(limiter.acquire)
    vt.advance(40)
    await Effect.runPromise(limiter.acquire)
    // 此时 3 个时间戳都在窗口内（窗口起点 vt.now()-100 = -20，全部 > -20）
    expect(await Effect.runPromise(limiter.getCount)).toBe(3)

    // 推进 30ms: 第一个时间戳（80ms 前）已过期（窗口为 110-100=10, 第一个 ts=0 < 10）
    vt.advance(30)
    expect(await Effect.runPromise(limiter.getCount)).toBe(2)
  })

  it("count=1 时连续调用串行化", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 1, periodMs: 50, now: vt.now, sleep: vt.sleep }),
    )
    const start = vt.now()
    await Effect.runPromise(limiter.acquire) // 立即
    await Effect.runPromise(limiter.acquire) // 等待 ~51ms
    await Effect.runPromise(limiter.acquire) // 再等待 ~51ms
    const elapsed = vt.now() - start
    expect(elapsed).toBeGreaterThanOrEqual(100)
  })

  it("多次循环 acquire 在窗口边界正确放行", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 2, periodMs: 100, now: vt.now, sleep: vt.sleep }),
    )
    // 第 1 轮
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    // 第 2 轮: 等待 ~100ms
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    // 第 3 轮: 再等待 ~100ms
    await Effect.runPromise(limiter.acquire)
    await Effect.runPromise(limiter.acquire)
    expect(await Effect.runPromise(limiter.getCount)).toBe(2)
  })
})

// ============================================================================
// withRateLimiter 包装
// ============================================================================

describe("withRateLimiter", () => {
  it("包装 Effect 并共享 limiter 计数", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 5, periodMs: 1000, now: vt.now, sleep: vt.sleep }),
    )
    const r = await Effect.runPromise(withRateLimiter(Effect.succeed("hello"), limiter))
    expect(r).toBe("hello")
    expect(await Effect.runPromise(limiter.getCount)).toBe(1)
  })

  it("多次 withRateLimiter 累计计数", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 10, periodMs: 1000, now: vt.now, sleep: vt.sleep }),
    )
    await Effect.runPromise(withRateLimiter(Effect.succeed("a"), limiter))
    await Effect.runPromise(withRateLimiter(Effect.succeed("b"), limiter))
    await Effect.runPromise(withRateLimiter(Effect.succeed("c"), limiter))
    expect(await Effect.runPromise(limiter.getCount)).toBe(3)
  })

  it("超过 count 时 withRateLimiter 也会等待", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 2, periodMs: 50, now: vt.now, sleep: vt.sleep }),
    )
    const start = vt.now()
    await Effect.runPromise(withRateLimiter(Effect.succeed(1), limiter))
    await Effect.runPromise(withRateLimiter(Effect.succeed(2), limiter))
    await Effect.runPromise(withRateLimiter(Effect.succeed(3), limiter)) // 触发 sleep
    await Effect.runPromise(withRateLimiter(Effect.succeed(4), limiter)) // 再触发 sleep
    const elapsed = vt.now() - start
    expect(elapsed).toBeGreaterThanOrEqual(50)
  })

  it("withRateLimiter 透传原 Effect 的错误", async () => {
    const vt = virtualTime()
    const limiter = await Effect.runPromise(
      makeRateLimiter({ count: 5, periodMs: 1000, now: vt.now, sleep: vt.sleep }),
    )
    await expect(
      Effect.runPromise(
        withRateLimiter(Effect.fail(new Error("inner fail")), limiter),
      ),
    ).rejects.toThrow("inner fail")
    // 失败也占用令牌（与 acquire 行为一致）
    expect(await Effect.runPromise(limiter.getCount)).toBe(1)
  })
})

// ============================================================================
// rateLimit 便捷函数
// ============================================================================

describe("rateLimit 便捷函数", () => {
  it("首次调用立即放行", async () => {
    const vt = virtualTime()
    let calls = 0
    const eff = Effect.gen(function* () {
      calls++
      return calls
    })
    const r = await Effect.runPromise(
      rateLimit(eff, { count: 5, periodMs: 1000, now: vt.now, sleep: vt.sleep }),
    )
    expect(r).toBe(1)
    expect(calls).toBe(1)
  })

  it("rateLimit 内部共享 limiter（同一 Effect.repeat 共享状态）", async () => {
    const vt = virtualTime()
    let calls = 0
    const eff = Effect.sync(() => {
      calls++
      return calls
    })
    const limited = rateLimit(eff, { count: 2, periodMs: 50, now: vt.now, sleep: vt.sleep })
    // 4 次：前 2 次立即，后 2 次等待
    const start = vt.now()
    await Effect.runPromise(limited)
    await Effect.runPromise(limited)
    await Effect.runPromise(limited)
    await Effect.runPromise(limited)
    const elapsed = vt.now() - start
    expect(calls).toBe(4)
    expect(elapsed).toBeGreaterThanOrEqual(50)
  })
})

// ============================================================================
// Context.Tag Layer
// ============================================================================

describe("RateLimiter Context.Tag", () => {
  it("RateLimiter Tag 可通过 Layer 装配", async () => {
    const vt = virtualTime()
    const layer = rateLimiterLayer({
      count: 3,
      periodMs: 1000,
      now: vt.now,
      sleep: vt.sleep,
    })

    const program = Effect.gen(function* () {
      const limiter = yield* RateLimiter
      expect(limiter.options.count).toBe(3)
      yield* limiter.acquire
      const count = yield* limiter.getCount
      return count
    })

    const count = await Effect.runPromise(Effect.provide(program, layer))
    expect(count).toBe(1)
  })
})

// ============================================================================
// 非法配置
// ============================================================================

describe("非法配置", () => {
  it("count 为负数抛 RangeError", () => {
    expect(() =>
      makeRateLimiter({ count: -1, periodMs: 1000 }),
    ).toThrow(RangeError)
  })

  it("periodMs 为负数抛 RangeError", () => {
    expect(() =>
      makeRateLimiter({ count: 5, periodMs: -1 }),
    ).toThrow(RangeError)
  })
})
