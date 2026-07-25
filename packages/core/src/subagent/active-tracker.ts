// ActiveTrackerService — 运行中子代理追踪器（对应 Python ActiveTracker）。
//
// 位置：原 `subagent/service.ts`（单文件塞 3 个 Service，core-internal-cleanup-v1 D6-A 拆分）
// → 独立为 `subagent/active-tracker.ts`，与 SubAgentService / SubagentRegistryService 分离。
//
// 设计要点：
// - 对应 Python ActiveTracker（threading.Lock 保护 _runs 列表）
// - TS 版用 Ref<ReadonlyArray<RunInfo>> 替代（Effect Fiber 安全的原子引用）
// - begin 返回一个结束回调 Effect，调用后从活跃列表中移除该子代理
//
// 用法：
// ```ts
// const tracker = yield* ActiveTrackerService
// const done = yield* tracker.begin("subagent-42")
// try {
//   // ... 执行子代理任务 ...
// } finally {
//   yield* done  // 标记结束
// }
// ```
import { Context, Effect } from "effect"
import type { RunInfo } from "./types"

/**
 * ActiveTrackerService — 追踪正在运行的子代理。
 *
 * 对应 Python ActiveTracker（threading.Lock 保护 _runs 列表）。
 * TS 版用 Ref<ReadonlyArray<RunInfo>> 替代（Effect Fiber 安全的原子引用）。
 *
 * begin 返回一个结束回调 Effect，调用后从活跃列表中移除该子代理。
 * 用法：
 * ```ts
 * const tracker = yield* ActiveTrackerService
 * const done = yield* tracker.begin("subagent-42")
 * try {
 *   // ... 执行子代理任务 ...
 * } finally {
 *   yield* done  // 标记结束
 * }
 * ```
 */
export class ActiveTrackerService extends Context.Tag("ActiveTrackerService")<
  ActiveTrackerService,
  {
    /** 标记子代理开始执行，返回结束回调 Effect。 */
    readonly begin: (
      name: string,
    ) => Effect.Effect<Effect.Effect<void>>
    /** 返回当前运行中的子代理列表（快照）。 */
    readonly active: Effect.Effect<ReadonlyArray<RunInfo>>
    /** 返回当前运行中的子代理数量。 */
    readonly activeCount: Effect.Effect<number>
    /** 返回当前运行中的子代理名称（去重排序）。 */
    readonly activeNames: Effect.Effect<ReadonlyArray<string>>
  }
>() {}
