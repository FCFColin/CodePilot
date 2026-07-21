import { execFile } from 'node:child_process';
import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Effect, Ref } from 'effect';
import { GrepInput, toInputSchema } from '@codepilot/tool';
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from '@codepilot/tool';
import { decodeInput as makeDecoder, guardPathWithSandbox } from '@codepilot/tool';
import type { ToolV2 } from '@codepilot/tool';
import type { SandboxService } from '@codepilot/security';
import { makeV2FromLegacy } from '../registry/v2-bridge';
import { globToRegex, readDirSafe } from './_utils';

/**
 * Grep tool + ripgrep 引擎合并实现（Task P2-6）。
 *
 * 原结构：`grep.ts`（212 行，工具定义）+ `ripgrep.ts`（442 行，内部引擎模块）。
 * 合并后：单文件 ~650 行，ripgrep 作为 grep 的内部引擎。
 *
 * ripgrep 引擎三模式检测（顺序：system → builtin → embedded）：
 * - `system`  — 自动发现系统 `rg`，防 PATH 劫持（用绝对路径 + 可信目录白名单）
 * - `builtin` — 项目内置的 `rg` 二进制（vendor/ripgrep/<arch>-<platform>/rg[.exe]），当前未内置
 * - `embedded`— fallback 模式，不执行 rg；调用方走原 fsPromises 递归实现
 */

// ============================================================================
// ripgrep 引擎 — 类型
// ============================================================================

export type RipgrepMode = 'system' | 'builtin' | 'embedded';

export interface RipgrepConfig {
  mode: RipgrepMode;
  /** 绝对路径；embedded 模式为空字符串 */
  binaryPath: string;
  /** rg --version 输出（首次成功执行后填充，可选） */
  version?: string;
}

export interface RipgrepMatch {
  /** 绝对路径 */
  file: string;
  line: number;
  text: string;
}

// ============================================================================
// ripgrep 引擎 — 常量
// ============================================================================

const isWindows = process.platform === 'win32';

/**
 * 可信目录白名单（防 PATH 劫持）。
 *
 * 仅当 `which rg` / `where rg` 返回的绝对路径以这些前缀开头时，才信任该 rg。
 * 用户可控目录（如 scoop 的 %USERPROFILE%\scoop\、当前工作目录）不在白名单内，
 * 避免恶意 `./rg.exe` 或被篡改的 PATH 指向劫持命令执行。
 */
const TRUSTED_DIRS_POSIX = [
  '/usr/bin',
  '/usr/local/bin',
  '/bin',
  '/usr/sbin',
  '/usr/local/sbin',
  '/opt/homebrew/bin',
  '/opt/local/bin',
  '/snap/bin',
];

const TRUSTED_DIRS_WIN = [
  'c:\\windows\\system32',
  'c:\\windows\\syswow64',
  'c:\\program files\\',
  'c:\\program files (x86)\\',
  'c:\\programdata\\',
];

/** builtin rg 二进制预期根目录（相对于本文件） */
const BUILTIN_RG_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'vendor',
  'ripgrep',
);

/** execFile 输出缓冲上限（20MB；大型 monorepo 可能产生大量匹配） */
const MAX_BUFFER = 20 * 1024 * 1024;

/** rg 进程默认超时（毫秒） */
const DEFAULT_TIMEOUT_MS = 30_000;

/** which/where 发现 rg 的超时（毫秒） */
const DETECT_TIMEOUT_MS = 5_000;

// ============================================================================
// ripgrep 引擎 — 缓存
// ============================================================================

/** 缓存已检测的 config，避免每次 grep 都重新 spawn which/where */
let cachedConfig: RipgrepConfig | null = null;

// ============================================================================
// ripgrep 引擎 — PATH 劫持防护
// ============================================================================

/**
 * 校验路径是否在可信目录白名单内（不区分大小写）。
 * 防止恶意 `./rg.exe` 或被篡改的 PATH 指向劫持。
 */
function isTrustedPath(p: string): boolean {
  if (!p) return false;
  const lower = p.toLowerCase();
  const dirs = isWindows ? TRUSTED_DIRS_WIN : TRUSTED_DIRS_POSIX;
  return dirs.some((d) => lower.startsWith(d));
}

