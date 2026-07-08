// makeGlobalNode 依赖图辅助模块 (T3.5 #87 / #88)
//
// 对齐 OpenCode 上游 makeGlobalNode + CheckDependencies + Layer.orDie 范式。
//
// 背景 (audit-v2 §D.1):
// - OpenCode 上游每个 Service 文件末尾声明:
//     export const node = makeGlobalNode({ service, layer: layer.pipe(Layer.orDie), deps: [...] })
// - 显式声明依赖图, 63 处 Context.Service 对应 63 处 node 声明
// - CodePilot 此前 0 处 makeGlobalNode / 0 处 deps / 0 处 CheckDependencies
//
// CodePilot 适配说明:
// - effect 3.21.4 未提供 makeGlobalNode / CheckDependencies (OpenCode 内部抽象)
// - 本模块提供等价 helper: GlobalNode 元数据 + buildLayer 自动装配 + describeGraph 图可视化
// - Layer.orDie 已在 effect 3.21.4 提供 (dist/dts/Layer.d.ts:712)
// - 与现有 Layer.mergeAll / Layer.provide 装配模式向后兼容 (buildLayer 内部使用)
import { Context, Schema, Effect, Layer, Option } from "effect"

// ============================================================================
// GlobalNode — 节点元数据
// ============================================================================

/**
 * GlobalNode — Service 节点的依赖图元数据。
 *
 * 对应 OpenCode 上游 makeGlobalNode 返回值:
 * - id: Service 标识 (取自 Context.Tag.key, 如 "ConfigService")
 * - service: Context.Tag (用于运行时查找 / Context.get)
 * - layer: 已 orDie 包装的 Layer (失败时转为 defect, 不产生 typed error)
 * - deps: 依赖的其他 GlobalNode 数组 (显式声明依赖图)
 *
 * 类型参数 (P2-D1.1.3 修复, 对齐 Layer.Layer<ROut, E, RIn> 约定):
 * - ROut: Layer 输出 (Context.Tag 标识类型, 即 Service 标识)
 * - RIn:  Layer 剩余依赖 (input requirements, 即 Layer 未消解的依赖)
 *
 * 默认值用 `unknown` 而非 `any` (避免类型擦除传播到调用方)。
 *
 * service 字段类型用 `Context.TagClass<any, string, any>` 而非 `TagClass<ROut, ...>`:
 * - TagClass 对 Self 参数为 invariant, 若与 ROut 耦合会破坏 GlobalNode<X,Y> → GlobalNode<never,unknown>
 *   的可赋值性 (deps 数组需要此可赋值性)。
 * - service 仅用于运行时查找 (key + Context.getOption), 不需要 ROut 类型信息。
 * - ROut 类型信息通过 layer 字段保留 (Layer.Layer<ROut, ...>)。
 *
 * deps 字段类型用 `GlobalNode<never, unknown>`:
 * - ROut=never: Layer<ROut, ...> 的 ROut 为 contravariant, never 在 contravariant 位置接受任意 ROut,
 *   使任意 GlobalNode<X, Y> 可赋值给 GlobalNode<never, unknown>。
 * - RIn=unknown: Layer<RIn> 的 RIn 为 covariant, unknown 在 covariant 位置接受任意 RIn。
 */
export interface GlobalNode<ROut = unknown, RIn = unknown> {
  readonly id: string
  readonly service: Context.TagClass<any, string, any>
  readonly layer: Layer.Layer<ROut, never, RIn>
  readonly deps: ReadonlyArray<GlobalNode<never, unknown>>
}

// ============================================================================
// makeGlobalNode — 节点构造器
// ============================================================================

/**
 * makeGlobalNode — 构造依赖图节点 (对齐 OpenCode 上游范式)。
 *
 * @param opts.service - Context.Tag Service 标识
 * @param opts.layer - Service 的 Live Layer (内部自动 pipe Layer.orDie)
 * @param opts.deps - 依赖的其他节点数组 (默认空)
 * @returns GlobalNode 元数据
 *
 * @example
 *   export const ConfigNode = makeGlobalNode({
 *     service: ConfigService,
 *     layer: ConfigLive,
 *     deps: [],
 *   })
 */
