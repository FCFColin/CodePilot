// Layer 装配入口 — CodePilot Effect-TS Layer 集中导出与基础装配
//
// 设计要点 (T3.5 #87/#88 对齐 OpenCode 上游 Service/Layer 模式):
// - 历史 Layer 装配入口, 三个轻量 Service (Config/Logger/Db) 在此 re-export
// - 完整 Service 实现见各模块 *-layer.ts / *-service.ts (如 config/layer.ts, db/drizzle-db-service.ts)
// - T2.J.3: AppBaseLive 聚合 layers/ 内三个 Live, 提供基础装配入口 (非骨架)
// - T3.5 #88: 新增 AppBaseNode 依赖图声明 + buildAppBaseLayer (对齐 OpenCode makeGlobalNode)
//
// 调用方按需组合:
//   const live = Layer.mergeAll(AppBaseLive, ConfigManagerLive, DrizzleDbLive, SessionStoreLive, ...)
// 或使用依赖图版本:
//   const live = buildAppBaseLayer()  // 自动装配 AppBaseNode + 所有传递依赖
import { Layer } from "effect"
export * from "./config-layer"
export * from "./logger-layer"
export * from "./db-layer"
export * from "./layer-node"
export * from "./provider-layer"
import { ConfigLive, ConfigNode } from "./config-layer"
import { LoggerLive, LoggerNode } from "./logger-layer"
import { DbLive, DbNode } from "./db-layer"
import { buildLayer, makeGlobalNode, type GlobalNode } from "./layer-node"
import {
  FailoverProviderNode,
  FailoverProviderService,
  FailoverProviderLive,
} from "./provider-layer"
// Task 1.3.3 (S3 可观测性修复): TelemetryNoopLive 合并进 AppBaseLive,
// 使所有消费者 (CLI/Desktop/sidecar) 默认获得 TelemetryService。
// 业务代码通过 Effect.serviceOption(TelemetryService) 消费, Noop 时为 no-op。
// 真实 OTLP 后端可通过 Layer.provide(TelemetryLive(), RealBackendLive) 覆盖。
import { TelemetryNoopLive } from "../telemetry/service"

/**
 * AppBaseLive — 基础装配 Layer (T2.J.3)。
 *
 * 聚合 layers/ 目录内三个轻量 Service:
 * - LoggerLive: console.log/error/debug
 * - ConfigLive: 内存 Map (key→value)
 * - DbLive: 基于 DrizzleDbLive 的 SQLite 内存库
 *
 * 生产环境应额外合并各模块的完整 Live Layer:
 *   Layer.mergeAll(AppBaseLive, ConfigManagerLive, SessionStoreLive, ToolRegistryLive, ...)
 *
 * 注: 此为旧版装配入口, 保留向后兼容; 新代码推荐使用 buildAppBaseLayer()。
 */
export const AppBaseLive = Layer.mergeAll(LoggerLive, ConfigLive, DbLive, TelemetryNoopLive)

/**
 * AppBaseNode — 基础装配依赖图根节点 (T3.5 #88 对齐 OpenCode makeGlobalNode)。
 *
 * 显式声明三个基础 Service 的依赖关系:
 * - LoggerNode: 叶子节点 (无依赖)
 * - ConfigNode: 叶子节点 (无依赖)
 * - DbNode: 依赖 DrizzleDbNode (DbLive 内部 yield* DrizzleDbService)
 *
 * 依赖图可视化 (formatGraph(AppBaseNode)):
 *   AppBaseService (deps: [LoggerService, ConfigService, DbService])
 *   LoggerService (deps: [])
 *   ConfigService (deps: [])
 *   DbService (deps: [DrizzleDbService])
 *   DrizzleDbService (deps: [])
 *
 * 与旧版 AppBaseLive (Layer.mergeAll) 的区别:
 * - AppBaseLive: 隐式聚合, 缺失依赖运行时报 "Missing dependencies"
 * - AppBaseNode: 显式声明, buildLayer 自动装配, describeGraph 可视化, checkDependencies 校验
 */
export const AppBaseNode: GlobalNode = makeGlobalNode({
  // AppBaseNode 为聚合根节点, 使用 LoggerService 作为占位 service (无独立 Service)
  // 实际装配由 buildLayer 收集所有子节点 layer 合并完成
  service: LoggerNode.service,
  layer: Layer.mergeAll(LoggerLive, ConfigLive, DbLive, TelemetryNoopLive),
  deps: [LoggerNode, ConfigNode, DbNode],
})

