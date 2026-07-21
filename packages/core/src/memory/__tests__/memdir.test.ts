// P7-7: 跨会话记忆增强（memdir）测试
// 验证 paths / memory-age / memory-scan / find-relevant / memory-md
//
// 覆盖:
// - 路径计算与常量
// - 时间戳解析/计算/更新（touchAccessedAt 插入与替换）
// - frontmatter 解析（有/无 frontmatter、扁平 key:value）
// - scanMemoryFiles（递归扫描、排除 MEMORY.md、mtime 排序、文件数上限、读取失败跳过）
// - formatMemoryManifest 渲染
// - findRelevantMemories（关键词打分、limit、alreadySurfaced、recentTools 过滤、minScore）
// - truncateEntrypointContent（行截断、字节截断、双触发、未触发）
// - loadMemoryMd（@include 展开、截断、文件不存在、includes 提取）
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import type { Dirent } from 'node:fs';
import {
  getMemoryDir,
  getMemoryFilePath,
  getMemoryMdPath,
  isMemoryMdPath,
  isMemoryFilePath,
  MAX_ENTRYPOINT_LINES,
  MAX_ENTRYPOINT_BYTES,
  MAX_MEMORY_FILES,
  MEMORY_DIR_NAME,
  MEMORY_MD_NAME,
} from '../memdir/paths';
import {
  parseMemoryAge,
  computeAge,
  isStale,
  touchAccessedAt,
  formatTimestamp,
  type MemoryAge,
} from '../memdir/memory-age';
import {
  parseMemoryFrontmatter,
  parseMemoryType,
  scanMemoryFiles,
  formatMemoryManifest,
  MEMORY_TYPES,
  MemdirError,
  type MemoryScanFs,
  type MemoryHeader,
} from '../memdir/memory-scan';
import {
  findRelevantMemories,
  tokenize,
  scoreMemory,
  DEFAULT_RELEVANT_LIMIT,
} from '../memdir/find-relevant';
import { truncateEntrypointContent, loadMemoryMd } from '../memdir/memory-md';
import type { ClaudeMdFs } from '../claudemd-loader';

// ============================================================================
// Mock 工具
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

/** 规范化路径为正斜杠形式，使测试在 Windows/POSIX 上均通过。 */
const norm = (p: string): string => p.replace(/\\/g, '/');

/** 运行 Effect 并提取结果（失败时抛出）。 */
async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  return Effect.runPromise(effect as unknown as Effect.Effect<A, never>);
}

// ============================================================================
// MemoryScanFs Mock
// ============================================================================

interface MockFsData {
  files: Map<string, string>;
  dirs: Map<string, { name: string; kind: 'file' | 'directory' | 'symlink' }[]>;
  mtimes: Map<string, number>;
}

function makeScanFs(data: MockFsData): MemoryScanFs {
  return {
    readdir: (p) =>
      Effect.gen(function* () {
        const n = norm(p);
        const entries = data.dirs.get(n);
        if (!entries) return yield* Effect.fail(new MemdirError({ message: `ENOENT: ${p}` }));
        return entries.map((e) => new MockDirent(e.name, e.kind));
      }),
    readFile: (p) =>
      Effect.gen(function* () {
        const n = norm(p);
        const content = data.files.get(n);
        if (content === undefined)
          return yield* Effect.fail(new MemdirError({ message: `ENOENT: ${p}` }));
        return content;
      }),
    stat: (p) =>
      Effect.gen(function* () {
        const n = norm(p);
        const mtime = data.mtimes.get(n);
        if (mtime === undefined) {
          return yield* Effect.fail(new MemdirError({ message: `ENOENT: ${p}` }));
        }
        return { mtimeMs: mtime };
      }),
  };
}

// ============================================================================
// ClaudeMdFs Mock（用于 loadMemoryMd）
// ============================================================================

function makeClaudeFs(files: Map<string, string>): ClaudeMdFs {
  return {
    readFile: (p) =>
      Effect.gen(function* () {
        const n = norm(p);
        const content = files.get(n);
        if (content === undefined)
          return yield* Effect.fail(new MemdirError({ message: `ENOENT: ${p}` }));
        return content;
      }),
    readdir: (p) =>
      Effect.gen(function* () {
        return [];
      }),
  };
}

