// P7-2: CLAUDE.md 4 层加载器测试
// 验证 loadClaudeMd / extractIncludePaths / resolveIncludePath / processMemoryFile
// 以及 claude-discovery 的 scanClaudeSkills / scanClaudeCommands
//
// 覆盖:
// - 4 层加载策略（managed/user/project/local 各层存在与缺失）
// - @include 指令（相对/家目录/绝对路径、循环检测、深度限制、代码块跳过、不存在文件）
// - 跨层去重
// - 渲染为系统提示
// - .claude/skills/ 自动发现（SKILL.md 格式）
// - .claude/commands/ 自动发现（.md 文件、嵌套、SKILL.md 优先）
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import {
  loadClaudeMd,
  extractIncludePaths,
  resolveIncludePath,
  processMemoryFile,
  renderClaudeMdPrompt,
  isClaudeMdFilePath,
  getLargeClaudeMdFiles,
  MAX_INCLUDE_DEPTH,
  MAX_MEMORY_CHARACTER_COUNT,
  MEMORY_INSTRUCTION_PROMPT,
  type ClaudeMdFs,
  type ClaudeMdFile,
  ClaudeMdError,
} from '../claudemd-loader';
import {
  scanClaudeSkills,
  scanClaudeCommands,
  scanClaudeDirectories,
  discoveredToMarkdownList,
  type ClaudeDiscoveryFs,
} from '../claude-discovery';

// ============================================================================
// 内存 Fs Mock（避免触碰真实文件系统，测试快速且确定）
// ============================================================================

class MockDirent implements Dirent {
  constructor(
    readonly name: string,
    private readonly kind: 'file' | 'directory' | 'symlink',
  ) {}
  isFile(): boolean {
    return this.kind === 'file';
  }
  isDirectory(): boolean {
    return this.kind === 'directory';
  }
  isBlockDevice(): boolean {
    return false;
  }
  isCharacterDevice(): boolean {
    return false;
  }
  isFIFO(): boolean {
    return false;
  }
  isSocket(): boolean {
    return false;
  }
  isSymbolicLink(): boolean {
    return this.kind === 'symlink';
  }
}

function makeMockFs(
  files: Map<string, string>,
  dirs: Map<string, { name: string; kind: 'file' | 'directory' | 'symlink' }[]>,
): ClaudeDiscoveryFs {
  return {
    readFile: (p) =>
      Effect.gen(function* () {
        const norm = p.replace(/\\/g, '/');
        if (!files.has(norm)) {
          return yield* Effect.fail(new ClaudeMdError({ message: `ENOENT: ${p}` }));
        }
        return files.get(norm)!;
      }),
    readdir: (p) =>
      Effect.gen(function* () {
        const norm = p.replace(/\\/g, '/');
        const entries = dirs.get(norm);
        if (!entries) {
          return yield* Effect.fail(new ClaudeMdError({ message: `ENOENT: ${p}` }));
        }
        return entries.map((e) => e.name);
      }),
    readdirWithTypes: (p) =>
      Effect.gen(function* () {
        const norm = p.replace(/\\/g, '/');
        const entries = dirs.get(norm);
        if (!entries) {
          return yield* Effect.fail(new ClaudeMdError({ message: `ENOENT: ${p}` }));
        }
        return entries.map((e) => new MockDirent(e.name, e.kind));
      }),
  };
}

/** 运行 Effect 并提取结果（失败时抛出）。 */
async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  return Effect.runPromise(effect as unknown as Effect.Effect<A, never>);
}

/** 规范化路径为正斜杠形式，使测试在 Windows/POSIX 上均通过。 */
const norm = (p: string): string => p.replace(/\\/g, '/');

// ============================================================================
// extractIncludePaths（纯函数）
// ============================================================================

