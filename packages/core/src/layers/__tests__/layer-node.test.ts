// makeGlobalNode 依赖图单测 — T3.5 #87/#88 + T4.1 #19 FailoverProviderNode 装配
// 验证 makeGlobalNode + buildLayer + checkDependencies + describeGraph + formatGraph
// + FailoverProviderNode 装配闭环 (T4.1 #19)
//
// 注: ConfigNode/LoggerNode/DbNode/DrizzleDbNode/AppBaseNode 为 T3.5 计划声明,
//     但 T3.5 工作未实际落地 (layer 文件无 Node 声明)。
//     T4.1 不扩展修复 T3.5 遗留, 仅用测试用 Node + FailoverProviderNode 验证通用 helper。
import { describe, it, expect } from "bun:test"
import { Context, Effect, Layer } from "effect"
import {
  makeGlobalNode,
  buildLayer,
  checkDependencies,
  describeGraph,
  formatGraph,
  MissingDependencyError,
} from "../layer-node"
import {
  FailoverProviderNode,
  FailoverProviderService,
  FailoverProviderLive,
  AppWithFailoverNode,
  AppWithFailoverLive,
  buildAppWithFailoverLayer,
} from "../index"

// ============================================================================
// 测试用 Service / Node (替代 T3.5 未落地的 ConfigNode/LoggerNode/DbNode)
// ============================================================================

class TestServiceA extends Context.Tag("TestServiceA")<
  TestServiceA,
  { readonly id: string }
>() {}
class TestServiceB extends Context.Tag("TestServiceB")<
  TestServiceB,
  { readonly id: string }
>() {}

const TestLiveA = Layer.succeed(TestServiceA, TestServiceA.of({ id: "a" }))
const TestLiveB = Layer.succeed(TestServiceB, TestServiceB.of({ id: "b" }))

const TestNodeA = makeGlobalNode({
  service: TestServiceA,
  layer: TestLiveA,
  deps: [],
})
const TestNodeB = makeGlobalNode({
  service: TestServiceB,
  layer: TestLiveB,
  deps: [TestNodeA],
})

// ============================================================================
// makeGlobalNode (T3.5 #88)
// ============================================================================

describe("makeGlobalNode (T3.5 #88)", () => {
  it("TestNodeA.id 取自 Context.Tag.key", () => {
    expect(TestNodeA.id).toBe("TestServiceA")
    expect(TestNodeB.id).toBe("TestServiceB")
  })

  it("TestNodeA.service 等于 TestServiceA", () => {
    expect(TestNodeA.service).toBe(TestServiceA)
    expect(TestNodeB.service).toBe(TestServiceB)
  })

  it("TestNodeA.deps 为空数组 (叶子节点)", () => {
    expect(TestNodeA.deps).toHaveLength(0)
  })

  it("TestNodeB.deps 包含 TestNodeA (显式依赖声明)", () => {
    expect(TestNodeB.deps).toHaveLength(1)
    expect(TestNodeB.deps[0].id).toBe("TestServiceA")
  })

  it("FailoverProviderNode.id 取自 Context.Tag.key (T4.1 #19)", () => {
    expect(FailoverProviderNode.id).toBe("FailoverProviderService")
  })

  it("FailoverProviderNode.service 等于 FailoverProviderService (T4.1 #19)", () => {
    expect(FailoverProviderNode.service).toBe(FailoverProviderService)
  })

  it("FailoverProviderNode.deps 为空数组 (叶子节点, T4.1 #19)", () => {
    expect(FailoverProviderNode.deps).toHaveLength(0)
  })

  it("AppWithFailoverNode.deps 包含 FailoverProviderNode (T4.1 #19)", () => {
    const depIds = AppWithFailoverNode.deps.map((d) => d.id)
    expect(depIds).toContain("FailoverProviderService")
  })
})

// ============================================================================
// describeGraph (T3.5 #88)
// ============================================================================

