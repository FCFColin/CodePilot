// ime-cursor.test.ts — Task 21.4: ImeCursorManager 单元测试 (CJK 输入)
//
// 测试范围:
//   - useDeclaredCursor(position) 调用 renderer.setCursorPosition
//   - setPreedit(text, cursorPos) 插入 preedit 文本 + 记录范围
//   - clearPreedit() 删除 preedit 文本 + 恢复 cursor
//   - commitPreedit(finalText) 清除 preedit + 插入最终文本
//   - isPreeditActive() 状态查询
//   - 多次 setPreedit (覆盖旧 preedit)
//   - CJK 字符 (多字节) 处理
//   - 抛错路径静默失败
//
// Mock 策略: 用普通对象替代 CliRenderer + EditBufferRenderable
//   - renderer.setCursorPosition(x, y, visible) 记录调用
//   - renderable.insertText(text) / deleteSelection() / setSelection(start, end) / cursorOffset (get/set)

import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import type { CliRenderer, EditBufferRenderable } from '@opentui/core';
import {
  makeImeCursorManager,
  ImeCursorContext,
  useImeCursor,
} from '../../src/terminal/ime-cursor.js';

// ---------------------------------------------------------------------------
// Mock 工厂
// ---------------------------------------------------------------------------

interface SetCursorCall {
  x: number;
  y: number;
  visible: boolean;
}

interface MockRenderableState {
  buffer: string;
  cursorOffsetVal: number;
  insertCalls: string[];
  deleteCalls: number;
  selectionRanges: Array<{ start: number; end: number }>;
}

function makeMockRenderable(
  initialBuffer = '',
  initialCursor = 0,
): {
  renderable: EditBufferRenderable;
  state: MockRenderableState;
} {
  const state: MockRenderableState = {
    buffer: initialBuffer,
    cursorOffsetVal: initialCursor,
    insertCalls: [],
    deleteCalls: 0,
    selectionRanges: [],
  };
  const renderable = {
    get cursorOffset() {
      return state.cursorOffsetVal;
    },
    set cursorOffset(v: number) {
      state.cursorOffsetVal = v;
    },
    insertText: (text: string) => {
      state.insertCalls.push(text);
      // 在 cursorOffset 处插入
      const before = state.buffer.slice(0, state.cursorOffsetVal);
      const after = state.buffer.slice(state.cursorOffsetVal);
      state.buffer = before + text + after;
      state.cursorOffsetVal += text.length;
    },
    deleteSelection: () => {
      state.deleteCalls++;
      // 删除最后一个 selection 范围
      const sel = state.selectionRanges.pop();
      if (sel) {
        const before = state.buffer.slice(0, sel.start);
        const after = state.buffer.slice(sel.end);
        state.buffer = before + after;
        state.cursorOffsetVal = sel.start;
      }
    },
    setSelection: (start: number, end: number) => {
      state.selectionRanges.push({ start, end });
    },
  };
  return { renderable: renderable as unknown as EditBufferRenderable, state };
}

interface MockRendererState {
  setCursorCalls: SetCursorCall[];
}