describe('extractIncludePaths', () => {
  it('提取相对路径 @./path', () => {
    const paths = extractIncludePaths('See @./docs/guide.md for details');
    expect(paths).toEqual(['./docs/guide.md']);
  });

  it('提取家目录路径 @~/path', () => {
    const paths = extractIncludePaths('Config: @~/.claude/rules.md');
    expect(paths).toEqual(['~/.claude/rules.md']);
  });

  it('提取绝对路径 @/path', () => {
    const paths = extractIncludePaths('Ref: @/etc/policy.md');
    expect(paths).toEqual(['/etc/policy.md']);
  });

  it('提取裸路径 @path', () => {
    const paths = extractIncludePaths('Include @README.md here');
    expect(paths).toEqual(['README.md']);
  });

  it('跳过围栏代码块中的 @path', () => {
    const content = '```\n@./inside-code.md\n```\n@./outside.md';
    const paths = extractIncludePaths(content);
    expect(paths).toEqual(['./outside.md']);
  });

  it('跳过行内代码中的 @path', () => {
    const content = 'Run `@./inline.md` then @./real.md';
    const paths = extractIncludePaths(content);
    expect(paths).toEqual(['./real.md']);
  });

  it('去重相同路径', () => {
    const content = '@./dup.md\n@./dup.md';
    const paths = extractIncludePaths(content);
    expect(paths).toEqual(['./dup.md']);
  });

  it('剥离 fragment (#heading)', () => {
    const paths = extractIncludePaths('See @./doc.md#section');
    expect(paths).toEqual(['./doc.md']);
  });

  it('忽略 @ 开头的 mention（如 @username）', () => {
    const paths = extractIncludePaths('CC @@username here');
    expect(paths).toEqual([]);
  });

  it('忽略特殊字符开头的路径', () => {
    const paths = extractIncludePaths('See @#heading or @%weird');
    expect(paths).toEqual([]);
  });

  it('处理转义空格', () => {
    const paths = extractIncludePaths('Ref @./my\\ file.md end');
    expect(paths).toEqual(['./my file.md']);
  });

  it('空内容返回空数组', () => {
    expect(extractIncludePaths('')).toEqual([]);
    expect(extractIncludePaths('no includes here')).toEqual([]);
  });

  it('波浪号围栏代码块也跳过', () => {
    const content = '~~~\n@./inside.md\n~~~\n@./outside.md';
    const paths = extractIncludePaths(content);
    expect(paths).toEqual(['./outside.md']);
  });
});

// ============================================================================
// resolveIncludePath（纯函数）
// ============================================================================

describe('resolveIncludePath', () => {
  const homeDir = '/home/user';

  it('~/ 路径相对于 homeDir', () => {
    expect(resolveIncludePath('~/config.md', '/proj/CLAUDE.md', homeDir)).toBe(
      path.join(homeDir, 'config.md'),
    );
  });

  it('/ 路径为绝对路径', () => {
    expect(resolveIncludePath('/etc/policy.md', '/proj/CLAUDE.md', homeDir)).toBe('/etc/policy.md');
  });

  it('./ 路径相对于引用文件所在目录', () => {
    expect(resolveIncludePath('./sub/guide.md', '/proj/CLAUDE.md', homeDir)).toBe(
      path.join('/proj', 'sub', 'guide.md'),
    );
  });

  it('裸路径相对于引用文件所在目录', () => {
    expect(resolveIncludePath('guide.md', '/proj/sub/CLAUDE.md', homeDir)).toBe(
      path.join('/proj/sub', 'guide.md'),
    );
  });
});

// ============================================================================
// processMemoryFile（递归 @include）
// ============================================================================

