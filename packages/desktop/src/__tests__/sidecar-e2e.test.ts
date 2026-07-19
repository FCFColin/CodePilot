// sidecar-e2e.test.ts - P0-3: 桌面端 sidecar 端到端冒烟测试
//
// 验证 P0-1 (makeSidecarToolRegistry/initSidecarToolRegistry 桥接 ToolRegistry) 与
// P0-2 (LLMProviderRegistryLive 装配) 修复后完整链路可用。
//
// 测试链路: 用户输入 → AgentLoopService.run → makeChatAdapter →
//           LLMProviderRegistry.getActive → MutableMockLLMProvider.generate →
//           accumulateEvents → ProviderResponse → executeToolCalls (bash/edit/read) →
//           续行 → 第二轮 LLM 回复 → turn_end
//
// 4 个测试场景:
// (a) bash 工具调用: emit tool_call → tool_result(success) → text_delta → turn_end
// (b) edit 工具调用: 修改文件并返回 success=true
// (c) read 工具调用: 读取文件并返回内容
// (d) LLM 流式回复: 多个 TextDelta 经 accumulateEvents 累积为完整文本

import { describe, it, expect, beforeAll, afterAll } from "bun:test"
import { Context, Effect, Stream } from "effect"
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { agent, provider, ToolRegistryService, LocationRegistry, makeToolRegistryFromV2 } from "@codepilot/core"
import type { LLMProviderService, LLMEvent, LLMRequest, LLMError } from "@codepilot/llm"
import {
  buildTestSidecarLayer,
  memoizeSidecarLayer,
  initSidecarToolRegistry,
  loadSidecarConfig,
} from "../sidecar-entry"

// ============================================================================
// LLMEvent 构造辅助 (Schema.Union 类型需 as 断言)
// ============================================================================

const evText = (text: string): LLMEvent =>
  ({ _tag: "TextDelta", text }) as unknown as LLMEvent

const evToolCall = (
  id: string,
  name: string,
  args: Record<string, unknown>,
): LLMEvent =>
  ({ _tag: "ToolCall", id, name, arguments: args }) as unknown as LLMEvent

const evDone = (stopReason: string): LLMEvent =>
  ({ _tag: "Done", stopReason }) as unknown as LLMEvent

// ============================================================================
// MutableMockLLMProvider: 可变 mock, setResponses() 设置按顺序返回的 LLMEvent 序列
// ============================================================================

class MutableMockLLMProvider {
  private responses: ReadonlyArray<LLMEvent>[] = []
  private idx = 0

  /** 设置按顺序返回的 LLMEvent 序列 (每次 generate 调用消费一个内层数组)。 */
  setResponses(responses: ReadonlyArray<LLMEvent>[]): void {
    this.responses = responses
    this.idx = 0
  }

  /** 获取下一次 generate 调用应返回的事件序列。 */
  private nextEvents(): ReadonlyArray<LLMEvent> {
    if (this.responses.length === 0) {
      return [evDone("stop")]
    }
    if (this.idx >= this.responses.length) {
      return this.responses[this.responses.length - 1]!
    }
    return this.responses[this.idx++]!
  }

