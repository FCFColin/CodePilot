// InputBar-multiline.test.ts - P2-6 多行 textarea 输入测试
// 对应 packages/tui/src/components/InputBar.tsx
//
// 实现说明 (与 DiffViewer.test.ts 策略一致):
// - @opentui/solid 的 <textarea> 渲染需要 TTY/renderer, 无法在无 TTY 的
//   测试环境直接渲染组件。因此通过纯逻辑函数 + createMultilineInputController
//   等价覆盖多行编辑语义 (newline/backspace 跨行/submit 拼接/auto-resize 上限)。
// - 组件层 (<textarea> + keyBindings + onSubmit/onContentChange 接线) 由
//   bun run build (tsc --noEmit) 做类型校验, 运行时行为依赖真实 TTY 验证。

import { describe, it, expect } from 'bun:test';
import {
  MAX_VISIBLE_LINES,
  MULTILINE_TEXTAREA_KEY_BINDINGS,
  splitIntoLines,
  joinLines,
  computeTextareaHeight,
  createMultilineInputController,
} from '../InputBar';

// ---------------------------------------------------------------------------
// 纯函数: splitIntoLines / joinLines / computeTextareaHeight
// ---------------------------------------------------------------------------

describe('P2-6 纯函数: splitIntoLines / joinLines', () => {
  it('空字符串拆分为 [""]', () => {
    expect(splitIntoLines('')).toEqual(['']);
  });

  it('单行文本拆分为单元素数组', () => {
    expect(splitIntoLines('hello')).toEqual(['hello']);
  });

  it('多行文本按 \\n 拆分', () => {
    expect(splitIntoLines('a\nb\nc')).toEqual(['a', 'b', 'c']);
  });

  it('joinLines 用 \\n 连接', () => {
    expect(joinLines(['a', 'b', 'c'])).toBe('a\nb\nc');
  });

  it('splitIntoLines + joinLines 往返一致 (多行)', () => {
    const text = 'line1\nline2\nline3';
    expect(joinLines(splitIntoLines(text))).toBe(text);
  });

  it('joinLines 空数组返回空字符串', () => {
    expect(joinLines([])).toBe('');
  });

  it('splitIntoLines 末尾换行保留空行', () => {
    expect(splitIntoLines('a\n')).toEqual(['a', '']);
  });
});

