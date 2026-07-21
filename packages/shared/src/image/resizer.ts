/**
 * 图像缩放（纯函数，无 sharp 依赖）。
 *
 * 设计取舍：langcli 使用 sharp（基于 libvips）做高质量缩放与压缩，
 * 本项目遵循「不引入 sharp」约束，改用纯 TS 实现：
 *
 * - PNG：解析 IHDR chunk 得到尺寸 → 用 nearest-neighbor 重采样到目标尺寸 →
 *   重新打包为 PNG 文件（uncompressed，无 zlib 压缩，因为手写 deflate 太复杂）。
 *   这意味着输出文件较大，但保证「能用」且无 native 依赖。
 * - JPEG / GIF / WebP：无法在纯 TS 中解码，直接返回原 buffer（仅检查尺寸是否超限，
 *   超限时返回 ImageResizeError 让上层决定是否拒绝）。
 *
 * 策略：
 * 1. buffer 已在尺寸与大小限制内 → 原样返回
 * 2. PNG 且尺寸超限 → 重新采样缩放
 * 3. 其他格式尺寸超限 → 抛 ImageResizeError（提示用户手动缩小）
 * 4. 大小超限但尺寸未超限 → 抛 ImageResizeError（无法在纯 TS 中压缩）
 *
 * 这是 TUI 路径的 fallback；Desktop 路径应使用 Electron nativeImage 做高质量缩放
 * （见 packages/desktop/src/renderer/hooks/usePasteHandler.ts）。
 *
 * 注: node:zlib 改为懒加载动态 import, 避免顶层携带 node:* 引用
 * (Electron renderer 是纯浏览器上下文, 无法 import node:* 模块)。
 * 受此影响, buildPng / decodePngToRgba / tryResizePng / maybeResizeImage 改为 async。
 * 在 renderer 环境中, zlib 加载失败时 PNG 缩放路径降级为抛 ImageResizeError。
 */

import { ImageResizeError } from './errors';
import {
  IMAGE_MAX_HEIGHT,
  IMAGE_MAX_WIDTH,
  IMAGE_TARGET_RAW_SIZE,
  type ImageDimensions,
  type ImageMediaType,
  type ResizeResult,
} from './types';
import { detectImageFormatFromBuffer } from './validation';

// ============================================================================
// PNG 结构常量
// ============================================================================

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IHDR = Buffer.from([0x49, 0x48, 0x44, 0x52]); // "IHDR"
const PNG_IDAT = Buffer.from([0x49, 0x44, 0x41, 0x54]); // "IDAT"
const PNG_IEND = Buffer.from([0x49, 0x45, 0x4e, 0x44]); // "IEND"

// ============================================================================
// PNG header 解析（仅 IHDR chunk，足够得到 width / height / bit depth / color type）
// ============================================================================

interface PngHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
}

/** 解析 PNG IHDR chunk（位于前 8 字节签名之后）。 */
function parsePngHeader(buffer: Buffer): PngHeader | null {
  // 检查签名
  if (buffer.length < 24) return null;
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;

  // 第一个 chunk 必须是 IHDR
  // chunk layout: length(4) + type(4) + data(length) + crc(4)
  const chunkLen = buffer.readUInt32BE(8);
  const chunkType = buffer.subarray(12, 16);
  if (!chunkType.equals(PNG_IHDR)) return null;
  if (chunkLen !== 13) return null;

  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bitDepth: buffer[24],
    colorType: buffer[25],
    interlace: buffer[28],
  };
}

/**
 * 计算 PNG 每像素字节数（基于 color type）。
 *
 * - 0: grayscale, 1 channel
 * - 2: truecolor (RGB), 3 channels
 * - 3: palette (indexed), 1 byte index
 * - 4: grayscale + alpha, 2 channels
 * - 6: truecolor + alpha (RGBA), 4 channels
 */
function pngBytesPerPixel(colorType: number, bitDepth: number): number {
  if (bitDepth !== 8) return 0; // 仅支持 8-bit 深度（最常见）
  switch (colorType) {
    case 0:
      return 1; // grayscale
    case 2:
      return 3; // RGB
    case 3:
      return 1; // palette
    case 4:
      return 2; // grayscale + alpha
    case 6:
      return 4; // RGBA
    default:
      return 0;
  }
}

