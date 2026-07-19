// hooks/usePasteHandler.ts — Desktop 图像粘贴 hook (DOM paste 事件)
//
// 设计:
// - 监听 document 的 paste 事件，捕获 clipboardData 中的图像文件
// - 用 FileReader.readAsDataURL 转 base64，再走 shared/image 校验与缩放
// - 维护 SolidJS signal 暴露给 InputBar / ChatPanel，提交时一起发送给 AgentLoop
//
// 与 TUI 路径的差异：
//   TUI 无 DOM paste 事件，靠快捷键主动调用系统剪贴板命令；
//   Desktop 在浏览器环境（Electron renderer），直接监听 paste 事件更自然。
//
// 集成方式：
// ```tsx
// const paste = usePasteHandler()
// // 在渲染中显示 paste.images() 缩略图
// // 提交时把 paste.consume() 一起传给 onSubmit(text, images)
// ```

import { createSignal, onCleanup, onMount } from "solid-js"
import {
  detectImageFormatFromBuffer,
  IMAGE_MAX_FILE_SIZE,
  maybeResizeImage,
  validateBufferSize,
  type ImageMediaType,
  type ReadyImage,
  MAX_PASTED_IMAGES,
  formatImagePreview,
  isVisionCapableMediaType,
  type PasteHandler,
} from "@codepilot/shared/image"

// ============================================================================
// hook 实现
// ============================================================================

/**
 * 创建 Desktop 图像粘贴处理器（监听 DOM paste 事件）。
 *
 * @param target 监听目标元素（默认 document，可传 input 元素限制范围）
 */
