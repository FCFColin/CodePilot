// render.ts - OpenTUI Renderable 配置 (ADR-023 FFI+Zig 全量路径 + T0.6 降级策略)
// 设计原则:
// - ADR-023: FFI+Zig 全量路径为首选 (mode === "ffi" | "bun-native")
// - T0.6 降级策略: mode === "fallback" 时使用基础 ANSI 渲染器 (功能受限但可启动)
// - 通过 renderer-detector 检测, 三态均不抛 FfiRendererUnavailable (除显式 requireFfiRenderer)
// - 配置项与 OpenCode 对齐 (targetFps=60, useKittyKeyboard, autoFocus=false 等)
// - render() 由 @opentui/solid 提供, 接收 SolidJS 树 + renderer
// - dispose 后清理 (Effect.acquireRelease 模式)

import type { CliRenderer } from '@opentui/core';
import { render as renderSolid } from '@opentui/solid';
import { Effect, Deferred, Schema } from 'effect';
import { Scope } from 'effect';
import { detectRenderer, getRenderer, type RendererInfo } from './renderer-detector';
import { makeTerminalManager, type TerminalManager } from './terminal/index';

// renderSolid(tree, renderer) 返回 Promise<void> (不返回 unmount)
// 卸载通过 renderer.destroy() 完成 (触发 'destroy' 事件)

// ---------------------------------------------------------------------------
// 渲染器配置 (对应 OpenCode createCliRenderer 调用参数)
// ---------------------------------------------------------------------------

export interface TuiRenderConfig {
  /** 目标 FPS (默认 60) */
  readonly targetFps?: number;
  /** 是否使用 Kitty Keyboard 协议 (默认 {} 启用) */
  readonly useKittyKeyboard?: Record<string, unknown> | false;
  /** 是否使用鼠标 (默认 false) */
  readonly useMouse?: boolean;
  /** Ctrl+C 是否退出 (Phase 4 骨架: false, 由 keymap 处理) */
  readonly exitOnCtrlC?: boolean;
  /** 是否采集统计 (默认 false, 调试时开启) */
  readonly gatherStats?: boolean;
  /** 是否自动聚焦 (默认 false, 由 keymap 控制) */
  readonly autoFocus?: boolean;
  /** 错误时是否打开 console (默认 false) */
  readonly openConsoleOnError?: boolean;
  /** 外部输出模式 (默认 "passthrough", 与 OpenCode 一致) */
  readonly externalOutputMode?: 'passthrough' | 'capture-stdout';
  /** 屏幕模式 (默认 "alternate-screen", 进入 alt-screen 全屏模式) */
  readonly screenMode?: 'alternate-screen' | 'split-footer';
  /** Task 20: 是否启用鼠标文本选择 (默认 false; TerminalManager 仍创建, 由组件树按需调用) */
  readonly enableMouseSelection?: boolean;
  /** Task 20: 是否启用 OSC 52 剪贴板 (默认 false; TerminalManager 仍创建, 由组件树按需调用) */
  readonly enableOsc52?: boolean;
  /** Task 20: 是否启用 IME 光标定位 (默认 false; 需要 renderable, 由组件树创建后注入) */
  readonly enableImeCursor?: boolean;
  /** Task 20: 是否启用 bracketed paste (默认 false; 由 kitty-keyboard 模块管理) */
  readonly enableBracketedPaste?: boolean;
}

export const DEFAULT_RENDER_CONFIG: Required<TuiRenderConfig> = {
  targetFps: 60,
  useKittyKeyboard: {},
  useMouse: true,
  exitOnCtrlC: false,
  gatherStats: false,
  autoFocus: false,
  openConsoleOnError: false,
  externalOutputMode: 'passthrough',
  screenMode: 'alternate-screen',
  enableMouseSelection: true,
  enableOsc52: true,
  enableImeCursor: false,
  enableBracketedPaste: false,
};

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
    });
    if ((info.mode !== 'ffi' && info.mode !== 'bun-native') || !info.available) {
      return yield* Effect.fail(
        new FfiRendererUnavailable({
          reason:
            info.reason ??
            `Renderer mode '${info.mode}' is not FFI/bun-native. ADR-023 requires FFI+Zig full path for native rendering; fallback mode available via createTuiRenderer.`,
        }),
      );
    }
    return info;
  });
}

