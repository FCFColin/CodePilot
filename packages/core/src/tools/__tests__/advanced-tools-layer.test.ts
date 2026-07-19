// T4.2 验证测试：makeAdvancedToolsV2Layer 注册 10/10 + makeAllAdvancedToolsV2 工厂
//
// Task 1.7 (codebase-deep-slim-v2): 从 V1 AdvancedToolsLayer 迁移到 V2 AdvancedToolsV2Layer。
// Task 2.4 (codebase-deep-slim-v2): SkillToolService Tag 已合并入 canonical SkillService；
//   AdvancedToolsV2Layer 改为 makeAdvancedToolsV2Layer(skillCallbacks) 工厂函数。
//
// 关联: audit-v2 #21 / S6（"实现-装配断层"）
// 验证点:
//   1. makeAllAdvancedToolsV2 返回 10 个 V2 ToolV2（3 自包含 + 7 服务依赖）
//   2. makeAdvancedToolsV2Layer 在提供 8 个 Service 实例后注册 10/10 工具到 LocationRegistry
//   3. 10 个工具名清单与设计一致（通过 Tool.info(t).name 提取）
import { describe, it, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { McpClientService } from "@codepilot/mcp"
import { MemoryService } from "../../memory/service"
import { RepoMapService } from "../../repomap/service"
import { ActiveTrackerService, SubAgentService } from "../../subagent/service"
import { SchedulerService } from "../../scheduler/service"
import { QuestionService, Tool } from "@codepilot/tool"
import {
  makeAdvancedToolsV2Layer,
  makeAllAdvancedToolsV2,
  type AdvancedToolDeps,
  type SkillToolCallbacks,
} from "../index"
import { LocationRegistry, LocationRegistryLive } from "../registry"
import { SkillService } from "../../skill"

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

// Task 2.4: mock canonical SkillService（替代原 SkillToolService Tag）
const mockCanonical: typeof SkillService.Service = {
  register: () => Effect.succeed(undefined),
  registerBundledSkills: () => Effect.succeed(0),
  scanDirectory: () => Effect.succeed(0),
  list: () => Effect.succeed([]),
  get: () => Effect.succeed(null),
  loadInstructions: () => Effect.succeed(null),
  findByTrigger: () => Effect.succeed([]),
  formatList: () => Effect.succeed(""),
  asPluginTransform: () =>
    ({
      name: "mock-skill",
      version: "0.0.0",
      description: "mock",
      capabilities: {},
      provider_ids: [],
      model_ids: [],
      entry_point: "",
      import_timeout_ms: 0,
      hook_timeout_ms: 0,
    }) as never,
} as unknown as typeof SkillService.Service

// Task 2.4: SkillToolCallbacks（readFile + yamlParse）— 测试用 noop 回调
const mockSkillCallbacks: SkillToolCallbacks = {
  readFile: () => Effect.succeed(""),
  yamlParse: () => null,
}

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

const mockQuestion: typeof QuestionService.Service = {
  ask: () => Effect.succeed(""),
} as unknown as typeof QuestionService.Service

// ---------------------------------------------------------------------------
// 期望的 10 个工具名清单（与 makeAllAdvancedToolsV2 实现一一对应）
// ---------------------------------------------------------------------------

const EXPECTED_10_TOOL_NAMES = [
  "web_search",
  "web_fetch",
  "todo",
  "mcp",
  "skill",
  "subagent",
  "memory",
  "repomap",
  "task",
  "ask_user_question",
] as const

// 构造 8 个 Service 的 mock Layer（makeAdvancedToolsV2Layer 依赖）
// Task 2.4: SkillToolService 替换为 canonical SkillService
function buildServicesLayer() {
  return Layer.mergeAll(
    Layer.succeed(McpClientService, mockMcp),
    Layer.succeed(SkillService, mockCanonical),
    Layer.succeed(SubAgentService, mockSubagent),
    Layer.succeed(ActiveTrackerService, mockTracker),
    Layer.succeed(MemoryService, mockMemory),
    Layer.succeed(RepoMapService, mockRepomap),
    Layer.succeed(SchedulerService, mockScheduler),
    Layer.succeed(QuestionService, mockQuestion),
  )
}

// 构造 AdvancedToolDeps（makeAllAdvancedToolsV2 工厂依赖）
// Task 2.4: skill 字段改为 SkillToolDeps（{ canonical, readFile, yamlParse }）
function buildDeps(): AdvancedToolDeps {
  return {
    mcp: mockMcp,
    skill: {
      canonical: mockCanonical,
      readFile: mockSkillCallbacks.readFile,
      yamlParse: mockSkillCallbacks.yamlParse,
    },
    subagent: mockSubagent,
    tracker: mockTracker,
    memory: mockMemory,
    repomap: mockRepomap,
    scheduler: mockScheduler,
    questionService: mockQuestion,
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("T4.2: makeAllAdvancedToolsV2 - 10 工具工厂", () => {
  it("应返回 10 个 V2 ToolV2", () => {
    const tools = makeAllAdvancedToolsV2(buildDeps())
    expect(tools.length).toBe(10)
  })

  it("10 个工具名应与设计清单完全一致", () => {
    const tools = makeAllAdvancedToolsV2(buildDeps())
    const names = tools.map((t) => Tool.info(t).name).sort()
    const expected = [...EXPECTED_10_TOOL_NAMES].sort()
    expect(names).toEqual(expected)
  })

  it("每个 ToolV2 应通过 Tool.info 暴露 name/description", () => {
    const tools = makeAllAdvancedToolsV2(buildDeps())
    for (const t of tools) {
      const info = Tool.info(t)
      expect(typeof info.name).toBe("string")
      expect(info.name.length).toBeGreaterThan(0)
      expect(typeof info.description).toBe("string")
      expect(info.description.length).toBeGreaterThan(0)
    }
  })
})

describe("T4.2: makeAdvancedToolsV2Layer - 10/10 注册（audit-v2 #21 / S6 修复）", () => {
  it("装配 8 个 Service + LocationRegistryLive 后应注册 10/10 工具到 LocationRegistry", async () => {
    // Task 2.4: AdvancedToolsV2Layer → makeAdvancedToolsV2Layer(skillCallbacks) 工厂
    // 1. makeAdvancedToolsV2Layer 依赖 LocationRegistry + 8 Service
    //    装配顺序: makeAdvancedToolsV2Layer(callbacks) <- (servicesLayer + LocationRegistryLive)
    const advancedLayer = makeAdvancedToolsV2Layer(mockSkillCallbacks)
    const fullLayer = Layer.provideMerge(
      Layer.provideMerge(advancedLayer, buildServicesLayer()),
      LocationRegistryLive,
    )

    // 2. 运行: 触发 Layer 装配 + 列出已注册工具
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const registry = yield* LocationRegistry
        return yield* registry.list()
      }).pipe(Effect.provide(fullLayer)),
    )

    // 3. 断言: 10/10 注册
    expect(result.length).toBe(10)
    const sortedResult = result.map((t) => Tool.info(t).name).sort()
    const sortedExpected = [...EXPECTED_10_TOOL_NAMES].sort()
    expect(sortedResult).toEqual(sortedExpected)
  })

  it("应注册全部 10 个工具，且每个可通过 registry.get(name) 检索", async () => {
    const advancedLayer = makeAdvancedToolsV2Layer(mockSkillCallbacks)
    const fullLayer = Layer.provideMerge(
      Layer.provideMerge(advancedLayer, buildServicesLayer()),
      LocationRegistryLive,
    )

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const registry = yield* LocationRegistry
        const tools = yield* registry.list()
        // 逐个 get 验证（V2 get 返回 ToolV2 | undefined）
        const retrieved = []
        for (const tool of tools) {
          const name = Tool.info(tool).name
          const found = yield* registry.get(name)
          retrieved.push(found)
        }
        return retrieved
      }).pipe(Effect.provide(fullLayer)),
    )

    expect(result.length).toBe(10)
    // 每个都应检索到（非 undefined）
    for (const t of result) {
      expect(t).toBeDefined()
    }
    const names = result.map((t) => Tool.info(t as never).name).sort()
    expect(names).toEqual([...EXPECTED_10_TOOL_NAMES].sort())
  })
})