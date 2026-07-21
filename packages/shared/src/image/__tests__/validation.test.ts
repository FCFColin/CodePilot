// packages/shared/src/image/__tests__/validation.test.ts
//
// 测试覆盖：
// - detectImageFormatFromBuffer: PNG/JPEG/GIF/WebP magic bytes 检测
// - detectImageFormatFromBase64: base64 字符串解码后检测
// - extToMediaType / mediaTypeToExt: 扩展名 ↔ 媒体类型转换
// - isImageFilePath / asImageFilePath: 路径检测
// - validateBase64Size / validateBufferSize: 大小校验
// - validateImageFormat: 格式校验（抛 ImageFormatError）
// - ImageSizeError / ImageFormatError 错误类
// - formatFileSize: 字节格式化

import { describe, it, expect } from 'bun:test';
import {
  detectImageFormatFromBuffer,
  detectImageFormatFromBase64,
  extToMediaType,
  mediaTypeToExt,
  IMAGE_EXTENSION_REGEX,
  isImageFilePath,
  asImageFilePath,
  validateBase64Size,
  validateBufferSize,
  validateImageFormat,
  ImageSizeError,
  ImageFormatError,
  formatFileSize,
} from '../validation';
import {
  IMAGE_MAX_WIDTH,
  IMAGE_MAX_HEIGHT,
  IMAGE_TARGET_RAW_SIZE,
  API_IMAGE_MAX_BASE64_SIZE,
  IMAGE_MAX_FILE_SIZE,
} from '../types';

// ============================================================================
// 测试 fixtures：各格式 magic bytes 头
// ============================================================================

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const GIF_HEADER = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const WEBP_HEADER = Buffer.concat([
  Buffer.from([0x52, 0x49, 0x46, 0x46]), // RIFF
  Buffer.from([0x00, 0x00, 0x00, 0x00]), // size
  Buffer.from([0x57, 0x45, 0x42, 0x50]), // WEBP
]);
const UNKNOWN_HEADER = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05]);

// ============================================================================
// detectImageFormatFromBuffer
// ============================================================================

describe('detectImageFormatFromBuffer', () => {
  it('检测 PNG magic bytes', () => {
    expect(detectImageFormatFromBuffer(PNG_HEADER)).toBe('image/png');
  });

  it('检测 JPEG magic bytes', () => {
    expect(detectImageFormatFromBuffer(JPEG_HEADER)).toBe('image/jpeg');
  });

  it('检测 GIF magic bytes', () => {
    expect(detectImageFormatFromBuffer(GIF_HEADER)).toBe('image/gif');
  });

  it('检测 WebP magic bytes', () => {
    expect(detectImageFormatFromBuffer(WEBP_HEADER)).toBe('image/webp');
  });

  it('未知格式返回 null', () => {
    expect(detectImageFormatFromBuffer(UNKNOWN_HEADER)).toBeNull();
  });

  it('空 buffer 返回 null', () => {
    expect(detectImageFormatFromBuffer(Buffer.alloc(0))).toBeNull();
  });

  it('过短 buffer 返回 null', () => {
    expect(detectImageFormatFromBuffer(Buffer.from([0x89, 0x50]))).toBeNull();
  });

  it('RIFF 但非 WebP 返回 null', () => {
    // RIFF + size + 非 WEBP（如 WAV）
    const wavHeader = Buffer.concat([
      Buffer.from([0x52, 0x49, 0x46, 0x46]),
      Buffer.from([0x00, 0x00, 0x00, 0x00]),
      Buffer.from([0x57, 0x41, 0x56, 0x45]), // WAVE
    ]);
    expect(detectImageFormatFromBuffer(wavHeader)).toBeNull();
  });
});

// ============================================================================
// detectImageFormatFromBase64
// ============================================================================

describe('detectImageFormatFromBase64', () => {
  it('从 base64 字符串检测 PNG', () => {
    const base64 = PNG_HEADER.toString('base64');
    expect(detectImageFormatFromBase64(base64)).toBe('image/png');
  });

  it('无效 base64 返回 null', () => {
    expect(detectImageFormatFromBase64('!!!invalid!!!')).toBeNull();
  });
});

// ============================================================================
// extToMediaType / mediaTypeToExt
// ============================================================================

