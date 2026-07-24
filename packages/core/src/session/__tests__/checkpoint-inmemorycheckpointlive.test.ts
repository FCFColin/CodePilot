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