// ============================================================================
// ripgrep 引擎 — 模式 1: system（发现系统 rg）
// ============================================================================

/**
 * 发现系统 rg 的绝对路径。
 *
 * - POSIX: `which rg`
 * - Windows: `where rg`（返回多个，取第一个）
 *
 * 防护：
 * 1. 用 which/where 解析绝对路径（不依赖 PATH 执行 rg，避免 `./rg.exe` 劫持）
 * 2. 校验路径在可信目录白名单内
 * 3. 不在白名单 → 返回 null（触发 embedded fallback）
 *
 * @returns RipgrepConfig 或 null（未发现 / 不可信）
 */
export function detectSystemRipgrep(): Effect.Effect<RipgrepConfig | null> {
  return Effect.async<RipgrepConfig | null, never>((resume) => {
    const cmd = isWindows ? 'where' : 'which';
    const child = execFile(
      cmd,
      ['rg'],
      { windowsHide: true, timeout: DETECT_TIMEOUT_MS, encoding: 'utf8' },
      (err, stdout) => {
        if (err) {
          resume(Effect.succeed(null));
          return;
        }
        // Bun 在 encoding:"utf8" 下仍可能返回 Buffer，统一转字符串
        const raw = (
          typeof stdout === 'string'
            ? stdout
            : Buffer.isBuffer(stdout)
              ? (stdout as Buffer).toString('utf8')
              : ''
        ) as string;
        const lines = raw
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length === 0) {
          resume(Effect.succeed(null));
          return;
        }
        const candidate = lines[0];
        // PATH 劫持防护：校验路径在可信目录
        if (!isTrustedPath(candidate)) {
          resume(Effect.succeed(null));
          return;
        }
        resume(Effect.succeed({ mode: 'system' as const, binaryPath: candidate }));
      },
    );
    // Effect 取消时终止 which/where 进程
    return Effect.sync(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore — child may have already exited
      }
    });
  });
}
// ============================================================================
// ripgrep 引擎 — 模式 2: builtin（项目内置 rg 二进制）
// ============================================================================

/**
 * 检测项目内置 rg 二进制路径（vendor/ripgrep/<arch>-<platform>/rg[.exe]）。
 *
 * 当前 CodePilot 未内置 rg 二进制，此函数始终返回 null。
 * 未来添加 vendor 二进制后自动启用 builtin 模式。
 */
function detectBuiltinRipgrep(): Effect.Effect<RipgrepConfig | null> {
  const ext = isWindows ? '.exe' : '';
  const subdir = isWindows ? `${process.arch}-win32` : `${process.arch}-${process.platform}`;
  const binPath = path.join(BUILTIN_RG_ROOT, subdir, `rg${ext}`);
  return Effect.tryPromise({
    try: async () => {
      try {
        await fsPromises.access(binPath);
        return { mode: 'builtin' as const, binaryPath: binPath };
      } catch {
        return null;
      }
    },
    catch: () => null,
  }).pipe(Effect.catchAll(() => Effect.succeed(null)));
}

// ============================================================================
// ripgrep 引擎 — 模式 3: embedded（不执行 rg，由调用方走 fsPromises）
// ============================================================================

const EMBEDDED_CONFIG: RipgrepConfig = { mode: 'embedded', binaryPath: '' };

// ============================================================================
// ripgrep 引擎 — 统一入口：getRipgrepConfig
// ============================================================================

/**
 * 获取 ripgrep 配置（三模式检测顺序：system → builtin → embedded）。
 *
 * 结果在进程内缓存，避免每次 grep 都重新 spawn which/where。
 * 强制重检测可调用 {@link resetRipgrepConfig}。
 */
export function getRipgrepConfig(): Effect.Effect<RipgrepConfig> {
  return Effect.gen(function* () {
    if (cachedConfig) return cachedConfig;

    // 1. system — 系统 rg 且在可信目录
    const sys = yield* detectSystemRipgrep();
    if (sys) {
      cachedConfig = sys;
      return sys;
    }

    // 2. builtin — 项目内置二进制（当前未内置，始终 null）
    const builtin = yield* detectBuiltinRipgrep();
    if (builtin) {
      cachedConfig = builtin;
      return builtin;
    }

    // 3. embedded — fallback（调用方走 fsPromises）
    cachedConfig = EMBEDDED_CONFIG;
    return cachedConfig;
  });
}

