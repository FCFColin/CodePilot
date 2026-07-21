// fallback-renderer.test.ts - Phase 3 T3.6: OpenTUI dylib 加载路径实测
// 验证 FFI / bun-native / fallback 三态降级逻辑, fallback 路径在测试环境正常工作
//
// 任务来源: deferred #4.12 (T3.6 OpenTUI dylib 加载路径实测)
// 验证:
// - createTuiRenderer 在测试环境 (无 TTY) 不抛 FfiRendererUnavailable
// - FallbackRenderer 基本功能 (write/writeLine/clearScreen/destroy)
// - 三态降级: ffi (Node 26+) / bun-native (Bun) / fallback (默认)

import { describe, it, expect, beforeEach } from 'bun:test';
import { detectRenderer, resetRendererCache, getRenderer } from '../renderer-detector';
import { FallbackRenderer, ANSI } from '../renderers/fallback';
import {
  createTuiRenderer,
  DEFAULT_RENDER_CONFIG,
  FfiRendererUnavailable,
  requireFfiRenderer,
} from '../render';
import { Effect } from 'effect';

// ---------------------------------------------------------------------------
// FallbackRenderer 单元测试
// ---------------------------------------------------------------------------

describe('FallbackRenderer - 基础 ANSI 渲染器 (T3.6)', () => {
  // 辅助: 创建内存输出流 (避免污染 stdout)
  function makeMemoryStream() {
    const written: string[] = [];
    return {
      stream: { write: (data: string) => Boolean(written.push(data)) },
      written: () => written.join(''),
      lines: () => written.join('').split('\n'),
    };
  }

  it('constructor 不抛错', () => {
    const { stream } = makeMemoryStream();
    expect(() => new FallbackRenderer({ stream })).not.toThrow();
  });

  it('constructor 隐藏光标 (写入 \\x1b[?25l)', () => {
    const { stream, written } = makeMemoryStream();
    new FallbackRenderer({ stream });
    expect(written()).toContain(ANSI.CURSOR_HIDE);
  });

  it("mode = 'fallback'", () => {
    const { stream } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    expect(r.mode).toBe('fallback');
  });

  it('write 写入原始字符串', () => {
    const { stream, written } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    r.write('hello');
    expect(written()).toContain('hello');
  });

  it('writeLine 写入带换行的文本', () => {
    const { stream, written } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    r.writeLine('test line');
    expect(written()).toContain('test line\n');
  });

  it('clearScreen 写入 CLEAR_SCREEN + CURSOR_HOME', () => {
    const { stream, written } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    r.clearScreen();
    expect(written()).toContain(ANSI.CLEAR_SCREEN);
    expect(written()).toContain(ANSI.CURSOR_HOME);
  });

  it('hideCursor + showCursor 写入对应 ANSI', () => {
    const { stream, written } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    r.showCursor();
    r.hideCursor();
    expect(written()).toContain(ANSI.CURSOR_HIDE);
    expect(written()).toContain(ANSI.CURSOR_SHOW);
  });

  it('colorize 返回带颜色 ANSI 的字符串', () => {
    const { stream } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    const colored = r.colorize('text', 'red');
    expect(colored).toContain(ANSI.FG.red);
    expect(colored).toContain('text');
    expect(colored).toContain(ANSI.FG.reset);
  });

  it('stylize 返回带样式 ANSI 的字符串', () => {
    const { stream } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    const styled = r.stylize('text', 'bold');
    expect(styled).toContain(ANSI.STYLE.bold);
    expect(styled).toContain('text');
    expect(styled).toContain(ANSI.STYLE.reset);
  });

  it('setTerminalTitle 写入 SET_TITLE 序列', () => {
    const { stream, written } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    r.setTerminalTitle('My Title');
    expect(written()).toContain(ANSI.SET_TITLE('My Title'));
  });

  it('moveCursor 写入 CSI row;col H', () => {
    const { stream, written } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    r.moveCursor(5, 10);
    expect(written()).toContain('\x1b[5;10H');
  });

  it('moveCursor 负数转为 1 (1-based)', () => {
    const { stream, written } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    r.moveCursor(-1, -5);
    expect(written()).toContain('\x1b[1;1H');
  });

  it("once('destroy', cb) 在 destroy() 时触发回调", () => {
    const { stream } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    let destroyed = false;
    r.once('destroy', () => {
      destroyed = true;
    });
    expect(destroyed).toBe(false);
    r.destroy();
    expect(destroyed).toBe(true);
  });

  it("once('destroy', cb) 在已 destroy 后立即触发", () => {
    const { stream } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    r.destroy();
    let destroyed = false;
    r.once('destroy', () => {
      destroyed = true;
    });
    expect(destroyed).toBe(true);
  });

  it('destroy 写入 STYLE.reset + CURSOR_SHOW (恢复终端)', () => {
    const { stream, written } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    r.destroy();
    expect(written()).toContain(ANSI.STYLE.reset);
    expect(written()).toContain(ANSI.CURSOR_SHOW);
  });

  it('destroy 幂等 (多次调用不重复写入恢复序列)', () => {
    const { stream, written } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    r.destroy();
    const lengthAfterFirst = written().length;
    r.destroy();
    r.destroy();
    expect(written().length).toBe(lengthAfterFirst);
  });

  it('isDestroyed 状态跟踪', () => {
    const { stream } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    expect(r.isDestroyed).toBe(false);
    r.destroy();
    expect(r.isDestroyed).toBe(true);
  });

  it('toggleDebugOverlay 不抛错 (fallback 不支持)', () => {
    const { stream } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    expect(() => r.toggleDebugOverlay()).not.toThrow();
  });

  it('clearSelection 不抛错', () => {
    const { stream } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    expect(() => r.clearSelection()).not.toThrow();
  });

  it('getPalette 返回空对象', async () => {
    const { stream } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    const palette = await r.getPalette();
    expect(palette).toEqual({});
  });

  it('waitForThemeMode 返回 dark', async () => {
    const { stream } = makeMemoryStream();
    const r = new FallbackRenderer({ stream });
    const mode = await r.waitForThemeMode();
    expect(mode).toBe('dark');
  });
});

