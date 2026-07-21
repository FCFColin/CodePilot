// components/multiline-input.ts - P2-6 多行 textarea 输入逻辑
// 纯逻辑函数 + 状态控制器，与 UI 组件解耦，便于测试

// ============================================================================
// 常量
// ============================================================================

export const MAX_VISIBLE_LINES = 10;

// ============================================================================
// 键位绑定定义
// ============================================================================

export interface TextareaKeyBinding {
  readonly name: string;
  readonly shift?: boolean;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly super?: boolean;
  readonly action: 'submit' | 'newline';
}

export const MULTILINE_TEXTAREA_KEY_BINDINGS: TextareaKeyBinding[] = [
  { name: 'return', action: 'submit' },
  { name: 'return', shift: true, action: 'newline' },
  { name: 'kpenter', action: 'submit' },
  { name: 'kpenter', shift: true, action: 'newline' },
];

// ============================================================================
// 纯函数: splitIntoLines / joinLines / computeTextareaHeight
// ============================================================================

export function splitIntoLines(text: string): string[] {
  if (text === '') return [''];
  return text.split('\n');
}

export function joinLines(lines: string[]): string {
  return lines.join('\n');
}

export function computeTextareaHeight(text: string, maxLines: number = MAX_VISIBLE_LINES): number {
  const lineCount = splitIntoLines(text).length;
  return Math.min(lineCount, maxLines);
}

// ============================================================================
// 多行输入控制器
// ============================================================================

export interface MultilineInputController {
  /** 当前所有行 */
  lines(): string[];
  /** 行数 */
  lineCount(): number;
  /** 完整文本（行用 \n 连接） */
  text(): string;
  /** 光标行号 (0-based) */
  cursorRow(): number;
  /** 光标列号 (0-based) */
  cursorCol(): number;
  /** 滚动偏移量 */
  scrollOffset(): number;
  /** 可见区域高度（行数） */
  visibleHeight(maxLines?: number): number;
  /** 在光标处插入单个字符 */
  insertChar(ch: string): void;
  /** 在光标处插入文本（可含换行） */
  insertText(text: string): void;
  /** 在光标处换行（Shift+Enter） */
  newline(): void;
  /** 退格（跨行合并） */
  backspace(): void;
  /** 删除后一字符（跨行合并） */
  deleteChar(): void;
  /** 光标左移 */
  moveLeft(): void;
  /** 光标右移 */
  moveRight(): void;
  /** 光标上移 */
  moveUp(): void;
  /** 光标下移 */
  moveDown(): void;
  /** 设置光标位置（自动夹紧） */
  setCursor(row: number, col: number): void;
  /** 提交文本并清空 */
  submit(): string;
  /** 清空内容 */
  clear(): void;
  /** 替换全部内容 */
  setText(text: string): void;
}

