/**
 * Location-scoped 工具注册表（Task 14: bridge-benchmark-gaps-v1）。
 *
 * 设计要点：
 * - 多 Location 可注册同名工具（latest active wins）
 * - get() 解析顺序：active Location → process Location（fallback）
 * - 与 legacy ToolDefinition（packages/core/src/tools/）并行：
 *   - 31 个 legacy 工具继续走 ToolRegistryService（process-global）
 *   - 新 ToolV2 工具通过本注册表支持 Location 隔离
 *   - Task 16 才将 legacy 工具迁移到 ToolV2
 *
 * 与 OpenCode 实现的差异：
 * - OpenCode 用 mutable Map + Layer.effect 闭包捕获
 * - 本实现用 Ref<Map> + Ref.update（与项目 SkillService 一致）
 *
 * 不依赖任何外部 Service（Layer.effect<_, never, never>），
 * 调用方通过 Layer.provideMerge 注入到 Root Layer。
 *
 * 位置：原 `core/src/tool/location-registry.ts`，core-internal-cleanup-v1 D6-A 合并至
 * `core/src/tools/registry/`，与 tools/ 子目录统一。
 */
import { Context, Effect, Layer, Ref, Schema } from "effect"
import type { ToolV2 } from "@codepilot/tool"

// ============================================================================
// Location 类型
// ============================================================================

/**
 * Location 标识（对应 OpenCode Location-scoped 注册模型）。
 *
 * 约定取值：
 * - "process" — 全局默认 Location（fallback，所有会话共享）
 * - "session:<id>" — 会话级 Location
 * - "thread:<id>" — 线程级 Location
 *
 * 同名工具可在不同 Location 注册，get() 按 active Location → process 优先级解析。
 */
export type Location = string

/** Process Location 常量（fallback 默认）。 */
export const PROCESS_LOCATION: Location = "process"

// ============================================================================
// LocationRegistryError — 标签化错误
// ============================================================================

/**
 * Location 注册表错误。
 *
 * 与项目其他错误（HookError）一致使用 Schema.TaggedError。
 */
export class LocationRegistryError extends Schema.TaggedError<LocationRegistryError>()(
  "LocationRegistryError",
  {
    message: Schema.String,
    location: Schema.optional(Schema.String),
    toolName: Schema.optional(Schema.String),
  },
) {}

// ============================================================================
// LocationRegistry Service
// ============================================================================

/**
 * Location 注册表服务接口。
 *
 * latest active wins 语义：
 * - 同 Location 同名工具：register 覆盖（最后注册胜出）
 * - 跨 Location 同名工具：get 返回 active Location 的版本，未命中回退 process
 *
 * Location 优先级（SubTask 14.2）：
 * 1. active Location（如当前 session）
 * 2. process Location（fallback，全局默认）
 */
export interface LocationRegistryInterface {
  /**
   * 在指定 Location 注册工具（latest active wins）。
   *
   * 同 Location 同名工具会被覆盖（最新注册胜出）。
   *
   * @param location - 目标 Location（如 "process" / "session:abc"）
   * @param tool - ToolV2 工具（name 由 Tool.make 校验，此处不重复校验）
   */
  readonly register: (
    location: Location,
    tool: ToolV2,
  ) => Effect.Effect<void, LocationRegistryError>

  /**
   * 注销指定 Location 上的工具。
   *
   * 若 Location 下无该工具，no-op（不报错）。
   * 若删除后 Location 工具集为空，移除该 Location 条目（避免空 Map 残留）。
   */
  readonly unregister: (
    location: Location,
    toolName: string,
  ) => Effect.Effect<void, LocationRegistryError>

  /**
   * 按名获取工具（latest active wins 语义，SubTask 14.1）。
   *
   * 解析顺序：
   * 1. active Location（如当前 session）— 命中则返回
   * 2. process Location（fallback）— 命中则返回
   * 3. 均未命中 — 返回 undefined
   *
   * @param toolName - 工具名
   */
  readonly get: (
    toolName: string,
  ) => Effect.Effect<ToolV2 | undefined, LocationRegistryError>

  /**
   * 列出工具。
   *
   * @param location - 指定 Location 则返回该 Location 全部工具；
   *                   不传则返回 active Location（fallback process）全部工具。
   *                   Location 不存在返回空数组。
   */
  readonly list: (
    location?: Location,
  ) => Effect.Effect<readonly ToolV2[], LocationRegistryError>

  /** 当前 active Location（undefined 时 get/list 回退到 process）。 */
  readonly activeLocation: Effect.Effect<Location | undefined>

  /**
   * 设置 active Location。
   *
   * @param location - 新的 active Location；传 undefined 重置为 process fallback
   */
  readonly setActiveLocation: (
    location: Location | undefined,
  ) => Effect.Effect<void>
}

export class LocationRegistry extends Context.Tag("LocationRegistry")<
  LocationRegistry,
  LocationRegistryInterface
>() {}

// ============================================================================
// LocationRegistryLive — Ref<Map> 持有状态
// ============================================================================

/**
 * Location 注册表 Live 实现。
 *
 * 状态：
 * - registryRef: Ref<Map<Location, Map<string, ToolV2>>>
 *     外层 Map 按 Location 索引，内层 Map 按 toolName 索引（保证同 Location 同名覆盖）
 * - activeLocationRef: Ref<Location | undefined>
 *
 * 不依赖任何外部 Service，错误通道为 never。
 */
export const LocationRegistryLive: Layer.Layer<LocationRegistry, never, never> = Layer.effect(
  LocationRegistry,
  Effect.gen(function* () {
    const registryRef = yield* Ref.make<Map<Location, Map<string, ToolV2>>>(
      new Map(),
    )
    const activeLocationRef = yield* Ref.make<Location | undefined>(undefined)

    return LocationRegistry.of({
      register: (location, tool) =>
        Effect.gen(function* () {
          yield* Ref.update(registryRef, (outer) => {
            const next = new Map(outer)
            const inner = new Map(next.get(location) ?? new Map<string, ToolV2>())
            inner.set(tool.name, tool)
            next.set(location, inner)
            return next
          })
        }),

      unregister: (location, toolName) =>
        Effect.gen(function* () {
          yield* Ref.update(registryRef, (outer) => {
            const inner = outer.get(location)
            if (!inner || !inner.has(toolName)) return outer
            const next = new Map(outer)
            const innerNext = new Map(inner)
            innerNext.delete(toolName)
            if (innerNext.size === 0) next.delete(location)
            else next.set(location, innerNext)
            return next
          })
        }),

      get: (toolName) =>
        Effect.gen(function* () {
          const outer = yield* Ref.get(registryRef)
          const active = yield* Ref.get(activeLocationRef)
          // 1. active Location 优先
          if (active !== undefined) {
            const fromActive = outer.get(active)?.get(toolName)
            if (fromActive !== undefined) return fromActive
          }
          // 2. process Location fallback
          return outer.get(PROCESS_LOCATION)?.get(toolName)
        }),

      list: (location) =>
        Effect.gen(function* () {
          const outer = yield* Ref.get(registryRef)
          const target =
            location ?? (yield* Ref.get(activeLocationRef)) ?? PROCESS_LOCATION
          const inner = outer.get(target)
          if (!inner) return [] as readonly ToolV2[]
          return Array.from(inner.values()) as readonly ToolV2[]
        }),

      activeLocation: Ref.get(activeLocationRef),

      setActiveLocation: (location) => Ref.set(activeLocationRef, location),
    })
  }),
)