/** 重置缓存（测试用） */
export function resetRipgrepConfig(): void {
  cachedConfig = null;
}

// ============================================================================
// ripgrep 引擎 — 执行 ripgrep
// ============================================================================

/**
 * 执行 ripgrep。
 *
 * 仅 `system` / `builtin` 模式可用；`embedded` 模式直接 fail（调用方应走 fsPromises）。
 *
 * 退出码语义：
 * - 0 = 有匹配（stdout 是结果）
 * - 1 = 无匹配（成功，stdout 为空）
 * - 2+ = 错误（参数错误 / 文件不存在 / 权限等）
 *
 * @param config  由 getRipgrepConfig 返回的配置
 * @param args     ripgrep 参数（如 `["-n", "-H", "--color", "never", "-e", pattern, root]`）
 * @param cwd      rg 的工作目录
 * @param timeoutMs 超时（默认 30s）
 */
export function runRipgrep(
  config: RipgrepConfig,
  args: string[],
  cwd: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Effect.Effect<string, ToolError> {
  return Effect.gen(function* () {
    if (config.mode === 'embedded') {
      return yield* Effect.fail(
        ToolError.execution('ripgrep', 'embedded mode does not execute rg'),
      );
    }

    return yield* Effect.async<string, ToolError>((resume) => {
      const child = execFile(
        config.binaryPath,
        args,
        {
          cwd,
          maxBuffer: MAX_BUFFER,
          timeout: timeoutMs,
          windowsHide: true,
          encoding: 'utf8',
        },
        (err, stdout, stderr) => {
          if (err) {
            const ext = err as unknown as NodeJS.ErrnoException & {
              code?: number | string;
              signal?: string | null;
              killed?: boolean;
            };
            const exitCode = typeof ext.code === 'number' ? ext.code : null;

            // exit 1 = 无匹配（ripgrep 约定，不是错误）
            if (exitCode === 1) {
              resume(Effect.succeed(''));
              return;
            }
            // 超时 / 被信号终止
            if (ext.killed || ext.signal) {
              resume(
                Effect.fail(
                  ToolError.execution(
                    'ripgrep',
                    `rg timed out or killed (signal=${ext.signal ?? 'n/a'})`,
                  ),
                ),
              );
              return;
            }
            // 其他错误（参数错误、rg 不存在等）
            const errMsg = (stderr ?? '').trim() || ext.message;
            resume(
              Effect.fail(
                ToolError.execution('ripgrep', `rg failed (code=${exitCode ?? 'n/a'}): ${errMsg}`),
              ),
            );
            return;
          }
          resume(
            Effect.succeed(
              (typeof stdout === 'string'
                ? stdout
                : Buffer.isBuffer(stdout)
                  ? (stdout as Buffer).toString('utf8')
                  : '') as string,
            ),
          );
        },
      );

      // Effect 取消时终止 rg 进程，避免孤儿进程
      return Effect.sync(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore — child may have already exited
        }
      });
    });
  });
}

// ============================================================================
// ripgrep 引擎 — 输出解析（文本模式：path:line:text）
// ============================================================================

/**
 * 解析 ripgrep 文本输出。
 *
 * 优先按 NUL 分隔解析（配合 `--null` 参数，格式 `path\0line:content`），
 * 彻底避免路径（Windows 盘符 `C:`）与内容中的 `:` 与分隔符歧义。
 *
 * 无 NUL 时 fallback 到文本解析（`path:line:content`，从右往左取两个 `:`），
 * 该 fallback 在 content 含 `:` 时不完美，仅用于兼容不带 `--null` 的调用。
 *
 * @param output  ripgrep stdout
 * @param root    搜索根目录（用于把相对路径解析为绝对路径）
 */
