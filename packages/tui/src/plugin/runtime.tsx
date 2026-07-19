// plugin/runtime.tsx — 插件运行时: 加载、注册、调用、生命周期
// 对标 OpenCode `tui/src/plugin/runtime.tsx`
//
// 设计:
// - 用 Effect.gen 管理插件加载流程 (AGENTS.md: Effect 模式)
// - 兼容现有 context-core.tsx 的 PluginRuntime 接口 ({ Slot, routes: Map })
//   扩展字段为可选, 不破坏 App.tsx 既有调用
// - 同一插件 id 重复加载会被拒绝 (返回 Effect.fail)
// - 加载错误通过 status signal 暴露, 不抛出打断其他插件

import { createContext, createSignal, useContext, type JSX, type ParentProps } from "solid-js"
import { Effect } from "effect"
import {
  CodepilotTuiPluginError,
  createPluginRoutes,
  type CodepilotTuiPlugin,
  type CodepilotTuiPluginApi,
  type CodepilotTuiPluginRoutes,
  type CodepilotTuiSlotName,
  type CodepilotTuiSlotPlugin,
} from "./api"
import { createSlots, type CodepilotTuiSlots } from "./slots"

// ---------------------------------------------------------------------------
// 插件状态
// ---------------------------------------------------------------------------

export type CodepilotTuiPluginStatus =
  | { readonly id: string; readonly state: "loaded"; readonly at: number }
  | { readonly id: string; readonly state: "error"; readonly at: number; readonly message: string }
  | { readonly id: string; readonly state: "disposed"; readonly at: number }

// ---------------------------------------------------------------------------
// Runtime 接口 — 兼容 context-core.PluginRuntime, 扩展加载能力
// ---------------------------------------------------------------------------

/**
 * 新版 PluginRuntime.
 * 兼容 context-core.tsx 的 PluginRuntime (含 Slot + routes: Map),
 * 同时扩展 register/load/status/dispose 等方法.
 */
export interface CodepilotTuiPluginRuntime {
  /** SolidJS 组件: 渲染指定 name 插槽 (兼容现有 PluginRuntime.Slot) */
  readonly Slot: (props: { readonly name: CodepilotTuiSlotName }) => JSX.Element
  /** Map<routeName, render> (兼容现有 PluginRuntime.routes) */
  readonly routes: Map<string, (params: unknown) => unknown>
  /** 插槽实例 (供 SlotHostProvider 注入) */
  readonly slots: CodepilotTuiSlots
  /** 路由注册表 (供 adapters 桥接到 TuiPluginApi.route.register) */
  readonly routesRegistry: CodepilotTuiPluginRoutes
  /** 当前已加载插件状态 (signal) */
  readonly status: () => ReadonlyArray<CodepilotTuiPluginStatus>
  /** 加载单个插件 (Effect 包装) */
  readonly load: (plugin: CodepilotTuiPlugin, api: CodepilotTuiPluginApi) => Effect.Effect<void, CodepilotTuiPluginError>
  /** 批量加载插件 (顺序执行, 单个失败不影响其他) */
  readonly loadAll: (
    plugins: ReadonlyArray<CodepilotTuiPlugin>,
    api: CodepilotTuiPluginApi,
  ) => Effect.Effect<ReadonlyArray<CodepilotTuiPluginStatus>, never>
  /** 卸载单个插件 */
  readonly unload: (id: string) => Effect.Effect<void, CodepilotTuiPluginError>
  /** 卸载全部 */
  readonly dispose: () => Effect.Effect<void, never>
}

// ---------------------------------------------------------------------------
// createPluginRuntime
// ---------------------------------------------------------------------------

interface LoadedEntry {
  readonly plugin: CodepilotTuiPlugin
  readonly disposers: ReadonlyArray<() => void>
  readonly at: number
}