describe('P2-6 纯函数: computeTextareaHeight (auto-resize 上限)', () => {
  it('空文本高度 1', () => {
    expect(computeTextareaHeight('')).toBe(1);
  });

  it('单行文本高度 1', () => {
    expect(computeTextareaHeight('hello')).toBe(1);
  });

  it('3 行文本高度 3 (随内容增长)', () => {
    expect(computeTextareaHeight('a\nb\nc')).toBe(3);
  });

  it('5 行文本高度 5', () => {
    expect(computeTextareaHeight('1\n2\n3\n4\n5')).toBe(5);
  });

  it('行数 = MAX_VISIBLE_LINES (10) 高度 10 (刚好封顶)', () => {
    const text = Array.from({ length: 10 }, (_, i) => `line${i}`).join('\n');
    expect(computeTextareaHeight(text)).toBe(MAX_VISIBLE_LINES);
    expect(computeTextareaHeight(text)).toBe(10);
  });

  it('行数 > MAX_VISIBLE_LINES 高度封顶 10 (内部滚动)', () => {
    const text = Array.from({ length: 15 }, (_, i) => `line${i}`).join('\n');
    expect(computeTextareaHeight(text)).toBe(10);
  });

  it('行数远超上限 (100 行) 仍封顶 10', () => {
    const text = Array.from({ length: 100 }, (_, i) => `line${i}`).join('\n');
    expect(computeTextareaHeight(text)).toBe(10);
  });

  it('自定义 maxLines 参数生效', () => {
    expect(computeTextareaHeight('a\nb\nc\nd\ne', 3)).toBe(3);
    expect(computeTextareaHeight('a\nb', 5)).toBe(2);
  });

  it('MAX_VISIBLE_LINES = 10', () => {
    expect(MAX_VISIBLE_LINES).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// 键位绑定: MULTILINE_TEXTAREA_KEY_BINDINGS (Enter=submit, Shift+Enter=newline)
// ---------------------------------------------------------------------------

describe('P2-6 键位绑定: MULTILINE_TEXTAREA_KEY_BINDINGS', () => {
  it('包含 4 条绑定 (return/kpenter × 普通/shift)', () => {
    expect(MULTILINE_TEXTAREA_KEY_BINDINGS.length).toBe(4);
  });

  it('Enter (return) → submit', () => {
    const binding = MULTILINE_TEXTAREA_KEY_BINDINGS.find((b) => b.name === 'return' && !b.shift);
    expect(binding).toBeDefined();
    expect(binding!.action).toBe('submit');
  });

  it('Shift+Enter (return+shift) → newline', () => {
    const binding = MULTILINE_TEXTAREA_KEY_BINDINGS.find(
      (b) => b.name === 'return' && b.shift === true,
    );
    expect(binding).toBeDefined();
    expect(binding!.action).toBe('newline');
  });

  it('Keypad Enter (kpenter) → submit (与 return 一致)', () => {
    const binding = MULTILINE_TEXTAREA_KEY_BINDINGS.find((b) => b.name === 'kpenter' && !b.shift);
    expect(binding).toBeDefined();
    expect(binding!.action).toBe('submit');
  });

  it('Shift+Keypad Enter → newline', () => {
    const binding = MULTILINE_TEXTAREA_KEY_BINDINGS.find(
      (b) => b.name === 'kpenter' && b.shift === true,
    );
    expect(binding).toBeDefined();
    expect(binding!.action).toBe('newline');
  });

  it('无 ctrl/meta/super 修饰 (避免与默认 Ctrl+Enter 冲突)', () => {
    for (const b of MULTILINE_TEXTAREA_KEY_BINDINGS) {
      expect(b.ctrl ?? false).toBe(false);
      expect(b.meta ?? false).toBe(false);
      expect(b.super ?? false).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// createMultilineInputController: 多行编辑状态模型
// ---------------------------------------------------------------------------

describe('P2-6 createMultilineInputController: 初始状态', () => {
  it('默认初始为单空行', () => {
    const c = createMultilineInputController();
    expect(c.lines()).toEqual(['']);
    expect(c.lineCount()).toBe(1);
    expect(c.text()).toBe('');
    expect(c.cursorRow()).toBe(0);
    expect(c.cursorCol()).toBe(0);
    expect(c.scrollOffset()).toBe(0);
  });

  it('初始值注入 (单行)', () => {
    const c = createMultilineInputController('hello');
    expect(c.lines()).toEqual(['hello']);
    expect(c.text()).toBe('hello');
    expect(c.lineCount()).toBe(1);
  });

  it('初始值注入 (多行)', () => {
    const c = createMultilineInputController('a\nb\nc');
    expect(c.lines()).toEqual(['a', 'b', 'c']);
    expect(c.lineCount()).toBe(3);
    expect(c.text()).toBe('a\nb\nc');
  });

  it('visibleHeight 随行数增长 (上限 MAX_VISIBLE_LINES)', () => {
    const c = createMultilineInputController('a\nb\nc');
    expect(c.visibleHeight()).toBe(3);
    expect(c.visibleHeight(2)).toBe(2); // 自定义上限
  });
});

describe('P2-6 createMultilineInputController: insertChar / insertText', () => {
  it('insertChar 在光标处插入字符', () => {
    const c = createMultilineInputController('abc');
    c.setCursor(0, 1); // a|bc
    c.insertChar('X');
    expect(c.text()).toBe('aXbc');
    expect(c.cursorCol()).toBe(2);
  });

  it('insertChar 末尾追加 (光标需先到行末)', () => {
    const c = createMultilineInputController('abc');
    c.setCursor(0, 3); // 行末
    c.insertChar('d');
    expect(c.text()).toBe('abcd');
    expect(c.cursorCol()).toBe(4);
  });

  it('insertText 插入纯文本 (无换行)', () => {
    const c = createMultilineInputController('hello');
    c.setCursor(0, 5);
    c.insertText(' world');
    expect(c.text()).toBe('hello world');
  });

  it('insertText 插入含换行文本 (多段)', () => {
    const c = createMultilineInputController('ab');
    c.setCursor(0, 1); // a|b
    c.insertText('X\nY\nZ');
    // aX\nY\nZb
    expect(c.lines()).toEqual(['aX', 'Y', 'Zb']);
    expect(c.cursorRow()).toBe(2);
    expect(c.cursorCol()).toBe(1);
  });
});

describe('P2-6 createMultilineInputController: newline (Shift+Enter)', () => {
  it('在行末换行: 新增空行在下方', () => {
    const c = createMultilineInputController('hello');
    c.setCursor(0, 5); // 行末
    c.newline();
    expect(c.lines()).toEqual(['hello', '']);
    expect(c.cursorRow()).toBe(1);
    expect(c.cursorCol()).toBe(0);
  });

  it('在行首换行: 新增空行在上方', () => {
    const c = createMultilineInputController('hello');
    c.setCursor(0, 0); // 行首
    c.newline();
    expect(c.lines()).toEqual(['', 'hello']);
    expect(c.cursorRow()).toBe(1);
    expect(c.cursorCol()).toBe(0);
  });

  it('在行中间换行: 拆分当前行', () => {
    const c = createMultilineInputController('hello');
    c.setCursor(0, 2); // he|llo
    c.newline();
    expect(c.lines()).toEqual(['he', 'llo']);
    expect(c.cursorRow()).toBe(1);
    expect(c.cursorCol()).toBe(0);
  });

  it('多次换行产生多行', () => {
    const c = createMultilineInputController('');
    c.insertChar('a');
    c.newline();
    c.insertChar('b');
    c.newline();
    c.insertChar('c');
    expect(c.text()).toBe('a\nb\nc');
    expect(c.lineCount()).toBe(3);
  });
});

describe('P2-6 createMultilineInputController: backspace (跨行退格)', () => {
  it('行内退格删除前一字符', () => {
    const c = createMultilineInputController('abc');
    c.setCursor(0, 2); // ab|c
    c.backspace();
    expect(c.text()).toBe('ac');
    expect(c.cursorCol()).toBe(1);
  });

  it('行首退格: 当前行合并到上一行末尾', () => {
    const c = createMultilineInputController('hello\nworld');
    c.setCursor(1, 0); // 第二行行首
    c.backspace();
    expect(c.lines()).toEqual(['helloworld']);
    expect(c.cursorRow()).toBe(0);
    expect(c.cursorCol()).toBe(5); // 光标在合并处
  });

  it('行首退格保留上一行内容', () => {
    const c = createMultilineInputController('foo\nbar');
    c.setCursor(1, 0);
    c.backspace();
    expect(c.text()).toBe('foobar');
  });

  it('第一行行首退格无操作 (无可合并行)', () => {
    const c = createMultilineInputController('abc');
    c.setCursor(0, 0);
    c.backspace();
    expect(c.text()).toBe('abc');
    expect(c.cursorCol()).toBe(0);
  });

  it('多行连续退格最终回到单行 (跨行合并需光标在行首)', () => {
    const c = createMultilineInputController('a\nb\nc');
    c.setCursor(2, 0);
    c.backspace(); // 合并 row2 到 row1: a\nbc, 光标 (1, 1) ("b" 之后)
    expect(c.text()).toBe('a\nbc');
    expect(c.cursorRow()).toBe(1);
    expect(c.cursorCol()).toBe(1);
    // 此时光标在 "bc" 的 b 之后, 行内退格删 "b"
    c.backspace();
    expect(c.text()).toBe('a\nc');
    // 光标移到 row1 行首, 再退格合并 row1 → row0
    c.setCursor(1, 0);
    c.backspace();
    expect(c.text()).toBe('ac');
    expect(c.cursorRow()).toBe(0);
  });
});

describe('P2-6 createMultilineInputController: deleteChar (跨行删除)', () => {
  it('行内删除后一字符', () => {
    const c = createMultilineInputController('abc');
    c.setCursor(0, 1); // a|bc
    c.deleteChar();
    expect(c.text()).toBe('ac');
  });

  it('行末删除: 下一行合并到当前行末尾', () => {
    const c = createMultilineInputController('hello\nworld');
    c.setCursor(0, 5); // 第一行行末
    c.deleteChar();
    expect(c.lines()).toEqual(['helloworld']);
    expect(c.cursorCol()).toBe(5);
  });

  it('最后一行行末删除无操作', () => {
    const c = createMultilineInputController('abc');
    c.setCursor(0, 3);
    c.deleteChar();
    expect(c.text()).toBe('abc');
  });
});

describe('P2-6 createMultilineInputController: 光标移动', () => {
  it('moveLeft 行内左移', () => {
    const c = createMultilineInputController('abc');
    c.setCursor(0, 2);
    c.moveLeft();
    expect(c.cursorCol()).toBe(1);
  });

  it('moveLeft 行首跳到上一行末尾', () => {
    const c = createMultilineInputController('ab\ncd');
    c.setCursor(1, 0);
    c.moveLeft();
    expect(c.cursorRow()).toBe(0);
    expect(c.cursorCol()).toBe(2);
  });

  it('moveRight 行内右移', () => {
    const c = createMultilineInputController('abc');
    c.setCursor(0, 1);
    c.moveRight();
    expect(c.cursorCol()).toBe(2);
  });

  it('moveRight 行末跳到下一行行首', () => {
    const c = createMultilineInputController('ab\ncd');
    c.setCursor(0, 2);
    c.moveRight();
    expect(c.cursorRow()).toBe(1);
    expect(c.cursorCol()).toBe(0);
  });

  it('moveUp 跨行上移 (列保留或夹紧)', () => {
    const c = createMultilineInputController('abc\ndefgh');
    c.setCursor(1, 4); // 第二行第 4 列
    c.moveUp();
    expect(c.cursorRow()).toBe(0);
    expect(c.cursorCol()).toBe(3); // 上一行只有 3 字符, 夹紧到 3
  });

  it('moveDown 跨行下移 (列保留或夹紧)', () => {
    const c = createMultilineInputController('abcde\nfg');
    c.setCursor(0, 4);
    c.moveDown();
    expect(c.cursorRow()).toBe(1);
    expect(c.cursorCol()).toBe(2); // 下一行只有 2 字符, 夹紧到 2
  });

  it('moveUp 第一行无操作', () => {
    const c = createMultilineInputController('a\nb');
    c.setCursor(0, 0);
    c.moveUp();
    expect(c.cursorRow()).toBe(0);
  });

  it('setCursor 夹紧越界值', () => {
    const c = createMultilineInputController('ab\ncd');
    c.setCursor(10, 10);
    expect(c.cursorRow()).toBe(1);
    expect(c.cursorCol()).toBe(2);
  });
});

describe('P2-6 createMultilineInputController: submit / clear / setText', () => {
  it('submit 返回完整多行文本并清空', () => {
    const c = createMultilineInputController('hello\nworld');
    const text = c.submit();
    expect(text).toBe('hello\nworld');
    expect(c.text()).toBe('');
    expect(c.lineCount()).toBe(1);
    expect(c.cursorRow()).toBe(0);
  });

  it('submit 单行文本', () => {
    const c = createMultilineInputController('single line');
    expect(c.submit()).toBe('single line');
  });

  it('submit 空输入返回空字符串', () => {
    const c = createMultilineInputController();
    expect(c.submit()).toBe('');
  });

  it('clear 清空多行为单空行', () => {
    const c = createMultilineInputController('a\nb\nc');
    c.clear();
    expect(c.text()).toBe('');
    expect(c.lines()).toEqual(['']);
    expect(c.cursorRow()).toBe(0);
  });

  it('setText 替换内容并重置光标', () => {
    const c = createMultilineInputController('old');
    c.setText('new\nmulti\nline');
    expect(c.text()).toBe('new\nmulti\nline');
    expect(c.cursorRow()).toBe(0);
    expect(c.cursorCol()).toBe(0);
  });

  it('setText 空字符串', () => {
    const c = createMultilineInputController('a\nb');
    c.setText('');
    expect(c.text()).toBe('');
    expect(c.lines()).toEqual(['']);
  });
});

describe('P2-6 createMultilineInputController: 内部滚动 (scrollOffset)', () => {
  it('初始 scrollOffset = 0', () => {
    const c = createMultilineInputController('a\nb\nc');
    expect(c.scrollOffset()).toBe(0);
  });

  it('光标移出可见窗口下方时 scrollOffset 下移', () => {
    // 构造 12 行, MAX_VISIBLE_LINES=10, 光标跳到第 11 行 (索引 11)
    const lines = Array.from({ length: 12 }, (_, i) => `L${i}`);
    const c = createMultilineInputController(lines.join('\n'));
    c.setCursor(11, 0);
    // 光标行 11 >= scrollOffset(0) + 10 → scrollOffset = 11 - 10 + 1 = 2
    expect(c.scrollOffset()).toBe(2);
  });

  it('光标移出可见窗口上方时 scrollOffset 上移', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `L${i}`);
    const c = createMultilineInputController(lines.join('\n'));
    c.setCursor(11, 0); // scrollOffset → 2
    c.setCursor(0, 0); // 光标行 0 < scrollOffset(2) → scrollOffset = 0
    expect(c.scrollOffset()).toBe(0);
  });

  it('光标在可见窗口内时 scrollOffset 不变', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `L${i}`);
    const c = createMultilineInputController(lines.join('\n'));
    c.setCursor(5, 0);
    expect(c.scrollOffset()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 集成场景: 模拟用户多行输入 → 提交的完整流程
// ---------------------------------------------------------------------------

describe('P2-6 集成: 多行输入 → Shift+Enter 换行 → Enter 提交', () => {
  it('用户输入多行消息后提交, 文本以 \\n 连接', () => {
    const c = createMultilineInputController();
    // 输入 "line1"
    c.insertChar('l');
    c.insertChar('i');
    c.insertChar('n');
    c.insertChar('e');
    c.insertChar('1');
    // Shift+Enter 换行
    c.newline();
    // 输入 "line2"
    c.insertChar('l');
    c.insertChar('i');
    c.insertChar('n');
    c.insertChar('e');
    c.insertChar('2');
    // Enter 提交
    const submitted = c.submit();
    expect(submitted).toBe('line1\nline2');
  });

  it('代码片段多行输入保留缩进', () => {
    const c = createMultilineInputController();
    c.insertText('function foo() {');
    c.newline();
    c.insertText('  return 42');
    c.newline();
    c.insertText('}');
    const submitted = c.submit();
    expect(submitted).toBe('function foo() {\n  return 42\n}');
  });

  it('多行输入后跨行退格修正, 再提交', () => {
    const c = createMultilineInputController();
    c.insertText('hello\nworld');
    c.setCursor(1, 0); // 第二行行首
    c.backspace(); // 合并 → helloworld
    const submitted = c.submit();
    expect(submitted).toBe('helloworld');
  });

  it('auto-resize: 输入超过 10 行后高度封顶, 提交文本仍完整', () => {
    const c = createMultilineInputController();
    for (let i = 0; i < 15; i++) {
      if (i > 0) c.newline();
      c.insertText(`line${i}`);
    }
    // 高度封顶 10 (内部滚动)
    expect(c.visibleHeight()).toBe(MAX_VISIBLE_LINES);
    // 提交文本包含全部 15 行
    const submitted = c.submit();
    expect(submitted.split('\n').length).toBe(15);
    expect(submitted).toBe(Array.from({ length: 15 }, (_, i) => `line${i}`).join('\n'));
  });
});
