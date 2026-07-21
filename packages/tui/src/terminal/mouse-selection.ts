// mouse-selection.ts — 鼠标文本选择 (char/word/line) + drag-to-scroll + captureScrolledRows (Task 19.2)
//
// 设计依据: ADR-007 评估结论
//   - OpenTUI 原生支持: CliRenderer.startSelection / updateSelection / getSelection / clearSelection
//   - OpenTUI 原生支持: Selection 类 (anchor/focus {x,y}, selectedRenderables, getSelectedText)
//   - OpenTUI 原生支持: CliRenderEvents.SELECTION 事件, MouseEvent (button/x/y/modifiers/scroll/isDragging)
//   - OpenTUI 原生支持: MouseButton enum (LEFT/MIDDLE/RIGHT/WHEEL_UP/WHEEL_DOWN), MouseParser
//   - 应用层职责: SelectionMode (char/word/line) 语义, drag-to-scroll 行为协调
//
// 来源:
//   - node_modules/@opentui/core/renderer.d.ts (CliRenderer 选择 API)
//   - node_modules/@opentui/core/lib/selection.d.ts (Selection 类)
//   - node_modules/@opentui/core/lib/parse.mouse.d.ts (MouseEvent / MouseParser)
//   - .reference/langcli/src/ink/selection.ts (word/line 边界扫描参考)
//   - .reference/langcli/src/ink/hooks/use-selection.ts (drag-to-scroll 接口参考)
//
// 注意:
//   - char 模式: 完全 OpenTUI 原生 (startSelection + updateSelection + getSelectedText)
//   - word/line 模式: 应用层辅助 — 记录模式, finish() 时基于 Selection.bounds 做边界裁剪
//     (OpenTUI 的 Selection 类未暴露 anchor setter, 无法在 startSelection 后调整 anchor;
//      完整的 word/line 拖拽扩展需 Task 20 在组件层接入 renderable.plainText 后实现)
//   - captureScrolledRows: 返回 [] — OpenTUI 内部管理 viewport 与 hit grid,
//     drag-to-scroll 时屏内容由 renderer 滚动维护, 应用层无需累积离屏行

import { Effect } from 'effect';
import type { CliRenderer, Selection, Renderable } from '@opentui/core';

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

export type SelectionMode = 'char' | 'word' | 'line';

export interface SelectionPosition {
  readonly row: number;
  readonly col: number;
}

export interface SelectionResult {
  readonly text: string;
  readonly startRow: number;
  readonly endRow: number;
}

export interface MouseSelection {
  /** 开始一次选择 (记录模式 + 调用 renderer.startSelection) */
  readonly start: (mode: SelectionMode) => void;
  /** 更新焦点位置 (拖拽中) */
  readonly update: (position: SelectionPosition) => void;
  /** 完成选择, 返回选中文本 + 行范围 */
  readonly finish: () => Effect.Effect<SelectionResult>;
  /** drag-to-scroll 时捕获离屏行 (OpenTUI 内部管理 viewport, 应用层返回 []) */
  readonly captureScrolledRows: () => Effect.Effect<readonly string[]>;
  /** 当前是否有活跃选择 */
  readonly hasSelection: () => boolean;
  /** 清除选择 */
  readonly clear: () => void;
}

// ---------------------------------------------------------------------------
// word/line 边界扫描 (应用层辅助, 参考 langcli selection.ts charClass)
// ---------------------------------------------------------------------------

// Unicode-aware word character matcher: letters (any script), digits, and
// the punctuation set iTerm2 treats as word-part by default.
// 匹配 langcli 的 WORD_CHAR 正则, 保证 `/usr/bin/bash` `~/.claude/config.json` 全选
const WORD_CHAR = /[\p{L}\p{N}_/.\-+~\\]/u;

function charClass(c: string): 0 | 1 | 2 {
  if (c === ' ' || c === '') return 0;
  if (WORD_CHAR.test(c)) return 1;
  return 2;
}

/**
 * 在行文本中找到 (col) 所在同类字符 run 的边界 [lo, hi]。
 * 参考 langcli selection.ts wordBoundsAt (无 Screen 依赖的纯函数版)。
 */
function wordBoundsInLine(line: string, col: number): { lo: number; hi: number } {
  if (col < 0 || col >= line.length) return { lo: col, hi: col };
  const cls = charClass(line[col]!);
  if (cls === 0) {
    // 空白格: 选择空白 run
    let lo = col;
    while (lo > 0 && charClass(line[lo - 1]!) === 0) lo--;
    let hi = col;
    while (hi < line.length - 1 && charClass(line[hi + 1]!) === 0) hi++;
    return { lo, hi };
  }
  let lo = col;
  while (lo > 0 && charClass(line[lo - 1]!) === cls) lo--;
  let hi = col;
  while (hi < line.length - 1 && charClass(line[hi + 1]!) === cls) hi++;
  return { lo, hi };
}

