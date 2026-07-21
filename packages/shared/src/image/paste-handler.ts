/**
 * PasteHandler 共享接口与常量。
 *
 * TUI 与 Desktop 的 usePasteHandler 都实现此接口，便于两端组件互换。
 * 接口定义放在 shared 包，避免 desktop → tui 的反向依赖。
 *
 * Task 4.3: 扩展 `createPasteHandlerBase` 工厂，封装通用 state 管理
 * （images / isCapturing / error / count / removeImage / clear / consume / onCleanup）。
 * 平台特定的 captureFromClipboard / checkClipboard 通过 options 注入。
 */

import { createSignal, onCleanup } from 'solid-js';
import type { ImageMediaType, ReadyImage } from './types';

// ============================================================================
// 默认限制
// ============================================================================

/** 单次会话最大图像数量（避免上下文爆炸）。 */
export const MAX_PASTED_IMAGES = 5;

// ============================================================================
// PasteHandler 接口
// ============================================================================

/**
 * 图像粘贴处理器接口（TUI + Desktop 共用）。
 *
 * 实现方负责：
 * - TUI：在 usePasteHandler 中用 shared/image/clipboard 主动读取系统剪贴板
 * - Desktop：在 usePasteHandler 中监听 DOM paste 事件 + navigator.clipboard.read()
 *
 * 调用方（InputBar / ChatPanel）通过此接口访问已捕获图像，并在提交时调用 consume()
 * 取出图像列表（同时清空内部状态）。
 */
export interface PasteHandler {
  /** 已捕获的图像列表（响应式，调用方应缓存为 const）。 */
  readonly images: () => ReadonlyArray<ReadyImage>;
  /** 当前是否正在从剪贴板读取（响应式）。 */
  readonly isCapturing: () => boolean;
  /** 上次错误信息（响应式，null 表示无错误）。 */
  readonly error: () => string | null;
  /** 已捕获的图像数量。 */
  readonly count: () => number;

  /**
   * 从剪贴板捕获一张图像并追加到 images 列表。
   *
   * 剪贴板无图像时静默返回（不报错）。
   * 失败时设置 error() 并返回 false。
   *
   * @returns 是否成功捕获（true = 新增图像，false = 无图像或失败）
   */
  readonly captureFromClipboard: () => Promise<boolean>;

  /** 异步检测剪贴板是否含图像（用于显示提示）。 */
  readonly checkClipboard: () => Promise<boolean>;

  /** 移除指定索引的图像。 */
  readonly removeImage: (index: number) => void;

  /** 清空所有已捕获图像。 */
  readonly clear: () => void;

  /** 把当前图像列表转为 LLMRequest.images 格式（consumed 后自动 clear）。 */
  readonly consume: () => ReadonlyArray<{ data: string; mediaType: string }>;
}

// ============================================================================
// 辅助函数（纯函数，TUI + Desktop 共用）
// ============================================================================

/**
 * 格式化图像为简短显示字符串（如 "image/png 1.2MB 800x600"）。
 *
 * 用于在 InputBar 显示已捕获图像的预览信息。
 */
export function formatImagePreview(img: ReadyImage): string {
  // base64 长度近似原始字节数（× 3/4）
  const approxBytes = Math.floor((img.data.length * 3) / 4);
  const sizeStr = formatBytes(approxBytes);
  const dims = img.dimensions;
  const dimStr =
    dims?.displayWidth && dims?.displayHeight ? ` ${dims.displayWidth}x${dims.displayHeight}` : '';
  return `${img.mediaType} ${sizeStr}${dimStr}`;
}

/** 格式化字节数为人类可读字符串。 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 推断 mediaType 是否支持 vision（用于 UI 显示提示）。 */
export function isVisionCapableMediaType(mediaType: ImageMediaType): boolean {
  return (
    mediaType === 'image/png' ||
    mediaType === 'image/jpeg' ||
    mediaType === 'image/gif' ||
    mediaType === 'image/webp'
  );
}

// ============================================================================
// createPasteHandlerBase 工厂（Task 4.3）
// ============================================================================

/**
 * 平台特定捕获逻辑的上下文（注入到 options.captureFromClipboard）。
 *
 * 实现方在 captureFromClipboard 中通过此 ctx 操作通用 state，
 * 无需关心 isCapturing / MAX_PASTED_IMAGES 检查（已由工厂处理）。
 */
export interface PasteHandlerContext {
  /** 当前已捕获图像数量。 */
  readonly currentCount: () => number;
  /** 是否已达最大图像数量上限。 */
  readonly hasReachedMax: () => boolean;
  /** 最大图像数量（MAX_PASTED_IMAGES）。 */
  readonly maxImages: number;
  /** 追加一张图像（自动检查上限，返回是否成功追加）。 */
  readonly addImage: (img: ReadyImage) => boolean;
  /** 追加多张图像（自动检查上限，返回实际追加数量）。 */
  readonly addImages: (imgs: readonly ReadyImage[]) => number;
  /** 设置错误信息（null 表示清除）。 */
  readonly setError: (msg: string | null) => void;
}