// ============================================================================
// PNG 重新打包（不压缩 IDAT）
// ============================================================================

/**
 * 构造一个 PNG buffer（filter byte 0 + raw RGBA bytes，zlib 压缩）。
 *
 * 使用 Node.js 内置 zlib.deflateSync 压缩 raw 数据（非新依赖，与 node:fs 同级）。
 * 相比 uncompressed stored block 方案：
 * - 无 65535 字节单 block 限制（deflateSync 自动分块）
 * - 输出体积大幅减小（RGBA 纯色图像压缩率极高）
 *
 * 输入：RGBA 字节数组 + 目标宽高。
 * 输出：完整的 PNG buffer。
 *
 * 注: 此函数依赖 node:zlib, 通过动态 import 按需加载。在浏览器环境 (Electron
 * renderer sandbox) 中无法加载, 会抛错; 由上层 tryResizePng 捕获并降级。
 */
async function buildPng(rgba: Buffer, width: number, height: number): Promise<Buffer> {
  // PNG color type 6 (RGBA), bit depth 8
  // 行格式：filter byte (1) + width*4 bytes RGBA
  const rowSize = 1 + width * 4;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0; // filter type 0 (None)
    rgba.copy(raw, y * rowSize + 1, y * width * 4, (y + 1) * width * 4);
  }

  // 用 zlib.deflateSync 压缩 raw 数据（含 zlib header + adler-32，完整 zlib stream）
  const zlib = await import('node:zlib');
  const compressed = zlib.deflateSync(raw, { level: 6 });

  // IDAT chunk
  const idatData = compressed;
  const idat = Buffer.alloc(8 + idatData.length + 4);
  idat.writeUInt32BE(idatData.length, 0);
  PNG_IDAT.copy(idat, 4);
  idatData.copy(idat, 8);
  // CRC 覆盖 type + data
  const idatCrc = crc32(Buffer.concat([PNG_IDAT, idatData]));
  idat.writeUInt32BE(idatCrc, 8 + idatData.length);

  // IHDR chunk
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // color type (RGBA)
  ihdrData[10] = 0; // compression method
  ihdrData[11] = 0; // filter method
  ihdrData[12] = 0; // interlace

  const ihdr = Buffer.alloc(8 + 13 + 4);
  ihdr.writeUInt32BE(13, 0);
  PNG_IHDR.copy(ihdr, 4);
  ihdrData.copy(ihdr, 8);
  const ihdrCrc = crc32(Buffer.concat([PNG_IHDR, ihdrData]));
  ihdr.writeUInt32BE(ihdrCrc, 8 + 13);

  // IEND chunk
  const iend = Buffer.alloc(8 + 0 + 4);
  iend.writeUInt32BE(0, 0);
  PNG_IEND.copy(iend, 4);
  const iendCrc = crc32(PNG_IEND);
  iend.writeUInt32BE(iendCrc, 8);

  return Buffer.concat([PNG_SIGNATURE, ihdr, idat, iend]);
}

// ============================================================================
// CRC32 (PNG 用 IEEE 802.3 多项式)
// ============================================================================

let crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  crcTable = table;
  return table;
}

