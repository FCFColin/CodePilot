// kitty-keyboard.test.ts — Task 21.5: KittyKeyboardManager 单元测试
//
// 测试范围:
//   - enable() / disable() 生命周期 (注册 finalizer)
//   - isEnabled() 状态查询
//   - parseKeyEvent(bytes) 解析按键字节为 KeyEvent[]
//   - isBracketedPaste(event) 类型守卫
//   - decodePasteBytes(bytes) 解码 bracketed paste
//   - bracketedPasteStart / bracketedPasteEnd 常量
//   - scope finalizer 自动 disable
//   - 抛错路径静默失败
//
// Mock 策略: 用普通对象替代 CliRenderer
//   - renderer.enableKittyKeyboard() / disableKittyKeyboard() 记录调用
//   - parseKeypress / decodePasteBytes / KeyEvent / PasteEvent 用真实 OpenTUI 实现

import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { Buffer } from 'node:buffer';
import type { CliRenderer } from '@opentui/core';
import { PasteEvent, KeyEvent } from '@opentui/core';
import { makeKittyKeyboardManager } from '../../src/terminal/kitty-keyboard.js';

// ---------------------------------------------------------------------------
// Mock 工厂
// ---------------------------------------------------------------------------

interface MockRendererState {
  enableCalls: number;
  disableCalls: number;
  disableShouldThrow: boolean;
}