export function parseRipgrepOutput(output: string, root: string): RipgrepMatch[] {
  if (!output) return [];
  const lines = output.split('\n').filter(Boolean);
  const matches: RipgrepMatch[] = [];
  for (const line of lines) {
    const nullIdx = line.indexOf('\0');
    let file: string;
    let lineNum: number;
    let text: string;

    if (nullIdx !== -1) {
      // NUL 分隔：path\0line:content
      file = line.slice(0, nullIdx);
      const rest = line.slice(nullIdx + 1);
      const colonIdx = rest.indexOf(':');
      if (colonIdx === -1) continue;
      lineNum = parseInt(rest.slice(0, colonIdx), 10);
      text = rest.slice(colonIdx + 1);
    } else {
      // 文本 fallback：path:line:content（从右往左取两个 `:`）
      const lastColon = line.lastIndexOf(':');
      if (lastColon === -1) continue;
      text = line.slice(lastColon + 1);
      const rest = line.slice(0, lastColon);
      const secondColon = rest.lastIndexOf(':');
      if (secondColon === -1) continue;
      lineNum = parseInt(rest.slice(secondColon + 1), 10);
      file = rest.slice(0, secondColon);
    }

    if (Number.isNaN(lineNum) || !file) continue;
    // ripgrep 输出相对 cwd 的路径；转为绝对路径
    const absFile = path.isAbsolute(file) ? file : path.resolve(root, file);
    matches.push({ file: absFile, line: lineNum, text });
  }
  return matches;
}

// ============================================================================
// ripgrep 引擎 — 便捷：构建 ripgrep 参数
// ============================================================================

/**
 * 把 grep 工具的输入映射为 ripgrep 参数。
 *
 * 行为对齐原 grep.ts：
 * - `-n` 行号、`-H` 总是显示文件名、`--color never` 无颜色
 * - `--null` 路径后用 NUL 分隔（避免路径/内容中的 `:` 与分隔符歧义，跨平台稳健）
 * - 默认遵循 .gitignore（ripgrep 默认行为，跳过 node_modules 等）
 * - 默认不搜隐藏文件（与原实现一致）
 * - 区分大小写（与原 `new RegExp(pattern)` 一致；如需大小写不敏感，调用方可加 `-i`）
 * - `-e pattern` 防止 pattern 以 `-` 开头被误认为参数
 * - `--glob <include>` 实现 include 过滤（basename 匹配，与原 globToRegex 一致）
 *
 * @param pattern  正则
 * @param root     搜索根（绝对路径）
 * @param include  可选 basename glob（如 "*.ts"）
 * @param extraArgs 额外 ripgrep 参数（如 `["-i"]`、`["--hidden"]`）
 */
export function buildRipgrepArgs(
  pattern: string,
  root: string,
  include?: string,
  extraArgs: string[] = [],
): string[] {
  const args = ['-n', '-H', '--color', 'never', '--null', ...extraArgs];
  if (include) {
    args.push('--glob', include);
  }
  args.push('-e', pattern, root);
  return args;
}
// ============================================================================
// grep 工具定义
// ============================================================================

/**
 * Grep tool — search file contents by regular expression. Minimal
 * implementation: walks the root directory, reads each matching file,
 * and emits per-line matches with line numbers. The include glob filters
 * files by basename.
 */

export const name = 'grep';
const DEFAULT_LIMIT = 1000;
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per file

export const description = `Search file contents by regular expression within a directory tree. Returns concise file paths, line numbers, and bounded line previews. Use include to filter by file glob (e.g. "*.ts").`;

const decodeInput = makeDecoder(name, GrepInput);

interface Match {
  file: string;
  line: number;
  text: string;
}

const searchFile = (
  file: string,
  regex: RegExp,
  failuresRef: Ref.Ref<number>,
): Effect.Effect<Match[]> =>
  Effect.gen(function* () {
    const content = yield* Effect.tryPromise(() => fsPromises.readFile(file, 'utf8')).pipe(
      Effect.catchAll(() => {
        return Effect.gen(function* () {
          yield* Ref.update(failuresRef, (n) => n + 1);
          return '';
        });
      }),
    );
    if (!content || Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
      return [];
    }
    const lines = content.split('\n');
    const matches: Match[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (regex.test(lines[i])) {
        const text = lines[i].length > 240 ? lines[i].slice(0, 240) + '...' : lines[i];
        matches.push({ file, line: i + 1, text });
      }
    }
    return matches;
  });

