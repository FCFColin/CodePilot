// alt-screen.test.ts — Task 21.1: AltScreenManager 单元测试
//
// 测试范围:
//   - enter / exit 状态转换 (mock renderer.screenMode)
//   - SIGCONT 恢复 (handleResume 调用 renderer.resume)
//   - reassertTerminalModes (sleep-wake 后强制重设 screenMode)
//   - 信号绑定/解绑 (process.on/off SIGTSTP/SIGCONT)
//   - scope finalizer 自动 exit
//
// Mock 策略: 用普通对象替代真实 CliRenderer, 提供 screenMode / suspend / resume / resetTerminalBgColor
// 信号监听用 sinon 风格 spy 记录 process.on / process.off 调用

import { describe, it, expect, beforeEach, afterEach, mock, spyOn } from 'bun:test';
import { Effect, Scope } from 'effect';
import type { CliRenderer, ScreenMode } from '@opentui/core';
import { makeAltScreenManager } from '../../src/terminal/alt-screen.js';

// ---------------------------------------------------------------------------
// Mock renderer 工厂
// ---------------------------------------------------------------------------

interface MockRenderer {
  screenMode: ScreenMode;
  suspendCalls: number;
  resumeCalls: number;
  resetBgCalls: number;
  suspend: () => void;
  resume: () => void;
  resetTerminalBgColor: () => void;
}

function makeMockRenderer(initialMode: ScreenMode = 'main-screen'): {
  renderer: CliRenderer;
  state: MockRenderer;
} {
  const state: MockRenderer = {
    screenMode: initialMode,
    suspendCalls: 0,
    resumeCalls: 0,
    resetBgCalls: 0,
    suspend: () => {
      state.suspendCalls++;
    },
    resume: () => {
      state.resumeCalls++;
    },
    resetTerminalBgColor: () => {
      state.resetBgCalls++;
    },
  };
  return { renderer: state as unknown as CliRenderer, state };
}

// ---------------------------------------------------------------------------
// 信号 spy 工具
// ---------------------------------------------------------------------------

interface SignalSpy {
  onCalls: Array<{ event: string; handler: (...args: unknown[]) => void }>;
  offCalls: Array<{ event: string; handler: (...args: unknown[]) => void }>;
  restore: () => void;
}