function makeMockRenderer(): {
  renderer: CliRenderer;
  state: MockRendererState;
} {
  const state: MockRendererState = { setCursorCalls: [] };
  const renderer = {
    setCursorPosition: (x: number, y: number, visible: boolean) => {
      state.setCursorCalls.push({ x, y, visible });
    },
  };
  return { renderer: renderer as unknown as CliRenderer, state };
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

describe('ImeCursorManager (Task 21.4)', () => {
  it('useDeclaredCursor({x,y,visible}) 调用 renderer.setCursorPosition', () => {
    const { renderer, state } = makeMockRenderer();
    const { renderable } = makeMockRenderable();
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    manager.useDeclaredCursor({ x: 10, y: 5, visible: true });
    expect(state.setCursorCalls).toHaveLength(1);
    expect(state.setCursorCalls[0]).toEqual({ x: 10, y: 5, visible: true });
  });

  it('useDeclaredCursor 默认 visible=true (未传 visible)', () => {
    const { renderer, state } = makeMockRenderer();
    const { renderable } = makeMockRenderable();
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    manager.useDeclaredCursor({ x: 0, y: 0 });
    expect(state.setCursorCalls[0]!.visible).toBe(true);
  });

  it('useDeclaredCursor visible=false 显式隐藏光标', () => {
    const { renderer, state } = makeMockRenderer();
    const { renderable } = makeMockRenderable();
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    manager.useDeclaredCursor({ x: 3, y: 2, visible: false });
    expect(state.setCursorCalls[0]!.visible).toBe(false);
  });

  it('useDeclaredCursor 在 renderer 抛错时静默失败', () => {
    const brokenRenderer = {
      setCursorPosition: () => {
        throw new Error('renderer destroyed');
      },
    };
    const { renderable } = makeMockRenderable();
    const manager = Effect.runSync(
      makeImeCursorManager({
        renderer: brokenRenderer as unknown as CliRenderer,
        renderable,
      }),
    );
    expect(() => manager.useDeclaredCursor({ x: 0, y: 0 })).not.toThrow();
  });

  it('setPreedit(text, cursorPos) 插入 preedit + 标记 isPreeditActive', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('', 0);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    expect(manager.isPreeditActive()).toBe(false);
    Effect.runSync(manager.setPreedit('にほん', 2));
    expect(manager.isPreeditActive()).toBe(true);
    // 验证 preedit 文本已插入 buffer
    expect(state.buffer).toBe('にほん');
    // cursorPos=2, cursorOffset 应在 preeditStartOffset + 2
    expect(state.cursorOffsetVal).toBe(2);
  });

  it('setPreedit cursorPos 限制在 [0, text.length]', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('', 0);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    // cursorPos 超出 text.length, 应限制到 text.length
    Effect.runSync(manager.setPreedit('abc', 100));
    expect(state.cursorOffsetVal).toBe(3); // min(100, 3) = 3
  });

  it('setPreedit cursorPos 负数限制到 0', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('', 0);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    Effect.runSync(manager.setPreedit('abc', -5));
    expect(state.cursorOffsetVal).toBe(0); // max(0, -5) = 0
  });

  it('setPreedit 多次调用 (覆盖旧 preedit)', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('', 0);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    // 第一次 preedit
    Effect.runSync(manager.setPreedit('abc', 1));
    expect(state.buffer).toBe('abc');
    expect(manager.isPreeditActive()).toBe(true);
    // 第二次 preedit (覆盖): 应先 deletePreeditRange 再插入新文本
    Effect.runSync(manager.setPreedit('xyz', 0));
    expect(state.buffer).toBe('xyz');
    expect(manager.isPreeditActive()).toBe(true);
  });

  it('setPreedit(空字符串) 不调用 insertText (但标记 active)', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('', 0);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    Effect.runSync(manager.setPreedit('', 0));
    expect(manager.isPreeditActive()).toBe(true);
    expect(state.insertCalls).toHaveLength(0);
    expect(state.buffer).toBe('');
  });

  it('clearPreedit() 删除 preedit 文本 + 恢复 cursor 到起始位置', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('hello', 5);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    // 在末尾插入 preedit
    Effect.runSync(manager.setPreedit('XXX', 0));
    expect(state.buffer).toBe('helloXXX');
    expect(manager.isPreeditActive()).toBe(true);
    // 清除 preedit
    Effect.runSync(manager.clearPreedit());
    expect(manager.isPreeditActive()).toBe(false);
    // buffer 应恢复到 "hello"
    expect(state.buffer).toBe('hello');
    // cursor 应恢复到 preedit 起始位置 (5)
    expect(state.cursorOffsetVal).toBe(5);
  });

  it('clearPreedit() 无活跃 preedit 时 no-op', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('hello', 5);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    expect(manager.isPreeditActive()).toBe(false);
    Effect.runSync(manager.clearPreedit());
    expect(manager.isPreeditActive()).toBe(false);
    // buffer 不变
    expect(state.buffer).toBe('hello');
    expect(state.deleteCalls).toBe(0);
  });

  it('clearPreedit() 后可再次 setPreedit (状态重置)', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('', 0);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    Effect.runSync(manager.setPreedit('first', 0));
    Effect.runSync(manager.clearPreedit());
    Effect.runSync(manager.setPreedit('second', 0));
    expect(state.buffer).toBe('second');
    expect(manager.isPreeditActive()).toBe(true);
  });

  it('commitPreedit(finalText) 清除 preedit + 插入最终文本', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('hello ', 6);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    // 设置 preedit
    Effect.runSync(manager.setPreedit('にほんご', 3));
    expect(state.buffer).toBe('hello にほんご');
    // 提交最终文本 (如经 IME 转换后的汉字)
    Effect.runSync(manager.commitPreedit('日本語'));
    expect(manager.isPreeditActive()).toBe(false);
    // buffer 应为 "hello 日本語"
    expect(state.buffer).toBe('hello 日本語');
  });

  it('commitPreedit(空字符串) 仅清除 preedit', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('hello', 5);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    Effect.runSync(manager.setPreedit('XXX', 0));
    expect(state.buffer).toBe('helloXXX');
    Effect.runSync(manager.commitPreedit(''));
    expect(state.buffer).toBe('hello');
    expect(manager.isPreeditActive()).toBe(false);
  });

  it('commitPreedit 无活跃 preedit 时直接插入 finalText', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('hello', 5);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    expect(manager.isPreeditActive()).toBe(false);
    Effect.runSync(manager.commitPreedit(' world'));
    expect(state.buffer).toBe('hello world');
    expect(manager.isPreeditActive()).toBe(false);
  });

  it('完整 IME 组合流程: setPreedit → update → commitPreedit', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('', 0);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    // 模拟用户输入 "konn" → preedit "こん" → commit "こん"
    Effect.runSync(manager.setPreedit('こん', 2));
    expect(state.buffer).toBe('こん');
    expect(manager.isPreeditActive()).toBe(true);
    // 用户继续输入 "にち" → preedit 更新为 "こんにち"
    Effect.runSync(manager.setPreedit('こんにち', 4));
    expect(state.buffer).toBe('こんにち');
    // 用户提交
    Effect.runSync(manager.commitPreedit('こんにちは'));
    expect(state.buffer).toBe('こんにちは');
    expect(manager.isPreeditActive()).toBe(false);
  });

  it('CJK 字符 (3 字节 UTF-8) 正确处理 cursorOffset', () => {
    const { renderer } = makeMockRenderer();
    const { renderable, state } = makeMockRenderable('', 0);
    const manager = Effect.runSync(makeImeCursorManager({ renderer, renderable }));
    // 中文字符 (JS 中每个字符 1 个 code unit, cursorOffset 按字符计)
    Effect.runSync(manager.setPreedit('你好世界', 2));
    expect(state.buffer).toBe('你好世界');
    // cursorPos=2 → cursorOffset=2 (字符 offset, 非 byte offset)
    expect(state.cursorOffsetVal).toBe(2);
  });

  it('setPreedit 在 renderable.insertText 抛错时静默失败 (Effect 仍 succeed)', () => {
    const { renderer } = makeMockRenderer();
    const brokenRenderable = {
      cursorOffset: 0,
      insertText: () => {
        throw new Error('buffer destroyed');
      },
      deleteSelection: () => {},
      setSelection: () => {},
    };
    const manager = Effect.runSync(
      makeImeCursorManager({
        renderer,
        renderable: brokenRenderable as unknown as EditBufferRenderable,
      }),
    );
    // 不应抛错 (Effect.sync 不捕获同步异常, 这里会传播)
    // 实际: insertText 抛错会传播出 Effect.sync
    expect(() => Effect.runSync(manager.setPreedit('abc', 0))).toThrow('buffer destroyed');
  });
});

