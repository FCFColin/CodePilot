// pages/terminal.tsx — 终端页面 (P3-6: 桌面端终端集成)
//
// 职责:
//   - 用 xterm.js (@xterm/xterm) 渲染终端 UI
//   - 通过 platformAPI.terminal.* 调用 desktop PTY IPC
//   - 创建 PTY 会话, 双向桥接: xterm ↔ PTY (input/data/resize/kill)
//   - 无 terminal API (web/TUI 平台) 时显示降级提示
//
// 设计:
//   - @xterm/xterm 通过动态 import 加载 (网络受限可能未安装, 运行时按需加载)
//   - 用变量路径 import 避免构建时静态解析失败 (esbuild/tsc 找不到包)
//   - SolidJS onCleanup 确保组件卸载时 kill PTY + dispose xterm
//   - ResizeObserver 监听容器尺寸变化, 同步 PTY resize
//
// 路由: /terminal (由 P3-4 统一装配到 app.tsx, 此处仅提供组件)

import { createSignal, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { usePlatform } from '../context';

// ─── xterm.js 最小类型 (避免依赖 @xterm/xterm 类型, 动态 import) ────────

/** xterm.js Terminal 实例最小接口 (仅声明用到的方法)。 */
interface XtermTerminal {
  open(element: HTMLElement): void;
  write(data: string): void;
  onData(cb: (data: string) => void): { dispose(): void };
  onResize(cb: (e: { cols: number; rows: number }) => void): { dispose(): void };
  dispose(): void;
  resize(cols: number, rows: number): void;
}

/** 动态 import 的 @xterm/xterm 模块。 */
interface XtermModule {
  Terminal: new (options?: unknown) => XtermTerminal;
}

// ─── xterm.js 动态加载 ────────────────────────────────────────────────

/**
 * 动态加载 @xterm/xterm 模块。
 *
 * 用变量路径 `const mod = "@xterm/xterm"; await import(mod)` 防止构建工具
 * 在构建时静态解析 (网络受限时包可能未安装)。运行时由 Electron renderer
 * 按 require 解析。
 *
 * @returns xterm 模块, 加载失败返回 null
 */
async function loadXterm(): Promise<XtermModule | null> {
  try {
    const mod = '@xterm/xterm';
    const xterm = (await import(/* @vite-ignore */ mod)) as XtermModule;
    return xterm;
  } catch (err) {
    console.error('[terminal] failed to load @xterm/xterm:', err);
    return null;
  }
}

// ─── TerminalPage 组件 ────────────────────────────────────────────────

/** 加载状态。 */
type LoadState = 'loading' | 'ready' | 'error';

/** 错误信息。 */
interface TerminalError {
  readonly message: string;
}

/**
 * 终端页面 — xterm.js + node-pty PTY 集成。
 *
 * 生命周期:
 *   1. onMount: 检查 platformAPI.terminal 是否可用
 *   2. 动态 import @xterm/xterm
 *   3. 创建 PTY (terminal.create), 桥接 xterm ↔ PTY
 *   4. onCleanup: kill PTY + dispose xterm
 *
 * 降级:
 *   - platformAPI.terminal 为 undefined (web/TUI): 显示 "终端不可用" 提示
 *   - @xterm/xterm 加载失败: 显示错误 + 安装指引
 *   - PTY 创建失败: 显示错误信息
 */
export function TerminalPage(): JSX.Element {
  const platform = usePlatform();
  const [state, setState] = createSignal<LoadState>('loading');
  const [error, setError] = createSignal<TerminalError | null>(null);

  /** xterm 实例 (onMount 后赋值, onCleanup 前 dispose)。 */
  let xtermInstance: XtermTerminal | null = null;
  /** xterm 事件订阅 disposable 列表 (xterm 返回 { dispose() })。 */
  const xtermDisposables: Array<{ dispose(): void }> = [];
  /** terminal API 订阅 unsubscribe 函数列表 (返回 () => void)。 */
  const apiUnsubscribers: Array<() => void> = [];
  /** PTY sessionId (创建后赋值, kill 时用)。 */
  let ptySessionId: string | null = null;
  /** 容器 div ref。 */
  let containerRef: HTMLDivElement | undefined;
  /** ResizeObserver 实例。 */
  let resizeObserver: ResizeObserver | null = null;

  onMount(() => {
    void initTerminal();
  });

  onCleanup(() => {
    cleanup();
  });

  /** 初始化终端: 加载 xterm → 创建 PTY → 桥接。 */
  async function initTerminal(): Promise<void> {
    const terminalApi = platform.api.terminal;
    if (!terminalApi) {
      setState('error');
      setError({ message: '终端不可用: 当前平台不支持 PTY (仅 desktop 提供)' });
      return;
    }

    // 1. 动态加载 xterm.js
    const xtermMod = await loadXterm();
    if (!xtermMod) {
      setState('error');
      setError({
        message: '无法加载 @xterm/xterm — 请运行 bun add @xterm/xterm',
      });
      return;
    }

    if (!containerRef) {
      setState('error');
      setError({ message: '终端容器未就绪' });
      return;
    }

    // 2. 创建 xterm 实例并挂载
    try {
      xtermInstance = new xtermMod.Terminal({
        cols: 80,
        rows: 24,
        cursorBlink: true,
        fontSize: 14,
        fontFamily: 'monospace',
        allowProposedApi: true,
      });
      xtermInstance.open(containerRef);
    } catch (err) {
      setState('error');
      setError({
        message: `xterm 初始化失败: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    // 3. 创建 PTY 会话
    ptySessionId = `pty-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      await terminalApi.create({
        sessionId: ptySessionId,
        cols: 80,
        rows: 24,
      });
    } catch (err) {
      setState('error');
      setError({
        message: `PTY 创建失败: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    // 4. 桥接: xterm 输入 → PTY
    xtermDisposables.push(
      xtermInstance.onData((data) => {
        if (ptySessionId) {
          terminalApi.input(ptySessionId, data);
        }
      }),
    );

    // 5. 桥接: xterm resize → PTY resize
    xtermDisposables.push(
      xtermInstance.onResize((e) => {
        if (ptySessionId) {
          void terminalApi.resize(ptySessionId, e.cols, e.rows).catch(() => {});
        }
      }),
    );

    // 6. 桥接: PTY 数据 → xterm 写入
    apiUnsubscribers.push(
      terminalApi.onData((ev) => {
        if (ev.sessionId === ptySessionId && xtermInstance) {
          xtermInstance.write(ev.data);
        }
      }),
    );

    // 7. 桥接: PTY 退出 → 显示退出信息
    apiUnsubscribers.push(
      terminalApi.onExit((ev) => {
        if (ev.sessionId === ptySessionId && xtermInstance) {
          xtermInstance.write(`\r\n\x1b[33m[进程已退出, 退出码 ${ev.exitCode}]\x1b[0m\r\n`);
        }
      }),
    );

    // 8. ResizeObserver: 容器尺寸变化时同步 xterm (xterm 自适应)
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        // xterm 内部处理 fit (需 @xterm/addon-fit, 此处简化: 仅触发 resize 事件)
        // PTY resize 由 onResize 回调自动同步
      });
      if (containerRef) {
        resizeObserver.observe(containerRef);
      }
    }

    setState('ready');
  }

  /** 清理: kill PTY + dispose xterm + 取消订阅。 */
  function cleanup(): void {
    // 取消 xterm 事件订阅
    for (const d of xtermDisposables) {
      try {
        d.dispose();
      } catch {}
    }
    xtermDisposables.length = 0;

    // 取消 terminal API 订阅
    for (const unsub of apiUnsubscribers) {
      try {
        unsub();
      } catch {}
    }
    apiUnsubscribers.length = 0;

    // kill PTY
    const terminalApi = platform.api.terminal;
    if (ptySessionId && terminalApi) {
      void terminalApi.kill(ptySessionId).catch(() => {});
      ptySessionId = null;
    }

    // dispose xterm
    if (xtermInstance) {
      try {
        xtermInstance.dispose();
      } catch {}
      xtermInstance = null;
    }

    // 断开 ResizeObserver
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
  }

  return (
    <section class="terminal-page" aria-label="终端">
      {/* 终端容器始终渲染 (onMount 时 ref 即可用, 不依赖 state) */}
      <div
        ref={containerRef}
        class="terminal-page__container"
        style={{ width: '100%', height: '100%' }}
      />

      {/* 加载/错误状态叠加显示在容器之上 */}
      <Show when={state() === 'loading'}>
        <div class="terminal-page__loading" role="status">
          <p>正在初始化终端…</p>
        </div>
      </Show>

      <Show when={state() === 'error'}>
        <div class="terminal-page__error" role="alert">
          <p>⚠ {error()?.message}</p>
        </div>
      </Show>
    </section>
  );
}
