/**
 * 图像格式与大小校验（纯函数，无 IO）。
 *
 * 提取自 langcli `utils/imageValidation.ts` 的核心校验逻辑，
 * 改造为 Effect-TS 风格的 Schema.TaggedError，便于在 Effect 流中抛出。
 *
 * 设计：
 * - 通过 magic bytes 检测真实格式（不信任文件扩展名）
 * - 大小限制基于 base64 编码后长度（API 限制）
 * - 提供 ImageSizeError / ImageFormatError 两种错误
 */

import type { ImageMediaType, ImageExtension } from "./types"

// ============================================================================
// 错误类型（plain class，避免在 shared 包引入 effect 依赖）
// ============================================================================

/** 图像大小超过 API 限制。 */
export class ImageSizeError extends Error {
  constructor(
    public readonly oversizedSize: number,
    public readonly maxSize: number,
    message?: string,
  ) {
    super(
      message ??
        `Image base64 size (${formatFileSize(oversizedSize)}) exceeds API limit (${formatFileSize(maxSize)}).`,
    )
    this.name = "ImageSizeError"
  }
}

/** 图像格式不被支持。 */
export class ImageFormatError extends Error {
  constructor(
    public readonly detectedFormat: string,
    message?: string,
  ) {
    super(message ?? `Unsupported image format: ${detectedFormat}`)
    this.name = "ImageFormatError"
  }
}

// ============================================================================
// Magic bytes 检测
// ============================================================================

/**
 * 通过 magic bytes 检测图像真实格式。
 *
 * PNG:   89 50 4E 47
 * JPEG:  FF D8 FF
 * GIF:   47 49 46 38 (GIF8)
 * WebP:  52 49 46 46 .... 57 45 42 50 (RIFF....WEBP)
 *
 * @param buffer 图像字节
 * @returns 检测到的媒体类型，未知返回 null
 */
export function detectImageFormatFromBuffer(buffer: Buffer): ImageMediaType | null {
  if (buffer.length < 4) return null

  // PNG: \x89PNG
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "image/png"
  }

  // JPEG: \xFF\xD8\xFF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg"
  }

  // GIF: GIF8
  if (
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38
  ) {
    return "image/gif"
  }

  // WebP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer.length >= 12 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return "image/webp"
  }

  return null
}

/**
 * 通过 base64 字符串检测图像格式。
 *
 * 先解码为 Buffer，再调用 detectImageFormatFromBuffer。
 * 解码失败或格式未知时返回 null（不抛错，让上层决定如何处理）。
 */
export function detectImageFormatFromBase64(base64Data: string): ImageMediaType | null {
  try {
    const buffer = Buffer.from(base64Data, "base64")
    return detectImageFormatFromBuffer(buffer)
  } catch {
    return null
  }
}

// ============================================================================
// 扩展名 <-> 媒体类型映射
// ============================================================================

const EXT_TO_MEDIA: Record<ImageExtension, ImageMediaType> = {
  png: "image/png",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
}

const MEDIA_TO_EXT: Partial<Record<ImageMediaType, ImageExtension>> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/gif": "gif",
  "image/webp": "webp",
}

/** 扩展名 → 媒体类型（未知扩展名返回 null）。 */
export function extToMediaType(ext: string): ImageMediaType | null {
  const normalized = ext.toLowerCase().replace(/^\./, "") as ImageExtension
  return EXT_TO_MEDIA[normalized] ?? null
}

/** 媒体类型 → 扩展名（不含点前缀）。 */
export function mediaTypeToExt(mediaType: string): string | null {
  return MEDIA_TO_EXT[mediaType as ImageMediaType] ?? null
}

// ============================================================================
// 路径检测（提取自 langcli IMAGE_EXTENSION_REGEX / isImageFilePath）
// ============================================================================

/**
 * 匹配受支持图像扩展名的正则。
 * 与 langcli 保持一致：png / jpe?g / gif / webp（大小写不敏感）。
 */
export const IMAGE_EXTENSION_REGEX = /\.(png|jpe?g|gif|webp)$/i

/** 去除字符串首尾成对的单/双引号。 */
function removeOuterQuotes(text: string): string {
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    return text.slice(1, -1)
  }
  return text
}

/**
 * 判断文本是否是受支持的图像文件路径。
 *
 * 仅做扩展名匹配，不验证文件是否存在。Windows 路径中的反斜杠被视为路径分隔符，
 * 非 Windows 上的 shell escape 反斜杠会被剥离（对齐 langcli 行为）。
 */
export function isImageFilePath(text: string): boolean {
  return asImageFilePath(text) !== null
}

/**
 * 清理并归一化可能的图像路径文本。
 *
 * 返回 null 表示文本不像受支持的图像路径。
 */
export function asImageFilePath(text: string): string | null {
  const cleaned = removeOuterQuotes(text.trim())
  // 不做 shell escape 反斜杠剥离（仅 Windows 上有意义；本函数用于跨平台校验，
  // 调用方应在传入前完成 shell 处理），保持纯函数简洁。
  return IMAGE_EXTENSION_REGEX.test(cleaned) ? cleaned : null
}

// ============================================================================
// 大小校验
// ============================================================================

/**
 * 校验 base64 字符串长度是否在 API 限制内。
 *
 * API 限制基于 base64 编码后的字符串长度（而非解码后的字节数）。
 *
 * @throws ImageSizeError 当 base64 长度超过 maxSize 时
 */
export function validateBase64Size(base64: string, maxSize: number = 5 * 1024 * 1024): void {
  if (base64.length > maxSize) {
    throw new ImageSizeError(base64.length, maxSize)
  }
}

/**
 * 校验原始 buffer 大小是否在限制内（用于粘贴前的初步过滤）。
 *
 * @throws ImageSizeError 当 buffer.length 超过 maxSize 时
 */
export function validateBufferSize(buffer: Buffer, maxSize: number = 5 * 1024 * 1024): void {
  if (buffer.length > maxSize) {
    throw new ImageSizeError(buffer.length, maxSize)
  }
}

/**
 * 校验 buffer 是否为受支持的图像格式。
 *
 * @throws ImageFormatError 当 magic bytes 不匹配任何受支持格式时
 */
export function validateImageFormat(buffer: Buffer): ImageMediaType {
  const detected = detectImageFormatFromBuffer(buffer)
  if (detected === null) {
    throw new ImageFormatError(formatHexHeader(buffer))
  }
  return detected
}

/** 读取 buffer 前 8 字节的十六进制表示（用于错误信息）。 */
function formatHexHeader(buffer: Buffer): string {
  const len = Math.min(buffer.length, 8)
  const bytes: string[] = []
  for (let i = 0; i < len; i++) {
    bytes.push(buffer[i].toString(16).padStart(2, "0"))
  }
  return bytes.join(" ")
}

// ============================================================================
// 工具函数
// ============================================================================

/** 格式化字节数为人类可读字符串（如 "1.5 MB"）。 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}
