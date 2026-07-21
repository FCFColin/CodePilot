// GitService Effect Service
// : Context.Tag Service + Layer.effect + simple-git
//
// - Python 通过 asyncio.create_subprocess_exec 调用真实 git 命令
// - TS 通过 simple-git 包装的 git subprocess 调用（等价语义）
// - Python 静默失败（返回 None/False/[]），TS 保留为 GitError 标签化失败
//   非仓库场景以 `isGitRepo()` 显式判定，操作失败时返回失败结果（不抛异常）
// - Worktree 内容寻址快照对接：保留 createWorktree / listWorktrees / deleteWorktree
import simpleGit, { type SimpleGit } from 'simple-git';
import { spawnSync } from 'node:child_process';
import { Context, Effect, Layer } from 'effect';
import * as nodePath from 'node:path';
import * as nodeFs from 'node:fs/promises';
import {
  CODEPILOT_PREFIX,
  DEFAULT_GIT_TIMEOUT_MS,
  WORKTREE_DIR,
  type AutoCommitResult,
  type CreateWorktreeInput,
  type GitError,
  type GitStatus,
  type GitStatusEntry,
  type UndoResult,
  type WorktreeInfo,
} from './types';

// ============================================================================
// 配置（对应 Python GitManager.__init__ 参数）
// ============================================================================

export interface GitConfig {
  /** 工作区根目录（对应 Python workspace_root）。 */
  readonly workspaceRoot: string;
  /** 子进程超时毫秒，默认 DEFAULT_GIT_TIMEOUT_MS。 */
  readonly timeoutMs?: number;
}

// ============================================================================
// 内部辅助：包装 simple-git Promise 为 Effect
// ============================================================================

/**
 * 执行 git 命令，返回 stdout（已 trim），失败返回 null。
 * 对应 Python GitManager._run_git：returncode != 0 → None；否则返回 stdout.strip()。
 *
 * 注意：空字符串（""）是合法的成功输出（git add / git commit 无 stdout），
 * 不可转为 null，否则会被误判为失败。
 */
/**
 * 直接通过 child_process.spawn 执行 git 命令。
 * 替代 simple-git 的 .raw()，规避其在 Bun/Windows 下 spawned.stdout 空指针问题。
 * 返回 stdout 原始字符串；失败时 reject Error。
 */
function execGitSpawn(
  args: ReadonlyArray<string>,
  cwd: string,
  timeoutMs: number,
): Promise<string> {
  // 使用 spawnSync 替代 spawn，规避 Bun/Windows 下 spawned.stdout 为 undefined 的问题。
  // 同步调用在 Effect.tryPromise 中被 await，保持对外 Promise 接口不变。
  return new Promise((resolve, reject) => {
    const result = spawnSync('git', Array.from(args), {
      cwd,
      windowsHide: true,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
      timeout: timeoutMs > 0 ? timeoutMs : undefined,
    });
    if (result.error) {
      reject(result.error);
      return;
    }
    if (result.status !== 0) {
      const stderr = (result.stderr ?? '').trim();
      reject(new Error(stderr || `git 退出码 ${result.status}`));
      return;
    }
    resolve(result.stdout ?? '');
  });
}

function runGit(
  git: SimpleGit,
  args: ReadonlyArray<string>,
  cwd?: string,
): Effect.Effect<string | null, never, never> {
  return Effect.tryPromise({
    try: async () => {
      const targetCwd = cwd ?? process.cwd();
      const result = await execGitSpawn(args, targetCwd, DEFAULT_GIT_TIMEOUT_MS);
      return result.trim();
    },
    catch: (e) => (e instanceof Error ? e : new Error(String(e))),
  }).pipe(
    Effect.catchAll((e) =>
      Effect.logWarning(`Git command failed: ${e.message}`).pipe(
        Effect.andThen(Effect.succeed<string | null>(null)),
      ),
    ),
  );
}

/**
 * 执行 git 命令并返回 stdout（不 trim），失败返回 null。
 */
function runGitRaw(
  git: SimpleGit,
  args: ReadonlyArray<string>,
  cwd?: string,
): Effect.Effect<string | null, never, never> {
  return Effect.tryPromise({
    try: async () => {
      const targetCwd = cwd ?? process.cwd();
      return await execGitSpawn(args, targetCwd, DEFAULT_GIT_TIMEOUT_MS);
    },
    catch: (e) => (e instanceof Error ? e : new Error(String(e))),
  }).pipe(
    Effect.catchAll((e) =>
      Effect.logWarning(`Git raw command failed: ${e.message}`).pipe(
        Effect.andThen(Effect.succeed<string | null>(null)),
      ),
    ),
  );
}

