// mouse-selection.test.ts — Task 21.2: MouseSelection 单元测试
//
// 测试范围:
//   - start(mode) 切换 SelectionMode (char/word/line)
//   - update(position) 更新 focus 位置
//   - finish() 返回 SelectionResult (text + startRow + endRow)
//   - captureScrolledRows() 始终返回 [] (OpenTUI 内部管理 viewport)
//   - hasSelection() / clear()
//   - word 边界裁剪 (charClass 0/1/2)
//   - line 模式 (保留整行)
//
// Mock 策略: 用普通对象替代 CliRenderer + Selection 类
//   - renderer.getSelection() 返回 mock Selection
//   - renderer.hasSelection / clearSelection
//   - mock Selection: anchor / focus (settable) / bounds / getSelectedText

import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import type { CliRenderer, Selection, ViewportBounds } from '@opentui/core';
import { makeMouseSelection, tryGetRenderableText } from '../../src/terminal/mouse-selection.js';
import type { SelectionMode } from '../../src/terminal/mouse-selection.js';

// ---------------------------------------------------------------------------
// Mock 工厂
// ---------------------------------------------------------------------------

interface MockSelectionState {
  anchor: { x: number; y: number };
  focus: { x: number; y: number };
  selectedText: string;
  bounds: ViewportBounds;
}

function makeMockSelection(state: MockSelectionState): Selection {
  const sel = {
    get anchor() {
      return state.anchor;
    },
    get focus() {
      return state.focus;
    },
    set focus(v: { x: number; y: number }) {
      state.focus = v;
    },
    get bounds() {
      return state.bounds;
    },
    getSelectedText: () => state.selectedText,
  };
  return sel as unknown as Selection;
}

interface MockRendererState {
  hasSelection: boolean;
  selection: MockSelectionState | null;
  clearSelectionCalls: number;
}

