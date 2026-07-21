// @codepilot/core — 跨会话记忆增强（memdir）：记忆文件扫描
// 对应 Claude Code: src/memdir/memoryScan.ts (scanMemoryFiles) + memoryTypes.ts
//
// 扫描记忆目录下所有 .md 文件（递归），读取 frontmatter 头部，
// 返回按 mtime 新→旧排序的 header 列表（上限 MAX_MEMORY_FILES）。
//
// 设计要点（与 Claude Code 差异）:
// - frontmatter 解析：零依赖行解析器（不引入 js-yaml），仅支持扁平 key: value
//   （记忆文件 frontmatter 为扁平结构：name/description/type/createdAt/updatedAt/accessedAt）
// - 递归遍历：手动 walk（不用 readdir({recursive:true})），便于 Fs 注入与测试
// - 错误吞没：单个文件读取失败静默跳过（Promise.allSettled 语义），目录不存在返回空数组
// - mtimeMs 通过 stat 获取；stat 失败时回退到 frontmatter.updatedAt
import { Effect, Schema } from 'effect';
import { promises as fs, type Dirent } from 'node:fs';
import path from 'node:path';
import { MAX_MEMORY_FILES, FRONTMATTER_MAX_LINES, isMemoryFilePath } from './paths';
import { parseMemoryAge, type MemoryAge } from './memory-age';

// ============================================================================
// 错误类型（ADR-024: Schema.TaggedError）
// ============================================================================

