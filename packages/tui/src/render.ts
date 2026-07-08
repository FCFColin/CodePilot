// render.ts - OpenTUI Renderable 配置 (ADR-023 FFI+Zig 全量路径 + T0.6 降级策略)
// 对应 OpenCode packages/tui/src/app.tsx 中 createCliRenderer + render 部分
// 设计原则:
// - ADR-023: FFI+Zig 全量路径为首选 (mode === "ffi" | "bun-native")
// - T0.6 降级策略: mode === "fallback" 时使用基础 ANSI 渲染器 (功能受限但可启动)
// - 通过 renderer-detector 检测, 三态均不抛 FfiRendererUnavailable (除显式 requireFfiRenderer)
// - 配置项与 OpenCode 对齐 (targetFps=60, useKittyKeyboard, autoFocus=false 等)
// - render() 由 @opentui/solid 提供, 接收 SolidJS 树 + renderer
// - dispose 后清理 (Effect.acquireRelease 模式)

import type { CliRenderer } from "@opentui/core"
import { render as renderSolid } from "@opentui/solid"
import { Effect, Deferred, Schema } from "effect"
import { Scope } from "effect"
import { detectRenderer, getRenderer, type RendererInfo } from "./renderer-detector"

// renderSolid(tree, renderer) 返回 Promise<void> (不返回 unmount)
// 卸载通过 renderer.destroy() 完成 (触发 'destroy' 事件)

// ---------------------------------------------------------------------------
// 渲染器配置 (对应 OpenCode createCliRenderer 调用参数)
// ---------------------------------------------------------------------------

export interface TuiRenderConfig {
  /** 目标 FPS (默认 60) */
  readonly targetFps?: number
  /** 是否使用 Kitty Keyboard 协议 (默认 {} 启用) */
  readonly useKittyKeyboard?: Record<string, unknown> | false
  /** 是否使用鼠标 (默认 false) */
  readonly useMouse?: boolean
  /** Ctrl+C 是否退出 (Phase 4 骨架: false, 由 keymap 处理) */
  readonly exitOnCtrlC?: boolean
  /** 是否采集统计 (默认 false, 调试时开启) */
  readonly gatherStats?: boolean
  /** 是否自动聚焦 (默认 false, 由 keymap 控制) */
  readonly autoFocus?: boolean
  /** 错误时是否打开 console (默认 false) */
  readonly openConsoleOnError?: boolean
  /** 外部输出模式 (默认 "passthrough", 与 OpenCode 一致) */
  readonly externalOutputMode?: "passthrough" | "capture-stdout"
}

export const DEFAULT_RENDER_CONFIG: Required<TuiRenderConfig> = {
  targetFps: 60,
  useKittyKeyboard: {},
  useMouse: false,
  exitOnCtrlC: false,
  gatherStats: false,
  autoFocus: false,
  openConsoleOnError: false,
  externalOutputMode: "passthrough",
}

// ---------------------------------------------------------------------------
// 渲染器模式校验 (ADR-023 + T0.6 降级策略)
// ---------------------------------------------------------------------------

/**
 * 检测渲染器并要求 FFI 或 Bun-native 模式（OpenTUI 全量路径）。
 * - mode === "ffi" | "bun-native": 返回 RendererInfo
 * - mode === "fallback": 返回 Failure (调用方需降级为 fallback 渲染器)
 *
 * 注意: T0.6 后 detectRenderer 不再返回 "unsupported"。
 * 此函数仅用于"必须 OpenTUI 全量路径"的场景；一般场景请用 createTuiRenderer（支持三态）。
 */
export function requireFfiRenderer(): Effect.Effect<RendererInfo, FfiRendererUnavailable> {
  return Effect.gen(function* () {
    const info = yield* Effect.tryPromise({
      try: () => detectRenderer(),
      catch: (error) =>
        new FfiRendererUnavailable({
          reason: `Renderer detection failed: ${error instanceof Error ? error.message : String(error)}`,
        }),
    })
    if ((info.mode !== "ffi" && info.mode !== "bun-native") || !info.available) {
      return yield* Effect.fail(
        new FfiRendererUnavailable({
          reason:
            info.reason ??
            `Renderer mode '${info.mode}' is not FFI/bun-native. ADR-023 requires FFI+Zig full path for native rendering; fallback mode available via createTuiRenderer.`,
        }),
      )
    }
    return info
  })
}

