/**
 * 图像存储路径约定（纯函数，无 IO）。
 *
 * 提供：
 * - 路径生成：`getImageStorePath(configHome, sessionId, imageId, mediaType)`
 * - 路径解析：从 imageId 反推磁盘路径
 * - 索引大小限制：MAX_STORED_IMAGE_PATHS = 200（对齐 langcli）
 *
 * 实际的 fs.mkdir / fs.writeFile 由 core 包的 Effect 服务实现，
 * 此处仅定义路径策略，使 core 与 desktop/tui 能共享同一套路径约定。
 *
 * 注: node:path 改为懒加载动态 import, 避免顶层携带 node:* 引用
 * (Electron renderer 是纯浏览器上下文, 无法 import node:* 模块)。
 */

import type { ImageMediaType } from './types';

// ============================================================================
// 常量
// ============================================================================

/** 图像缓存目录名（位于 configHome 下）。 */
export const IMAGE_STORE_DIR_NAME = 'image-cache';

/** 单 session 内最大缓存图像数（对齐 langcli MAX_STORED_IMAGE_PATHS）。 */
export const MAX_STORED_IMAGE_PATHS = 200;

// ============================================================================
// 路径策略
// ============================================================================

/**
 * 计算图像存储根目录。
 *
 * 结构：`{configHome}/image-cache/`
 * 进一步按 sessionId 分子目录：`{configHome}/image-cache/{sessionId}/`
 */
export async function getImageStoreRoot(configHome: string): Promise<string> {
  const { join } = await import('node:path');
  return join(configHome, IMAGE_STORE_DIR_NAME);
}

/**
 * 计算某 session 的图像存储目录。
 */
export async function getImageStoreDirForSession(
  configHome: string,
  sessionId: string,
): Promise<string> {
  const { join } = await import('node:path');
  return join(await getImageStoreRoot(configHome), sessionId);
}

/**
 * 计算单个图像的存储路径。
 *
 * 命名：`{imageId}.{ext}`，其中 ext 从 mediaType 推导。
 * 例：`~/.codepilot/image-cache/{sessionId}/{imageId}.png`
 *
 * @param configHome 用户配置根目录（如 `~/.codepilot`）
 * @param sessionId 当前会话 ID
 * @param imageId 图像唯一 ID（建议使用 UUID 或自增数字）
 * @param mediaType 图像媒体类型，决定扩展名
 */
export async function getImageStorePath(
  configHome: string,
  sessionId: string,
  imageId: number | string,
  mediaType: ImageMediaType,
): Promise<string> {
  const { join } = await import('node:path');
  const ext = mediaType.split('/')[1] ?? 'png';
  return join(await getImageStoreDirForSession(configHome, sessionId), `${imageId}.${ext}`);
}

/**
 * 计算「旧 session」缓存目录路径（用于清理时识别非当前 session）。
 *
 * 返回根目录字符串；调用方应自行用 fs.readdir 列出后排除 currentSessionId。
 */
export async function getOldSessionCacheRoot(
  configHome: string,
  currentSessionId: string,
): Promise<{
  root: string;
  isCurrent: (dirName: string) => boolean;
}> {
  return {
    root: await getImageStoreRoot(configHome),
    isCurrent: (dirName) => dirName === currentSessionId,
  };
}

// ============================================================================
// LRU 风格的内存索引（用于 limit MAX_STORED_IMAGE_PATHS）
// ============================================================================

/**
 * 简单的 LRU 索引（Map 保留插入顺序，超限时删除最早的）。
 *
 * 用于在 core 的 Effect 服务中维护「已存储图像 ID → 磁盘路径」缓存，
 * 避免每次发送请求时都重新 fs.stat 检查文件是否存在。
 */
export class ImagePathIndex {
  private readonly paths = new Map<string, string>();
  private readonly cap: number;

  constructor(cap: number = MAX_STORED_IMAGE_PATHS) {
    this.cap = cap;
  }

  /** 添加路径；若已达 cap，移除最早的（FIFO，非严格 LRU）。 */
  set(id: string, path: string): void {
    if (this.paths.size >= this.cap) {
      const oldest = this.paths.keys().next().value;
      if (oldest !== undefined) this.paths.delete(oldest);
    }
    this.paths.set(id, path);
  }

  get(id: string): string | undefined {
    return this.paths.get(id);
  }

  has(id: string): boolean {
    return this.paths.has(id);
  }

  delete(id: string): boolean {
    return this.paths.delete(id);
  }

  clear(): void {
    this.paths.clear();
  }

  get size(): number {
    return this.paths.size;
  }
}
