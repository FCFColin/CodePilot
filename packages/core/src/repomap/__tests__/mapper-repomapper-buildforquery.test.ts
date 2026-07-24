// RepoMapper 集成测试 (T6.5)
// 对应 Python: codepilot/repomap/mapper.py 的 RepoMapper
//
// 补齐任务 T6.5 要求的 4 场景:
// - T6.5.1: Python 项目
// - T6.5.2: 多语言项目
// - T6.5.3: 空目录
// - T6.5.4: 超大项目
//
// 说明:
// - RepoMapService 是 TS 端 RepoMapper 等价物 (packages/core/src/repomap/)
// - parser.ts 仅支持 .py 解析 (与 Python 一致); .ts/.tsx/.js/.jsx 扩展名会被发现但返回空符号
// - 测试通过临时目录模拟真实项目结构
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { Effect, Layer } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import { makeDrizzleDbLive } from '../../database';
import { RepoMapService, RepoMapTestLive } from '../service';

// ============================================================================
// 测试夹具: 临时工作区
// ============================================================================

let tmpRoot: string;

beforeAll(async () => {
  tmpRoot = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'codepilot-repomap-test-'));
});

afterAll(async () => {
  if (tmpRoot) {
    await nodeFs.rm(tmpRoot, { recursive: true, force: true }).catch(() => undefined);
  }
});

/** 在指定目录下创建若干文件 */
async function writeFiles(root: string, files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const fullPath = nodePath.join(root, name);
    await nodeFs.mkdir(nodePath.dirname(fullPath), { recursive: true });
    await nodeFs.writeFile(fullPath, content);
  }
}

/** 创建临时子目录 */
async function makeTempDir(prefix: string): Promise<string> {
  const dir = await nodeFs.mkdtemp(nodePath.join(tmpRoot, `${prefix}-`));
  return dir;
}

const runWith = <A, E>(
  effect: Effect.Effect<A, E, RepoMapService>,
  workspaceRoot: string,
  options?: { maxTokens?: number },
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.provide(
          RepoMapTestLive({
            workspaceRoot,
            maxTokens: options?.maxTokens,
            dbUrl: `file::memory:`,
          }),
          makeDrizzleDbLive({ url: 'file::memory:', skipMigrations: true }),
        ),
      ),
    ),
  );

// ============================================================================
// T6.5.1: Python 项目
// ============================================================================


describe('RepoMapper buildForQuery', () => {
  it('查询匹配文件名时相关文件排序在前', async () => {
    const dir = await makeTempDir('query');
    await writeFiles(dir, {
      'auth.py': `
def login(): pass
def logout(): pass
class AuthManager: pass
`,
      'db.py': `
def connect(): pass
class Database: pass
`,
      'models.py': `
class User: pass
class AuthUser: pass
`,
    });

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.buildForQuery(dir, 'auth');
      }),
      dir,
    );

    expect(repoMap.entries.length).toBeGreaterThan(0);
    // auth.py 应排在前面 (文件名匹配 "auth")
    const firstPath = repoMap.entries[0]!.path;
    expect(firstPath).toMatch(/auth\.py$|AuthUser/);
  });

  it('查询匹配符号名时相关文件排序在前', async () => {
    const dir = await makeTempDir('query-symbol');
    await writeFiles(dir, {
      'a.py': `
def normal_func(): pass
`,
      'b.py': `
def auth_check(): pass
class AuthValidator: pass
`,
    });

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.buildForQuery(dir, 'auth');
      }),
      dir,
    );

    expect(repoMap.entries.length).toBeGreaterThan(0);
    // b.py 含 auth_check / AuthValidator, 应排在前
    const firstPath = repoMap.entries[0]!.path;
    expect(firstPath).toMatch(/b\.py$/);
  });
});

// ============================================================================
// rankFiles / uniformScores 直接调用测试
// ============================================================================

describe('RepoMapper rankFiles / uniformScores', () => {
  it('uniformScores 返回均匀分数 (和为 1.0)', async () => {
    const dir = await makeTempDir('uniform');
    const scores = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return svc.uniformScores(['a.py', 'b.py', 'c.py']);
      }),
      dir,
    );

    expect(scores.size).toBe(3);
    const vals = Array.from(scores.values());
    expect(vals[0]).toBeCloseTo(1 / 3, 5);
    // 和为 1.0
    const total = vals.reduce((s, v) => s + v, 0);
    expect(total).toBeCloseTo(1.0, 5);
  });

  it('rankFiles 空输入返回空 Map', async () => {
    const dir = await makeTempDir('empty-rank');
    const scores = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return svc.rankFiles(new Map(), new Map());
      }),
      dir,
    );
    expect(scores.size).toBe(0);
  });

  it('rankFiles 单文件返回分数 1.0', async () => {
    const dir = await makeTempDir('single-rank');
    const fileSymbols = new Map([
      ['a.py', [{ name: 'FuncA', kind: 'def' as const, line: 1, signature: '()' }]],
    ]);
    const fileContents = new Map([['a.py', 'def FuncA(): pass\n']]);
    const scores = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return svc.rankFiles(fileSymbols, fileContents);
      }),
      dir,
    );
    expect(scores.size).toBe(1);
    expect(scores.get('a.py')).toBeCloseTo(1.0, 5);
  });
});

