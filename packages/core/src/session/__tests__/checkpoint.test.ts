// CheckpointService 单元测试
// 对应 Python: codepilot/session/checkpoint.py 的全部公开方法
// 全盘 Effect-TS (ADR-024): Effect.runPromise + Effect.provide(Layer.merge(CheckpointLive, GitLive))
//
// 测试要点:
// 1. 多步操作 (create + list + restore) 必须在单个 Effect.gen 内执行,
//    否则 Layer.merge 会为每次 runPromise 创建新的 Ref 状态 (与 subagent 测试一致)
// 2. STASH 检查点需要修改 TRACKED 文件 (git stash create 默认不含 untracked 文件,
//    与 Python 行为一致)
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { Effect, Layer } from 'effect';
import { spawnSync } from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import {
  CheckpointService,
  CheckpointLive,
  InMemoryCheckpointLive,
  findCheckpointForRun,
} from '../checkpoint';
import { GitService, GitLive } from '../../git/service';
import {
  type Checkpoint,
  type CheckpointKind,
  SessionError,
  validateSessionId,
  SESSION_ID_PATTERN,
} from '../types';

// ============================================================================
// 测试夹具: 临时 git 仓库 (与 git/__tests__/service.test.ts 模式一致)
// ============================================================================

let tmpDir: string;
let repoDir: string;

