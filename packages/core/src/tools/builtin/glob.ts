import path from 'node:path';
import { Effect, Schema } from 'effect';
import { globToRegex, readDirSafe } from './_utils';
import { GlobInput } from '../../tool-framework';
import { Tool, ToolContext, ToolError, ToolResult, textResult } from '../../tool-framework';
import { decodeInput as makeDecoder, guardPathWithSandbox } from '../../tool-framework';
import type { ToolV2 } from '../../tool-framework';
import { SandboxService } from '@codepilot/security';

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

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * Glob tool V2 — 原生 Tool.make 构造的 opaque ToolV2（P1-C-2 pilot）。
 *
 * 原生 V2 实现：直接实现 ToolV2 接口，不经过 makeV2FromLegacy。
 * - execute 接收已解码输入（GlobInput.Type）+ V2 ToolCallContext
 * - 路径解析使用 ctx.workdir（V2 上下文），沙箱校验直接调用 SandboxService
 * - 暂不集成 ManagedFiles（V2 原生 ManagedFiles API 待落地）；
 *   glob 输出受 DEFAULT_LIMIT (1000) 上限约束，无大输出溢出风险。
 */
export const GlobToolV2: ToolV2<typeof GlobInput.Type, unknown> = Tool.make({
  name,
  description,
  input: GlobInput,
  output: Schema.Unknown,
  execute: (input, ctx) =>
    Effect.gen(function* () {
      const workdir = ctx.workdir ?? process.cwd();
      const rawPath = input.path ?? workdir;
      const resolved = path.isAbsolute(rawPath) ? rawPath : path.resolve(workdir, rawPath);
      const sandbox = yield* SandboxService;
      const pathCheck = yield* sandbox
        .validatePath(resolved, 'read')
        .pipe(Effect.catchAll((e) => Effect.succeed({ isSafe: false, reason: e.message })));
      if (!pathCheck.isSafe) {
        return yield* Effect.fail(
          ToolError.permission(name, `Path rejected by sandbox: ${pathCheck.reason}`),
        );
      }
      const limit = input.limit ?? DEFAULT_LIMIT;
      const regex = globToRegex(input.pattern);
      const matches = yield* walk(resolved, regex, limit);
      const lines = matches.length === 0 ? ['No files found'] : matches;
      return textResult(lines.join('\n'), {
        metadata: { root: resolved, pattern: input.pattern, count: matches.length },
      });
    }),
});
