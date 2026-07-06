import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import {
  CostService,
  CostLiveFull,
  estimateCostWithPricing,
} from "../service"
import {
  DEFAULT_PRICING,
  FALLBACK_PRICE_TABLE,
  type UsageRecord,
} from "../types"

const runWithCostFull = <A, E>(
  eff: Effect.Effect<A, E, CostService>,
) => Effect.runPromise(Effect.provide(eff, CostLiveFull))

const sampleRecord = (model: string, inputTokens: number, outputTokens: number): UsageRecord => ({
  model,
  inputTokens,
  outputTokens,
  timestamp: 0,
})

describe("estimateCostWithPricing (纯函数)", () => {
  it("按 $/1M tokens 计算费用", () => {
    // 1M input × $0.27 + 1M output × $1.10 = $1.37
    const cost = estimateCostWithPricing(
      { input: 0.27, output: 1.1 },
      1_000_000,
      1_000_000,
    )
    expect(cost).toBeCloseTo(1.37, 5)
  })

  it("零 tokens 返回 0", () => {
    const cost = estimateCostWithPricing(DEFAULT_PRICING, 0, 0)
    expect(cost).toBe(0)
  })
})

describe("CostService (FallbackPricingLive)", () => {
  it("recordUsage + getSessionTotals 累计多模型", async () => {
    const totals = await runWithCostFull(
      Effect.gen(function* () {
        const cost = yield* CostService
        yield* cost.recordUsage(sampleRecord("deepseek-chat", 1000, 500))
        yield* cost.recordUsage(sampleRecord("gpt-4o", 2000, 1000))
        return yield* cost.getSessionTotals()
      }),
    )
    expect(totals.numCalls).toBe(2)
    expect(totals.totalInput).toBe(3000)
    expect(totals.totalOutput).toBe(1500)
    expect(totals.byModel.length).toBe(2)
    // deepseek-chat: 1000 × 0.27 / 1M + 500 × 1.10 / 1M
    const deepseek = totals.byModel.find((m) => m.model === "deepseek-chat")
    expect(deepseek).toBeDefined()
    expect(deepseek!.cost).toBeCloseTo((1000 * 0.27 + 500 * 1.1) / 1_000_000, 8)
  })

  it("estimateCost 使用 FALLBACK_PRICE_TABLE", async () => {
    const cost = await runWithCostFull(
      Effect.gen(function* () {
        const c = yield* CostService
        return yield* c.estimateCost({ model: "gpt-4o", inputTokens: 1_000_000, outputTokens: 0 })
      }),
    )
    // gpt-4o input = $2.50/1M → 1M tokens = $2.50
    expect(cost).toBeCloseTo(2.5, 5)
  })

  it("未知模型使用 DEFAULT_PRICING", async () => {
    const cost = await runWithCostFull(
      Effect.gen(function* () {
        const c = yield* CostService
        return yield* c.estimateCost({ model: "unknown-model", inputTokens: 1_000_000, outputTokens: 0 })
      }),
    )
    // DEFAULT_PRICING.input = 0.5
    expect(cost).toBeCloseTo(0.5, 5)
  })

  it("getLastUsage 返回最近一条记录", async () => {
    const last = await runWithCostFull(
      Effect.gen(function* () {
        const c = yield* CostService
        yield* c.recordUsage(sampleRecord("gpt-4o", 100, 50))
        yield* c.recordUsage(sampleRecord("gpt-4o-mini", 200, 100))
        return yield* c.getLastUsage()
      }),
    )
    expect(last).not.toBeNull()
    expect(last!.model).toBe("gpt-4o-mini")
    expect(last!.inputTokens).toBe(200)
  })

  it("getLastUsage 无记录返回 null", async () => {
    const last = await runWithCostFull(
      Effect.gen(function* () {
        const c = yield* CostService
        return yield* c.getLastUsage()
      }),
    )
    expect(last).toBeNull()
  })

  it("reset 清空记录", async () => {
    const numCalls = await runWithCostFull(
      Effect.gen(function* () {
        const c = yield* CostService
        yield* c.recordUsage(sampleRecord("gpt-4o", 100, 50))
        yield* c.reset()
        return (yield* c.getSessionTotals()).numCalls
      }),
    )
    expect(numCalls).toBe(0)
  })

  it("formatReport 输出含关键字段", async () => {
    const report = await runWithCostFull(
      Effect.gen(function* () {
        const c = yield* CostService
        yield* c.recordUsage(sampleRecord("gpt-4o", 1234, 567))
        return yield* c.formatReport()
      }),
    )
    expect(report).toContain("Session Cost Estimate")
    expect(report).toContain("gpt-4o")
    expect(report).toContain("Total calls: 1")
    expect(report).toContain("1,234")
    expect(report).toContain("567")
  })

  it("FALLBACK_PRICE_TABLE 包含关键模型", () => {
    expect(FALLBACK_PRICE_TABLE["deepseek-chat"]).toBeDefined()
    expect(FALLBACK_PRICE_TABLE["gpt-4o"]).toBeDefined()
    expect(FALLBACK_PRICE_TABLE["claude-sonnet-4-20250514"]).toBeDefined()
  })
})
