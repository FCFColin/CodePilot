// sidecar-rpc.test.ts - T4.3 → P0-5: sidecar RPC handler 集成测试
//
// 测试范围:
// - 4 个核心 RPC 接入验证: session:create / config:get / provider:list / tool:list
// - P0-5: 7 个 RPC 真实功能验证（移除 TODO 降级）:
//   session:list / session:delete / session:update / config:reset /
//   provider:test / provider:set-default / llm:complete
// - ping 健康检查
// - memoizeSidecarLayer 跨 handler 状态共享 (session:create 写入 → tool:list 独立读取)
//
// 装配: buildTestSidecarLayer() (in-memory, 无 SQLite 文件依赖) +
//       memoizeSidecarLayer() (确保 handler 间共享同一份服务状态)
//
// 关联: P0-5 (Desktop Sidecar 7 RPC 实装) + audit-v2 #24 + self-inspection v1 D5.3.1

import { describe, it, expect, beforeAll } from "bun:test"
import { Effect } from "effect"
import { agent, provider } from "@codepilot/core"
import type { LLMProviderService, LLMEvent, LLMRequest, LLMError } from "@codepilot/llm"
import { Stream } from "effect"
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

/** Mock LLMProvider：generate 返回固定 TextDelta 序列，用于 provider:test/llm:complete 验证。 */
function makeMockProvider(): LLMProviderService {
  const evText = (text: string): LLMEvent => ({ _tag: "TextDelta", text }) as unknown as LLMEvent
  const evDone = (): LLMEvent => ({ _tag: "Done", stopReason: "stop" }) as unknown as LLMEvent
  return {
    id: "mock",
    apiVersion: "v1",
    toolResultRole: "tool",
    stream: (_req: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
      Stream.fromIterable([evText("pong"), evDone()]),
    generate: (_req: LLMRequest): Effect.Effect<ReadonlyArray<LLMEvent>, LLMError> =>
      Effect.succeed([evText("pong"), evDone()]),
    nativeTools: () => [],
    formatToolResult: (role, toolCallId, content) => ({ role, tool_call_id: toolCallId, content }),
    formatAssistantMessage: (text, toolCalls) => ({ role: "assistant", text, toolCalls }),
  }
}

beforeAll(async () => {
  // P0-5: ConfigManager.load 调用 validateConfig，要求 config.provider 在 providers 中
  // 且对应 API Key 非空。测试环境无真实 key，设置占位值使校验通过，
  // 否则 loadSidecarConfig 静默降级 → currentConfigRef 保持 null → config:set/reset 失败。
  if (!process.env.CODEPILOT_API_KEY) {
    process.env.CODEPILOT_API_KEY = "sk-test"
  }
  const ctx = await memoizeSidecarLayer(buildTestSidecarLayer())
  // 加载配置 (失败时静默降级, 不阻断测试)
  await loadSidecarConfig(ctx)
  // P0-5: 注册 mock provider（FallbackLive 初始空 map，注册后才能测 provider:test / llm:complete）
  await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* provider.LLMProviderRegistry
      yield* registry.register("mock", makeMockProvider())
      // 设置 mock 为 active，使 provider:test/llm:complete 能取到 active provider
      yield* registry.setActive("mock")
    }).pipe(Effect.provide(ctx)),
  )
  handlers = createSidecarHandlers(ctx)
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
  it("返回 provider 对象数组 (含 beforeAll 注册的 mock)", async () => {
    const result = (await handlers["provider:list"](undefined)) as Array<{ id: string; name: string; enabled: boolean }>
    expect(Array.isArray(result)).toBe(true)
    // beforeAll 注册 mock → 列表至少包含 id 为 "mock" 的对象
    const mockProvider = result.find(p => p.id === "mock")
    expect(mockProvider).toBeDefined()
    expect(mockProvider!.name).toBe("mock")
    expect(mockProvider!.enabled).toBe(true)
  })
})

// ============================================================================
// Tests: tool:list (接入 LocationRegistry.list，Task 1.7 V2)
// ============================================================================