describe("describeGraph (T3.5 #88)", () => {
  it("TestNodeA 返回单节点描述", () => {
    const desc = describeGraph(TestNodeA)
    expect(desc).toHaveLength(1)
    expect(desc[0].id).toBe("TestServiceA")
    expect(desc[0].depIds).toEqual([])
  })

  it("TestNodeB 返回含传递依赖的描述", () => {
    const desc = describeGraph(TestNodeB)
    expect(desc).toHaveLength(2)
    const ids = desc.map((d) => d.id)
    expect(ids).toContain("TestServiceA")
    expect(ids).toContain("TestServiceB")
    const bDesc = desc.find((d) => d.id === "TestServiceB")
    expect(bDesc?.depIds).toEqual(["TestServiceA"])
  })

  it("FailoverProviderNode 返回单节点描述 (T4.1 #19)", () => {
    const desc = describeGraph(FailoverProviderNode)
    expect(desc).toHaveLength(1)
    expect(desc[0].id).toBe("FailoverProviderService")
    expect(desc[0].depIds).toEqual([])
  })

  it("AppWithFailoverNode 返回含 FailoverProviderService 的描述 (T4.1 #19)", () => {
    const desc = describeGraph(AppWithFailoverNode)
    const ids = desc.map((d) => d.id)
    expect(ids).toContain("FailoverProviderService")
  })
})

// ============================================================================
// formatGraph (T3.5 #88)
// ============================================================================

describe("formatGraph (T3.5 #88)", () => {
  it("TestNodeA 格式化为单行文本", () => {
    const text = formatGraph(TestNodeA)
    expect(text).toContain("TestServiceA")
    expect(text).toContain("deps: []")
  })

  it("TestNodeB 格式化含 TestServiceA 依赖", () => {
    const text = formatGraph(TestNodeB)
    expect(text).toContain("TestServiceA")
    expect(text).toContain("TestServiceB")
    expect(text).toContain("[TestServiceA]")
  })

  it("FailoverProviderNode 格式化 (T4.1 #19)", () => {
    const text = formatGraph(FailoverProviderNode)
    expect(text).toContain("FailoverProviderService")
    expect(text).toContain("deps: []")
  })
})

// ============================================================================
// buildLayer (T3.5 #88)
// ============================================================================

describe("buildLayer (T3.5 #88)", () => {
  it("buildLayer(TestNodeA) 可装配并运行 TestServiceA", async () => {
    const program = Effect.gen(function* () {
      const a = yield* TestServiceA
      return a.id
    })
    const result = await Effect.runPromise(
      // buildLayer 返回 Layer<TestServiceA, never, never> (TestNodeA 无依赖),
      // Effect.provide 自动收窄 R=TestServiceA → never, 无需 cast (P2-D1.1.3 修复)。
      Effect.provide(program, buildLayer(TestNodeA)),
    )
    expect(result).toBe("a")
  })

  it("buildLayer(TestNodeB) 可装配并运行含传递依赖 (TestServiceA + TestServiceB)", async () => {
    const program = Effect.gen(function* () {
      const a = yield* TestServiceA
      const b = yield* TestServiceB
      return `${a.id}-${b.id}`
    })
    const result = await Effect.runPromise(
      // legit cast: buildLayer 内部 mergeAll 实际提供 TestServiceA + TestServiceB,
      // 但返回类型签名仅暴露根节点的 ROut=TestServiceB (P2-D1.1.3 保留的等价 cast),
      // TS 无法看到 TestServiceA 已被提供, 故仍需 cast 至 Effect<string, never, never>。
      Effect.provide(program, buildLayer(TestNodeB)) as unknown as Effect.Effect<
        string,
        never,
        never
      >,
    )
    expect(result).toBe("a-b")
  })

  it("buildLayer(FailoverProviderNode) 可装配 FailoverProviderService (T4.1 #19)", async () => {
    const program = Effect.gen(function* () {
      const fo = yield* FailoverProviderService
      return fo.id
    })
    const result = await Effect.runPromise(
      // FailoverProviderNode 无依赖, buildLayer 返回 Layer<FailoverProviderService, never, never>,
      // Effect.provide 自动收窄, 无需 cast (P2-D1.1.3 修复)。
      Effect.provide(program, buildLayer(FailoverProviderNode)),
    )
    // 空 providers 占位 → id="failover-empty"
    expect(result).toBe("failover-empty")
  })

  it("buildAppWithFailoverLayer() 可装配 FailoverProviderService (T4.1 #19)", async () => {
    const program = Effect.gen(function* () {
      const fo = yield* FailoverProviderService
      return fo.id
    })
    const result = await Effect.runPromise(
      // legit cast: buildAppWithFailoverLayer 返回 Layer<unknown, never, unknown>
      // (AppWithFailoverNode 类型为 GlobalNode 默认 <unknown, unknown>),
      // unknown 在 ROut 位置无法收窄 FailoverProviderService, TS 仍认为依赖未消解,
      // 故需 cast 至 Effect<string, never, never>。运行时 Layer 实际提供该 Service。
      Effect.provide(program, buildAppWithFailoverLayer()) as unknown as Effect.Effect<
        string,
        never,
        never
      >,
    )
    expect(result).toBe("failover-empty")
  })

  it("AppWithFailoverLive 与 buildAppWithFailoverLayer 行为等价 (向后兼容, T4.1 #19)", async () => {
    const program = Effect.gen(function* () {
      const fo = yield* FailoverProviderService
      return fo.id
    })
    const fromLive = await Effect.runPromise(
      // legit cast: AppWithFailoverLive 是 Layer.mergeAll(LoggerLive, ConfigLive, FailoverProviderLive)
      // 的结果, TS 推断的 ROut 为联合类型但与 program 的 R=FailoverProviderService 收窄后
      // 仍可能保留 LoggerService/ConfigService 残余需求, 需 cast 至 never。
      Effect.provide(program, AppWithFailoverLive) as unknown as Effect.Effect<
        string,
        never,
        never
      >,
    )
    const fromNode = await Effect.runPromise(
      // legit cast: 同上 buildAppWithFailoverLayer 返回 Layer<unknown, never, unknown>。
      Effect.provide(program, buildAppWithFailoverLayer()) as unknown as Effect.Effect<
        string,
        never,
        never
      >,
    )
    expect(fromLive).toBe("failover-empty")
    expect(fromNode).toBe("failover-empty")
  })
})

