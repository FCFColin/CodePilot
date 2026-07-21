// P7-10 — 内置技能（bundled skills）测试
// 验证 6 个内置技能（batch/debug/dream/loop/simplify/verify）可被 registerBundledSkills
// 注册并通过 loadInstructions 加载，供 Agent 调用。
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { SkillService, SkillRegistryLive } from '../service';
import { BUNDLED_SKILLS, BUNDLED_SKILL_COUNT, BUNDLED_SKILL_NAMES } from '../bundled';

// ============================================================================
// 辅助：运行带 SkillRegistryLive 的 Effect
// ============================================================================

const runWith = <A, E>(effect: Effect.Effect<A, E, SkillService>): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, SkillRegistryLive));

// 改进版 YAML 解析器（支持引号字符串 + 数组）
const yamlParse = (text: string): unknown => {
  const result: Record<string, unknown> = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (!m) continue;
    const [, key, rawValue] = m;
    if (rawValue === '') continue;

    const stripQuotes = (s: string): string => {
      const t = s.trim();
      if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
        return t.slice(1, -1);
      }
      return t;
    };

    if (rawValue.startsWith('[')) {
      const arr = rawValue
        .replace(/[\[\]]/g, '')
        .split(',')
        .map((s) => stripQuotes(s))
        .filter(Boolean);
      result[key] = arr;
    } else {
      result[key] = stripQuotes(rawValue);
    }
  }
  return result;
};

// ============================================================================
// BUNDLED_SKILLS 常量测试
// ============================================================================

describe('BUNDLED_SKILLS 常量', () => {
  it('包含 6 个内置技能', () => {
    expect(BUNDLED_SKILL_COUNT).toBe(6);
    expect(BUNDLED_SKILLS).toHaveLength(6);
  });

  it('技能名列表正确', () => {
    expect(BUNDLED_SKILL_NAMES).toEqual(['batch', 'debug', 'dream', 'loop', 'simplify', 'verify']);
  });

  it('每个条目含 name 和 content', () => {
    for (const skill of BUNDLED_SKILLS) {
      expect(typeof skill.name).toBe('string');
      expect(skill.name.length).toBeGreaterThan(0);
      expect(typeof skill.content).toBe('string');
      expect(skill.content.length).toBeGreaterThan(0);
    }
  });

  it('每个 .md 内容含 frontmatter', () => {
    for (const skill of BUNDLED_SKILLS) {
      expect(skill.content.startsWith('---')).toBe(true);
      // frontmatter 至少包含 description 和 whenToUse
      expect(skill.content).toContain('description:');
      expect(skill.content).toContain('whenToUse:');
    }
  });
});

// ============================================================================
// registerBundledSkills — 注册 + list + get
// ============================================================================

describe('SkillRegistryLive registerBundledSkills', () => {
  it('注册全部 6 个内置技能', async () => {
    const { count, list } = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        const count = yield* svc.registerBundledSkills(yamlParse);
        const list = yield* svc.list();
        return { count, list };
      }),
    );
    expect(count).toBe(6);
    expect(list).toHaveLength(6);
  });

  it('每个技能含 name/description/whenToUse/triggers', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.registerBundledSkills(yamlParse);
        return yield* svc.list();
      }),
    );
    for (const skill of list) {
      expect(skill.name).toBeTruthy();
      expect(skill.description).toBeTruthy();
      expect(skill.whenToUse).toBeTruthy();
      expect(skill.triggers.length).toBeGreaterThan(0);
      expect(skill.source).toBe('global');
      expect(skill.file_path).toContain('bundled:');
    }
  });

  it('get 按名获取内置技能', async () => {
    const skill = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.registerBundledSkills(yamlParse);
        return yield* svc.get('batch');
      }),
    );
    expect(skill).not.toBeNull();
    expect(skill!.name).toBe('batch');
    expect(skill!.description).toContain('并行');
    expect(skill!.whenToUse).toContain('sweeping');
  });

  it('get 未注册的技能名返回 null', async () => {
    const skill = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.registerBundledSkills(yamlParse);
        return yield* svc.get('nonexistent-skill');
      }),
    );
    expect(skill).toBeNull();
  });
});

// ============================================================================
// registerBundledSkills — loadInstructions（缓存预填充）
// ============================================================================

describe('SkillRegistryLive registerBundledSkills + loadInstructions', () => {
  it('loadInstructions 返回内置技能正文（从缓存）', async () => {
    let readCount = 0;
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.registerBundledSkills(yamlParse);
        // readFile 不应被调用（缓存预填充）
        return yield* svc.loadInstructions(
          'debug',
          () => {
            readCount++;
            return Effect.succeed('should-not-be-called');
          },
          yamlParse,
        );
      }),
    );
    expect(result).not.toBeNull();
    expect(result).toContain('# Debug: 系统化调试');
    expect(readCount).toBe(0); // 缓存命中，readFile 未调用
  });

  it('全部 6 个技能的 instructions 均可加载', async () => {
    const results = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.registerBundledSkills(yamlParse);
        const instructions: Record<string, string | null> = {};
        for (const name of BUNDLED_SKILL_NAMES) {
          instructions[name] = yield* svc.loadInstructions(
            name,
            () => Effect.succeed(''),
            yamlParse,
          );
        }
        return instructions;
      }),
    );
    for (const name of BUNDLED_SKILL_NAMES) {
      expect(results[name]).not.toBeNull();
      expect(results[name]!.length).toBeGreaterThan(50);
    }
  });

  it('loadInstructions 重复调用命中缓存', async () => {
    let readCount = 0;
    const { first, second } = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.registerBundledSkills(yamlParse);
        const readFile = () => {
          readCount++;
          return Effect.succeed('');
        };
        const first = yield* svc.loadInstructions('simplify', readFile, yamlParse);
        const second = yield* svc.loadInstructions('simplify', readFile, yamlParse);
        return { first, second };
      }),
    );
    expect(first).toBe(second);
    expect(readCount).toBe(0);
  });
});

// ============================================================================
// registerBundledSkills — findByTrigger
// ============================================================================

describe('SkillRegistryLive registerBundledSkills + findByTrigger', () => {
  it('按触发词匹配内置技能', async () => {
    const matches = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.registerBundledSkills(yamlParse);
        return yield* svc.findByTrigger('帮我调试这个 bug');
      }),
    );
    const names = matches.map((s) => s.name);
    expect(names).toContain('debug');
  });

  it('中文触发词匹配', async () => {
    const matches = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.registerBundledSkills(yamlParse);
        return yield* svc.findByTrigger('批量处理这些文件');
      }),
    );
    const names = matches.map((s) => s.name);
    expect(names).toContain('batch');
  });

  it('verify 触发词匹配', async () => {
    const matches = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.registerBundledSkills(yamlParse);
        return yield* svc.findByTrigger('需要端到端验证');
      }),
    );
    const names = matches.map((s) => s.name);
    expect(names).toContain('verify');
  });
});

// ============================================================================
// registerBundledSkills — formatList
// ============================================================================

describe('SkillRegistryLive registerBundledSkills + formatList', () => {
  it('formatList 包含全部 6 个内置技能', async () => {
    const text = await runWith(
      Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.registerBundledSkills(yamlParse);
        return yield* svc.formatList();
      }),
    );
    expect(text).toContain('可用技能列表');
    for (const name of BUNDLED_SKILL_NAMES) {
      expect(text).toContain(name);
    }
  });
});