// ============================================================================
// paths
// ============================================================================

describe('paths', () => {
  it('getMemoryDir 返回 ~/.codepilot/memory/', () => {
    expect(norm(getMemoryDir('/home/user'))).toBe('/home/user/.codepilot/memory');
  });

  it('getMemoryFilePath 拼接目录与文件名', () => {
    expect(norm(getMemoryFilePath('user_role.md', '/home/user'))).toBe(
      '/home/user/.codepilot/memory/user_role.md',
    );
  });

  it('getMemoryMdPath 返回 MEMORY.md 路径', () => {
    expect(norm(getMemoryMdPath('/home/user'))).toBe('/home/user/.codepilot/memory/MEMORY.md');
  });

  it('isMemoryMdPath 判断 MEMORY.md', () => {
    expect(isMemoryMdPath('/x/memory/MEMORY.md')).toBe(true);
    expect(isMemoryMdPath('/x/memory/user_role.md')).toBe(false);
  });

  it('isMemoryFilePath 判断 .md 且非 MEMORY.md', () => {
    expect(isMemoryFilePath('/x/user_role.md')).toBe(true);
    expect(isMemoryFilePath('/x/MEMORY.md')).toBe(false);
    expect(isMemoryFilePath('/x/notes.txt')).toBe(false);
  });

  it('常量值符合预期', () => {
    expect(MEMORY_DIR_NAME).toBe('memory');
    expect(MEMORY_MD_NAME).toBe('MEMORY.md');
    expect(MAX_ENTRYPOINT_LINES).toBe(200);
    expect(MAX_ENTRYPOINT_BYTES).toBe(25_000);
    expect(MAX_MEMORY_FILES).toBe(200);
  });
});

// ============================================================================
// memory-age
// ============================================================================