export function createMultilineInputController(initialText: string = ''): MultilineInputController {
  let _lines: string[] = splitIntoLines(initialText);
  let _cursorRow = 0;
  let _cursorCol = 0;
  let _scrollOffset = 0;

  function clampCursor(): void {
    if (_lines.length === 0) {
      _lines = [''];
    }
    if (_cursorRow < 0) _cursorRow = 0;
    if (_cursorRow >= _lines.length) _cursorRow = _lines.length - 1;
    const maxCol = _lines[_cursorRow]!.length;
    if (_cursorCol < 0) _cursorCol = 0;
    if (_cursorCol > maxCol) _cursorCol = maxCol;
  }

  function updateScroll(): void {
    // 光标超出可见窗口下方
    if (_cursorRow >= _scrollOffset + MAX_VISIBLE_LINES) {
      _scrollOffset = _cursorRow - MAX_VISIBLE_LINES + 1;
    }
    // 光标超出可见窗口上方
    if (_cursorRow < _scrollOffset) {
      _scrollOffset = _cursorRow;
    }
    if (_scrollOffset < 0) _scrollOffset = 0;
  }

  clampCursor();
  updateScroll();

  return {
    lines: () => [..._lines],
    lineCount: () => _lines.length,
    text: () => joinLines(_lines),
    cursorRow: () => _cursorRow,
    cursorCol: () => _cursorCol,
    scrollOffset: () => _scrollOffset,
    visibleHeight: (maxLines?: number) => {
      const cap = maxLines ?? MAX_VISIBLE_LINES;
      return Math.min(_lines.length, cap);
    },

    insertChar(ch: string) {
      const line = _lines[_cursorRow]!;
      _lines[_cursorRow] = line.slice(0, _cursorCol) + ch + line.slice(_cursorCol);
      _cursorCol++;
    },

    insertText(text: string) {
      const parts = text.split('\n');
      const line = _lines[_cursorRow]!;
      const before = line.slice(0, _cursorCol);
      const after = line.slice(_cursorCol);

      if (parts.length === 1) {
        _lines[_cursorRow] = before + text + after;
        _cursorCol += text.length;
      } else {
        // 多行插入
        const newLines: string[] = [];
        newLines.push(before + parts[0]!);
        for (let i = 1; i < parts.length - 1; i++) {
          newLines.push(parts[i]!);
        }
        newLines.push(parts[parts.length - 1]! + after);

        _lines = [..._lines.slice(0, _cursorRow), ...newLines, ..._lines.slice(_cursorRow + 1)];
        _cursorRow += parts.length - 1;
        _cursorCol = parts[parts.length - 1]!.length;
      }
    },

    newline() {
      const line = _lines[_cursorRow]!;
      const before = line.slice(0, _cursorCol);
      const after = line.slice(_cursorCol);
      _lines[_cursorRow] = before;
      _lines.splice(_cursorRow + 1, 0, after);
      _cursorRow++;
      _cursorCol = 0;
      updateScroll();
    },

    backspace() {
      if (_cursorCol > 0) {
        // 行内退格
        const line = _lines[_cursorRow]!;
        _lines[_cursorRow] = line.slice(0, _cursorCol - 1) + line.slice(_cursorCol);
        _cursorCol--;
      } else if (_cursorRow > 0) {
        // 跨行合并：当前行合并到上一行末尾
        const prevLine = _lines[_cursorRow - 1]!;
        const currLine = _lines[_cursorRow]!;
        _cursorCol = prevLine.length;
        _lines[_cursorRow - 1] = prevLine + currLine;
        _lines.splice(_cursorRow, 1);
        _cursorRow--;
        updateScroll();
      }
    },

    deleteChar() {
      const line = _lines[_cursorRow]!;
      if (_cursorCol < line.length) {
        // 行内删除
        _lines[_cursorRow] = line.slice(0, _cursorCol) + line.slice(_cursorCol + 1);
      } else if (_cursorRow < _lines.length - 1) {
        // 跨行合并：下一行合并到当前行末尾
        const nextLine = _lines[_cursorRow + 1]!;
        _lines[_cursorRow] = line + nextLine;
        _lines.splice(_cursorRow + 1, 1);
      }
    },

    moveLeft() {
      if (_cursorCol > 0) {
        _cursorCol--;
      } else if (_cursorRow > 0) {
        _cursorRow--;
        _cursorCol = _lines[_cursorRow]!.length;
        updateScroll();
      }
    },

    moveRight() {
      if (_cursorCol < _lines[_cursorRow]!.length) {
        _cursorCol++;
      } else if (_cursorRow < _lines.length - 1) {
        _cursorRow++;
        _cursorCol = 0;
        updateScroll();
      }
    },

    moveUp() {
      if (_cursorRow > 0) {
        _cursorRow--;
        const maxCol = _lines[_cursorRow]!.length;
        if (_cursorCol > maxCol) _cursorCol = maxCol;
        updateScroll();
      }
    },

    moveDown() {
      if (_cursorRow < _lines.length - 1) {
        _cursorRow++;
        const maxCol = _lines[_cursorRow]!.length;
        if (_cursorCol > maxCol) _cursorCol = maxCol;
        updateScroll();
      }
    },

    setCursor(row: number, col: number) {
      _cursorRow = row;
      _cursorCol = col;
      clampCursor();
      updateScroll();
    },

    submit() {
      const text = joinLines(_lines);
      _lines = [''];
      _cursorRow = 0;
      _cursorCol = 0;
      _scrollOffset = 0;
      return text;
    },

    clear() {
      _lines = [''];
      _cursorRow = 0;
      _cursorCol = 0;
      _scrollOffset = 0;
    },

    setText(text: string) {
      _lines = splitIntoLines(text);
      _cursorRow = 0;
      _cursorCol = 0;
      _scrollOffset = 0;
      clampCursor();
    },
  };
}
