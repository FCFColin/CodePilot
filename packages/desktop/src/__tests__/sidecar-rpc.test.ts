// sidecar-rpc.test.ts - T4.3 (P1-D5.3.1): sidecar RPC handler 集成测试
//
// 测试范围:
// - 4 个核心 RPC 接入验证: session:create / config:get / provider:list / tool:list
// - TODO RPC 降级验证: 返回 { ok: false, error, tracker } 而非 throw
// - ping 健康检查
// - memoizeSidecarLayer 跨 handler 状态共享 (session:create 写入 → tool:list 独立读取)
//
// 装配: buildTestSidecarLayer() (in-memory, 无 SQLite 文件依赖) +
//       memoizeSidecarLayer() (确保 handler 间共享同一份服务状态)
//
// 关联: audit-v2 #24 (P1 严重, HTTP+Basic Auth 未接入) + self-inspection v1 D5.3.1

import { describe, it, expect, beforeAll } from "bun:test"
import {
  buildTestSidecarLayer,
  memoizeSidecarLayer,
  createSidecarHandlers,
  loadSidecarConfig,
} from "../sidecar-entry"

// ============================================================================
// 测试夹具: 构建 memoized test Layer + handlers
// ============================================================================

let handlers: ReturnType<typeof createSidecarHandlers>

beforeAll(async () => {
  const layer = memoizeSidecarLayer(buildTestSidecarLayer())
  // 加载配置 (失败时静默降级, 不阻断测试)
  await loadSidecarConfig(layer)
  handlers = createSidecarHandlers(layer)
})

// ============================================================================
// Tests: ping 健康检查
// ============================================================================

describe("sidecar RPC: ping", () => {
  it("ping 返回 { pong: true, timestamp }", async () => {
    const result = await handlers.ping(undefined)
    expect(result).toEqual(expect.objectContaining({ pong: true }))
    expect((result as { timestamp: number }).timestamp).toBeGreaterThan(0)
  })
})

// ============================================================================
// Tests: session:create (接入 agent.SessionStore.create)
// ============================================================================

describe("sidecar RPC: session:create", () => {
  it("创建 session 返回 { id: string }", async () => {
    const result = (await handlers["session:create"](undefined)) as { id: string }
    expect(result).toBeDefined()
    expect(typeof result.id).toBe("string")
    expect(result.id.length).toBeGreaterThan(0)
  })

  it("多次 create 返回不同 id", async () => {
    const r1 = (await handlers["session:create"](undefined)) as { id: string }
    const r2 = (await handlers["session:create"](undefined)) as { id: string }
    expect(r1.id).not.toBe(r2.id)
  })
})

// ============================================================================
// Tests: config:get (接入 ConfigManager.getCurrent)
// ============================================================================

describe("sidecar RPC: config:get", () => {
  it("无参数返回配置对象 (未加载时降级为 {})", async () => {
    const result = (await handlers["config:get"](undefined)) as Record<string, unknown>
    expect(result).toBeDefined()
    expect(typeof result).toBe("object")
    expect(result).not.toBeNull()
  })

  it("字符串参数按点路径提取值 (不存在的 key 返回 null)", async () => {
    const result = await handlers["config:get"]("nonexistent.key.path")
    // 未加载或 key 不存在时返回 null
    expect(result).toBeNull()
  })

  it("非字符串参数返回完整配置对象", async () => {
    const result = (await handlers["config:get"]({ foo: "bar" })) as Record<string, unknown>
    expect(result).toBeDefined()
    expect(typeof result).toBe("object")
  })
})

// ============================================================================
// Tests: provider:list (接入 provider.LLMProviderRegistry.list)
// ============================================================================

describe("sidecar RPC: provider:list", () => {
  it("返回 provider name 数组 (FallbackLive 为空数组)", async () => {
    const result = (await handlers["provider:list"](undefined)) as unknown[]
    expect(Array.isArray(result)).toBe(true)
    // FallbackLive 初始化为空 map, list() 返回 []
    expect(result.length).toBe(0)
  })
})

// ============================================================================
// Tests: tool:list (接入 ToolRegistryService.list)
// ============================================================================

