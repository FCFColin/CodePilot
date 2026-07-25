import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import { Effect, Schema } from 'effect';
import { WriteInput } from '../../tool-framework';
import { Tool, ToolContext, ToolError, ToolResult, textResult } from '../../tool-framework';
import { decodeInput as makeDecoder, guardPathWithSandbox } from '../../tool-framework';
import type { ToolV2 } from '../../tool-framework';
import { SandboxService } from '@codepilot/security';

/**
 * Write tool — write content to a file, creating parent directories if
 * requested. Minimal V2 port of the OpenCode write tool.
 */

export const name = 'write';

export const description = `Write content to a file. Relative paths resolve from ctx.workdir or process.cwd(). Parent directories are created by default. Overwrites existing files.`;

const decodeInput = makeDecoder(name, WriteInput);

const fileExists = (target: string): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const result = yield* Effect.tryPromise({
      try: async () => {
        await fsPromises.access(target);
        return true;
      },
      catch: () => false,
    });
    return result;
  }).pipe(Effect.catchAll(() => Effect.succeed(false)));

const ensureDir = (target: string): Effect.Effect<void, NodeJS.ErrnoException> =>
  Effect.tryPromise({
    try: async () => {
      await fsPromises.mkdir(path.dirname(target), { recursive: true });
    },
    catch: (err) => err as NodeJS.ErrnoException,
  });

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    const target = yield* guardPathWithSandbox(input.path, ctx, 'write', name);

    const existed = yield* fileExists(target);
    const createDirs = input.createDirs ?? true;

    if (createDirs) {
      yield* ensureDir(target).pipe(
        Effect.mapError((err) =>
          ToolError.execution(
            name,
            `Unable to create directory for ${target}: ${err.message}`,
            err,
          ),
        ),
      );
    }

    yield* Effect.tryPromise({
      try: () => fsPromises.writeFile(target, input.content, 'utf8'),
      catch: (err) => ToolError.execution(name, `Unable to write ${target}: ${String(err)}`, err),
    });

    return textResult(`${existed ? 'Wrote' : 'Created'} file successfully: ${target}`, {
      metadata: {
        operation: 'write',
        target,
        existed,
        bytes: Buffer.byteLength(input.content, 'utf8'),
      },
    });
  });
}

// ============================================================================
// V2 Tool Definition（P2-C-1: 原生 Tool.make 构造，不再经 makeV2FromLegacy）
// ============================================================================

/**
 * Write tool V2 — 原生 Tool.make 构造的 opaque ToolV2。
 *
 * 原生 V2 实现：直接实现 ToolV2 接口，不经过 makeV2FromLegacy。
 * - execute 接收已解码输入（WriteInput.Type）+ V2 ToolCallContext
 * - 路径解析使用 ctx.workdir（V2 上下文），沙箱校验直接调用 SandboxService（operation='write'）
 * - 未集成 ManagedFiles（write output 为状态信息，不会超阈值）
 *
 * legacy V1 `execute` 仍导出，向后兼容。
 */
export const WriteToolV2: ToolV2<typeof WriteInput.Type, unknown> = Tool.make({
  name,
  description,
  input: WriteInput,
  output: Schema.Unknown,
  execute: (input, ctx) =>
    Effect.gen(function* () {
      const workdir = ctx.workdir ?? process.cwd();
      const resolved = path.isAbsolute(input.path)
        ? input.path
        : path.resolve(workdir, input.path);
      const sandbox = yield* SandboxService;
      const pathCheck = yield* sandbox
        .validatePath(resolved, 'write')
        .pipe(Effect.catchAll((e) => Effect.succeed({ isSafe: false, reason: e.message })));
      if (!pathCheck.isSafe) {
        return yield* Effect.fail(
          ToolError.permission(name, `Path rejected by sandbox: ${pathCheck.reason}`),
        );
      }
      const target = resolved;

      const existed = yield* fileExists(target);
      const createDirs = input.createDirs ?? true;

      if (createDirs) {
        yield* ensureDir(target).pipe(
          Effect.mapError((err) =>
            ToolError.execution(
              name,
              `Unable to create directory for ${target}: ${err.message}`,
              err,
            ),
          ),
        );
      }

      yield* Effect.tryPromise({
        try: () => fsPromises.writeFile(target, input.content, 'utf8'),
        catch: (err) => ToolError.execution(name, `Unable to write ${target}: ${String(err)}`, err),
      });

      return textResult(`${existed ? 'Wrote' : 'Created'} file successfully: ${target}`, {
        metadata: {
          operation: 'write',
          target,
          existed,
          bytes: Buffer.byteLength(input.content, 'utf8'),
        },
      });
    }),
});