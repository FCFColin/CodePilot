// @codepilot/core — LintHook plugin transform
//
// 设计要点:
// - Python LintHook 监听 TOOL_CALL_AFTER，对 write_file/edit_file 写入的文件运行 lint
// - TS 重写为 HookDef（domain="tool", events=[ToolCallAfter]）
// - 子进程调用通过 node:child_process execFile 包裹 Effect.async（与 bash.ts 一致）
// - lint 错误返回 { action: retry, message }（对应 Python should_retry=True + retry_message）
// - lint 不可用 / 文件类型不匹配 / 无错误 → { action: pass }（与 Python _NEGATIVE_RESULT 一致）

import { execFile } from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import { Effect } from 'effect';
import type { HookDef, HookError, HookInput, HookResult } from '../types';
import { HookAction, HookEvent } from '../types';

// ============================================================================
// 常量（对应 Python lint.py 中的 frozenset）
// ============================================================================

/** 触发 lint 的工具名（对应 Python _LINT_TOOL_NAMES）。 */
const LINT_TOOL_NAMES: ReadonlySet<string> = new Set(['write_file', 'edit_file', 'write', 'edit']);

/** Python 文件扩展名（对应 Python _PY_EXTENSIONS）。 */
const PY_EXTENSIONS: ReadonlySet<string> = new Set(['.py']);

/** JS/TS 文件扩展名（对应 Python _JS_TS_EXTENSIONS）。 */
const JS_TS_EXTENSIONS: ReadonlySet<string> = new Set([
  '.js',
  '.ts',
  '.jsx',
  '.tsx',
  '.mjs',
  '.cjs',
]);

/** Go 文件扩展名（对应 Python _GO_EXTENSIONS）。 */
const GO_EXTENSIONS: ReadonlySet<string> = new Set(['.go']);

// ============================================================================
// 内部辅助
// ============================================================================

interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number | null;
  readonly timedOut: boolean;
  /** 命令不存在（ENOENT）时为 true。 */
  readonly notFound: boolean;
}

/** 执行子进程并返回结果（不抛 ENOENT，转为 notFound=true）。 */
function execFileEffect(
  cmd: string,
  args: ReadonlyArray<string>,
  timeoutMs: number,
): Effect.Effect<ExecResult, never, never> {
  return Effect.async<ExecResult, never>((resume) => {
    const child = execFile(
      cmd,
      args as string[],
      { timeout: timeoutMs, windowsHide: true },
      (error, stdout, stderr) => {
        const out = stdout ?? '';
        const err = stderr ?? '';
        if (error) {
          const ext = error as NodeJS.ErrnoException & {
            killed?: boolean;
            signal?: string | null;
            code?: number | string;
          };
          const timedOut = ext.killed === true && ext.signal === 'SIGTERM';
          const notFound = ext.code === 'ENOENT';
          const code = typeof ext.code === 'number' ? ext.code : null;
          resume(Effect.succeed({ stdout: out, stderr: err, code, timedOut, notFound }));
          return;
        }
        resume(
          Effect.succeed({ stdout: out, stderr: err, code: 0, timedOut: false, notFound: false }),
        );
      },
    );
    return Effect.sync(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    });
  });
}

/** 判断文件是否应触发 lint（工具名匹配 + 文件存在 + 扩展名匹配）。 */
async function shouldLint(input: HookInput): Promise<boolean> {
  if (input.event !== HookEvent.ToolCallAfter) return false;
  const toolName = input.toolName;
  if (toolName === undefined || !LINT_TOOL_NAMES.has(toolName)) return false;
  const path = input.path;
  if (path === undefined) return false;
  if (typeof input.result === 'string' && input.result.startsWith('Error')) return false;
  try {
    const stat = await nodeFs.stat(path);
    if (!stat.isFile()) return false;
  } catch {
    return false;
  }
  const ext = nodePath.extname(path).toLowerCase();
  return PY_EXTENSIONS.has(ext) || JS_TS_EXTENSIONS.has(ext) || GO_EXTENSIONS.has(ext);
}

interface LintIssue {
  readonly line: number;
  readonly message: string;
  readonly rule: string;
}