  /** 构造 LLMProviderService 实例 (闭包引用 this, 使 setResponses 即时生效)。 */
  asService(): LLMProviderService {
    const self = this
    return {
      id: "mock",
      apiVersion: "v1",
      toolResultRole: "tool",
      stream: (_request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
        Stream.fromIterable(self.nextEvents()),
      generate: (
        _request: LLMRequest,
      ): Effect.Effect<ReadonlyArray<LLMEvent>, LLMError> =>
        Effect.succeed(self.nextEvents()),
      nativeTools: () => [],
      formatToolResult: (role: string, toolCallId: string, content: string) => ({
        role,
        tool_call_id: toolCallId,
        content,
      }),
      formatAssistantMessage: (
        text: string,
        toolCalls: ReadonlyArray<{
          id: string
          name: string
          arguments: Record<string, unknown>
        }>,
      ) => ({ role: "assistant", text, toolCalls }),
    }
  }
}

// ============================================================================
// 测试夹具: 临时文件 + memoized Layer + mock provider 注册
// ============================================================================

const TMP_DIR = join(process.cwd(), ".test-tmp", "sidecar-e2e")
const READ_TEST_FILE = join(TMP_DIR, "read-test.txt")
const EDIT_TEST_FILE = join(TMP_DIR, "edit-test.txt")

// 使用 memoizeSidecarLayer 的返回类型 (Context.Context<any>，已构建的服务上下文)，
// 跨 handler 调用共享同一份服务实例（SessionStore / ToolRegistry 等）。
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let layer: Context.Context<any>
let mockProvider: MutableMockLLMProvider

beforeAll(async () => {
  // 1. 创建临时目录与测试文件 (放在 process.cwd() 内, 避免路径遍历检测拦截)
  mkdirSync(TMP_DIR, { recursive: true })
  writeFileSync(READ_TEST_FILE, "line1\nline2\nline3\n", "utf8")
  writeFileSync(EDIT_TEST_FILE, "hello world\n", "utf8")

  // 2. 构建 memoized test Layer (in-memory, 无 SQLite)
  //    P0-5 修复：memoizeSidecarLayer 改用 Layer.buildWithMemoMap（Effect 3.21 兼容），
  //    返回 Context.Context<any>，替代原 Layer.memoize（服务丢失问题）。
  layer = await memoizeSidecarLayer(buildTestSidecarLayer())

  // 3. 加载配置 (失败时静默降级, 不阻断测试)
  await loadSidecarConfig(layer)

  // 4. P0-1: 初始化 ToolRegistry 桥接缓存 (从 ToolRegistryService 加载 7 个内置工具到同步接口)
  await initSidecarToolRegistry(layer)

  // Task 1.7 (codebase-deep-slim-v2): 将 V2 工具桥接的 stub ToolDefinition 注册到 V1
  // ToolRegistryService，使 ToolExecutorServiceLive.execute 能通过 V1 registry.get(name)
  // 找到工具并调用其 execute（走 Tool.settle 路径）。
  // buildTestSidecarLayer 注入了空的 ToolRegistryLive（V1 BuiltinToolsLayer 已删除），
  // 因此需在 Layer 构建后手动把 stub ToolDefinitions 注册到 V1 注册表。
  await Effect.runPromise(
    Effect.gen(function* () {
      const v1Registry = yield* ToolRegistryService
      const locationRegistry = yield* LocationRegistry
      const v2Tools = yield* locationRegistry.list()
      const v1ToolRegistry = makeToolRegistryFromV2(v2Tools)
      for (const def of v1ToolRegistry.list()) {
        yield* v1Registry.register(def)
      }
    }).pipe(Effect.provide(layer as never)) as never,
  )

  // 5. P0-2: 注册 mock provider (FallbackLive 初始化为空 map, 需手动 register)
  //    register 首次注册自动设为 active (service.ts: Ref.update(activeRef, c => c || name))
  mockProvider = new MutableMockLLMProvider()
  await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* provider.LLMProviderRegistry
      yield* registry.register("mock", mockProvider.asService())
    }).pipe(Effect.provide(layer)),
  )
})

afterAll(() => {
  rmSync(TMP_DIR, { recursive: true, force: true })
})

// ============================================================================
// 辅助函数: 运行 Agent 并收集事件
// ============================================================================

type CollectedEvent = { type: string; [key: string]: unknown }

async function runAgentAndCollectEvents(
  userInput: string,
): Promise<CollectedEvent[]> {
  const program = Effect.gen(function* () {
    const store = yield* agent.SessionStore
    const sid = yield* store.create()
    const svc = yield* agent.AgentLoopService
    const stream = yield* svc.run({ userInput, sessionId: sid })
    const events: CollectedEvent[] = []
    yield* stream.pipe(
      Stream.runForEach((ev) =>
        Effect.sync(() => {
          events.push(ev as CollectedEvent)
        }),
      ),
    )
    return events
  })
  // buildTestSidecarLayer 未装配 AgentEventBus, 但 loop.ts 用 Context.getOption 优雅降级;
  // layer 为 any 类型, 绕过 AgentEventBus requirement 类型检查
  // (与 sidecar-entry.ts agent:run handler 同策略)
  return Effect.runPromise(
    program.pipe(Effect.provide(layer as never)) as never,
  ) as Promise<CollectedEvent[]>
}

// ============================================================================
// 测试场景
// ============================================================================