// ---------------------------------------------------------------------------
// 工厂函数
// ---------------------------------------------------------------------------

/**
 * 创建 MouseSelection。
 *
 * 不持有 Scope 资源 (无 finalizer) — 选择状态由 OpenTUI renderer 内部维护,
 * 调用方主动调用 clear() 或在 renderer.destroy() 时自动清理。
 */
export function makeMouseSelection(opts: { renderer: CliRenderer }): Effect.Effect<MouseSelection> {
  return Effect.sync(() => {
    const renderer = opts.renderer;
    let currentMode: SelectionMode = 'char';

    // 从 Selection 提取 SelectionResult (应用 word/line 边界裁剪)
    const extractResult = (sel: Selection | null): SelectionResult => {
      if (!sel) return { text: '', startRow: 0, endRow: 0 };
      const bounds = sel.bounds;
      const rawText = sel.getSelectedText();
      if (currentMode === 'char' || !rawText) {
        return {
          text: rawText,
          startRow: bounds.y,
          endRow: bounds.y + bounds.height - 1,
        };
      }
      // word/line 模式: 基于首行做边界裁剪
      // (完整实现需 renderable.plainText, Task 20 在组件层补齐)
      const lines = rawText.split('\n');
      const firstLine = lines[0] ?? '';
      const anchorCol = sel.anchor.x;
      if (currentMode === 'word') {
        const wb = wordBoundsInLine(firstLine, Math.min(anchorCol, firstLine.length - 1));
        lines[0] = firstLine.slice(wb.lo, wb.hi + 1);
      } else if (currentMode === 'line') {
        // line 模式: 保留整行 (不裁剪)
      }
      return {
        text: lines.join('\n'),
        startRow: bounds.y,
        endRow: bounds.y + bounds.height - 1,
      };
    };

    const manager: MouseSelection = {
      start: (mode) => {
        currentMode = mode;
        // char 模式: 直接走 OpenTUI startSelection 由 mouse-down 事件触发
        // word/line 模式: 记录模式, 等 finish() 时裁剪
        // 实际的 startSelection 由 OpenTUI 内部 mouse-down handler 调用,
        // 此处仅做模式记录, 避免重复触发 (renderer.startSelection 需要 renderable 参数)
      },

      update: (position) => {
        // OpenTUI updateSelection 由内部 mouse-move handler 调用;
        // 此处暴露给应用层主动驱动 (如键盘 shift+arrow 扩展)
        const sel = renderer.getSelection();
        if (!sel) return;
        // focus 由 renderer.updateSelection 内部设置 (需 currentRenderable 参数)
        // 应用层无 renderable 引用时, 直接操作 Selection.focus (setter 暴露)
        try {
          (sel as { focus: { x: number; y: number } }).focus = {
            x: position.col,
            y: position.row,
          };
        } catch {
          // Selection 可能已被清除
        }
      },

      finish: () =>
        Effect.sync(() => {
          const sel = renderer.getSelection();
          const result = extractResult(sel);
          // finish 不清除选择 (与 langcli 一致, 保留高亮供复制)
          return result;
        }),

      captureScrolledRows: () =>
        Effect.sync(() => {
          // OpenTUI renderer 内部管理 viewport + hit grid:
          // drag-to-scroll 时屏内容由 renderer 滚动维护, 选区跨屏由 Selection.selectedRenderables 跟踪
          // 应用层无需累积离屏行 (与 langcli 自实现 Ink 的 captureScrolledRows 语义不同)
          // 返回 [] 表示无离屏行需要捕获
          return [] as readonly string[];
        }),

      hasSelection: () => renderer.hasSelection,

      clear: () => {
        renderer.clearSelection();
        currentMode = 'char';
      },
    };

    return manager;
  });
}

// ---------------------------------------------------------------------------
// 辅助: 从 Renderable 提取文本 (供 word/line 完整实现使用, Task 20 集成时调用)
// ---------------------------------------------------------------------------

/**
 * 尝试从 Renderable 提取纯文本。OpenTUI 的 TextRenderable / EditBufferRenderable
 * 暴露 plainText getter; 其他类型返回空字符串。
 *
 * Task 20 集成时, word/line 模式的完整边界扫描可调用此函数获取 renderable 文本。
 */
export function tryGetRenderableText(renderable: Renderable): string {
  const r = renderable as unknown as { plainText?: string; text?: string };
  if (typeof r.plainText === 'string') return r.plainText;
  if (typeof r.text === 'string') return r.text;
  return '';
}
