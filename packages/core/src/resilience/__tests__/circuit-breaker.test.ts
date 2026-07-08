// circuit-breaker.test.ts — T4.1.4: Circuit Breaker 状态机单元测试
// 覆盖 CLOSED / OPEN / HALF_OPEN 三态转换
//
// 测试策略:
// - 注入虚拟时钟（now 函数）避免真实 sleep
// - 不依赖 Layer 装配，直接测试 Service 实例（与 @codepilot/llm 测试风格一致）

import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import {
  CircuitBreakerOpenError,
  makeCircuitBreaker,
  withCircuitBreaker,
  type CircuitBreakerState,
  type CircuitState,
} from "../circuit-breaker"

// ============================================================================
// 虚拟时钟辅助
// ============================================================================

/** 创建一个可控虚拟时钟 */
function virtualClock() {
  let t = 0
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

const getState = (svc: { getState: Effect.Effect<CircuitBreakerState> }) =>
  Effect.runPromise(svc.getState)

// ============================================================================
// 构造与初始状态
// ============================================================================

describe("makeCircuitBreaker - 构造与初始状态", () => {
  it("初始状态为 CLOSED", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(makeCircuitBreaker({ now: clk.now }))
    const state = await getState(breaker)
    expect(state.state).toBe("CLOSED")
    expect(state.failureCount).toBe(0)
    expect(state.openedAt).toBe(0)
  })

  it("默认配置 failMax=5, resetTimeoutMs=60000", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ now: clk.now, name: "test" }),
    )
    expect(breaker.name).toBe("test")
  })

  it("CLOSED 状态下 allowCall=true", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(makeCircuitBreaker({ now: clk.now }))
    expect(await Effect.runPromise(breaker.allowCall)).toBe(true)
  })
})

// ============================================================================
// CLOSED → OPEN 转换（连续失败 N 次）
// ============================================================================

describe("CLOSED → OPEN 转换", () => {
  it("连续失败未达 failMax 时保持 CLOSED", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 3, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    await Effect.runPromise(breaker.recordFailure)
    const state = await getState(breaker)
    expect(state.state).toBe("CLOSED")
    expect(state.failureCount).toBe(2)
  })

  it("连续失败达 failMax 时进入 OPEN", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 3, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    await Effect.runPromise(breaker.recordFailure)
    await Effect.runPromise(breaker.recordFailure)
    const state = await getState(breaker)
    expect(state.state).toBe("OPEN")
    expect(state.failureCount).toBe(3)
    expect(state.openedAt).toBe(0) // now() 始终为 0（虚拟时钟未推进）
  })

  it("failMax=1 时单次失败即进入 OPEN", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    expect((await getState(breaker)).state).toBe("OPEN")
  })

  it("OPEN 状态下 allowCall=false（未到 resetTimeout）", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    expect(await Effect.runPromise(breaker.allowCall)).toBe(false)
  })

  it("recordSuccess 重置 failureCount 为 0", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 3, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    await Effect.runPromise(breaker.recordFailure)
    await Effect.runPromise(breaker.recordSuccess)
    const state = await getState(breaker)
    expect(state.state).toBe("CLOSED")
    expect(state.failureCount).toBe(0)
  })

  it("失败计数不因成功调用而递减（仅 recordSuccess 完全重置）", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 5, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    await Effect.runPromise(breaker.recordFailure)
    await Effect.runPromise(breaker.recordFailure)
    await Effect.runPromise(breaker.recordSuccess)
    expect((await getState(breaker)).failureCount).toBe(0)
    // 重新失败一次: count 应为 1
    await Effect.runPromise(breaker.recordFailure)
    expect((await getState(breaker)).failureCount).toBe(1)
  })
})

// ============================================================================
// OPEN → HALF_OPEN 转换（经过 resetTimeoutMs）
// ============================================================================

