// T4.2 验证测试：AdvancedToolsLayer 注册 9/9 + makeAllAdvancedTools 工厂
//
// 关联: audit-v2 #21 / S6（"实现-装配断层"）
// 验证点:
//   1. makeAllAdvancedTools 返回 9 个工具（3 自包含 + 6 服务依赖）
//   2. AdvancedToolsLayer 在提供 7 个 Service 实例后注册 9/9 工具
//   3. 9 个工具名清单与设计一致
import { describe, it, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { McpClientService } from "../../../mcp/client"
import { MemoryService } from "../../../memory/service"
import { RepoMapService } from "../../../repomap/service"
import { ActiveTrackerService, SubAgentService } from "../../../subagent/service"
import { SchedulerService } from "../../../scheduler/service"
import { ToolRegistryLive } from "../../registry"
import { ToolRegistryService } from "../../service"
import {
  AdvancedToolsLayer,
  makeAllAdvancedTools,
  type AdvancedToolDeps,
} from "../index"
import { SkillToolService } from "../skill"

// ---------------------------------------------------------------------------
// Mock Service 实例（最小可用 stub）
// ---------------------------------------------------------------------------

const mockMcp: typeof McpClientService.Service = {
  listServers: () => Effect.succeed([]),
  listTools: () => Effect.succeed([]),
  callTool: () =>
    Effect.succeed({
      output: "",
      isError: false,
      server: "",
      tool: "",
      content: [],
    }),
  getServerConfig: () => Effect.succeed(undefined),
  getAllServerConfigs: () => Effect.succeed({}),
} as unknown as typeof McpClientService.Service

const mockSkill: typeof SkillToolService.Service = {
  activate: () =>
    Effect.succeed({
      name: "",
      instructions: "",
      triggers: [],
    }),
  listSkills: () => Effect.succeed([]),
  getAvailableSkills: () => Effect.succeed([]),
} as unknown as typeof SkillToolService.Service

const mockSubagent: typeof SubAgentService.Service = {
  spawn: () =>
    Effect.succeed({
      task: "",
      success: true,
      output: "",
    }),
  spawnParallel: () => Effect.succeed([]),
} as unknown as typeof SubAgentService.Service

const mockTracker: typeof ActiveTrackerService.Service = {
  begin: () => Effect.succeed(Effect.succeed(undefined)),
  active: Effect.succeed([]),
  activeCount: Effect.succeed(0),
  activeNames: Effect.succeed([]),
} as unknown as typeof ActiveTrackerService.Service

const mockMemory: typeof MemoryService.Service = {
  add: () => Effect.succeed(undefined),
  get: () => Effect.succeed(undefined),
  list: () => Effect.succeed([]),
  delete: () => Effect.succeed(false),
  clear: () => Effect.succeed(0),
  render: () => Effect.succeed(""),
} as unknown as typeof MemoryService.Service

const mockRepomap: typeof RepoMapService.Service = {
  build: () => Effect.succeed(""),
  buildForQuery: () => Effect.succeed(""),
} as unknown as typeof RepoMapService.Service

const mockScheduler: typeof SchedulerService.Service = {
  schedule: () => Effect.succeed(""),
  cancel: () => Effect.succeed(true),
  list: () => Effect.succeed([]),
  get: () => Effect.succeed(undefined),
  enable: () => Effect.succeed(undefined),
  disable: () => Effect.succeed(undefined),
  start: () => Effect.succeed(undefined),
  stop: () => Effect.succeed(undefined),
} as unknown as typeof SchedulerService.Service

// ---------------------------------------------------------------------------
// 期望的 9 个工具名清单（与 makeAllAdvancedTools 实现一一对应）
// ---------------------------------------------------------------------------

const EXPECTED_9_TOOL_NAMES = [
  "web_search",
  "web_fetch",
  "todo",
  "mcp",
  "skill",
  "subagent",
  "memory",
  "repomap",
  "task",
] as const

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("T4.2: makeAllAdvancedTools — 9 工具工厂", () => {
  it("应返回 9 个 ToolDefinition", () => {
    const deps: AdvancedToolDeps = {
      mcp: mockMcp,
      skill: mockSkill,
      subagent: mockSubagent,
      tracker: mockTracker,
      memory: mockMemory,
      repomap: mockRepomap,
      scheduler: mockScheduler,
    }
    const tools = makeAllAdvancedTools(deps)
    expect(tools.length).toBe(9)
  })

  it("9 个工具名应与设计清单完全一致", () => {
    const deps: AdvancedToolDeps = {
      mcp: mockMcp,
      skill: mockSkill,
      subagent: mockSubagent,
      tracker: mockTracker,
      memory: mockMemory,
      repomap: mockRepomap,
      scheduler: mockScheduler,
    }
    const tools = makeAllAdvancedTools(deps)
    const names = tools.map((t) => t.name).sort()
    const expected = [...EXPECTED_9_TOOL_NAMES].sort()
    expect(names).toEqual(expected)
  })

  it("每个 ToolDefinition 应满足接口契约（name/description/execute）", () => {
    const deps: AdvancedToolDeps = {
      mcp: mockMcp,
      skill: mockSkill,
      subagent: mockSubagent,
      tracker: mockTracker,
      memory: mockMemory,
      repomap: mockRepomap,
      scheduler: mockScheduler,
    }
    const tools = makeAllAdvancedTools(deps)
    for (const t of tools) {
      expect(typeof t.name).toBe("string")
      expect(t.name.length).toBeGreaterThan(0)
      expect(typeof t.description).toBe("string")
      expect(t.description.length).toBeGreaterThan(0)
      expect(typeof t.execute).toBe("function")
    }
  })
})

describe("T4.2: AdvancedToolsLayer — 9/9 注册（audit-v2 #21 / S6 修复）", () => {
  it("装配 7 个 Service 后应注册 9/9 工具到 ToolRegistryService", async () => {
    // 1. 构造 7 个 Service 的 mock Layer
    const servicesLayer = Layer.mergeAll(
      Layer.succeed(McpClientService, mockMcp),
      Layer.succeed(SkillToolService, mockSkill),
      Layer.succeed(SubAgentService, mockSubagent),
      Layer.succeed(ActiveTrackerService, mockTracker),
      Layer.succeed(MemoryService, mockMemory),
      Layer.succeed(RepoMapService, mockRepomap),
      Layer.succeed(SchedulerService, mockScheduler),
    )

    // 2. AdvancedToolsLayer 依赖 ToolRegistryService + 7 Service
    //    装配顺序: AdvancedToolsLayer ← (servicesLayer + ToolRegistryLive)
    const fullLayer = Layer.provideMerge(
      Layer.provideMerge(AdvancedToolsLayer, servicesLayer),
      ToolRegistryLive,
    )

    // 3. 运行: 触发 Layer 装配 + 列出已注册工具
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const registry = yield* ToolRegistryService
        return yield* registry.list()
      }).pipe(Effect.provide(fullLayer)),
    )

    // 4. 断言: 9/9 注册
    expect(result.length).toBe(9)
    const sortedResult = [...result].sort()
    const sortedExpected = [...EXPECTED_9_TOOL_NAMES].sort()
    expect(sortedResult).toEqual(sortedExpected)
  })

  it("应注册全部 9 个工具，且每个可通过 registry.get(name) 检索", async () => {
    const servicesLayer = Layer.mergeAll(
      Layer.succeed(McpClientService, mockMcp),
      Layer.succeed(SkillToolService, mockSkill),
      Layer.succeed(SubAgentService, mockSubagent),
      Layer.succeed(ActiveTrackerService, mockTracker),
      Layer.succeed(MemoryService, mockMemory),
      Layer.succeed(RepoMapService, mockRepomap),
      Layer.succeed(SchedulerService, mockScheduler),
    )
    const fullLayer = Layer.provideMerge(
      Layer.provideMerge(AdvancedToolsLayer, servicesLayer),
      ToolRegistryLive,
    )

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const registry = yield* ToolRegistryService
        const names = yield* registry.list()
        // 逐个 get 验证（任一缺失会抛 ToolError.notFound）
        const tools = []
        for (const name of names) {
          tools.push(yield* registry.get(name))
        }
        return tools
      }).pipe(Effect.provide(fullLayer)),
    )

    expect(result.length).toBe(9)
    const names = result.map((t) => t.name).sort()
    expect(names).toEqual([...EXPECTED_9_TOOL_NAMES].sort())
  })
})
