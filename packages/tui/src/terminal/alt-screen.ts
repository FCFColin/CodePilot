// alt-screen.ts — Alt-screen 全屏模式 + SIGCONT 恢复 + sleep-wake 重新声明 (Task 19.1)
//
// 设计依据: ADR-007 评估结论
//   - OpenTUI 原生支持: CliRenderer.screenMode ("alternate-screen" | "main-screen" | "split-footer")
//   - OpenTUI 原生支持: CliRenderer.suspend() / resume() (SIGTSTP/SIGCONT 屏状态保存/恢复)
//   - 应用层职责: 绑定 process.on("SIGTSTP") / process.on("SIGCONT") 信号到 renderer 方法
//
// 来源:
//   - node_modules/@opentui/core/renderer.d.ts (CliRenderer.screenMode / suspend / resume)
//   - node_modules/@opentui/core/ansi.d.ts (ANSI.switchToAlternateScreen / switchToMainScreen)
//   - .reference/langcli/src/ink/components/AlternateScreen.tsx (信号绑定参考)
//
// 生命周期: Effect.scoped + Effect.addFinalizer 自动在 scope 退出时调用 exit

import { Effect, Scope } from 'effect';
import type { CliRenderer, ScreenMode } from '@opentui/core';

// ---------------------------------------------------------------------------
// AltScreenManager 接口
// ---------------------------------------------------------------------------

export interface AltScreenManager {
  /** 进入 alt-screen 全屏模式 (切换屏 + 绑定 SIGTSTP/SIGCONT) */
  readonly enter: () => Effect.Effect<void>;
  /** 退出 alt-screen 全屏模式 (恢复主屏 + 移除信号监听) */
  readonly exit: () => Effect.Effect<void>;
  /** SIGCONT 恢复时调用: 重新声明终端模式 (OpenTUI renderer.resume 内部已处理屏状态) */
  readonly handleResume: () => Effect.Effect<void>;
  /** sleep-wake 检测后重新声明: 强制重设 screenMode + kitty keyboard 状态 */
  readonly reassertTerminalModes: () => Effect.Effect<void>;
}

// ---------------------------------------------------------------------------
// 工厂函数
// ---------------------------------------------------------------------------

/**
 * 创建 AltScreenManager。
 *
 * 长生命资源（信号监听 + alt-screen 模式）由返回 Effect 的 Scope 管理:
 * 调用方在 Effect.scoped 中使用，scope 退出时自动 exit + 解绑信号。
 *
 * 注意: SIGTSTP 默认会让进程挂起，OpenTUI 的 suspend() 在挂起前保存终端状态；
 * SIGCONT 恢复后 resume() 重置状态。本模块只做信号绑定，不重写终端协议。
 */
export function makeAltScreenManager(opts: {
  renderer: CliRenderer;
}): Effect.Effect<AltScreenManager, never, Scope.Scope> {
  return Effect.gen(function* () {
    const renderer = opts.renderer;
    let previousMode: ScreenMode | null = null;
    let signalBound = false;

    // SIGTSTP 处理: 挂起前调用 renderer.suspend() 保存终端状态
    const onSigtstp = () => {
      // resetTerminalBgColor() 文档明确支持 "before SIGTSTP" 场景
      try {
        (renderer as unknown as { resetTerminalBgColor?: () => void }).resetTerminalBgColor?.();
        renderer.suspend();
      } catch {
        // 信号处理器中无法走 Effect 通道, 静默失败 (与 OpenTUI 内部行为一致)
      }
    };

    // SIGCONT 处理: 恢复时调用 renderer.resume() 恢复终端状态
    const onSigcont = () => {
      try {
        renderer.resume();
      } catch {
        // 静默失败
      }
    };

    const bindSignals = () =>
      Effect.sync(() => {
        if (signalBound) return;
        process.on('SIGTSTP', onSigtstp);
        process.on('SIGCONT', onSigcont);
        signalBound = true;
      });

    const unbindSignals = () =>
      Effect.sync(() => {
        if (!signalBound) return;
        process.off('SIGTSTP', onSigtstp);
        process.off('SIGCONT', onSigcont);
        signalBound = false;
      });

    const manager: AltScreenManager = {
      enter: () =>
        Effect.gen(function* () {
          // 记录前一模式 (用于 exit 时恢复)
          previousMode = renderer.screenMode;
          // 切换到 alt-screen (OpenTUI 内部应用 DEC 1049 + 清屏 + 归位)
          renderer.screenMode = 'alternate-screen';
          yield* bindSignals();
        }),

      exit: () =>
        Effect.gen(function* () {
          yield* unbindSignals();
          // 恢复前一模式 (默认 main-screen)
          renderer.screenMode = previousMode ?? 'main-screen';
          previousMode = null;
        }),

      handleResume: () =>
        Effect.sync(() => {
          // OpenTUI renderer.resume() 内部已重设屏状态 + 终端模式
          // 此方法暴露给应用层在收到 SIGCONT 时显式调用 (与 OpenTUI 内部 SIGCONT 监听解耦)
          try {
            renderer.resume();
          } catch {
            // 静默失败: resume 可能因 renderer 已销毁而抛
          }
        }),

      reassertTerminalModes: () =>
        Effect.sync(() => {
          // sleep-wake 场景: 强制重设 screenMode + 触发一次 kitty keyboard 重新声明
          // OpenTUI renderer 内部在 setupTerminal() 时声明 kitty 协议,
          // 但 sleep-wake 后终端可能丢失声明, 这里通过 screenMode setter 触发内部重应用
          try {
            const currentMode = renderer.screenMode;
            // 强制重新应用 alt-screen 模式 (OpenTUI applyScreenMode 内部重新写入 ANSI)
            renderer.screenMode = 'main-screen';
            renderer.screenMode = currentMode;
          } catch {
            // 静默失败
          }
        }),
    };

    // 注册 finalizer: scope 退出时自动 exit
    yield* Effect.addFinalizer(() => manager.exit());
    return manager;
  });
}