/**
 * 检测 workspace_root 是否在 git 仓库中。
 * 对应 Python GitManager._detect_repo。空输出视为非仓库。
 */
function detectRepo(
  git: SimpleGit,
  workspaceRoot: string,
): Effect.Effect<string | null, never, never> {
  return runGit(git, ['rev-parse', '--show-toplevel'], workspaceRoot).pipe(
    Effect.map((s) => (s === null || s === '' ? null : s)),
  );
}

// ============================================================================
// GitService — Effect Context Service
// ============================================================================

export class GitService extends Context.Tag('GitService')<
  GitService,
  {
    /** 返回当前工作区是否在 git 仓库中（对应 Python is_git_repo）。 */
    readonly isGitRepo: () => Effect.Effect<boolean, never>;

    /** 仓库根路径，非 git 仓库返回 null。 */
    readonly repoRoot: () => Effect.Effect<string | null, never>;

    /** 获取 git status 解析结果（对应 Python get_dirty_files + porcelain）。 */
    readonly status: () => Effect.Effect<GitStatus, never>;

    /** 获取已修改（含未跟踪）文件路径列表（对应 Python get_dirty_files）。 */
    readonly getDirtyFiles: () => Effect.Effect<ReadonlyArray<string>, never>;

    /** 自动提交指定路径的修改，返回 short hash（对应 Python auto_commit）。 */
    readonly autoCommit: (
      message: string,
      paths: ReadonlyArray<string>,
    ) => Effect.Effect<AutoCommitResult, never>;

    /** 撤销最近一次 codepilot 提交（对应 Python undo_last_commit）。 */
    readonly undoLastCommit: () => Effect.Effect<UndoResult, never>;

    /** 获取 HEAD 短 hash（前 8 字符）。 */
    readonly headShort: () => Effect.Effect<string | null, never>;

    /** 获取 diff 文本（对应 ADR-024 任务规范中的 diff）。 */
    readonly diff: () => Effect.Effect<string, never>;

    // ------------------------------------------------------------------------
    // Worktree 隔离操作（对应 Python create_worktree / list_worktrees / delete_worktree / switch_worktree）
    // ------------------------------------------------------------------------

    /** 创建新的 git worktree（对应 Python create_worktree）。 */
    readonly createWorktree: (
      input: CreateWorktreeInput,
    ) => Effect.Effect<WorktreeInfo | null, never>;

    /** 列出所有 git worktree（对应 Python list_worktrees）。 */
    readonly listWorktrees: () => Effect.Effect<ReadonlyArray<WorktreeInfo>, never>;

    /** 删除 git worktree（对应 Python delete_worktree）。 */
    readonly deleteWorktree: (worktreePath: string) => Effect.Effect<boolean, never>;

    /** 切换到指定 worktree（更新 GitService 内部 workspaceRoot 指向）。 */
    readonly switchWorktree: (worktreePath: string) => Effect.Effect<boolean, never>;

    /** 返回当前 workspaceRoot（受 switchWorktree 影响）。 */
    readonly currentWorkspaceRoot: () => string;
  }
>() {}

// ============================================================================
// GitLive — 生产 Layer（用 simple-git）
// ============================================================================

/**
 * 创建 GitLive Layer。
 *
 * 状态用闭包可变变量（与 ContextService/SecurityService 一致）。
 * workspaceRoot 可由 switchWorktree 动态更新。
 */