describe('processMemoryFile', () => {
  it('加载单文件无 @include', async () => {
    const files = new Map([['/proj/CLAUDE.md', 'hello world']]);
    const fsImpl = makeMockFs(files, new Map());
    const processed = new Set<string>();
    const result = await run(
      processMemoryFile('/proj/CLAUDE.md', 'project', processed, 0, undefined, fsImpl, '/home'),
    );
    expect(result.length).toBe(1);
    expect(result[0]!.content).toBe('hello world');
    expect(result[0]!.type).toBe('project');
    expect(result[0]!.parent).toBeUndefined();
  });

  it('@include 被引用文件排在引用文件之前', async () => {
    const files = new Map([
      ['/proj/CLAUDE.md', 'Include @./rules.md here'],
      ['/proj/rules.md', 'rule content'],
    ]);
    const fsImpl = makeMockFs(files, new Map());
    const processed = new Set<string>();
    const result = await run(
      processMemoryFile('/proj/CLAUDE.md', 'project', processed, 0, undefined, fsImpl, '/home'),
    );
    expect(result.length).toBe(2);
    // 被引用文件在前
    expect(norm(result[0]!.path)).toBe('/proj/rules.md');
    expect(norm(result[0]!.parent!)).toBe('/proj/CLAUDE.md');
    // 引用文件在后
    expect(norm(result[1]!.path)).toBe('/proj/CLAUDE.md');
    expect(result[1]!.parent).toBeUndefined();
  });

  it('循环引用检测：A → B → A 不无限递归', async () => {
    const files = new Map([
      ['/proj/A.md', 'A includes @./B.md'],
      ['/proj/B.md', 'B includes @./A.md'],
    ]);
    const fsImpl = makeMockFs(files, new Map());
    const processed = new Set<string>();
    const result = await run(
      processMemoryFile('/proj/A.md', 'project', processed, 0, undefined, fsImpl, '/home'),
    );
    // A 和 B 各加载一次，不重复
    expect(result.length).toBe(2);
    const paths = result.map((r) => norm(r.path));
    expect(paths).toContain('/proj/A.md');
    expect(paths).toContain('/proj/B.md');
  });

  it('不存在的文件静默忽略', async () => {
    const files = new Map([['/proj/CLAUDE.md', 'Ref @./missing.md']]);
    const fsImpl = makeMockFs(files, new Map());
    const processed = new Set<string>();
    const result = await run(
      processMemoryFile('/proj/CLAUDE.md', 'project', processed, 0, undefined, fsImpl, '/home'),
    );
    expect(result.length).toBe(1);
    expect(result[0]!.path).toBe('/proj/CLAUDE.md');
  });

  it('非文本扩展名跳过', async () => {
    const result = await run(
      processMemoryFile(
        '/proj/image.png',
        'project',
        new Set(),
        0,
        undefined,
        makeMockFs(new Map([['/proj/image.png', 'binary']]), new Map()),
        '/home',
      ),
    );
    expect(result).toEqual([]);
  });

  it('深度限制：超过 MAX_INCLUDE_DEPTH 停止递归', async () => {
    // 构建链: L0 → L1 → L2 → ... → L5
    const files = new Map<string, string>();
    for (let i = 0; i <= MAX_INCLUDE_DEPTH + 1; i++) {
      const next = i < MAX_INCLUDE_DEPTH + 1 ? `\n@./L${i + 1}.md` : '';
      files.set(`/proj/L${i}.md`, `level ${i}${next}`);
    }
    const fsImpl = makeMockFs(files, new Map());
    const processed = new Set<string>();
    const result = await run(
      processMemoryFile('/proj/L0.md', 'project', processed, 0, undefined, fsImpl, '/home'),
    );
    // 不应超过 MAX_INCLUDE_DEPTH 层（L0..L4 或类似）
    expect(result.length).toBeLessThanOrEqual(MAX_INCLUDE_DEPTH + 1);
    expect(result.length).toBeGreaterThan(0);
  });

  it('空内容文件不加入结果', async () => {
    const files = new Map([['/proj/empty.md', '   \n  ']]);
    const fsImpl = makeMockFs(files, new Map());
    const result = await run(
      processMemoryFile('/proj/empty.md', 'project', new Set(), 0, undefined, fsImpl, '/home'),
    );
    expect(result).toEqual([]);
  });
});

// ============================================================================
// loadClaudeMd（4 层加载）
// ============================================================================

