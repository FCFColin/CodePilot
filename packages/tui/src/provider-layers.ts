// provider-layers.ts - 28 层 Provider 中的核心 5 个 Effect Layer 接入 (Phase 3 T3.2 MVP)
//
// 设计:
// - 28 层 Provider 已在 components/context.tsx 中以 SolidJS signal 形式实现 (内存版)
// - 本文件为 5 个核心 Provider 提供 Effect Layer 桥接, 供生产环境注入 Effect runtime
// - 其余 23 层保持内存 signal 实现, 标注 TODO 待后续接入 (T3.2 MVP 范围之外)
//
// 接入的 5 个核心 Provider (与 context.tsx 中定义对齐):
//  1 TuiConfigProvider  → TuiConfigService (配置读取)
//  2 SDKProvider         → SdkService (SDK URL/目录)
//  3 ProjectProvider    → ProjectService (工作区注册表)
//  4 KVProvider         → KvService (KV 存储)
//  5 ToastProvider      → ToastService (Toast 通知)
//
// 用法:
//   import { TuiProviderLayersLive } from "./provider-layers"
//   const program = Effect.gen(function* () {
//     const cfg = yield* TuiConfigService
//     const v = yield* cfg.get("mouse")
//   }).pipe(Effect.provide(TuiProviderLayersLive))
//
// 未接入的 23 层 (TODO 标注):
// - ExitProvider, EpilogueProvider, TuiPathsProvider, TuiTerminalEnvironmentProvider,
//   TuiStartupProvider, ClipboardProvider, OpencodeKeymapProvider, ArgsProvider,
//   RouteProvider, PluginRuntimeProvider, PermissionProvider, SyncProvider,
//   DataProvider, ThemeProvider, LocalProvider, PromptStashProvider, DialogProvider,
//   FrecencyProvider, PromptHistoryProvider, PromptRefProvider, EditorContextProvider,
//   LocationProvider, HistoryProvider

import { Context, Effect, Layer, Ref } from "effect"
import { DEFAULT_TUI_CONFIG, type TuiConfig } from "./components/context"

// ---------------------------------------------------------------------------
// 1. TuiConfigService (对应 TuiConfigProvider, 第 12 层)
// ---------------------------------------------------------------------------

export class TuiConfigError {
  readonly _tag = "TuiConfigError"
  constructor(readonly message: string) {}
}

export class TuiConfigService extends Context.Tag("TuiConfigService")<
  TuiConfigService,
  {
    readonly get: <K extends keyof TuiConfig>(key: K) => Effect.Effect<TuiConfig[K], TuiConfigError>
    readonly getAll: () => Effect.Effect<TuiConfig, never>
    readonly update: (patch: Partial<TuiConfig>) => Effect.Effect<void, never>
  }
>() {}

export const TuiConfigLive = Layer.effect(
  TuiConfigService,
  Effect.gen(function* () {
    const ref = yield* Ref.make<TuiConfig>({ ...DEFAULT_TUI_CONFIG })
    return TuiConfigService.of({
      get: (key) =>
        Effect.gen(function* () {
          const cfg = yield* Ref.get(ref)
          return cfg[key]
        }),
      getAll: () => Ref.get(ref),
      update: (patch) =>
        Ref.update(ref, (cfg) => ({ ...cfg, ...patch })),
    })
  }),
)

// ---------------------------------------------------------------------------
// 2. SdkService (对应 SDKProvider, 第 14 层)
// ---------------------------------------------------------------------------

export interface SdkConfig {
  readonly url: string
  readonly directory?: string
}

export class SdkService extends Context.Tag("SdkService")<
  SdkService,
  {
    readonly getUrl: () => Effect.Effect<string, never>
    readonly getDirectory: () => Effect.Effect<string | undefined, never>
    readonly setUrl: (url: string) => Effect.Effect<void, never>
  }
>() {}

export const SdkLive = Layer.effect(
  SdkService,
  Effect.gen(function* () {
    const ref = yield* Ref.make<SdkConfig>({ url: "http://localhost:0" })
    return SdkService.of({
      getUrl: () => Effect.map(Ref.get(ref), (c) => c.url),
      getDirectory: () => Effect.map(Ref.get(ref), (c) => c.directory),
      setUrl: (url) => Ref.update(ref, (c) => ({ ...c, url })),
    })
  }),
)

// ---------------------------------------------------------------------------
// 3. ProjectService (对应 ProjectProvider, 第 16 层)
// ---------------------------------------------------------------------------

export interface WorkspaceEntry {
  readonly id: string
  readonly info: unknown
}

export class ProjectService extends Context.Tag("ProjectService")<
  ProjectService,
  {
    readonly getCurrent: () => Effect.Effect<string | undefined, never>
    readonly setCurrent: (id: string) => Effect.Effect<void, never>
    readonly register: (entry: WorkspaceEntry) => Effect.Effect<void, never>
    readonly get: (id: string) => Effect.Effect<unknown, never>
    readonly list: () => Effect.Effect<ReadonlyArray<WorkspaceEntry>, never>
  }
>() {}