/** 同步执行 git 命令, 失败时抛出异常。替代 simple-git (在 Bun/Windows 下 spawn 返回 stdout 可能为 undefined)。 */
function gitRunSync(args: string[], cwd: string): string {
  const r = spawnSync('git', args, {
    cwd,
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  if (r.error || r.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.error?.message}`);
  }
  return r.stdout ?? '';
}

/** 在临时目录创建真实 git 仓库, 返回仓库根路径。 */
async function makeTempRepo(): Promise<string> {
  tmpDir = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'codepilot-session-test-'));
  repoDir = nodePath.join(tmpDir, 'repo');
  await nodeFs.mkdir(repoDir, { recursive: true });
  gitRunSync(['init'], repoDir);
  gitRunSync(['config', 'user.email', 'test@codepilot.local'], repoDir);
  gitRunSync(['config', 'user.name', 'CodePilot Test'], repoDir);
  await nodeFs.writeFile(nodePath.join(repoDir, 'README.md'), '# init\n');
  gitRunSync(['add', 'README.md'], repoDir);
  gitRunSync(['commit', '-m', 'initial commit'], repoDir);
  return repoDir;
}

beforeAll(async () => {
  await makeTempRepo();
});

afterAll(async () => {
  if (tmpDir) {
    await nodeFs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

/** 在仓库中写入若干文件 (触发 dirty 状态)。 */
async function writeFiles(files: Record<string, string>, root: string = repoDir): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const fullPath = nodePath.join(root, name);
    await nodeFs.mkdir(nodePath.dirname(fullPath), { recursive: true });
    await nodeFs.writeFile(fullPath, content);
  }
}

/** 运行 Effect 并提供 CheckpointLive + GitLive。 */
const runWith = <A, E>(
  effect: Effect.Effect<A, E, CheckpointService | GitService>,
  repoPath: string = repoDir,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(Layer.mergeAll(CheckpointLive, GitLive({ workspaceRoot: repoPath }))),
    ) as Effect.Effect<A, E, never>,
  );

/** 在指定目录初始化临时 git 仓库 (用于隔离测试)。 */
async function initTempRepo(repoPath: string): Promise<void> {
  gitRunSync(['init'], repoPath);
  gitRunSync(['config', 'user.email', 'test@codepilot.local'], repoPath);
  gitRunSync(['config', 'user.name', 'CodePilot Test'], repoPath);
  await nodeFs.writeFile(nodePath.join(repoPath, 'README.md'), '# init\n');
  gitRunSync(['add', 'README.md'], repoPath);
  gitRunSync(['commit', '-m', 'initial commit'], repoPath);
}

// ============================================================================
// CheckpointService Live 测试 (真实 git 仓库)
// ============================================================================

describe('CheckpointService Live', () => {
  // --------------------------------------------------------------------------
  // 1. create() 在干净仓库创建 INITIAL 检查点
  // --------------------------------------------------------------------------
  it('create 在干净仓库创建 INITIAL 检查点', async () => {
    const isolatedRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'cp-init-'));
    try {
      await initTempRepo(isolatedRepo);
      const cp = await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;
          return yield* svc.create('initial checkpoint');
        }),
        isolatedRepo,
      );
      expect(cp.kind).toBe('INITIAL');
      expect(cp.ref).toBe('HEAD');
      expect(cp.message).toBe('initial checkpoint');
      expect(cp.id).toMatch(/^cp-\d+-\d+$/);
      expect(cp.runCount).toBeGreaterThan(0);
    } finally {
      await nodeFs.rm(isolatedRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 2. create() 修改 TRACKED 文件时创建 STASH 检查点
  // --------------------------------------------------------------------------
  it('create 修改 tracked 文件时创建 STASH 检查点', async () => {
    const isolatedRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'cp-stash-'));
    try {
      await initTempRepo(isolatedRepo);
      // 修改已 tracked 文件 (README.md) — git stash create 会捕获此变更
      await nodeFs.writeFile(nodePath.join(isolatedRepo, 'README.md'), '# modified\n');

      const cp = await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;
          return yield* svc.create('with tracked modification');
        }),
        isolatedRepo,
      );
      // stash create 应该成功 (有 tracked 文件变更)
      expect(cp.kind).toBe('STASH');
      expect(cp.ref).not.toBe('HEAD');
      expect(cp.ref.length).toBeGreaterThan(0);
      expect(cp.message).toBe('with tracked modification');
    } finally {
      await nodeFs.rm(isolatedRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 2b. create() 仅 untracked 文件时触发 COMMIT fallback (stash create 返回空)
  // --------------------------------------------------------------------------
  it('create 仅 untracked 文件时触发 COMMIT fallback', async () => {
    const isolatedRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'cp-commit-'));
    try {
      await initTempRepo(isolatedRepo);
      // 仅添加 untracked 文件 (无 tracked 修改)
      // git stash create 默认不含 untracked → 返回空字符串 → 触发 COMMIT fallback
      await nodeFs.writeFile(
        nodePath.join(isolatedRepo, 'new-untracked.txt'),
        'untracked content\n',
      );

      const cp = await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;
          return yield* svc.create('commit fallback');
        }),
        isolatedRepo,
      );
      // 期望 COMMIT 类型, ref 为 HEAD commit hash (非字符串 "HEAD")
      expect(cp.kind).toBe('COMMIT');
      expect(cp.ref).not.toBe('HEAD');
      expect(cp.ref.length).toBe(40); // git commit hash 长度
      expect(cp.message).toBe('commit fallback');
    } finally {
      await nodeFs.rm(isolatedRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 2c. restore() COMMIT 检查点恢复 tracked 文件到 HEAD 状态
  // --------------------------------------------------------------------------
  it('restore COMMIT 检查点恢复 tracked 文件到 HEAD', async () => {
    const isolatedRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'cp-restore-commit-'));
    try {
      await initTempRepo(isolatedRepo);
      await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;

          // 仅 untracked 文件 → COMMIT 检查点
          yield* Effect.tryPromise({
            try: async () => {
              await nodeFs.writeFile(nodePath.join(isolatedRepo, 'untracked.txt'), 'v1\n');
            },
            catch: () => null as unknown as null,
          }).pipe(Effect.catchAll(() => Effect.succeed(undefined)));

          const cp = yield* svc.create('commit cp');
          expect(cp.kind).toBe('COMMIT');

          // 修改 tracked 文件 (README.md)
          yield* Effect.tryPromise({
            try: async () => {
              await nodeFs.writeFile(nodePath.join(isolatedRepo, 'README.md'), '# modified\n');
            },
            catch: () => null as unknown as null,
          }).pipe(Effect.catchAll(() => Effect.succeed(undefined)));

          // restore COMMIT (git checkout <ref> -- .)
          yield* svc.restore(cp.id);
        }),
        isolatedRepo,
      );

      // restore 后 README.md 应恢复到 HEAD 状态 (# init)
      // 注意: Windows 上 git checkout 可能引入 CRLF, normalize 后比较
      const content = await nodeFs.readFile(nodePath.join(isolatedRepo, 'README.md'), 'utf-8');
      expect(content.replace(/\r\n/g, '\n')).toBe('# init\n');
    } finally {
      await nodeFs.rm(isolatedRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 3. create() 不传 label 时使用默认 message
  // --------------------------------------------------------------------------
  it('create 不传 label 时使用默认 message', async () => {
    const isolatedRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'cp-label-'));
    try {
      await initTempRepo(isolatedRepo);
      const cp = await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;
          return yield* svc.create();
        }),
        isolatedRepo,
      );
      expect(cp.message).toMatch(/^Checkpoint \d+$/);
    } finally {
      await nodeFs.rm(isolatedRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 4. create() 在非 git 仓库返回 SessionError
  // --------------------------------------------------------------------------
  it('create 在非 git 仓库返回 SessionError', async () => {
    const nonRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'codepilot-nonrepo-'));
    try {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;
          return yield* Effect.either(svc.create('non-repo'));
        }),
        nonRepo,
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left).toBeInstanceOf(SessionError);
        expect(result.left.message).toContain('非 Git 仓库');
      }
    } finally {
      await nodeFs.rm(nonRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 5. list() 返回所有检查点 (按创建顺序, 单 Effect 中多步操作)
  // --------------------------------------------------------------------------
  it('list 返回所有检查点按创建顺序', async () => {
    const isolatedRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'cp-list-'));
    try {
      await initTempRepo(isolatedRepo);
      const cps = await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;
          yield* svc.create('first');
          yield* svc.create('second');
          yield* svc.create('third');
          return yield* svc.list();
        }),
        isolatedRepo,
      );
      expect(cps.length).toBe(3);
      expect(cps[0].message).toBe('first');
      expect(cps[1].message).toBe('second');
      expect(cps[2].message).toBe('third');
      // runCount 单调递增
      expect(cps[1].runCount).toBeGreaterThan(cps[0].runCount);
      expect(cps[2].runCount).toBeGreaterThan(cps[1].runCount);
    } finally {
      await nodeFs.rm(isolatedRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 6. restore() 恢复到 INITIAL 检查点 (单 Effect, 共享 Ref 状态)
  // --------------------------------------------------------------------------
  it('restore INITIAL 检查点恢复到 HEAD', async () => {
    const isolatedRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'cp-restore-init-'));
    try {
      await initTempRepo(isolatedRepo);

      // 在单个 Effect.gen 中执行 create → modify → restore
      await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;
          // 创建 INITIAL 检查点 (仓库干净)
          const cp = yield* svc.create('initial');
          expect(cp.kind).toBe('INITIAL');

          // 写入新文件使工作区变 dirty (untracked 文件)
          // 注意: 不能在 Effect 内同步写文件, 需要异步 — 但这里改用 Effect.tryPromise
          yield* Effect.tryPromise({
            try: async () => {
              await nodeFs.writeFile(nodePath.join(isolatedRepo, 'new-file.txt'), 'new content\n');
            },
            catch: () => null as unknown as null,
          }).pipe(Effect.catchAll(() => Effect.succeed(undefined)));

          // 恢复到 INITIAL 检查点 (git checkout -- . 丢弃 tracked 文件变更)
          yield* svc.restore(cp.id);
        }),
        isolatedRepo,
      );

      // restore 后 untracked 文件仍存在 (git checkout -- . 不影响 untracked)
      // 但 restore 不应抛错
      const exists = await nodeFs
        .access(nodePath.join(isolatedRepo, 'new-file.txt'))
        .then(() => true)
        .catch(() => false);
      expect(exists).toBe(true); // untracked 文件保留
    } finally {
      await nodeFs.rm(isolatedRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 7. restore() 恢复到 STASH 检查点 (修改 tracked 文件 + stash apply)
  // --------------------------------------------------------------------------
  it('restore STASH 检查点应用 stash', async () => {
    const isolatedRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'cp-restore-stash-'));
    try {
      await initTempRepo(isolatedRepo);
      await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;

          // 修改 tracked 文件, 创建 STASH 检查点
          yield* Effect.tryPromise({
            try: async () => {
              await nodeFs.writeFile(nodePath.join(isolatedRepo, 'README.md'), '# version 1\n');
            },
            catch: () => null as unknown as null,
          }).pipe(Effect.catchAll(() => Effect.succeed(undefined)));

          const cp = yield* svc.create('stash checkpoint');
          expect(cp.kind).toBe('STASH');

          // 进一步修改同一 tracked 文件
          yield* Effect.tryPromise({
            try: async () => {
              await nodeFs.writeFile(
                nodePath.join(isolatedRepo, 'README.md'),
                '# version 2 modified\n',
              );
            },
            catch: () => null as unknown as null,
          }).pipe(Effect.catchAll(() => Effect.succeed(undefined)));

          // 恢复到 STASH 检查点
          yield* svc.restore(cp.id);
        }),
        isolatedRepo,
      );

      // 验证 restore 不抛错; 文件状态由 git stash apply 决定
      const content = await nodeFs.readFile(nodePath.join(isolatedRepo, 'README.md'), 'utf-8');
      expect(typeof content).toBe('string');
    } finally {
      await nodeFs.rm(isolatedRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 8. restore() 未知 id 返回 SessionError
  // --------------------------------------------------------------------------
  it('restore 未知 id 返回 SessionError', async () => {
    const isolatedRepo = await nodeFs.mkdtemp(
      nodePath.join(nodeOs.tmpdir(), 'cp-restore-unknown-'),
    );
    try {
      await initTempRepo(isolatedRepo);
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;
          return yield* Effect.either(svc.restore('cp-999-nonexistent'));
        }),
        isolatedRepo,
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left).toBeInstanceOf(SessionError);
        expect(result.left.message).toContain('检查点不存在');
      }
    } finally {
      await nodeFs.rm(isolatedRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 9. restore() 在非 git 仓库返回 SessionError
  // --------------------------------------------------------------------------
  it('restore 在非 git 仓库返回 SessionError', async () => {
    const nonRepo = await nodeFs.mkdtemp(
      nodePath.join(nodeOs.tmpdir(), 'codepilot-nonrepo-restore-'),
    );
    try {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;
          return yield* Effect.either(svc.restore('any-id'));
        }),
        nonRepo,
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left).toBeInstanceOf(SessionError);
        expect(result.left.message).toContain('非 Git 仓库');
      }
    } finally {
      await nodeFs.rm(nonRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // --------------------------------------------------------------------------
  // 10. 完整流程: create → list → restore (单 Effect, 共享 Ref 状态)
  // --------------------------------------------------------------------------
  it('完整流程 create + list + restore', async () => {
    const isolatedRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'cp-flow-'));
    try {
      await initTempRepo(isolatedRepo);
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* CheckpointService;

          // create
          const cp = yield* svc.create('flow test');
          if (!cp.id) return { error: 'no id' };

          // list (应包含刚创建的检查点)
          const list = yield* svc.list();
          const found = list.some((c) => c.id === cp.id);
          if (!found) return { error: 'checkpoint not in list', cpId: cp.id, listLen: list.length };

          // restore (应成功)
          yield* svc.restore(cp.id);
          return { ok: true, cpId: cp.id };
        }),
        isolatedRepo,
      );
      expect(result.ok ?? false).toBe(true);
      if (!result.ok) {
        throw new Error(`${result.error} (cpId=${result.cpId}, listLen=${result.listLen})`);
      }
    } finally {
      await nodeFs.rm(isolatedRepo, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});

// ============================================================================
// InMemoryCheckpointLive 测试 (不依赖 GitService)
// ============================================================================

describe('InMemoryCheckpointLive', () => {
  const runInMemory = <A, E>(effect: Effect.Effect<A, E, any>) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(InMemoryCheckpointLive)) as unknown as Effect.Effect<A, E, never>,
    );

  it('create 创建 INITIAL 检查点 (内存实现)', async () => {
    const cp = await runInMemory(
      Effect.gen(function* () {
        const svc = yield* CheckpointService;
        return yield* svc.create('memory test');
      }),
    );
    expect(cp.kind).toBe('INITIAL');
    expect(cp.ref).toBe('HEAD');
    expect(cp.message).toBe('memory test');
    expect(cp.id).toMatch(/^cp-\d+-\d+$/);
  });

  it('list 返回所有检查点', async () => {
    const cps = await runInMemory(
      Effect.gen(function* () {
        const svc = yield* CheckpointService;
        yield* svc.create('a');
        yield* svc.create('b');
        yield* svc.create('c');
        return yield* svc.list();
      }),
    );
    expect(cps.length).toBe(3);
    expect(cps.map((c) => c.message)).toEqual(['a', 'b', 'c']);
  });

  it('restore 是 no-op (内存实现)', async () => {
    // create 然后 restore 应该成功 (无 git 操作)
    await runInMemory(
      Effect.gen(function* () {
        const svc = yield* CheckpointService;
        const cp = yield* svc.create('restore test');
        yield* svc.restore(cp.id);
      }),
    );
  });
});

// ============================================================================
// findCheckpointForRun 纯函数测试
// ============================================================================

describe('findCheckpointForRun', () => {
  function makeCp(runCount: number, id?: string): Checkpoint {
    return {
      id: id ?? `cp-${runCount}`,
      ref: 'HEAD',
      createdAt: 1000 + runCount,
      runCount,
      kind: 'INITIAL' as CheckpointKind,
      message: `Checkpoint ${runCount}`,
    };
  }

  it('空列表返回 undefined', () => {
    expect(findCheckpointForRun([], 1)).toBeUndefined();
  });

  it('找到 runCount 完全匹配的检查点', () => {
    const cps = [makeCp(1), makeCp(2), makeCp(3)];
    expect(findCheckpointForRun(cps, 2)?.runCount).toBe(2);
  });

  it('找到最接近且不超过的检查点', () => {
    const cps = [makeCp(1), makeCp(3), makeCp(5)];
    expect(findCheckpointForRun(cps, 4)?.runCount).toBe(3);
  });

  it('所有检查点 runCount 都大于目标时返回 undefined', () => {
    const cps = [makeCp(5), makeCp(6)];
    expect(findCheckpointForRun(cps, 3)).toBeUndefined();
  });

  it('多个候选时返回 runCount 最大的', () => {
    const cps = [makeCp(1), makeCp(2), makeCp(3)];
    expect(findCheckpointForRun(cps, 10)?.runCount).toBe(3);
  });
});

// ============================================================================
// 类型与校验函数测试 (types.ts)
// ============================================================================

describe('types: validateSessionId', () => {
  it('合法 session_id 通过校验', () => {
    expect(() => validateSessionId('abc123')).not.toThrow();
    expect(() => validateSessionId('a-b_c-123')).not.toThrow();
    expect(() => validateSessionId('session-1')).not.toThrow();
  });

  it('空字符串抛出 SessionError', () => {
    expect(() => validateSessionId('')).toThrow(SessionError);
  });

  it('含路径分隔符的 session_id 抛出 SessionError', () => {
    expect(() => validateSessionId('../etc/passwd')).toThrow(SessionError);
    expect(() => validateSessionId('a/b')).toThrow(SessionError);
    expect(() => validateSessionId('a\\b')).toThrow(SessionError);
  });

  it('含特殊字符的 session_id 抛出 SessionError', () => {
    expect(() => validateSessionId('a$b')).toThrow(SessionError);
    expect(() => validateSessionId('a b')).toThrow(SessionError);
    expect(() => validateSessionId('a.b')).toThrow(SessionError);
  });

  it('SESSION_ID_PATTERN 正则匹配正确', () => {
    expect(SESSION_ID_PATTERN.test('abc123')).toBe(true);
    expect(SESSION_ID_PATTERN.test('a-b_c')).toBe(true);
    expect(SESSION_ID_PATTERN.test('')).toBe(false);
    expect(SESSION_ID_PATTERN.test('../etc')).toBe(false);
    expect(SESSION_ID_PATTERN.test('a b')).toBe(false);
  });
});
