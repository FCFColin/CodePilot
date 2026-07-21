// T1.E.4 — Skill 模块单测
// 验证 SkillRegistryLive 真实实现（非仅接口）: register/scanDirectory/list/get/
// loadInstructions/findByTrigger/formatList/asPluginTransform + parseFrontmatter
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import {
  SkillService,
  SkillRegistryLive,
  SkillError,
  parseFrontmatter,
  type SkillInfo,
} from '../service';

// ============================================================================
// 辅助：运行带 SkillRegistryLive 的 Effect
// ============================================================================

const runWith = <A, E>(effect: Effect.Effect<A, E, SkillService>): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, SkillRegistryLive));

// 简易 YAML 解析器（测试用，仅支持 name/description/triggers 简单字段）
const simpleYamlParse = (text: string): unknown => {
  const result: Record<string, unknown> = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (!m) continue;
    const [, key, value] = m;
    if (value === '') continue;
    if (key === 'triggers') {
      // 简单处理: triggers: [a, b] 或 triggers: a,b
      const arr = value
        .replace(/[\[\]]/g, '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      result[key] = arr;
    } else {
      result[key] = value;
    }
  }
  return result;
};

// ============================================================================
// parseFrontmatter 纯函数测试
// ============================================================================

describe('parseFrontmatter', () => {
  it('解析 YAML frontmatter + body', () => {
    const content = '---\nname: test\ndescription: 测试技能\n---\n这是正文';
    const parsed = parseFrontmatter(content, simpleYamlParse);
    expect(parsed).not.toBeNull();
    expect(parsed!.data.name).toBe('test');
    expect(parsed!.data.description).toBe('测试技能');
    expect(parsed!.body).toBe('这是正文');
  });

  it('无 frontmatter 返回 null', () => {
    expect(parseFrontmatter('纯正文无 frontmatter', simpleYamlParse)).toBeNull();
  });

  it('YAML 解析抛错时返回 null', () => {
    const badYaml = () => {
      throw new Error('yaml error');
    };
    expect(parseFrontmatter('---\nbad: yaml\n---\nbody', badYaml)).toBeNull();
  });

  it('YAML 解析非对象（数组）返回 null', () => {
    expect(parseFrontmatter('---\n- a\n- b\n---\nbody', () => ['a', 'b'])).toBeNull();
  });
});

// ============================================================================
// SkillRegistryLive — register + list + get
// ============================================================================

describe('SkillRegistryLive register/list/get', () => {
  it('register 后 list 包含该技能', async () => {
    const skills = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'code-review',
          description: '代码审查',
          source: 'global',
          file_path: '/skills/code-review.md',
          triggers: ['review', '审查'],
        });
        return yield* svc.list();
      }),
    );
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe('code-review');
  });

  it('register 同名覆盖（project 覆盖 global）', async () => {
    const skills = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'dup',
          description: 'global 版本',
          source: 'global',
          file_path: '/a.md',
          triggers: [],
        });
        yield* svc.register({
          name: 'dup',
          description: 'project 版本',
          source: 'project',
          file_path: '/b.md',
          triggers: [],
        });
        return yield* svc.list();
      }),
    );
    expect(skills).toHaveLength(1);
    expect(skills[0].description).toBe('project 版本');
    expect(skills[0].source).toBe('project');
  });

  it('get 已注册技能返回 SkillInfo', async () => {
    const skill = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'find-me',
          description: '查找',
          source: 'global',
          file_path: '/x.md',
          triggers: ['find'],
        });
        return yield* svc.get('find-me');
      }),
    );
    expect(skill).not.toBeNull();
    expect(skill!.name).toBe('find-me');
  });

  it('get 未注册技能返回 null', async () => {
    const skill = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        return yield* svc.get('nonexistent');
      }),
    );
    expect(skill).toBeNull();
  });
});

// ============================================================================
// SkillRegistryLive — scanDirectory
// ============================================================================

describe('SkillRegistryLive scanDirectory', () => {
  it('扫描目录并注册 .md 文件中的技能', async () => {
    const files = ['/skills/a.md', '/skills/b.md'];
    const contents: Record<string, string> = {
      '/skills/a.md': '---\nname: skill-a\ndescription: 技能 A\ntriggers: [a]\n---\nA 正文',
      '/skills/b.md': '---\nname: skill-b\ndescription: 技能 B\ntriggers: [b]\n---\nB 正文',
    };
    // 注意: scanDirectory 和 list 必须在同一 Effect 内（SkillRegistryLive 状态为 Ref）
    const { count, list } = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        const count = yield* svc.scanDirectory(
          '/skills',
          'global',
          simpleYamlParse,
          (path) => Effect.succeed(contents[path] ?? ''),
          () => Effect.succeed(files),
        );
        const list = yield* svc.list();
        return { count, list };
      }),
    );
    expect(count).toBe(2);
    expect(list).toHaveLength(2);
  });

  it('无 frontmatter 的文件跳过', async () => {
    const count = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        return yield* svc.scanDirectory(
          '/skills',
          'global',
          simpleYamlParse,
          () => Effect.succeed('纯正文无 frontmatter'),
          () => Effect.succeed(['/skills/plain.md']),
        );
      }),
    );
    expect(count).toBe(0);
  });

  it('listMarkdown 失败时返回 0（静默回退）', async () => {
    const count = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        return yield* svc.scanDirectory(
          '/nonexistent',
          'global',
          simpleYamlParse,
          () => Effect.succeed(''),
          () => Effect.fail(SkillError.load('dir', '不存在')),
        );
      }),
    );
    expect(count).toBe(0);
  });

  it('无 name 字段时用文件名作为技能名', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.scanDirectory(
          '/skills',
          'project',
          simpleYamlParse,
          () => Effect.succeed('---\ndescription: 无名技能\n---\n正文'),
          () => Effect.succeed(['unnamed.md']),
        );
        return yield* svc.list();
      }),
    );
    expect(list).toHaveLength(1);
    // 实现: mdFile.replace(/\.md$/, "") → "unnamed"
    expect(list[0].name).toBe('unnamed');
  });
});