export class FfiRendererUnavailable extends Schema.TaggedError<FfiRendererUnavailable>()("FfiRendererUnavailable", {
  reason: Schema.String,
}) {
  get message(): string {
    return this.reason
  }
}

// ---------------------------------------------------------------------------
// createRenderer (FFI 路径, 调用 @opentui/core createCliRenderer)
// ---------------------------------------------------------------------------

/**
 * 创建 TUI 渲染器（三态自适应，T0.6 降级策略）。
 *
 * - mode === "ffi" | "bun-native": 创建 OpenTUI CliRenderer（native addon 路径）
 * - mode === "fallback": 创建 FallbackRenderer（基础 ANSI，无 FFI 依赖）
 *
 * 注意: native 路径的 createCliRenderer 需在 Node 26+/Bun 环境下调用。
 * 在测试环境 (无 TTY) 下 fallback 模式可正常工作。
 */
export async function createTuiRenderer(config: TuiRenderConfig = {}): Promise<CliRenderer> {
  const merged = { ...DEFAULT_RENDER_CONFIG, ...config }
  const info = await getRenderer()

  // T0.6.2: fallback 模式使用基础 ANSI 渲染器（不依赖 FFI/Zig）
  if (info.mode === "fallback") {
    const { FallbackRenderer } = await import("./renderers/fallback")
    const fallback = new FallbackRenderer({ targetFps: merged.targetFps })
    return fallback as unknown as CliRenderer
  }

  if (info.mode !== "ffi" && info.mode !== "bun-native") {
    throw new FfiRendererUnavailable({
      reason: info.reason ?? `Unexpected renderer mode: ${info.mode}`,
    })
  }

  // FFI / Bun-native 路径: 创建 OpenTUI 原生渲染器
  const opentuiCore = await import("@opentui/core")
  const createCliRenderer = opentuiCore.createCliRenderer as typeof import("@opentui/core").createCliRenderer

  return createCliRenderer({
    externalOutputMode: merged.externalOutputMode,
    targetFps: merged.targetFps,
    gatherStats: merged.gatherStats,
    exitOnCtrlC: merged.exitOnCtrlC,
    useKittyKeyboard: merged.useKittyKeyboard === false ? undefined : merged.useKittyKeyboard,
    autoFocus: merged.autoFocus,
    openConsoleOnError: merged.openConsoleOnError,
    useMouse: merged.useMouse,
  })
}

// ---------------------------------------------------------------------------
// renderRoot (渲染 SolidJS 树到 renderer)
// ---------------------------------------------------------------------------

/**
 * 渲染 SolidJS 树到 OpenTUI renderer。
 * 返回 Promise<void> (挂载完成后 resolve)。
 * 卸载通过 renderer.destroy() 完成 (会触发 'destroy' 事件)。
 *
 * T0.6: 若 renderer 为 fallback 模式（无 native addon），跳过 SolidJS 渲染，
 * 改为写入降级提示横幅（fallback 渲染器不支持 SolidJS 树）。
 */
export async function renderRoot(tree: () => unknown, renderer: CliRenderer): Promise<void> {
  // T0.6: fallback 模式跳过 @opentui/solid（依赖 native renderer）
  const maybeMode = (renderer as unknown as { mode?: string }).mode
  if (maybeMode === "fallback") {
    const fallback = renderer as unknown as {
      writeLine?: (text: string) => void
      clearScreen?: () => void
    }
    fallback.clearScreen?.()
    fallback.writeLine?.("CodePilot TUI (fallback mode — limited rendering)")
    fallback.writeLine?.("Renderer: fallback ANSI (Node < 26, no FFI). See ADR-023 降级策略.")
    fallback.writeLine?.("Upgrade to Node 26+ or run under Bun for full OpenTUI rendering.")
    fallback.writeLine?.("")
    return
  }
  // @opentui/solid 的 render 返回 Promise<void>
  // 注意: 类型 unknown 因 SolidJS 树类型难以静态推导
  await (renderSolid as (node: () => unknown, renderer: CliRenderer) => Promise<void>)(
    tree,
    renderer,
  )
}

