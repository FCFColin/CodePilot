// ime-cursor.ts — IME 光标定位 + preedit 文本叠加 (Task 19.4)
//
// ⚠️ 这是 7 个模块中**唯一需要应用层自实现**的模块 (ADR-007 评估结论)
//
// 设计依据: ADR-007 评估结论
//   - OpenTUI 原生支持: CliRenderer.setCursorPosition(x, y, visible?) — 光标定位
//   - OpenTUI 原生支持: TerminalCapabilities.explicit_cursor_positioning — 能力检测
//   - OpenTUI 未提供: IME 组合状态 (preedit / composition) 专用协议
//   - 应用层自实现: 在 EditBufferRenderable 上叠加虚拟 preedit 文本
//
// 来源:
//   - node_modules/@opentui/core/renderer.d.ts (setCursorPosition)
//   - node_modules/@opentui/core/renderables/EditBufferRenderable.d.ts (insertText/deleteSelection/cursorOffset)
//   - .reference/langcli/src/ink/components/CursorDeclarationContext.ts (CursorDeclaration 模式参考)
//   - .reference/langcli/src/ink/hooks/use-declared-cursor.ts (useDeclaredCursor 模式参考)
//
// 实现策略 (参考 langcli CursorDeclarationContext + useDeclaredCursor):
//   1. useDeclaredCursor(): 声明当前光标位置 → 调用 renderer.setCursorPosition 把终端物理光标
//      停在输入框 caret 处, 让终端原生 IME (若有) 在正确位置渲染 preedit
//   2. setPreedit(text, cursorPos): 在 EditBufferRenderable 的 cursorOffset 处插入 preedit 文本,
//      形成"虚拟预编辑层"; 终端物理光标仍停在 preedit 起始位置 (由 useDeclaredCursor 声明)
//   3. clearPreedit(): 删除之前插入的 preedit 文本, 恢复 buffer 原状
//   4. commitPreedit(finalText): 清除 preedit 后插入最终文本 (完成 IME 组合)
//
// 不修改终端协议: IME 协议在终端层无标准化支持, 所有 TUI 应用都是应用层模拟
//
// SolidJS Context: createContext + useContext 提供 ImeCursorManager 给组件树

import { Effect } from 'effect';
import { createContext, useContext } from 'solid-js';
import type { CliRenderer, EditBufferRenderable } from '@opentui/core';

// ---------------------------------------------------------------------------
// ImeCursorManager 接口
// ---------------------------------------------------------------------------

export interface ImeCursorManager {
  /** 声明当前光标位置 (调用 renderer.setCursorPosition 把终端物理光标停在 caret) */
  readonly useDeclaredCursor: (position: {
    readonly x: number;
    readonly y: number;
    readonly visible?: boolean;
  }) => void;
  /** 设置 preedit 文本 (在 cursorOffset 处插入, 记录范围供 clearPreedit 删除) */
  readonly setPreedit: (text: string, cursorPos: number) => Effect.Effect<void>;
  /** 清除 preedit 文本 (删除之前插入的范围, 恢复 buffer 原状) */
  readonly clearPreedit: () => Effect.Effect<void>;
  /** 提交最终文本 (清除 preedit 后插入 finalText, 完成 IME 组合) */
  readonly commitPreedit: (finalText: string) => Effect.Effect<void>;
  /** 当前是否有活跃的 preedit */
  readonly isPreeditActive: () => boolean;
}

// ---------------------------------------------------------------------------
// SolidJS Context (提供 ImeCursorManager 给组件树)
// ---------------------------------------------------------------------------

export const ImeCursorContext = createContext<ImeCursorManager>();

/**
 * 在 SolidJS 组件中获取 ImeCursorManager。
 * 必须在 ImeCursorContext.Provider 内部调用。
 */
export function useImeCursor(): ImeCursorManager | undefined {
  return useContext(ImeCursorContext);
}