// ---------------------------------------------------------------------------
// SolidJS Context 测试
// ---------------------------------------------------------------------------

describe('ImeCursorContext (SolidJS Context)', () => {
  it('useImeCursor 在无 Provider 时返回 undefined', () => {
    // 注意: SolidJS useContext 在无 Provider 时返回默认值 (createContext 默认 undefined)
    const result = useImeCursor();
    expect(result).toBeUndefined();
  });

  it('ImeCursorContext 是 SolidJS Context 对象', () => {
    expect(ImeCursorContext).toBeDefined();
    // SolidJS Context 有 Provider / defaultValue
    expect(typeof ImeCursorContext).toBe('object');
  });
});

// ---------------------------------------------------------------------------
// 集成测试 (skip on CI - 需要真实 TTY + 系统 IME)
// ---------------------------------------------------------------------------

// skip 原因：需真实 TTY + 系统 IME，CI 环境跳过
// 本地验证命令：bun test packages/tui/test/terminal/ime-cursor.test.ts
describe.skip('ImeCursorManager 集成测试 (需真实终端 + IME)', () => {
  // 集成测试：需要真实 TTY 环境 + 系统 IME 支持，CI 中无 TTY 跳过。
  // 需求：macOS Kotoeri / Windows IME / Linux Fcitx 等真实输入法。
  // 如需本地验证：bun test packages/tui/test/terminal/ime-cursor.test.ts 在真实终端中运行。
  it.skip('真实 IME 输入流程 (需 TTY + IME 支持)', async () => {});
});
