/**
 * TruncateService — 工具输出截断服务（对齐 OpenCode tool/truncate.ts）。
 *
 * 设计要点：
 * - 当工具输出超过限制（行数/字节），将完整输出写入临时文件，返回预览 + 文件路径提示
 * - 支持 head（保留开头）和 tail（保留末尾）两种截断方向
 * - 临时文件有 7 天保留期，后台定时清理
 * - 通过 Effect.serviceOption 可选注入，未装配时降级为简单截断
 *
 * 截断算法（对齐 OpenCode）：
 * - 同时检查行数（MAX_LINES=2000）和字节（MAX_BYTES=50KB）
 * - 超出任一限制时触发截断
 * - 截断后写入完整内容到临时文件，返回预览 + 提示文本
 * - 提示文本引导 LLM 使用 Grep/Read 工具查看完整输出
 *
 * 全盘 Effect-TS（ADR-024）：Context.Tag + Layer.effect + Effect.scoped。
 */
import { Context, Duration, Effect, Layer, Schedule, Schema } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import * as nodeCrypto from 'node:crypto';

// ============================================================================
// 常量（对齐 OpenCode truncate.ts）
// ============================================================================

/** 默认最大行数。 */
export const MAX_LINES = 2000;

/** 默认最大字节数（50KB）。 */
export const MAX_BYTES = 50 * 1024;

/** 临时文件保留期（7 天）。 */
export const RETENTION_MS = Duration.toMillis(Duration.days(7));

/** 截断文件存储目录。 */
export const TRUNCATION_DIR = nodePath.join(nodeOs.tmpdir(), 'codepilot', 'tool-output');

// ============================================================================
// 简单字符截断（P4-6 — 按工具分类的 maxResultSizeChars 截断）
// ============================================================================

/**
 * 按 maxChars 尾部截断文本（P4-6）。
 *
 * 与 TruncateService（文件存储型）互补：本函数为纯函数，无副作用，
 * 用于在工具 execute 末尾或执行器中对 output 做简单的字符级截断。
 *
 * 截断时尾部追加 `... [truncated N chars]` 提示（N 为被截去的字符数）。
 *
 * @param text - 原始文本
 * @param maxChars - 最大字符数（<=0 视为不截断）
 * @returns 截断后的文本
 */
