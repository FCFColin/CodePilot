/**
 * SystemContext Builtins — 内置特权数据源（bridge-benchmark-gaps-v1 Task 2.2 + Task 30 P1-2 完善）。
 *
 * 三个 Source（Task 30 确保 builtins 完整：environment / date / git）：
 * - `core/environment`: cwd / workspace / gitRoot / platform（纯 fs 探测，无 exec）
 * - `core/date`: 今日 ISO 日期字符串
 * - `core/git`: 解析后的 git status（porcelain v1 -b，异步 exec）
 *
 * 约束（Task 30 规格）：
 * - 每个 Source 实现完整 4 方法：load / baseline / update / removed
 *   （update 缺省回退到 load；removed 无副作用返回 Effect.void）
 * - core/git 的 git status 用 `Effect.tryPromise` 包装 `promisify(exec)` 异步调用
 *   （非 execSync 阻塞；失败区分 git 未安装 → SourceError，非 git 仓库 → 中性空状态）
 * - codec 用 `Schema.Struct` 定义（数据快照模型，纯 schema 无 class 实例化）
 * - 副作用用 `Effect.gen` 组织
 */
import { exec } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Effect, Schema } from 'effect';
import { type Key, makeKey, type Source, SourceError } from './index';

/** 异步 exec（promisify 后返回 Promise<{ stdout, stderr }>）。 */
const execAsync = promisify(exec);

// ============================================================================
// core/environment — 环境信息（cwd / workspace / gitRoot / platform）
// ============================================================================

/** 环境数据 Schema（纯数据快照，codec 用 Schema.Struct）。 */
export const EnvironmentDataSchema = Schema.Struct({
  cwd: Schema.String,
  workspace: Schema.String,
  /** 工作区 git 仓库根目录；非 git 仓库时为 null。 */
  gitRoot: Schema.NullOr(Schema.String),
  platform: Schema.String,
}).annotations({ identifier: 'EnvironmentData' });

export type EnvironmentData = Schema.Schema.Type<typeof EnvironmentDataSchema>;

