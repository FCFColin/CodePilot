/**
 * Provider 集成测试 — T1.H.1
 *
 * 验证 Provider 注册中心与服务:
 * - PROVIDER_REGISTRY 12 个 provider 工厂完整性
 * - findProviderFactory / createProvider / listProviderIds 查询
 * - isReasoningModel / supportsPromptCache / routeMessages 路由
 * - ProviderService 状态切换 (getProvider/setProvider/getModel/setModel)
 * - ProviderUnavailableError 路径 (Fallback registry 未注册时)
 *
 * 使用 mock Layer, 不调用真实 LLM API。
 */
import { describe, it, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { provider } from "../src"
const {
  PROVIDER_REGISTRY,
  findProviderFactory,
  createProvider,
  listProviderIds,
  ProviderService,
  ProviderServiceLive,
  LLMProviderRegistry,
  LLMProviderRegistryFallbackLive,
  ProviderUnavailableError,
  isReasoningModel,
  supportsPromptCache,
  routeMessages,
  applyPromptCache,
  DEFAULT_PROVIDER_CONFIG,
} = provider
import type { ProviderConfig, ProviderType } from "../src/provider/types"
import { ConfigManager, ConfigManagerLive, ConfigOverrideStoreLive } from "../src/config"

// ============================================================================
// 辅助函数
// ============================================================================

function makeConfig(type: ProviderType, baseUrl = "https://api.test.com", model = "test-model"): ProviderConfig {
  return {
    ...DEFAULT_PROVIDER_CONFIG,
    type,
    baseUrl,
    model,
  }
}

// ============================================================================
// 测试用例
// ============================================================================

describe("Provider 集成测试 (T1.H.1)", () => {
  describe("PROVIDER_REGISTRY 完整性", () => {
    it("注册表含 12 个 provider", () => {
      expect(PROVIDER_REGISTRY.length).toBe(12)
    })

    it("listProviderIds 返回全部 12 个 ID", () => {
      const ids = listProviderIds()
      expect(ids.length).toBe(12)
      expect(ids).toContain("openai")
      expect(ids).toContain("anthropic")
      expect(ids).toContain("google")
      expect(ids).toContain("mock")
    })

    it("findProviderFactory 命中已注册 provider", () => {
      const entry = findProviderFactory("openai")
      expect(entry).toBeDefined()
      expect(entry?.id).toBe("openai")
      expect(typeof entry?.factory).toBe("function")
    })

    it("findProviderFactory 未注册类型返回 undefined", () => {
      const entry = findProviderFactory("nonexistent_provider")
      expect(entry).toBeUndefined()
    })

    it("每个 provider 都有 id 与 factory", () => {
      for (const entry of PROVIDER_REGISTRY) {
        expect(typeof entry.id).toBe("string")
        expect(entry.id.length).toBeGreaterThan(0)
        expect(typeof entry.factory).toBe("function")
      }
    })
  })

  describe("createProvider", () => {
    it("mock provider 可创建实例", async () => {
      const cfg = makeConfig("mock")
      const svc = await Effect.runPromise(createProvider(cfg))
      expect(svc).toBeDefined()
      expect(typeof svc.generate).toBe("function")
    })

    it("未注册类型 createProvider 失败", async () => {
      const cfg = { ...makeConfig("mock"), type: "nonexistent" as unknown as ProviderType }
      const result = await Effect.runPromise(Effect.either(createProvider(cfg)))
      expect(result._tag).toBe("Left")
      if (result._tag === "Left") {
        expect(String(result.left.message)).toContain("未注册的 provider 类型")
      }
    })
  })

  describe("模型能力路由", () => {
    it("isReasoningModel 识别 o1 系列", () => {
      expect(isReasoningModel("o1-preview")).toBe(true)
      expect(isReasoningModel("o3-mini")).toBe(true)
      expect(isReasoningModel("o4-mini")).toBe(true)
    })

    it("isReasoningModel 识别 deepseek-r1", () => {
      expect(isReasoningModel("deepseek-reasoner")).toBe(true)
      expect(isReasoningModel("deepseek-r1")).toBe(true)
    })

    it("isReasoningModel 识别 claude-sonnet-4", () => {
      expect(isReasoningModel("claude-sonnet-4")).toBe(true)
      expect(isReasoningModel("claude-3-7-sonnet")).toBe(true)
    })

    it("isReasoningModel 普通模型返回 false", () => {
      expect(isReasoningModel("gpt-4")).toBe(false)
      expect(isReasoningModel("gpt-3.5-turbo")).toBe(false)
    })

    it("supportsPromptCache anthropic 永远返回 true", () => {
      expect(supportsPromptCache("any-model", "anthropic")).toBe(true)
      expect(supportsPromptCache("foo", "anthropic")).toBe(true)
    })

    it("supportsPromptCache gpt-4o 命中前缀", () => {
      expect(supportsPromptCache("gpt-4o", "openai")).toBe(true)
      expect(supportsPromptCache("gpt-4-turbo", "openai")).toBe(true)
    })

    it("supportsPromptCache 不支持时返回 false", () => {
      expect(supportsPromptCache("random-model", "openai")).toBe(false)
    })

    it("routeMessages 返回 messages + extraParams", () => {
      const msgs = [
        { role: "user", content: "hello" },
        { role: "assistant", content: "hi" },
      ]
      const result = routeMessages(msgs, "openai", "gpt-4o")
      expect(Array.isArray(result.messages)).toBe(true)
      expect(typeof result.extraParams).toBe("object")
    })

    it("applyPromptCache 不支持时返回原消息", () => {
      const msgs = [{ role: "user", content: "hello" }]
      const routed = applyPromptCache(msgs, "openai", "random-model")
      expect(routed).toBe(msgs)
    })

    it("applyPromptCache 支持 provider 时添加 cache_control", () => {
      const msgs = [{ role: "user", content: "hello" }]
      const routed = applyPromptCache(msgs, "anthropic", "claude-3-5-sonnet")
      expect(Array.isArray(routed)).toBe(true)
      expect(routed.length).toBe(1)
      const content = (routed[0] as Record<string, unknown>).content
      expect(Array.isArray(content)).toBe(true)
    })
  })

  describe("LLMProviderRegistry Fallback", () => {
    it("FallbackLive 可创建 Layer", () => {
      expect(LLMProviderRegistryFallbackLive).toBeDefined()
    })

    it("未注册 provider 时 get 抛 ProviderUnavailableError", async () => {
      const program = Effect.gen(function* () {
        const reg = yield* LLMProviderRegistry
        return yield* reg.get("nonexistent")
      })
      const result = await Effect.runPromise(
        Effect.either(Effect.provide(program, LLMProviderRegistryFallbackLive)),
      )
      expect(result._tag).toBe("Left")
      if (result._tag === "Left") {
        expect(result.left._tag).toBe("ProviderUnavailableError")
      }
    })

    it("list 返回空数组 (初始无注册)", async () => {
      const program = Effect.gen(function* () {
        const reg = yield* LLMProviderRegistry
        return yield* reg.list()
      })
      const list = await Effect.runPromise(
        Effect.provide(program, LLMProviderRegistryFallbackLive),
      )
      expect(Array.isArray(list)).toBe(true)
      expect(list.length).toBe(0)
    })

    it("getActive 无激活 provider 时抛 ProviderUnavailableError", async () => {
      const program = Effect.gen(function* () {
        const reg = yield* LLMProviderRegistry
        return yield* reg.getActive()
      })
      const result = await Effect.runPromise(
        Effect.either(Effect.provide(program, LLMProviderRegistryFallbackLive)),
      )
      expect(result._tag).toBe("Left")
    })
  })

  describe("ProviderService 状态管理", () => {
    const makeLayer = () =>
      Layer.provideMerge(
        ProviderServiceLive,
        Layer.mergeAll(
          ConfigOverrideStoreLive,
          Layer.succeed(
            ConfigManager,
            ConfigManager.of({
              load: () => Effect.succeed({} as never),
              validate: () => Effect.void,
              getCurrent: () =>
                Effect.succeed({
                  provider: "openai",
                  providers: {
                    openai: { model: "gpt-4", api_key: "test" },
                  },
                } as never),
              set: () => Effect.void,
              update: () => Effect.void,
              getOverrides: () => Effect.succeed([]),
              listKeys: () => Effect.succeed([]),
            }),
          ),
        ),
      )

    it("setProvider/getProvider 切换 provider", async () => {
      const layer = makeLayer()
      const program = Effect.gen(function* () {
        const svc = yield* ProviderService
        yield* svc.setProvider("anthropic")
        return yield* svc.getProvider()
      })
      const name = await Effect.runPromise(Effect.provide(program, layer))
      expect(name).toBe("anthropic")
    })

    it("setModel/getModel 切换模型", async () => {
      const layer = makeLayer()
      const program = Effect.gen(function* () {
        const svc = yield* ProviderService
        yield* svc.setModel("claude-3-7")
        return yield* svc.getModel()
      })
      const model = await Effect.runPromise(Effect.provide(program, layer))
      expect(model).toBe("claude-3-7")
    })

    it("getState 返回 provider+model", async () => {
      const layer = makeLayer()
      const program = Effect.gen(function* () {
        const svc = yield* ProviderService
        return yield* svc.getState()
      })
      const state = await Effect.runPromise(Effect.provide(program, layer))
      expect(typeof state.provider).toBe("string")
      expect(typeof state.model).toBe("string")
    })

    it("complete 委托 LLMProviderRegistry 失败时返回 ProviderUnavailableError", async () => {
      const layer = Layer.provideMerge(
        ProviderServiceLive,
        Layer.mergeAll(
          ConfigOverrideStoreLive,
          Layer.succeed(
            ConfigManager,
            ConfigManager.of({
              load: () => Effect.succeed({} as never),
              validate: () => Effect.void,
              getCurrent: () =>
                Effect.succeed({
                  provider: "openai",
                  providers: { openai: { model: "gpt-4" } },
                } as never),
              set: () => Effect.void,
              update: () => Effect.void,
              getOverrides: () => Effect.succeed([]),
              listKeys: () => Effect.succeed([]),
            }),
          ),
          LLMProviderRegistryFallbackLive,
        ),
      )
      const program = Effect.gen(function* () {
        const svc = yield* ProviderService
        return yield* svc.complete([{ role: "user", content: "hi" }])
      })
      const result = await Effect.runPromise(Effect.either(Effect.provide(program, layer)))
      expect(result._tag).toBe("Left")
      if (result._tag === "Left") {
        expect(result.left._tag).toBe("ProviderUnavailableError")
      }
    })
  })
})
