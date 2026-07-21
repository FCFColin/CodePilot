import { promises as fsPromises, statSync } from 'node:fs';
import path from 'node:path';
import { Effect } from 'effect';
import { EditInput, toInputSchema } from '@codepilot/tool';
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from '@codepilot/tool';
import { decodeInput as makeDecoder, guardPathWithSandbox } from '@codepilot/tool';
import type { ToolV2 } from '@codepilot/tool';
import type { SandboxService } from '@codepilot/security';
import { makeV2FromLegacy } from '../registry/v2-bridge';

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

export const EditTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(EditInput),
  execute,
  isConcurrencySafe: () => false,
  isReadOnly: () => false,
  isDestructive: () => false,
  maxResultSizeChars: 1000,
  getActivityDescription: (input) => {
    const p = (input as Record<string, unknown>)?.path;
    return p ? `Editing ${String(p)}` : null;
  },
};

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * Edit tool V2 — 通过 Tool.make 构造的 opaque ToolV2。
 *
 * 未集成 ManagedFiles（edit output 为 diff 预览，maxResultSizeChars: 1000，不会超阈值）。
 */
export const EditToolV2: ToolV2<typeof EditInput.Type, unknown> = makeV2FromLegacy({
  name,
  description,
  input: EditInput,
  execute,
});