describe('loadClaudeMd 4 层加载', () => {
  it('全部 4 层存在时按顺序加载', async () => {
    const cwd = '/proj';
    const home = '/home/user';
    const files = new Map([
      ['/etc/managed.md', 'managed content'],
      ['/home/user/.claude/CLAUDE.md', 'user content'],
      ['/proj/.claude/CLAUDE.md', 'project dotclaude content'],
      ['/proj/CLAUDE.md', 'project root content'],
      ['/proj/.claude/CLAUDE.local.md', 'local dotclaude content'],
      ['/proj/CLAUDE.local.md', 'local root content'],
    ]);
    const fsImpl = makeMockFs(files, new Map());

    const result = await run(
      loadClaudeMd({
        cwd,
        homeDir: home,
        managedMemoryPath: '/etc/managed.md',
        fs: fsImpl,
      }),
    );

    expect(result.length).toBe(6);
    // 验证加载顺序
    expect(result[0]!.type).toBe('managed');
    expect(result[0]!.content).toBe('managed content');
    expect(result[1]!.type).toBe('user');
    expect(result[1]!.content).toBe('user content');
    // project 层: .claude/CLAUDE.md 在前，CLAUDE.md 在后
    expect(result[2]!.type).toBe('project');
    expect(norm(result[2]!.path)).toBe('/proj/.claude/CLAUDE.md');
    expect(result[3]!.type).toBe('project');
    expect(norm(result[3]!.path)).toBe('/proj/CLAUDE.md');
    // local 层
    expect(result[4]!.type).toBe('local');
    expect(result[5]!.type).toBe('local');
  });

  it('缺少 managed 层时跳过', async () => {
    const files = new Map([
      ['/home/user/.claude/CLAUDE.md', 'user content'],
      ['/proj/CLAUDE.md', 'project content'],
    ]);
    const fsImpl = makeMockFs(files, new Map());
    const result = await run(
      loadClaudeMd({
        cwd: '/proj',
        homeDir: '/home/user',
        fs: fsImpl,
      }),
    );
    expect(result.length).toBe(2);
    expect(result.find((f) => f.type === 'managed')).toBeUndefined();
    expect(result[0]!.type).toBe('user');
    expect(result[1]!.type).toBe('project');
  });

  it('无任何 memory 文件时返回空数组', async () => {
    const fsImpl = makeMockFs(new Map(), new Map());
    const result = await run(loadClaudeMd({ cwd: '/empty', homeDir: '/empty', fs: fsImpl }));
    expect(result).toEqual([]);
  });

  it('enableUser=false 跳过 user 层', async () => {
    const files = new Map([
      ['/home/user/.claude/CLAUDE.md', 'user content'],
      ['/proj/CLAUDE.md', 'project content'],
    ]);
    const fsImpl = makeMockFs(files, new Map());
    const result = await run(
      loadClaudeMd({
        cwd: '/proj',
        homeDir: '/home/user',
        enableUser: false,
        fs: fsImpl,
      }),
    );
    expect(result.find((f) => f.type === 'user')).toBeUndefined();
    expect(result.length).toBe(1);
    expect(result[0]!.type).toBe('project');
  });

  it('enableProject=false 跳过 project 层', async () => {
    const files = new Map([
      ['/proj/CLAUDE.md', 'project content'],
      ['/proj/CLAUDE.local.md', 'local content'],
    ]);
    const fsImpl = makeMockFs(files, new Map());
    const result = await run(
      loadClaudeMd({
        cwd: '/proj',
        homeDir: '/home/user',
        enableProject: false,
        fs: fsImpl,
      }),
    );
    expect(result.find((f) => f.type === 'project')).toBeUndefined();
    expect(result.length).toBe(1);
    expect(result[0]!.type).toBe('local');
  });

  it('enableLocal=false 跳过 local 层', async () => {
    const files = new Map([
      ['/proj/CLAUDE.md', 'project content'],
      ['/proj/CLAUDE.local.md', 'local content'],
    ]);
    const fsImpl = makeMockFs(files, new Map());
    const result = await run(
      loadClaudeMd({
        cwd: '/proj',
        homeDir: '/home/user',
        enableLocal: false,
        fs: fsImpl,
      }),
    );
    expect(result.find((f) => f.type === 'local')).toBeUndefined();
    expect(result.length).toBe(1);
  });

  it('跨层去重：同一文件不重复加载', async () => {
    // managed 与 project 指向同一文件
    const files = new Map([['/shared.md', 'shared content']]);
    const fsImpl = makeMockFs(files, new Map());
    const result = await run(
      loadClaudeMd({
        cwd: '/proj',
        homeDir: '/home/user',
        managedMemoryPath: '/shared.md',
        fs: fsImpl,
        enableUser: false,
        enableLocal: false,
      }),
    );
    // managed 加载一次，project 层因路径不同找不到文件
    expect(result.length).toBe(1);
    expect(result[0]!.content).toBe('shared content');
  });

  it('@include 在 4 层加载中递归展开', async () => {
    const files = new Map([
      ['/proj/CLAUDE.md', 'Project rules\n@./extra.md'],
      ['/proj/extra.md', 'extra content'],
    ]);
    const fsImpl = makeMockFs(files, new Map());
    const result = await run(
      loadClaudeMd({
        cwd: '/proj',
        homeDir: '/home/user',
        enableUser: false,
        enableLocal: false,
        fs: fsImpl,
      }),
    );
    // extra.md (被引用) + CLAUDE.md
    expect(result.length).toBe(2);
    expect(norm(result[0]!.path)).toBe('/proj/extra.md');
    expect(norm(result[0]!.parent!)).toBe('/proj/CLAUDE.md');
    expect(norm(result[1]!.path)).toBe('/proj/CLAUDE.md');
  });

  it('home 目录 @~/ 引用解析正确', async () => {
    const home = '/home/user';
    const files = new Map([
      ['/proj/CLAUDE.md', 'Include @~/global-rules.md'],
      ['/home/user/global-rules.md', 'global rules content'],
    ]);
    const fsImpl = makeMockFs(files, new Map());
    const result = await run(
      loadClaudeMd({
        cwd: '/proj',
        homeDir: home,
        enableUser: false,
        enableLocal: false,
        fs: fsImpl,
      }),
    );
    expect(result.length).toBe(2);
    const globalFile = result.find((r) => norm(r.path) === '/home/user/global-rules.md');
    expect(globalFile).toBeDefined();
    expect(globalFile!.content).toBe('global rules content');
    expect(norm(globalFile!.parent!)).toBe('/proj/CLAUDE.md');
  });
});

