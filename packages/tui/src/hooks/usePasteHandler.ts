// hooks/usePasteHandler.ts — TUI 图像粘贴 hook
//
// 设计:
// - 终端无原生 paste 事件，用户通过快捷键（如 Ctrl+V / Ctrl+Shift+V）主动触发
// - 调用 @codepilot/shared/image 的跨平台剪贴板函数读取图像
// - 维护 SolidJS signal 暴露给 InputBar / ChatPanel，提交时一起发送给 AgentLoop
//
// Task 4.3: 改为 createPasteHandlerBase 薄包装 — 通用 state 管理在 shared，
// 此处仅注入 TUI 特定的 captureFromClipboard / checkClipboard 实现。
//
// 集成方式：
// ```tsx
// const paste = usePasteHandler()
// // 在 InputBar 的 keymap 中绑定快捷键到 paste.captureFromClipboard
// // 提交时把 paste.consume() 一起传给 onSubmit(text, images)
// ```

import {
  getReadyImageFromClipboard,
  hasImageInClipboard,
  IMAGE_MAX_FILE_SIZE,
  type ImageMediaType,
  type ReadyImage,
  formatImagePreview,
  isVisionCapableMediaType,
  MAX_PASTED_IMAGES,
  type PasteHandler,
  createPasteHandlerBase,
} from '@codepilot/shared/image';

// 重新导出，便于 TUI 内部组件从单一入口访问
export {
  formatImagePreview,
  isVisionCapableMediaType,
  MAX_PASTED_IMAGES,
  IMAGE_MAX_FILE_SIZE,
  type ImageMediaType,
  type ReadyImage,
  type PasteHandler,
};

// ============================================================================
// hook 实现（薄包装 — 注入 TUI 特定的 capture/check 逻辑）
// ============================================================================

/**
 * 创建 TUI 图像粘贴处理器。
 *
 * 不依赖任何 Provider，纯 SolidJS signal + shared/image 函数。
 * 可在 InputBar / ChatPanel / CommandPalette 等组件中使用。
 *
 * @example
 * ```tsx
 * import { usePasteHandler } from "../hooks/usePasteHandler"
 *
 * function InputBar(props) {
 *   const paste = usePasteHandler()
 *   // 绑定 Ctrl+V 到 paste.captureFromClipboard
 *   // 渲染 paste.images() 显示已捕获缩略图
 *   // 提交时：
 *   const handleSubmit = () => {
 *     const images = paste.consume()
 *     props.onSubmit?.(text, images)
 *   }
 * }
 * ```
 */
export function usePasteHandler(): PasteHandler {
  return createPasteHandlerBase({
    captureFromClipboard: async (ctx) => {
      try {
        const ready = await getReadyImageFromClipboard();
        if (!ready) {
          // 剪贴板无图像，静默返回
          return false;
        }
        return ctx.addImage(ready);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        ctx.setError(`图像捕获失败: ${msg}`);
        return false;
      }
    },
    checkClipboard: async () => {
      try {
        return await hasImageInClipboard();
      } catch {
        return false;
      }
    },
  });
}