/** 自下而上查找 `.git`（文件或目录）所在的根目录；未找到返回 null。 */
function findGitRoot(start: string): string | null {
  let dir = resolve(start);
  while (true) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** 读取当前环境（cwd / workspace / gitRoot / platform）。 */
function loadEnvironment(): EnvironmentData {
  const cwd = process.cwd();
  return {
    cwd,
    workspace: cwd,
    gitRoot: findGitRoot(cwd),
    platform: process.platform,
  };
}

/**
 * core/environment Source。
 * baseline 不做 fs 探测（gitRoot=null，模块装载无副作用）。
 * update 回退到 load；removed 无副作用。
 */
const environmentSource: Source<EnvironmentData> = {
  key: makeKey('core/environment'),
  codec: EnvironmentDataSchema,
  baseline: {
    cwd: process.cwd(),
    workspace: process.cwd(),
    gitRoot: null,
    platform: process.platform,
  },
  load: Effect.sync(() => loadEnvironment()),
  update: () => Effect.sync(() => loadEnvironment()),
  removed: Effect.void,
};

// ============================================================================
// core/date — 今日日期（ISO 字符串）
// ============================================================================

/**
 * core/date Source：ISO 8601 字符串。
 * update 回退到 load；removed 无副作用。
 */
const dateSource: Source<string> = {
  key: makeKey('core/date'),
  codec: Schema.String,
  baseline: new Date().toISOString(),
  load: Effect.sync(() => new Date().toISOString()),
  update: () => Effect.sync(() => new Date().toISOString()),
  removed: Effect.void,
};

// ============================================================================
// core/git — git status（解析 porcelain v1 -b，异步 exec）
// ============================================================================

/** 解析后的 git 状态 Schema（纯数据快照，codec 用 Schema.Struct）。 */
export const GitStatusDataSchema = Schema.Struct({
  /** 当前分支名；detached HEAD 时为 "HEAD"；非 git 仓库时为 null。 */
  branch: Schema.NullOr(Schema.String),
  ahead: Schema.Number,
  behind: Schema.Number,
  /** 工作区已修改（未暂存）文件数。 */
  modified: Schema.Number,
  /** 已暂存文件数。 */
  staged: Schema.Number,
  /** 未跟踪文件数。 */
  untracked: Schema.Number,
  clean: Schema.Boolean,
  /** 原始 porcelain 输出（调试 / 透传用）。 */
  raw: Schema.String,
}).annotations({ identifier: 'GitStatusData' });

export type GitStatusData = Schema.Schema.Type<typeof GitStatusDataSchema>;

/** 空 git 状态（非 git 仓库或未初始化时使用）。 */
function emptyGitStatus(): GitStatusData {
  return {
    branch: null,
    ahead: 0,
    behind: 0,
    modified: 0,
    staged: 0,
    untracked: 0,
    clean: true,
    raw: '',
  };
}

/**
 * 解析 `git status --porcelain=v1 -b --no-renames` 输出。
 *
 * Porcelain 行格式：`XY <path>`（X=暂存状态，Y=工作区状态）。
 * 分支行：`## branch...upstream [ahead N, behind M]` 或 `## HEAD (no branch)`。
 */
function parseGitStatus(raw: string): GitStatusData {
  const lines = raw.split('\n');
  let branch: string | null = null;
  let ahead = 0;
  let behind = 0;
  let staged = 0;
  let modified = 0;
  let untracked = 0;

  for (const line of lines) {
    if (line === '') continue;
    if (line.startsWith('## ')) {
      const header = line.slice(3);
      if (header.startsWith('HEAD (no branch)')) {
        branch = 'HEAD';
      } else {
        const bracketIdx = header.indexOf('[');
        const head = bracketIdx >= 0 ? header.slice(0, bracketIdx) : header;
        const dotIdx = head.indexOf('...');
        branch = (dotIdx >= 0 ? head.slice(0, dotIdx) : head).trim();
        if (bracketIdx >= 0) {
          const inside = header.slice(bracketIdx + 1, header.lastIndexOf(']'));
          const aheadMatch = inside.match(/ahead\s+(\d+)/);
          const behindMatch = inside.match(/behind\s+(\d+)/);
          if (aheadMatch) ahead = Number.parseInt(aheadMatch[1], 10);
          if (behindMatch) behind = Number.parseInt(behindMatch[1], 10);
        }
      }
      continue;
    }
    const x = line.charAt(0);
    const y = line.charAt(1);
    if (x === '?' && y === '?') {
      untracked++;
      continue;
    }
    if (x !== ' ' && x !== '?') staged++;
    if (y !== ' ' && y !== '?') modified++;
  }

  const clean = staged === 0 && modified === 0 && untracked === 0;
  return { branch, ahead, behind, modified, staged, untracked, clean, raw };
}

/**
 * 异步读取并解析 git status（Effect.tryPromise 包装 promisify(exec)）。
 *
 * - git 未安装（ENOENT）：catch 转为 SourceError 向上传播。
 * - 非 git 仓库 / git 非零退出：Promise 内部 .catch 返回中性空状态（不进入错误通道）。
 */
function readGitStatusAsync(cwd: string): Effect.Effect<GitStatusData, SourceError> {
  return Effect.tryPromise({
    try: () =>
      execAsync('git status --porcelain=v1 -b --no-renames', {
        cwd,
        encoding: 'utf8',
      })
        .then(({ stdout }) => parseGitStatus(stdout))
        .catch((e: unknown) => {
          const err = e as { code?: string; message?: string };
          // git 二进制不存在（spawn ENOENT）→ 重新抛出，由 Effect.tryPromise catch 转为 SourceError
          if (err.code === 'ENOENT' || /not found|no such file/i.test(err.message ?? '')) {
            throw e;
          }
          // 非 git 仓库或其它 git 错误 → 中性空状态
          return emptyGitStatus();
        }),
    catch: (e: unknown) => {
      const err = e as { code?: string; message?: string };
      return new SourceError({
        message: `core/git load failed: ${err.message ?? String(e)}`,
        key: 'core/git',
      });
    },
  });
}

/**
 * core/git Source。load 用 Effect.tryPromise 包装异步 exec。
 * update 回退到 load；removed 无副作用。
 */
const gitSource: Source<GitStatusData> = {
  key: makeKey('core/git'),
  codec: GitStatusDataSchema,
  baseline: emptyGitStatus(),
  load: readGitStatusAsync(process.cwd()),
  update: () => readGitStatusAsync(process.cwd()),
  removed: Effect.void,
};

// ============================================================================
// 导出：内置 Sources 数组
// ============================================================================

/**
 * 内置 Source 列表。
 *
 * 类型擦除说明：各 Source 持有具体类型 A（EnvironmentData / string / GitStatusData），
 * 通过 `as unknown as Source<unknown>` 擦除为 `Source<unknown>` 以便统一存放。
 * 该擦除是健全的：epoch 仅通过 `key` 与 `load`（返回 `Effect<unknown, SourceError>`）
 * 消费 Source，不再触碰具体 A；需要具体类型时通过 `codec` 解码。
 */
export const builtinSources: ReadonlyArray<Source<unknown>> = [
  environmentSource as unknown as Source<unknown>,
  dateSource as unknown as Source<unknown>,
  gitSource as unknown as Source<unknown>,
];
