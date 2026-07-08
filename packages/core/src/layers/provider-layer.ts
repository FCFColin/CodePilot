// FailoverProviderService (Layer 装配) — T4.1 #19/#20/S5 装配闭环
//
// 设计要点 (T4.1 对齐 audit-v2 #19 修复建议 b: 在 CLI Layer 中将 FailoverProvider 加入依赖图):
// - Context.Tag + Layer.effect + Service.of 三段式范式 (对齐 OpenCode 上游 / T3.5 #87)
// - 末尾声明 node = makeGlobalNode(...) (对齐 OpenCode makeGlobalNode / T3.5 #88)
// - 默认配置: 健康轮询 60s + 顺序故障切换 (audit-v2 #19 修复建议 a)
// - 默认启用 resilience (retry + rate-limit) + Queue.dropping 背压 (audit-v2 #20 修复建议 a/b)
//
// 装配方式:
//   1. 工厂模式 (推荐, 生产): makeFailoverProviderLayer(providers, options) — 调用方注入 providers
//   2. 依赖图模式 (测试/默认): buildLayer(FailoverProviderNode) — 空 providers 占位, 调用会失败
//   3. 扩展依赖图: buildAppWithFailoverLayer() — AppBase + FailoverProvider 占位
//
// 生产装配示例:
//   const providers = await loadProvidersFromConfig(config)
//   const live = makeFailoverProviderLayer(providers, DEFAULT_FAILOVER_OPTIONS)
//   const program = Effect.gen(function* () {
//     const fo = yield* FailoverProviderService
//     return yield* fo.generate(request)
//   })
//   await Effect.runPromise(Effect.provide(program, live))
import { Context, Effect, Layer, Stream } from "effect"
import {
  FailoverError,
  type LLMProviderService,
  OPENAI_TOOL_RESULT_ROLE,
} from "@codepilot/llm"
import { makeFailoverProvider, type FailoverProviderOptions } from "../provider/failover"
import { makeGlobalNode } from "./layer-node"

// ============================================================================
// FailoverProviderService — Context.Tag Service (T4.1 #19)
// ============================================================================

/**
 * FailoverProviderService — 包装多个 LLMProviderService 的故障切换 Service。
 *
 * 值为 LLMProviderService (id="failover"), 通过 makeFailoverProvider 构造。
 * 调用方可通过 Context.get(FailoverProviderService) 获取故障切换 provider 实例,
 * 替代直接使用单个 provider (单点故障, audit-v2 #19)。
 *
 * 装配位置: CLI Layer 依赖图 (layers/index.ts AppWithFailoverNode)
 * 装配方式:
 *   - makeFailoverProviderLayer(providers, options) — 工厂模式, 注入 providers
 *   - buildLayer(FailoverProviderNode) — 依赖图模式 (空 providers 占位)
 */
export class FailoverProviderService extends Context.Tag("FailoverProviderService")<
  FailoverProviderService,
  LLMProviderService
>() {}

// ============================================================================
// 默认配置 (T4.1 #19/#20 修复建议)
// ============================================================================

/**
 * 默认 FailoverProvider 配置 (audit-v2 #19 修复建议 a + #20 修复建议 a/b):
 * - healthCheckIntervalMs: 60000 (60s 健康轮询, #19)
 * - resilience: 启用 retry + rate-limit (#20 修复建议 a)
 *   - retry: attempts=3, delay=500ms, factor=2, maxDelay=10000ms
 *   - rateLimit: count=10, periodMs=60000 (10 req/min)
 * - backpressure: 启用 Queue.dropping 背压 (#20 修复建议 b, 与 T3.3 事件总线协调)
 *   - capacity: 16 (与 T3.3 事件总线 256 不同, LLM 请求更重)
 */
export const DEFAULT_FAILOVER_OPTIONS: FailoverProviderOptions = {
  healthCheckIntervalMs: 60_000,
  resilience: {
    retry: { attempts: 3, delay: 500, factor: 2, maxDelay: 10_000 },
    rateLimit: { count: 10, periodMs: 60_000 },
  },
  backpressure: { capacity: 16 },
}

// ============================================================================
// makeFailoverProviderLayer — 工厂函数 (T4.1 #19 主要装配 API)
// ============================================================================