function crc32(buf: Buffer): number {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ============================================================================
// PNG 解码（仅支持非交错的 8-bit RGBA / RGB / 灰度）
// ============================================================================

/**
 * 解码 PNG（仅支持非交错的 8-bit 深度）。
 *
 * 提取所有 IDAT chunk 拼接 → zlib 解压 → 按行 unfilter → 转 RGBA。
 * 不支持的 color type / bit depth / interlace 返回 null（上层降级到拒绝）。
 *
 * 注: 此函数依赖 node:zlib, 通过动态 import 按需加载。在浏览器环境
 * (Electron renderer sandbox) 中无法加载, 返回 null 由上层降级处理。
 */
async function decodePngToRgba(buffer: Buffer, header: PngHeader): Promise<Buffer | null> {
  if (header.bitDepth !== 8 || header.interlace !== 0) return null;
  const bytesPerPixel = pngBytesPerPixel(header.colorType, header.bitDepth);
  if (bytesPerPixel === 0) return null;

  // 收集所有 IDAT chunk 数据
  const idatChunks: Buffer[] = [];
  let offset = 8; // 跳过签名
  while (offset < buffer.length - 8) {
    const chunkLen = buffer.readUInt32BE(offset);
    const chunkType = buffer.subarray(offset + 4, offset + 8);
    if (chunkType.equals(PNG_IDAT)) {
      idatChunks.push(buffer.subarray(offset + 8, offset + 8 + chunkLen));
    }
    if (chunkType.equals(PNG_IEND)) break;
    offset += 8 + chunkLen + 4; // length + type + data + crc
  }
  if (idatChunks.length === 0) return null;

  const idat = Buffer.concat(idatChunks);
  // zlib 解压（Node.js 内置，非 sharp）
  let raw: Buffer;
  try {
    const zlib = await import('node:zlib');
    raw = zlib.inflateSync(idat);
  } catch {
    return null;
  }

  const width = header.width;
  const height = header.height;
  const rowSize = 1 + width * bytesPerPixel;
  if (raw.length < rowSize * height) return null;

  const rgba = Buffer.alloc(width * height * 4);
  const prevRow = Buffer.alloc(width * bytesPerPixel);

  for (let y = 0; y < height; y++) {
    const rowStart = y * rowSize;
    const filter = raw[rowStart];
    const row = raw.subarray(rowStart + 1, rowStart + 1 + width * bytesPerPixel);
    unfilterRow(filter, row, prevRow, bytesPerPixel);
    // 转换为 RGBA
    for (let x = 0; x < width; x++) {
      const src = x * bytesPerPixel;
      const dst = (y * width + x) * 4;
      switch (header.colorType) {
        case 0: // grayscale
          rgba[dst] = row[src];
          rgba[dst + 1] = row[src];
          rgba[dst + 2] = row[src];
          rgba[dst + 3] = 255;
          break;
        case 2: // RGB
          rgba[dst] = row[src];
          rgba[dst + 1] = row[src + 1];
          rgba[dst + 2] = row[src + 2];
          rgba[dst + 3] = 255;
          break;
        case 3: // palette — 此实现不支持调色板，返回 null
          return null;
        case 4: // grayscale + alpha
          rgba[dst] = row[src];
          rgba[dst + 1] = row[src];
          rgba[dst + 2] = row[src];
          rgba[dst + 3] = row[src + 1];
          break;
        case 6: // RGBA
          rgba[dst] = row[src];
          rgba[dst + 1] = row[src + 1];
          rgba[dst + 2] = row[src + 2];
          rgba[dst + 3] = row[src + 3];
          break;
      }
    }
    row.copy(prevRow);
  }
  return rgba;
}

/** PNG unfilter（实现 5 种 filter type: None/Sub/Up/Average/Paeth）。 */
function unfilterRow(filter: number, row: Buffer, prevRow: Buffer, bpp: number): void {
  switch (filter) {
    case 0: // None
      return;
    case 1: // Sub
      for (let i = bpp; i < row.length; i++) {
        row[i] = (row[i] + row[i - bpp]) & 0xff;
      }
      return;
    case 2: // Up
      for (let i = 0; i < row.length; i++) {
        row[i] = (row[i] + prevRow[i]) & 0xff;
      }
      return;
    case 3: // Average
      for (let i = 0; i < row.length; i++) {
        const left = i >= bpp ? row[i - bpp] : 0;
        row[i] = (row[i] + Math.floor((left + prevRow[i]) / 2)) & 0xff;
      }
      return;
    case 4: // Paeth
      for (let i = 0; i < row.length; i++) {
        const left = i >= bpp ? row[i - bpp] : 0;
        const up = prevRow[i];
        const upLeft = i >= bpp ? prevRow[i - bpp] : 0;
        row[i] = (row[i] + paethPredictor(left, up, upLeft)) & 0xff;
      }
      return;
  }
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

// ============================================================================
// Nearest-neighbor 缩放（对 RGBA buffer）
// ============================================================================

/** 用 nearest-neighbor 把 RGBA buffer 缩放到目标尺寸。 */
function resizeRgbaNearest(
  src: Buffer,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Buffer {
  const dst = Buffer.alloc(dstWidth * dstHeight * 4);
  const xRatio = srcWidth / dstWidth;
  const yRatio = srcHeight / dstHeight;
  for (let y = 0; y < dstHeight; y++) {
    const srcY = Math.min(srcHeight - 1, Math.floor(y * yRatio));
    for (let x = 0; x < dstWidth; x++) {
      const srcX = Math.min(srcWidth - 1, Math.floor(x * xRatio));
      const srcIdx = (srcY * srcWidth + srcX) * 4;
      const dstIdx = (y * dstWidth + x) * 4;
      dst[dstIdx] = src[srcIdx];
      dst[dstIdx + 1] = src[srcIdx + 1];
      dst[dstIdx + 2] = src[srcIdx + 2];
      dst[dstIdx + 3] = src[srcIdx + 3];
    }
  }
  return dst;
}

/** 计算等比例缩放后的目标尺寸（不超过 maxW/maxH）。 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxW: number = IMAGE_MAX_WIDTH,
  maxH: number = IMAGE_MAX_HEIGHT,
): { width: number; height: number } {
  let newW = width;
  let newH = height;
  if (newW > maxW) {
    newH = Math.round((newH * maxW) / newW);
    newW = maxW;
  }
  if (newH > maxH) {
    newW = Math.round((newW * maxH) / newH);
    newH = maxH;
  }
  return { width: newW, height: newH };
}

// ============================================================================
// 主入口：maybeResizeImage
// ============================================================================

/**
 * 按需缩放图像 buffer。
 *
 * - 若 buffer 在尺寸与大小限制内 → 原样返回
 * - 若 PNG 且尺寸超限 → 解码 + nearest-neighbor 缩放 + 重新打包为 PNG
 * - 其他格式（JPEG/GIF/WebP）尺寸超限 → 抛 ImageResizeError（无法在纯 TS 中处理）
 * - 任意格式大小超限但尺寸未超限 → 抛 ImageResizeError（无法在纯 TS 中压缩）
 *
 * 注: 此函数依赖 node:zlib (通过 tryResizePng 间接调用), 在浏览器环境
 * (Electron renderer sandbox) 中 zlib 加载失败时, PNG 缩放路径降级为抛
 * ImageResizeError, 由调用方 (usePasteHandler) 捕获并提示用户。
 *
 * @param imageBuffer 原始图像字节
 * @param originalSize 原始大小（默认等于 buffer.length）
 */
export async function maybeResizeImage(
  imageBuffer: Buffer,
  originalSize: number = imageBuffer.length,
): Promise<ResizeResult> {
  if (imageBuffer.length === 0) {
    throw new ImageResizeError({
      message: 'Image file is empty (0 bytes)',
    });
  }

  const mediaType = detectImageFormatFromBuffer(imageBuffer);
  if (mediaType === null) {
    throw new ImageResizeError({
      message: 'Unable to detect image format from magic bytes',
    });
  }

  // 尺寸 & 大小都在限制内 → 原样返回（无需 zlib, 浏览器环境也能工作）
  if (originalSize <= IMAGE_TARGET_RAW_SIZE && isWithinDimensions(imageBuffer, mediaType)) {
    return {
      buffer: imageBuffer,
      mediaType,
      dimensions: readDimensions(imageBuffer, mediaType),
    };
  }

  // PNG 路径：尝试解码 + 缩放（需要 node:zlib）
  if (mediaType === 'image/png') {
    try {
      const resized = await tryResizePng(imageBuffer);
      if (resized !== null) return resized;
    } catch {
      // 浏览器环境无法加载 node:zlib, 降级到下方抛 ImageResizeError
    }
  }

  // 其他格式或 PNG 缩放失败：抛错让上层处理
  const dims = readDimensions(imageBuffer, mediaType);
  const overDim =
    dims && (dims.originalWidth! > IMAGE_MAX_WIDTH || dims.originalHeight! > IMAGE_MAX_HEIGHT);
  throw new ImageResizeError({
    message: overDim
      ? `Image dimensions (${dims!.originalWidth}x${dims!.originalHeight}) exceed ${IMAGE_MAX_WIDTH}x${IMAGE_MAX_HEIGHT}px limit. ` +
        `Please resize the image manually.`
      : `Image size (${originalSize} bytes) exceeds ${IMAGE_TARGET_RAW_SIZE} bytes limit and pure-TS compression is not available for ${mediaType}.`,
  });
}

/** 检查 buffer 是否在尺寸限制内（仅 PNG 能读取尺寸）。 */
function isWithinDimensions(buffer: Buffer, mediaType: ImageMediaType): boolean {
  const dims = readDimensions(buffer, mediaType);
  if (!dims?.originalWidth || !dims?.originalHeight) return true; // 无法读取 → 假定未超限
  return dims.originalWidth <= IMAGE_MAX_WIDTH && dims.originalHeight <= IMAGE_MAX_HEIGHT;
}

/** 读取图像尺寸（仅支持 PNG）。 */
export function readDimensions(
  buffer: Buffer,
  mediaType: ImageMediaType,
): ImageDimensions | undefined {
  if (mediaType !== 'image/png') return undefined;
  const header = parsePngHeader(buffer);
  if (!header) return undefined;
  return {
    originalWidth: header.width,
    originalHeight: header.height,
    displayWidth: header.width,
    displayHeight: header.height,
  };
}

/** 尝试解码 + 缩放 PNG，失败返回 null（上层降级到拒绝）。 */
async function tryResizePng(buffer: Buffer): Promise<ResizeResult | null> {
  const header = parsePngHeader(buffer);
  if (!header) return null;

  const target = computeScaledDimensions(header.width, header.height);
  if (target.width === header.width && target.height === header.height) {
    // 尺寸未超限，原样返回
    return {
      buffer,
      mediaType: 'image/png',
      dimensions: {
        originalWidth: header.width,
        originalHeight: header.height,
        displayWidth: header.width,
        displayHeight: header.height,
      },
    };
  }

  const rgba = await decodePngToRgba(buffer, header);
  if (!rgba) return null;

  const resizedRgba = resizeRgbaNearest(
    rgba,
    header.width,
    header.height,
    target.width,
    target.height,
  );
  const newBuffer = await buildPng(resizedRgba, target.width, target.height);

  return {
    buffer: newBuffer,
    mediaType: 'image/png',
    dimensions: {
      originalWidth: header.width,
      originalHeight: header.height,
      displayWidth: target.width,
      displayHeight: target.height,
    },
  };
}

/** 创建图像尺寸元数据描述文本（用于 LLM 引用坐标时的元信息）。 */
export function createImageMetadataText(dims: ImageDimensions, sourcePath?: string): string | null {
  const { originalWidth, originalHeight, displayWidth, displayHeight } = dims;
  if (!originalWidth || !originalHeight || !displayWidth || !displayHeight) {
    return sourcePath ? `[Image source: ${sourcePath}]` : null;
  }
  if (displayWidth <= 0 || displayHeight <= 0) {
    return sourcePath ? `[Image source: ${sourcePath}]` : null;
  }

  const wasResized = originalWidth !== displayWidth || originalHeight !== displayHeight;
  if (!wasResized && !sourcePath) return null;

  const parts: string[] = [];
  if (sourcePath) parts.push(`source: ${sourcePath}`);
  if (wasResized) {
    const scaleFactor = originalWidth / displayWidth;
    parts.push(
      `original ${originalWidth}x${originalHeight}, displayed at ${displayWidth}x${displayHeight}. ` +
        `Multiply coordinates by ${scaleFactor.toFixed(2)} to map to original image.`,
    );
  }
  return `[Image: ${parts.join(', ')}]`;
}
