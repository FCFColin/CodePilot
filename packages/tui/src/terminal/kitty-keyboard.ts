// kitty-keyboard.ts — Kitty keyboard 协议 + bracketed paste (Task 19.5)
//
// 设计依据: ADR-007 评估结论
//   - OpenTUI 原生支持: CliRenderer.enableKittyKeyboard(flags?) / disableKittyKeyboard()
//   - OpenTUI 原生支持: KittyKeyboardOptions (disambiguate/alternateKeys/events/allKeysAsEscapes/reportText)
//   - OpenTUI 原生支持: parseKeypress(s, { useKittyKeyboard: true }) — Kitty 协议解析 (公开 API)
//   - OpenTUI 原生支持: KeyEvent 类 (source: "raw" | "kitty", 区分来源)
//   - OpenTUI 原生支持: PasteEvent 类 (bytes: Uint8Array, metadata?: PasteMetadata)
//   - OpenTUI 原生支持: decodePasteBytes(bytes) / stripAnsiSequences(text)
//   - OpenTUI 原生支持: ANSI.bracketedPasteStart / bracketedPasteEnd 控制序列常量
//   - OpenTUI 原生支持: TerminalCapabilities.kitty_keyboard / bracketed_paste 能力检测
//   - modifyOtherKeys 是 xterm 旧协议, Kitty 协议是其现代超集, 无需单独实现
//
// 来源:
//   - node_modules/@opentui/core/renderer.d.ts (CliRenderer.enableKittyKeyboard / KittyKeyboardOptions)
//   - node_modules/@opentui/core/lib/KeyHandler.d.ts (KeyEvent / PasteEvent / KeyHandler)
//   - node_modules/@opentui/core/lib/paste.d.ts (decodePasteBytes / PasteMetadata)
//   - node_modules/@opentui/core/lib/parse.keypress.d.ts (parseKeypress + ParseKeypressOptions)
//   - node_modules/@opentui/core/ansi.d.ts (ANSI.bracketedPasteStart / End)
//
// 注意:
//   - parseKittyKeyboard(sequence) 函数在 lib/parse.keypress-kitty.d.ts 中声明,
//     但未从包根 re-export (lib/index.d.ts 未导出该模块)。
//     应用层使用公开 API parseKeypress(s, { useKittyKeyboard: true }) 替代, 功能等价。
//   - enable/disable 用 Effect.scoped + Effect.addFinalizer 自动管理生命周期

import { Buffer } from 'node:buffer';
import { Effect, Scope } from 'effect';
import type { CliRenderer, KittyKeyboardOptions, ParsedKey } from '@opentui/core';
import { parseKeypress, decodePasteBytes, KeyEvent, PasteEvent } from '@opentui/core';

// ANSI 常量 (ANSI 对象未从 @opentui/core 包根 re-export, 使用标准 ECMA-48 硬编码)
// 来源: node_modules/@opentui/core/ansi.d.ts (ANSI.bracketedPasteStart / End)
//   - bracketedPasteStart = "\x1b[200~" (xterm bracketed paste 开始标记)
//   - bracketedPasteEnd = "\x1b[201~" (xterm bracketed paste 结束标记)
const BRACKETED_PASTE_START = '\x1b[200~';
const BRACKETED_PASTE_END = '\x1b[201~';

// ---------------------------------------------------------------------------
// KittyKeyboardManager 接口
// ---------------------------------------------------------------------------

export interface KittyKeyboardManager {
  /** 启用 Kitty keyboard 协议 (注册 finalizer: scope 退出时自动 disable) */
  readonly enable: (options?: KittyKeyboardOptions) => Effect.Effect<void, never, Scope.Scope>;
  /** 禁用 Kitty keyboard 协议 (手动控制; scope 退出时也会自动调用) */
  readonly disable: () => Effect.Effect<void>;
  /** 解析按键字节为 KeyEvent 数组 (Kitty 协议解析) */
  readonly parseKeyEvent: (bytes: Uint8Array) => readonly KeyEvent[];
  /** 判断事件是否为 bracketed paste 事件 */
  readonly isBracketedPaste: (event: unknown) => event is PasteEvent;
  /** 解码 bracketed paste 字节为字符串 */
  readonly decodePasteBytes: (bytes: Uint8Array) => string;
  /** bracketed paste 起始标记 (ANSI \x1b[200~) */
  readonly bracketedPasteStart: string;
  /** bracketed paste 结束标记 (ANSI \x1b[201~) */
  readonly bracketedPasteEnd: string;
  /** 当前是否已启用 Kitty keyboard */
  readonly isEnabled: () => boolean;
}

// ---------------------------------------------------------------------------
// 工厂函数
// ---------------------------------------------------------------------------

/**
 * 创建 KittyKeyboardManager。
 *
 * 长生命资源（kitty keyboard 协议声明）由返回 Effect 的 Scope 管理:
 * enable() 注册 finalizer, scope 退出时自动 disableKittyKeyboard()。
 *
 * 注意: render.ts 已默认 useKittyKeyboard: {} 启用 disambiguate + alternateKeys;
 * 此模块用于需要运行时动态启用/禁用 kitty keyboard 的场景 (如降级到 raw 模式)。
 */
export function makeKittyKeyboardManager(opts: {
  renderer: CliRenderer;
}): Effect.Effect<KittyKeyboardManager, never, Scope.Scope> {
  return Effect.gen(function* () {
    const renderer = opts.renderer;
    let enabled = false;

    const manager: KittyKeyboardManager = {
      enable: (options) =>
        Effect.gen(function* () {
          // 启用 kitty keyboard
          // render.ts 默认 useKittyKeyboard: {} 已启用; 此处用于运行时重新启用 (如降级后恢复)
          renderer.enableKittyKeyboard();
          enabled = true;
          // 注册 finalizer: scope 退出时自动 disable
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              try {
                renderer.disableKittyKeyboard();
              } catch {
                // renderer 可能已销毁
              }
              enabled = false;
            }),
          );
          // options 仅供未来扩展 (当前 OpenTUI enableKittyKeyboard 不接受 options 对象,
          // 只接受 flags number; options 在 render.ts 创建时已通过 useKittyKeyboard 传入)
          void options;
        }),

      disable: () =>
        Effect.sync(() => {
          try {
            renderer.disableKittyKeyboard();
          } catch {
            // 静默失败
          }
          enabled = false;
        }),

      parseKeyEvent: (bytes) => {
        // 将字节转为字符串序列
        const sequence = Buffer.from(bytes).toString('utf8');
        if (!sequence) return [];
        // 使用公开 API parseKeypress 配合 useKittyKeyboard: true 解析 Kitty 协议
        // (parseKittyKeyboard 未从包根 re-export, parseKeypress 是功能等价的公开 API)
        const parsed: ParsedKey | null = parseKeypress(sequence, { useKittyKeyboard: true });
        if (!parsed) return [];
        // 包装为 KeyEvent (KeyEvent 构造器接收 ParsedKey)
        return [new KeyEvent(parsed)];
      },

      isBracketedPaste: (event): event is PasteEvent => {
        // PasteEvent 是 OpenTUI 导出的 class, 用 instanceof 检查
        return event instanceof PasteEvent;
      },

      decodePasteBytes: (bytes) => decodePasteBytes(bytes),

      bracketedPasteStart: BRACKETED_PASTE_START,
      bracketedPasteEnd: BRACKETED_PASTE_END,

      isEnabled: () => enabled,
    };

    return manager;
  });
}