export const ProjectLive = Layer.effect(
  ProjectService,
  Effect.gen(function* () {
    const currentRef = yield* Ref.make<string | undefined>(undefined)
    const registryRef = yield* Ref.make<Map<string, WorkspaceEntry>>(new Map())
    return ProjectService.of({
      getCurrent: () => Ref.get(currentRef),
      setCurrent: (id) => Ref.set(currentRef, id),
      register: (entry) =>
        Ref.update(registryRef, (m) => {
          const next = new Map(m)
          next.set(entry.id, entry)
          return next
        }),
      get: (id) =>
        Effect.map(Ref.get(registryRef), (m) => m.get(id)?.info),
      list: () => Effect.map(Ref.get(registryRef), (m) => Array.from(m.values())),
    })
  }),
)

// ---------------------------------------------------------------------------
// 4. KvService (对应 KVProvider, 第 9 层)
// ---------------------------------------------------------------------------

export class KvService extends Context.Tag("KvService")<
  KvService,
  {
    readonly get: <T = unknown>(key: string, fallback?: T) => Effect.Effect<T, never>
    readonly set: (key: string, value: unknown) => Effect.Effect<void, never>
    readonly remove: (key: string) => Effect.Effect<void, never>
    readonly keys: () => Effect.Effect<ReadonlyArray<string>, never>
  }
>() {}

export const KvLive = Layer.effect(
  KvService,
  Effect.gen(function* () {
    const ref = yield* Ref.make<Map<string, unknown>>(new Map())
    return KvService.of({
      get: <T = unknown>(key: string, fallback?: T) =>
        Effect.map(Ref.get(ref), (m) => (m.get(key) as T | undefined) ?? fallback as T) as Effect.Effect<T, never>,
      set: (key, value) =>
        Ref.update(ref, (m) => {
          const next = new Map(m)
          next.set(key, value)
          return next
        }),
      remove: (key) =>
        Ref.update(ref, (m) => {
          const next = new Map(m)
          next.delete(key)
          return next
        }),
      keys: () => Effect.map(Ref.get(ref), (m) => Array.from(m.keys())),
    })
  }),
)

// ---------------------------------------------------------------------------
// 5. ToastService (对应 ToastProvider, 第 10 层)
// ---------------------------------------------------------------------------

export type ToastVariant = "info" | "success" | "warn" | "error"

export interface ToastEntry {
  readonly id: string
  readonly message: string
  readonly variant: ToastVariant
  readonly createdAt: number
}

export class ToastService extends Context.Tag("ToastService")<
  ToastService,
  {
    readonly show: (message: string, variant?: ToastVariant) => Effect.Effect<string, never>
    readonly list: () => Effect.Effect<ReadonlyArray<ToastEntry>, never>
    readonly dismiss: (id: string) => Effect.Effect<void, never>
    readonly clear: () => Effect.Effect<void, never>
  }
>() {}

export const ToastLive = Layer.effect(
  ToastService,
  Effect.gen(function* () {
    const ref = yield* Ref.make<ReadonlyArray<ToastEntry>>([])
    let counter = 0
    const nextId = () => `toast-${Date.now()}-${++counter}`
    return ToastService.of({
      show: (message, variant = "info") =>
        Effect.sync(() => {
          const entry: ToastEntry = {
            id: nextId(),
            message,
            variant,
            createdAt: Date.now(),
          }
          // 注意: Ref.update 不可在 Effect.sync 内嵌套调用, 拆为两个 effect
          return entry
        }).pipe(
          Effect.tap((entry) =>
            Ref.update(ref, (list) => [...list, entry]),
          ),
          Effect.map((entry) => entry.id),
        ),
      list: () => Ref.get(ref),
      dismiss: (id) =>
        Ref.update(ref, (list) => list.filter((t) => t.id !== id)),
      clear: () => Ref.set(ref, []),
    })
  }),
)

// ---------------------------------------------------------------------------
// 聚合 Layer — 一次性 provide 5 个核心 Provider
// ---------------------------------------------------------------------------

export const TuiProviderLayersLive = Layer.mergeAll(
  TuiConfigLive,
  SdkLive,
  ProjectLive,
  KvLive,
  ToastLive,
)

/**
 * 已接入 Effect Layer 的 Provider 名称 (T3.2 MVP 范围: 5 个)
 */
export const EFFECT_LAYERED_PROVIDERS = [
  "TuiConfigProvider",
  "SDKProvider",
  "ProjectProvider",
  "KVProvider",
  "ToastProvider",
] as const satisfies ReadonlyArray<string>

/**
 * 总 Provider 数量 (与 components/App.tsx PROVIDER_COUNT 对齐)
 */
export const TOTAL_PROVIDER_COUNT = 28

/**
 * 未接入 Effect Layer 的 Provider (23 个, 标注 TODO 待后续 Phase 接入)
 */
export const PENDING_LAYERED_PROVIDERS = [
  "ExitProvider",
  "EpilogueProvider",
  "TuiPathsProvider",
  "TuiTerminalEnvironmentProvider",
  "TuiStartupProvider",
  "ClipboardProvider",
  "OpencodeKeymapProvider",
  "ArgsProvider",
  "RouteProvider",
  "PluginRuntimeProvider",
  "PermissionProvider",
  "SyncProvider",
  "DataProvider",
  "ThemeProvider",
  "LocalProvider",
  "PromptStashProvider",
  "DialogProvider",
  "FrecencyProvider",
  "PromptHistoryProvider",
  "PromptRefProvider",
  "EditorContextProvider",
  "LocationProvider",
  "HistoryProvider",
] as const satisfies ReadonlyArray<string>