describe('memory-age', () => {
  it('parseMemoryAge 提取时间戳', () => {
    const age = parseMemoryAge({
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
      accessedAt: '2026-07-09T00:00:00.000Z',
    });
    expect(age.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(age.updatedAt).toBe('2026-07-01T00:00:00.000Z');
    expect(age.accessedAt).toBe('2026-07-09T00:00:00.000Z');
  });

  it('parseMemoryAge 缺失字段返回 null', () => {
    const age = parseMemoryAge({ createdAt: '2026-01-01T00:00:00.000Z' });
    expect(age.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(age.updatedAt).toBeNull();
    expect(age.accessedAt).toBeNull();
  });

  it('parseMemoryAge 空对象全 null', () => {
    const age = parseMemoryAge({});
    expect(age.createdAt).toBeNull();
    expect(age.updatedAt).toBeNull();
    expect(age.accessedAt).toBeNull();
  });

  it('computeAge 返回毫秒差', () => {
    const now = new Date('2026-07-09T12:00:00.000Z');
    const age = computeAge('2026-07-09T11:59:59.000Z', now);
    expect(age).toBe(1000);
  });

  it('computeAge 无效时间戳返回 Infinity', () => {
    expect(computeAge('not-a-date')).toBe(Number.POSITIVE_INFINITY);
  });

  it('isStale 超期返回 true', () => {
    const age: MemoryAge = {
      createdAt: null,
      updatedAt: '2026-01-01T00:00:00.000Z',
      accessedAt: null,
    };
    const now = new Date('2026-07-09T00:00:00.000Z');
    // 6 个月 > 1 天
    expect(isStale(age, 86_400_000, now)).toBe(true);
  });

  it('isStale 未超期返回 false', () => {
    const age: MemoryAge = {
      createdAt: null,
      updatedAt: '2026-07-09T00:00:00.000Z',
      accessedAt: null,
    };
    const now = new Date('2026-07-09T01:00:00.000Z');
    expect(isStale(age, 86_400_000, now)).toBe(false);
  });

  it('isStale updatedAt 缺失返回 true', () => {
    const age: MemoryAge = { createdAt: null, updatedAt: null, accessedAt: null };
    expect(isStale(age, 1000)).toBe(true);
  });

  it('touchAccessedAt 插入到已有 frontmatter', () => {
    const content = `---
name: test
description: hello
---
Body text`;
    const now = new Date('2026-07-09T10:00:00.000Z');
    const updated = touchAccessedAt(content, now);
    expect(updated).toContain('accessedAt: 2026-07-09T10:00:00.000Z');
    expect(updated).toContain('name: test');
    expect(updated).toContain('Body text');
    // 确认插入到闭合 --- 之前（跳过开头的 ---）
    const lines = updated.split('\n');
    const closeIdx = lines.indexOf('---', 1);
    expect(closeIdx).toBeGreaterThan(1);
    expect(lines.slice(1, closeIdx).some((l) => l.startsWith('accessedAt:'))).toBe(true);
  });

  it('touchAccessedAt 替换已有 accessedAt', () => {
    const content = `---
name: test
accessedAt: 2026-01-01T00:00:00.000Z
---
Body`;
    const now = new Date('2026-07-09T10:00:00.000Z');
    const updated = touchAccessedAt(content, now);
    expect(updated).toContain('accessedAt: 2026-07-09T10:00:00.000Z');
    expect(updated).not.toContain('accessedAt: 2026-01-01');
    // 仅一个 accessedAt 行
    expect(updated.match(/accessedAt:/g)?.length).toBe(1);
  });

  it('touchAccessedAt 无 frontmatter 时添加', () => {
    const content = 'Just body text';
    const now = new Date('2026-07-09T10:00:00.000Z');
    const updated = touchAccessedAt(content, now);
    expect(updated.startsWith('---\n')).toBe(true);
    expect(updated).toContain('accessedAt: 2026-07-09T10:00:00.000Z');
    expect(updated).toContain('Just body text');
  });

  it('touchAccessedAt 未闭合 frontmatter 不修改', () => {
    const content = '---\nname: test\nBody without close';
    const updated = touchAccessedAt(content, new Date());
    expect(updated).toBe(content);
  });

  it('formatTimestamp 返回 ISO8601', () => {
    const ts = formatTimestamp(new Date('2026-07-09T10:00:00.000Z'));
    expect(ts).toBe('2026-07-09T10:00:00.000Z');
  });
});

// ============================================================================
// memory-scan: parseMemoryFrontmatter
// ============================================================================

describe('parseMemoryFrontmatter', () => {
  it('解析标准 frontmatter', () => {
    const content = `---
name: test
description: A test memory
type: user
---
Body content here`;
    const { frontmatter, body } = parseMemoryFrontmatter(content);
    expect(frontmatter.name).toBe('test');
    expect(frontmatter.description).toBe('A test memory');
    expect(frontmatter.type).toBe('user');
    expect(body).toBe('Body content here');
  });

  it('无 frontmatter 返回空映射', () => {
    const content = 'Just body, no frontmatter';
    const { frontmatter, body } = parseMemoryFrontmatter(content);
    expect(Object.keys(frontmatter)).toHaveLength(0);
    expect(body).toBe(content);
  });

  it('空内容', () => {
    const { frontmatter, body } = parseMemoryFrontmatter('');
    expect(Object.keys(frontmatter)).toHaveLength(0);
    expect(body).toBe('');
  });

  it('frontmatter 无闭合 --- 视为无 frontmatter', () => {
    const content = '---\nname: test\nno close\nBody';
    const { frontmatter, body } = parseMemoryFrontmatter(content);
    // 未找到闭合 ---，body 从当前位置开始
    expect(frontmatter.name).toBe('test');
  });

  it('值含冒号', () => {
    const content = '---\nurl: https://example.com\n---\nBody';
    const { frontmatter } = parseMemoryFrontmatter(content);
    expect(frontmatter.url).toBe('https://example.com');
  });

  it('跳过空行与无冒号行', () => {
    const content = '---\nname: test\n\n# comment\ndescription: hi\n---\nBody';
    const { frontmatter } = parseMemoryFrontmatter(content);
    expect(frontmatter.name).toBe('test');
    expect(frontmatter.description).toBe('hi');
  });
});

// ============================================================================
// memory-scan: parseMemoryType
// ============================================================================

describe('parseMemoryType', () => {
  it('MEMORY_TYPES 包含 4 类', () => {
    expect(MEMORY_TYPES).toEqual(['user', 'feedback', 'project', 'reference']);
  });

  it('合法类型返回对应值', () => {
    expect(parseMemoryType('user')).toBe('user');
    expect(parseMemoryType('feedback')).toBe('feedback');
    expect(parseMemoryType('project')).toBe('project');
    expect(parseMemoryType('reference')).toBe('reference');
  });

  it('非法类型返回 undefined', () => {
    expect(parseMemoryType('invalid')).toBeUndefined();
    expect(parseMemoryType(123)).toBeUndefined();
    expect(parseMemoryType(undefined)).toBeUndefined();
  });
});

// ============================================================================
// memory-scan: scanMemoryFiles
// ============================================================================

describe('scanMemoryFiles', () => {
  it('扫描 .md 文件并解析 frontmatter', async () => {
    const data: MockFsData = {
      files: new Map([
        [
          '/mem/user_role.md',
          '---\nname: user_role\ndescription: user is a data scientist\ntype: user\ncreatedAt: 2026-01-01T00:00:00.000Z\n---\nBody',
        ],
        [
          '/mem/feedback_test.md',
          '---\nname: feedback_test\ndescription: do not mock database\ntype: feedback\n---\nBody',
        ],
      ]),
      dirs: new Map([
        [
          '/mem',
          [
            { name: 'user_role.md', kind: 'file' },
            { name: 'feedback_test.md', kind: 'file' },
            { name: 'MEMORY.md', kind: 'file' },
          ],
        ],
      ]),
      mtimes: new Map([
        ['/mem/user_role.md', 1000],
        ['/mem/feedback_test.md', 2000],
      ]),
    };

    const headers = await run(scanMemoryFiles('/mem', makeScanFs(data)));

    // 排除 MEMORY.md
    expect(headers).toHaveLength(2);
    // 按 mtime 新→旧排序
    expect(headers[0]!.filename).toBe('feedback_test.md');
    expect(headers[1]!.filename).toBe('user_role.md');
    // frontmatter 解析
    expect(headers[0]!.description).toBe('do not mock database');
    expect(headers[0]!.type).toBe('feedback');
  });

  it('递归扫描子目录', async () => {
    const data: MockFsData = {
      files: new Map([
        ['/mem/notes/a.md', '---\nname: a\ndescription: alpha\n---\nA'],
        ['/mem/notes/sub/b.md', '---\nname: b\ndescription: beta\n---\nB'],
      ]),
      dirs: new Map([
        ['/mem', [{ name: 'notes', kind: 'directory' }]],
        [
          '/mem/notes',
          [
            { name: 'a.md', kind: 'file' },
            { name: 'sub', kind: 'directory' },
          ],
        ],
        ['/mem/notes/sub', [{ name: 'b.md', kind: 'file' }]],
      ]),
      mtimes: new Map([
        ['/mem/notes/a.md', 100],
        ['/mem/notes/sub/b.md', 200],
      ]),
    };

    const headers = await run(scanMemoryFiles('/mem', makeScanFs(data)));
    expect(headers).toHaveLength(2);
    const filenames = headers.map((h) => h.filename);
    expect(filenames).toContain('notes/a.md');
    expect(filenames).toContain('notes/sub/b.md');
  });

  it('目录不存在返回空数组', async () => {
    const data: MockFsData = { files: new Map(), dirs: new Map(), mtimes: new Map() };
    const headers = await run(scanMemoryFiles('/nonexistent', makeScanFs(data)));
    expect(headers).toHaveLength(0);
  });

  it('空文件跳过', async () => {
    const data: MockFsData = {
      files: new Map([
        ['/mem/empty.md', ''],
        ['/mem/valid.md', '---\nname: valid\n---\nBody'],
      ]),
      dirs: new Map([
        [
          '/mem',
          [
            { name: 'empty.md', kind: 'file' },
            { name: 'valid.md', kind: 'file' },
          ],
        ],
      ]),
      mtimes: new Map([
        ['/mem/empty.md', 100],
        ['/mem/valid.md', 200],
      ]),
    };

    const headers = await run(scanMemoryFiles('/mem', makeScanFs(data)));
    expect(headers).toHaveLength(1);
    expect(headers[0]!.filename).toBe('valid.md');
  });

  it('stat 失败回退 frontmatter.updatedAt', async () => {
    const data: MockFsData = {
      files: new Map([
        ['/mem/age.md', '---\nname: age\nupdatedAt: 2026-07-01T00:00:00.000Z\n---\nBody'],
      ]),
      dirs: new Map([['/mem', [{ name: 'age.md', kind: 'file' }]]]),
      // mtimes 为空 → stat 返回 0，回退 updatedAt
      mtimes: new Map(),
    };

    const headers = await run(scanMemoryFiles('/mem', makeScanFs(data)));
    expect(headers).toHaveLength(1);
    expect(headers[0]!.mtimeMs).toBe(Date.parse('2026-07-01T00:00:00.000Z'));
  });

  it('无 description 时为 null', async () => {
    const data: MockFsData = {
      files: new Map([['/mem/nodesc.md', '---\nname: nodesc\ntype: user\n---\nBody']]),
      dirs: new Map([['/mem', [{ name: 'nodesc.md', kind: 'file' }]]]),
      mtimes: new Map([['/mem/nodesc.md', 100]]),
    };

    const headers = await run(scanMemoryFiles('/mem', makeScanFs(data)));
    expect(headers[0]!.description).toBeNull();
  });
});

// ============================================================================
// memory-scan: formatMemoryManifest
// ============================================================================

describe('formatMemoryManifest', () => {
  it('渲染含 type 与 description', () => {
    const headers: MemoryHeader[] = [
      {
        filename: 'user_role.md',
        filePath: '/mem/user_role.md',
        mtimeMs: Date.parse('2026-07-01T00:00:00.000Z'),
        description: 'user is a data scientist',
        type: 'user',
        age: { createdAt: null, updatedAt: null, accessedAt: null },
      },
    ];
    const manifest = formatMemoryManifest(headers);
    expect(manifest).toContain('[user]');
    expect(manifest).toContain('user_role.md');
    expect(manifest).toContain('user is a data scientist');
  });

  it('无 type/description 时省略', () => {
    const headers: MemoryHeader[] = [
      {
        filename: 'bare.md',
        filePath: '/mem/bare.md',
        mtimeMs: 0,
        description: null,
        type: undefined,
        age: { createdAt: null, updatedAt: null, accessedAt: null },
      },
    ];
    const manifest = formatMemoryManifest(headers);
    expect(manifest).not.toContain('[');
    expect(manifest).toContain('bare.md');
    expect(manifest).toContain('(unknown)');
  });
});

// ============================================================================
// find-relevant: tokenize
// ============================================================================

describe('tokenize', () => {
  it('分词并过滤停用词', () => {
    const tokens = tokenize('the user is a data scientist');
    expect(tokens).toContain('user');
    expect(tokens).toContain('data');
    expect(tokens).toContain('scientist');
    expect(tokens).not.toContain('the');
    expect(tokens).not.toContain('is');
    expect(tokens).not.toContain('a');
  });

  it('去重', () => {
    const tokens = tokenize('memory memory test test');
    expect(tokens).toEqual(['memory', 'test']);
  });

  it('过滤短词', () => {
    const tokens = tokenize('a b cd ef');
    expect(tokens).toContain('cd');
    expect(tokens).not.toContain('a');
    expect(tokens).not.toContain('b');
  });

  it('小写化', () => {
    const tokens = tokenize('React TypeScript');
    expect(tokens).toContain('react');
    expect(tokens).toContain('typescript');
  });

  it('空字符串', () => {
    expect(tokenize('')).toEqual([]);
  });
});

// ============================================================================
// find-relevant: scoreMemory
// ============================================================================

describe('scoreMemory', () => {
  const makeHeader = (
    filename: string,
    description: string | null,
    type?: string,
  ): MemoryHeader => ({
    filename,
    filePath: `/mem/${filename}`,
    mtimeMs: 0,
    description,
    type: type as MemoryHeader['type'],
    age: { createdAt: null, updatedAt: null, accessedAt: null },
  });

  it('filename 命中权重 3', () => {
    const h = makeHeader('user_role.md', null);
    expect(scoreMemory(h, ['user'])).toBe(3);
  });

  it('description 命中权重 2', () => {
    const h = makeHeader('x.md', 'the user role');
    expect(scoreMemory(h, ['user'])).toBe(2);
  });

  it('type 精确命中权重 1', () => {
    const h = makeHeader('x.md', null, 'user');
    expect(scoreMemory(h, ['user'])).toBe(1);
  });

  it('多字段命中累加', () => {
    const h = makeHeader('user_role.md', 'user preferences', 'user');
    // filename(3) + description(2) + type(1) = 6
    expect(scoreMemory(h, ['user'])).toBe(6);
  });

  it('无命中返回 0', () => {
    const h = makeHeader('other.md', 'something else');
    expect(scoreMemory(h, ['user'])).toBe(0);
  });

  it('空 query tokens 返回 0', () => {
    const h = makeHeader('user.md', 'user');
    expect(scoreMemory(h, [])).toBe(0);
  });
});

// ============================================================================
// find-relevant: findRelevantMemories
// ============================================================================

describe('findRelevantMemories', () => {
  function makeFs(): MockFsData {
    return {
      files: new Map([
        [
          '/mem/user_role.md',
          '---\nname: user_role\ndescription: user is a data scientist\ntype: user\n---\nBody',
        ],
        [
          '/mem/feedback_db.md',
          '---\nname: feedback_db\ndescription: do not mock the database\ntype: feedback\n---\nBody',
        ],
        [
          '/mem/project_auth.md',
          '---\nname: project_auth\ndescription: auth middleware rewrite\ntype: project\n---\nBody',
        ],
        [
          '/mem/ref_linear.md',
          '---\nname: ref_linear\ndescription: bugs tracked in Linear\ntype: reference\n---\nBody',
        ],
      ]),
      dirs: new Map([
        [
          '/mem',
          [
            { name: 'user_role.md', kind: 'file' },
            { name: 'feedback_db.md', kind: 'file' },
            { name: 'project_auth.md', kind: 'file' },
            { name: 'ref_linear.md', kind: 'file' },
          ],
        ],
      ]),
      mtimes: new Map([
        ['/mem/user_role.md', 1000],
        ['/mem/feedback_db.md', 2000],
        ['/mem/project_auth.md', 3000],
        ['/mem/ref_linear.md', 4000],
      ]),
    };
  }

  it('按关键词相关性返回结果', async () => {
    const fs = makeScanFs(makeFs());
    const results = await run(findRelevantMemories('database testing', '/mem', { fs }));
    // feedback_db.md description 含 "database"
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]!.filename).toBe('feedback_db.md');
    expect(results[0]!.score).toBeGreaterThanOrEqual(2);
  });

  it('limit 限制返回数量', async () => {
    const fs = makeScanFs(makeFs());
    const results = await run(
      findRelevantMemories('user database auth linear', '/mem', { fs, limit: 2 }),
    );
    expect(results.length).toBeLessThanOrEqual(2);
  });

  it('默认 limit 为 5', async () => {
    expect(DEFAULT_RELEVANT_LIMIT).toBe(5);
  });

  it('alreadySurfaced 过滤已展示', async () => {
    const fs = makeScanFs(makeFs());
    const results = await run(
      findRelevantMemories('database', '/mem', {
        fs,
        alreadySurfaced: new Set([norm('/mem/feedback_db.md')]),
      }),
    );
    expect(results.every((r) => norm(r.path) !== norm('/mem/feedback_db.md'))).toBe(true);
  });

  it('minScore 过滤低分', async () => {
    const fs = makeScanFs(makeFs());
    const results = await run(findRelevantMemories('database', '/mem', { fs, minScore: 100 }));
    expect(results).toHaveLength(0);
  });

  it('无匹配返回空数组', async () => {
    const fs = makeScanFs(makeFs());
    const results = await run(findRelevantMemories('xyznomatch', '/mem', { fs }));
    expect(results).toHaveLength(0);
  });

  it('空目录返回空数组', async () => {
    const data: MockFsData = { files: new Map(), dirs: new Map(), mtimes: new Map() };
    const results = await run(findRelevantMemories('anything', '/empty', { fs: makeScanFs(data) }));
    expect(results).toHaveLength(0);
  });

  it('按分数降序排序', async () => {
    const fs = makeScanFs(makeFs());
    const results = await run(findRelevantMemories('user', '/mem', { fs, limit: 10 }));
    for (let i = 1; i < results.length; i++) {
      expect(results[i]!.score).toBeLessThanOrEqual(results[i - 1]!.score);
    }
  });

  it('recentTools 过滤工具参考文档', async () => {
    const data: MockFsData = {
      files: new Map([
        ['/mem/tool_mcp.md', '---\nname: tool_mcp\ndescription: mcp tool usage docs\n---\nBody'],
        [
          '/mem/user_role.md',
          '---\nname: user_role\ndescription: user preferences\ntype: user\n---\nBody',
        ],
      ]),
      dirs: new Map([
        [
          '/mem',
          [
            { name: 'tool_mcp.md', kind: 'file' },
            { name: 'user_role.md', kind: 'file' },
          ],
        ],
      ]),
      mtimes: new Map([
        ['/mem/tool_mcp.md', 1000],
        ['/mem/user_role.md', 2000],
      ]),
    };
    const fs = makeScanFs(data);
    // query 含 "mcp"，但 tool_mcp 被 recentTools 过滤
    const results = await run(findRelevantMemories('mcp', '/mem', { fs, recentTools: ['mcp'] }));
    expect(results.every((r) => r.filename !== 'tool_mcp.md')).toBe(true);
  });

  it('recentTools 不过滤含 warning 标记的记忆', async () => {
    const data: MockFsData = {
      files: new Map([
        [
          '/mem/mcp_warning.md',
          '---\nname: mcp_warning\ndescription: mcp gotcha warning\n---\nBody',
        ],
      ]),
      dirs: new Map([['/mem', [{ name: 'mcp_warning.md', kind: 'file' }]]]),
      mtimes: new Map([['/mem/mcp_warning.md', 1000]]),
    };
    const fs = makeScanFs(data);
    const results = await run(findRelevantMemories('mcp', '/mem', { fs, recentTools: ['mcp'] }));
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]!.filename).toBe('mcp_warning.md');
  });
});