export function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 0 || text.length <= maxChars) return text;
  const removed = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n... [truncated ${removed} chars]`;
}

// ============================================================================
// 类型定义
// ============================================================================

/** 截断结果。 */
export type TruncateResult =
  | { readonly content: string; readonly truncated: false }
  | { readonly content: string; readonly truncated: true; readonly outputPath: string };

/** 截断选项。 */
export interface TruncateOptions {
  /** 最大行数（默认 MAX_LINES）。 */
  readonly maxLines?: number;
  /** 最大字节数（默认 MAX_BYTES）。 */
  readonly maxBytes?: number;
  /** 截断方向：head 保留开头，tail 保留末尾。 */
  readonly direction?: 'head' | 'tail';
}

/** 截断错误。 */
export class TruncateError extends Schema.TaggedError<TruncateError>()('TruncateError', {
  message: Schema.String,
}) {}

// ============================================================================
// TruncateService — Context.Tag Service
// ============================================================================

export interface TruncateInterface {
  /** 清理过期的截断文件。 */
  readonly cleanup: () => Effect.Effect<void, TruncateError>;
  /** 将文本写入截断文件，返回文件路径。 */
  readonly write: (text: string) => Effect.Effect<string, TruncateError>;
  /**
   * 截断输出。
   *
   * 当输出在限制内时原样返回；否则写入完整内容到临时文件，
   * 返回预览 + 文件路径提示。
   */
  readonly output: (
    text: string,
    options?: TruncateOptions,
  ) => Effect.Effect<TruncateResult, TruncateError>;
  /** 获取当前截断限制。 */
  readonly limits: () => Effect.Effect<
    { readonly maxLines: number; readonly maxBytes: number },
    never
  >;
}

/**
 * TruncateService — 工具输出截断服务。
 *
 * 对齐 OpenCode 的 Truncate.Service：
 * - output(): 检查行数/字节限制，超出时写入文件并返回预览
 * - write(): 写入完整文本到临时文件
 * - cleanup(): 清理过期文件（7天保留期）
 * - limits(): 返回当前限制配置
 */
export class TruncateService extends Context.Tag('TruncateService')<
  TruncateService,
  TruncateInterface
>() {}

// ============================================================================
// 辅助函数
// ============================================================================

/** 生成唯一文件名（时间戳 + 随机）。 */
function generateFileName(): string {
  const ts = Date.now().toString(36);
  const rand = nodeCrypto.randomBytes(8).toString('hex');
  return `tool_${ts}_${rand}.txt`;
}

/** 计算字符串的 UTF-8 字节长度。 */
function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf-8');
}

/**
 * 执行 head/tail 截断（核心算法，对齐 OpenCode）。
 *
 * @param text - 原始文本
 * @param maxLines - 最大行数
 * @param maxBytes - 最大字节数
 * @param direction - 截断方向
 * @returns 截断后的预览文本和被截断的统计信息
 */
function doTruncate(
  text: string,
  maxLines: number,
  maxBytes: number,
  direction: 'head' | 'tail',
): { preview: string; removed: number; unit: 'bytes' | 'lines' } {
  const lines = text.split('\n');
  const totalBytes = byteLength(text);

  if (lines.length <= maxLines && totalBytes <= maxBytes) {
    return { preview: text, removed: 0, unit: 'lines' };
  }

  const out: string[] = [];
  let bytes = 0;
  let hitBytes = false;

  if (direction === 'head') {
    for (let i = 0; i < lines.length && i < maxLines; i++) {
      const size = byteLength(lines[i]) + (i > 0 ? 1 : 0);
      if (bytes + size > maxBytes) {
        hitBytes = true;
        break;
      }
      out.push(lines[i]);
      bytes += size;
    }
  } else {
    for (let i = lines.length - 1; i >= 0 && out.length < maxLines; i--) {
      const size = byteLength(lines[i]) + (out.length > 0 ? 1 : 0);
      if (bytes + size > maxBytes) {
        hitBytes = true;
        break;
      }
      out.unshift(lines[i]);
      bytes += size;
    }
  }

  const removed = hitBytes ? totalBytes - bytes : lines.length - out.length;
  const unit: 'bytes' | 'lines' = hitBytes ? 'bytes' : 'lines';
  return { preview: out.join('\n'), removed, unit };
}

/** 截断提示文本（引导 LLM 使用工具查看完整输出）。 */
function buildHint(outputPath: string): string {
  return [
    `The tool call succeeded but the output was truncated. Full output saved to: ${outputPath}`,
    'Use Grep to search the full content or Read with offset/limit to view specific sections.',
  ].join('\n');
}

// ============================================================================
// TruncateServiceLive — 默认实现
// ============================================================================

/**
 * TruncateServiceLive — 基于文件系统的截断服务实现。
 *
 * 依赖：Node.js fs/promises（直接导入，无需额外 Service 注入）。
 *
 * 行为：
 * - output(): 检查行数/字节，超出时写入完整内容到 TRUNCATION_DIR，返回预览 + 提示
 * - write(): 确保目录存在，写入文件
 * - cleanup(): 扫描 TRUNCATION_DIR，删除超过保留期的文件
 * - limits(): 返回默认限制（未来可从 ConfigManager 读取）
 *
 * 后台清理：
 * - 启动时立即执行一次清理
 * - 之后每小时执行一次（Schedule.spaced）
 * - 清理失败仅记录日志，不影响服务可用性
 */
export const TruncateServiceLive = Layer.scoped(
  TruncateService,
  Effect.gen(function* () {
    // ------------------------------------------------------------------
    // cleanup — 清理过期截断文件
    // ------------------------------------------------------------------
    const cleanup = Effect.fn('Truncate.cleanup')(function* () {
      const entries = yield* Effect.tryPromise({
        try: () => nodeFs.readdir(TRUNCATION_DIR),
        catch: () =>
          new TruncateError({ message: `Failed to read truncation dir: ${TRUNCATION_DIR}` }),
      }).pipe(Effect.catchAll(() => Effect.succeed([] as string[])));

      const now = Date.now();
      for (const entry of entries) {
        if (!entry.startsWith('tool_')) continue;
        const filePath = nodePath.join(TRUNCATION_DIR, entry);
        const stat = yield* Effect.tryPromise({
          try: () => nodeFs.stat(filePath),
          catch: () => null,
        }).pipe(Effect.catchAll(() => Effect.succeed(null)));
        if (!stat) continue;
        if (now - stat.mtimeMs < RETENTION_MS) continue;
        yield* Effect.tryPromise({
          try: () => nodeFs.unlink(filePath),
          catch: () => undefined,
        }).pipe(Effect.catchAll(() => Effect.void));
      }
    });

    // ------------------------------------------------------------------
    // write — 写入完整文本到截断文件
    // ------------------------------------------------------------------
    const write = Effect.fn('Truncate.write')(function* (text: string) {
      const fileName = generateFileName();
      const filePath = nodePath.join(TRUNCATION_DIR, fileName);
      yield* Effect.tryPromise({
        try: async () => {
          await nodeFs.mkdir(TRUNCATION_DIR, { recursive: true });
          await nodeFs.writeFile(filePath, text, 'utf-8');
        },
        catch: (e) =>
          new TruncateError({
            message: `Failed to write truncation file: ${filePath} — ${String(e)}`,
          }),
      });
      return filePath;
    });

    // ------------------------------------------------------------------
    // limits — 返回截断限制
    // ------------------------------------------------------------------
    const limits = Effect.fn('Truncate.limits')(function* () {
      // 未来可从 ConfigManager 读取 tool_output.max_lines / max_bytes
      return { maxLines: MAX_LINES, maxBytes: MAX_BYTES } as const;
    });

    // ------------------------------------------------------------------
    // output — 截断输出
    // ------------------------------------------------------------------
    const output = Effect.fn('Truncate.output')(function* (
      text: string,
      options: TruncateOptions = {},
    ) {
      const resolved = yield* limits();
      const maxLines = options.maxLines ?? resolved.maxLines;
      const maxBytes = options.maxBytes ?? resolved.maxBytes;
      const direction = options.direction ?? 'head';

      const lines = text.split('\n');
      const totalBytes = byteLength(text);

      // 在限制内 — 原样返回
      if (lines.length <= maxLines && totalBytes <= maxBytes) {
        return { content: text, truncated: false } as const;
      }

      // 超出限制 — 截断 + 写入完整文件
      const { preview, removed, unit } = doTruncate(text, maxLines, maxBytes, direction);
      const filePath = yield* write(text);
      const hint = buildHint(filePath);

      const content =
        direction === 'head'
          ? `${preview}\n\n...${removed} ${unit} truncated...\n\n${hint}`
          : `...${removed} ${unit} truncated...\n\n${hint}\n\n${preview}`;

      return {
        content,
        truncated: true,
        outputPath: filePath,
      } as const;
    });

    // ------------------------------------------------------------------
    // 后台定时清理（每小时一次，启动后 1 分钟开始）
    // ------------------------------------------------------------------
    yield* cleanup().pipe(
      Effect.catchAllCause((cause) =>
        Effect.logError('[TruncateService] cleanup failed', { cause: String(cause) }),
      ),
      Effect.repeat(Schedule.spaced(Duration.hours(1))),
      Effect.delay(Duration.minutes(1)),
      Effect.forkScoped,
    );

    return TruncateService.of({ cleanup, write, output, limits });
  }),
);

// ============================================================================
// 降级实现（不写入文件，仅简单截断）
// ============================================================================

/**
 * TruncateServiceNoopLive — 降级实现（不写入文件）。
 *
 * 用于不需要文件存储的场景（如测试）。
 * 仅执行简单的字符截断，不写入临时文件。
 */
export const TruncateServiceNoopLive = Layer.effect(
  TruncateService,
  Effect.gen(function* () {
    return TruncateService.of({
      cleanup: () => Effect.void,
      write: () => Effect.succeed('<noop>'),
      limits: () => Effect.succeed({ maxLines: MAX_LINES, maxBytes: MAX_BYTES }),
      output: (text, options = {}) =>
        Effect.gen(function* () {
          const maxLines = options.maxLines ?? MAX_LINES;
          const maxBytes = options.maxBytes ?? MAX_BYTES;
          const direction = options.direction ?? 'head';
          const lines = text.split('\n');
          const totalBytes = byteLength(text);

          if (lines.length <= maxLines && totalBytes <= maxBytes) {
            return { content: text, truncated: false } as const;
          }

          const { preview, removed, unit } = doTruncate(text, maxLines, maxBytes, direction);
          const notice = `\n\n...${removed} ${unit} truncated...`;
          return {
            content: direction === 'head' ? `${preview}${notice}` : `${notice}\n\n${preview}`,
            truncated: true,
            outputPath: '<noop>',
          } as const;
        }),
    });
  }),
);
