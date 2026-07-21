// packages/shared/src/image/__tests__/resizer.test.ts
//
// 测试覆盖：
// - computeScaledDimensions: 等比例缩放尺寸计算
// - readDimensions: PNG 尺寸读取
// - maybeResizeImage: 缩放主入口（PNG 路径完整覆盖 + 其他格式失败路径）
// - createImageMetadataText: 元数据文本生成
// - ImageResizeError 错误类
//
// PNG 测试用真实可解析的 buffer：
//   1. 用 buildUncompressedPng 构造一个原始 RGBA buffer → PNG（验证 build 函数正确性）
//   2. 把构造的 PNG 喂给 maybeResizeImage 验证缩放结果
//   3. 这同时验证了 decodePngToRgba / resizeRgbaNearest / buildUncompressedPng 全链路

import { describe, it, expect } from 'bun:test';
import {
  computeScaledDimensions,
  readDimensions,
  maybeResizeImage,
  createImageMetadataText,
} from '../resizer';
import { ImageResizeError } from '../errors';
import {
  IMAGE_MAX_WIDTH,
  IMAGE_MAX_HEIGHT,
  IMAGE_TARGET_RAW_SIZE,
  type ImageDimensions,
} from '../types';
import { detectImageFormatFromBuffer } from '../validation';

// ============================================================================
// 辅助：构造一个真实可解析的 PNG（无压缩，RGBA 8-bit）
// ============================================================================

import * as zlib from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IHDR = Buffer.from([0x49, 0x48, 0x44, 0x52]); // "IHDR"
const PNG_IDAT = Buffer.from([0x49, 0x44, 0x41, 0x54]); // "IDAT"
const PNG_IEND = Buffer.from([0x49, 0x45, 0x4e, 0x44]); // "IEND"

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

/** 构造一个 RGBA 像素全为指定颜色的 PNG（无压缩 zlib stream）。 */
function buildTestPng(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): Buffer {
  // 构造 RGBA 像素数据
  const rowSize = 1 + width * 4; // filter byte + width * 4 bytes RGBA
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0; // filter type 0 (None)
    for (let x = 0; x < width; x++) {
      const off = y * rowSize + 1 + x * 4;
      raw[off] = rgba[0];
      raw[off + 1] = rgba[1];
      raw[off + 2] = rgba[2];
      raw[off + 3] = rgba[3];
    }
  }
  // zlib 压缩（用 Node.js 内置）
  const compressed = zlib.deflateSync(raw);

  // IHDR
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // color type RGBA
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace

  const ihdr = Buffer.alloc(8 + 13 + 4);
  ihdr.writeUInt32BE(13, 0);
  PNG_IHDR.copy(ihdr, 4);
  ihdrData.copy(ihdr, 8);
  ihdr.writeUInt32BE(crc32(Buffer.concat([PNG_IHDR, ihdrData])), 21);

  // IDAT
  const idat = Buffer.alloc(8 + compressed.length + 4);
  idat.writeUInt32BE(compressed.length, 0);
  PNG_IDAT.copy(idat, 4);
  compressed.copy(idat, 8);
  idat.writeUInt32BE(crc32(Buffer.concat([PNG_IDAT, compressed])), 8 + compressed.length);

  // IEND
  const iend = Buffer.alloc(8 + 0 + 4);
  iend.writeUInt32BE(0, 0);
  PNG_IEND.copy(iend, 4);
  iend.writeUInt32BE(crc32(PNG_IEND), 8);

  return Buffer.concat([PNG_SIGNATURE, ihdr, idat, iend]);
}

// ============================================================================
// computeScaledDimensions
// ============================================================================

describe('computeScaledDimensions', () => {
  it('未超限的尺寸原样返回', () => {
    const r = computeScaledDimensions(800, 600);
    expect(r.width).toBe(800);
    expect(r.height).toBe(600);
  });

  it('宽度超限时按比例缩放', () => {
    const r = computeScaledDimensions(3136, 1000); // 2x max
    expect(r.width).toBe(IMAGE_MAX_WIDTH);
    expect(r.height).toBe(500);
  });

  it('高度超限时按比例缩放', () => {
    const r = computeScaledDimensions(1000, 3136);
    expect(r.height).toBe(IMAGE_MAX_HEIGHT);
    expect(r.width).toBe(500);
  });

  it('宽高都超限时按更严格的一边', () => {
    const r = computeScaledDimensions(3136, 3136);
    expect(r.width).toBe(IMAGE_MAX_WIDTH);
    expect(r.height).toBe(IMAGE_MAX_HEIGHT);
  });

  it('自定义 maxW / maxH', () => {
    const r = computeScaledDimensions(2000, 1000, 500, 500);
    expect(r.width).toBe(500);
    expect(r.height).toBe(250);
  });
});

// ============================================================================
// readDimensions
// ============================================================================

describe('readDimensions', () => {
  it('读取 PNG 尺寸', () => {
    const png = buildTestPng(800, 600, [255, 0, 0, 255]);
    const dims = readDimensions(png, 'image/png');
    expect(dims?.originalWidth).toBe(800);
    expect(dims?.originalHeight).toBe(600);
    expect(dims?.displayWidth).toBe(800);
    expect(dims?.displayHeight).toBe(600);
  });

  it('非 PNG 格式返回 undefined', () => {
    const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(readDimensions(buf, 'image/jpeg')).toBeUndefined();
  });

  it('无效 PNG 返回 undefined', () => {
    const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47]); // 只有签名
    expect(readDimensions(buf, 'image/png')).toBeUndefined();
  });
});