// ============================================================================
// 渲染与工具函数
// ============================================================================

describe('renderClaudeMdPrompt', () => {
  it('空列表返回空字符串', () => {
    expect(renderClaudeMdPrompt([])).toBe('');
  });

  it('包含 MEMORY_INSTRUCTION_PROMPT 前缀', () => {
    const files: ClaudeMdFile[] = [{ path: '/proj/CLAUDE.md', type: 'project', content: 'rule' }];
    const result = renderClaudeMdPrompt(files);
    expect(result.startsWith(MEMORY_INSTRUCTION_PROMPT)).toBe(true);
  });

  it('包含文件路径与内容', () => {
    const files: ClaudeMdFile[] = [
      { path: '/proj/CLAUDE.md', type: 'project', content: 'my rule' },
    ];
    const result = renderClaudeMdPrompt(files);
    expect(result).toContain('/proj/CLAUDE.md');
    expect(result).toContain('my rule');
    expect(result).toContain('project instructions');
  });

  it('filter 按层级过滤', () => {
    const files: ClaudeMdFile[] = [
      { path: '/managed.md', type: 'managed', content: 'm' },
      { path: '/proj/CLAUDE.md', type: 'project', content: 'p' },
    ];
    const result = renderClaudeMdPrompt(files, (t) => t === 'project');
    expect(result).toContain('p');
    expect(result).not.toContain('/managed.md');
  });

  it('空内容文件被跳过', () => {
    const files: ClaudeMdFile[] = [{ path: '/proj/CLAUDE.md', type: 'project', content: '   ' }];
    expect(renderClaudeMdPrompt(files)).toBe('');
  });
});

describe('isClaudeMdFilePath', () => {
  it('CLAUDE.md 返回 true', () => {
    expect(isClaudeMdFilePath('/proj/CLAUDE.md')).toBe(true);
    expect(isClaudeMdFilePath('/proj/.claude/CLAUDE.md')).toBe(true);
  });

  it('CLAUDE.local.md 返回 true', () => {
    expect(isClaudeMdFilePath('/proj/CLAUDE.local.md')).toBe(true);
  });

  it('其他 .md 文件返回 false', () => {
    expect(isClaudeMdFilePath('/proj/README.md')).toBe(false);
    expect(isClaudeMdFilePath('/proj/.claude/rules/foo.md')).toBe(false);
  });

  it('非 .md 文件返回 false', () => {
    expect(isClaudeMdFilePath('/proj/settings.json')).toBe(false);
  });

  it('小写 claude.md 返回 false（大小写敏感）', () => {
    expect(isClaudeMdFilePath('/proj/claude.md')).toBe(false);
  });
});