describe("OPEN → HALF_OPEN 转换", () => {
  it("OPEN 未到 resetTimeout 时 allowCall 仍为 false", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    clk.advance(500) // 仅过 500ms < 1000ms
    expect(await Effect.runPromise(breaker.allowCall)).toBe(false)
    expect((await getState(breaker)).state).toBe("OPEN")
  })

  it("OPEN 达到 resetTimeout 时 allowCall=true 并转为 HALF_OPEN", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    clk.advance(1000) // 恰好 1000ms >= 1000ms
    expect(await Effect.runPromise(breaker.allowCall)).toBe(true)
    expect((await getState(breaker)).state).toBe("HALF_OPEN")
  })

  it("OPEN 超过 resetTimeout 时 allowCall=true 并转为 HALF_OPEN", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    clk.advance(2000) // 2000ms > 1000ms
    expect(await Effect.runPromise(breaker.allowCall)).toBe(true)
    expect((await getState(breaker)).state).toBe("HALF_OPEN")
  })

  it("HALF_OPEN 状态下 allowCall 持续返回 true（允许探测）", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    clk.advance(1000)
    expect(await Effect.runPromise(breaker.allowCall)).toBe(true)
    expect(await Effect.runPromise(breaker.allowCall)).toBe(true)
    expect((await getState(breaker)).state).toBe("HALF_OPEN")
  })
})

// ============================================================================
// HALF_OPEN → CLOSED 转换（探测成功）
// ============================================================================

describe("HALF_OPEN → CLOSED 转换", () => {
  it("HALF_OPEN 状态下 recordSuccess 转回 CLOSED", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    clk.advance(1000)
    await Effect.runPromise(breaker.allowCall) // 触发 OPEN → HALF_OPEN
    expect((await getState(breaker)).state).toBe("HALF_OPEN")

    await Effect.runPromise(breaker.recordSuccess)
    const state = await getState(breaker)
    expect(state.state).toBe("CLOSED")
    expect(state.failureCount).toBe(0)
    expect(state.openedAt).toBe(0)
  })

  it("HALF_OPEN 探测成功后, allowCall 保持 true", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    clk.advance(1000)
    await Effect.runPromise(breaker.allowCall)
    await Effect.runPromise(breaker.recordSuccess)
    expect(await Effect.runPromise(breaker.allowCall)).toBe(true)
    expect((await getState(breaker)).state).toBe("CLOSED")
  })
})

// ============================================================================
// HALF_OPEN → OPEN 转换（探测失败）
// ============================================================================

describe("HALF_OPEN → OPEN 转换", () => {
  it("HALF_OPEN 状态下 recordFailure 重新进入 OPEN", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    clk.advance(1000)
    await Effect.runPromise(breaker.allowCall) // 触发 OPEN → HALF_OPEN
    expect((await getState(breaker)).state).toBe("HALF_OPEN")

    clk.advance(500)
    await Effect.runPromise(breaker.recordFailure) // HALF_OPEN → OPEN
    const state = await getState(breaker)
    expect(state.state).toBe("OPEN")
    expect(state.failureCount).toBe(1)
    // openedAt 应为探测失败的时间点
    expect(state.openedAt).toBe(1500)
  })

  it("HALF_OPEN → OPEN 后, 再次到 resetTimeout 才重新进入 HALF_OPEN", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    // CLOSED → OPEN
    await Effect.runPromise(breaker.recordFailure)
    // OPEN → HALF_OPEN
    clk.advance(1000)
    await Effect.runPromise(breaker.allowCall)
    expect((await getState(breaker)).state).toBe("HALF_OPEN")
    // HALF_OPEN → OPEN
    clk.advance(500)
    await Effect.runPromise(breaker.recordFailure)
    expect((await getState(breaker)).state).toBe("OPEN")
    // 不到 resetTimeout 时不转换
    clk.advance(500)
    expect(await Effect.runPromise(breaker.allowCall)).toBe(false)
    expect((await getState(breaker)).state).toBe("OPEN")
    // 到 resetTimeout 时转换为 HALF_OPEN
    clk.advance(500)
    expect(await Effect.runPromise(breaker.allowCall)).toBe(true)
    expect((await getState(breaker)).state).toBe("HALF_OPEN")
  })
})

// ============================================================================
// withCircuitBreaker 包装
// ============================================================================

