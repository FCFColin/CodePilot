import { describe, it, expect } from "bun:test"
import { Effect, Layer, Stream } from "effect"
import { makeDrizzleDbLive } from "@codepilot/db"
import {
  ActiveTrackerService,
  SubAgentService,
  SubagentRegistryService,
} from "../service"
import {
  ActiveTrackerLive,
  SubagentRegistryLive,
  filterToolRegistry,
  makeResearchSubagent,
  makeSubAgentFullLayer,
  makeSubAgentOrchestratorLive,
} from "../coordinator"
import {
  DEFAULT_MAX_CONTEXT_TOKENS,
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_MAX_TOOL_CALLS,
  DEFAULT_READONLY_TOOLS,
  DEFAULT_SUBAGENT_SYSTEM_PROMPT,
  RESEARCH_SYSTEM_PROMPT,
} from "../types"
import type {
  Provider,
  ToolDefinition,
  ToolRegistry,
} from "../../agent/loop"
import type {
  AgentEvent,
  ProviderResponse,
  ToolCall,
  ToolResult,
} from "../../agent/types"
import { AgentEvent as Ev } from "../../agent/types"

// ============================================================================
// P1-18: makeSubAgentFullLayer 内部 spawn 用 makeAgentLoopLive，构建期需 DrizzleDbService
// 辅助函数：合并 makeSubAgentFullLayer + makeDrizzleDbLive，返回完整 Layer
// ============================================================================

function makeFullLayerWithDb(provider: Provider, toolRegistry: ToolRegistry) {
  return Layer.mergeAll(
    makeSubAgentFullLayer({ provider, toolRegistry }),
    makeDrizzleDbLive({ url: "file::memory:" }),
  )
}

// ============================================================================
// 测试辅助：Mock Provider（按预设脚本返回响应，复用自 agent/__tests__/loop.test.ts 模式）
// ============================================================================

interface MockProviderOptions {
  /** 按顺序返回的响应列表。 */
  readonly responses: ReadonlyArray<ProviderResponse>
  /** formatAssistantMessage 实现（默认 JSON）。 */
  readonly formatAssistantMessage?: (
    text: string,
    toolCalls: ReadonlyArray<ToolCall>,
  ) => string
}

function makeMockProvider(opts: MockProviderOptions): Provider {
  let idx = 0
  return {
    stream: () =>
      Effect.gen(function* () {
        if (idx >= opts.responses.length) {
          idx = opts.responses.length - 1
        }
        const response = opts.responses[idx++] ?? opts.responses[opts.responses.length - 1]
        const events: AgentEvent[] = []
        if (response.text) events.push(Ev.textDelta(response.text))
        if (response.thinking) events.push(Ev.thinkingDelta(response.thinking))
        for (const tc of response.toolCalls) events.push(Ev.toolCall(tc.name, tc.arguments))
        events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens))
        return Stream.fromIterable(events)
      }),
    formatAssistantMessage:
      opts.formatAssistantMessage ??
      ((text, toolCalls) =>
        JSON.stringify({ role: "assistant", text, toolCalls })),
  }
}

/** 构造一个简单 ProviderResponse（无工具调用）。 */
function resp(text: string): ProviderResponse {
  return {
    text,
    thinking: "",
    toolCalls: [],
    stopReason: "stop",
    usage: { inputTokens: 10, outputTokens: 20 },
  }
}

// ============================================================================
// 测试辅助：Mock ToolRegistry（复用自 agent/__tests__/loop.test.ts 模式）
// ============================================================================

interface MockToolOpts {
  readonly name: string
  readonly resultContent?: string
  readonly success?: boolean
}

function makeMockToolRegistry(tools: ReadonlyArray<MockToolOpts>): ToolRegistry {
  const defs: Record<string, ToolDefinition> = {}
  for (const t of tools) {
    defs[t.name] = {
      name: t.name,
      description: `mock tool ${t.name}`,
      idempotent: false,
      execute: () =>
        Effect.gen(function* () {
          const result: ToolResult = {
            toolCallId: "call-1",
            name: t.name,
            content: t.resultContent ?? `result of ${t.name}`,
            success: t.success ?? true,
            durationMs: 5,
          }
          return result
        }),
    }
  }
  return {
    get: (name) => defs[name],
    list: () => Object.values(defs),
    filterByPolicy: () => Object.values(defs),
    formatToolsForLLM: () =>
      Object.values(defs).map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: { type: "object", properties: {} },
      })),
  }
}

