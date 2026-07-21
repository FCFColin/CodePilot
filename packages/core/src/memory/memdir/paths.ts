// @codepilot/core — 跨会话记忆增强（memdir）：路径与常量
// 对应 Claude Code: src/memdir/paths.ts (getAutoMemPath / getAutoMemEntrypoint)
//
// 记忆目录布局（~/.codepilot/memory/）:
//   MEMORY.md          — 入口索引文件（200 行 / 25KB 限制）
//   user_role.md       — 单条记忆（frontmatter + 正文）
//   feedback_test.md   — 单条记忆
//   ...
//
// 设计要点（与 Claude Code 差异）:
// - 路径策略简化：固定 ~/.codepilot/memory/，不做 project-key 分片
//   （Claude Code 按 sanitized-git-root 分片；我们用单一全局目录，由调用方按需隔离）
// - 不依赖 settings/growthbook/env 链路（core 包不依赖上层模块）
// - homeDir 由调用方注入（便于测试），默认 os.homedir()
import path from 'node:path';
import os from 'node:os';

// ============================================================================
// 常量
// ============================================================================

/** 记忆目录名（相对于 ~/.codepilot/）。 */
export const MEMORY_DIR_NAME = 'memory';

/** MEMORY.md 入口文件名。 */
export const MEMORY_MD_NAME = 'MEMORY.md';

/**
 * MEMORY.md 最大行数（对应 Claude Code MAX_ENTRYPOINT_LINES）。
 * 超过则截断并追加警告。索引条目应保持单行 ~150 字符以内。
 */
export const MAX_ENTRYPOINT_LINES = 200;

/**
 * MEMORY.md 最大字节数（对应 Claude Code MAX_ENTRYPOINT_BYTES = 25_000）。
 * ~125 字符/行 × 200 行；防止长行索引绕过行数限制。
 */
export const MAX_ENTRYPOINT_BYTES = 25_000;

/** 单次扫描最大记忆文件数（对应 Claude Code MAX_MEMORY_FILES）。 */
export const MAX_MEMORY_FILES = 200;

/** frontmatter 最大读取行数（仅读头部以提升扫描效率）。 */
export const FRONTMATTER_MAX_LINES = 30;

/** 记忆文件扩展名。 */
export const MEMORY_FILE_EXTENSION = '.md';

// ============================================================================
// 路径计算
// ============================================================================

/**
 * 返回记忆目录绝对路径。
 *
 * @param homeDir 用户主目录，默认 os.homedir()
 * @returns ~/.codepilot/memory/
 */
export function getMemoryDir(homeDir: string = os.homedir()): string {
  return path.join(homeDir, '.codepilot', MEMORY_DIR_NAME);
}

/**
 * 返回记忆目录下指定文件的绝对路径。
 *
 * @param filename 文件名（如 "user_role.md"）
 * @param homeDir 用户主目录，默认 os.homedir()
 */
export function getMemoryFilePath(filename: string, homeDir: string = os.homedir()): string {
  return path.join(getMemoryDir(homeDir), filename);
}

/**
 * 返回 MEMORY.md 入口文件绝对路径。
 *
 * @param homeDir 用户主目录，默认 os.homedir()
 * @returns ~/.codepilot/memory/MEMORY.md
 */
export function getMemoryMdPath(homeDir: string = os.homedir()): string {
  return path.join(getMemoryDir(homeDir), MEMORY_MD_NAME);
}

/**
 * 判断文件路径是否为 MEMORY.md 入口文件。
 * 仅按文件名判断，不校验目录。
 */
export function isMemoryMdPath(filePath: string): boolean {
  return path.basename(filePath) === MEMORY_MD_NAME;
}

/**
 * 判断文件路径是否为记忆文件（.md 且非 MEMORY.md）。
 */
export function isMemoryFilePath(filePath: string): boolean {
  const name = path.basename(filePath);
  return name.endsWith(MEMORY_FILE_EXTENSION) && name !== MEMORY_MD_NAME;
}