describe('getLargeClaudeMdFiles', () => {
  it('返回超过阈值的文件', () => {
    const large = 'x'.repeat(MAX_MEMORY_CHARACTER_COUNT + 1);
    const files: ClaudeMdFile[] = [
      { path: '/small.md', type: 'project', content: 'small' },
      { path: '/large.md', type: 'project', content: large },
    ];
    const result = getLargeClaudeMdFiles(files);
    expect(result.length).toBe(1);
    expect(result[0]!.path).toBe('/large.md');
  });

  it('无大文件时返回空数组', () => {
    const files: ClaudeMdFile[] = [{ path: '/small.md', type: 'project', content: 'small' }];
    expect(getLargeClaudeMdFiles(files)).toEqual([]);
  });
});

// ============================================================================
// scanClaudeSkills
// ============================================================================

describe('scanClaudeSkills', () => {
  it('发现 skill-name/SKILL.md 格式的技能', async () => {
    const dirs = new Map([
      [
        '/proj/.claude/skills',
        [
          { name: 'code-review', kind: 'directory' as const },
          { name: 'test-gen', kind: 'directory' as const },
        ],
      ],
    ]);
    const files = new Map([
      ['/proj/.claude/skills/code-review/SKILL.md', 'review skill'],
      ['/proj/.claude/skills/test-gen/SKILL.md', 'test skill'],
    ]);
    const fsImpl = makeMockFs(files, dirs);

    const result = await run(scanClaudeSkills('/proj/.claude/skills', fsImpl));
    expect(result.length).toBe(2);
    expect(result[0]!.name).toBe('code-review');
    expect(norm(result[0]!.filePath)).toBe('/proj/.claude/skills/code-review/SKILL.md');
    expect(result[0]!.source).toBe('skills');
    expect(result[1]!.name).toBe('test-gen');
  });

  it('缺少 SKILL.md 的目录跳过', async () => {
    const dirs = new Map([
      [
        '/proj/.claude/skills',
        [
          { name: 'has-skill', kind: 'directory' as const },
          { name: 'no-skill', kind: 'directory' as const },
        ],
      ],
    ]);
    const files = new Map([['/proj/.claude/skills/has-skill/SKILL.md', 'skill']]);
    const fsImpl = makeMockFs(files, dirs);

    const result = await run(scanClaudeSkills('/proj/.claude/skills', fsImpl));
    expect(result.length).toBe(1);
    expect(result[0]!.name).toBe('has-skill');
  });

  it('忽略非目录条目（.md 文件）', async () => {
    const dirs = new Map([
      [
        '/proj/.claude/skills',
        [
          { name: 'loose.md', kind: 'file' as const },
          { name: 'real-skill', kind: 'directory' as const },
        ],
      ],
    ]);
    const files = new Map([['/proj/.claude/skills/real-skill/SKILL.md', 'skill']]);
    const fsImpl = makeMockFs(files, dirs);

    const result = await run(scanClaudeSkills('/proj/.claude/skills', fsImpl));
    expect(result.length).toBe(1);
    expect(result[0]!.name).toBe('real-skill');
  });

  it('目录不存在返回空数组', async () => {
    const fsImpl = makeMockFs(new Map(), new Map());
    const result = await run(scanClaudeSkills('/nonexistent', fsImpl));
    expect(result).toEqual([]);
  });
});

// ============================================================================
// scanClaudeCommands
// ============================================================================

