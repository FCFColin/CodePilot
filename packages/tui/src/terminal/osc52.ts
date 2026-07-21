// osc52.ts — OSC 52 剪贴板 (copy-on-select) (Task 19.3)
//
// 设计依据: ADR-007 评估结论
//   - OpenTUI 原生支持: CliRenderer.copyToClipboardOSC52(text, target?) / clearClipboardOSC52(target?)
//   - OpenTUI 原生支持: CliRenderer.isOsc52Supported()
//   - OpenTUI 原生支持: TerminalCapabilities.osc52 (boolean) + osc52_support ("unknown"|"supported"|"unsupported")
//   - OpenTUI 原生支持: ClipboardTarget enum (Clipboard/Primary/Select/Secondary)
//
// 来源:
//   - node_modules/@opentui/core/renderer.d.ts (CliRenderer.copyToClipboardOSC52)
//   - node_modules/@opentui/core/lib/clipboard.d.ts (ClipboardTarget enum)
//   - node_modules/@opentui/core/types.d.ts (TerminalCapabilities.osc52)
//
// copy-on-select: 选中后自动复制到剪贴板 (ClipboardTarget.Select 语义)
//   - 参考 langcli useCopyOnSelect 行为: 选择 finish 后立即写入 OSC 52 Select target

import { Effect } from 'effect';
import type { CliRenderer, ClipboardTarget } from '@opentui/core';

// ---------------------------------------------------------------------------
// Osc52Clipboard 接口
// ---------------------------------------------------------------------------

export interface Osc52Clipboard {
  /** 复制文本到系统剪贴板 (ClipboardTarget.Clipboard) */
  readonly copy: (text: string) => Effect.Effect<void>;
  /** copy-on-select: 选中后自动复制 (ClipboardTarget.Select) */
  readonly copyOnSelect: (selection: { readonly text: string }) => Effect.Effect<void>;
  /** 清空剪贴板 (可选 target, 默认 Clipboard) */
  readonly clear: (target?: ClipboardTarget) => Effect.Effect<void>;
  /** 是否支持 OSC 52 (优先查 capabilities.osc52, 回退 isOsc52Supported()) */
  readonly isSupported: () => boolean;
}

// ---------------------------------------------------------------------------
// 工厂函数
// ---------------------------------------------------------------------------

/**
 * 创建 Osc52Clipboard。
 *
 * 不持有 Scope 资源 — OSC 52 是无状态协议写入, 每次调用立即生效。
 */
export function makeOsc52Clipboard(opts: { renderer: CliRenderer }): Effect.Effect<Osc52Clipboard> {
  return Effect.sync(() => {
    const renderer = opts.renderer;

    const manager: Osc52Clipboard = {
      copy: (text) =>
        Effect.sync(() => {
          // ClipboardTarget.Clipboard = 0 (系统剪贴板)
          renderer.copyToClipboardOSC52(text, 0 as ClipboardTarget);
        }),

      copyOnSelect: (selection) =>
        Effect.sync(() => {
          // ClipboardTarget.Select = 2 (选区剪贴板, X11 PRIMARY 语义)
          // 在 macOS/Windows 上 Select target 通常与 Clipboard 等价
          renderer.copyToClipboardOSC52(selection.text, 2 as ClipboardTarget);
        }),

      clear: (target) =>
        Effect.sync(() => {
          renderer.clearClipboardOSC52(target ?? (0 as ClipboardTarget));
        }),

      isSupported: () => {
        // 优先用 capabilities.osc52 (能力检测阶段已查询)
        // 回退到 isOsc52Supported() (运行时主动探测)
        const caps = renderer.capabilities;
        if (caps) return Boolean(caps.osc52);
        try {
          return renderer.isOsc52Supported();
        } catch {
          return false;
        }
      },
    };

    return manager;
  });
}
