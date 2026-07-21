// @codepilot/core — 跨会话记忆增强（memdir）：MEMORY.md 入口点
// 对应 Claude Code: src/memdir/memdir.ts (truncateEntrypointContent + buildMemoryPrompt)
//
// MEMORY.md 是记忆系统的索引入口文件，始终加载到对话上下文中。
// 限制: 200 行 / 25KB（防止索引膨胀吃掉上下文预算）。
//
// @include 指令复用 claudemd-loader 的 processMemoryFile：
// - 语法 @path / @./relative / @~/home / @/absolute
// - 递归展开，循环检测，深度限制
// - 被引用文件内容拼接到主文件之前
//
// 设计要点（与 Claude Code 差异）:
// - 截断逻辑：先按行截断（自然边界），再按字节在最后一个换行处截断（不切断行）
// - @include 展开后整体截断（而非逐文件截断）
// - 文件不存在返回空内容（非错误）
import { Effect } from 'effect';
import path from 'node:path';
import {
  ClaudeMdError,
  processMemoryFile,
  type ClaudeMdFs,
  nodeClaudeMdFs,
} from '../claudemd-loader';
import { MemdirError } from './memory-scan';
import { MAX_ENTRYPOINT_LINES, MAX_ENTRYPOINT_BYTES, MEMORY_MD_NAME } from './paths';

// ============================================================================
// 截断
// ============================================================================

/** 截断结果。 */
export interface EntrypointTruncation {
  /** 截断后的内容（可能含尾部警告） */
  readonly content: string;
  /** 原始行数 */
  readonly lineCount: number;
  /** 原始字节数 */
  readonly byteCount: number;
  /** 是否触发行数限制 */
  readonly wasLineTruncated: boolean;
  /** 是否触发字节数限制 */
  readonly wasByteTruncated: boolean;
}

/**
 * 将 MEMORY.md 内容截断至行数与字节限制。
 *
 * - 先按行截断（MAX_ENTRYPOINT_LINES，自然边界）
 * - 再按字节截断（MAX_ENTRYPOINT_BYTES，在最后一个换行处切断，不切半行）
 * - 触发任一限制时追加 WARNING 说明
 *
 * @param raw 原始内容
 */
export function truncateEntrypointContent(raw: string): EntrypointTruncation {
  const trimmed = raw.trim();
  const contentLines = trimmed.split('\n');
  const lineCount = contentLines.length;
  const byteCount = trimmed.length;

  const wasLineTruncated = lineCount > MAX_ENTRYPOINT_LINES;
  const wasByteTruncated = byteCount > MAX_ENTRYPOINT_BYTES;

  if (!wasLineTruncated && !wasByteTruncated) {
    return { content: trimmed, lineCount, byteCount, wasLineTruncated, wasByteTruncated };
  }

  let truncated = wasLineTruncated
    ? contentLines.slice(0, MAX_ENTRYPOINT_LINES).join('\n')
    : trimmed;

  if (truncated.length > MAX_ENTRYPOINT_BYTES) {
    const cutAt = truncated.lastIndexOf('\n', MAX_ENTRYPOINT_BYTES);
    truncated = truncated.slice(0, cutAt > 0 ? cutAt : MAX_ENTRYPOINT_BYTES);
  }

  const reason =
    wasByteTruncated && !wasLineTruncated
      ? `${byteCount} bytes (limit: ${MAX_ENTRYPOINT_BYTES}) — index entries are too long`
      : wasLineTruncated && !wasByteTruncated
        ? `${lineCount} lines (limit: ${MAX_ENTRYPOINT_LINES})`
        : `${lineCount} lines and ${byteCount} bytes`;

  return {
    content:
      truncated +
      `\n\n> WARNING: ${MEMORY_MD_NAME} is ${reason}. Only part of it was loaded. Keep index entries to one line under ~200 chars; move detail into topic files.`,
    lineCount,
    byteCount,
    wasLineTruncated,
    wasByteTruncated,
  };
}

// ============================================================================
// 加载 MEMORY.md
// ============================================================================

/** loadMemoryMd 返回内容。 */
export interface MemoryMdContent {
  /** 截断后的内容（含 @include 展开） */
  readonly content: string;
  /** 原始行数 */
  readonly lineCount: number;
  /** 原始字节数 */
  readonly byteCount: number;
  /** 是否截断 */
  readonly wasLineTruncated: boolean;
  readonly wasByteTruncated: boolean;
  /** 已加载的 @include 引用路径（绝对路径） */
  readonly includes: ReadonlyArray<string>;
  /** MEMORY.md 是否存在 */
  readonly exists: boolean;
}

/** loadMemoryMd 选项。 */
export interface LoadMemoryMdOptions {
  /** Fs 适配器，默认 nodeClaudeMdFs */
  readonly fs?: ClaudeMdFs;
  /** 用户主目录（解析 @~/ 路径），默认 process.cwd() 同 claudemd-loader */
  readonly homeDir?: string;
}

/**
 * 加载 MEMORY.md 入口文件。
 *
 * - 读取 <memoryDir>/MEMORY.md
 * - 展开 @include 引用（复用 claudemd-loader processMemoryFile）
 * - 拼接 include 文件内容 + 主文件内容
 * - 截断至 200 行 / 25KB
 * - 文件不存在返回空内容（exists=false，非错误）
 *
 * @param memoryDir 记忆目录绝对路径（含 MEMORY.md）
 * @param options 加载选项
 */
export function loadMemoryMd(
  memoryDir: string,
  options: LoadMemoryMdOptions = {},
): Effect.Effect<MemoryMdContent, MemdirError> {
  return Effect.gen(function* () {
    const fsImpl = options.fs ?? nodeClaudeMdFs;
    const homeDir = options.homeDir ?? process.cwd();
    const entryPath = path.join(memoryDir, MEMORY_MD_NAME);

    // 复用 claudemd-loader 的 @include 递归展开
    // type="local" 仅作占位（processMemoryFile 需要 ClaudeMdType 参数）
    const files = yield* processMemoryFile(
      entryPath,
      'local',
      new Set<string>(),
      0,
      undefined,
      fsImpl,
      homeDir,
    ).pipe(
      Effect.mapError(
        (e: ClaudeMdError) => new MemdirError({ message: e.message, cause: e.cause }),
      ),
    );

    // 文件不存在（processMemoryFile 返回空数组）
    if (files.length === 0) {
      return {
        content: '',
        lineCount: 0,
        byteCount: 0,
        wasLineTruncated: false,
        wasByteTruncated: false,
        includes: [],
        exists: false,
      };
    }

    // 拼接：include 文件在前，主文件在后（processMemoryFile 已保证此顺序）
    // 提取 @include 路径（排除主文件自身）
    const includes = files.filter((f) => f.parent !== undefined).map((f) => f.path);

    const combined = files.map((f) => f.content).join('\n\n');

    const truncation = truncateEntrypointContent(combined);

    return {
      content: truncation.content,
      lineCount: truncation.lineCount,
      byteCount: truncation.byteCount,
      wasLineTruncated: truncation.wasLineTruncated,
      wasByteTruncated: truncation.wasByteTruncated,
      includes,
      exists: true,
    };
  });
}