// ---------------------------------------------------------------------------
// 工厂函数
// ---------------------------------------------------------------------------

/**
 * 创建 ImeCursorManager。
 *
 * 参数:
 *   - renderer: 提供 setCursorPosition (声明终端物理光标位置)
 *   - renderable: EditBufferRenderable (Textarea 等), 提供 insertText/deleteSelection/cursorOffset
 *
 * 不持有 Scope 资源 — preedit 状态由调用方主动 clear/commit;
 * 若调用方未 commit 就销毁, 残留 preedit 文本会留在 buffer 中 (与原生 IME 行为一致)。
 */
export function makeImeCursorManager(opts: {
  renderer: CliRenderer;
  renderable: EditBufferRenderable;
}): Effect.Effect<ImeCursorManager> {
  return Effect.sync(() => {
    const renderer = opts.renderer;
    const renderable = opts.renderable;

    // preedit 状态
    let preeditActive = false;
    let preeditStartOffset = 0;
    let preeditLength = 0;

    // 内部: 删除当前 preedit 范围 (不清除状态)
    const deletePreeditRange = () => {
      if (!preeditActive || preeditLength === 0) return;
      try {
        // EditBufferRenderable.setSelection(start, end) + deleteSelection()
        // start/end 是字符 offset
        renderable.setSelection(preeditStartOffset, preeditStartOffset + preeditLength);
        renderable.deleteSelection();
      } catch {
        // buffer 可能已被外部清空, 静默失败
      }
    };

    const manager: ImeCursorManager = {
      useDeclaredCursor: (position) => {
        // 把终端物理光标停在 (x, y) — 让终端原生 IME (若有) 在正确位置渲染 preedit
        // 同时让屏幕阅读器/放大镜跟随光标 (无障碍辅助)
        try {
          renderer.setCursorPosition(position.x, position.y, position.visible ?? true);
        } catch {
          // renderer 可能已销毁
        }
      },

      setPreedit: (text, cursorPos) =>
        Effect.sync(() => {
          // 若已有活跃 preedit, 先清除旧文本
          if (preeditActive) {
            deletePreeditRange();
          }
          // 记录新 preedit 起始位置 (当前 cursor offset)
          preeditStartOffset = renderable.cursorOffset;
          preeditLength = text.length;
          preeditActive = true;
          // 插入 preedit 文本 (insertText 会推进 cursor)
          if (text.length > 0) {
            renderable.insertText(text);
          }
          // 把 cursor 移到 preedit 内的 cursorPos 位置 (模拟 IME caret 在 preedit 中移动)
          // cursorPos 是相对于 preedit 起始的偏移
          try {
            const targetOffset = preeditStartOffset + Math.max(0, Math.min(cursorPos, text.length));
            renderable.cursorOffset = targetOffset;
          } catch {
            // cursorOffset setter 可能受限
          }
        }),

      clearPreedit: () =>
        Effect.sync(() => {
          if (!preeditActive) return;
          deletePreeditRange();
          // 恢复 cursor 到 preedit 起始位置
          try {
            renderable.cursorOffset = preeditStartOffset;
          } catch {
            // 静默失败
          }
          preeditActive = false;
          preeditLength = 0;
          preeditStartOffset = 0;
        }),

      commitPreedit: (finalText) =>
        Effect.gen(function* () {
          // 清除 preedit 文本 (但不清除状态标志, 由 clearPreedit 重置)
          if (preeditActive) {
            deletePreeditRange();
            try {
              renderable.cursorOffset = preeditStartOffset;
            } catch {
              // 静默失败
            }
          }
          // 插入最终文本 (完成 IME 组合)
          if (finalText.length > 0) {
            renderable.insertText(finalText);
          }
          // 重置 preedit 状态
          preeditActive = false;
          preeditLength = 0;
          preeditStartOffset = 0;
        }),

      isPreeditActive: () => preeditActive,
    };

    return manager;
  });
}