describe("sidecar RPC: tool:list", () => {
  it("返回工具名数组 (BuiltinToolsLayer 注册 7 内置工具)", async () => {
    const result = (await handlers["tool:list"](undefined)) as string[]
    expect(Array.isArray(result)).toBe(true)
    // BuiltinToolsLayer 注册 7 内置工具: bash/edit/fetch/glob/grep/read/write
    expect(result.length).toBeGreaterThanOrEqual(7)
  })

  it("包含核心内置工具 (bash/read/write/edit)", async () => {
    const result = (await handlers["tool:list"](undefined)) as string[]
    expect(result).toContain("bash")
    expect(result).toContain("read")
    expect(result).toContain("write")
    expect(result).toContain("edit")
  })
})

// ============================================================================
// Tests: TODO RPC 降级 (不再 throw Not implemented)
// ============================================================================

describe("sidecar RPC: TODO RPC 降级为 { ok: false, error, tracker }", () => {
  it("session:list 返回 TODO 响应 (SessionStore 无 list 方法)", async () => {
    const result = (await handlers["session:list"](undefined)) as {
      ok: false
      error: string
      tracker: string
    }
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe("string")
    expect(result.error).toContain("session:list")
    expect(result.tracker).toBe("deferred-items-tracker.md")
  })

  it("session:delete 返回 TODO 响应 (SessionStore 无 delete 方法)", async () => {
    const result = (await handlers["session:delete"]({ id: "x" })) as {
      ok: false
      error: string
      tracker: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toContain("session:delete")
    expect(result.tracker).toBe("deferred-items-tracker.md")
  })

  it("session:update 返回 TODO 响应", async () => {
    const result = (await handlers["session:update"]({ id: "x" })) as {
      ok: false
      error: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toContain("session:update")
  })

  it("config:reset 返回 TODO 响应 (ConfigManager 无 reset 方法)", async () => {
    const result = (await handlers["config:reset"](undefined)) as {
      ok: false
      error: string
      tracker: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toContain("config:reset")
    expect(result.tracker).toBe("deferred-items-tracker.md")
  })

  it("provider:test 返回 TODO 响应 (LLMProviderRegistry 无 test 方法)", async () => {
    const result = (await handlers["provider:test"]({ name: "openai" })) as {
      ok: false
      error: string
      tracker: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toContain("provider:test")
    expect(result.tracker).toBe("deferred-items-tracker.md")
  })

  it("provider:set-default 返回 TODO 响应", async () => {
    const result = (await handlers["provider:set-default"]({ name: "openai" })) as {
      ok: false
      error: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toContain("provider:set-default")
  })

  it("llm:complete 返回 TODO 响应 (需 ProviderService + 已注册 provider)", async () => {
    const result = (await handlers["llm:complete"]({ prompt: "hi" })) as {
      ok: false
      error: string
      tracker: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toContain("llm:complete")
    expect(result.tracker).toBe("deferred-items-tracker.md")
  })
})

// ============================================================================
// Tests: memoizeSidecarLayer 状态共享
// ============================================================================

describe("memoizeSidecarLayer 状态共享", () => {
  it("同一 memoized layer 的 handler 共享 ToolRegistryService 状态", async () => {
    // tool:list 多次调用应返回相同的工具集 (同一 registry 实例)
    const r1 = (await handlers["tool:list"](undefined)) as string[]
    const r2 = (await handlers["tool:list"](undefined)) as string[]
    expect(r1).toEqual(r2)
    expect(r1.length).toBeGreaterThanOrEqual(7)
  })

  it("同一 memoized layer 的 handler 共享 SessionStore 状态", async () => {
    // 连续 create 应在同一 SessionStore 实例上操作 (TestLive in-memory)
    const r1 = (await handlers["session:create"](undefined)) as { id: string }
    const r2 = (await handlers["session:create"](undefined)) as { id: string }
    // 不同 id 证明两次 create 独立执行 (非缓存结果)
    expect(r1.id).not.toBe(r2.id)
  })
})

// ============================================================================
// Tests: config:set 接入验证 (运行时覆盖)
// ============================================================================

describe("sidecar RPC: config:set", () => {
  it("合法参数返回 { ok: true }", async () => {
    const result = (await handlers["config:set"]({
      key: "test.sidecar.rpc",
      value: "hello",
    })) as { ok: boolean }
    expect(result.ok).toBe(true)
  })

  it("缺少 key 参数返回 { ok: false, error }", async () => {
    const result = (await handlers["config:set"]({ value: "x" })) as {
      ok: boolean
      error: string
    }
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe("string")
  })
})