const searchDir = (
  root: string,
  regex: RegExp,
  includeRegex: RegExp | null,
  limit: number,
  failuresRef: Ref.Ref<number>,
): Effect.Effect<Match[], ToolError> =>
  Effect.gen(function* () {
    const allMatches: Match[] = [];
    const stack: string[] = [root];

    while (stack.length > 0 && allMatches.length < limit) {
      const dir = stack.pop()!;
      const entries = yield* readDirSafe(dir);
      for (const entry of entries) {
        if (allMatches.length >= limit) break;
        const childPath = path.join(dir, entry.name);
        if (entry.isFile()) {
          if (includeRegex && !includeRegex.test(entry.name)) continue;
          const matches = yield* searchFile(childPath, regex, failuresRef);
          for (const m of matches) {
            if (allMatches.length >= limit) break;
            allMatches.push(m);
          }
        } else if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name === '.git') continue;
          stack.push(childPath);
        }
      }
    }
    return allMatches;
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
    let regex: RegExp;
    try {
      regex = new RegExp(input.pattern);
    } catch (err) {
      return yield* Effect.fail(
        ToolError.validation(name, `Invalid regex pattern: ${String(err)}`),
      );
    }
    const failuresRef = yield* Ref.make(0);
    const includeRegex = input.include ? globToRegex(input.include) : null;
    // Task P0-2: 优先 ripgrep（system/builtin 模式），失败或 embedded 模式时
    // fallback 到原 fsPromises 递归实现（保留向后兼容）。
    const config = yield* getRipgrepConfig();
    let matches: Match[];
    if (config.mode === 'embedded') {
      matches = yield* searchDir(root, regex, includeRegex, limit, failuresRef);
    } else {
      const rgArgs = buildRipgrepArgs(input.pattern, root, input.include);
      matches = yield* runRipgrep(config, rgArgs, root).pipe(
        Effect.map((out) => parseRipgrepOutput(out, root).slice(0, limit)),
        Effect.catchAll(() => searchDir(root, regex, includeRegex, limit, failuresRef)),
      );
    }
    const failureCount = yield* Ref.get(failuresRef);
    const failureNote =
      failureCount > 0 ? `\n[warning: ${failureCount} files could not be read]` : '';

    if (matches.length === 0) {
      return textResult(`No matches found${failureNote}`, {
        metadata: { root, pattern: input.pattern, count: 0 },
      });
    }

    const lines: string[] = [`Found ${matches.length} matches`];
    let current = '';
    for (const match of matches) {
      const rel = path.relative(root, match.file).replace(/\\/g, '/');
      if (current !== rel) {
        if (current) lines.push('');
        current = rel;
        lines.push(`${rel}:`);
      }
      const truncated = match.text.length > 200 ? match.text.slice(0, 200) + '...' : match.text;
      lines.push(`  Line ${match.line}: ${truncated}`);
    }
    return textResult(`${lines.join('\n')}${failureNote}`, {
      metadata: { root, pattern: input.pattern, count: matches.length },
    });
  });
}

export const GrepTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(GrepInput),
  execute,
  isConcurrencySafe: () => true,
  isReadOnly: () => true,
  isDestructive: () => false,
  maxResultSizeChars: 5000,
  getActivityDescription: (input) => {
    const p = (input as Record<string, unknown>)?.pattern;
    return p ? `Grep ${String(p)}` : null;
  },
};

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * Grep tool V2 — 通过 Tool.make 构造的 opaque ToolV2。
 *
 * 集成 ManagedFiles（managedFiles: true）：大量匹配结果时，若 output 超过 100KB 阈值，
 * 写入 Managed File 并返回 `managed://<id>` URI。
 */
export const GrepToolV2: ToolV2<typeof GrepInput.Type, unknown> = makeV2FromLegacy({
  name,
  description,
  input: GrepInput,
  execute,
  managedFiles: true,
});
