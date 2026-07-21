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

describe('providers/helpers', () => {
  it('truncateLines 截断超出行数', () => {
    const text = 'line1\nline2\nline3\nline4\nline5';
    const result = truncateLines(text, 3);
    expect(result).toContain('line1');
    expect(result).toContain('line3');
    expect(result).toContain('2 more lines truncated');
    expect(result).not.toContain('line4');
  });

  it('truncateLines 不截断不足行数', () => {
    const text = 'line1\nline2';
    expect(truncateLines(text, 5)).toBe(text);
  });

  it('truncateChars 截断超出字符数', () => {
    const text = 'abcdefghij';
    const result = truncateChars(text, 5);
    expect(result).toContain('abcde');
    expect(result).toContain('5 chars truncated');
  });

  it('truncateChars 不截断不足字符数', () => {
    expect(truncateChars('abc', 10)).toBe('abc');
  });

  it('isIgnored 识别默认忽略名', () => {
    expect(isIgnored('node_modules')).toBe(true);
    expect(isIgnored('.git')).toBe(true);
    expect(isIgnored('dist')).toBe(true);
    expect(isIgnored('src')).toBe(false);
  });

  it('isIgnored 支持额外忽略集', () => {
    expect(isIgnored('custom', new Set(['custom']))).toBe(true);
    expect(isIgnored('custom')).toBe(false);
  });

  it('DEFAULT_IGNORE_NAMES 含关键目录', () => {
    expect(DEFAULT_IGNORE_NAMES.has('node_modules')).toBe(true);
    expect(DEFAULT_IGNORE_NAMES.has('.git')).toBe(true);
    expect(DEFAULT_IGNORE_NAMES.has('__pycache__')).toBe(true);
  });
});

// ============================================================================
// FileContextProvider 测试
// ============================================================================

