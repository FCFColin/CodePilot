// osc52.test.ts — Task 21.3: Osc52Clipboard 单元测试
//
// 测试范围:
//   - copy(text) 调用 renderer.copyToClipboardOSC52(text, Clipboard=0)
//   - copyOnSelect(selection) 调用 renderer.copyToClipboardOSC52(text, Select=2)
//   - clear(target?) 调用 renderer.clearClipboardOSC52
//   - isSupported(): capabilities.osc52 优先, 回退 isOsc52Supported()
//   - isSupported() 在 isOsc52Supported 抛错时返回 false
//
// Mock 策略: 用普通对象替代 CliRenderer
//   - copyToClipboardOSC52(text, target) 记录调用
//   - clearClipboardOSC52(target) 记录调用
//   - capabilities (可选)
//   - isOsc52Supported() (可选, 抛错路径)

import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import type { CliRenderer, ClipboardTarget, TerminalCapabilities } from '@opentui/core';
import { makeOsc52Clipboard } from '../../src/terminal/osc52.js';

// ---------------------------------------------------------------------------
// Mock 工厂
// ---------------------------------------------------------------------------

interface CopyCall {
  text: string;
  target: ClipboardTarget;
}

interface ClearCall {
  target: ClipboardTarget;
}

interface MockRendererState {
  copyCalls: CopyCall[];
  clearCalls: ClearCall[];
  capabilities: Partial<TerminalCapabilities> | null;
  isOsc52SupportedImpl: () => boolean;
}

