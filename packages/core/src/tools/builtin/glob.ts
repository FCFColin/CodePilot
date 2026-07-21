import path from 'node:path';
import { Effect } from 'effect';
import { globToRegex, readDirSafe } from './_utils';
import { GlobInput, toInputSchema } from '@codepilot/tool';
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from '@codepilot/tool';
import { decodeInput as makeDecoder, guardPathWithSandbox } from '@codepilot/tool';
import type { ToolV2 } from '@codepilot/tool';
import type { SandboxService } from '@codepilot/security';
import { makeV2FromLegacy } from '../registry/v2-bridge';

/**
 * Glob tool — find files by glob pattern. Minimal implementation using
 * Node.js fs/promises recursive readdir. Supports the most common glob
 * tokens: *, **, and {a,b} alternation.
 */

export const name = 'glob';
const DEFAULT_LIMIT = 1000;

export const description = `Find files by glob pattern. Supports *, ** (recursive), and {a,b} alternation. Returns concise relative file paths. Use a relative path to narrow the search root.`;

const decodeInput = makeDecoder(name, GlobInput);

const walk = (root: string, regex: RegExp, limit: number): Effect.Effect<string[], ToolError> =>
  Effect.gen(function* () {
    const results: string[] = [];
    const stack: Array<{ dir: string; rel: string }> = [{ dir: root, rel: '' }];

    while (stack.length > 0 && results.length < limit) {
      const { dir, rel } = stack.pop()!;
      const entries = yield* readDirSafe(dir);
      for (const entry of entries) {
        if (results.length >= limit) break;
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        const childPath = path.join(dir, entry.name);
        if (entry.isFile() && regex.test(childRel)) {
          results.push(childRel);
        }
        if (entry.isDirectory()) {
          // skip common ignore dirs
          if (entry.name === 'node_modules' || entry.name === '.git') continue;
          stack.push({ dir: childPath, rel: childRel });
        }
      }
    }
    return results.sort();
  });

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    const rawPath = input.path ?? ctx.workdir ?? process.cwd();
    const root = yield* guardPathWithSandbox(rawPath, ctx, 'read', name);
    const limit = input.limit ?? DEFAULT_LIMIT;
    const regex = globToRegex(input.pattern);

    const matches = yield* walk(root, regex, limit);
    const lines = matches.length === 0 ? ['No files found'] : matches;
    return textResult(lines.join('\n'), {
      metadata: { root, pattern: input.pattern, count: matches.length },
    });
  });
}

export const GlobTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(GlobInput),
  execute,
  isConcurrencySafe: () => true,
  isReadOnly: () => true,
  isDestructive: () => false,
  maxResultSizeChars: 5000,
  getActivityDescription: (input) => {
    const p = (input as Record<string, unknown>)?.pattern;
    return p ? `Glob ${String(p)}` : null;
  },
};

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * Glob tool V2 — 通过 Tool.make 构造的 opaque ToolV2。
 *
 * 集成 ManagedFiles（managedFiles: true）：大量匹配结果时，若 output 超过 100KB 阈值，
 * 写入 Managed File 并返回 `managed://<id>` URI。
 */
export const GlobToolV2: ToolV2<typeof GlobInput.Type, unknown> = makeV2FromLegacy({
  name,
  description,
  input: GlobInput,
  execute,
  managedFiles: true,
});