/** memdir 模块操作错误。 */
export class MemdirError extends Schema.TaggedError<MemdirError>()('MemdirError', {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// 记忆类型分类（对应 Claude Code memoryTypes.ts 的 4 类）
// ============================================================================

export const MEMORY_TYPES = ['user', 'feedback', 'project', 'reference'] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

/**
 * 解析 frontmatter type 字段为 MemoryType。
 * 无效或缺失返回 undefined（兼容遗留文件）。
 */
export function parseMemoryType(raw: unknown): MemoryType | undefined {
  if (typeof raw !== 'string') return undefined;
  return MEMORY_TYPES.find((t) => t === raw);
}

// ============================================================================
// Frontmatter 解析（零依赖，仅扁平 key: value）
// ============================================================================

export interface ParsedMemoryFrontmatter {
  /** frontmatter 键值映射（扁平） */
  readonly frontmatter: Record<string, string>;
  /** frontmatter 之后的正文 */
  readonly body: string;
}

/**
 * 解析 markdown frontmatter（--- 分隔的 YAML 头部）。
 *
 * 仅支持扁平 `key: value` 行；不支持嵌套映射/数组/多行字符串。
 * 记忆文件的 frontmatter 均为扁平结构，足够使用且零依赖。
 *
 * @param content 文件内容
 * @param maxLines 仅解析前 maxLines 行的 frontmatter（提升扫描效率），默认 FRONTMATTER_MAX_LINES
 */
export function parseMemoryFrontmatter(
  content: string,
  maxLines: number = FRONTMATTER_MAX_LINES,
): ParsedMemoryFrontmatter {
  const frontmatter: Record<string, string> = {};
  const lines = content.split(/\r?\n/);

  if (lines.length === 0 || lines[0]!.trim() !== '---') {
    return { frontmatter, body: content };
  }

  let i = 1;
  let parsedLines = 0;
  while (i < lines.length && lines[i]!.trim() !== '---' && parsedLines < maxLines) {
    const line = lines[i]!;
    const colonIdx = line.indexOf(':');
    if (colonIdx !== -1) {
      const key = line.slice(0, colonIdx).trim();
      const value = line.slice(colonIdx + 1).trim();
      if (key) frontmatter[key] = value;
    }
    i++;
    parsedLines++;
  }

  // 跳过闭合 ---
  const bodyStart = i < lines.length && lines[i]!.trim() === '---' ? i + 1 : i;
  const body = lines.slice(bodyStart).join('\n');
  return { frontmatter, body };
}

// ============================================================================
// 数据模型
// ============================================================================

/** 扫描到的记忆文件头部信息。 */
export interface MemoryHeader {
  /** 相对于 memoryDir 的路径（含子目录时为相对路径） */
  readonly filename: string;
  /** 文件绝对路径 */
  readonly filePath: string;
  /** 最后修改时间（毫秒，来自 stat；缺失回退 frontmatter.updatedAt） */
  readonly mtimeMs: number;
  /** frontmatter.description（用于相关性判断） */
  readonly description: string | null;
  /** frontmatter.type */
  readonly type: MemoryType | undefined;
  /** frontmatter 时间戳三元组 */
  readonly age: MemoryAge;
}

// ============================================================================
// Fs 适配器（注入式，便于测试）
// ============================================================================

export interface MemoryScanFs {
  /** 读取目录条目（含类型信息）。 */
  readonly readdir: (dirPath: string) => Effect.Effect<ReadonlyArray<Dirent>, MemdirError>;
  /** 读取文件内容。 */
  readonly readFile: (filePath: string) => Effect.Effect<string, MemdirError>;
  /** 获取文件 stat（仅需 mtimeMs）。 */
  readonly stat: (filePath: string) => Effect.Effect<{ mtimeMs: number }, MemdirError>;
}

/** 默认 node:fs/promises 适配器。 */
export const nodeMemoryScanFs: MemoryScanFs = {
  readdir: (dirPath) =>
    Effect.tryPromise({
      try: () => fs.readdir(dirPath, { withFileTypes: true }),
      catch: (e) => new MemdirError({ message: `读取目录失败: ${dirPath}`, cause: e }),
    }),
  readFile: (filePath) =>
    Effect.tryPromise({
      try: () => fs.readFile(filePath, 'utf-8'),
      catch: (e) => new MemdirError({ message: `读取文件失败: ${filePath}`, cause: e }),
    }),
  stat: (filePath) =>
    Effect.tryPromise({
      try: async () => {
        const s = await fs.stat(filePath);
        return { mtimeMs: s.mtimeMs };
      },
      catch: (e) => new MemdirError({ message: `stat 失败: ${filePath}`, cause: e }),
    }),
};

// ============================================================================
// 递归扫描
// ============================================================================

/**
 * 递归收集目录下所有 .md 记忆文件路径（排除 MEMORY.md）。
 *
 * @param dir 当前目录
 * @param fsImpl Fs 适配器
 * @param prefix 相对路径前缀（用于递归拼接 filename）
 */
function collectMemoryFiles(
  dir: string,
  fsImpl: MemoryScanFs,
  prefix: string,
): Effect.Effect<ReadonlyArray<{ filename: string; filePath: string }>, MemdirError> {
  return Effect.gen(function* () {
    const entries = yield* fsImpl
      .readdir(dir)
      .pipe(Effect.catchAll(() => Effect.succeed([] as ReadonlyArray<Dirent>)));

    const results: { filename: string; filePath: string }[] = [];
    for (const entry of entries) {
      const filePath = path.join(dir, entry.name);
      const relName = prefix ? `${prefix}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        const sub = yield* collectMemoryFiles(filePath, fsImpl, relName);
        results.push(...sub);
      } else if (entry.isFile() && isMemoryFilePath(entry.name)) {
        results.push({ filename: relName, filePath });
      }
    }
    return results;
  });
}

/**
 * 扫描记忆目录下所有 .md 文件，读取 frontmatter，返回 header 列表。
 *
 * - 递归扫描子目录
 * - 排除 MEMORY.md（入口文件，由 loadMemoryMd 单独加载）
 * - 单文件读取失败静默跳过
 * - 按 mtimeMs 新→旧排序，截断至 MAX_MEMORY_FILES
 *
 * @param memoryDir 记忆目录绝对路径
 * @param fsImpl Fs 适配器，默认 nodeMemoryScanFs
 */
export function scanMemoryFiles(
  memoryDir: string,
  fsImpl: MemoryScanFs = nodeMemoryScanFs,
): Effect.Effect<ReadonlyArray<MemoryHeader>, MemdirError> {
  return Effect.gen(function* () {
    const files = yield* collectMemoryFiles(memoryDir, fsImpl, '');

    const headerResults: MemoryHeader[] = [];
    for (const { filename, filePath } of files) {
      // 读取文件（失败静默跳过）
      const content = yield* fsImpl
        .readFile(filePath)
        .pipe(Effect.catchAll(() => Effect.succeed('')));
      if (!content.trim()) continue;

      const { frontmatter } = parseMemoryFrontmatter(content);
      const age = parseMemoryAge(frontmatter);

      // mtime：stat 失败回退 frontmatter.updatedAt
      const statResult = yield* fsImpl.stat(filePath).pipe(
        Effect.catchAll(() =>
          Effect.succeed({
            mtimeMs: age.updatedAt ? Date.parse(age.updatedAt) || 0 : 0,
          }),
        ),
      );

      const description = frontmatter.description ?? null;
      const type = parseMemoryType(frontmatter.type);

      headerResults.push({
        filename,
        filePath,
        mtimeMs: statResult.mtimeMs,
        description,
        type,
        age,
      });
    }

    // 按 mtime 新→旧排序，截断
    return headerResults.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_MEMORY_FILES);
  });
}

// ============================================================================
// Manifest 渲染
// ============================================================================

/**
 * 将 header 列表格式化为文本清单（用于相关性选择的 prompt 输入）。
 * 格式: `- [type] filename (timestamp): description`
 */
export function formatMemoryManifest(headers: ReadonlyArray<MemoryHeader>): string {
  return headers
    .map((m) => {
      const tag = m.type ? `[${m.type}] ` : '';
      const ts = m.mtimeMs > 0 ? new Date(m.mtimeMs).toISOString() : 'unknown';
      return m.description
        ? `- ${tag}${m.filename} (${ts}): ${m.description}`
        : `- ${tag}${m.filename} (${ts})`;
    })
    .join('\n');
}