/**
 * createPasteHandlerBase 的配置项。
 *
 * TUI 与 Desktop 各自实现 captureFromClipboard / checkClipboard 注入。
 */
export interface PasteHandlerBaseOptions {
  /**
   * 平台特定的剪贴板捕获实现。
   *
   * 工厂已处理：
   * - isCapturing 防重入
   * - MAX_PASTED_IMAGES 入口上限检查
   * - setIsCapturing(true) / setError(null) 进入捕获态
   * - finally setIsCapturing(false)
   *
   * 实现方只需通过 ctx.addImage / ctx.addImages 追加图像，
   * 通过 ctx.setError 设置错误，返回是否成功捕获至少一张。
   */
  readonly captureFromClipboard: (ctx: PasteHandlerContext) => Promise<boolean>;
  /**
   * 平台特定的剪贴板检测实现（用于显示提示）。
   *
   * 工厂不包错误处理，实现方需自己 try/catch 返回 false。
   */
  readonly checkClipboard: () => Promise<boolean>;
}

/**
 * createPasteHandlerBase 的返回值 — PasteHandler 接口 + internal context。
 *
 * `internal` 字段供注入方在自身事件处理（如 Desktop 的 DOM paste 事件）中
 * 操作通用 state，但不应暴露给最终消费者（InputBar / ChatPanel）。
 */
export interface PasteHandlerBase extends PasteHandler {
  /** 通用 state 操作 context（供注入方在事件处理等场景使用）。 */
  readonly internal: PasteHandlerContext;
  /** 是否正在捕获（用于事件处理函数防重入，与 isCapturing() 等价）。 */
  readonly setIsCapturing: (v: boolean) => void;
}

/**
 * 创建通用的 PasteHandler state 管理 + 平台特定 capture/check 注入点。
 *
 * TUI/Desktop 的 usePasteHandler 应调用此工厂，注入自己的 capture/check 实现。
 *
 * 返回对象实现 PasteHandler 接口，并额外暴露 `internal` context + `setIsCapturing`，
 * 供注入方在自身事件处理（如 Desktop 的 DOM paste 事件）中操作通用 state。
 *
 * @example
 * ```ts
 * const handler = createPasteHandlerBase({
 *   captureFromClipboard: async (ctx) => {
 *     const ready = await getReadyImageFromClipboard();
 *     if (!ready) return false;
 *     return ctx.addImage(ready);
 *   },
 *   checkClipboard: async () => {
 *     try { return await hasImageInClipboard(); } catch { return false; }
 *   },
 * });
 * ```
 */
export function createPasteHandlerBase(options: PasteHandlerBaseOptions): PasteHandlerBase {
  const [images, setImages] = createSignal<ReadyImage[]>([]);
  const [isCapturing, setIsCapturing] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const ctx: PasteHandlerContext = {
    currentCount: () => images().length,
    hasReachedMax: () => images().length >= MAX_PASTED_IMAGES,
    maxImages: MAX_PASTED_IMAGES,
    addImage: (img) => {
      if (images().length >= MAX_PASTED_IMAGES) return false;
      setImages((prev) => [...prev, img]);
      return true;
    },
    addImages: (imgs) => {
      let added = 0;
      setImages((prev) => {
        const next = [...prev];
        for (const img of imgs) {
          if (next.length >= MAX_PASTED_IMAGES) break;
          next.push(img);
          added++;
        }
        return next;
      });
      return added;
    },
    setError,
  };

  const captureFromClipboard = async (): Promise<boolean> => {
    if (isCapturing()) return false; // 防重入
    if (images().length >= MAX_PASTED_IMAGES) {
      setError(`已达到最大图像数量限制 (${MAX_PASTED_IMAGES})`);
      return false;
    }
    setIsCapturing(true);
    setError(null);
    try {
      return await options.captureFromClipboard(ctx);
    } finally {
      setIsCapturing(false);
    }
  };

  const removeImage = (index: number): void => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  };

  const clear = (): void => {
    setImages([]);
    setError(null);
  };

  const consume = (): ReadonlyArray<{ data: string; mediaType: string }> => {
    const result = images().map((img) => ({
      data: img.data,
      mediaType: img.mediaType,
    }));
    clear();
    return result;
  };

  // 组件卸载时清空（防止内存泄漏）
  onCleanup(() => {
    setImages([]);
  });

  return {
    images,
    isCapturing,
    error,
    count: () => images().length,
    captureFromClipboard,
    checkClipboard: options.checkClipboard,
    removeImage,
    clear,
    consume,
    internal: ctx,
    setIsCapturing,
  };
}
