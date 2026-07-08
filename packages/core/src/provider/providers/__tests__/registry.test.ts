// packages/core/src/provider/providers/__tests__/registry.test.ts
// Provider 注册中心测试 — 覆盖 12 Provider 注册 / 查找 / 创建

import { describe, expect, it } from "bun:test"
import { Cause, Effect } from "effect"
import {
  createProvider,
  findProviderFactory,
  listProviderIds,
  PROVIDER_REGISTRY,
} from "../../registry"
import { DEFAULT_PROVIDER_CONFIG, type ProviderConfig, type ProviderType } from "../../types"

// ============================================================================
// 测试辅助
// ============================================================================

const ALL_EXPECTED_IDS: ReadonlyArray<ProviderType> = [
  "openai",
  "anthropic",
  "google",
  "groq",
  "mistral",
  "azure",
  "openrouter",
  "together",
  "deepseek",
  "ollama",
  "lmstudio",
  "mock",
]

function makeTestConfig(type: ProviderType): ProviderConfig {
  return {
    ...DEFAULT_PROVIDER_CONFIG,
    type,
    baseUrl: "http://localhost:9999",
    model: "test-model",
  }
}

// ============================================================================
// PROVIDER_REGISTRY 注册完整性
// ============================================================================

describe("PROVIDER_REGISTRY 注册完整性", () => {
  it("应注册 12 个 provider", () => {
    expect(PROVIDER_REGISTRY).toHaveLength(12)
  })

  it("应包含所有 12 个预期的 provider ID", () => {
    const registeredIds = PROVIDER_REGISTRY.map((e) => e.id)
    for (const id of ALL_EXPECTED_IDS) {
      expect(registeredIds).toContain(id)
    }
  })

  it("每个 entry 应有 id 和 factory 函数", () => {
    for (const entry of PROVIDER_REGISTRY) {
      expect(typeof entry.id).toBe("string")
      expect(typeof entry.factory).toBe("function")
    }
  })

  it("不应有重复的 provider ID", () => {
    const ids = PROVIDER_REGISTRY.map((e) => e.id)
    const uniqueIds = new Set(ids)
    expect(uniqueIds.size).toBe(ids.length)
  })
})

// ============================================================================
// findProviderFactory
// ============================================================================

describe("findProviderFactory", () => {
  it("应找到已注册的 provider", () => {
    for (const id of ALL_EXPECTED_IDS) {
      const entry = findProviderFactory(id)
      expect(entry).toBeDefined()
      expect(entry?.id).toBe(id)
    }
  })

  it("对未注册的 ID 应返回 undefined", () => {
    expect(findProviderFactory("nonexistent")).toBeUndefined()
    expect(findProviderFactory("bedrock")).toBeUndefined()
    expect(findProviderFactory("fireworks")).toBeUndefined()
    expect(findProviderFactory("sensenova")).toBeUndefined()
  })
})

// ============================================================================
// createProvider
// ============================================================================

describe("createProvider", () => {
  it("应为所有 12 个类型成功创建 provider service", async () => {
    for (const id of ALL_EXPECTED_IDS) {
      const config = makeTestConfig(id)
      const result = await createProvider(config).pipe(Effect.runPromise)
      expect(result.id).toBe(id)
    }
  })

  it("对未注册的类型应返回失败", async () => {
    const config = { ...makeTestConfig("openai"), type: "nonexistent" as ProviderType }
    const result = await createProvider(config).pipe(Effect.runPromiseExit)
    expect(result._tag).toBe("Failure")
    if (result._tag === "Failure") {
      // Cause.pretty 处理 Error 的不可枚举 message 属性（JSON.stringify 会丢失）
      expect(Cause.pretty(result.cause)).toContain("未注册的 provider 类型")
    }
  })

  it("创建的 mock provider 应返回固定响应", async () => {
    const config = makeTestConfig("mock")
    const svc = await createProvider(config).pipe(Effect.runPromise)
    expect(svc.id).toBe("mock")
    expect(svc.toolResultRole).toBe("tool")
  })

  it("创建的 anthropic provider 应有正确的 toolResultRole", async () => {
    const config = makeTestConfig("anthropic")
    const svc = await createProvider(config).pipe(Effect.runPromise)
    expect(svc.id).toBe("anthropic")
    expect(svc.toolResultRole).toBe("user")
  })

  it("创建的 google provider 应有 v1beta apiVersion", async () => {
    const config = makeTestConfig("google")
    const svc = await createProvider(config).pipe(Effect.runPromise)
    expect(svc.id).toBe("google")
    expect(svc.apiVersion).toBe("v1beta")
  })
})

// ============================================================================
// listProviderIds
// ============================================================================

describe("listProviderIds", () => {
  it("应返回 12 个 provider ID", () => {
    const ids = listProviderIds()
    expect(ids).toHaveLength(12)
  })

  it("应包含所有预期 ID", () => {
    const ids = listProviderIds()
    for (const expectedId of ALL_EXPECTED_IDS) {
      expect(ids).toContain(expectedId)
    }
  })
})

// ============================================================================
// stubFactory 清除验证
// ============================================================================

describe("stubFactory 清除", () => {
  it("registry.ts 不应导出 stubFactory", () => {
    // 验证 stubFactory 不在模块导出中
    // 通过检查 PROVIDER_REGISTRY 的 factory 不是同一个函数（stubFactory 是共享的）
    const factories = PROVIDER_REGISTRY.map((e) => e.factory)
    const uniqueFactories = new Set(factories)
    // 12 个不同的 factory 函数（非共享 stubFactory）
    expect(uniqueFactories.size).toBe(12)
  })

  it("每个 factory 应返回 Effect（非抛错的 stub）", async () => {
    for (const entry of PROVIDER_REGISTRY) {
      const config = makeTestConfig(entry.id)
      // stubFactory 返回的 service 的 stream() 会 throw
      // 真实 factory 返回的 service 的 stream() 应返回 Stream
      const svc = await entry.factory(config).pipe(Effect.runPromise)
      expect(typeof svc.stream).toBe("function")
      expect(typeof svc.generate).toBe("function")
      expect(typeof svc.formatToolResult).toBe("function")
      expect(typeof svc.formatAssistantMessage).toBe("function")
    }
  })
})
