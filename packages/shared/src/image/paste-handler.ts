/**
 * PasteHandler 共享接口与常量。
 *
 * TUI 与 Desktop 的 usePasteHandler 都实现此接口，便于两端组件互换。
 * 接口定义放在 shared 包，避免 desktop → tui 的反向依赖。
 */

import type { ImageMediaType, ReadyImage } from "./types"

// ============================================================================
// 默认限制
// ============================================================================

/** 单次会话最大图像数量（避免上下文爆炸）。 */
export const MAX_PASTED_IMAGES = 5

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
  readonly images: () => ReadonlyArray<ReadyImage>
  /** 当前是否正在从剪贴板读取（响应式）。 */
  readonly isCapturing: () => boolean
  /** 上次错误信息（响应式，null 表示无错误）。 */
  readonly error: () => string | null
  /** 已捕获的图像数量。 */
  readonly count: () => number

  /**
   * 从剪贴板捕获一张图像并追加到 images 列表。
   *
   * 剪贴板无图像时静默返回（不报错）。
   * 失败时设置 error() 并返回 false。
   *
   * @returns 是否成功捕获（true = 新增图像，false = 无图像或失败）
   */
  readonly captureFromClipboard: () => Promise<boolean>

  /** 异步检测剪贴板是否含图像（用于显示提示）。 */
  readonly checkClipboard: () => Promise<boolean>

  /** 移除指定索引的图像。 */
  readonly removeImage: (index: number) => void

  /** 清空所有已捕获图像。 */
  readonly clear: () => void

  /** 把当前图像列表转为 LLMRequest.images 格式（consumed 后自动 clear）。 */
  readonly consume: () => ReadonlyArray<{ data: string; mediaType: string }>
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
  const approxBytes = Math.floor((img.data.length * 3) / 4)
  const sizeStr = formatBytes(approxBytes)
  const dims = img.dimensions
  const dimStr = dims?.displayWidth && dims?.displayHeight
    ? ` ${dims.displayWidth}x${dims.displayHeight}`
    : ""
  return `${img.mediaType} ${sizeStr}${dimStr}`
}

/** 格式化字节数为人类可读字符串。 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** 推断 mediaType 是否支持 vision（用于 UI 显示提示）。 */
export function isVisionCapableMediaType(mediaType: ImageMediaType): boolean {
  return (
    mediaType === "image/png" ||
    mediaType === "image/jpeg" ||
    mediaType === "image/gif" ||
    mediaType === "image/webp"
  )
}