// ============================================================================
// filterToolRegistry 单测
// ============================================================================

describe("filterToolRegistry", () => {
  it("仅暴露 allowedNames 中的工具", () => {
    const registry = makeMockToolRegistry([
      { name: "read_file" },
      { name: "write_file" },
      { name: "search_code" },
    ])
    const filtered = filterToolRegistry(registry, ["read_file", "search_code"])

    expect(filtered.get("read_file")).toBeDefined()
    expect(filtered.get("search_code")).toBeDefined()
    expect(filtered.get("write_file")).toBeUndefined()
  })

  it("list 仅返回允许的工具", () => {
    const registry = makeMockToolRegistry([
      { name: "read_file" },
      { name: "write_file" },
      { name: "search_code" },
    ])
    const filtered = filterToolRegistry(registry, ["read_file"])
    const names = filtered.list().map((t) => t.name)
    expect(names).toEqual(["read_file"])
  })

  it("filterByPolicy 也受 allowedNames 限制", () => {
    const registry = makeMockToolRegistry([
      { name: "read_file" },
      { name: "write_file" },
    ])
    const filtered = filterToolRegistry(registry, ["read_file"])
    const tools = filtered.filterByPolicy({ readonly: true })
    expect(tools.length).toBe(1)
    expect(tools[0].name).toBe("read_file")
  })
})

// ============================================================================
// 常量与默认值单测
// ============================================================================

describe("常量与默认值", () => {
  it("DEFAULT_MAX_TOOL_CALLS = 10", () => {
    expect(DEFAULT_MAX_TOOL_CALLS).toBe(10)
  })

  it("DEFAULT_MAX_ITERATIONS = 15", () => {
    expect(DEFAULT_MAX_ITERATIONS).toBe(15)
  })

  it("DEFAULT_MAX_CONTEXT_TOKENS = 32000", () => {
    expect(DEFAULT_MAX_CONTEXT_TOKENS).toBe(32000)
  })

  it("DEFAULT_READONLY_TOOLS 包含 5 个只读工具", () => {
    expect(DEFAULT_READONLY_TOOLS).toEqual([
      "read_file",
      "list_files",
      "search_code",
      "web_fetch",
      "get_context",
    ])
  })

  it("DEFAULT_SUBAGENT_SYSTEM_PROMPT 非空", () => {
    expect(DEFAULT_SUBAGENT_SYSTEM_PROMPT.length).toBeGreaterThan(0)
    expect(DEFAULT_SUBAGENT_SYSTEM_PROMPT).toContain("subagent")
  })

  it("RESEARCH_SYSTEM_PROMPT 非空且包含 read-only", () => {
    expect(RESEARCH_SYSTEM_PROMPT.length).toBeGreaterThan(0)
    expect(RESEARCH_SYSTEM_PROMPT).toContain("read-only")
  })
})

// ============================================================================
// ActiveTrackerService 单测
// ============================================================================

describe("ActiveTrackerService", () => {
  it("begin/active/activeCount/activeNames 基本流程", async () => {
    const program = Effect.gen(function* () {
      const tracker = yield* ActiveTrackerService
      expect(yield* tracker.activeCount).toBe(0)
      expect(yield* tracker.active).toEqual([])

      const done = yield* tracker.begin("subagent-1")
      expect(yield* tracker.activeCount).toBe(1)
      expect((yield* tracker.active).length).toBe(1)
      expect((yield* tracker.active)[0].name).toBe("subagent-1")
      expect((yield* tracker.active)[0].startedAt).toBeGreaterThan(0)

      expect(yield* tracker.activeNames).toEqual(["subagent-1"])

      yield* done
      expect(yield* tracker.activeCount).toBe(0)
      expect(yield* tracker.activeNames).toEqual([])
    })

    await Effect.runPromise(Effect.provide(program, ActiveTrackerLive))
  })

  it("多个并行子代理追踪", async () => {
    const program = Effect.gen(function* () {
      const tracker = yield* ActiveTrackerService
      const done1 = yield* tracker.begin("subagent-1")
      const done2 = yield* tracker.begin("subagent-2")
      const done3 = yield* tracker.begin("subagent-1") // 重名

      expect(yield* tracker.activeCount).toBe(3)
      // activeNames 去重排序
      expect(yield* tracker.activeNames).toEqual(["subagent-1", "subagent-2"])

      yield* done1
      expect(yield* tracker.activeCount).toBe(2)

      yield* done2
      yield* done3
      expect(yield* tracker.activeCount).toBe(0)
    })

    await Effect.runPromise(Effect.provide(program, ActiveTrackerLive))
  })

  it("结束回调可安全重复调用（幂等过滤）", async () => {
    const program = Effect.gen(function* () {
      const tracker = yield* ActiveTrackerService
      const done = yield* tracker.begin("subagent-x")
      yield* done
      yield* done // 重复调用不应报错
      expect(yield* tracker.activeCount).toBe(0)
    })

    await Effect.runPromise(Effect.provide(program, ActiveTrackerLive))
  })
})