function makeMockRenderer(opts: { disableShouldThrow?: boolean } = {}): {
  renderer: CliRenderer;
  state: MockRendererState;
} {
  const state: MockRendererState = {
    enableCalls: 0,
    disableCalls: 0,
    disableShouldThrow: opts.disableShouldThrow ?? false,
  };
  const renderer = {
    enableKittyKeyboard: () => {
      state.enableCalls++;
    },
    disableKittyKeyboard: () => {
      state.disableCalls++;
      if (state.disableShouldThrow) throw new Error('renderer destroyed');
    },
  };
  return { renderer: renderer as unknown as CliRenderer, state };
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

describe('KittyKeyboardManager (Task 21.5)', () => {
  it('enable() 调用 renderer.enableKittyKeyboard + 标记 enabled', async () => {
    const { renderer, state } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      expect(manager.isEnabled()).toBe(false);
      yield* manager.enable();
      expect(manager.isEnabled()).toBe(true);
      expect(state.enableCalls).toBe(1);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('disable() 调用 renderer.disableKittyKeyboard + 标记 disabled', async () => {
    const { renderer, state } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      yield* manager.enable();
      expect(manager.isEnabled()).toBe(true);
      yield* manager.disable();
      expect(manager.isEnabled()).toBe(false);
      expect(state.disableCalls).toBe(1);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('disable() 在未 enable 时也可调用 (幂等)', async () => {
    const { renderer, state } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      yield* manager.disable();
      expect(manager.isEnabled()).toBe(false);
      expect(state.disableCalls).toBe(1);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('disable() 在 renderer 抛错时静默失败', async () => {
    const { renderer, state } = makeMockRenderer({ disableShouldThrow: true });
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      yield* manager.enable();
      // 不应抛错
      yield* manager.disable();
      expect(manager.isEnabled()).toBe(false);
      expect(state.disableCalls).toBe(1);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('scope 退出时 finalizer 自动 disable', async () => {
    const { renderer, state } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      yield* manager.enable();
      expect(manager.isEnabled()).toBe(true);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
    // scope 退出后, finalizer 应已调用 disable
    expect(state.disableCalls).toBeGreaterThanOrEqual(1);
  });

  it('parseKeyEvent(空字节) 返回 []', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      const events = manager.parseKeyEvent(new Uint8Array([]));
      expect(events).toEqual([]);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('parseKeyEvent(普通字符字节) 返回 KeyEvent[]', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      // 'a' 的 UTF-8 字节
      const bytes = new Uint8Array([0x61]);
      const events = manager.parseKeyEvent(bytes);
      expect(events.length).toBeGreaterThan(0);
      // 第一个事件应是 KeyEvent 实例
      expect(events[0]).toBeInstanceOf(KeyEvent);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('parseKeyEvent(Ctrl+C 字节 0x03) 解析为 ctrl+c', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      const bytes = new Uint8Array([0x03]); // ETX (Ctrl+C)
      const events = manager.parseKeyEvent(bytes);
      expect(events.length).toBeGreaterThan(0);
      const event = events[0] as KeyEvent;
      expect(event.ctrl).toBe(true);
      expect(event.name).toBe('c');
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('parseKeyEvent(回车字节 0x0d) 解析为 return', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      const bytes = new Uint8Array([0x0d]); // CR
      const events = manager.parseKeyEvent(bytes);
      expect(events.length).toBeGreaterThan(0);
      const event = events[0] as KeyEvent;
      // 回车键 name 可能是 "return" 或 "enter"
      expect(['return', 'enter']).toContain(event.name);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('isBracketedPaste(PasteEvent 实例) 返回 true', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      const evt = new PasteEvent(new Uint8Array([1, 2, 3]));
      expect(manager.isBracketedPaste(evt)).toBe(true);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('isBracketedPaste(非 PasteEvent) 返回 false', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      // 模拟 KeyEvent (非 PasteEvent)
      const fakeEvent = new KeyEvent({
        name: 'a',
        ctrl: false,
        meta: false,
        shift: false,
        option: false,
        sequence: 'a',
        number: false,
        raw: 'a',
        eventType: 'press',
        source: 'raw',
      });
      expect(manager.isBracketedPaste(fakeEvent)).toBe(false);
      // 普通对象
      expect(manager.isBracketedPaste({})).toBe(false);
      // null
      expect(manager.isBracketedPaste(null)).toBe(false);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('decodePasteBytes(bytes) 返回 UTF-8 字符串', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      const text = 'hello, 世界';
      const bytes = Buffer.from(text, 'utf8');
      const decoded = manager.decodePasteBytes(new Uint8Array(bytes));
      expect(decoded).toBe(text);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('decodePasteBytes(空字节) 返回空字符串', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      const decoded = manager.decodePasteBytes(new Uint8Array([]));
      expect(decoded).toBe('');
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('bracketedPasteStart 是 \\x1b[200~', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      expect(manager.bracketedPasteStart).toBe('\x1b[200~');
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('bracketedPasteEnd 是 \\x1b[201~', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      expect(manager.bracketedPasteEnd).toBe('\x1b[201~');
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('enable/disable 多次循环 (幂等)', async () => {
    const { renderer, state } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      yield* manager.enable();
      yield* manager.disable();
      yield* manager.enable();
      yield* manager.disable();
      expect(manager.isEnabled()).toBe(false);
      expect(state.enableCalls).toBe(2);
      expect(state.disableCalls).toBeGreaterThanOrEqual(2);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('parseKeyEvent 用 Buffer 转字符串 (UTF-8 多字节字符)', async () => {
    const { renderer } = makeMockRenderer();
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      // '你' 的 UTF-8 字节: 0xe4 0xbd 0xa0
      const bytes = new Uint8Array([0xe4, 0xbd, 0xa0]);
      const events = manager.parseKeyEvent(bytes);
      // 应至少解析出一个事件
      expect(events.length).toBeGreaterThan(0);
    }).pipe(Effect.scoped);
    await Effect.runPromise(program);
  });

  it('scope 退出时 finalizer 在 renderer.destroy 后仍静默 (disable 抛错被吞)', async () => {
    const { renderer, state } = makeMockRenderer({ disableShouldThrow: true });
    const program = Effect.gen(function* () {
      const manager = yield* makeKittyKeyboardManager({ renderer });
      yield* manager.enable();
    }).pipe(Effect.scoped);
    // 不应 reject
    await Effect.runPromise(program);
    expect(state.disableCalls).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// 集成测试 (skip on CI - 需要支持 kitty keyboard 协议的真实终端)
// ---------------------------------------------------------------------------

// skip 原因：需真实 TTY + kitty keyboard 协议终端，CI 环境跳过
// 本地验证命令：bun test packages/tui/test/terminal/kitty-keyboard.test.ts
describe.skip('KittyKeyboardManager 集成测试 (需真实终端)', () => {
  // 集成测试：需要真实 TTY 环境 + kitty keyboard 协议支持，CI 中无 TTY 跳过。
  // 需求：支持 kitty keyboard 协议的终端 (kitty / WezTerm / foot 等)。
  // 如需本地验证：bun test packages/tui/test/terminal/kitty-keyboard.test.ts 在真实终端中运行。
  it.skip('真实 renderer 上 enable/disable + kitty 协议按键 (需 TTY + kitty 终端)', async () => {});
});
