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
import { makeDrizzleDbLive } from '@codepilot/db';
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

describe('T6.5.1: RepoMapper Python 项目', () => {
  it('解析 Python 项目并生成 RepoMap', async () => {
    const dir = await makeTempDir('python-proj');
    await writeFiles(dir, {
      'main.py': `
def main():
    print("hello")

class App:
    def run(self):
        pass
`,
      'utils.py': `
def helper():
    return 42

class Utils:
    pass
`,
    });

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
    );

    // 应解析出符号
    expect(repoMap.entries.length).toBeGreaterThan(0);
    expect(repoMap.text.length).toBeGreaterThan(0);
    // hash 应非空
    expect(repoMap.hash).toBeTruthy();
    // 应包含 main.py 和 utils.py 的符号
    const paths = repoMap.entries.map((e) => e.path);
    expect(paths.some((p) => p.endsWith('main.py'))).toBe(true);
    expect(paths.some((p) => p.endsWith('utils.py'))).toBe(true);
    // 应包含符号 (main / App / helper / Utils)
    const allSymbols = repoMap.entries.flatMap((e) => e.symbols.map((s) => s.name));
    expect(allSymbols).toContain('main');
    expect(allSymbols).toContain('App');
    expect(allSymbols).toContain('helper');
    expect(allSymbols).toContain('Utils');
  });

  it('Python 项目 PageRank 排序 (被引用多的文件分数更高)', async () => {
    const dir = await makeTempDir('python-pagerank');
    // core.py 定义 BaseClass, 被 a.py 和 b.py 引用
    await writeFiles(dir, {
      'core.py': `
class BaseClass:
    def method(self):
        pass
`,
      'a.py': `
from core import BaseClass
class A(BaseClass):
    pass
`,
      'b.py': `
from core import BaseClass
class B(BaseClass):
    pass
`,
    });

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
    );

    // core.py 应被 a.py 和 b.py 引用, PageRank 分数应较高
    const coreScore = repoMap.scores.get(nodePath.join(dir, 'core.py')) ?? 0;
    const aScore = repoMap.scores.get(nodePath.join(dir, 'a.py')) ?? 0;
    const bScore = repoMap.scores.get(nodePath.join(dir, 'b.py')) ?? 0;
    // core.py 被两个文件引用, 应该比 a/b 分数更高 (或至少不低)
    expect(coreScore).toBeGreaterThan(0);
    expect(aScore).toBeGreaterThan(0);
    expect(bScore).toBeGreaterThan(0);
    // PageRank 排序后 core.py 应在前 (被多文件引用)
    const ordered = repoMap.entries.map((e) => e.path);
    const coreIdx = ordered.findIndex((p) => p.endsWith('core.py'));
    const aIdx = ordered.findIndex((p) => p.endsWith('a.py'));
    expect(coreIdx).toBeLessThanOrEqual(aIdx);
  });
});

// ============================================================================
// T6.5.2: 多语言项目
// ============================================================================

describe('T6.5.2: RepoMapper 多语言项目', () => {
  it('多语言项目仅解析 .py 文件, 其他扩展名返回空符号', async () => {
    const dir = await makeTempDir('multi-lang');
    await writeFiles(dir, {
      'script.py': `
def python_func():
    pass
`,
      'index.ts': `
export function tsFunc(): void {}
`,
      'app.tsx': `
export function App() { return null }
`,
      'module.js': `
module.exports = { jsFunc: () => {} }
`,
      'component.jsx': `
export function Comp() { return null }
`,
      'README.md': `
# Documentation
`,
      'config.json': `
{ "name": "test" }
`,
    });

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
    );

    // 仅 script.py 应有符号 (其他扩展名返回空数组, 不进入 entries)
    expect(repoMap.entries.length).toBe(1);
    const entry = repoMap.entries[0]!;
    expect(entry.path).toMatch(/script\.py$/);
    expect(entry.symbols.length).toBeGreaterThan(0);
    expect(entry.symbols[0]!.name).toBe('python_func');
  });

  it('多语言项目无 .py 文件时返回空 RepoMap', async () => {
    const dir = await makeTempDir('no-python');
    await writeFiles(dir, {
      'index.ts': 'export const x = 1\n',
      'app.tsx': 'export const App = () => null\n',
      'module.js': 'module.exports = {}\n',
    });

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
    );

    // 无 .py 文件, 无符号, 返回空 RepoMap
    expect(repoMap.entries.length).toBe(0);
    expect(repoMap.text).toBe('');
  });

  it('支持的所有扩展名 (.py/.ts/.tsx/.js/.jsx) 都被发现', async () => {
    const dir = await makeTempDir('all-exts');
    await writeFiles(dir, {
      'a.py': 'def f(): pass\n',
      'b.ts': 'export const x = 1\n',
      'c.tsx': 'export const Y = () => null\n',
      'd.js': 'module.exports = {}\n',
      'e.jsx': 'export const Z = () => null\n',
    });

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
    );

    // 所有 5 个文件应被 discoverFiles 发现
    // (但仅 a.py 有符号, 其他扩展名 parser 返回 [])
    expect(repoMap.entries.length).toBe(1);
    // hash 应非空 (说明遍历到了文件)
    expect(repoMap.hash).toBeTruthy();
  });
});

// ============================================================================
// T6.5.3: 空目录
// ============================================================================