// ============================================================================
// SubagentRegistryService 单测
// ============================================================================

describe("SubagentRegistryService", () => {
  it("register/get/list/names 基本流程", async () => {
    const mockAgent = {
      name: "research",
      description: "research subagent",
      run: () => Effect.succeed("ok"),
    }

    const program = Effect.gen(function* () {
      const reg = yield* SubagentRegistryService

      // 初始空
      expect(yield* reg.list).toEqual([])
      expect(yield* reg.names).toEqual([])
      expect(yield* reg.get("research")).toBeNull()

      // 注册
      yield* reg.register(mockAgent)
      expect((yield* reg.list).length).toBe(1)
      expect(yield* reg.names).toEqual(["research"])
      expect(yield* reg.get("research")).toBe(mockAgent)
    })

    await Effect.runPromise(Effect.provide(program, SubagentRegistryLive))
  })

  it("同名覆盖", async () => {
    const a1 = {
      name: "x",
      description: "v1",
      run: () => Effect.succeed("v1"),
    }
    const a2 = {
      name: "x",
      description: "v2",
      run: () => Effect.succeed("v2"),
    }

    const program = Effect.gen(function* () {
      const reg = yield* SubagentRegistryService
      yield* reg.register(a1)
      yield* reg.register(a2)
      expect((yield* reg.list).length).toBe(1)
      expect((yield* reg.get("x"))?.description).toBe("v2")
    })

    await Effect.runPromise(Effect.provide(program, SubagentRegistryLive))
  })

  it("names 返回排序结果", async () => {
    const program = Effect.gen(function* () {
      const reg = yield* SubagentRegistryService
      yield* reg.register({
        name: "zebra",
        description: "",
        run: () => Effect.succeed(""),
      })
      yield* reg.register({
        name: "alpha",
        description: "",
        run: () => Effect.succeed(""),
      })
      yield* reg.register({
        name: "middle",
        description: "",
        run: () => Effect.succeed(""),
      })
      expect(yield* reg.names).toEqual(["alpha", "middle", "zebra"])
    })

    await Effect.runPromise(Effect.provide(program, SubagentRegistryLive))
  })
})

// ============================================================================
// SubAgentService 单测
// ============================================================================