describe('extToMediaType', () => {
  it('png → image/png', () => {
    expect(extToMediaType('png')).toBe('image/png');
  });

  it('jpg → image/jpeg（归一化）', () => {
    expect(extToMediaType('jpg')).toBe('image/jpeg');
  });

  it('jpeg → image/jpeg', () => {
    expect(extToMediaType('jpeg')).toBe('image/jpeg');
  });

  it('webp → image/webp', () => {
    expect(extToMediaType('webp')).toBe('image/webp');
  });

  it('gif → image/gif', () => {
    expect(extToMediaType('gif')).toBe('image/gif');
  });

  it('大写扩展名归一化', () => {
    expect(extToMediaType('PNG')).toBe('image/png');
  });

  it('带点前缀归一化', () => {
    expect(extToMediaType('.png')).toBe('image/png');
  });

  it('未知扩展名返回 null', () => {
    expect(extToMediaType('bmp')).toBeNull();
    expect(extToMediaType('tiff')).toBeNull();
  });
});

describe('mediaTypeToExt', () => {
  it('image/png → png', () => {
    expect(mediaTypeToExt('image/png')).toBe('png');
  });

  it('image/jpeg → jpeg', () => {
    expect(mediaTypeToExt('image/jpeg')).toBe('jpeg');
  });

  it('未知媒体类型返回 null', () => {
    expect(mediaTypeToExt('image/bmp')).toBeNull();
  });
});

// ============================================================================
// IMAGE_EXTENSION_REGEX / isImageFilePath / asImageFilePath
// ============================================================================

describe('IMAGE_EXTENSION_REGEX', () => {
  it('匹配 .png 后缀', () => {
    expect(IMAGE_EXTENSION_REGEX.test('foo.png')).toBe(true);
  });

  it('匹配 .jpg 后缀（大小写不敏感）', () => {
    expect(IMAGE_EXTENSION_REGEX.test('foo.JPG')).toBe(true);
  });

  it('匹配 .jpeg 后缀', () => {
    expect(IMAGE_EXTENSION_REGEX.test('photo.jpeg')).toBe(true);
  });

  it('匹配 .gif / .webp 后缀', () => {
    expect(IMAGE_EXTENSION_REGEX.test('anim.gif')).toBe(true);
    expect(IMAGE_EXTENSION_REGEX.test('pic.webp')).toBe(true);
  });

  it('不匹配非图像扩展名', () => {
    expect(IMAGE_EXTENSION_REGEX.test('doc.pdf')).toBe(false);
    expect(IMAGE_EXTENSION_REGEX.test('file.txt')).toBe(false);
  });
});

describe('isImageFilePath', () => {
  it('识别图像路径', () => {
    expect(isImageFilePath('/home/user/screenshot.png')).toBe(true);
    expect(isImageFilePath('C:\\Users\\test\\pic.jpg')).toBe(true);
    expect(isImageFilePath('photo.jpeg')).toBe(true);
  });

  it('带引号路径识别', () => {
    expect(isImageFilePath('"/tmp/foo.png"')).toBe(true);
    expect(isImageFilePath("'/tmp/foo.png'")).toBe(true);
  });

  it('非图像路径返回 false', () => {
    expect(isImageFilePath('/etc/passwd')).toBe(false);
    expect(isImageFilePath('notes.txt')).toBe(false);
  });
});

describe('asImageFilePath', () => {
  it('清理并返回路径', () => {
    expect(asImageFilePath('"/tmp/foo.png"')).toBe('/tmp/foo.png');
    expect(asImageFilePath('  pic.jpg  ')).toBe('pic.jpg');
  });

  it('非图像路径返回 null', () => {
    expect(asImageFilePath('/etc/passwd')).toBeNull();
  });
});

// ============================================================================
// validateBase64Size / validateBufferSize
// ============================================================================

describe('validateBase64Size', () => {
  it('小于限制的 base64 通过', () => {
    expect(() => validateBase64Size('abc', 100)).not.toThrow();
  });

  it('等于限制的 base64 通过（边界）', () => {
    expect(() => validateBase64Size('a'.repeat(100), 100)).not.toThrow();
  });

  it('超过限制抛 ImageSizeError', () => {
    expect(() => validateBase64Size('a'.repeat(101), 100)).toThrow(ImageSizeError);
  });

  it('默认使用 API_IMAGE_MAX_BASE64_SIZE', () => {
    expect(() => validateBase64Size('a'.repeat(API_IMAGE_MAX_BASE64_SIZE))).not.toThrow();
    expect(() => validateBase64Size('a'.repeat(API_IMAGE_MAX_BASE64_SIZE + 1))).toThrow(
      ImageSizeError,
    );
  });
});