// ============================================================================
// SkillRegistryLive — loadInstructions（含缓存）
// ============================================================================

describe('SkillRegistryLive loadInstructions', () => {
  it('首次加载读取文件正文并缓存', async () => {
    let readCount = 0;
    const body = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'cached',
          description: '缓存测试',
          source: 'global',
          file_path: '/cached.md',
          triggers: [],
        });
        return yield* svc.loadInstructions(
          'cached',
          (path) => {
            readCount++;
            return Effect.succeed(`---\nname: cached\n---\n这是正文 ${path}`);
          },
          simpleYamlParse,
        );
      }),
    );
    expect(body).toBe('这是正文 /cached.md');
    expect(readCount).toBe(1);
  });

  it('第二次加载命中缓存（不重新读取文件）', async () => {
    let readCount = 0;
    const readFile = (path: string) => {
      readCount++;
      return Effect.succeed(`---\nname: cached2\n---\n正文 ${path}`);
    };
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'cached2',
          description: '',
          source: 'global',
          file_path: '/c2.md',
          triggers: [],
        });
        const first = yield* svc.loadInstructions('cached2', readFile, simpleYamlParse);
        const second = yield* svc.loadInstructions('cached2', readFile, simpleYamlParse);
        return { first, second };
      }),
    );
    expect(result.first).toBe(result.second);
    expect(readCount).toBe(1); // 缓存命中
  });

  it('未注册技能返回 null', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        return yield* svc.loadInstructions(
          'nonexistent',
          () => Effect.succeed(''),
          simpleYamlParse,
        );
      }),
    );
    expect(result).toBeNull();
  });
});

// ============================================================================
// SkillRegistryLive — findByTrigger
// ============================================================================

describe('SkillRegistryLive findByTrigger', () => {
  it('按触发关键词匹配技能', async () => {
    const matches = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'review',
          description: '代码审查',
          source: 'global',
          file_path: '/r.md',
          triggers: ['code review', '代码审查'],
        });
        yield* svc.register({
          name: 'test',
          description: '测试',
          source: 'global',
          file_path: '/t.md',
          triggers: ['unit test', '单元测试'],
        });
        return yield* svc.findByTrigger('请帮我做代码审查');
      }),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].name).toBe('review');
  });

  it('触发词大小写不敏感', async () => {
    const matches = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'ci',
          description: '',
          source: 'global',
          file_path: '/ci.md',
          triggers: ['GitHub Actions'],
        });
        return yield* svc.findByTrigger('github actions workflow');
      }),
    );
    expect(matches).toHaveLength(1);
  });

  it('无匹配返回空数组', async () => {
    const matches = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'x',
          description: '',
          source: 'global',
          file_path: '/x.md',
          triggers: ['specific-trigger'],
        });
        return yield* svc.findByTrigger('完全不相关的内容');
      }),
    );
    expect(matches).toHaveLength(0);
  });
});

// ============================================================================
// SkillRegistryLive — formatList
// ============================================================================

describe('SkillRegistryLive formatList', () => {
  it('空列表返回提示文本', async () => {
    const text = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        return yield* svc.formatList();
      }),
    );
    expect(text).toContain('暂无可用技能');
  });

  it('有技能时格式化列表（含名称/来源/触发词/描述）', async () => {
    const text = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'aaa',
          description: 'AAA 技能',
          source: 'global',
          file_path: '/a.md',
          triggers: ['tri-a'],
        });
        yield* svc.register({
          name: 'bbb',
          description: 'BBB 技能',
          source: 'project',
          file_path: '/b.md',
          triggers: [],
        });
        return yield* svc.formatList();
      }),
    );
    expect(text).toContain('可用技能列表');
    expect(text).toContain('aaa');
    expect(text).toContain('bbb');
    expect(text).toContain('tri-a');
  });
});

// ============================================================================
// SkillRegistryLive — asPluginTransform
// ============================================================================

describe('SkillRegistryLive asPluginTransform', () => {
  it('返回声明 transform_system_prompt 的 PluginManifest', async () => {
    const manifest = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        return svc.asPluginTransform();
      }),
    );
    expect(manifest.name).toBe('codepilot-skills');
    expect(manifest.capabilities.transform_system_prompt).toBe(true);
  });
});

// ============================================================================
// SkillError 类型测试
// ============================================================================

describe('SkillError', () => {
  it('notFound 构造 SkillNotFoundError', () => {
    const err = SkillError.notFound('missing');
    expect(err._tag).toBe('SkillNotFoundError');
    expect(err.skillName).toBe('missing');
  });

  it('load 构造 SkillLoadError', () => {
    const err = SkillError.load('name', '加载失败');
    expect(err._tag).toBe('SkillLoadError');
    expect(err.message).toBe('加载失败');
  });

  it('parse 构造 SkillParseError', () => {
    const err = SkillError.parse('解析错误');
    expect(err._tag).toBe('SkillParseError');
  });
});