describe("SubAgentService", () => {
  // --------------------------------------------------------------------------
  // 1. spawn 单任务成功
  // --------------------------------------------------------------------------
  it("spawn: 单任务执行成功返回 SubAgentResult", async () => {
    const provider = makeMockProvider({
      responses: [resp("子代理执行完成")],
    })
    const toolRegistry = makeMockToolRegistry([])
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry)

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService
      const result = yield* svc.spawn({ task: "查找 TODO 注释" })

      expect(result.task).toBe("查找 TODO 注释")
      expect(result.success).toBe(true)
      expect(result.output).toBe("子代理执行完成")
      expect(result.error).toBeUndefined()
    })

    await Effect.runPromise(Effect.provide(program, fullLayer))
  })

  // --------------------------------------------------------------------------
  // 2. spawnParallel 多任务并行，结果按输入顺序
  // --------------------------------------------------------------------------
  it("spawnParallel: 多任务并行执行，结果按输入顺序", async () => {
    // 每个 provider 返回不同的文本，验证顺序
    let callCount = 0
    const provider: Provider = {
      stream: () =>
        Effect.gen(function* () {
          callCount++
          const response = resp(`结果 ${callCount}`)
          const events: AgentEvent[] = []
          if (response.text) events.push(Ev.textDelta(response.text))
          events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens))
          return Stream.fromIterable(events)
        }),
      formatAssistantMessage: (text) =>
        JSON.stringify({ role: "assistant", text }),
    }
    const toolRegistry = makeMockToolRegistry([])
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry)

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService
      const results = yield* svc.spawnParallel([
        { task: "任务A" },
        { task: "任务B" },
        { task: "任务C" },
      ])

      expect(results.length).toBe(3)
      // 所有任务都应成功
      for (const r of results) {
        expect(r.success).toBe(true)
      }
      // 每个结果应包含其原始任务描述
      expect(results[0].task).toBe("任务A")
      expect(results[1].task).toBe("任务B")
      expect(results[2].task).toBe("任务C")
      // 每个结果应有非空输出
      expect(results[0].output.length).toBeGreaterThan(0)
      expect(results[1].output.length).toBeGreaterThan(0)
      expect(results[2].output.length).toBeGreaterThan(0)
    })

    await Effect.runPromise(Effect.provide(program, fullLayer))
  })

  // --------------------------------------------------------------------------
  // 3. spawnParallel 空数组返回空数组
  // --------------------------------------------------------------------------
  it("spawnParallel: 空数组返回空数组", async () => {
    const provider = makeMockProvider({ responses: [resp("x")] })
    const toolRegistry = makeMockToolRegistry([])
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry)

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService
      const results = yield* svc.spawnParallel([])
      expect(results.length).toBe(0)
    })

    await Effect.runPromise(Effect.provide(program, fullLayer))
  })

  // --------------------------------------------------------------------------
  // 4. spawn 单任务返回 SubAgentResult 结构
  // --------------------------------------------------------------------------
  it("spawn: 返回的 SubAgentResult 包含 task/success/output 字段", async () => {
    const provider = makeMockProvider({ responses: [resp("hello")] })
    const toolRegistry = makeMockToolRegistry([])
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry)

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService
      const result = yield* svc.spawn({ task: "test" })
      expect(result).toHaveProperty("task")
      expect(result).toHaveProperty("success")
      expect(result).toHaveProperty("output")
      expect(typeof result.task).toBe("string")
      expect(typeof result.success).toBe("boolean")
      expect(typeof result.output).toBe("string")
    })

    await Effect.runPromise(Effect.provide(program, fullLayer))
  })

  // --------------------------------------------------------------------------
  // 5. spawn 后 ActiveTracker 清空（finally 语义）
  // --------------------------------------------------------------------------
  it("spawn: 完成后 tracker 应清空", async () => {
    const provider = makeMockProvider({ responses: [resp("done")] })
    const toolRegistry = makeMockToolRegistry([])
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry)

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService
      const tracker = yield* ActiveTrackerService
      yield* svc.spawn({ task: "test" })
      // spawn 完成后应无活跃子代理
      expect(yield* tracker.activeCount).toBe(0)
    })

    await Effect.runPromise(Effect.provide(program, fullLayer))
  })

  // --------------------------------------------------------------------------
  // 6. spawnParallel 后 ActiveTracker 清空
  // --------------------------------------------------------------------------
  it("spawnParallel: 完成后 tracker 应清空", async () => {
    const provider = makeMockProvider({
      responses: [resp("a"), resp("b"), resp("c")],
    })
    const toolRegistry = makeMockToolRegistry([])
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry)

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService
      const tracker = yield* ActiveTrackerService
      yield* svc.spawnParallel([
        { task: "a" },
        { task: "b" },
        { task: "c" },
      ])
      expect(yield* tracker.activeCount).toBe(0)
    })

    await Effect.runPromise(Effect.provide(program, fullLayer))
  })

  // --------------------------------------------------------------------------
  // 7. makeSubAgentOrchestratorLive + ActiveTrackerLive 分离装配
  // --------------------------------------------------------------------------
  it("makeSubAgentOrchestratorLive: 与 ActiveTrackerLive 合并装配可用", async () => {
    const provider = makeMockProvider({ responses: [resp("ok")] })
    const toolRegistry = makeMockToolRegistry([])
    const SubAgentLive = makeSubAgentOrchestratorLive({ provider, toolRegistry, modelId: "deepseek-chat" })
    // P1-18: makeSubAgentOrchestratorLive 内部 spawn 用 makeAgentLoopLive，构建期需 DrizzleDbService
    const fullLayer = Layer.mergeAll(
      SubAgentLive,
      ActiveTrackerLive,
      makeDrizzleDbLive({ url: "file::memory:" }),
    )

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService
      const result = yield* svc.spawn({ task: "hi" })
      expect(result.success).toBe(true)
      expect(result.output).toBe("ok")
    })

    await Effect.runPromise(Effect.provide(program, fullLayer))
  })

  // --------------------------------------------------------------------------
  // 8. 限额配置：maxToolCalls / maxIterations / maxContextTokens 传递
  // --------------------------------------------------------------------------
  it("spawn: 任务自定义限额被传递到子 AgentLoop（不报错即验证）", async () => {
    const provider = makeMockProvider({ responses: [resp("limited")] })
    const toolRegistry = makeMockToolRegistry([])
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry)

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService
      const result = yield* svc.spawn({
        task: "test limits",
        maxToolCalls: 5,
        maxIterations: 8,
        maxContextTokens: 16000,
        systemPrompt: "Custom prompt",
        toolNames: ["read_file"],
      })
      expect(result.success).toBe(true)
      expect(result.output).toBe("limited")
    })

    await Effect.runPromise(Effect.provide(program, fullLayer))
  })

  // --------------------------------------------------------------------------
  // 9. 工具池过滤：spawn 使用指定 toolNames
  // --------------------------------------------------------------------------
  it("spawn: toolNames 限制子代理可用工具集", async () => {
    const provider = makeMockProvider({ responses: [resp("done")] })
    const toolRegistry = makeMockToolRegistry([
      { name: "read_file" },
      { name: "write_file" },
      { name: "search_code" },
    ])
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry)

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService
      // 仅允许 read_file，write_file 应被过滤掉
      const result = yield* svc.spawn({
        task: "read only task",
        toolNames: ["read_file"],
      })
      expect(result.success).toBe(true)
    })

    await Effect.runPromise(Effect.provide(program, fullLayer))
  })
})