function installSignalSpy(): SignalSpy {
  const onCalls: SignalSpy['onCalls'] = [];
  const offCalls: SignalSpy['offCalls'] = [];
  const originalOn = process.on.bind(process);
  const originalOff = process.off.bind(process);
  const onSpy = spyOn(process, 'on').mockImplementation(
    (event: string, handler: (...args: unknown[]) => void) => {
      onCalls.push({ event, handler });
      return process;
    },
  );
  const offSpy = spyOn(process, 'off').mockImplementation(
    (event: string, handler: (...args: unknown[]) => void) => {
      offCalls.push({ event, handler });
      return process;
    },
  );
  return {
    onCalls,
    offCalls,
    restore: () => {
      onSpy.mockRestore();
      offSpy.mockRestore();
    },
  };
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

describe('AltScreenManager (Task 21.1)', () => {
  let signalSpy: SignalSpy;

  beforeEach(() => {
    signalSpy = installSignalSpy();
  });

  afterEach(() => {
    signalSpy.restore();
  });

  it('enter() 应切换到 alternate-screen 并绑定 SIGTSTP/SIGCONT', async () => {
    const { renderer, state } = makeMockRenderer('main-screen');
    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({ renderer });
      yield* manager.enter();
      // 验证切换到 alternate-screen
      expect(state.screenMode).toBe('alternate-screen');
      // 验证绑定了 SIGTSTP / SIGCONT
      const sigtstpBound = signalSpy.onCalls.some((c) => c.event === 'SIGTSTP');
      const sigcontBound = signalSpy.onCalls.some((c) => c.event === 'SIGCONT');
      expect(sigtstpBound).toBe(true);
      expect(sigcontBound).toBe(true);
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('exit() 应恢复到 previousMode 并解绑信号', async () => {
    const { renderer, state } = makeMockRenderer('main-screen');
    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({ renderer });
      yield* manager.enter();
      expect(state.screenMode).toBe('alternate-screen');
      yield* manager.exit();
      // 验证恢复到 main-screen
      expect(state.screenMode).toBe('main-screen');
      // 验证解绑了 SIGTSTP / SIGCONT
      const sigtstpUnbound = signalSpy.offCalls.some((c) => c.event === 'SIGTSTP');
      const sigcontUnbound = signalSpy.offCalls.some((c) => c.event === 'SIGCONT');
      expect(sigtstpUnbound).toBe(true);
      expect(sigcontUnbound).toBe(true);
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('exit() 应回退到默认 main-screen (previousMode 为 null 时)', async () => {
    const { renderer, state } = makeMockRenderer('main-screen');
    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({ renderer });
      // 不调用 enter 直接 exit
      yield* manager.exit();
      expect(state.screenMode).toBe('main-screen');
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('enter() 应记录前一个非默认模式 (split-footer), exit 恢复到该模式', async () => {
    const { renderer, state } = makeMockRenderer('split-footer');
    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({ renderer });
      yield* manager.enter();
      expect(state.screenMode).toBe('alternate-screen');
      yield* manager.exit();
      // 验证恢复到 split-footer 而非 main-screen
      expect(state.screenMode).toBe('split-footer');
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('handleResume() 应调用 renderer.resume()', async () => {
    const { renderer, state } = makeMockRenderer('main-screen');
    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({ renderer });
      yield* manager.enter();
      yield* manager.handleResume();
      expect(state.resumeCalls).toBe(1);
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('handleResume() 在 renderer.resume 抛错时静默失败 (不传播异常)', async () => {
    const brokenRenderer = {
      screenMode: 'main-screen' as ScreenMode,
      suspend: () => {},
      resume: () => {
        throw new Error('renderer destroyed');
      },
    };
    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({
        renderer: brokenRenderer as unknown as CliRenderer,
      });
      // 不应抛错
      yield* manager.handleResume();
      expect(true).toBe(true);
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('reassertTerminalModes() 应切换 screenMode 出再回 (强制重应用)', async () => {
    const { renderer, state } = makeMockRenderer('alternate-screen');
    const modeTransitions: ScreenMode[] = [];
    let originalMode: ScreenMode = 'alternate-screen';
    // 包装 setter 记录中间状态
    Object.defineProperty(state, 'screenMode', {
      get() {
        return originalMode;
      },
      set(v: ScreenMode) {
        originalMode = v;
        modeTransitions.push(v);
      },
      configurable: true,
    });

    // 注意: 断言必须在 Effect.scoped 内 (scope 退出时 finalizer 会再次修改 screenMode)
    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({ renderer });
      yield* manager.reassertTerminalModes();
      // 验证: 先切到 main-screen, 再切回 alternate-screen
      expect(modeTransitions).toContain('main-screen');
      expect(modeTransitions).toContain('alternate-screen');
      expect(originalMode).toBe('alternate-screen');
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('reassertTerminalModes() 在 renderer.screenMode setter 抛错时静默失败', async () => {
    // 用计数器让 setter 仅在前 2 次调用时抛错 (覆盖 reassert 的 setter 调用),
    // 第 3 次调用 (来自 scope 退出时的 exit() finalizer) 不抛错, 避免 Effect.runPromise reject
    let setterCallCount = 0;
    const brokenRenderer = {
      suspend: () => {},
      resume: () => {},
    };
    Object.defineProperty(brokenRenderer, 'screenMode', {
      get() {
        return 'alternate-screen';
      },
      set() {
        setterCallCount++;
        // reassertTerminalModes 内 try/catch 包裹的 setter 调用 (1 次) 抛错
        // exit() finalizer 的 setter 调用 (1 次, 在 scope 退出时) 不抛错
        if (setterCallCount === 1) {
          throw new Error('set failed');
        }
      },
      configurable: true,
    });

    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({
        renderer: brokenRenderer as unknown as CliRenderer,
      });
      // reassertTerminalModes 应静默失败 (try/catch 包裹), 不抛错
      yield* manager.reassertTerminalModes();
      expect(setterCallCount).toBe(1); // reassert 仅尝试 1 次后即被 catch
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('scope 退出时 finalizer 自动调用 exit (恢复 main-screen + 解绑信号)', async () => {
    const { renderer, state } = makeMockRenderer('main-screen');
    let scopeExited = false;
    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({ renderer });
      yield* manager.enter();
      expect(state.screenMode).toBe('alternate-screen');
      // scope 退出前 finalizer 应自动 exit
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          scopeExited = true;
        }),
      );
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
    // 验证 finalizer 链中 manager.exit 已被调用 (screenMode 恢复)
    expect(state.screenMode).toBe('main-screen');
    expect(scopeExited).toBe(true);
    // 解绑信号应被调用
    const sigtstpUnbound = signalSpy.offCalls.some((c) => c.event === 'SIGTSTP');
    expect(sigtstpUnbound).toBe(true);
  });

  it('enter/exit 多次循环 (幂等性 + 状态正确)', async () => {
    const { renderer, state } = makeMockRenderer('main-screen');
    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({ renderer });
      // 第一次循环
      yield* manager.enter();
      expect(state.screenMode).toBe('alternate-screen');
      yield* manager.exit();
      expect(state.screenMode).toBe('main-screen');
      // 第二次循环
      yield* manager.enter();
      expect(state.screenMode).toBe('alternate-screen');
      yield* manager.exit();
      expect(state.screenMode).toBe('main-screen');
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('信号处理: SIGTSTP 触发 suspend + resetTerminalBgColor', async () => {
    const { renderer, state } = makeMockRenderer('main-screen');
    let sigtstpHandler: ((...args: unknown[]) => void) | null = null;
    // 重新 spy 以捕获本次 enter 绑定的 handler
    signalSpy.restore();
    const freshSpy = installSignalSpy();
    signalSpy = freshSpy;

    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({ renderer });
      yield* manager.enter();
      // 找到 SIGTSTP handler
      const call = freshSpy.onCalls.find((c) => c.event === 'SIGTSTP');
      expect(call).toBeDefined();
      sigtstpHandler = call!.handler;
      // 模拟 SIGTSTP 触发
      sigtstpHandler!();
      // 验证 resetTerminalBgColor + suspend 被调用
      expect(state.resetBgCalls).toBe(1);
      expect(state.suspendCalls).toBe(1);
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('信号处理: SIGCONT 触发 resume', async () => {
    const { renderer, state } = makeMockRenderer('main-screen');
    let sigcontHandler: ((...args: unknown[]) => void) | null = null;
    signalSpy.restore();
    const freshSpy = installSignalSpy();
    signalSpy = freshSpy;

    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({ renderer });
      yield* manager.enter();
      const call = freshSpy.onCalls.find((c) => c.event === 'SIGCONT');
      expect(call).toBeDefined();
      sigcontHandler = call!.handler;
      sigcontHandler!();
      expect(state.resumeCalls).toBe(1);
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });

  it('信号处理: SIGTSTP 中 suspend 抛错时静默失败', async () => {
    const brokenRenderer = {
      screenMode: 'main-screen' as ScreenMode,
      suspend: () => {
        throw new Error('suspend failed');
      },
      resume: () => {},
      resetTerminalBgColor: () => {},
    };
    let sigtstpHandler: ((...args: unknown[]) => void) | null = null;
    signalSpy.restore();
    const freshSpy = installSignalSpy();
    signalSpy = freshSpy;

    const program = Effect.gen(function* () {
      const manager = yield* makeAltScreenManager({
        renderer: brokenRenderer as unknown as CliRenderer,
      });
      yield* manager.enter();
      const call = freshSpy.onCalls.find((c) => c.event === 'SIGTSTP');
      sigtstpHandler = call!.handler;
      // 不应抛错
      expect(() => sigtstpHandler!()).not.toThrow();
    }).pipe(Effect.scoped);

    await Effect.runPromise(program);
  });
});

// ---------------------------------------------------------------------------
// 集成测试 (skip on CI - 需要真实 TTY)
// ---------------------------------------------------------------------------

// skip 原因：需真实 TTY + alt screen 终端，CI 环境跳过
// 本地验证命令：bun test packages/tui/test/terminal/alt-screen.test.ts
describe.skip('AltScreenManager 集成测试 (需真实终端)', () => {
  // 集成测试：需要真实 TTY 环境，CI 中无 TTY 跳过。
  // 需求：支持 alt screen 切换的终端 (绝大多数现代终端均支持)。
  // 如需本地验证：bun test packages/tui/test/terminal/alt-screen.test.ts 在真实终端中运行。
  it.skip('真实 renderer 上 enter/exit 不抛错 (需 TTY)', async () => {});
});