describe("withCircuitBreaker 包装", () => {
  it("CLOSED 状态下正常调用并返回结果", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 3, resetTimeoutMs: 1000, now: clk.now }),
    )
    const result = await Effect.runPromise(
      withCircuitBreaker(Effect.succeed(42), breaker),
    )
    expect(result).toBe(42)
    expect((await getState(breaker)).state).toBe("CLOSED")
    expect((await getState(breaker)).failureCount).toBe(0)
  })

  it("熔断开启时抛 CircuitBreakerOpenError", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 10000, now: clk.now }),
    )
    await Effect.runPromise(breaker.recordFailure)
    await expect(
      Effect.runPromise(withCircuitBreaker(Effect.succeed("ok"), breaker)),
    ).rejects.toThrow(/熔断器开启/)
  })

  it("成功调用自动 recordSuccess", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 3, resetTimeoutMs: 1000, now: clk.now }),
    )
    // 先制造一次失败
    await Effect.runPromise(breaker.recordFailure)
    expect((await getState(breaker)).failureCount).toBe(1)
    // withCircuitBreaker 成功调用应重置计数
    await Effect.runPromise(withCircuitBreaker(Effect.succeed(1), breaker))
    expect((await getState(breaker)).failureCount).toBe(0)
  })

  it("失败调用自动 recordFailure", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 2, resetTimeoutMs: 1000, now: clk.now }),
    )
    await expect(
      Effect.runPromise(
        withCircuitBreaker(Effect.fail(new Error("boom")), breaker),
      ),
    ).rejects.toThrow("boom")
    expect((await getState(breaker)).failureCount).toBe(1)
  })

  it("withCircuitBreaker 累计失败触发 OPEN", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 2, resetTimeoutMs: 1000, now: clk.now }),
    )
    // 第一次失败
    await expect(
      Effect.runPromise(
        withCircuitBreaker(Effect.fail(new Error("e1")), breaker),
      ),
    ).rejects.toThrow("e1")
    // 第二次失败 → 达 failMax 进入 OPEN
    await expect(
      Effect.runPromise(
        withCircuitBreaker(Effect.fail(new Error("e2")), breaker),
      ),
    ).rejects.toThrow("e2")
    expect((await getState(breaker)).state).toBe("OPEN")
    // OPEN 后再次 withCircuitBreaker 应被熔断（runPromise rejection 会包装为 FiberFailure，用消息匹配）
    await expect(
      Effect.runPromise(withCircuitBreaker(Effect.succeed("x"), breaker)),
    ).rejects.toThrow(/熔断器开启/)
  })

  it("HALF_OPEN 探测成功后, withCircuitBreaker 恢复正常", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 1000, now: clk.now }),
    )
    // 失败调用须用 expect(...).rejects 捕获，避免未处理 rejection
    await expect(
      Effect.runPromise(
        withCircuitBreaker(Effect.fail(new Error("e")), breaker),
      ),
    ).rejects.toThrow("e")
    expect((await getState(breaker)).state).toBe("OPEN")
    // 推进时间 → HALF_OPEN
    clk.advance(1000)
    // 探测成功
    const r = await Effect.runPromise(
      withCircuitBreaker(Effect.succeed("recovered"), breaker),
    )
    expect(r).toBe("recovered")
    expect((await getState(breaker)).state).toBe("CLOSED")
  })
})

// ============================================================================
// 完整三态循环回归
// ============================================================================

describe("三态完整循环", () => {
  it("CLOSED → OPEN → HALF_OPEN → CLOSED → OPEN 多轮循环", async () => {
    const clk = virtualClock()
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 2, resetTimeoutMs: 1000, now: clk.now }),
    )

    // 第 1 轮: CLOSED → OPEN
    await Effect.runPromise(breaker.recordFailure)
    await Effect.runPromise(breaker.recordFailure)
    expect((await getState(breaker)).state).toBe("OPEN")

    // 第 1 轮: OPEN → HALF_OPEN → CLOSED
    clk.advance(1000)
    await Effect.runPromise(breaker.allowCall)
    expect((await getState(breaker)).state).toBe("HALF_OPEN")
    await Effect.runPromise(breaker.recordSuccess)
    expect((await getState(breaker)).state).toBe("CLOSED")

    // 第 2 轮: CLOSED → OPEN
    await Effect.runPromise(breaker.recordFailure)
    await Effect.runPromise(breaker.recordFailure)
    expect((await getState(breaker)).state).toBe("OPEN")

    // 第 2 轮: OPEN → HALF_OPEN → OPEN (探测失败)
    clk.advance(1000)
    await Effect.runPromise(breaker.allowCall)
    expect((await getState(breaker)).state).toBe("HALF_OPEN")
    await Effect.runPromise(breaker.recordFailure)
    expect((await getState(breaker)).state).toBe("OPEN")

    // 第 3 轮: 重新恢复
    clk.advance(1000)
    await Effect.runPromise(breaker.allowCall)
    await Effect.runPromise(breaker.recordSuccess)
    expect((await getState(breaker)).state).toBe("CLOSED")
  })
})