function makeMockRenderer(
  opts: {
    capabilities?: Partial<TerminalCapabilities> | null;
    isOsc52SupportedImpl?: () => boolean;
  } = {},
): {
  renderer: CliRenderer;
  state: MockRendererState;
} {
  const state: MockRendererState = {
    copyCalls: [],
    clearCalls: [],
    capabilities: opts.capabilities ?? null,
    isOsc52SupportedImpl: opts.isOsc52SupportedImpl ?? (() => true),
  };
  const renderer = {
    get capabilities() {
      return state.capabilities;
    },
    copyToClipboardOSC52: (text: string, target: ClipboardTarget) => {
      state.copyCalls.push({ text, target });
    },
    clearClipboardOSC52: (target: ClipboardTarget) => {
      state.clearCalls.push({ target });
    },
    isOsc52Supported: () => state.isOsc52SupportedImpl(),
  };
  return { renderer: renderer as unknown as CliRenderer, state };
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

describe('Osc52Clipboard (Task 21.3)', () => {
  it('copy(text) 调用 renderer.copyToClipboardOSC52(text, Clipboard=0)', () => {
    const { renderer, state } = makeMockRenderer();
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    Effect.runSync(manager.copy('hello world'));
    expect(state.copyCalls).toHaveLength(1);
    expect(state.copyCalls[0]!.text).toBe('hello world');
    expect(state.copyCalls[0]!.target).toBe(0); // ClipboardTarget.Clipboard = 0
  });

  it('copy(空字符串) 仍调用 renderer (不跳过)', () => {
    const { renderer, state } = makeMockRenderer();
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    Effect.runSync(manager.copy(''));
    expect(state.copyCalls).toHaveLength(1);
    expect(state.copyCalls[0]!.text).toBe('');
  });

  it('copy(多行文本) 正常传递', () => {
    const { renderer, state } = makeMockRenderer();
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    const multiLine = 'line1\nline2\nline3';
    Effect.runSync(manager.copy(multiLine));
    expect(state.copyCalls[0]!.text).toBe(multiLine);
  });

  it('copyOnSelect({text}) 调用 renderer.copyToClipboardOSC52(text, Select=2)', () => {
    const { renderer, state } = makeMockRenderer();
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    Effect.runSync(manager.copyOnSelect({ text: 'selected text' }));
    expect(state.copyCalls).toHaveLength(1);
    expect(state.copyCalls[0]!.text).toBe('selected text');
    expect(state.copyCalls[0]!.target).toBe(2); // ClipboardTarget.Select = 2
  });

  it('copyOnSelect 与 copy 用不同 target (Select vs Clipboard)', () => {
    const { renderer, state } = makeMockRenderer();
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    Effect.runSync(manager.copy('clip'));
    Effect.runSync(manager.copyOnSelect({ text: 'select' }));
    expect(state.copyCalls).toHaveLength(2);
    expect(state.copyCalls[0]!.target).toBe(0); // copy → Clipboard
    expect(state.copyCalls[1]!.target).toBe(2); // copyOnSelect → Select
  });

  it('clear() 默认 target=Clipboard(0)', () => {
    const { renderer, state } = makeMockRenderer();
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    Effect.runSync(manager.clear());
    expect(state.clearCalls).toHaveLength(1);
    expect(state.clearCalls[0]!.target).toBe(0);
  });

  it('clear(target) 显式指定 target', () => {
    const { renderer, state } = makeMockRenderer();
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    Effect.runSync(manager.clear(2 as ClipboardTarget)); // Select
    expect(state.clearCalls[0]!.target).toBe(2);
  });

  it('clear() 多次调用均传播到 renderer', () => {
    const { renderer, state } = makeMockRenderer();
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    Effect.runSync(manager.clear());
    Effect.runSync(manager.clear(1 as ClipboardTarget));
    Effect.runSync(manager.clear(2 as ClipboardTarget));
    expect(state.clearCalls).toHaveLength(3);
    expect(state.clearCalls.map((c) => c.target)).toEqual([0, 1, 2]);
  });

  it('isSupported(): capabilities.osc52=true 时返回 true (优先 capabilities)', () => {
    const { renderer } = makeMockRenderer({
      capabilities: { osc52: true } as Partial<TerminalCapabilities>,
    });
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    expect(manager.isSupported()).toBe(true);
  });

  it('isSupported(): capabilities.osc52=false 时返回 false (优先 capabilities)', () => {
    const { renderer } = makeMockRenderer({
      capabilities: { osc52: false } as Partial<TerminalCapabilities>,
    });
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    expect(manager.isSupported()).toBe(false);
  });

  it('isSupported(): 无 capabilities 时回退到 isOsc52Supported()=true', () => {
    const { renderer } = makeMockRenderer({
      capabilities: null,
      isOsc52SupportedImpl: () => true,
    });
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    expect(manager.isSupported()).toBe(true);
  });

  it('isSupported(): 无 capabilities 时回退到 isOsc52Supported()=false', () => {
    const { renderer } = makeMockRenderer({
      capabilities: null,
      isOsc52SupportedImpl: () => false,
    });
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    expect(manager.isSupported()).toBe(false);
  });

  it('isSupported(): isOsc52Supported 抛错时返回 false (静默失败)', () => {
    const { renderer } = makeMockRenderer({
      capabilities: null,
      isOsc52SupportedImpl: () => {
        throw new Error('not supported');
      },
    });
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    expect(manager.isSupported()).toBe(false);
  });

  it('isSupported(): capabilities=undefined (未设置) 时回退到 isOsc52Supported', () => {
    // capabilities 字段 getter 返回 undefined (而非 null)
    const state: { caps: Partial<TerminalCapabilities> | undefined } = { caps: undefined };
    const renderer = {
      get capabilities() {
        return state.caps;
      },
      copyToClipboardOSC52: () => {},
      clearClipboardOSC52: () => {},
      isOsc52Supported: () => true,
    };
    const manager = Effect.runSync(
      makeOsc52Clipboard({ renderer: renderer as unknown as CliRenderer }),
    );
    expect(manager.isSupported()).toBe(true);
  });

  it('copy 与 clear 独立 (互不干扰)', () => {
    const { renderer, state } = makeMockRenderer();
    const manager = Effect.runSync(makeOsc52Clipboard({ renderer }));
    Effect.runSync(manager.copy('text1'));
    Effect.runSync(manager.clear());
    Effect.runSync(manager.copy('text2'));
    expect(state.copyCalls).toHaveLength(2);
    expect(state.clearCalls).toHaveLength(1);
    expect(state.copyCalls[0]!.text).toBe('text1');
    expect(state.copyCalls[1]!.text).toBe('text2');
  });
});

// ---------------------------------------------------------------------------
// 集成测试 (skip on CI - 需要支持 OSC52 的真实终端)
// ---------------------------------------------------------------------------

// skip 原因：需真实 TTY + OSC52 协议终端，CI 环境跳过
// 本地验证命令：bun test packages/tui/test/terminal/osc52.test.ts
describe.skip('Osc52Clipboard 集成测试 (需真实终端)', () => {
  // 集成测试：需要真实 TTY 环境 + OSC52 协议支持，CI 中无 TTY 跳过。
  // 需求：支持 OSC52 的终端 (iTerm2 / xterm / WezTerm / kitty 等)。
  // 如需本地验证：bun test packages/tui/test/terminal/osc52.test.ts 在真实终端中运行。
  it.skip('真实 renderer 上 copy/copyOnSelect (需 OSC52 支持的终端)', async () => {});
});
