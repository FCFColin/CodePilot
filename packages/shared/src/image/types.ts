/**
 * 跨端共享的图像类型定义（TUI + Desktop + Core 共用）。
 *
 * 此文件不引入 effect / solid-js / electron 等运行时依赖，仅定义纯数据类型，
 * 供 TUI / Desktop / Core 三端在粘贴-校验-缩放-存储-发送全链路复用。
 *
 * 与 `@codepilot/llm` 的 `LLMRequest.images` 字段保持结构兼容：
 * base64 字符串 + mediaType（image/png | image/jpeg | image/gif | image/webp）。
 */

// ============================================================================
// 基础枚举
// ============================================================================

/** 支持的图像媒体类型（与 Anthropic / OpenAI vision API 一致）。 */
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/** 支持的图像扩展名（小写，用于路径匹配）。 */
export type ImageExtension = 'png' | 'jpeg' | 'jpg' | 'gif' | 'webp';

/** 全部受支持的扩展名列表（用于 IMAGE_EXTENSION_REGEX 构造）。 */
export const SUPPORTED_IMAGE_EXTENSIONS: ReadonlyArray<ImageExtension> = [
  'png',
  'jpeg',
  'jpg',
  'gif',
  'webp',
];

// ============================================================================
// 尺寸与限制常量（对齐 Anthropic 规范）
// ============================================================================

/**
 * Anthropic 规范：单边像素上限 1568。
 * 超过则按比例缩小到 1568 以内，避免 token 浪费。
 * @see https://docs.anthropic.com/en/docs/build-with-claude/vision
 */
export const IMAGE_MAX_WIDTH = 1568;
export const IMAGE_MAX_HEIGHT = 1568;

/**
 * 原始字节软上限（约 5MB raw bytes）。
 * 超过会触发压缩或进一步缩放。
 */
export const IMAGE_TARGET_RAW_SIZE = 5 * 1024 * 1024;

/**
 * base64 字符串硬上限（约 5MB base64 文本）。
 * API 限制基于 base64 编码后长度，而非解码后字节数。
 */
export const API_IMAGE_MAX_BASE64_SIZE = 5 * 1024 * 1024;

/**
 * 文件大小硬上限（用于粘贴前的初步校验，单位 bytes）。
 * 与 IMAGE_TARGET_RAW_SIZE 一致：超过即拒绝。
 */
export const IMAGE_MAX_FILE_SIZE = IMAGE_TARGET_RAW_SIZE;

// ============================================================================
// 图像数据结构
// ============================================================================

/** 图像原始尺寸（从 PNG/JPEG header 解析得到）。 */
export interface ImageDimensions {
  readonly originalWidth?: number;
  readonly originalHeight?: number;
  readonly displayWidth?: number;
  readonly displayHeight?: number;
}

/**
 * 一张已就绪的图像（已 base64 编码，已通过校验与缩放）。
 *
 * 直接对应 LLMRequest.images 数组元素：
 * ```ts
 * LLMRequest.images = [{ data: image.data, mediaType: image.mediaType }]
 * ```
 */
export interface ReadyImage {
  /** base64 编码的图像数据（不含 data: 前缀）。 */
  readonly data: string;
  /** 媒体类型，如 "image/png"。 */
  readonly mediaType: ImageMediaType;
  /** 可选尺寸信息（用于 LLM 引用坐标时的元数据）。 */
  readonly dimensions?: ImageDimensions;
  /** 可选原始路径（来自文件粘贴场景，剪贴板粘贴时为 undefined）。 */
  readonly sourcePath?: string;
}

/** 缩放结果（buffer 形式，用于 store 前的中间产物）。 */
export interface ResizeResult {
  readonly buffer: Buffer;
  readonly mediaType: ImageMediaType;
  readonly dimensions?: ImageDimensions;
}

/** 剪贴板或文件读取得到的原始 buffer + 推断的媒体类型。 */
export interface RawImageBuffer {
  readonly buffer: Buffer;
  readonly mediaType: ImageMediaType;
}