export function createPluginRuntime(): CodepilotTuiPluginRuntime {
  const slots = createSlots()
  const routesRegistry = createPluginRoutes()
  const [status, setStatus] = createSignal<ReadonlyArray<CodepilotTuiPluginStatus>>([])
  const loaded = new Map<string, LoadedEntry>()

  // 兼容 context-core.PluginRuntime.routes: Map<string, (params) => unknown>
  // 这是一个静态 Map, 实际渲染逻辑通过 routesRegistry.get() 查询
  // 为了让现有 App.tsx 的 routes.some(n => ...) 调用工作, 我们在 load 时同步写入此 Map
  const routesMap = new Map<string, (params: unknown) => unknown>()

  const updateStatus = (entry: CodepilotTuiPluginStatus): void => {
    setStatus((prev) => {
      const others = prev.filter((p) => p.id !== entry.id)
      return [...others, entry]
    })
  }

  const load = (
    plugin: CodepilotTuiPlugin,
    api: CodepilotTuiPluginApi,
  ): Effect.Effect<void, CodepilotTuiPluginError> =>
    Effect.gen(function* () {
      if (loaded.has(plugin.id)) {
        yield* Effect.fail(
          new CodepilotTuiPluginError(plugin.id, `plugin already loaded`),
        )
      }

      const disposers: (() => void)[] = []
      const at = Date.now()

      // 1. 静态 slots 声明
      if (plugin.slots) {
        for (const slotPlugin of plugin.slots) {
          // Loose → 具名: 用 unknown 中转 (运行时只读 id/slot/render/when 字段)
          const dispose = slots.register(
            slotPlugin as unknown as CodepilotTuiSlotPlugin<CodepilotTuiSlotName>,
          )
          disposers.push(dispose)
        }
      }

      // 2. 静态 routes 声明
      if (plugin.routes) {
        const dispose = routesRegistry.register(plugin.routes)
        disposers.push(dispose)
        // 同步到兼容 Map (后注册覆盖)
        for (const r of plugin.routes) {
          routesMap.set(r.name, r.render as (params: unknown) => unknown)
        }
      }

      // 3. 静态 commands (v1 兼容, 走 api.command.register)
      if (plugin.commands && plugin.commands.length > 0) {
        const dispose = api.command.register(() => plugin.commands!)
        disposers.push(dispose)
      }

      // 4. 调用 init
      if (plugin.init) {
        try {
          const maybeDispose = plugin.init(api)
          if (typeof maybeDispose === "function") {
            disposers.push(maybeDispose)
          }
        } catch (err) {
          // 回滚已注册的 disposer
          for (const d of disposers) {
            try {
              d()
            } catch {
              /* ignore */
            }
          }
          updateStatus({
            id: plugin.id,
            state: "error",
            at,
            message: err instanceof Error ? err.message : String(err),
          })
          yield* Effect.fail(
            new CodepilotTuiPluginError(plugin.id, `init failed`, err),
          )
        }
      }

      loaded.set(plugin.id, { plugin, disposers, at })
      updateStatus({ id: plugin.id, state: "loaded", at })
    })

  const loadAll = (
    plugins: ReadonlyArray<CodepilotTuiPlugin>,
    api: CodepilotTuiPluginApi,
  ): Effect.Effect<ReadonlyArray<CodepilotTuiPluginStatus>, never> =>
    Effect.gen(function* () {
      for (const p of plugins) {
        yield* Effect.gen(function* () {
          yield* load(p, api)
        }).pipe(
          Effect.catchAll((err) =>
            Effect.sync(() => {
              // 错误已通过 status signal 暴露, loadAll 不打断
              void err
            }),
          ),
        )
      }
      return status()
    })

  const unload = (id: string): Effect.Effect<void, CodepilotTuiPluginError> =>
    Effect.gen(function* () {
      const entry = loaded.get(id)
      if (!entry) {
        yield* Effect.fail(
          new CodepilotTuiPluginError(id, `plugin not loaded`),
        )
      }
      // 反向 dispose
      for (let i = entry!.disposers.length - 1; i >= 0; i--) {
        try {
          entry!.disposers[i]!()
        } catch {
          /* ignore */
        }
      }
      loaded.delete(id!)
      updateStatus({ id: id!, state: "disposed", at: Date.now() })
    })

  const dispose = (): Effect.Effect<void, never> =>
    Effect.gen(function* () {
      const ids = Array.from(loaded.keys())
      for (const id of ids) {
        yield* Effect.gen(function* () {
          yield* unload(id)
        }).pipe(
          Effect.catchAll(() => Effect.sync(() => undefined) as Effect.Effect<void, never>),
        )
      }
      slots.clear()
      routesMap.clear()
    })

  // Slot 组件 — 兼容 context-core.PluginRuntime.Slot 签名 (props: { name: string })
  const Slot = (props: { readonly name: CodepilotTuiSlotName }): JSX.Element =>
    slots.Slot({ name: props.name })

  return {
    Slot,
    routes: routesMap,
    slots,
    routesRegistry,
    status,
    load,
    loadAll,
    unload,
    dispose,
  }
}

// ---------------------------------------------------------------------------
// SolidJS Context — 提供 runtime 给深层组件
// (与 context-core 的 PluginRuntimeProvider 区别命名, 避免冲突)
// ---------------------------------------------------------------------------

const PluginRuntimeV2Context = createContext<CodepilotTuiPluginRuntime | undefined>(undefined)

export function PluginRuntimeV2Provider(
  props: ParentProps<{ readonly runtime: CodepilotTuiPluginRuntime }>,
): JSX.Element {
  return (
    <PluginRuntimeV2Context.Provider value={props.runtime}>
      {props.children}
    </PluginRuntimeV2Context.Provider>
  )
}

export function usePluginRuntimeV2(): CodepilotTuiPluginRuntime | undefined {
  return useContext(PluginRuntimeV2Context)
}

// ---------------------------------------------------------------------------
// TuiPluginHost — 顶层 host (对标 OpenCode TuiPluginHost)
// ---------------------------------------------------------------------------

export interface CodepilotTuiPluginHost {
  readonly start: (
    input: {
      readonly api: CodepilotTuiPluginApi
      readonly plugins: ReadonlyArray<CodepilotTuiPlugin>
    },
  ) => Effect.Effect<ReadonlyArray<CodepilotTuiPluginStatus>, never>
  readonly dispose: () => Effect.Effect<void, never>
  readonly runtime: CodepilotTuiPluginRuntime
}

export function createPluginHost(): CodepilotTuiPluginHost {
  const runtime = createPluginRuntime()
  return {
    runtime,
    start: ({ api, plugins }) => runtime.loadAll(plugins, api),
    dispose: () => runtime.dispose(),
  }
}