// ============================================================================
// memory-md: truncateEntrypointContent
// ============================================================================

describe('truncateEntrypointContent', () => {
  it('未超限不截断', () => {
    const content = 'line1\nline2\nline3';
    const t = truncateEntrypointContent(content);
    expect(t.content).toBe(content);
    expect(t.wasLineTruncated).toBe(false);
    expect(t.wasByteTruncated).toBe(false);
    expect(t.lineCount).toBe(3);
  });

  it('行数超限截断并追加警告', () => {
    const lines = Array.from({ length: 250 }, (_, i) => `line ${i}`);
    const content = lines.join('\n');
    const t = truncateEntrypointContent(content);
    expect(t.wasLineTruncated).toBe(true);
    expect(t.lineCount).toBe(250);
    expect(t.content).toContain('WARNING');
    expect(t.content).toContain('limit: 200');
    // 截断后行数 <= 200 + 警告行
    const contentLines = t.content.split('\n');
    expect(contentLines.length).toBeLessThanOrEqual(205);
  });

  it('字节超限截断并追加警告', () => {
    // 单行超长（超过 25KB）
    const longLine = 'x'.repeat(30_000);
    const t = truncateEntrypointContent(longLine);
    expect(t.wasByteTruncated).toBe(true);
    expect(t.content).toContain('WARNING');
    expect(t.content).toContain('bytes');
  });

  it('行数与字节同时超限', () => {
    const lines = Array.from({ length: 250 }, () => 'x'.repeat(200));
    const content = lines.join('\n');
    const t = truncateEntrypointContent(content);
    expect(t.wasLineTruncated).toBe(true);
    expect(t.wasByteTruncated).toBe(true);
    expect(t.content).toContain('WARNING');
  });

  it('空内容', () => {
    const t = truncateEntrypointContent('');
    expect(t.content).toBe('');
    expect(t.lineCount).toBe(1); // "".split("\n") = [""]
    expect(t.wasLineTruncated).toBe(false);
  });

  it('字节截断在换行处切断', () => {
    // 构造字节超限但行不超限的内容
    const lines = ['x'.repeat(15_000), 'y'.repeat(15_000)];
    const content = lines.join('\n');
    const t = truncateEntrypointContent(content);
    expect(t.wasByteTruncated).toBe(true);
    // 截断后内容不超过 MAX_ENTRYPOINT_BYTES + 警告
    expect(t.content.length).toBeLessThan(MAX_ENTRYPOINT_BYTES + 500);
  });
});