/**
 * buildAppBaseLayer — 构建包含 AppBaseNode + 所有传递依赖的合并 Layer (T3.5 #88)。
 *
 * 等价 OpenCode 上游 "buildLayer(node)" 自动装配模式。
 * 内部调用 buildLayer(AppBaseNode), 收集所有传递依赖并合并。
 *
 * @returns 合并后的 Layer, 包含 LoggerService + ConfigService + DbService + DrizzleDbService
 *
 * 返回类型 (P2-D1.1.3 修复):
 * - 旧版 `Layer.Layer<any, never, any>` 会导致类型擦除传播到调用方 (~15.3% 文件受影响)。
 * - 新版返回 AppBaseNode 推断的 ROut/RIn (LoggerService + 传递依赖), 调用方按主节点类型使用。
 * - AppBaseNode 类型为 GlobalNode (默认 <unknown, unknown>), 故 buildLayer 返回
 *   Layer<unknown, never, unknown> — 比 `any` 更具体, 调用方仍可 Effect.serviceOption 探测合并 layer 中的其他 Service。
 */
export function buildAppBaseLayer(): Layer.Layer<unknown, never, unknown> {
  return buildLayer(AppBaseNode)
}

// ============================================================================
// T4.1 #19/#20/S5 — FailoverProvider 装配闭环
// ============================================================================

/**
 * AppWithFailoverLive — T4.1 #19 — 包含 FailoverProvider 的 App Layer。
 *
 * 合并 Logger + Config + FailoverProvider (健康轮询 60s + 顺序故障切换 +
 * retry + rateLimit + Queue.dropping 背压, 详见 DEFAULT_FAILOVER_OPTIONS)。
 *
 * 不含 DbLive: T1.5 待修复 (当前为 throw 占位), 含 DbLive 会让 Layer.mergeAll
 * 构建失败。生产装配应通过 Layer.provide 单独注入实际 DbLive。
 *
 * 注: FailoverProviderLive 使用空 providers 占位 (id="failover-empty"),
 * 调用 generate/stream 会失败 (FailoverError)。
 * 生产环境应通过 makeFailoverProviderLayer(providers, options) 注入实际 providers。
 */
export const AppWithFailoverLive = Layer.mergeAll(
  LoggerLive,
  ConfigLive,
  FailoverProviderLive,
)

/**
 * AppWithFailoverNode — T4.1 #19 — 依赖图根节点 (对齐 OpenCode makeGlobalNode / T3.5 #88)。
 *
 * - service: FailoverProviderService (T4.1 #19 主要装配目标)
 * - layer: FailoverProviderLive (内部已 pipe Layer.orDie)
 * - deps: [FailoverProviderNode] (显式声明依赖, 对齐 OpenCode deps 数组)
 *
 * 装配方式:
 *   const live = buildAppWithFailoverLayer()
 *   // FailoverProviderService 可获取 (空 providers 占位, 调用失败)
 *
 * 注: AppWithFailoverNode.id 与 FailoverProviderNode.id 相同 (均为 "FailoverProviderService"),
 *     buildLayer 的 DFS 去重逻辑会保留根节点 (AppWithFailoverNode), 仅装配其 layer。
 *     deps 声明用于依赖图可视化 (describeGraph / formatGraph) 与 checkDependencies。
 */
export const AppWithFailoverNode: GlobalNode = makeGlobalNode({
  service: FailoverProviderService,
  layer: FailoverProviderLive,
  deps: [FailoverProviderNode],
})

/**
 * buildAppWithFailoverLayer — T4.1 #19 — 依赖图自动装配 App + FailoverProvider。
 *
 * 等价 buildLayer(AppWithFailoverNode): DFS 收集 AppWithFailoverNode + 传递依赖
 * (id 去重, AppWithFailoverNode 与 FailoverProviderNode 同 id, 仅保留根节点),
 * 用 Layer.mergeAll 合并。
 *
 * @returns Layer, 提供 FailoverProviderService (空 providers 占位, id="failover-empty")
 *
 * 返回类型 (P2-D1.1.3 修复): 旧版 `Layer.Layer<any, never, any>` 改为 `Layer.Layer<unknown, never, unknown>`,
 * 消除类型擦除; AppWithFailoverNode 类型为 GlobalNode (默认 <unknown, unknown>), 故 buildLayer 返回
 * Layer<unknown, never, unknown>。调用方通过 Effect.serviceOption(FailoverProviderService) 探测 Service。
 */
export function buildAppWithFailoverLayer(): Layer.Layer<unknown, never, unknown> {
  return buildLayer(AppWithFailoverNode)
}