describe('validateBufferSize', () => {
  it('小于限制通过', () => {
    expect(() => validateBufferSize(Buffer.alloc(100), 1000)).not.toThrow();
  });

  it('超过限制抛 ImageSizeError', () => {
    expect(() => validateBufferSize(Buffer.alloc(1001), 1000)).toThrow(ImageSizeError);
  });

  it('默认使用 IMAGE_MAX_FILE_SIZE', () => {
    expect(() => validateBufferSize(Buffer.alloc(IMAGE_MAX_FILE_SIZE))).not.toThrow();
    expect(() => validateBufferSize(Buffer.alloc(IMAGE_MAX_FILE_SIZE + 1))).toThrow(ImageSizeError);
  });
});

// ============================================================================
// validateImageFormat
// ============================================================================

describe('validateImageFormat', () => {
  it('PNG buffer 返回 image/png', () => {
    expect(validateImageFormat(PNG_HEADER)).toBe('image/png');
  });

  it('JPEG buffer 返回 image/jpeg', () => {
    expect(validateImageFormat(JPEG_HEADER)).toBe('image/jpeg');
  });

  it('GIF buffer 返回 image/gif', () => {
    expect(validateImageFormat(GIF_HEADER)).toBe('image/gif');
  });

  it('WebP buffer 返回 image/webp', () => {
    expect(validateImageFormat(WEBP_HEADER)).toBe('image/webp');
  });

  it('未知格式抛 ImageFormatError', () => {
    expect(() => validateImageFormat(UNKNOWN_HEADER)).toThrow(ImageFormatError);
  });

  it('错误信息包含十六进制头部', () => {
    try {
      validateImageFormat(UNKNOWN_HEADER);
      expect(true).toBe(false); // should not reach
    } catch (e) {
      expect(e).toBeInstanceOf(ImageFormatError);
      const msg = (e as Error).message;
      expect(msg).toContain('00 01 02 03');
    }
  });
});

// ============================================================================
// 错误类
// ============================================================================

describe('ImageSizeError', () => {
  it('携带 oversizedSize 和 maxSize 字段', () => {
    const err = new ImageSizeError(100, 50);
    expect(err.oversizedSize).toBe(100);
    expect(err.maxSize).toBe(50);
    expect(err.name).toBe('ImageSizeError');
    expect(err.message).toContain('100');
    expect(err.message).toContain('50');
  });

  it('自定义消息', () => {
    const err = new ImageSizeError(100, 50, 'custom message');
    expect(err.message).toBe('custom message');
  });
});

describe('ImageFormatError', () => {
  it('携带 detectedFormat 字段', () => {
    const err = new ImageFormatError('00 01 02 03');
    expect(err.detectedFormat).toBe('00 01 02 03');
    expect(err.name).toBe('ImageFormatError');
  });
});

// ============================================================================
// formatFileSize
// ============================================================================

describe('formatFileSize', () => {
  it('字节级', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(500)).toBe('500 B');
    expect(formatFileSize(1023)).toBe('1023 B');
  });

  it('KB 级', () => {
    expect(formatFileSize(1024)).toBe('1.0 KB');
    expect(formatFileSize(1024 * 1024 - 1)).toBe('1024.0 KB');
  });

  it('MB 级', () => {
    expect(formatFileSize(1024 * 1024)).toBe('1.0 MB');
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.0 MB');
  });

  it('GB 级', () => {
    expect(formatFileSize(1024 * 1024 * 1024)).toBe('1.0 GB');
  });
});

// ============================================================================
// 常量
// ============================================================================

describe('常量', () => {
  it('IMAGE_MAX_WIDTH / IMAGE_MAX_HEIGHT = 1568（Anthropic 规范）', () => {
    expect(IMAGE_MAX_WIDTH).toBe(1568);
    expect(IMAGE_MAX_HEIGHT).toBe(1568);
  });

  it('IMAGE_TARGET_RAW_SIZE = 5MB', () => {
    expect(IMAGE_TARGET_RAW_SIZE).toBe(5 * 1024 * 1024);
  });

  it('API_IMAGE_MAX_BASE64_SIZE = 5MB', () => {
    expect(API_IMAGE_MAX_BASE64_SIZE).toBe(5 * 1024 * 1024);
  });

  it('IMAGE_MAX_FILE_SIZE = IMAGE_TARGET_RAW_SIZE', () => {
    expect(IMAGE_MAX_FILE_SIZE).toBe(IMAGE_TARGET_RAW_SIZE);
  });
});