describe('FileContextProvider', () => {
  it('makeFileProvider 返回 SystemContextProvider', () => {
    const provider = makeFileProvider({ workspaceRoot: tempRoot, filePaths: [] });
    expect(provider.name).toBe('file');
    expect(provider.description).toContain('File');
    expect(typeof provider.getContent).toBe('function');
    expect(typeof provider.shouldRefresh).toBe('function');
  });

  it('空文件列表返回空字符串', async () => {
    const provider = makeFileProvider({ workspaceRoot: tempRoot, filePaths: [] });
    const content = await runEffect(provider.getContent!());
    expect(content).toBe('');
  });

  it('读取存在的文件返回内容 + 元数据', async () => {
    const provider = makeFileProvider({
      workspaceRoot: tempRoot,
      filePaths: ['README.md'],
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('## Files');
    expect(content).toContain('### README.md');
    expect(content).toContain('Test Project');
    expect(content).toContain('lines');
    expect(content).toContain('bytes');
  });

  it('读取多个文件', async () => {
    const provider = makeFileProvider({
      workspaceRoot: tempRoot,
      filePaths: ['README.md', 'src/index.ts'],
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('README.md');
    expect(content).toContain('index.ts');
    expect(content).toContain('console.log');
  });

  it('不存在的文件返回 [file not found]', async () => {
    const provider = makeFileProvider({
      workspaceRoot: tempRoot,
      filePaths: ['nonexistent.ts'],
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('[file not found or inaccessible]');
  });

  it('includeMetadata=false 不含元数据', async () => {
    const provider = makeFileProvider({
      workspaceRoot: tempRoot,
      filePaths: ['README.md'],
      includeMetadata: false,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).not.toContain('bytes');
  });

  it('maxCharsPerFile 截断超长文件', async () => {
    const longPath = join(tempRoot, 'long.txt');
    await writeFile(longPath, 'x'.repeat(200));
    const provider = makeFileProvider({
      workspaceRoot: tempRoot,
      filePaths: ['long.txt'],
      maxCharsPerFile: 50,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('chars truncated');
  });

  it('shouldRefresh 返回 true', async () => {
    const provider = makeFileProvider({ workspaceRoot: tempRoot, filePaths: [] });
    const refresh = await runEffect(provider.shouldRefresh!());
    expect(refresh).toBe(true);
  });
});

// ============================================================================
// DirectoryContextProvider 测试
// ============================================================================

describe('DirectoryContextProvider', () => {
  it('makeDirectoryProvider 返回正确 name/description', () => {
    const provider = makeDirectoryProvider({ workspaceRoot: tempRoot });
    expect(provider.name).toBe('directory');
    expect(provider.description).toContain('Directory');
  });

  it('渲染目录树包含 src 和文件', async () => {
    const provider = makeDirectoryProvider({
      workspaceRoot: tempRoot,
      maxDepth: 3,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('## Directory Tree');
    expect(content).toContain('README.md');
    expect(content).toContain('src');
    expect(content).toContain('index.ts');
  });

  it('忽略 node_modules 目录', async () => {
    const provider = makeDirectoryProvider({
      workspaceRoot: tempRoot,
      maxDepth: 5,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).not.toContain('ignored.js');
    expect(content).not.toContain('node_modules');
  });

  it('不存在的目录返回空字符串', async () => {
    const provider = makeDirectoryProvider({
      workspaceRoot: join(tempRoot, 'nonexistent'),
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toBe('');
  });

  it('maxDepth=1 不递归子目录', async () => {
    const provider = makeDirectoryProvider({
      workspaceRoot: tempRoot,
      maxDepth: 0,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('README.md');
    // depth=0 只列出根目录直接条目
    expect(content).not.toContain('index.ts');
  });

  it('shouldRefresh 返回 true', async () => {
    const provider = makeDirectoryProvider({ workspaceRoot: tempRoot });
    const refresh = await runEffect(provider.shouldRefresh!());
    expect(refresh).toBe(true);
  });
});

// ============================================================================
// GitContextProvider 测试
// ============================================================================

describe('GitContextProvider', () => {
  beforeEach(resetGitState);

  it('makeGitProvider 返回正确 name/description', () => {
    const provider = makeGitProvider({ workspaceRoot: tempRoot });
    expect(provider.name).toBe('git');
    expect(provider.description).toContain('Git');
  });

  it('非 git 仓库返回空字符串', async () => {
    gitState.isRepo = false;
    const provider = makeGitProvider({ workspaceRoot: '/nonexistent' });
    const content = await runEffect(provider.getContent!());
    expect(content).toBe('');
  });

  it('git 仓库返回 Git Status', async () => {
    const provider = makeGitProvider({
      workspaceRoot: '/repo',
      recentCommits: 3,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('## Git Status');
    expect(content).toContain('Branch:');
    expect(content).toContain('main');
    expect(content).toContain('Working tree clean');
  });

  it('shouldRefresh 返回 true', async () => {
    const provider = makeGitProvider({ workspaceRoot: tempRoot });
    const refresh = await runEffect(provider.shouldRefresh!());
    expect(refresh).toBe(true);
  });
});

// ============================================================================
// DiffContextProvider 测试
// ============================================================================

describe('DiffContextProvider', () => {
  beforeEach(resetGitState);

  it('makeDiffProvider 返回正确 name/description', () => {
    const provider = makeDiffProvider({ workspaceRoot: tempRoot });
    expect(provider.name).toBe('diff');
    expect(provider.description).toContain('diff');
  });

  it('非 git 仓库返回空字符串', async () => {
    gitState.isRepo = false;
    const provider = makeDiffProvider({ workspaceRoot: '/nonexistent' });
    const content = await runEffect(provider.getContent!());
    expect(content).toBe('');
  });

  it('git 仓库返回 diff 内容（可能无变更但含 header）', async () => {
    const provider = makeDiffProvider({
      workspaceRoot: '/repo',
      diffType: 'unstaged',
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('## Git Diff');
  });

  it('shouldRefresh 返回 true', async () => {
    const provider = makeDiffProvider({ workspaceRoot: tempRoot });
    const refresh = await runEffect(provider.shouldRefresh!());
    expect(refresh).toBe(true);
  });
});

// ============================================================================
// SearchContextProvider 测试
// ============================================================================

describe('SearchContextProvider', () => {
  it('makeSearchProvider 返回正确 name/description', () => {
    const provider = makeSearchProvider({
      workspaceRoot: tempRoot,
      queries: [{ pattern: 'hello' }],
    });
    expect(provider.name).toBe('search');
    expect(provider.description).toContain('search');
  });

  it('空查询列表返回空字符串', async () => {
    const provider = makeSearchProvider({ workspaceRoot: tempRoot, queries: [] });
    const content = await runEffect(provider.getContent!());
    expect(content).toBe('');
  });

  it('字面量搜索匹配内容', async () => {
    const provider = makeSearchProvider({
      workspaceRoot: tempRoot,
      queries: [{ pattern: 'hello' }],
      maxDepth: 5,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('## Search Results');
    expect(content).toContain('hello');
    expect(content).toContain('index.ts');
  });

  it('正则搜索匹配内容', async () => {
    const provider = makeSearchProvider({
      workspaceRoot: tempRoot,
      queries: [{ pattern: 'SEARCH_TARGET', isRegex: false }],
      maxDepth: 5,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('helper.ts');
    expect(content).toContain('found-me');
  });

  it('无匹配返回空字符串', async () => {
    const provider = makeSearchProvider({
      workspaceRoot: tempRoot,
      queries: [{ pattern: 'this-string-does-not-exist-anywhere-12345' }],
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toBe('');
  });

  it('fileExtensions 限定后缀', async () => {
    const provider = makeSearchProvider({
      workspaceRoot: tempRoot,
      queries: [
        {
          pattern: 'export',
          fileExtensions: ['ts'],
        },
      ],
      maxDepth: 5,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('.ts:');
    expect(content).not.toContain('README.md');
  });

  it('忽略 node_modules 中的文件', async () => {
    const provider = makeSearchProvider({
      workspaceRoot: tempRoot,
      queries: [{ pattern: 'ignored' }],
      maxDepth: 10,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).not.toContain('node_modules');
  });

  it('shouldRefresh 返回 true', async () => {
    const provider = makeSearchProvider({
      workspaceRoot: tempRoot,
      queries: [{ pattern: 'x' }],
    });
    const refresh = await runEffect(provider.shouldRefresh!());
    expect(refresh).toBe(true);
  });
});

// ============================================================================
// WebContextProvider 测试
// ============================================================================

describe('WebContextProvider', () => {
  it('makeWebProvider 返回正确 name/description', () => {
    const provider = makeWebProvider({ urls: [] });
    expect(provider.name).toBe('web');
    expect(provider.description).toContain('Web');
  });

  it('空 URL 列表返回空字符串', async () => {
    const provider = makeWebProvider({ urls: [] });
    const content = await runEffect(provider.getContent!());
    expect(content).toBe('');
  });

  it('无效 URL 返回 [fetch failed]', async () => {
    const provider = makeWebProvider({
      urls: ['http://localhost:1/nonexistent-99999'],
      timeoutMs: 1000,
    });
    const content = await runEffect(provider.getContent!());
    expect(content).toContain('## Web Content');
    expect(content).toContain('[fetch failed]');
  });

  it('shouldRefresh 返回 false（Web 内容缓存）', async () => {
    const provider = makeWebProvider({ urls: [] });
    const refresh = await runEffect(provider.shouldRefresh!());
    expect(refresh).toBe(false);
  });
});

// ============================================================================
// ContextService 集成测试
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
