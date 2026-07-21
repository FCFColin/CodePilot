import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import { Effect } from 'effect';
import { ReadInput, toInputSchema } from '@codepilot/tool';
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from '@codepilot/tool';
import { decodeInput as makeDecoder, guardPathWithSandbox } from '@codepilot/tool';
import type { ToolV2 } from '@codepilot/tool';
import type { SandboxService } from '@codepilot/security';
import { makeV2FromLegacy } from '../registry/v2-bridge';

/**
 * Read tool — read a text file with optional offset/limit, or list a
 * directory page. Minimal V2 port of the OpenCode read tool; uses Node.js
 * fs/promises directly to avoid Layer dependencies in tests.
 */

export const name = 'read';
const DEFAULT_LIMIT = 2000;
const MAX_LINE_LENGTH = 2000;

export const description = `Read a text file by absolute or relative path. Returns up to ${DEFAULT_LIMIT} lines starting from the given offset (1-based). If the path is a directory, lists its entries. Relative paths resolve from ctx.workdir or process.cwd().`;

const decodeInput = makeDecoder(name, ReadInput);

const stat = (
  target: string,
): Effect.Effect<'file' | 'directory' | 'other', NodeJS.ErrnoException> =>
  Effect.gen(function* () {
    const stats = yield* Effect.tryPromise({
      try: () => fsPromises.stat(target),
      catch: (err) => err as NodeJS.ErrnoException,
    });
    if (stats.isFile()) return 'file';
    if (stats.isDirectory()) return 'directory';
    return 'other';
  });

const readFile = (
  target: string,
  offset: number,
  limit: number,
): Effect.Effect<string, ToolError> =>
  Effect.gen(function* () {
    const content = yield* Effect.tryPromise({
      try: () => fsPromises.readFile(target, 'utf8'),
      catch: (err) => ToolError.execution(name, `Unable to read ${target}: ${String(err)}`, err),
    });
    const lines = content.split('\n');
    const start = Math.max(0, (offset ?? 1) - 1);
    const end = Math.min(lines.length, start + (limit ?? DEFAULT_LIMIT));
    const slice = lines.slice(start, end);
    const formatted = slice
      .map((line, idx) => {
        const lineNo = start + idx + 1;
        const truncated =
          line.length > MAX_LINE_LENGTH ? line.slice(0, MAX_LINE_LENGTH) + '...' : line;
        return `${String(lineNo).padStart(6)}\t${truncated}`;
      })
      .join('\n');
    const header = `${path.basename(target)} (lines ${start + 1}-${end} of ${lines.length})`;
    const trailer = end < lines.length ? `\n... (${lines.length - end} more lines)` : '';
    return `${header}\n${formatted}${trailer}`;
  });

const listDir = (target: string): Effect.Effect<string, ToolError> =>
  Effect.gen(function* () {
    const entries = yield* Effect.tryPromise({
      try: () => fsPromises.readdir(target, { withFileTypes: true }),
      catch: (err) => ToolError.execution(name, `Unable to list ${target}: ${String(err)}`, err),
    });
    const lines = entries.map((entry) => {
      const type = entry.isDirectory() ? 'dir ' : entry.isFile() ? 'file' : '    ';
      return `${type}\t${entry.name}`;
    });
    return `${path.basename(target) || target} (${entries.length} entries)\n${lines.join('\n')}`;
  });

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    const target = yield* guardPathWithSandbox(input.path, ctx, 'read', name);

    const type = yield* stat(target).pipe(
      Effect.mapError((err) =>
        ToolError.execution(name, `Unable to stat ${target}: ${err.message}`, err),
      ),
    );

    if (type === 'directory') {
      const output = yield* listDir(target);
      return textResult(output, { metadata: { type: 'directory', path: target } });
    }
    if (type !== 'file') {
      return yield* Effect.fail(
        ToolError.execution(name, `Path is neither file nor directory: ${target}`),
      );
    }

    const output = yield* readFile(target, input.offset ?? 1, input.limit ?? DEFAULT_LIMIT);
    return textResult(output, { metadata: { type: 'file', path: target } });
  });
}

export const ReadTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(ReadInput),
  execute,
  // Phase 3: 控制特性
  isConcurrencySafe: () => true,
  isReadOnly: () => true,
  isDestructive: () => false,
  maxResultSizeChars: Infinity, // read 不截断（已分页）
  // Phase 3: 渲染提示
  getActivityDescription: (input) => {
    const p = (input as Record<string, unknown>)?.path;
    return p ? `Reading ${String(p)}` : null;
  },
};

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * Read tool V2 — 通过 Tool.make 构造的 opaque ToolV2。
 *
 * 集成 ManagedFiles（managedFiles: true）：read 大文件时，若 output 超过 100KB 阈值，
 * 写入 Managed File 并返回 `managed://<id>` URI，避免 LLM context 爆炸。
 * （legacy maxResultSizeChars: Infinity 不截断，V2 通过 ManagedFiles 兜底）
 */
export const ReadToolV2: ToolV2<typeof ReadInput.Type, unknown> = makeV2FromLegacy({
  name,
  description,
  input: ReadInput,
  execute,
  managedFiles: true,
});