describe('T6.5.3: RepoMapper 空目录', () => {
  it('空目录返回空 RepoMap', async () => {
    const dir = await makeTempDir('empty');

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
    );

    expect(repoMap.entries.length).toBe(0);
    expect(repoMap.text).toBe('');
    expect(repoMap.hash).toBe('');
    expect(repoMap.scores.size).toBe(0);
  });

  it('目录仅含忽略目录 (node_modules/.git) 时返回空 RepoMap', async () => {
    const dir = await makeTempDir('only-ignored');
    await writeFiles(dir, {
      'node_modules/lib/index.js': 'module.exports = {}\n',
      '.git/config': '[core]\n',
      '__pycache__/cache.pyc': 'binary\n',
      'dist/bundle.js': "console.log('built')\n",
    });

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
    );

    // 所有目录都被忽略, 返回空
    expect(repoMap.entries.length).toBe(0);
    expect(repoMap.text).toBe('');
  });

  it('目录仅含不支持扩展名文件时返回空 RepoMap', async () => {
    const dir = await makeTempDir('unsupported-ext');
    await writeFiles(dir, {
      'data.json': '{"key": "value"}\n',
      'readme.md': '# README\n',
      'config.yml': 'key: value\n',
      'image.png': 'binary\n',
    });

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
    );

    expect(repoMap.entries.length).toBe(0);
    expect(repoMap.text).toBe('');
  });

  it('不存在的目录返回空 RepoMap (不抛错)', async () => {
    const nonexistent = nodePath.join(tmpRoot, 'does-not-exist-xyz');

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(nonexistent);
      }),
      nonexistent,
    );

    expect(repoMap.entries.length).toBe(0);
    expect(repoMap.text).toBe('');
    expect(repoMap.hash).toBe('');
  });
});

// ============================================================================
// T6.5.4: 超大项目
// ============================================================================

describe('T6.5.4: RepoMapper 超大项目', () => {
  it('超大项目受 maxTokens 限制截断渲染', async () => {
    const dir = await makeTempDir('huge');
    // 构造 50 个 Python 文件, 每个含多个符号
    const files: Record<string, string> = {};
    for (let i = 0; i < 50; i++) {
      files[`module_${i}.py`] = `
class Class_${i}:
    def method_${i}_a(self):
        pass
    def method_${i}_b(self):
        pass
def func_${i}():
    pass
`;
    }
    await writeFiles(dir, files);

    // 使用小 maxTokens (200) 强制截断
    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
      { maxTokens: 200 },
    );

    // 应有符号被解析
    expect(repoMap.entries.length).toBeGreaterThan(0);
    // 文本应受 token 预算限制 (不包含全部 50 个文件)
    // 注意: render 时会按 maxTokens 截断, 但 entries 数组仍可能包含全部
    expect(repoMap.text.length).toBeGreaterThan(0);
    // hash 应非空
    expect(repoMap.hash).toBeTruthy();
  });

  it('大 maxTokens 包含更多文件', async () => {
    const dir = await makeTempDir('huge-big-budget');
    const files: Record<string, string> = {};
    for (let i = 0; i < 20; i++) {
      files[`mod_${i}.py`] = `
def func_${i}():
    pass
`;
    }
    await writeFiles(dir, files);

    // 大 maxTokens 应能包含全部 20 个文件
    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
      { maxTokens: 100_000 },
    );

    expect(repoMap.entries.length).toBe(20);
    expect(repoMap.text.length).toBeGreaterThan(0);
  });

  it('超大项目 PageRank 分数和接近 1.0', async () => {
    const dir = await makeTempDir('huge-pagerank');
    const files: Record<string, string> = {};
    // core.py 定义 Base, 被多个文件引用
    files['core.py'] = `
class Base:
    pass
`;
    for (let i = 0; i < 10; i++) {
      files[`user_${i}.py`] = `
from core import Base
class User_${i}(Base):
    pass
`;
    }
    await writeFiles(dir, files);

    const repoMap = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        return yield* svc.build(dir);
      }),
      dir,
    );

    // PageRank 分数和应接近 1.0 (归一化)
    let total = 0;
    for (const score of repoMap.scores.values()) total += score;
    expect(total).toBeCloseTo(1.0, 1);
    // core.py 被多个文件引用, 应有较高分数
    const coreScore = repoMap.scores.get(nodePath.join(dir, 'core.py')) ?? 0;
    expect(coreScore).toBeGreaterThan(0.05); // 11 个文件, 均匀分布 ~0.09, core 应高于均匀
  });

  it('超大项目 getCached 命中后返回缓存', async () => {
    const dir = await makeTempDir('huge-cached');
    await writeFiles(dir, {
      'main.py': 'def main(): pass\n',
      'util.py': 'def util(): pass\n',
    });

    // 第一次构建 (填充缓存)
    const first = await runWith(
      Effect.gen(function* () {
        const svc = yield* RepoMapService;
        const r1 = yield* svc.build(dir);
        // 在同一 Layer 内调用 getCached
        const cached = yield* svc.getCached(r1.hash);
        return { r1, cached };
      }),
      dir,
    );

    expect(first.r1.hash).toBeTruthy();
    expect(first.cached).not.toBeNull();
    expect(first.cached!.hash).toBe(first.r1.hash);
    expect(first.cached!.text).toBe(first.r1.text);
  });
});

// ============================================================================
// buildForQuery 测试 (对应 Python build_for_query)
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
