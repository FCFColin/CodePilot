import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import { Effect } from 'effect';
import { WriteInput, toInputSchema } from '@codepilot/tool';
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from '@codepilot/tool';
import { decodeInput as makeDecoder, guardPathWithSandbox } from '@codepilot/tool';
import type { ToolV2 } from '@codepilot/tool';
import type { SandboxService } from '@codepilot/security';
import { makeV2FromLegacy } from '../registry/v2-bridge';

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

export const WriteTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(WriteInput),
  execute,
  isConcurrencySafe: () => false,
  isReadOnly: () => false,
  isDestructive: () => false,
  maxResultSizeChars: 1000,
  getActivityDescription: (input) => {
    const p = (input as Record<string, unknown>)?.path;
    return p ? `Writing ${String(p)}` : null;
  },
};

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * Write tool V2 — 通过 Tool.make 构造的 opaque ToolV2。
 *
 * 未集成 ManagedFiles（write output 为状态信息，maxResultSizeChars: 1000，不会超阈值）。
 */
export const WriteToolV2: ToolV2<typeof WriteInput.Type, unknown> = makeV2FromLegacy({
  name,
  description,
  input: WriteInput,
  execute,
});