describe("sidecar e2e: Agent 端到端冒烟测试 (P0-3)", () => {
  // --------------------------------------------------------------------------
  // (a) bash 工具调用
  // --------------------------------------------------------------------------
  it("(a) bash 工具调用: emit tool_call → tool_result(success) → text_delta → turn_end", async () => {
    // 两轮 mock 响应:
    // 第一轮: LLM 返回 bash 工具调用 (echo hello)
    // 第二轮: LLM 返回最终文本回复 (无工具调用, 结束循环)
    mockProvider.setResponses([
      [
        evToolCall("call-bash-1", "bash", { command: "echo hello" }),
        evDone("tool_calls"),
      ],
      [evText("命令执行完成"), evDone("stop")],
    ])

    const events = await runAgentAndCollectEvents("请执行 echo hello")
    const types = events.map((e) => e.type)

    // 应包含 tool_call (bash)
    expect(types).toContain("tool_call")
    const toolCallEvent = events.find((e) => e.type === "tool_call") as
      | { type: "tool_call"; name: string; arguments: Record<string, unknown> }
      | undefined
    expect(toolCallEvent).toBeDefined()
    expect(toolCallEvent!.name).toBe("bash")

    // 应包含 tool_result (success=true, result 包含 echo 输出)
    expect(types).toContain("tool_result")
    const toolResultEvent = events.find((e) => e.type === "tool_result") as
      | { type: "tool_result"; name: string; result: string; success: boolean }
      | undefined
    expect(toolResultEvent).toBeDefined()
    expect(toolResultEvent!.name).toBe("bash")
    expect(toolResultEvent!.success).toBe(true)
    expect(toolResultEvent!.result).toContain("hello")

    // 应包含 text_delta (第二轮最终回复)
    expect(types).toContain("text_delta")

    // 应以 turn_end 结束
    expect(types[types.length - 1]).toBe("turn_end")
  })

  // --------------------------------------------------------------------------
  // (b) edit 工具调用
  // --------------------------------------------------------------------------
  it("(b) edit 工具调用: 修改文件并返回 success=true", async () => {
    // 确保 edit 前文件内容一致 (其他测试可能已修改)
    writeFileSync(EDIT_TEST_FILE, "hello world\n", "utf8")

    mockProvider.setResponses([
      [
        evToolCall("call-edit-1", "edit", {
          path: EDIT_TEST_FILE,
          oldString: "hello world",
          newString: "hello codepilot",
        }),
        evDone("tool_calls"),
      ],
      [evText("文件已修改"), evDone("stop")],
    ])

    const events = await runAgentAndCollectEvents("请修改文件")
    const types = events.map((e) => e.type)

    expect(types).toContain("tool_call")
    const toolCallEvent = events.find((e) => e.type === "tool_call") as
      | { type: "tool_call"; name: string }
      | undefined
    expect(toolCallEvent!.name).toBe("edit")

    expect(types).toContain("tool_result")
    const toolResultEvent = events.find((e) => e.type === "tool_result") as
      | { type: "tool_result"; name: string; success: boolean }
      | undefined
    expect(toolResultEvent!.name).toBe("edit")
    expect(toolResultEvent!.success).toBe(true)

    // 验证文件确实被修改
    const modified = readFileSync(EDIT_TEST_FILE, "utf8")
    expect(modified).toContain("hello codepilot")

    expect(types[types.length - 1]).toBe("turn_end")
  })

  // --------------------------------------------------------------------------
  // (c) read 工具调用
  // --------------------------------------------------------------------------
  it("(c) read 工具调用: 读取文件并返回内容", async () => {
    mockProvider.setResponses([
      [
        evToolCall("call-read-1", "read", { path: READ_TEST_FILE }),
        evDone("tool_calls"),
      ],
      [evText("文件已读取"), evDone("stop")],
    ])

    const events = await runAgentAndCollectEvents("请读取文件")
    const types = events.map((e) => e.type)

    expect(types).toContain("tool_call")
    const toolCallEvent = events.find((e) => e.type === "tool_call") as
      | { type: "tool_call"; name: string }
      | undefined
    expect(toolCallEvent!.name).toBe("read")

    expect(types).toContain("tool_result")
    const toolResultEvent = events.find((e) => e.type === "tool_result") as
      | { type: "tool_result"; name: string; result: string; success: boolean }
      | undefined
    expect(toolResultEvent!.name).toBe("read")
    expect(toolResultEvent!.success).toBe(true)
    expect(toolResultEvent!.result).toContain("line1")

    expect(types[types.length - 1]).toBe("turn_end")
  })

  // --------------------------------------------------------------------------
  // (d) LLM 流式回复
  // --------------------------------------------------------------------------
  it("(d) LLM 流式回复: 多个 TextDelta 经 accumulateEvents 累积为完整文本", async () => {
    // P1-25d 修正: SessionRunner.llm.ts 的 Stream.runForEach 把每个 LLMEvent
    // (经 mapLLMEventToAgentEvent 映射后) 直接 publish 到 AgentEventBus，
    // 即每个 TextDelta → 一个独立的 text_delta 事件（不再做单事件累积）。
    // 累积发生在 SessionRunner 内部的 accText Ref（供下一轮 LLM request 构造用），
    // 而非流出给订阅者。因此本测试验证: 所有 text_delta 事件的 text 拼接后 = 完整文本。
    mockProvider.setResponses([
      [evText("Hello"), evText(" world"), evText("!"), evDone("stop")],
    ])

    const events = await runAgentAndCollectEvents("请打招呼")
    const types = events.map((e) => e.type)

    expect(types).toContain("text_delta")
    const textEvents = events.filter((e) => e.type === "text_delta") as
      | { type: "text_delta"; text: string }[]
      | undefined
    expect(textEvents).toBeDefined()
    expect(textEvents!.length).toBeGreaterThan(0)
    // 拼接所有 text_delta 的 text，应等于完整 LLM 回复
    const combined = textEvents!.map((e) => e.text).join("")
    expect(combined).toBe("Hello world!")

    expect(types[types.length - 1]).toBe("turn_end")
  })
})