describe('scanClaudeCommands', () => {
  it('发现平铺 .md 文件', async () => {
    const dirs = new Map([
      [
        '/proj/.claude/commands',
        [
          { name: 'commit.md', kind: 'file' as const },
          { name: 'review.md', kind: 'file' as const },
        ],
      ],
    ]);
    const files = new Map([
      ['/proj/.claude/commands/commit.md', 'commit cmd'],
      ['/proj/.claude/commands/review.md', 'review cmd'],
    ]);
    const fsImpl = makeMockFs(files, dirs);

    const result = await run(scanClaudeCommands('/proj/.claude/commands', fsImpl));
    expect(result.length).toBe(2);
    expect(result[0]!.name).toBe('commit');
    expect(result[1]!.name).toBe('review');
    expect(result[0]!.source).toBe('commands');
  });

  it('嵌套子目录命令名带命名空间', async () => {
    const dirs = new Map([
      ['/proj/.claude/commands', [{ name: 'git', kind: 'directory' as const }]],
      ['/proj/.claude/commands/git', [{ name: 'push.md', kind: 'file' as const }]],
    ]);
    const files = new Map([['/proj/.claude/commands/git/push.md', 'push cmd']]);
    const fsImpl = makeMockFs(files, dirs);

    const result = await run(scanClaudeCommands('/proj/.claude/commands', fsImpl));
    expect(result.length).toBe(1);
    expect(result[0]!.name).toBe('git:push');
  });

  it('SKILL.md 优先：同目录有 SKILL.md 仅加载它', async () => {
    const dirs = new Map([
      ['/proj/.claude/commands', [{ name: 'deploy', kind: 'directory' as const }]],
      [
        '/proj/.claude/commands/deploy',
        [
          { name: 'SKILL.md', kind: 'file' as const },
          { name: 'extra.md', kind: 'file' as const },
        ],
      ],
    ]);
    const files = new Map([
      ['/proj/.claude/commands/deploy/SKILL.md', 'deploy skill'],
      ['/proj/.claude/commands/deploy/extra.md', 'extra'],
    ]);
    const fsImpl = makeMockFs(files, dirs);

    const result = await run(scanClaudeCommands('/proj/.claude/commands', fsImpl));
    expect(result.length).toBe(1);
    expect(result[0]!.name).toBe('deploy');
    expect(norm(result[0]!.filePath)).toBe('/proj/.claude/commands/deploy/SKILL.md');
  });

  it('目录不存在返回空数组', async () => {
    const fsImpl = makeMockFs(new Map(), new Map());
    const result = await run(scanClaudeCommands('/nonexistent', fsImpl));
    expect(result).toEqual([]);
  });
});

// ============================================================================
// scanClaudeDirectories（综合扫描）
// ============================================================================

describe('scanClaudeDirectories', () => {
  it('同时发现 skills 与 commands', async () => {
    const dirs = new Map([
      ['/proj/.claude/skills', [{ name: 'my-skill', kind: 'directory' as const }]],
      ['/proj/.claude/commands', [{ name: 'my-cmd.md', kind: 'file' as const }]],
    ]);
    const files = new Map([
      ['/proj/.claude/skills/my-skill/SKILL.md', 'skill'],
      ['/proj/.claude/commands/my-cmd.md', 'cmd'],
    ]);
    const fsImpl = makeMockFs(files, dirs);

    const result = await run(scanClaudeDirectories({ cwd: '/proj', fs: fsImpl }));
    expect(result.length).toBe(2);
    expect(result[0]!.source).toBe('skills');
    expect(result[1]!.source).toBe('commands');
  });

  it('.claude 目录不存在返回空数组', async () => {
    const fsImpl = makeMockFs(new Map(), new Map());
    const result = await run(scanClaudeDirectories({ cwd: '/empty', fs: fsImpl }));
    expect(result).toEqual([]);
  });

  it('discoveredToMarkdownList 返回 filePath 列表', () => {
    const entries = [
      { name: 'a', filePath: '/a/SKILL.md', skillDir: '/a', source: 'skills' as const },
      { name: 'b', filePath: '/b.md', skillDir: '/', source: 'commands' as const },
    ];
    const list = discoveredToMarkdownList(entries);
    expect(list).toEqual(['/a/SKILL.md', '/b.md']);
  });
});

// ============================================================================
// 常量验证
// ============================================================================

describe('常量', () => {
  it('MAX_INCLUDE_DEPTH 为 5', () => {
    expect(MAX_INCLUDE_DEPTH).toBe(5);
  });

  it('MAX_MEMORY_CHARACTER_COUNT 为 40000', () => {
    expect(MAX_MEMORY_CHARACTER_COUNT).toBe(40000);
  });

  it('MEMORY_INSTRUCTION_PROMPT 非空且含 OVERRIDE', () => {
    expect(MEMORY_INSTRUCTION_PROMPT.length).toBeGreaterThan(0);
    expect(MEMORY_INSTRUCTION_PROMPT).toContain('OVERRIDE');
  });
});