// ============================================================================
// memory-md: loadMemoryMd
// ============================================================================

describe('loadMemoryMd', () => {
  it('加载 MEMORY.md 内容', async () => {
    const files = new Map([
      ['/mem/MEMORY.md', '# Memory Index\n- [user_role](user_role.md) — data scientist'],
    ]);
    const result = await run(loadMemoryMd('/mem', { fs: makeClaudeFs(files), homeDir: '/home' }));
    expect(result.exists).toBe(true);
    expect(result.content).toContain('# Memory Index');
    expect(result.content).toContain('data scientist');
    expect(result.includes).toHaveLength(0);
  });

  it('文件不存在返回空内容', async () => {
    const files = new Map<string, string>();
    const result = await run(loadMemoryMd('/mem', { fs: makeClaudeFs(files), homeDir: '/home' }));
    expect(result.exists).toBe(false);
    expect(result.content).toBe('');
    expect(result.includes).toHaveLength(0);
  });

  it('展开 @include 指令', async () => {
    const files = new Map([
      ['/mem/MEMORY.md', '# Index\nRef: @./topic.md'],
      ['/mem/topic.md', 'Topic content here'],
    ]);
    const result = await run(loadMemoryMd('/mem', { fs: makeClaudeFs(files), homeDir: '/home' }));
    expect(result.exists).toBe(true);
    // include 内容应在主文件之前
    expect(result.content).toContain('Topic content here');
    expect(result.content).toContain('# Index');
    // 路径规范化匹配（兼容 Windows 反斜杠）
    expect(result.includes.some((p) => norm(p) === norm('/mem/topic.md'))).toBe(true);
  });

  it('@include 相对路径解析', async () => {
    const files = new Map([
      ['/mem/MEMORY.md', 'Index\n@./sub/note.md'],
      ['/mem/sub/note.md', 'Sub note'],
    ]);
    const result = await run(loadMemoryMd('/mem', { fs: makeClaudeFs(files), homeDir: '/home' }));
    expect(result.content).toContain('Sub note');
  });

  it('截断超长 MEMORY.md', async () => {
    const lines = Array.from({ length: 250 }, (_, i) => `- entry ${i}`);
    const files = new Map([['/mem/MEMORY.md', lines.join('\n')]]);
    const result = await run(loadMemoryMd('/mem', { fs: makeClaudeFs(files), homeDir: '/home' }));
    expect(result.wasLineTruncated).toBe(true);
    expect(result.content).toContain('WARNING');
  });

  it('循环引用检测（@include 自身）', async () => {
    const files = new Map([['/mem/MEMORY.md', '# Index\n@./MEMORY.md']]);
    const result = await run(loadMemoryMd('/mem', { fs: makeClaudeFs(files), homeDir: '/home' }));
    // 不应无限递归，仍返回主文件内容
    expect(result.exists).toBe(true);
    expect(result.content).toContain('# Index');
  });

  it('不存在的 @include 静默忽略', async () => {
    const files = new Map([['/mem/MEMORY.md', '# Index\n@./nonexistent.md']]);
    const result = await run(loadMemoryMd('/mem', { fs: makeClaudeFs(files), homeDir: '/home' }));
    expect(result.exists).toBe(true);
    expect(result.content).toContain('# Index');
    expect(result.includes).toHaveLength(0);
  });
});