// ---------------------------------------------------------------------------
// 三态降级集成测试 (T3.6 核心)
// ---------------------------------------------------------------------------

describe('T3.6 三态降级集成测试 - ffi / bun-native / fallback', () => {
  beforeEach(() => {
    resetRendererCache();
  });

  it('detectRenderer 在测试环境返回三态之一 (永不返回 unsupported)', async () => {
    const info = await detectRenderer();
    expect(['ffi', 'bun-native', 'fallback']).toContain(info.mode);
    expect(info.mode).not.toBe('unsupported');
  });

  it('getRenderer 缓存检测结果 (两次调用返回同一对象)', async () => {
    const a = await getRenderer();
    const b = await getRenderer();
    expect(a).toBe(b); // 同一缓存对象
  });

  it('createTuiRenderer 在测试环境不抛 FfiRendererUnavailable', async () => {
    // 在 CI/测试环境 (无 TTY, Node < 26) 下应返回 fallback renderer;
    // 在 Bun 环境下返回 native CliRenderer (无 mode 属性)
    const renderer = await createTuiRenderer({ targetFps: 30 });
    expect(renderer).toBeDefined();
    // fallback renderer 有 mode="fallback"; native CliRenderer 可能无 mode 属性 (undefined)
    const mode = (renderer as unknown as { mode?: string }).mode;
    expect(['ffi', 'bun-native', 'fallback', undefined]).toContain(mode);
    // 清理: 销毁 renderer (释放 stdin, 避免后续测试 "stdin already used" 错误)
    const r = renderer as unknown as { destroy?: () => void };
    r.destroy?.();
  });

  it('fallback 模式下 createTuiRenderer 返回 FallbackRenderer 实例', async () => {
    const info = await detectRenderer();
    if (info.mode === 'fallback') {
      const renderer = await createTuiRenderer();
      expect((renderer as unknown as { mode?: string }).mode).toBe('fallback');
    }
    // 非 fallback 环境跳过此断言 (CI 在 Windows Node 22 应为 fallback)
  });

  it('requireFfiRenderer 在 fallback 模式返回 FfiRendererUnavailable', async () => {
    const info = await detectRenderer();
    const result = await Effect.runPromiseExit(requireFfiRenderer());
    if (info.mode === 'fallback') {
      // fallback 模式下应失败 (requireFfiRenderer 要求 ffi/bun-native)
      expect(result._tag).toBe('Failure');
    } else {
      // ffi / bun-native 模式应成功
      expect(result._tag).toBe('Success');
    }
  });

  it('DEFAULT_RENDER_CONFIG targetFps=60, exitOnCtrlC=false, autoFocus=false', () => {
    expect(DEFAULT_RENDER_CONFIG.targetFps).toBe(60);
    expect(DEFAULT_RENDER_CONFIG.exitOnCtrlC).toBe(false);
    expect(DEFAULT_RENDER_CONFIG.autoFocus).toBe(false);
  });

  it('FfiRendererUnavailable 带 _tag 和 details.reason', () => {
    const err = new FfiRendererUnavailable({ reason: 'test reason' });
    expect(err._tag).toBe('FfiRendererUnavailable');
    expect(err.reason).toBe('test reason');
    expect(err.message).toBe('test reason');
  });
});

// ---------------------------------------------------------------------------
// T3.6 验收: TUI 启动在测试环境不抛 FfiRendererUnavailable
// ---------------------------------------------------------------------------

describe('T3.6 验收 - TUI 启动不抛 FfiRendererUnavailable', () => {
  it('createTuiRenderer + 立即 destroy 不抛错 (fallback / native 路径)', async () => {
    const renderer = await createTuiRenderer();
    // 验证 renderer 可正常销毁 (不抛错, 适用于 fallback 和 native)
    const r = renderer as unknown as { destroy?: () => void };
    expect(() => r.destroy?.()).not.toThrow();
  });

  it('三态降级策略保证: 检测失败时 fallback 仍可用 (ADR-023)', async () => {
    // 即使检测过程中发生错误, detectRenderer 也返回 fallback (不返回 unsupported)
    const info = await detectRenderer();
    expect(info.available).toBe(true); // 三态均 available=true
  });
});