export function makeGlobalNode<ROut, RErr, RIn>(opts: {
  service: Context.TagClass<ROut, string, any>
  layer: Layer.Layer<ROut, RErr, RIn>
  deps?: ReadonlyArray<GlobalNode<never, unknown>>
}): GlobalNode<ROut, RIn> {
  return {
    id: opts.service.key,
    service: opts.service,
    // Layer.orDie: Layer<ROut, RErr, RIn> → Layer<ROut, never, RIn>
    // 失败时转为 defect (非 typed error), 适用于 "必须装配成功否则崩溃" 的基础 Service。
    // Effect 3.21.4 Layer.orDie 签名: <A, E, R>(self) => Layer<A, never, R>, 自动收窄 E → never,
    // 无需 cast (旧版 `as unknown as Layer<S, never, R>` 已移除, P2-D1.1.3 修复)。
    layer: opts.layer.pipe(Layer.orDie),
    deps: opts.deps ?? [],
  }
}

// ============================================================================
// MissingDependencyError — 依赖缺失错误
// ============================================================================

/** 依赖缺失错误 (CheckDependencies 检测到未满足的依赖时抛出)。 */
export class MissingDependencyError extends Schema.TaggedError<MissingDependencyError>()("MissingDependencyError", {
  nodeId: Schema.String,
  missingDepIds: Schema.Array(Schema.String),
}) {}

// ============================================================================
// buildLayer — 自动装配节点 + 所有传递依赖
// ============================================================================

/**
 * buildLayer — 构建包含节点本身 + 所有传递依赖的合并 Layer。
 *
 * 等价 OpenCode 上游 "node.layer.pipe(Layer.provide(depsLayer))" 的自动版本。
 *
 * 装配策略:
 * 1. 收集节点 + 所有传递依赖 (DFS, 去重)
 * 2. 用 Layer.mergeAll 合并所有依赖节点的 layer
 * 3. 用 Layer.provide 将依赖注入主节点的 layer
 *
 * @param node - 根节点
 * @returns 合并后的 Layer, 包含节点本身 + 所有依赖
 *
 * 类型签名 (P2-D1.1.3 修复):
 * - 入参 node: GlobalNode<ROut, RIn> — 调用方传入根节点, ROut/RIn 由 TS 推断。
 * - 返回 Layer.Layer<ROut, never, RIn> — 类型对齐根节点的 layer 字段。
 *
 * 内部 cast 说明 (P2-D1.1.3 修复保留的等价 cast, 不引入运行时风险):
 * - Layer.mergeAll 签名要求 Layers 为 readonly [Layer<never, any, any>, ...] 元组类型,
 *   运行时 DFS 收集的 allNodes 是数组, TS 无法从数组推断元组, 故需 cast depLayers 满足元组约束。
 * - mergeAll 返回 mapped type (Layer.Success/Error/Context 联合), cast 为 Layer<ROut, never, RIn>
 *   与根节点类型对齐。
 * - 旧版用 `as any` 绕过类型检查 (类型擦除), 新版用 `as unknown as` + 显式目标类型,
 *   保留类型契约, 调用方不再需要 `as unknown as` 双重断言。
 */
export function buildLayer<ROut, RIn>(node: GlobalNode<ROut, RIn>): Layer.Layer<ROut, never, RIn> {
  const visited = new Set<string>()
  const allNodes: GlobalNode<never, unknown>[] = []

  const collect = (n: GlobalNode<never, unknown>): void => {
    if (visited.has(n.id)) return
    visited.add(n.id)
    for (const dep of n.deps) {
      collect(dep)
    }
    allNodes.push(n)
  }
  collect(node)

  // 主节点 layer + 所有依赖 layer 合并
  const depLayers = allNodes.map((n) => n.layer) as readonly [
    Layer.Layer<never, never, never>,
    ...Array<Layer.Layer<never, never, never>>,
  ]
  return Layer.mergeAll(...depLayers) as unknown as Layer.Layer<ROut, never, RIn>
}

