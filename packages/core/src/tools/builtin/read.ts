import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import { Effect, Schema } from 'effect';
import { ReadInput } from '../../tool-framework';
import { Tool, ToolContext, ToolError, ToolResult, textResult } from '../../tool-framework';
import { decodeInput as makeDecoder, guardPathWithSandbox } from '../../tool-framework';
import type { ToolV2 } from '../../tool-framework';
import { SandboxService } from '@codepilot/security';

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

// ============================================================================
// V2 Tool Definition（P2-C-1: 原生 Tool.make 构造，不再经 makeV2FromLegacy）
// ============================================================================

/**
 * Read tool V2 — 原生 Tool.make 构造的 opaque ToolV2。
 *
 * 原生 V2 实现：直接实现 ToolV2 接口，不经过 makeV2FromLegacy。
 * - execute 接收已解码输入（ReadInput.Type）+ V2 ToolCallContext
 * - 路径解析使用 ctx.workdir（V2 上下文），沙箱校验直接调用 SandboxService
 * - 暂不集成 ManagedFiles（V2 原生 ManagedFiles API 待落地，参考 glob pilot 决策）；
 *   read 输出受 DEFAULT_LIMIT (2000) 行上限约束，大文件超出部分由 offset/limit 分页。
 *
 * legacy V1 `execute` 仍导出，向后兼容（测试与 ToolRegistry 适配层共用）。
 */
export const ReadToolV2: ToolV2<typeof ReadInput.Type, unknown> = Tool.make({
  name,
  description,
  input: ReadInput,
  output: Schema.Unknown,
  execute: (input, ctx) =>
    Effect.gen(function* () {
      const workdir = ctx.workdir ?? process.cwd();
      const resolved = path.isAbsolute(input.path)
        ? input.path
        : path.resolve(workdir, input.path);
      const sandbox = yield* SandboxService;
      const pathCheck = yield* sandbox
        .validatePath(resolved, 'read')
        .pipe(Effect.catchAll((e) => Effect.succeed({ isSafe: false, reason: e.message })));
      if (!pathCheck.isSafe) {
        return yield* Effect.fail(
          ToolError.permission(name, `Path rejected by sandbox: ${pathCheck.reason}`),
        );
      }

      const type = yield* stat(resolved).pipe(
        Effect.mapError((err) =>
          ToolError.execution(name, `Unable to stat ${resolved}: ${err.message}`, err),
        ),
      );

      if (type === 'directory') {
        const output = yield* listDir(resolved);
        return textResult(output, { metadata: { type: 'directory', path: resolved } });
      }
      if (type !== 'file') {
        return yield* Effect.fail(
          ToolError.execution(name, `Path is neither file nor directory: ${resolved}`),
        );
      }

      const output = yield* readFile(resolved, input.offset ?? 1, input.limit ?? DEFAULT_LIMIT);
      return textResult(output, { metadata: { type: 'file', path: resolved } });
    }),
});
