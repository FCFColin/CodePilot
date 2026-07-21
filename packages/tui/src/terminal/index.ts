// index.ts — Task 19 terminal 模块聚合 (7 模块 re-export + makeTerminalManager 组合器)
//
// 设计: 组合器在 Effect.scoped 中创建全部 7 个 manager, 统一返回 TerminalManager。
// 长生命资源 (alt-screen / kitty-keyboard / drain-stdin) 由 Scope 管理,
// scope 退出时各 manager 的 finalizer 自动执行 (exit / disableKitty / drain)。
//
// 用法:
//   Effect.scoped(
//     Effect.gen(function* () {
//       const tm = yield* makeTerminalManager({ renderer })
//       yield* tm.altScreen.enter()
//       yield* tm.kittyKeyboard.enable()
//       // ... 使用 tm 各模块
//     })
//   ).pipe(Effect.scoped) // scope 退出时自动 cleanup

import { Effect, Scope } from 'effect';
import type { CliRenderer, EditBufferRenderable } from '@opentui/core';

// re-export 全部 7 个模块
export * from './alt-screen.js';
export * from './mouse-selection.js';
export * from './osc52.js';
export * from './ime-cursor.js';
export * from './kitty-keyboard.js';
export * from './search-highlight.js';
export * from './drain-stdin.js';

// 类型 re-export (便于调用方一次性导入)
import type { AltScreenManager } from './alt-screen.js';
import type { MouseSelection } from './mouse-selection.js';
import type { Osc52Clipboard } from './osc52.js';
import type { ImeCursorManager } from './ime-cursor.js';
import type { KittyKeyboardManager } from './kitty-keyboard.js';
import type { SearchHighlight } from './search-highlight.js';
import type { DrainStdin } from './drain-stdin.js';

// 工厂函数 re-export
export { makeAltScreenManager } from './alt-screen.js';
export { makeMouseSelection } from './mouse-selection.js';
export { makeOsc52Clipboard } from './osc52.js';
export { makeImeCursorManager, ImeCursorContext, useImeCursor } from './ime-cursor.js';
export { makeKittyKeyboardManager } from './kitty-keyboard.js';
export { makeSearchHighlight } from './search-highlight.js';
export { makeDrainStdin } from './drain-stdin.js';

// ---------------------------------------------------------------------------
// TerminalManager 聚合接口
// ---------------------------------------------------------------------------

export interface TerminalManager {
  /** Alt-screen 全屏模式 + SIGCONT 恢复 (Task 19.1) */
  readonly altScreen: AltScreenManager;
  /** 鼠标文本选择 char/word/line (Task 19.2) */
  readonly mouseSelection: MouseSelection;
  /** OSC 52 剪贴板 copy-on-select (Task 19.3) */
  readonly osc52: Osc52Clipboard;
  /** IME 光标定位 + preedit 文本叠加 (Task 19.4, 应用层自实现) */
  readonly imeCursor: ImeCursorManager | null;
  /** Kitty keyboard 协议 + bracketed paste (Task 19.5) */
  readonly kittyKeyboard: KittyKeyboardManager;
  /** 搜索高亮 scan + position-based (Task 19.6) */
  readonly searchHighlight: SearchHighlight;
  /** stdin 残留字节清理 (Task 19.7) */
  readonly drainStdin: DrainStdin;
}

// ---------------------------------------------------------------------------
// makeTerminalManager 组合器
// ---------------------------------------------------------------------------

/**
 * 创建 TerminalManager — 聚合全部 7 个终端能力模块。
 *
 * 长生命资源 (alt-screen 信号监听 / kitty keyboard 协议 / stdin drain finalizer)
 * 由返回 Effect 的 Scope 管理。调用方在 Effect.scoped 中使用,
 * scope 退出时各 manager 的 finalizer 自动执行:
 *   - altScreen.exit() (恢复主屏 + 解绑 SIGTSTP/SIGCONT)
 *   - kittyKeyboard.disable() (禁用 kitty 协议)
 *   - drainStdin.drain() (清理 stdin 残留字节)
 *
 * 参数:
 *   - renderer: OpenTUI CliRenderer (必需, 所有模块共享)
 *   - renderable: EditBufferRenderable (可选, IME 模块需要; 不提供时 imeCursor 为 null)
 *   - stdin: NodeJS.ReadStream (可选, drain-stdin 模块; 默认 process.stdin)
 */
export function makeTerminalManager(opts: {
  renderer: CliRenderer;
  renderable?: EditBufferRenderable;
  stdin?: NodeJS.ReadStream;
}): Effect.Effect<TerminalManager, never, Scope.Scope> {
  return Effect.gen(function* () {
    // 并行创建无 Scope 依赖的模块
    const mouseSelection = yield* Effect.gen(function* () {
      const { makeMouseSelection } = yield* Effect.promise(() => import('./mouse-selection.js'));
      return yield* makeMouseSelection({ renderer: opts.renderer });
    });

    const osc52 = yield* Effect.gen(function* () {
      const { makeOsc52Clipboard } = yield* Effect.promise(() => import('./osc52.js'));
      return yield* makeOsc52Clipboard({ renderer: opts.renderer });
    });

    const searchHighlight = yield* Effect.gen(function* () {
      const { makeSearchHighlight } = yield* Effect.promise(() => import('./search-highlight.js'));
      return yield* makeSearchHighlight({ renderer: opts.renderer });
    });

    // IME 模块 (可选: 需要 renderable)
    let imeCursor: ImeCursorManager | null = null;
    if (opts.renderable) {
      const { makeImeCursorManager } = yield* Effect.promise(() => import('./ime-cursor.js'));
      imeCursor = yield* makeImeCursorManager({
        renderer: opts.renderer,
        renderable: opts.renderable,
      });
    }

    // 需要 Scope 的模块 (alt-screen / kitty-keyboard / drain-stdin)
    // 这些模块的工厂函数本身返回 Effect<_, never, Scope.Scope>,
    // 在当前 Scope 上下文中 yield* 会自动注册 finalizer
    const { makeAltScreenManager } = yield* Effect.promise(() => import('./alt-screen.js'));
    const altScreen = yield* makeAltScreenManager({ renderer: opts.renderer });

    const { makeKittyKeyboardManager } = yield* Effect.promise(() => import('./kitty-keyboard.js'));
    const kittyKeyboard = yield* makeKittyKeyboardManager({ renderer: opts.renderer });

    const { makeDrainStdin } = yield* Effect.promise(() => import('./drain-stdin.js'));
    const drainStdin = yield* makeDrainStdin({ stdin: opts.stdin });

    return {
      altScreen,
      mouseSelection,
      osc52,
      imeCursor,
      kittyKeyboard,
      searchHighlight,
      drainStdin,
    };
  });
}