export const GitLive = (config: GitConfig): Layer.Layer<GitService, never> =>
  Layer.effect(
    GitService,
    Effect.gen(function* () {
      const timeoutMs = config.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS;
      // 闭包可变状态（对应 Python self.workspace_root）
      let workspaceRoot = config.workspaceRoot;
      const git = simpleGit(workspaceRoot, { timeout: { block: timeoutMs } });

      // 探测仓库根（对应 Python __init__ 中 self.repo 赋值）
      let repo: string | null = yield* detectRepo(git, workspaceRoot);

      const ensureRepo: <A, E>(
        ok: Effect.Effect<A, E, never>,
        fallback: A,
      ) => Effect.Effect<A, E, never> = (ok, fallback) =>
        repo === null ? Effect.succeed(fallback) : ok;

      return GitService.of({
        isGitRepo: () => Effect.succeed(repo !== null),

        repoRoot: () => Effect.succeed(repo),

        status: () =>
          ensureRepo(
            Effect.gen(function* () {
              const out = yield* runGitRaw(git, ['status', '--porcelain'], workspaceRoot);
              const raw = out ?? '';
              const entries = parsePorcelain(raw);
              const dirtyFiles = entries.map((e) => e.path);
              return { entries, dirtyFiles, raw };
            }) as Effect.Effect<GitStatus, never, never>,
            { entries: [], dirtyFiles: [], raw: '' } as GitStatus,
          ),

        getDirtyFiles: () =>
          ensureRepo(
            Effect.gen(function* () {
              const out = yield* runGitRaw(git, ['status', '--porcelain'], workspaceRoot);
              return parsePorcelain(out ?? '').map((e) => e.path);
            }) as Effect.Effect<ReadonlyArray<string>, never, never>,
            [] as ReadonlyArray<string>,
          ),

        autoCommit: (message: string, paths: ReadonlyArray<string>) =>
          Effect.gen(function* () {
            if (repo === null || paths.length === 0) return null;
            const commitMessage = message.startsWith(CODEPILOT_PREFIX)
              ? message
              : `${CODEPILOT_PREFIX} ${message}`;
            const strPaths = Array.from(paths);

            const addOk = yield* runGit(git, ['add', ...strPaths], workspaceRoot);
            if (addOk === null) return null;

            const commitOk = yield* runGit(
              git,
              ['commit', '--only', '-m', commitMessage, '--', ...strPaths],
              workspaceRoot,
            );
            if (commitOk === null) return null;

            const head = yield* runGit(git, ['rev-parse', 'HEAD'], workspaceRoot);
            if (head === null) return null;
            return head.slice(0, 8);
          }) as Effect.Effect<AutoCommitResult, never, never>,

        undoLastCommit: () =>
          Effect.gen(function* () {
            if (repo === null) return { success: false, message: '非 git 仓库，无法撤销提交' };
            const logLine = yield* runGit(git, ['log', '--oneline', '-1'], workspaceRoot);
            if (logLine === null)
              return { success: false, message: '无法读取 git log（可能无提交）' };

            const spaceIdx = logLine.indexOf(' ');
            if (spaceIdx < 0 || spaceIdx === logLine.length - 1) {
              return { success: false, message: '无法解析提交信息' };
            }
            const commitMessage = logLine.slice(spaceIdx + 1);

            if (!commitMessage.startsWith(CODEPILOT_PREFIX)) {
              return { success: false, message: '最近一次提交不是 codepilot 提交，拒绝回滚' };
            }

            const hasParent = yield* runGit(
              git,
              ['rev-parse', '--verify', 'HEAD~1'],
              workspaceRoot,
            );
            const resetOk =
              hasParent !== null
                ? yield* runGit(git, ['reset', '--soft', 'HEAD~1'], workspaceRoot)
                : yield* runGit(git, ['update-ref', '-d', 'HEAD'], workspaceRoot);

            if (resetOk === null) return { success: false, message: 'git reset 失败' };
            return { success: true, message: commitMessage };
          }) as Effect.Effect<UndoResult, never, never>,

        headShort: () =>
          ensureRepo(
            Effect.gen(function* () {
              const head = yield* runGit(git, ['rev-parse', 'HEAD'], workspaceRoot);
              return head === null ? null : head.slice(0, 8);
            }) as Effect.Effect<string | null, never, never>,
            null,
          ),

        diff: () =>
          ensureRepo(
            Effect.gen(function* () {
              const out = yield* runGitRaw(git, ['diff', 'HEAD'], workspaceRoot);
              return out ?? '';
            }) as Effect.Effect<string, never, never>,
            '',
          ),

        // ----------------------------------------------------------------------
        // Worktree
        // ----------------------------------------------------------------------

        createWorktree: (input: CreateWorktreeInput) =>
          Effect.gen(function* () {
            if (repo === null) return null;
            const branchName = input.branch ?? `codepilot/${input.name}`;
            const baseRef = input.base ?? 'HEAD';
            const worktreePath = nodePath.join(repo, WORKTREE_DIR, input.name);

            yield* Effect.tryPromise({
              try: async () => {
                await nodeFs.mkdir(nodePath.dirname(worktreePath), { recursive: true });
              },
              catch: () => null as unknown as null,
            }).pipe(Effect.catchAll(() => Effect.succeed(undefined)));

            const result = yield* runGit(
              git,
              ['worktree', 'add', '-b', branchName, worktreePath, baseRef],
              repo,
            );
            if (result === null) return null;

            const head = yield* runGit(git, ['rev-parse', 'HEAD'], worktreePath);
            return {
              path: worktreePath,
              branch: branchName,
              head: head ?? '',
              isMain: false,
            };
          }) as Effect.Effect<WorktreeInfo | null, never, never>,

        listWorktrees: () =>
          ensureRepo(
            Effect.gen(function* () {
              const out = yield* runGitRaw(
                git,
                ['worktree', 'list', '--porcelain'],
                repo ?? undefined,
              );
              if (out === null) return [];
              return parseWorktreeList(out);
            }) as Effect.Effect<ReadonlyArray<WorktreeInfo>, never, never>,
            [] as ReadonlyArray<WorktreeInfo>,
          ),

        deleteWorktree: (worktreePath: string) =>
          Effect.gen(function* () {
            if (repo === null) return false;
            const ok = yield* runGit(git, ['worktree', 'remove', worktreePath], repo);
            if (ok !== null) return true;
            const forceOk = yield* runGit(
              git,
              ['worktree', 'remove', '--force', worktreePath],
              repo,
            );
            return forceOk !== null;
          }) as Effect.Effect<boolean, never, never>,

        switchWorktree: (worktreePath: string) =>
          Effect.gen(function* () {
            const exists = yield* Effect.tryPromise({
              try: async () => {
                await nodeFs.access(worktreePath);
                return true;
              },
              catch: () => null as unknown as null,
            }).pipe(Effect.catchAll(() => Effect.succeed(false)));
            if (!exists) return false;
            workspaceRoot = worktreePath;
            repo = yield* detectRepo(git, workspaceRoot);
            return true;
          }) as Effect.Effect<boolean, never, never>,

        currentWorkspaceRoot: () => workspaceRoot,
      });
    }),
  );