// ---------------------------------------------------------------------------
// runTui (顶层入口, 对应 OpenCode app.tsx 的 run Effect.fn)
// ---------------------------------------------------------------------------

export interface TuiRuntime {
  readonly renderer: CliRenderer
  readonly dispose: () => void
}

/**
 * 启动 TUI: 创建 renderer + 渲染 SolidJS 树。
 * 返回 TuiRuntime (调用方持有, dispose 时清理)。
 *
 * T0.6: 支持三态（ffi / bun-native / fallback）。fallback 模式下渲染降级横幅。
 */
export function startTui(
  treeFactory: () => unknown,
  config: TuiRenderConfig = {},
): Effect.Effect<TuiRuntime, FfiRendererUnavailable> {
  return Effect.gen(function* () {
    const renderer = yield* Effect.tryPromise({
      try: () => createTuiRenderer(config),
      catch: (error) =>
        error instanceof FfiRendererUnavailable
          ? error
          : new FfiRendererUnavailable({
              reason: error instanceof Error ? error.message : String(error),
            }),
    })

    yield* Effect.tryPromise({
      try: () => renderRoot(treeFactory, renderer),
      catch: (error) =>
        new FfiRendererUnavailable({
          reason: `Render failed: ${error instanceof Error ? error.message : String(error)}`,
        }),
    })

    return {
      renderer,
      dispose: () => {
        // 销毁 renderer (native 触发 'destroy' 事件; fallback 恢复终端状态)
        const r = renderer as unknown as { destroy?: () => void }
        r.destroy?.()
      },
    }
  })
}

/**
 * 运行 TUI 直到 shutdown signal 触发。
 * 对应 OpenCode app.tsx 中 Deferred.await(shutdown)。
 */
export function runTui(
  treeFactory: () => unknown,
  config: TuiRenderConfig = {},
): Effect.Effect<{ reason: unknown }, FfiRendererUnavailable, Scope.Scope> {
  return Effect.gen(function* () {
    const runtime = yield* startTui(treeFactory, config)
    const shutdown = yield* Deferred.make<unknown>()
    // 监听 renderer destroy 事件 (与 OpenCode 一致)
    const r = runtime.renderer as unknown as { once?: (evt: string, cb: () => void) => void }
    r.once?.("destroy", () => {
      // effect 3.21: Deferred.succeed 返回 Effect<boolean>, 需在 Effect 上下文中调用
      // 这里在 destroy 回调中, 无法直接 yield*, 用 Effect.runSync 同步触发
      Effect.runSync(Deferred.succeed(shutdown, undefined))
    })

    yield* Effect.addFinalizer(() => Effect.sync(runtime.dispose))
    yield* Deferred.await(shutdown)
    return { reason: undefined }
  })
}

// ---------------------------------------------------------------------------
// 内存式 renderer (用于测试, 不实际渲染)
// ---------------------------------------------------------------------------

/**
 * 创建一个内存式的 fake renderer (仅用于测试)。
 * 不调用 native addon, 不渲染到终端。
 */
export function makeMemoryRenderer(): {
  renderer: CliRenderer
  events: () => ReadonlyArray<string>
  dispose: () => void
} {
  const events: string[] = []
  const fakeRenderer = {
    isDestroyed: false,
    console: { toggle: () => events.push("console.toggle") },
    setTerminalTitle: (title: string) => events.push(`setTerminalTitle:${title}`),
    toggleDebugOverlay: () => events.push("toggleDebugOverlay"),
    getPalette: async () => ({}),
    waitForThemeMode: async () => "dark" as const,
    clearSelection: () => events.push("clearSelection"),
    once: (evt: string, cb: () => void) => {
      if (evt === "destroy") {
        // 测试用: 不自动触发 destroy
      }
    },
    destroy: () => {
      ;(fakeRenderer as { isDestroyed: boolean }).isDestroyed = true
      events.push("destroy")
    },
  }
  return {
    renderer: fakeRenderer as unknown as CliRenderer,
    events: () => [...events],
    dispose: () => fakeRenderer.destroy(),
  }
}