function makeMockRenderer(initial?: Partial<MockSelectionState>): {
  renderer: CliRenderer;
  state: MockRendererState;
  setSelection: (sel: MockSelectionState | null) => void;
} {
  const state: MockRendererState = {
    hasSelection: false,
    selection: initial
      ? {
          anchor: { x: 0, y: 0 },
          focus: { x: 0, y: 0 },
          selectedText: '',
          bounds: { x: 0, y: 0, width: 0, height: 0 },
          ...initial,
        }
      : null,
    clearSelectionCalls: 0,
  };

  const renderer = {
    get hasSelection() {
      return state.hasSelection;
    },
    set hasSelection(v: boolean) {
      state.hasSelection = v;
    },
    getSelection: () => (state.selection ? makeMockSelection(state.selection) : null),
    clearSelection: () => {
      state.clearSelectionCalls++;
      state.selection = null;
      state.hasSelection = false;
    },
  };

  return {
    renderer: renderer as unknown as CliRenderer,
    state,
    setSelection: (sel) => {
      state.selection = sel;
      state.hasSelection = sel !== null;
    },
  };
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

describe('MouseSelection (Task 21.2)', () => {
  it('start(char) 不抛错 (char 模式纯记录)', () => {
    const { renderer } = makeMockRenderer();
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    expect(() => manager.start('char')).not.toThrow();
  });

  it('start(word) 切换 mode (影响 finish 的边界裁剪)', () => {
    const { renderer, setSelection } = makeMockRenderer();
    // 设置选区: anchor 在 "hello world" 第 0 列, 选中文本为 "hello world"
    setSelection({
      anchor: { x: 0, y: 5 },
      focus: { x: 11, y: 5 },
      selectedText: 'hello world',
      bounds: { x: 0, y: 5, width: 11, height: 1 },
    });
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('word');
    // word 模式: anchor 在 col=0, wordBoundsInLine("hello world", 0) → [0, 4] ("hello")
    const result = Effect.runSync(manager.finish());
    expect(result.text).toBe('hello');
    expect(result.startRow).toBe(5);
    expect(result.endRow).toBe(5);
  });

  it('start(line) 保留整行 (不裁剪)', () => {
    const { renderer, setSelection } = makeMockRenderer();
    setSelection({
      anchor: { x: 3, y: 2 },
      focus: { x: 10, y: 2 },
      selectedText: '  line content  ',
      bounds: { x: 2, y: 2, width: 16, height: 1 },
    });
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('line');
    const result = Effect.runSync(manager.finish());
    // line 模式不裁剪, 保留原始选中文本
    expect(result.text).toBe('  line content  ');
    expect(result.startRow).toBe(2);
    expect(result.endRow).toBe(2);
  });

  it('start(char) 默认模式, finish 返回原始选中文本', () => {
    const { renderer, setSelection } = makeMockRenderer();
    setSelection({
      anchor: { x: 0, y: 1 },
      focus: { x: 5, y: 1 },
      selectedText: 'hello',
      bounds: { x: 0, y: 1, width: 5, height: 1 },
    });
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('char');
    const result = Effect.runSync(manager.finish());
    expect(result.text).toBe('hello');
    expect(result.startRow).toBe(1);
    expect(result.endRow).toBe(1);
  });

  it('update(position) 应更新 Selection.focus (若存在 selection)', () => {
    const { renderer, state, setSelection } = makeMockRenderer({
      anchor: { x: 0, y: 0 },
      focus: { x: 0, y: 0 },
      selectedText: '',
      bounds: { x: 0, y: 0, width: 0, height: 0 },
    });
    setSelection(state.selection);
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('char');
    manager.update({ row: 3, col: 10 });
    // 验证 focus 已更新 (state.selection.focus 由 mock setter 写入)
    expect(state.selection!.focus).toEqual({ x: 10, y: 3 });
  });

  it('update(position) 在无 selection 时静默 no-op (不抛错)', () => {
    const { renderer } = makeMockRenderer();
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    expect(() => manager.update({ row: 5, col: 5 })).not.toThrow();
  });

  it('finish() 在无 selection 时返回空结果', () => {
    const { renderer } = makeMockRenderer();
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    const result = Effect.runSync(manager.finish());
    expect(result.text).toBe('');
    expect(result.startRow).toBe(0);
    expect(result.endRow).toBe(0);
  });

  it('finish() 计算多行 endRow (bounds.height > 1)', () => {
    const { renderer, setSelection } = makeMockRenderer();
    setSelection({
      anchor: { x: 0, y: 1 },
      focus: { x: 10, y: 3 },
      selectedText: 'line1\nline2\nline3',
      bounds: { x: 0, y: 1, width: 10, height: 3 },
    });
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('char');
    const result = Effect.runSync(manager.finish());
    expect(result.startRow).toBe(1);
    expect(result.endRow).toBe(3); // y + height - 1
  });

  it('captureScrolledRows() 始终返回 [] (OpenTUI 内部管理 viewport)', () => {
    const { renderer } = makeMockRenderer();
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    const rows = Effect.runSync(manager.captureScrolledRows());
    expect(rows).toEqual([]);
    expect(rows.length).toBe(0);
  });

  it('captureScrolledRows() 在 hasSelection=true 时仍返回 []', () => {
    const { renderer, setSelection } = makeMockRenderer({
      anchor: { x: 0, y: 0 },
      focus: { x: 5, y: 0 },
      selectedText: 'hello',
      bounds: { x: 0, y: 0, width: 5, height: 1 },
    });
    setSelection({
      anchor: { x: 0, y: 0 },
      focus: { x: 5, y: 0 },
      selectedText: 'hello',
      bounds: { x: 0, y: 0, width: 5, height: 1 },
    });
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    const rows = Effect.runSync(manager.captureScrolledRows());
    expect(rows).toEqual([]);
  });

  it('hasSelection() 返回 renderer.hasSelection', () => {
    const { renderer, state } = makeMockRenderer();
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    expect(manager.hasSelection()).toBe(false);
    state.hasSelection = true;
    expect(manager.hasSelection()).toBe(true);
  });

  it('clear() 调用 renderer.clearSelection + 重置 mode 为 char', () => {
    const { renderer, state } = makeMockRenderer();
    setSelection({
      anchor: { x: 0, y: 0 },
      focus: { x: 5, y: 0 },
      selectedText: 'hello',
      bounds: { x: 0, y: 0, width: 5, height: 1 },
    });
    function setSelection(sel: MockSelectionState) {
      state.selection = sel;
      state.hasSelection = true;
    }
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('word');
    manager.clear();
    expect(state.clearSelectionCalls).toBe(1);
    expect(state.selection).toBeNull();
    expect(state.hasSelection).toBe(false);
    // mode 重置为 char 后, finish 不再做 word 裁剪
    // (但因 selection 已清空, 返回空)
    const result = Effect.runSync(manager.finish());
    expect(result.text).toBe('');
  });

  it('word 边界: anchor 在中间, 边界扩展到 word run', () => {
    const { renderer, setSelection } = makeMockRenderer();
    // 选中文本 "/usr/bin/bash", anchor 在 col=2 ('s')
    setSelection({
      anchor: { x: 2, y: 0 },
      focus: { x: 13, y: 0 },
      selectedText: '/usr/bin/bash',
      bounds: { x: 0, y: 0, width: 13, height: 1 },
    });
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('word');
    // wordBoundsInLine("/usr/bin/bash", 2): charClass('/') = 1 (WORD_CHAR matches /), 扩展整个 run
    // 完整 word: "/usr/bin/bash" 全部为 word char (/, 字母)
    const result = Effect.runSync(manager.finish());
    expect(result.text).toBe('/usr/bin/bash');
  });

  it('word 边界: 空白 col 时选择空白 run', () => {
    const { renderer, setSelection } = makeMockRenderer();
    // 选中文本 "a   b" (3 空格), anchor 在 col=1 (空白)
    setSelection({
      anchor: { x: 1, y: 0 },
      focus: { x: 5, y: 0 },
      selectedText: 'a   b',
      bounds: { x: 0, y: 0, width: 5, height: 1 },
    });
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('word');
    const result = Effect.runSync(manager.finish());
    // 空白 run: "   " (3 空格)
    expect(result.text).toBe('   ');
  });

  it('word 边界: 标点类 (charClass=2) 单独成 run', () => {
    const { renderer, setSelection } = makeMockRenderer();
    // 选中文本 "abc!!!def", anchor 在 col=3 ('!')
    setSelection({
      anchor: { x: 3, y: 0 },
      focus: { x: 9, y: 0 },
      selectedText: 'abc!!!def',
      bounds: { x: 0, y: 0, width: 9, height: 1 },
    });
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('word');
    // charClass('!') = 2 (非 word char, 非空白); 边界为 [3, 5] ("!!!")
    const result = Effect.runSync(manager.finish());
    expect(result.text).toBe('!!!');
  });

  it('finish() 不清除选区 (与 langcli 一致, 保留高亮供复制)', () => {
    const { renderer, state, setSelection } = makeMockRenderer({
      anchor: { x: 0, y: 0 },
      focus: { x: 5, y: 0 },
      selectedText: 'hello',
      bounds: { x: 0, y: 0, width: 5, height: 1 },
    });
    setSelection({
      anchor: { x: 0, y: 0 },
      focus: { x: 5, y: 0 },
      selectedText: 'hello',
      bounds: { x: 0, y: 0, width: 5, height: 1 },
    });
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('char');
    Effect.runSync(manager.finish());
    // 验证 selection 仍在
    expect(state.hasSelection).toBe(true);
    expect(state.selection).not.toBeNull();
  });

  it('mode 切换: start(word) → start(line) → finish 用 line 模式', () => {
    const { renderer, setSelection } = makeMockRenderer();
    setSelection({
      anchor: { x: 0, y: 0 },
      focus: { x: 9, y: 0 },
      selectedText: 'full line',
      bounds: { x: 0, y: 0, width: 9, height: 1 },
    });
    const manager = Effect.runSync(makeMouseSelection({ renderer }));
    manager.start('word');
    manager.start('line'); // 覆盖之前的 word
    const result = Effect.runSync(manager.finish());
    // line 模式不裁剪
    expect(result.text).toBe('full line');
  });
});

// ---------------------------------------------------------------------------
// tryGetRenderableText 辅助函数测试
// ---------------------------------------------------------------------------

describe('tryGetRenderableText (辅助函数)', () => {
  it('优先返回 plainText', () => {
    const r = { plainText: 'from plainText', text: 'from text' };
    expect(tryGetRenderableText(r as never)).toBe('from plainText');
  });

  it('回退到 text (无 plainText)', () => {
    const r = { text: 'from text' };
    expect(tryGetRenderableText(r as never)).toBe('from text');
  });

  it('无 plainText / text 时返回空字符串', () => {
    const r = { foo: 'bar' };
    expect(tryGetRenderableText(r as never)).toBe('');
  });
});

// ---------------------------------------------------------------------------
// 集成测试 (skip on CI - 需要真实 TTY + 鼠标)
// ---------------------------------------------------------------------------

// skip 原因：需真实 TTY + 鼠标事件终端，CI 环境跳过
// 本地验证命令：bun test packages/tui/test/terminal/mouse-selection.test.ts
describe.skip('MouseSelection 集成测试 (需真实终端)', () => {
  // 集成测试：需要真实 TTY 环境 + 鼠标事件，CI 中无 TTY 跳过。
  // 需求：支持鼠标报告的终端 (iTerm2 / xterm / WezTerm 等)。
  // 如需本地验证：bun test packages/tui/test/terminal/mouse-selection.test.ts 在真实终端中运行。
  it.skip('真实 renderer 上 char/word/line 选择 (需 TTY + 鼠标)', async () => {});
});