// ============================================================================
// 测试用 Layer（与 GitLive 一致，便于测试覆盖）
// ============================================================================

export const GitTestLive = (config: GitConfig): Layer.Layer<GitService, never> => GitLive(config);

// ============================================================================
// Porcelain 输出解析（对应 Python get_dirty_files 的字符串切分逻辑）
// ============================================================================

/** 解析 git status --porcelain 输出为条目列表。 */
export function parsePorcelain(raw: string): GitStatusEntry[] {
  const entries: GitStatusEntry[] = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    if (line.length < 3) continue;
    const status = line.slice(0, 2);
    let filePart = line.slice(3);
    let fromPath: string | undefined;
    // 重命名格式: "R  old -> new"
    const arrowIdx = filePart.indexOf(' -> ');
    if (arrowIdx >= 0) {
      fromPath = filePart.slice(0, arrowIdx);
      filePart = filePart.slice(arrowIdx + 4);
    }
    // 去除首尾空白和引号
    filePart = filePart.trim().replace(/^"(.*)"$/, '$1');
    if (filePart) entries.push({ status, path: filePart, fromPath });
  }
  return entries;
}

// ============================================================================
// Worktree list --porcelain 解析（对应 Python _parse_worktree_entry + list_worktrees）
// ============================================================================

/** 解析 git worktree list --porcelain 输出为 WorktreeInfo 列表。 */
export function parseWorktreeList(raw: string): WorktreeInfo[] {
  const worktrees: WorktreeInfo[] = [];
  let current: Record<string, string> = {};

  const flush = () => {
    if (Object.keys(current).length > 0 && current.path !== undefined) {
      const p = current.path;
      const isMain = !p.includes('codepilot') && !p.includes('.worktrees');
      worktrees.push({
        path: p,
        branch: current.branch ?? '',
        head: current.head ?? '',
        isMain,
      });
      current = {};
    }
  };

  for (const line of raw.split('\n')) {
    if (!line) {
      flush();
      continue;
    }
    if (line.startsWith('worktree ')) {
      current.path = line.slice('worktree '.length);
    } else if (line.startsWith('HEAD ')) {
      current.head = line.slice('HEAD '.length);
    } else if (line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length);
    } else if (line === 'detached') {
      current.branch = '(detached)';
    }
  }
  flush();
  return worktrees;
}
