import { describe, it, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Schema } from "effect"
import {
  ModelRegistryService,
  ModelRegistryLive,
  ModelRegistryPricingLive,
  listBuiltinModels,
  listBuiltinModelSnapshots,
} from "../registry"
import { ModelInfo, ModelPricing, ModelCapabilities } from "../schema"
import { PricingProvider } from "../../telemetry/cost-service"
import { CostService, CostLive } from "../../telemetry/cost-service"

const runWithRegistry = <A, E>(
  eff: Effect.Effect<A, E, ModelRegistryService>,
) => Effect.runPromise(Effect.provide(eff, ModelRegistryLive))

describe("ModelRegistryService Live", () => {
  it("内置目录加载 12 个模型", async () => {
    const models = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        return yield* r.listModels()
      }),
    )
    expect(models.length).toBe(12)
    const names = models.map((m) => m.name)
    expect(names).toContain("deepseek-chat")
    expect(names).toContain("claude-sonnet-4-20250514")
    expect(names).toContain("gpt-4o")
    expect(names).toContain("o1-mini")
  })

  it("getModel 按规范名查找", async () => {
    const m = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        return yield* r.getModel("gpt-4o")
      }),
    )
    expect(m).not.toBeNull()
    expect(m!.name).toBe("gpt-4o")
    expect(m!.provider).toBe("openai")
    expect(m!.context_window).toBe(128000)
  })

  it("getModel 按别名解析", async () => {
    const m = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        return yield* r.getModel("deepseek-r1")
      }),
    )
    expect(m).not.toBeNull()
    expect(m!.name).toBe("deepseek-reasoner")
  })

  it("resolveAlias 返回规范名", async () => {
    const canonical = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        return yield* r.resolveAlias("claude-sonnet-4")
      }),
    )
    expect(canonical).toBe("claude-sonnet-4-20250514")
  })

  it("未注册别名 resolveAlias 返回原名", async () => {
    const name = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        return yield* r.resolveAlias("unknown")
      }),
    )
    expect(name).toBe("unknown")
  })

  it("getModel 未找到返回 null", async () => {
    const m = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        return yield* r.getModel("not-a-real-model")
      }),
    )
    expect(m).toBeNull()
  })

  it("getPricing 命中已注册模型", async () => {
    const p = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        return yield* r.getPricing("gpt-4o")
      }),
    )
    expect(p.input).toBe(2.5)
    expect(p.output).toBe(10.0)
    expect(p.cache_read).toBe(1.25)
  })

  it("getPricing 别名解析后命中", async () => {
    const p = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        return yield* r.getPricing("claude-sonnet-4")
      }),
    )
    expect(p.input).toBe(3.0)
    expect(p.output).toBe(15.0)
  })

  it("getPricing 未命中返回默认定价", async () => {
    const p = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        return yield* r.getPricing("unknown-model")
      }),
    )
    expect(p.input).toBe(0.5)
    expect(p.output).toBe(2.0)
  })

  it("listByProvider 过滤 anthropic 模型", async () => {
    const list = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        return yield* r.listByProvider("anthropic")
      }),
    )
    expect(list.length).toBe(3)
    list.forEach((m) => expect(m.provider).toBe("anthropic"))
  })

  it("register 注册新模型并可查询", async () => {
    const result = await runWithRegistry(
      Effect.gen(function* () {
        const r = yield* ModelRegistryService
        yield* r.register(
          new ModelInfo({
            name: "test-model",
            display_name: "Test",
            provider: "test",
            context_window: 8000,
            max_output_tokens: 1024,
            pricing: new ModelPricing({ input: 1.0, output: 5.0 } as any),
            capabilities: new ModelCapabilities({} as any),
            aliases: ["test-alias"],
          } as any),
        )
        return yield* r.getModel("test-alias")
      }),
    )
    expect(result).not.toBeNull()
    expect(result!.name).toBe("test-model")
  })
})

describe("ModelInfo Schema (解码与构造)", () => {
  it("Schema 构造使用默认值", () => {
    const m = new ModelInfo({ name: "minimal" } as any)
    expect(m.name).toBe("minimal")
    expect(m.display_name).toBe("")
    expect(m.context_window).toBe(128000)
    expect(m.max_output_tokens).toBe(8192)
    expect(m.pricing.input).toBe(0.0)
    expect(m.capabilities.tool_call).toBe(true)
    expect(m.capabilities.vision).toBe(false)
    expect(m.aliases).toEqual([])
  })

  it("Schema 解码 JSON 字符串", () => {
    const json = {
      name: "x",
      display_name: "X",
      provider: "p",
      context_window: 32000,
      max_output_tokens: 4096,
      pricing: { input: 1.5, output: 6.0, cache_read: 0, cache_write: 0 },
      capabilities: { tool_call: true, vision: true, reasoning: false, streaming: true, prompt_cache: false },
      aliases: ["x-1"],
    }
    const result = Schema.decodeUnknownSync(ModelInfo)(json)
    expect(result.name).toBe("x")
    expect(result.pricing.input).toBe(1.5)
    expect(result.capabilities.vision).toBe(true)
    expect(result.aliases).toEqual(["x-1"])
  })
})

describe("listBuiltinModels / listBuiltinModelSnapshots", () => {
  it("listBuiltinModels 返回 ModelInfo 实例数组", () => {
    const list = listBuiltinModels()
    expect(list.length).toBe(12)
    expect(list[0]).toBeInstanceOf(ModelInfo)
  })

  it("listBuiltinModelSnapshots 返回快照对象", () => {
    const list = listBuiltinModelSnapshots()
    expect(list.length).toBe(12)
    expect(list[0].name).toBeDefined()
    expect(list[0].pricing.input).toBeDefined()
    expect(list[0].capabilities.toolCall).toBe(true)
  })
})

describe("ModelRegistryPricingLive (适配为 PricingProvider)", () => {
  it("通过 ModelRegistry 取价注入 CostService", async () => {
    // 层依赖关系:
    //   ModelRegistryLive provides ModelRegistryService
    //   ModelRegistryPricingLive requires ModelRegistryService, provides PricingProvider
    //   CostLive requires PricingProvider, provides CostService
    // 使用 Layer.provideMerge 链式注入, 保留所有服务在输出中
    const pricingLayer = Layer.provideMerge(ModelRegistryPricingLive, ModelRegistryLive)
    const fullLayer = Layer.provideMerge(CostLive, pricingLayer)
    const cost = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const c = yield* CostService
          return yield* c.estimateCost({
            model: "gpt-4o",
            inputTokens: 1_000_000,
            outputTokens: 0,
          })
        }),
        fullLayer,
      ),
    )
    // gpt-4o input = $2.5/1M → 1M tokens = $2.5
    expect(cost).toBeCloseTo(2.5, 5)
  })

  it("PricingProvider 经 ModelRegistry 返回默认定价 (未知模型)", async () => {
    const pricingLayer = Layer.provideMerge(ModelRegistryPricingLive, ModelRegistryLive)
    const p = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const pp = yield* PricingProvider
          return yield* pp.getPricing("totally-unknown")
        }),
        pricingLayer,
      ),
    )
    expect(p.input).toBe(0.5)
    expect(p.output).toBe(2.0)
  })
})