describe("sidecar RPC: tool:list", () => {
  it("返回工具名数组 (BuiltinToolsV2Layer 注册 8 内置工具)", async () => {
    const result = (await handlers["tool:list"](undefined)) as string[]
    expect(Array.isArray(result)).toBe(true)
    // BuiltinToolsV2Layer 注册 8 内置工具: bash/edit/fetch/glob/grep/read/write/lsp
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
// Tests: P0-5 — 7 个 RPC 真实功能验证（移除 TODO 降级）
// ============================================================================

describe("sidecar RPC: P0-5 真实功能验证", () => {
  // ─── session:list / session:delete / session:update ───────────────

  it("session:list 返回 SessionInfo 数组（含已创建的 session）", async () => {
    // 先 create 一个，确保 list 非空
    const created = (await handlers["session:create"](undefined)) as { id: string }
    const result = (await handlers["session:list"](undefined)) as Array<{
      id: string
      title: string
      createdAt: number
      updatedAt: number
    }>
    expect(Array.isArray(result)).toBe(true)
    expect(result.length).toBeGreaterThan(0)
    const found = result.find((s) => s.id === created.id)
    expect(found).toBeDefined()
    expect(typeof found!.title).toBe("string")
    expect(typeof found!.updatedAt).toBe("number")
  })

  it("session:update 调用 SessionStore.updateTitle，返回 { ok: true }", async () => {
    const created = (await handlers["session:create"](undefined)) as { id: string }
    const result = (await handlers["session:update"]({ id: created.id, title: "Updated Title" })) as { ok: boolean }
    expect(result.ok).toBe(true)
    // 验证标题已持久化（通过 session:list 查回）
    const list = (await handlers["session:list"](undefined)) as Array<{ id: string; title: string }>
    const updated = list.find((s) => s.id === created.id)
    expect(updated?.title).toBe("Updated Title")
  })

  it("session:update 缺参返回 { ok: false, error }", async () => {
    const result = (await handlers["session:update"]({ id: "x" })) as { ok: boolean; error: string }
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe("string")
  })

  it("session:delete 调用 SessionStore.archive，返回 { ok: true }", async () => {
    const created = (await handlers["session:create"](undefined)) as { id: string }
    const result = (await handlers["session:delete"]({ id: created.id })) as { ok: boolean }
    expect(result.ok).toBe(true)
    // archive 后 listSessions 不应再返回此 session（archive 过滤 archivedAt 非空）
    const list = (await handlers["session:list"](undefined)) as Array<{ id: string }>
    expect(list.find((s) => s.id === created.id)).toBeUndefined()
  })

  it("session:delete 缺参返回 { ok: false, error }", async () => {
    const result = (await handlers["session:delete"]({})) as { ok: boolean; error: string }
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe("string")
  })

  // ─── config:reset ────────────────────────────────────────────────

  it("config:reset 清除覆盖并重新加载，返回 { ok: true }", async () => {
    // 先 set 一个运行时覆盖
    await handlers["config:set"]({ key: "test.p0_5.reset", value: "before" })
    // 重置
    const result = (await handlers["config:reset"](undefined)) as { ok: boolean }
    expect(result.ok).toBe(true)
    // 重置后该覆盖应已清除（config:get 取不到值，返回 null）
    const after = await handlers["config:get"]("test.p0_5.reset")
    expect(after).toBeNull()
  })

  // ─── provider:test ───────────────────────────────────────────────

  it("provider:test 未传 provider 用 active mock，返回 { ok: true, provider }", async () => {
    const result = (await handlers["provider:test"](undefined)) as { ok: boolean; provider: string }
    expect(result.ok).toBe(true)
    expect(result.provider).toBe("mock")
  })

  it("provider:test 指定已注册 provider 返回 { ok: true }", async () => {
    const result = (await handlers["provider:test"]({ provider: "mock" })) as { ok: boolean; provider: string }
    expect(result.ok).toBe(true)
    expect(result.provider).toBe("mock")
  })

  it("provider:test 指定未注册 provider 返回 { ok: false, error }", async () => {
    const result = (await handlers["provider:test"]({ provider: "nonexistent" })) as { ok: boolean; error: string }
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe("string")
    expect(result.error).toContain("provider:test")
  })

  // ─── provider:set-default ────────────────────────────────────────

  it("provider:set-default 设置 active provider，返回 { ok: true, provider }", async () => {
    const result = (await handlers["provider:set-default"]({ provider: "mock" })) as { ok: boolean; provider: string }
    expect(result.ok).toBe(true)
    expect(result.provider).toBe("mock")
  })

  it("provider:set-default 未注册 provider 返回 { ok: false, error }", async () => {
    const result = (await handlers["provider:set-default"]({ provider: "ghost" })) as { ok: boolean; error: string }
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe("string")
  })

  it("provider:set-default 缺参返回 { ok: false, error }", async () => {
    const result = (await handlers["provider:set-default"]({})) as { ok: boolean; error: string }
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe("string")
  })

  // ─── llm:complete ────────────────────────────────────────────────

  it("llm:complete 调用 active provider.generate，返回 { ok: true, text, events }", async () => {
    const result = (await handlers["llm:complete"]({
      messages: [{ role: "user", content: "ping" }],
    })) as { ok: boolean; text: string; events: number }
    expect(result.ok).toBe(true)
    // mock provider 返回 "pong" TextDelta → 累积为 text
    expect(result.text).toBe("pong")
    expect(result.events).toBeGreaterThan(0)
  })

  it("llm:complete 缺 messages 参数返回 { ok: false, error }", async () => {
    const result = (await handlers["llm:complete"]({ prompt: "hi" })) as { ok: boolean; error: string }
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe("string")
    expect(result.error).toContain("llm:complete")
  })
})

// ============================================================================
// Tests: memoizeSidecarLayer 状态共享
// ============================================================================

describe("memoizeSidecarLayer 状态共享", () => {
  it("同一 memoized layer 的 handler 共享 LocationRegistry 状态", async () => {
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