// ============================================================================
// checkDependencies (T3.5 #88)
// ============================================================================

describe("checkDependencies (T3.5 #88)", () => {
  it("依赖满足时返回 void (TestNodeA 无依赖)", async () => {
    // checkDependencies ctx 参数为 Context<never> (P2-D1.1.3 修复后),
    // 接受任意 Context<X>, 无需 cast。
    const result = await Effect.runPromise(
      checkDependencies(TestNodeA, Context.empty()),
    )
    expect(result).toBeUndefined()
  })

  it("依赖满足时返回 void (TestNodeB 依赖 TestServiceA, context 含 TestServiceA)", async () => {
    const ctx = Context.make(TestServiceA, TestServiceA.of({ id: "a" }))
    const result = await Effect.runPromise(
      checkDependencies(TestNodeB, ctx),
    )
    expect(result).toBeUndefined()
  })

  it("依赖缺失时返回 MissingDependencyError (TestNodeB 缺 TestServiceA)", async () => {
    const result = await Effect.runPromiseExit(
      checkDependencies(TestNodeB, Context.empty()),
    )
    expect(result._tag).toBe("Failure")
    if (result._tag === "Failure") {
      const err = result.cause._tag === "Fail" ? result.cause.error : null
      expect(err).toBeInstanceOf(MissingDependencyError)
      if (err instanceof MissingDependencyError) {
        expect(err.nodeId).toBe("TestServiceB")
        expect(err.missingDepIds).toContain("TestServiceA")
      }
    }
  })

  it("FailoverProviderNode 无依赖, 空 context 即可满足 (T4.1 #19)", async () => {
    const result = await Effect.runPromise(
      checkDependencies(FailoverProviderNode, Context.empty()),
    )
    expect(result).toBeUndefined()
  })
})

// ============================================================================
// Layer 模式对齐验证 (T3.5 #87 + T4.1 #19)
// ============================================================================

describe("Layer 模式对齐验证 (T3.5 #87 + T4.1 #19)", () => {
  it("FailoverProviderLive 已定义 (对齐 OpenCode Service/Layer 模式)", () => {
    expect(FailoverProviderLive).toBeDefined()
    expect(typeof FailoverProviderLive).toBe("object")
  })

  it("FailoverProviderNode 含 id/service/layer/deps 四字段 (对齐 makeGlobalNode)", () => {
    expect(FailoverProviderNode.id).toBeTypeOf("string")
    expect(FailoverProviderNode.service).toBeDefined()
    expect(FailoverProviderNode.layer).toBeDefined()
    expect(Array.isArray(FailoverProviderNode.deps)).toBe(true)
  })

  it("AppWithFailoverNode 含 id/service/layer/deps 四字段 (T4.1 #19)", () => {
    expect(AppWithFailoverNode.id).toBeTypeOf("string")
    expect(AppWithFailoverNode.service).toBeDefined()
    expect(AppWithFailoverNode.layer).toBeDefined()
    expect(Array.isArray(AppWithFailoverNode.deps)).toBe(true)
  })
})