/** 解析 ruff check --output-format=json 输出。 */
function parseRuff(stdout: string): LintIssue[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  try {
    const data = JSON.parse(trimmed) as Array<Record<string, unknown>>;
    return data.map((item) => {
      const loc = item.location as { row?: number } | undefined;
      return {
        line: loc?.row ?? 0,
        message: String(item.message ?? ''),
        rule: String(item.code ?? ''),
      };
    });
  } catch {
    return [];
  }
}

/** 解析 eslint --format=json 输出。 */
function parseEslint(stdout: string): LintIssue[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  try {
    const data = JSON.parse(trimmed) as Array<Record<string, unknown>>;
    const issues: LintIssue[] = [];
    for (const fileResult of data) {
      const messages = fileResult.messages as Array<Record<string, unknown>> | undefined;
      if (!messages) continue;
      for (const msg of messages) {
        issues.push({
          line: Number(msg.line ?? 0),
          message: String(msg.message ?? ''),
          rule: String(msg.ruleId ?? 'unknown'),
        });
      }
    }
    return issues;
  } catch {
    return [];
  }
}

/** 格式化 lint 错误列表为 retry message（对应 Python retry_message 格式）。 */
function formatIssues(path: string, issues: ReadonlyArray<LintIssue>): string {
  const lines = issues.map((i) => `第${i.line}行：${i.message}（${i.rule}）`);
  return `以下 lint 错误需要修复（${path}）：\n${lines.join('\n')}`;
}

/** 执行 lint 子进程（按扩展名分发）。 */
function runLint(path: string): Effect.Effect<LintIssue[] | null, HookError> {
  const ext = nodePath.extname(path).toLowerCase();
  if (PY_EXTENSIONS.has(ext)) {
    return Effect.gen(function* () {
      const r = yield* execFileEffect(
        process.execPath,
        ['-m', 'ruff', 'check', '--output-format=json', path],
        10_000,
      );
      if (r.notFound) return null;
      if (r.code !== 0 && !r.stdout.trim()) return null;
      return parseRuff(r.stdout);
    });
  }
  if (JS_TS_EXTENSIONS.has(ext)) {
    return Effect.gen(function* () {
      const r = yield* execFileEffect('npx', ['eslint', '--format=json', path], 30_000);
      if (r.notFound) return null;
      return parseEslint(r.stdout);
    });
  }
  if (GO_EXTENSIONS.has(ext)) {
    return Effect.gen(function* () {
      const r = yield* execFileEffect('gofmt', ['-l', path], 5_000);
      if (r.notFound) return null;
      if (!r.stdout.trim()) return [];
      // gofmt -l 输出文件名表示该文件需要格式化
      return [{ line: 1, message: 'gofmt 格式不规范', rule: 'gofmt' }];
    });
  }
  return Effect.succeed(null);
}

// ============================================================================
// LintHook — HookDef plugin transform
// ============================================================================

/**
 * LintHook plugin transform。
 *
 * 注册方式: HookService.register(lintHook)
 * 触发条件: TOOL_CALL_AFTER + tool_name in {write_file, edit_file, write, edit}
 * 行为: 对 .py / .js/.ts / .go 文件运行对应 lint 工具，发现错误返回 retry
 */
export const lintHook: HookDef = {
  name: 'auto_lint',
  domain: 'tool',
  events: [HookEvent.ToolCallAfter],
  priority: 50,
  timeoutMs: 60_000,
  execute: (input: HookInput): Effect.Effect<HookResult, HookError> =>
    Effect.gen(function* () {
      const should = yield* Effect.tryPromise({
        try: () => shouldLint(input),
        catch: () => false as unknown as never,
      });
      if (!should) {
        return {
          hookName: 'auto_lint',
          event: input.event,
          domain: input.domain,
          action: HookAction.pass(),
        };
      }
      const path = input.path as string;
      const issues = yield* runLint(path).pipe(
        // 子进程异常 → 记 warning + pass（与 Python 一致）
        Effect.catchAll(() => Effect.succeed<LintIssue[] | null>(null)),
      );
      if (issues === null || issues.length === 0) {
        return {
          hookName: 'auto_lint',
          event: input.event,
          domain: input.domain,
          action: HookAction.pass(),
        };
      }
      const message = formatIssues(path, issues);
      return {
        hookName: 'auto_lint',
        event: input.event,
        domain: input.domain,
        action: HookAction.retry(message),
      };
    }),
};

/** 兼容旧名（与 Python class LintHook 对齐）。 */
export const LintHook = lintHook;
