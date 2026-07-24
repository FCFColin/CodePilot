// ContextProvider impl 单元测试
// 对应 T1.D.7: 6 个 ContextProvider impl（File/Directory/Git/Diff/Search/Web）
// Task 2.5: 降级为工厂函数模式，移除 Context.Tag / Layer 相关测试
import { describe, it, expect, beforeAll, afterAll, beforeEach, mock } from 'bun:test';
import { Effect } from 'effect';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ContextService } from '../../service';
import { ContextTestLive } from '../../layer';
import {
  makeFileProvider,
  makeDirectoryProvider,
  makeGitProvider,
  makeDiffProvider,
  makeSearchProvider,
  makeWebProvider,
} from '../impl';
import { truncateLines, truncateChars, isIgnored, DEFAULT_IGNORE_NAMES } from '../helpers';

// ============================================================================
// 测试夹具：临时工作区
// ============================================================================

let tempRoot: string;

// ============================================================================
// simple-git mock：避免全量套件并发下 git 子进程间歇失败导致的 flaky 测试。
// 测试 provider 的格式化逻辑，不依赖真实 git 子进程。
// ============================================================================
const gitState = {
  isRepo: true,
  branch: 'main',
  shortHash: 'abc1234',
  statusFiles: [] as Array<{ index: string; working_dir: string; path: string }>,
  commits: [
    { hash: 'abc1234567', date: '2026-01-01', message: 'initial commit', author_name: 'Test' },
  ],
  diffFiles: [] as Array<{ file: string; insertions: number; deletions: number }>,
  diffInsertions: 0,
  diffDeletions: 0,
  diff: '',
};

const resetGitState = () => {
  gitState.isRepo = true;
  gitState.branch = 'main';
  gitState.shortHash = 'abc1234';
  gitState.statusFiles = [];
  gitState.commits = [
    { hash: 'abc1234567', date: '2026-01-01', message: 'initial commit', author_name: 'Test' },
  ];
  gitState.diffFiles = [];
  gitState.diffInsertions = 0;
  gitState.diffDeletions = 0;
  gitState.diff = '';
};

const mockGitClient = {
  checkIsRepo: () => Promise.resolve(gitState.isRepo),
  revparse: (args: string[]) =>
    Promise.resolve(args.includes('--short') ? gitState.shortHash : gitState.branch),
  status: () => Promise.resolve({ files: gitState.statusFiles }),
  log: () => Promise.resolve({ all: gitState.commits }),
  diffSummary: () =>
    Promise.resolve({
      files: gitState.diffFiles,
      insertions: gitState.diffInsertions,
      deletions: gitState.diffDeletions,
    }),
  diff: () => Promise.resolve(gitState.diff),
};

mock.module('simple-git', () => ({ default: () => mockGitClient }));

beforeAll(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'codepilot-ctx-prov-'));
  // 创建测试文件结构
  await mkdir(join(tempRoot, 'src'), { recursive: true });
  await mkdir(join(tempRoot, 'src', 'utils'), { recursive: true });
  await mkdir(join(tempRoot, 'node_modules'), { recursive: true });
  await writeFile(join(tempRoot, 'README.md'), '# Test Project\n\nHello world.\n');
  await writeFile(
    join(tempRoot, 'src', 'index.ts'),
    "export const main = () => {\n  console.log('hello')\n}\n",
  );
  await writeFile(
    join(tempRoot, 'src', 'utils', 'helper.ts'),
    "export const helper = () => 42\nexport const SEARCH_TARGET = 'found-me'\n",
  );
  await writeFile(join(tempRoot, 'node_modules', 'ignored.js'), 'should be ignored\n');
});

afterAll(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

const runEffect = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

// ============================================================================
// helpers 测试
// ============================================================================


describe('ContextService + Provider 集成', () => {
  const runWith = <A, E>(effect: Effect.Effect<A, E, ContextService>) =>
    Effect.runPromise(effect.pipe(Effect.provide(ContextTestLive())));

  it('File provider 注册后合并到 systemPrompt', async () => {
    const provider = makeFileProvider({
      workspaceRoot: tempRoot,
      filePaths: ['README.md'],
    });
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.registerProvider(provider);
        return yield* svc.build([]);
      }),
    );
    expect(ctx.systemPrompt).toContain('Test Project');
  });

  it('Directory provider 注册后合并到 systemPrompt', async () => {
    const provider = makeDirectoryProvider({ workspaceRoot: tempRoot, maxDepth: 2 });
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.registerProvider(provider);
        return yield* svc.build([]);
      }),
    );
    expect(ctx.systemPrompt).toContain('Directory Tree');
  });

  it('Search provider 注册后合并到 systemPrompt', async () => {
    const provider = makeSearchProvider({
      workspaceRoot: tempRoot,
      queries: [{ pattern: 'hello' }],
    });
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.registerProvider(provider);
        return yield* svc.build([]);
      }),
    );
    expect(ctx.systemPrompt).toContain('Search Results');
  });

  it('多个 provider 同时注册', async () => {
    const fileProvider = makeFileProvider({
      workspaceRoot: tempRoot,
      filePaths: ['README.md'],
    });
    const dirProvider = makeDirectoryProvider({ workspaceRoot: tempRoot, maxDepth: 1 });
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.registerProvider(fileProvider);
        yield* svc.registerProvider(dirProvider);
        return yield* svc.build([]);
      }),
    );
    expect(ctx.systemPrompt).toContain('Files');
    expect(ctx.systemPrompt).toContain('Directory Tree');
  });

  it('unregisterProvider 移除 provider', async () => {
    const provider = makeFileProvider({
      workspaceRoot: tempRoot,
      filePaths: ['README.md'],
    });
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.registerProvider(provider);
        yield* svc.unregisterProvider('file');
        return yield* svc.build([]);
      }),
    );
    expect(ctx.systemPrompt).not.toContain('Test Project');
  });
});

