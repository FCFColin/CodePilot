import { promises as fsPromises, statSync } from 'node:fs';
import path from 'node:path';
import { Effect, Schema } from 'effect';
import { EditInput } from '../../tool-framework';
import { Tool, ToolContext, ToolError, ToolResult, textResult } from '../../tool-framework';
import { decodeInput as makeDecoder, guardPathWithSandbox } from '../../tool-framework';
import type { ToolV2 } from '../../tool-framework';
import { SandboxService } from '@codepilot/security';

/**
 * Edit tool — replace exact text in a file. Mirrors OpenCode's edit tool
 * semantics: oldString must match exactly (including whitespace); if
 * multiple matches are found, replaceAll must be set or the call fails.
 * Uses Node.js fs/promises directly to keep tests Layer-free.
 */

export const name = 'edit';

export const description = `Replace exact text in one file. oldString must match exactly (including whitespace and indentation). If multiple matches are found, set replaceAll=true or provide more surrounding context. Relative paths resolve from ctx.workdir or process.cwd().`;

const decodeInput = makeDecoder(name, EditInput);

const countOccurrences = (content: string, search: string): number => {
  if (search === '') return 0;
  let count = 0;
  let offset = 0;
  while ((offset = content.indexOf(search, offset)) !== -1) {
    count++;
    offset += search.length;
  }
  return count;
};

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    if (input.oldString === input.newString) {
      return yield* Effect.fail(ToolError.validation(name, 'oldString and newString must differ'));
    }
    if (input.oldString === '') {
      return yield* Effect.fail(
        ToolError.validation(name, 'oldString must not be empty (use write to create a file)'),
      );
    }

    const target = yield* guardPathWithSandbox(input.path, ctx, 'write', name);

    let originalMtime: number;
    const source = yield* Effect.tryPromise({
      try: () => {
        const stat = statSync(target);
        originalMtime = stat.mtimeMs;
        return fsPromises.readFile(target, 'utf8');
      },
      catch: (err) => ToolError.execution(name, `Unable to read ${target}: ${String(err)}`, err),
    });

    const occurrences = countOccurrences(source, input.oldString);
    if (occurrences === 0) {
      return yield* Effect.fail(
        ToolError.execution(
          name,
          `Could not find oldString in ${target}. It must match exactly, including whitespace and indentation.`,
        ),
      );
    }
    if (occurrences > 1 && input.replaceAll !== true) {
      return yield* Effect.fail(
        ToolError.execution(
          name,
          `Found ${occurrences} exact matches for oldString in ${target}. Provide more surrounding context or set replaceAll=true.`,
        ),
      );
    }

    const updated =
      input.replaceAll === true
        ? source.split(input.oldString).join(input.newString)
        : source.replace(input.oldString, input.newString);

    yield* Effect.tryPromise({
      try: () => {
        if (statSync(target).mtimeMs !== originalMtime) {
          throw new Error('File was modified externally, edit aborted');
        }
        return fsPromises.writeFile(target, updated, 'utf8');
      },
      catch: (err) => ToolError.execution(name, `Unable to write ${target}: ${String(err)}`, err),
    });

    const preview = (text: string, prefix: string) => {
      const lines = text.split('\n').slice(0, 6);
      const shown = lines.map((line) => {
        const truncated = line.length > 240 ? line.slice(0, 240) + '...' : line;
        return `${prefix}${truncated}`;
      });
      return shown.join('\n');
    };

    const diff = [
      `Edited ${target} successfully (${occurrences} replacement${occurrences > 1 ? 's' : ''}).`,
      '```diff',
      preview(input.oldString, '-'),
      preview(input.newString, '+'),
      '```',
    ].join('\n');

    return textResult(diff, {
      metadata: {
        path: target,
        replacements: occurrences,
        replaceAll: input.replaceAll === true,
      },
    });
  });
}

// ============================================================================
// V2 Tool Definition（P2-C-1: 原生 Tool.make 构造，不再经 makeV2FromLegacy）
// ============================================================================

/**
 * Edit tool V2 — 原生 Tool.make 构造的 opaque ToolV2。
 *
 * 原生 V2 实现：直接实现 ToolV2 接口，不经过 makeV2FromLegacy。
 * - execute 接收已解码输入（EditInput.Type）+ V2 ToolCallContext
 * - 路径解析使用 ctx.workdir（V2 上下文），沙箱校验直接调用 SandboxService（operation='write'）
 * - 未集成 ManagedFiles（edit output 为 diff 预览，不会超阈值）
 *
 * legacy V1 `execute` 仍导出，向后兼容。
 */
export const EditToolV2: ToolV2<typeof EditInput.Type, unknown> = Tool.make({
  name,
  description,
  input: EditInput,
  output: Schema.Unknown,
  execute: (input, ctx) =>
    Effect.gen(function* () {
      if (input.oldString === input.newString) {
        return yield* Effect.fail(ToolError.validation(name, 'oldString and newString must differ'));
      }
      if (input.oldString === '') {
        return yield* Effect.fail(
          ToolError.validation(name, 'oldString must not be empty (use write to create a file)'),
        );
      }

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

      let originalMtime: number;
      const source = yield* Effect.tryPromise({
        try: () => {
          const stat = statSync(target);
          originalMtime = stat.mtimeMs;
          return fsPromises.readFile(target, 'utf8');
        },
        catch: (err) => ToolError.execution(name, `Unable to read ${target}: ${String(err)}`, err),
      });

      const occurrences = countOccurrences(source, input.oldString);
      if (occurrences === 0) {
        return yield* Effect.fail(
          ToolError.execution(
            name,
            `Could not find oldString in ${target}. It must match exactly, including whitespace and indentation.`,
          ),
        );
      }
      if (occurrences > 1 && input.replaceAll !== true) {
        return yield* Effect.fail(
          ToolError.execution(
            name,
            `Found ${occurrences} exact matches for oldString in ${target}. Provide more surrounding context or set replaceAll=true.`,
          ),
        );
      }

      const updated =
        input.replaceAll === true
          ? source.split(input.oldString).join(input.newString)
          : source.replace(input.oldString, input.newString);

      yield* Effect.tryPromise({
        try: () => {
          if (statSync(target).mtimeMs !== originalMtime) {
            throw new Error('File was modified externally, edit aborted');
          }
          return fsPromises.writeFile(target, updated, 'utf8');
        },
        catch: (err) => ToolError.execution(name, `Unable to write ${target}: ${String(err)}`, err),
      });

      const preview = (text: string, prefix: string) => {
        const lines = text.split('\n').slice(0, 6);
        const shown = lines.map((line) => {
          const truncated = line.length > 240 ? line.slice(0, 240) + '...' : line;
          return `${prefix}${truncated}`;
        });
        return shown.join('\n');
      };

      const diff = [
        `Edited ${target} successfully (${occurrences} replacement${occurrences > 1 ? 's' : ''}).`,
        '```diff',
        preview(input.oldString, '-'),
        preview(input.newString, '+'),
        '```',
      ].join('\n');

      return textResult(diff, {
        metadata: {
          path: target,
          replacements: occurrences,
          replaceAll: input.replaceAll === true,
        },
      });
    }),
});