export class FfiRendererUnavailable extends Schema.TaggedError<FfiRendererUnavailable>()(
  'FfiRendererUnavailable',
  {
    reason: Schema.String,
  },
) {
  get message(): string {
    return this.reason;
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
  const merged = { ...DEFAULT_RENDER_CONFIG, ...config };
  const info = await getRenderer();

  // T0.6.2: fallback 模式使用基础 ANSI 渲染器（不依赖 FFI/Zig）
  if (info.mode === 'fallback') {
    const { FallbackRenderer } = await import('./renderers/fallback');
    const fallback = new FallbackRenderer({ targetFps: merged.targetFps });
    return fallback as unknown as CliRenderer;
  }

  if (info.mode !== 'ffi' && info.mode !== 'bun-native') {
    throw new FfiRendererUnavailable({
      reason: info.reason ?? `Unexpected renderer mode: ${info.mode}`,
    });
  }

  // FFI / Bun-native 路径: 创建 OpenTUI 原生渲染器
  // 抑制原生库初始化期间的 console 输出（如 "fast-check" 诊断消息），
  // 防止其干扰 TUI alternate-screen 渲染。
  const origLog = console.log;
  const origInfo = console.info;
  const origWarn = console.warn;
  const origDebug = console.debug;
  const noop = () => {};
  console.log = noop;
  console.info = noop;
  console.warn = noop;
  console.debug = noop;

  let renderer: CliRenderer;
  try {
    const opentuiCore = await import('@opentui/core');
    const createCliRenderer =
      opentuiCore.createCliRenderer as typeof import('@opentui/core').createCliRenderer;

    renderer = await createCliRenderer({
      externalOutputMode: merged.externalOutputMode,
      screenMode: merged.screenMode,
      targetFps: merged.targetFps,
      gatherStats: merged.gatherStats,
      exitOnCtrlC: merged.exitOnCtrlC,
      useKittyKeyboard: merged.useKittyKeyboard === false ? undefined : merged.useKittyKeyboard,
      autoFocus: merged.autoFocus,
      openConsoleOnError: merged.openConsoleOnError,
      useMouse: merged.useMouse,
      enableMouseMovement: true,
    });
  } finally {
    console.log = origLog;
    console.info = origInfo;
    console.warn = origWarn;
    console.debug = origDebug;
  }
  return renderer;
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
  const maybeMode = (renderer as unknown as { mode?: string }).mode;
  if (maybeMode === 'fallback') {
    const fallback = renderer as unknown as {
      writeLine?: (text: string) => void;
      clearScreen?: () => void;
    };
    fallback.clearScreen?.();
    fallback.writeLine?.('CodePilot TUI (fallback mode — limited rendering)');
    fallback.writeLine?.('Renderer: fallback ANSI (Node < 26, no FFI). See ADR-023 降级策略.');
    fallback.writeLine?.('Upgrade to Node 26+ or run under Bun for full OpenTUI rendering.');
    fallback.writeLine?.('');
    return;
  }
  // @opentui/solid 的 render 返回 Promise<void>
  // 注意: 类型 unknown 因 SolidJS 树类型难以静态推导
  await (renderSolid as (node: () => unknown, renderer: CliRenderer) => Promise<void>)(
    tree,
    renderer,
  );
}

// ---------------------------------------------------------------------------
// runTui (顶层入口, 对应 OpenCode app.tsx 的 run Effect.fn)
// ---------------------------------------------------------------------------

export interface TuiRuntime {
  readonly renderer: CliRenderer;
  /**
   * Task 20: TerminalManager 聚合 (alt-screen / kitty / osc52 / ime / drain-stdin 等 7 模块)。
   * - ffi / bun-native 模式: 由 makeTerminalManager 创建, finalizer 由 Scope 管理
   * - fallback 模式: null (无 OpenTUI renderer, terminal/ 模块不激活)
   */
  readonly terminalManager: TerminalManager | null;
  readonly dispose: () => void;
}

/**
 * 启动 TUI: 创建 renderer + TerminalManager + 渲染 SolidJS 树。
 * 返回 TuiRuntime (调用方持有, dispose 时清理)。
 *
 * T0.6: 支持三态（ffi / bun-native / fallback）。fallback 模式下渲染降级横幅。
 * Task 20:
 *   - ffi / bun-native 模式: 创建 TerminalManager, 进入 alt-screen (若 screenMode 配置)
 *   - fallback 模式: 跳过 terminal/ 模块 (无 OpenTUI renderer)
 *   - 生命周期由 Scope 管理: altScreen.exit / drainStdin.drain 等 finalizer 自动执行
 *
 * 注意: 需要 Scope (调用方需用 Effect.scoped 包裹, 或在外层 Effect 中提供 Scope)。
 * finalizer 注册顺序: dispose (最先注册 → 最后执行) → TerminalManager finalizers (后注册 → 先执行)
 * 这样确保 altScreen.exit / drainStdin.drain 在 renderer.destroy 之前执行。
 */
export function startTui(
  treeFactory: () => unknown,
  config: TuiRenderConfig = {},
): Effect.Effect<TuiRuntime, FfiRendererUnavailable, Scope.Scope> {
  return Effect.gen(function* () {
    const renderer = yield* Effect.tryPromise({
      try: () => createTuiRenderer(config),
      catch: (error) =>
        error instanceof FfiRendererUnavailable
          ? error
          : new FfiRendererUnavailable({
              reason: error instanceof Error ? error.message : String(error),
            }),
    });

    // 先注册 dispose finalizer (reverse-order 执行: 最后才 destroy renderer,
    // 确保 altScreen.exit / drainStdin.drain 在 renderer 仍存活时执行)
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        const r = renderer as unknown as { destroy?: () => void };
        r.destroy?.();
      }),
    );

    // 三态自适应: 检测渲染器模式
    const info = yield* Effect.tryPromise({
      try: () => getRenderer(),
      catch: (error) =>
        new FfiRendererUnavailable({
          reason: `Renderer detection failed: ${error instanceof Error ? error.message : String(error)}`,
        }),
    });

    let terminalManager: TerminalManager | null = null;

    // terminal/ 模块仅在 ffi / bun-native 模式下激活 (fallback 模式无 OpenTUI renderer)
    if (info.mode === 'ffi' || info.mode === 'bun-native') {
      // Task 20.3: 创建 TerminalManager (聚合 7 个终端能力模块)
      // finalizer (altScreen.exit / kittyKeyboard.disable / drainStdin.drain) 由 Scope 管理
      terminalManager = yield* makeTerminalManager({
        renderer,
        stdin: process.stdin,
      });

      // Task 20.2: alt-screen 生命周期管理
      // 默认 screenMode = "alternate-screen" → 进入 alt-screen 全屏模式
      // finalizer (altScreen.exit) 在 scope 退出时自动恢复主屏
      const merged = { ...DEFAULT_RENDER_CONFIG, ...config };
      if (merged.screenMode === 'alternate-screen') {
        yield* terminalManager.altScreen.enter();
      }
      // SIGCONT / SIGTSTP 信号绑定由 altScreen.enter() 内部完成 (见 alt-screen.ts)

      // 鼠标选择 + OSC52 copy-on-select: 监听 SELECTION 事件
      if (merged.enableMouseSelection && merged.enableOsc52) {
        const { CliRenderEvents, ClipboardTarget } = yield* Effect.promise(() =>
          import('@opentui/core').then((m) => ({
            CliRenderEvents: m.CliRenderEvents,
            ClipboardTarget: m.ClipboardTarget,
          })),
        );
        const onSelectionChange = () => {
          const sel = renderer.getSelection();
          if (sel && sel.isActive && !sel.isDragging) {
            const text = sel.getSelectedText();
            if (text) {
              renderer.copyToClipboardOSC52(text, ClipboardTarget.Select);
            }
          }
        };
        renderer.on(CliRenderEvents.SELECTION, onSelectionChange);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            renderer.off(CliRenderEvents.SELECTION, onSelectionChange);
          }),
        );
      }
    }

    yield* Effect.tryPromise({
      try: () => renderRoot(treeFactory, renderer),
      catch: (error) => {
        // 透传原始 stack, 便于定位 SolidJS Context 错误的真实触发点
        const reason = error instanceof Error
          ? `${error.message}\n[Original Stack]\n${error.stack ?? ''}`
          : String(error);
        return new FfiRendererUnavailable({ reason: `Render failed: ${reason}` });
      },
    });

    return {
      renderer,
      terminalManager,
      dispose: () => {
        // 销毁 renderer (native 触发 'destroy' 事件; fallback 恢复终端状态)
        // 注意: Scope 退出时 finalizer 也会调用 destroy; 此方法供手动 dispose 使用
        const r = renderer as unknown as { destroy?: () => void };
        r.destroy?.();
      },
    };
  });
}