export function usePasteHandler(target?: HTMLElement | Document): PasteHandler {
  const [images, setImages] = createSignal<ReadyImage[]>([])
  const [isCapturing, setIsCapturing] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  /**
   * 处理单个 File（图像）→ ReadyImage。
   *
   * 流程：File → ArrayBuffer → Buffer → 校验大小 → 检测格式 → 校验 → 缩放 → base64
   */
  const fileToReadyImage = (file: File): Promise<ReadyImage> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        try {
          const arrayBuffer = reader.result
          if (!(arrayBuffer instanceof ArrayBuffer)) {
            reject(new Error("FileReader did not return ArrayBuffer"))
            return
          }
          const buffer = Buffer.from(arrayBuffer)

          // Step 1: 大小校验
          validateBufferSize(buffer, IMAGE_MAX_FILE_SIZE)

          // Step 2: 格式校验（File.type 可能不准，用 magic bytes 检测）
          const detected = detectImageFormatFromBuffer(buffer)
          if (!detected) {
            throw new Error(`Unsupported image format (file type: ${file.type})`)
          }

          // Step 3: 缩放
          const resized = maybeResizeImage(buffer)

          resolve({
            data: resized.buffer.toString("base64"),
            mediaType: resized.mediaType,
            dimensions: resized.dimensions,
          })
        } catch (e) {
          reject(e)
        }
      }
      reader.onerror = () => reject(reader.error ?? new Error("FileReader error"))
      reader.readAsArrayBuffer(file)
    })
  }

  /** 处理 paste 事件中的图像 items。 */
  const handlePasteEvent = async (e: ClipboardEvent): Promise<void> => {
    const clipboardData = e.clipboardData
    if (!clipboardData) return

    // 收集所有图像项
    const imageItems: DataTransferItem[] = []
    for (let i = 0; i < clipboardData.items.length; i++) {
      const item = clipboardData.items[i]
      if (item.kind === "file" && item.type.startsWith("image/")) {
        imageItems.push(item)
      }
    }
    if (imageItems.length === 0) return

    // 阻止默认行为（避免图像被作为文本路径插入输入框）
    e.preventDefault()
    e.stopPropagation()

    if (images().length + imageItems.length > MAX_PASTED_IMAGES) {
      setError(`已达到最大图像数量限制 (${MAX_PASTED_IMAGES})`)
      return
    }

    setIsCapturing(true)
    setError(null)
    try {
      const newImages: ReadyImage[] = []
      for (const item of imageItems) {
        const file = item.getAsFile()
        if (!file) continue
        if (images().length + newImages.length >= MAX_PASTED_IMAGES) {
          setError(`已达到最大图像数量限制 (${MAX_PASTED_IMAGES})`)
          break
        }
        try {
          const ready = await fileToReadyImage(file)
          newImages.push(ready)
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          setError(`图像 "${file.name}" 处理失败: ${msg}`)
        }
      }
      if (newImages.length > 0) {
        setImages((prev) => [...prev, ...newImages])
      }
    } finally {
      setIsCapturing(false)
    }
  }

  // 绑定 / 解绑 paste 事件
  onMount(() => {
    const el = target ?? document
    el.addEventListener("paste", handlePasteEvent as unknown as EventListener)
  })
  onCleanup(() => {
    const el = target ?? document
    el.removeEventListener("paste", handlePasteEvent as unknown as EventListener)
    setImages([])
  })

  const captureFromClipboard = async (): Promise<boolean> => {
    // Desktop 路径优先用 DOM paste 事件（用户已粘贴则自动捕获）。
    // 此函数作为手动触发入口，用 navigator.clipboard.read() 读取剪贴板图像。
    if (isCapturing()) return false
    if (images().length >= MAX_PASTED_IMAGES) {
      setError(`已达到最大图像数量限制 (${MAX_PASTED_IMAGES})`)
      return false
    }

    if (!navigator.clipboard || !navigator.clipboard.read) {
      setError("当前浏览器不支持 Clipboard API（请用 Ctrl+V 粘贴）")
      return false
    }

    setIsCapturing(true)
    setError(null)
    try {
      const items = await navigator.clipboard.read()
      let captured = 0
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith("image/"))
        if (!imageType) continue
        if (images().length + captured >= MAX_PASTED_IMAGES) {
          setError(`已达到最大图像数量限制 (${MAX_PASTED_IMAGES})`)
          break
        }
        const blob = await item.getType(imageType)
        const arrayBuffer = await blob.arrayBuffer()
        const buffer = Buffer.from(arrayBuffer)
        try {
          validateBufferSize(buffer, IMAGE_MAX_FILE_SIZE)
          const detected = detectImageFormatFromBuffer(buffer)
          if (!detected) continue
          const resized = maybeResizeImage(buffer)
          setImages((prev) => [
            ...prev,
            {
              data: resized.buffer.toString("base64"),
              mediaType: resized.mediaType,
              dimensions: resized.dimensions,
            },
          ])
          captured++
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          setError(`图像处理失败: ${msg}`)
        }
      }
      return captured > 0
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setError(`Clipboard API 读取失败: ${msg}`)
      return false
    } finally {
      setIsCapturing(false)
    }
  }

  const checkClipboard = async (): Promise<boolean> => {
    if (!navigator.clipboard || !navigator.clipboard.read) return false
    try {
      const items = await navigator.clipboard.read()
      return items.some((item) => item.types.some((t) => t.startsWith("image/")))
    } catch {
      return false
    }
  }

  const removeImage = (index: number): void => {
    setImages((prev) => prev.filter((_, i) => i !== index))
  }

  const clear = (): void => {
    setImages([])
    setError(null)
  }

  const consume = (): ReadonlyArray<{ data: string; mediaType: string }> => {
    const result = images().map((img) => ({
      data: img.data,
      mediaType: img.mediaType,
    }))
    clear()
    return result
  }

  return {
    images,
    isCapturing,
    error,
    count: () => images().length,
    captureFromClipboard,
    checkClipboard,
    removeImage,
    clear,
    consume,
  }
}

// ============================================================================
// 重新导出 shared/image 的公共 API（便于 desktop 内部从单一入口访问）
// ============================================================================

export {
  MAX_PASTED_IMAGES,
  IMAGE_MAX_FILE_SIZE as MAX_IMAGE_SIZE,
  formatImagePreview,
  isVisionCapableMediaType,
  type PasteHandler,
  type ImageMediaType,
  type ReadyImage,
}

/** Desktop 端可选：使用 Electron nativeImage 做更高质量缩放。
 *
 * 此函数仅在 Electron main process 上下文可用（通过 preload 暴露）。
 * 渲染器路径默认走 shared/image 的纯 TS 实现，无需 main 进程配合。
 *
 * 留作 future enhancement：若需要更高质量缩放，可以在 preload.ts 暴露
 * `window.api.resizeImage(buffer, maxW, maxH)`，使用 nativeImage.resize()。
 */
export interface NativeImageResizer {
  readonly resize: (
    buffer: Buffer,
    maxW: number,
    maxH: number,
  ) => Promise<Buffer>
}