// ============================================================================
// maybeResizeImage
// ============================================================================

describe('maybeResizeImage', () => {
  it('小 PNG 原样返回（不缩放）', async () => {
    const png = buildTestPng(800, 600, [255, 0, 0, 255]);
    const result = await maybeResizeImage(png);
    expect(result.mediaType).toBe('image/png');
    expect(result.buffer).toEqual(png);
    expect(result.dimensions?.originalWidth).toBe(800);
    expect(result.dimensions?.displayWidth).toBe(800);
  });

  it('大 PNG 触发缩放到 1568 以内', async () => {
    const png = buildTestPng(3136, 3136, [0, 255, 0, 255]);
    const result = await maybeResizeImage(png);
    expect(result.mediaType).toBe('image/png');
    expect(result.dimensions?.originalWidth).toBe(3136);
    expect(result.dimensions?.originalHeight).toBe(3136);
    expect(result.dimensions?.displayWidth).toBeLessThanOrEqual(IMAGE_MAX_WIDTH);
    expect(result.dimensions?.displayHeight).toBeLessThanOrEqual(IMAGE_MAX_HEIGHT);
    // 缩放后的 buffer 仍是合法 PNG
    expect(detectImageFormatFromBuffer(result.buffer)).toBe('image/png');
  });

  it('空 buffer 抛 ImageResizeError', async () => {
    await expect(maybeResizeImage(Buffer.alloc(0))).rejects.toThrow(ImageResizeError);
  });

  it('未知格式 buffer 抛 ImageResizeError', async () => {
    const unknown = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05]);
    await expect(maybeResizeImage(unknown)).rejects.toThrow(ImageResizeError);
  });

  it('JPEG buffer（仅 magic bytes）在尺寸内不抛错', async () => {
    // 注意：JPEG 路径无法读取尺寸，假定未超限，原样返回
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const result = await maybeResizeImage(jpeg);
    expect(result.mediaType).toBe('image/jpeg');
    expect(result.buffer).toEqual(jpeg);
  });

  it('过大的非 PNG buffer 抛 ImageResizeError', async () => {
    // 构造一个 JPEG 头部 + 大量填充数据，模拟过大的 JPEG
    const bigBuf = Buffer.alloc(IMAGE_TARGET_RAW_SIZE + 1);
    bigBuf[0] = 0xff;
    bigBuf[1] = 0xd8;
    bigBuf[2] = 0xff;
    await expect(maybeResizeImage(bigBuf)).rejects.toThrow(ImageResizeError);
  });

  it('缩放后图像可被重新解析', async () => {
    const png = buildTestPng(2000, 1500, [0, 0, 255, 255]);
    const result = await maybeResizeImage(png);
    // 再次读取尺寸，应该与 displayWidth/Height 一致
    const reDims = readDimensions(result.buffer, 'image/png');
    expect(reDims?.originalWidth).toBe(result.dimensions?.displayWidth);
    expect(reDims?.originalHeight).toBe(result.dimensions?.displayHeight);
  });
});

// ============================================================================
// createImageMetadataText
// ============================================================================

describe('createImageMetadataText', () => {
  it('尺寸未变化且无 sourcePath 时返回 null', () => {
    const dims: ImageDimensions = {
      originalWidth: 800,
      originalHeight: 600,
      displayWidth: 800,
      displayHeight: 600,
    };
    expect(createImageMetadataText(dims)).toBeNull();
  });

  it('尺寸有变化时返回缩放比例', () => {
    const dims: ImageDimensions = {
      originalWidth: 1600,
      originalHeight: 1200,
      displayWidth: 800,
      displayHeight: 600,
    };
    const text = createImageMetadataText(dims);
    expect(text).not.toBeNull();
    expect(text).toContain('[Image:');
    expect(text).toContain('1600x1200');
    expect(text).toContain('800x600');
    expect(text).toContain('2.00');
  });

  it('有 sourcePath 但无尺寸变化时仅返回 source', () => {
    const dims: ImageDimensions = {
      originalWidth: 800,
      originalHeight: 600,
      displayWidth: 800,
      displayHeight: 600,
    };
    const text = createImageMetadataText(dims, '/tmp/foo.png');
    expect(text).toContain('source: /tmp/foo.png');
    expect(text).not.toContain('original');
  });

  it('尺寸缺失时仅返回 source', () => {
    const dims: ImageDimensions = {};
    const text = createImageMetadataText(dims, '/tmp/foo.png');
    expect(text).toBe('[Image source: /tmp/foo.png]');
  });

  it('全部缺失时返回 null', () => {
    const dims: ImageDimensions = {};
    expect(createImageMetadataText(dims)).toBeNull();
  });

  it('displayWidth/Height 为 0 时返回 null（防除零）', () => {
    const dims: ImageDimensions = {
      originalWidth: 100,
      originalHeight: 100,
      displayWidth: 0,
      displayHeight: 0,
    };
    expect(createImageMetadataText(dims)).toBeNull();
  });
});

// ============================================================================
// ImageResizeError
// ============================================================================

describe('ImageResizeError', () => {
  it('构造与 name 属性', () => {
    const err = new ImageResizeError({ message: 'test resize error' });
    expect(err.name).toBe('ImageResizeError');
    expect(err.message).toBe('test resize error');
  });

  it('携带 cause', () => {
    const cause = new Error('root');
    const err = new ImageResizeError({ message: 'wrapper', cause });
    expect((err as { cause?: unknown }).cause).toBe(cause);
  });
});