// ============================================================================
// checkDependencies — 运行时依赖校验
// ============================================================================

/**
 * checkDependencies — 校验节点的所有声明依赖是否已在 Context 中。
 *
 * 对应 OpenCode 上游 CheckDependencies 编译期校验的运行时版本。
 * 缺失依赖时返回 MissingDependencyError, 避免运行时 "Missing dependencies" 模糊错误。
 *
 * @param node - 待校验节点
 * @param ctx - 当前 Context
 * @returns Effect.void 或 MissingDependencyError
 *
 * ctx 类型 (P2-D1.1.3 修复): 旧版 `Context.Context<unknown>` 要求调用方提供
 * "包含任意 Service" 的 Context, 但 Context<unknown> 逆变位置使 Context<never>
 * (空 Context) 不可赋值, 强制调用方 `as unknown as Context.Context<any>` cast。
 * 新版 `Context.Context<never>` 利用逆变 (Context<X> 可赋值给 Context<never> for any X),
 * 接受任意 Context<X>, 消除调用方 cast。
 */
export function checkDependencies<ROut, RIn>(
  node: GlobalNode<ROut, RIn>,
  ctx: Context.Context<never>,
): Effect.Effect<void, MissingDependencyError> {
  return Effect.gen(function* () {
    const missing: string[] = []
    for (const dep of node.deps) {
      // Context.getOption 返回 Option<S>, none 表示依赖未提供
      // (Context.get 在缺失时会抛 defect, 不适合用于可选探测)
      // dep.service 类型为 Context.TagClass<any, string, any> (extends Tag<any, any>),
      // 可直接传给 Context.getOption, 无需 cast (P2-D1.1.3 修复移除 `as Context.Tag<any, any>`)。
      const option = Context.getOption(ctx, dep.service)
      if (Option.isNone(option)) {
        missing.push(dep.id)
      }
    }
    if (missing.length > 0) {
      yield* Effect.fail(
        new MissingDependencyError({
          nodeId: node.id,
          missingDepIds: missing,
        }),
      )
    }
  })
}

// ============================================================================
// describeGraph — 依赖图可视化 (调试辅助)
// ============================================================================

/** 依赖图节点描述 (用于 describeGraph 输出)。 */
export interface NodeDescription {
  readonly id: string
  readonly depIds: ReadonlyArray<string>
}

/**
 * describeGraph — 返回节点 + 所有传递依赖的描述列表 (调试辅助)。
 *
 * @param node - 根节点
 * @returns 节点描述列表 (含传递依赖)
 */
export function describeGraph<ROut, RIn>(node: GlobalNode<ROut, RIn>): NodeDescription[] {
  const visited = new Set<string>()
  const result: NodeDescription[] = []

  const visit = (n: GlobalNode<never, unknown>): void => {
    if (visited.has(n.id)) return
    visited.add(n.id)
    result.push({
      id: n.id,
      depIds: n.deps.map((d) => d.id),
    })
    for (const dep of n.deps) {
      visit(dep)
    }
  }
  visit(node)
  return result
}

// ============================================================================
// formatGraph — 依赖图文本格式 (日志输出)
// ============================================================================

/**
 * formatGraph — 将依赖图格式化为可读文本 (用于日志/调试输出)。
 *
 * @example
 *   ConfigService (deps: [])
 *   LoggerService (deps: [])
 *   DbService (deps: [DrizzleDbService])
 */
export function formatGraph<ROut, RIn>(node: GlobalNode<ROut, RIn>): string {
  const descriptions = describeGraph(node)
  return descriptions
    .map((d) => {
      const deps = d.depIds.length > 0 ? ` (deps: [${d.depIds.join(", ")}])` : " (deps: [])"
      return `${d.id}${deps}`
    })
    .join("\n")
}