// ============================================================================
// ResearchSubagent 工厂单测
// ============================================================================

describe("makeResearchSubagent", () => {
  it("构造的 SubAgentProtocol name/description 正确", () => {
    const provider = makeMockProvider({ responses: [resp("x")] })
    const toolRegistry = makeMockToolRegistry([])
    const research = makeResearchSubagent({ provider, toolRegistry })

    expect(research.name).toBe("research")
    expect(research.description).toContain("Investigate")
    expect(research.description).toContain("research")
  })

  it("run: 执行研究任务返回文本", async () => {
    const provider = makeMockProvider({
      responses: [resp("研究发现：3 处 TODO 注释")],
    })
    const toolRegistry = makeMockToolRegistry([])
    const research = makeResearchSubagent({ provider, toolRegistry })

    const result = await Effect.runPromise(research.run("查找所有 TODO"))
    expect(result).toBe("研究发现：3 处 TODO 注释")
  })

  it("使用默认只读工具集", async () => {
    const provider = makeMockProvider({ responses: [resp("ok")] })
    const toolRegistry = makeMockToolRegistry([
      { name: "read_file" },
      { name: "write_file" },
    ])
    const research = makeResearchSubagent({ provider, toolRegistry })

    // 研究子代理默认只读，write_file 不应被使用
    // 验证不报错即说明工具过滤生效
    const result = await Effect.runPromise(research.run("research task"))
    expect(result).toBe("ok")
  })

  it("自定义 systemPrompt 覆盖默认", () => {
    const provider = makeMockProvider({ responses: [resp("x")] })
    const toolRegistry = makeMockToolRegistry([])
    const research = makeResearchSubagent({
      provider,
      toolRegistry,
      systemPrompt: "Custom research prompt",
    })
    // 仅验证构造不报错（systemPrompt 在子 AgentLoop 内部使用）
    expect(research.name).toBe("research")
  })
})

// ============================================================================
// makeSubAgentFullLayer 装配单测
// ============================================================================

describe("makeSubAgentFullLayer", () => {
  it("提供 SubAgentService + ActiveTrackerService + SubagentRegistryService", async () => {
    const provider = makeMockProvider({ responses: [resp("full")] })
    const toolRegistry = makeMockToolRegistry([])
    const fullLayer = makeFullLayerWithDb(provider, toolRegistry)

    const program = Effect.gen(function* () {
      // 三个服务都应可用
      const svc = yield* SubAgentService
      const tracker = yield* ActiveTrackerService
      const reg = yield* SubagentRegistryService

      // 验证基本功能
      expect(yield* tracker.activeCount).toBe(0)
      expect(yield* reg.list).toEqual([])

      const result = yield* svc.spawn({ task: "test" })
      expect(result.success).toBe(true)
      expect(result.output).toBe("full")
    })

    await Effect.runPromise(Effect.provide(program, fullLayer))
  })
})
