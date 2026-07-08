// Task 4.2 — McpClientLive finalizer 验证测试 (P1-D3.4.1)
//
// 验证目标 (对应 spec sub-task 4.2.2):
// 1. McpClientLive 卸载后 disconnectAll 被调用 (mock client.close 被调用)
// 2. 多次装配/卸载循环, 每次卸载都触发 disconnect
//
// 测试策略:
// - 使用 bun:test mock.module 模拟 @modelcontextprotocol/sdk Client 类
// - mock Client.connect/listTools 成功, close() 计数
// - 通过 Effect.runPromise 控制 Layer 生命周期 (scope 自动关闭触发 finalizer)
// - mock PinnedDnsService (stdio 不调用 SSRF, 但 Layer 依赖此 Service)

import { describe, it, expect, mock } from "bun:test"
import { Effect, Layer } from "effect"
import { PinnedDnsService } from "../../security/ssrf"

// ============================================================================
// Mock MCP SDK Client (必须在 import client.ts 之前设置, bun mock.module 拦截)
// ============================================================================

let mockCloseCount = 0

mock.module("@modelcontextprotocol/sdk/client/index.js", () => ({
  Client: class MockClient {
    async connect() {}
    async listTools() {
      return { tools: [] }
    }
    async callTool() {
      return { content: [], isError: false }
    }
    async close() {
      mockCloseCount++
    }
  },
}))

// Dynamic import (确保 mock 已就绪后再加载 client.ts)
const { McpClientLive, McpClientService } = await import("../client")

// ============================================================================
// Mock PinnedDnsService (stdio 不调用 SSRF, 但 McpClientLive 依赖此 Service)
// ============================================================================

const mockPinnedDnsLayer = Layer.succeed(PinnedDnsService, {
  resolveAndPin: () => Effect.succeed(["127.0.0.1"]),
  validateUrlAgainstSsrf: () => Effect.void,
  validateRedirectUrl: () => Effect.succeed(true),
  validatePeerIp: () => Effect.succeed(true),
  isPrivateIp: () => false,
  clearCache: () => Effect.void,
} as never)

// ============================================================================
// Tests: Task 4.2 McpClientLive finalizer
// ============================================================================

describe("Task 4.2: McpClientLive finalizer (P1-D3.4.1)", () => {
  // --------------------------------------------------------------------------
  // 4.2.2 测试 1: Layer 卸载后 disconnectAll 被调用 (mock client.close 被调用)
  // --------------------------------------------------------------------------
  it("Layer 卸载后 disconnectAll 被调用 (mock client.close 被调用)", async () => {
    mockCloseCount = 0
    const program = Effect.gen(function* () {
      const svc = yield* McpClientService
      // connectAll 创建 session (mock Client.connect/listTools 成功)
      const result = yield* svc.connectAll()
      // 确认 session 已创建
      expect(Object.keys(result)).toContain("test")
    }).pipe(
      Effect.provide(
        McpClientLive({
          serverConfigs: {
            test: { type: "stdio", command: "echo", args: [] },
          },
        }),
      ),
      Effect.provide(mockPinnedDnsLayer),
    )
    // Effect.runPromise 结束后 scope 自动关闭 → finalizer 调用 disconnectAll
    await Effect.runPromise(program)
    // finalizer 调用 disconnectAll → mock client.close 被调用 1 次
    expect(mockCloseCount).toBe(1)
  })

  // --------------------------------------------------------------------------
  // 4.2.2 测试 2: 多次装配/卸载循环, 每次卸载都触发 disconnect
  // --------------------------------------------------------------------------
  it("多次装配/卸载循环, 每次卸载都触发 disconnect", async () => {
    mockCloseCount = 0
    for (let i = 0; i < 3; i++) {
      const program = Effect.gen(function* () {
        const svc = yield* McpClientService
        yield* svc.connectAll()
      }).pipe(
        Effect.provide(
          McpClientLive({
            serverConfigs: {
              test: { type: "stdio", command: "echo", args: [] },
            },
          }),
        ),
        Effect.provide(mockPinnedDnsLayer),
      )
      await Effect.runPromise(program)
    }
    // 3 次装配/卸载, 每次 finalizer 调用 disconnectAll → close 被调用 3 次
    expect(mockCloseCount).toBe(3)
  })
})
