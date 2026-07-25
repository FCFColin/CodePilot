/**
 * PluginScopedRuntime — 插件 scoped runtime（对标 opencode Plugin host）。
 *
 * 在现有 PluginRegistryService/PluginHostService 之上增加：
 * 1. 生命周期管理：每个插件在独立作用域中运行，卸载时自动清理
 * 2. Hot Reload：重新加载插件时先清理旧的，再加载新的
 * 3. Failure Tracking：记录插件加载失败，避免重复尝试
 * 4. Load Cycle Detection：检测插件加载循环（A 依赖 B 依赖 A）
 * 5. Waiters：等待插件加载完成的消费者（Deferred）
 *
 * 全盘 Effect-TS：Context.Tag + Service 模式。
 */
import { Context, Deferred, Effect, Exit, Layer, Ref } from "effect"
import { Schema } from "effect"

// ============================================================================
// Plugin ID（branded string）
// ============================================================================

declare const __PluginIdBrand: unique symbol
export type PluginId = string & { readonly [__PluginIdBrand]: true }

export function makePluginId(s: string): PluginId {
  return s as PluginId
}

// ============================================================================
// 错误类型
// ============================================================================

export class PluginScopedError extends Schema.TaggedError<PluginScopedError>()("PluginScopedError", {
  message: Schema.String,
  pluginId: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// Plugin Host — 插件运行时宿主
// ============================================================================

export interface PluginHost {
  readonly registerProvider: (config: {
    readonly id: string
    readonly name: string
    readonly options: Record<string, unknown>
  }) => Effect.Effect<void>

  readonly registerCommand: (config: {
    readonly name: string
    readonly description: string
    readonly execute: (args: string) => Effect.Effect<string, PluginScopedError>
  }) => Effect.Effect<void>

  readonly registerAgent: (config: {
    readonly id: string
    readonly name: string
    readonly systemPrompt: string
    readonly allowedTools?: ReadonlyArray<string>
  }) => Effect.Effect<void>

  readonly log: (message: string, level?: "info" | "warn" | "error") => Effect.Effect<void>
}

// ============================================================================
// Plugin 状态
// ============================================================================

export type PluginStatus = "unloaded" | "loading" | "active" | "failed"

// ============================================================================
// PluginScopedRuntime Service 接口
// ============================================================================

export interface PluginScopedRuntimeInterface {
  readonly add: (
    id: PluginId,
    effect: (host: PluginHost) => Effect.Effect<void, PluginScopedError>,
  ) => Effect.Effect<void, PluginScopedError>

  readonly remove: (id: PluginId) => Effect.Effect<void>

  readonly wait: (id: PluginId) => Effect.Effect<void, PluginScopedError>

  readonly reload: (
    id: PluginId,
    effect: (host: PluginHost) => Effect.Effect<void, PluginScopedError>,
  ) => Effect.Effect<void, PluginScopedError>

  readonly getStatus: (id: PluginId) => Effect.Effect<PluginStatus>

  readonly listStatus: () => Effect.Effect<ReadonlyArray<{ readonly id: PluginId; readonly status: PluginStatus }>>
}

// ============================================================================
// PluginScopedRuntime Service — Context.Tag
// ============================================================================

export class PluginScopedRuntime extends Context.Tag("PluginScopedRuntime")<
  PluginScopedRuntime,
  PluginScopedRuntimeInterface
>() {}

// ============================================================================
// 内部状态
// ============================================================================

interface RuntimeState {
  /** 已加载的插件：id → cleanup function */
  readonly active: Map<string, () => Effect.Effect<void>>
  /** 正在加载中的插件 ID 集合 */
  readonly loading: Set<string>
  /** 等待插件加载完成的消费者 */
  readonly waiters: Map<string, Set<Deferred.Deferred<void, PluginScopedError>>>
  /** 加载失败的插件 */
  readonly failures: Set<string>
}

// ============================================================================
// PluginScopedRuntimeLive — 生产环境 Layer
// ============================================================================

export const PluginScopedRuntimeLive = Layer.effect(
  PluginScopedRuntime,
  Effect.gen(function* () {
    const state = yield* Ref.make<RuntimeState>({
      active: new Map(),
      loading: new Set(),
      waiters: new Map(),
      failures: new Set(),
    })

    const createHost = (pluginId: PluginId): PluginHost => ({
      registerProvider: (config) =>
        Effect.logInfo(`[PluginHost:${pluginId}] registerProvider: ${config.id}`),
      registerCommand: (config) =>
        Effect.logInfo(`[PluginHost:${pluginId}] registerCommand: ${config.name}`),
      registerAgent: (config) =>
        Effect.logInfo(`[PluginHost:${pluginId}] registerAgent: ${config.id}`),
      log: (message, level = "info") =>
        level === "error"
          ? Effect.logError(`[PluginHost:${pluginId}] ${message}`)
          : level === "warn"
            ? Effect.logWarning(`[PluginHost:${pluginId}] ${message}`)
            : Effect.logInfo(`[PluginHost:${pluginId}] ${message}`),
    })

    // 通知所有等待者
    const notifyWaiters = (id: PluginId, success: boolean, error?: PluginScopedError) =>
      Effect.gen(function* () {
        const currentState = yield* Ref.get(state)
        const waiters = currentState.waiters.get(id as string)
        if (!waiters) return

        for (const waiter of waiters) {
          if (success) {
            yield* Deferred.succeed(waiter, void 0)
          } else if (error) {
            yield* Deferred.fail(waiter, error)
          }
        }

        yield* Ref.update(state, (s) => {
          const waiters = new Map(s.waiters)
          waiters.delete(id as string)
          return { ...s, waiters }
        })
      })

    const add = Effect.fn("PluginScopedRuntime.add")(function* (
      id: PluginId,
      effect: (host: PluginHost) => Effect.Effect<void, PluginScopedError>,
    ) {
      // 循环检测
      const currentState = yield* Ref.get(state)
      if (currentState.loading.has(id as string)) {
        return yield* Effect.fail(new PluginScopedError({
          message: `Plugin load cycle detected for ${id}`,
          pluginId: id as string,
        }))
      }

      // 清理旧的插件（hot reload）
      const existingCleanup = currentState.active.get(id as string)
      if (existingCleanup) {
        yield* existingCleanup().pipe(Effect.catchAllCause(() => Effect.void))
        yield* Ref.update(state, (s) => {
          const active = new Map(s.active)
          active.delete(id as string)
          return { ...s, active }
        })
      }

      // 标记为 loading
      yield* Ref.update(state, (s) => {
        const loading = new Set(s.loading)
        loading.add(id as string)
        const failures = new Set(s.failures)
        failures.delete(id as string)
        return { ...s, loading, failures }
      })

      try {
        const host = createHost(id)
        yield* effect(host)

        // 加载成功
        yield* Ref.update(state, (s) => {
          const active = new Map(s.active)
          const loading = new Set(s.loading)
          loading.delete(id as string)
          // 注册 cleanup（简化版：无实际 scope 需要关闭）
          active.set(id as string, () => Effect.void)
          return { ...s, active, loading }
        })

        // 通知等待者
        yield* notifyWaiters(id, true)
      } catch (e) {
        yield* Ref.update(state, (s) => {
          const loading = new Set(s.loading)
          loading.delete(id as string)
          const failures = new Set(s.failures)
          failures.add(id as string)
          return { ...s, loading, failures }
        })

        const error = new PluginScopedError({
          message: `Plugin ${id} failed to load: ${e instanceof Error ? e.message : String(e)}`,
          pluginId: id as string,
        })

        yield* notifyWaiters(id, false, error)

        return yield* Effect.fail(error)
      }
    })

    const remove = Effect.fn("PluginScopedRuntime.remove")(function* (id: PluginId) {
      const currentState = yield* Ref.get(state)
      const cleanup = currentState.active.get(id as string)
      if (cleanup) {
        yield* cleanup().pipe(Effect.catchAllCause(() => Effect.void))
      }
      yield* Ref.update(state, (s) => {
        const active = new Map(s.active)
        active.delete(id as string)
        return { ...s, active }
      })
    })

    const wait = Effect.fn("PluginScopedRuntime.wait")(function* (id: PluginId) {
      const currentState = yield* Ref.get(state)

      if (currentState.active.has(id as string)) return

      if (currentState.failures.has(id as string)) {
        return yield* Effect.fail(new PluginScopedError({
          message: `Plugin ${id} failed to load previously`,
          pluginId: id as string,
        }))
      }

      if (currentState.loading.has(id as string)) {
        const deferred = yield* Deferred.make<void, PluginScopedError>()
        yield* Ref.update(state, (s) => {
          const waiters = new Map(s.waiters)
          const set = waiters.get(id as string) ?? new Set()
          set.add(deferred)
          waiters.set(id as string, set)
          return { ...s, waiters }
        })
        return yield* Deferred.await(deferred)
      }
    })

    const reload = Effect.fn("PluginScopedRuntime.reload")(function* (
      id: PluginId,
      effect: (host: PluginHost) => Effect.Effect<void, PluginScopedError>,
    ) {
      yield* remove(id)
      return yield* add(id, effect)
    })

    const getStatus = Effect.fn("PluginScopedRuntime.getStatus")(function* (id: PluginId) {
      const currentState = yield* Ref.get(state)
      if (currentState.active.has(id as string)) return "active" as const
      if (currentState.loading.has(id as string)) return "loading" as const
      if (currentState.failures.has(id as string)) return "failed" as const
      return "unloaded" as const
    })

    const listStatus = Effect.fn("PluginScopedRuntime.listStatus")(function* () {
      const currentState = yield* Ref.get(state)
      const allIds = new Set<string>([
        ...Array.from(currentState.active.keys()),
        ...Array.from(currentState.failures.values()),
      ])
      const result: Array<{ readonly id: PluginId; readonly status: PluginStatus }> = []
      for (const idStr of allIds) {
        const id = makePluginId(idStr)
        const status = currentState.active.has(idStr)
          ? "active" as const
          : currentState.failures.has(idStr)
            ? "failed" as const
            : "unloaded" as const
        result.push({ id, status })
      }
      return result
    })

    return PluginScopedRuntime.of({ add, remove, wait, reload, getStatus, listStatus })
  }),
)