/**
 * makeFailoverProviderLayer — 构造 FailoverProviderService Layer (工厂模式)。
 *
 * @param providers - LLMProviderService 数组 (按顺序故障切换)
 * @param options - FailoverProvider 配置, 默认使用 DEFAULT_FAILOVER_OPTIONS
 * @returns Layer, 提供 FailoverProviderService
 *
 * 装配流程:
 * 1. 调用 makeFailoverProvider(providers, options) 构造 FailoverProvider
 * 2. 用 FailoverProviderService.of(failoverProvider) 包装
 * 3. 返回 Layer.succeed(FailoverProviderService, service)
 *
 * 空 providers 处理: 返回占位 service (id="failover-empty"),
 * 调用 generate/stream 会失败 (FailoverError), 但 Layer 可装配。
 *
 * @example
 *   const providers = [anthropicSvc, openaiSvc]
 *   const live = makeFailoverProviderLayer(providers)
 *   const program = Effect.gen(function* () {
 *     const fo = yield* FailoverProviderService
 *     return yield* fo.generate(request)
 *   })
 *   await Effect.runPromise(Effect.provide(program, live))
 */
export function makeFailoverProviderLayer(
  providers: ReadonlyArray<LLMProviderService>,
  options: FailoverProviderOptions = DEFAULT_FAILOVER_OPTIONS,
): Layer.Layer<FailoverProviderService, FailoverError> {
  // P1-D3.3.5: 使用 Layer.scoped (非 Layer.effect) 提供 Scope,
  //   使 makeFailoverProvider 内部的 backpressureQueue acquireRelease finalizer
  //   能被注册, Layer 卸载时 Queue.shutdown 被显式调用, 避免资源泄漏。
  return Layer.scoped(
    FailoverProviderService,
    Effect.gen(function* () {
      if (providers.length === 0) {
        // 空 providers: 返回占位 service (id="failover-empty"), Layer 可装配但调用失败
        return FailoverProviderService.of({
          id: "failover-empty",
          apiVersion: "v1",
          toolResultRole: OPENAI_TOOL_RESULT_ROLE,
          stream: () => Stream.fail(new FailoverError({ message: "FailoverProvider 无 provider 配置" })),
          generate: () => Effect.fail(new FailoverError({ message: "FailoverProvider 无 provider 配置" })),
          nativeTools: () => [],
          formatToolResult: () => ({}),
          formatAssistantMessage: () => ({}),
        })
      }
      const failover = yield* makeFailoverProvider(providers, options)
      return FailoverProviderService.of(failover)
    }),
  )
}

// ============================================================================
// FailoverProviderLive — 默认生产 Layer (T4.1 #19)
// ============================================================================

/**
 * FailoverProviderLive — 默认生产 Layer (T4.1 #19/#20/S5)。
 *
 * 使用 DEFAULT_FAILOVER_OPTIONS + 空 providers 占位:
 * - 健康轮询 60s + 顺序故障切换 (#19)
 * - retry (3 次, 500ms 指数退避) + rate-limit (10 req/min) (#20)
 * - Queue.dropping 背压 (capacity=16) (#20, 与 T3.3 事件总线协调)
 *
 * 注: 空 providers 占位, 调用 generate/stream 会失败 (FailoverError)。
 * 生产环境应使用 makeFailoverProviderLayer(providers, options) 注入实际 providers,
 * 或通过 Layer.mergeAll 合并后用 Layer.provide 提供实际 providers。
 */
export const FailoverProviderLive = makeFailoverProviderLayer([], DEFAULT_FAILOVER_OPTIONS)

// ============================================================================
// FailoverProviderNode — 依赖图节点 (T4.1 #19 对齐 OpenCode makeGlobalNode / T3.5 #88)
// ============================================================================

/**
 * FailoverProviderNode — FailoverProvider 依赖图节点 (T4.1 #19)。
 *
 * - service: FailoverProviderService (Context.Tag 标识)
 * - layer: FailoverProviderLive (内部自动 pipe Layer.orDie)
 * - deps: [] (无外部依赖, providers 由调用方通过 makeFailoverProviderLayer 注入)
 *
 * 装配方式:
 *   1. 依赖图 (占位, 测试用):
 *      const live = buildLayer(FailoverProviderNode)
 *      // FailoverProviderService 可获取, 但 generate/stream 失败 (空 providers)
 *
 *   2. 工厂模式 (生产用):
 *      const live = makeFailoverProviderLayer(providers, DEFAULT_FAILOVER_OPTIONS)
 *      // FailoverProviderService 可获取, generate/stream 正常工作
 *
 *   3. 扩展依赖图 (T4.1 #19 修复建议 b):
 *      const live = buildAppWithFailoverLayer()
 *      // AppBase + FailoverProvider (占位)
 */
export const FailoverProviderNode = makeGlobalNode({
  service: FailoverProviderService,
  layer: FailoverProviderLive,
  deps: [],
})
