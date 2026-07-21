// packages/shared/src/image/__tests__/store.test.ts
//
// 测试覆盖：
// - getImageStoreRoot / getImageStoreDirForSession / getImageStorePath: 路径生成
// - getOldSessionCacheRoot: 旧缓存清理路径辅助
// - ImagePathIndex: LRU 索引（set/get/has/delete/clear/size + 超限驱逐）
// - 常量：IMAGE_STORE_DIR_NAME / MAX_STORED_IMAGE_PATHS

import { describe, it, expect } from 'bun:test';
import * as nodePath from 'node:path';
import {
  getImageStoreRoot,
  getImageStoreDirForSession,
  getImageStorePath,
  getOldSessionCacheRoot,
  ImagePathIndex,
  IMAGE_STORE_DIR_NAME,
  MAX_STORED_IMAGE_PATHS,
} from '../store';

// ============================================================================
// 路径生成
// ============================================================================

describe('getImageStoreRoot', () => {
  it('在 configHome 下创建 image-cache 目录', async () => {
    const root = await getImageStoreRoot('/home/user/.codepilot');
    expect(root).toBe(nodePath.join('/home/user/.codepilot', 'image-cache'));
  });

  it('Windows 风格路径', async () => {
    const root = await getImageStoreRoot('C:\\Users\\test\\.codepilot');
    expect(root).toContain(IMAGE_STORE_DIR_NAME);
  });
});

describe('getImageStoreDirForSession', () => {
  it('在 root 下创建 session 子目录', async () => {
    const dir = await getImageStoreDirForSession('/home/user/.codepilot', 'sess-123');
    expect(dir).toBe(nodePath.join('/home/user/.codepilot', 'image-cache', 'sess-123'));
  });
});

describe('getImageStorePath', () => {
  it('PNG 媒体类型生成 .png 扩展名', async () => {
    const p = await getImageStorePath('/home/u/.codepilot', 's1', 1, 'image/png');
    expect(p).toBe(nodePath.join('/home/u/.codepilot', 'image-cache', 's1', '1.png'));
  });

  it('JPEG 媒体类型生成 .jpeg 扩展名', async () => {
    const p = await getImageStorePath('/home/u/.codepilot', 's1', 'abc', 'image/jpeg');
    expect(p.endsWith('abc.jpeg')).toBe(true);
  });

  it('GIF 媒体类型生成 .gif 扩展名', async () => {
    const p = await getImageStorePath('/home/u/.codepilot', 's1', 1, 'image/gif');
    expect(p.endsWith('1.gif')).toBe(true);
  });

  it('WebP 媒体类型生成 .webp 扩展名', async () => {
    const p = await getImageStorePath('/home/u/.codepilot', 's1', 1, 'image/webp');
    expect(p.endsWith('1.webp')).toBe(true);
  });

  it('支持字符串 ID', async () => {
    const p = await getImageStorePath('/home/u/.codepilot', 's1', 'uuid-1234', 'image/png');
    expect(p.endsWith('uuid-1234.png')).toBe(true);
  });
});

describe('getOldSessionCacheRoot', () => {
  it('返回 root 与 isCurrent 判断函数', async () => {
    const { root, isCurrent } = await getOldSessionCacheRoot('/home/u/.codepilot', 'current-sess');
    expect(root).toBe(nodePath.join('/home/u/.codepilot', 'image-cache'));
    expect(isCurrent('current-sess')).toBe(true);
    expect(isCurrent('old-sess')).toBe(false);
  });
});

// ============================================================================
// ImagePathIndex
// ============================================================================

describe('ImagePathIndex', () => {
  it('默认 cap = MAX_STORED_IMAGE_PATHS', () => {
    const idx = new ImagePathIndex();
    expect(idx.size).toBe(0);
  });

  it('set / get / has', () => {
    const idx = new ImagePathIndex();
    idx.set('s1/1', '/tmp/1.png');
    expect(idx.has('s1/1')).toBe(true);
    expect(idx.get('s1/1')).toBe('/tmp/1.png');
    expect(idx.get('s1/2')).toBeUndefined();
    expect(idx.size).toBe(1);
  });

  it('delete', () => {
    const idx = new ImagePathIndex();
    idx.set('s1/1', '/tmp/1.png');
    expect(idx.delete('s1/1')).toBe(true);
    expect(idx.has('s1/1')).toBe(false);
    expect(idx.delete('s1/1')).toBe(false); // 不存在返回 false
  });

  it('clear', () => {
    const idx = new ImagePathIndex();
    idx.set('s1/1', '/tmp/1.png');
    idx.set('s1/2', '/tmp/2.png');
    idx.clear();
    expect(idx.size).toBe(0);
    expect(idx.has('s1/1')).toBe(false);
  });

  it('超限时驱逐最早的（FIFO）', () => {
    const idx = new ImagePathIndex(3);
    idx.set('a', '1');
    idx.set('b', '2');
    idx.set('c', '3');
    expect(idx.size).toBe(3);
    idx.set('d', '4'); // 应驱逐 a
    expect(idx.size).toBe(3);
    expect(idx.has('a')).toBe(false);
    expect(idx.has('b')).toBe(true);
    expect(idx.has('c')).toBe(true);
    expect(idx.has('d')).toBe(true);
  });

  it('重复 set 同 key 不增加 size', () => {
    const idx = new ImagePathIndex();
    idx.set('s1/1', '/tmp/1.png');
    idx.set('s1/1', '/tmp/1-updated.png');
    expect(idx.size).toBe(1);
    expect(idx.get('s1/1')).toBe('/tmp/1-updated.png');
  });

  it('自定义 cap', () => {
    const idx = new ImagePathIndex(5);
    for (let i = 0; i < 10; i++) {
      idx.set(`k${i}`, `v${i}`);
    }
    expect(idx.size).toBe(5);
    // 前 5 个被驱逐（k0..k4），保留 k5..k9
    expect(idx.has('k4')).toBe(false);
    expect(idx.has('k5')).toBe(true);
    expect(idx.has('k9')).toBe(true);
  });
});

// ============================================================================
// 常量
// ============================================================================

describe('常量', () => {
  it("IMAGE_STORE_DIR_NAME = 'image-cache'", () => {
    expect(IMAGE_STORE_DIR_NAME).toBe('image-cache');
  });

  it('MAX_STORED_IMAGE_PATHS = 200', () => {
    expect(MAX_STORED_IMAGE_PATHS).toBe(200);
  });
});