/**
 * 运行 TUI 直到 shutdown signal 触发。
 * 对应 OpenCode app.tsx 中 Deferred.await(shutdown)。
 *
 * Task 20: dispose finalizer 已由 startTui 注册 (确保 altScreen.exit 先于 renderer.destroy 执行),
 * 此处不再重复注册。
 */
export function runTui(
  treeFactory: () => unknown,
  config: TuiRenderConfig = {},
): Effect.Effect<{ reason: unknown }, FfiRendererUnavailable, Scope.Scope> {
  return Effect.gen(function* () {
    const runtime = yield* startTui(treeFactory, config);
    const shutdown = yield* Deferred.make<unknown>();
    // 监听 renderer destroy 事件 (与 OpenCode 一致)
    const r = runtime.renderer as unknown as { once?: (evt: string, cb: () => void) => void };
    r.once?.('destroy', () => {
      // effect 3.21: Deferred.succeed 返回 Effect<boolean>, 需在 Effect 上下文中调用
      // 这里在 destroy 回调中, 无法直接 yield*, 用 Effect.runSync 同步触发
      Effect.runSync(Deferred.succeed(shutdown, undefined));
    });

    yield* Deferred.await(shutdown);
    return { reason: undefined };
  });
}

// ---------------------------------------------------------------------------
// 内存式 renderer (用于测试, 不实际渲染)
// ---------------------------------------------------------------------------

/**
 * 创建一个内存式的 fake renderer (仅用于测试)。
 * 不调用 native addon, 不渲染到终端。
 */
export function makeMemoryRenderer(): {
  renderer: CliRenderer;
  events: () => ReadonlyArray<string>;
  dispose: () => void;
} {
  const events: string[] = [];
  const fakeRenderer = {
    isDestroyed: false,
    console: { toggle: () => events.push('console.toggle') },
    setTerminalTitle: (title: string) => events.push(`setTerminalTitle:${title}`),
    toggleDebugOverlay: () => events.push('toggleDebugOverlay'),
    getPalette: async () => ({}),
    waitForThemeMode: async () => 'dark' as const,
    clearSelection: () => events.push('clearSelection'),
    once: (evt: string, cb: () => void) => {
      if (evt === 'destroy') {
        // 测试用: 不自动触发 destroy
      }
    },
    destroy: () => {
      (fakeRenderer as { isDestroyed: boolean }).isDestroyed = true;
      events.push('destroy');
    },
  };
  return {
    renderer: fakeRenderer as unknown as CliRenderer,
    events: () => [...events],
    dispose: () => fakeRenderer.destroy(),
  };
}
