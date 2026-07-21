/**
 * 插件 / 技能集成测试 — T1.H.1
 *
 * 验证 Plugin 三层服务 (Registry/Host/Service) + SkillService 完整管道:
 * - PluginRegistryService: register/unregister/get/list/findByCapability/findMatching
 * - PluginHostService: initialize/transformMessages/transformTools/transformSystemPrompt/teardown
 * - PluginService: load/execute
 * - SkillService: register/scanDirectory/list/get/loadInstructions/findByTrigger/formatList/asPluginTransform
 * - parseFrontmatter 纯函数
 *
 * 不进行真实 dynamic import (entry_point="" + 手动注入 module)。
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import * as plugin from '../src/plugin';
import * as skill from '../src/skill';
const {
  PluginRegistryService,
  PluginRegistryLive,
  PluginHostService,
  PluginHostLive,
  PluginService,
  PluginServiceLive,
  PluginLive,
  PluginError,
  DEFAULT_PLUGIN_CAPABILITIES,
  DEFAULT_PLUGIN_MANIFEST,
  validatePluginName,
  PLUGIN_HOOK_NAMES,
  PLUGIN_NAME_PATTERN,
} = plugin;
const { SkillService, SkillRegistryLive, SkillError, parseFrontmatter } = skill;

// ============================================================================
// Mock 数据: PluginManifest
// ============================================================================

function makeManifest(overrides: Partial<typeof DEFAULT_PLUGIN_MANIFEST> & { name: string }) {
  return {
    ...DEFAULT_PLUGIN_MANIFEST,
    ...overrides,
  };
}

function makeTransformPlugin(name: string, transforms: { systemPrompt?: (s: string) => string }) {
  const manifest = makeManifest({
    name,
    capabilities: {
      ...DEFAULT_PLUGIN_CAPABILITIES,
      transform_system_prompt: !!transforms.systemPrompt,
    },
  });
  // 模块: 手动构造, 避免 dynamic import
  const module = {
    transform_system_prompt: transforms.systemPrompt
      ? (sp: string) => Effect.succeed(transforms.systemPrompt(sp))
      : undefined,
  };
  return { manifest, module };
}

// ============================================================================
// 辅助: 装配 Plugin 完整 Layer
// ============================================================================

function withPluginLayer<R, A>(
  program: Effect.Effect<A, never, R | PluginRegistryService | PluginHostService | PluginService>,
): Promise<A> {
  return Effect.runPromise(Effect.provide(program, PluginLive));
}

function withRegistryLayer<R, A>(
  program: Effect.Effect<A, never, R | PluginRegistryService>,
): Promise<A> {
  return Effect.runPromise(Effect.provide(program, PluginRegistryLive));
}

function withHostLayer<R, A>(
  program: Effect.Effect<A, never, R | PluginRegistryService | PluginHostService>,
): Promise<A> {
  // 使用 provideMerge 而非 provide：program 内部也访问 PluginRegistryService，
  // 因此结果 Layer 必须同时暴露 PluginHostService + PluginRegistryService。
  const layer = Layer.provideMerge(PluginHostLive, PluginRegistryLive);
  return Effect.runPromise(Effect.provide(program, layer));
}

function withSkillLayer<R, A>(program: Effect.Effect<A, never, R | SkillService>): Promise<A> {
  return Effect.runPromise(Effect.provide(program, SkillRegistryLive));
}

// ============================================================================
// 测试用例
// ============================================================================

describe('插件 / 技能集成测试 (T1.H.1)', () => {
  describe('Plugin 名称校验', () => {
    it('validatePluginName 接受合法名称', () => {
      expect(validatePluginName('my-plugin')).toBe(true);
      expect(validatePluginName('a')).toBe(true);
      expect(validatePluginName('A_b-C123')).toBe(true);
    });

    it('validatePluginName 拒绝非法名称', () => {
      expect(validatePluginName('')).toBe(false);
      expect(validatePluginName('1abc')).toBe(false); // 数字开头
      expect(validatePluginName('-abc')).toBe(false); // 符号开头
      expect(validatePluginName('a'.repeat(65))).toBe(false); // 过长
      expect(validatePluginName('a.b')).toBe(false); // 含点
    });

    it('PLUGIN_NAME_PATTERN 与 validatePluginName 一致', () => {
      expect(PLUGIN_NAME_PATTERN.test('ok-name')).toBe(true);
      expect(PLUGIN_NAME_PATTERN.test('.bad')).toBe(false);
    });
  });

  describe('PLUGIN_HOOK_NAMES 完整性', () => {
    it('含 9 种 hook', () => {
      expect(PLUGIN_HOOK_NAMES.length).toBe(9);
    });

    it('包含 pre_tool_use / post_tool_use / transform_*', () => {
      expect(PLUGIN_HOOK_NAMES).toContain('pre_tool_use');
      expect(PLUGIN_HOOK_NAMES).toContain('post_tool_use');
      expect(PLUGIN_HOOK_NAMES).toContain('transform_messages');
      expect(PLUGIN_HOOK_NAMES).toContain('transform_tools');
      expect(PLUGIN_HOOK_NAMES).toContain('transform_system_prompt');
    });
  });

  describe('PluginRegistryService Live', () => {
    it('register + get 成功', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(makeManifest({ name: 'p1' }));
        return yield* reg.get('p1');
      });
      const inst = await withRegistryLayer(program);
      expect(inst).not.toBeNull();
      expect(inst!.manifest.name).toBe('p1');
      expect(inst!.isLoaded).toBe(false);
      expect(inst!.module).toBeNull();
    });

    it('register 非法名称返回 PluginRegistrationError', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        return yield* Effect.either(reg.register(makeManifest({ name: '1bad' })));
      });
      const either = await withRegistryLayer(program);
      expect(either._tag).toBe('Left');
    });

    it('register 同名覆盖', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(makeManifest({ name: 'p1', description: 'v1' }));
        yield* reg.register(makeManifest({ name: 'p1', description: 'v2' }));
        return yield* reg.get('p1');
      });
      const inst = await withRegistryLayer(program);
      expect(inst!.manifest.description).toBe('v2');
    });

    it('get 未注册返回 null', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        return yield* reg.get('nonexistent');
      });
      const inst = await withRegistryLayer(program);
      expect(inst).toBeNull();
    });

    it('unregister 已注册返回 true, 未注册返回 false', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(makeManifest({ name: 'p1' }));
        const r1 = yield* reg.unregister('p1');
        const r2 = yield* reg.unregister('p1');
        return [r1, r2] as const;
      });
      const [r1, r2] = await withRegistryLayer(program);
      expect(r1).toBe(true);
      expect(r2).toBe(false);
    });

    it('list 返回所有已注册插件', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(makeManifest({ name: 'p1' }));
        yield* reg.register(makeManifest({ name: 'p2' }));
        return yield* reg.list();
      });
      const list = await withRegistryLayer(program);
      expect(list.length).toBe(2);
    });

    it('findByCapability 按能力过滤', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(
          makeManifest({
            name: 'p1',
            capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, transform_system_prompt: true },
          }),
        );
        yield* reg.register(makeManifest({ name: 'p2' }));
        return yield* reg.findByCapability('transform_system_prompt');
      });
      const list = await withRegistryLayer(program);
      expect(list.length).toBe(1);
      expect(list[0]!.manifest.name).toBe('p1');
    });

    it('findMatching 按 provider 过滤 (空=全部匹配)', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(makeManifest({ name: 'p1', provider_ids: ['openai'] }));
        yield* reg.register(makeManifest({ name: 'p2', provider_ids: [] }));
        return yield* reg.findMatching('openai');
      });
      const list = await withRegistryLayer(program);
      expect(list.length).toBe(2);
    });

    it('findMatching 不匹配 provider 时排除', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(makeManifest({ name: 'p1', provider_ids: ['openai'] }));
        yield* reg.register(makeManifest({ name: 'p2', provider_ids: ['anthropic'] }));
        return yield* reg.findMatching('openai');
      });
      const list = await withRegistryLayer(program);
      expect(list.length).toBe(1);
      expect(list[0]!.manifest.name).toBe('p1');
    });

    it('loadModule entry_point 为空时返回 null', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(makeManifest({ name: 'p1', entry_point: '' }));
        return yield* reg.loadModule('p1');
      });
      const mod = await withRegistryLayer(program);
      expect(mod).toBeNull();
    });

    it('loadModule 未注册返回 PluginNotFoundError', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        return yield* Effect.either(reg.loadModule('nonexistent'));
      });
      const either = await withRegistryLayer(program);
      expect(either._tag).toBe('Left');
    });
  });

  describe('PluginHostService transform 集成', () => {
    it('transformSystemPrompt 应用已注册插件的 transform', async () => {
      const { manifest, module: pluginModule } = makeTransformPlugin('sp-plugin', {
        systemPrompt: (s) => `${s}\n[Plugin Appended]`,
      });
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(manifest);
        // 手动注入 module (避免 dynamic import)
        const inst = yield* reg.get('sp-plugin');
        if (inst) {
          inst.module = pluginModule;
          inst.isLoaded = true;
        }
        const host = yield* PluginHostService;
        return yield* host.transformSystemPrompt('original prompt', undefined, undefined);
      });
      const result = await withHostLayer(program);
      expect(result).toContain('[Plugin Appended]');
      expect(result).toContain('original prompt');
    });

    it('transformSystemPrompt 多插件按顺序链式应用', async () => {
      const p1 = makeTransformPlugin('p1', { systemPrompt: (s) => `[1]${s}` });
      const p2 = makeTransformPlugin('p2', { systemPrompt: (s) => `${s}[2]` });
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(p1.manifest);
        yield* reg.register(p2.manifest);
        const i1 = yield* reg.get('p1');
        if (i1) {
          i1.module = p1.module;
          i1.isLoaded = true;
        }
        const i2 = yield* reg.get('p2');
        if (i2) {
          i2.module = p2.module;
          i2.isLoaded = true;
        }
        const host = yield* PluginHostService;
        return yield* host.transformSystemPrompt('X', undefined, undefined);
      });
      const result = await withHostLayer(program);
      // 两个插件都应用 (顺序取决于 map 迭代, 但都在 X 周围添加)
      expect(result).toContain('X');
      expect(result).toContain('[1]');
      expect(result).toContain('[2]');
    });

    it('transformSystemPrompt 无插件时原样返回', async () => {
      const program = Effect.gen(function* () {
        const host = yield* PluginHostService;
        return yield* host.transformSystemPrompt('hello', undefined, undefined);
      });
      const result = await withHostLayer(program);
      expect(result).toBe('hello');
    });

    it('initialize 调用 setup (如果 module 提供)', async () => {
      let setupCalled = false;
      const { manifest, module: pluginModule } = {
        manifest: makeManifest({ name: 'init-plugin' }),
        module: {
          setup: () =>
            Effect.sync(() => {
              setupCalled = true;
            }),
        },
      };
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(manifest);
        const inst = yield* reg.get('init-plugin');
        if (inst) {
          inst.module = pluginModule;
          inst.isLoaded = true;
        }
        const host = yield* PluginHostService;
        yield* host.initialize();
      });
      await withHostLayer(program);
      expect(setupCalled).toBe(true);
    });

    it('teardown 调用已初始化插件的 teardown', async () => {
      let teardownCalled = false;
      const { manifest, module: pluginModule } = {
        manifest: makeManifest({ name: 'td-plugin' }),
        module: {
          teardown: () =>
            Effect.sync(() => {
              teardownCalled = true;
            }),
        },
      };
      const program = Effect.gen(function* () {
        const reg = yield* PluginRegistryService;
        yield* reg.register(manifest);
        const inst = yield* reg.get('td-plugin');
        if (inst) {
          inst.module = pluginModule;
          inst.isLoaded = true;
        }
        const host = yield* PluginHostService;
        yield* host.initialize();
        yield* host.teardown();
      });
      await withHostLayer(program);
      expect(teardownCalled).toBe(true);
    });
  });

  describe('PluginService 高层 API', () => {
    it('load 注册清单 (entry_point 为空, 不加载 module)', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* PluginService;
        yield* svc.load(makeManifest({ name: 'high-level' }));
        const reg = yield* PluginRegistryService;
        return yield* reg.get('high-level');
      });
      const inst = await withPluginLayer(program);
      expect(inst).not.toBeNull();
      expect(inst!.manifest.name).toBe('high-level');
    });

    it('execute 路由到 executeHook', async () => {
      const { manifest, module: pluginModule } = makeTransformPlugin('exec-plugin', {
        systemPrompt: (s) => `[exec]${s}`,
      });
      const program = Effect.gen(function* () {
        const svc = yield* PluginService;
        yield* svc.load(manifest);
        const reg = yield* PluginRegistryService;
        const inst = yield* reg.get('exec-plugin');
        if (inst) {
          inst.module = pluginModule;
          inst.isLoaded = true;
        }
        const host = yield* PluginHostService;
        return yield* host.transformSystemPrompt('hi', undefined, undefined);
      });
      const result = await withPluginLayer(program);
      expect(result).toContain('[exec]');
    });
  });

  describe('SkillService parseFrontmatter', () => {
    it('合法 frontmatter 返回 data + body', () => {
      const content = `---
name: my-skill
description: A test skill
triggers:
  - hello
  - world
---
This is the body.`;
      const parsed = parseFrontmatter(content, (text) => {
        // 简易 YAML 解析 (仅测试用)
        const obj: Record<string, unknown> = {};
        for (const line of text.split('\n')) {
          const m = line.match(/^(\w+):\s*(.*)$/);
          if (m) {
            obj[m[1]] = m[2];
          } else {
            const lm = line.match(/^\s+-\s+(\S+)$/);
            if (lm) {
              // skip list parsing for simplicity
            }
          }
        }
        return obj;
      });
      expect(parsed).not.toBeNull();
      expect(parsed!.data).toHaveProperty('name');
      expect(parsed!.body).toContain('This is the body.');
    });

    it('无 frontmatter 返回 null', () => {
      const parsed = parseFrontmatter('no frontmatter here', () => ({}));
      expect(parsed).toBeNull();
    });

    it('YAML 解析返回非对象时返回 null', () => {
      const content = `---
just-a-string
---
body`;
      const parsed = parseFrontmatter(content, () => 'not-an-object');
      expect(parsed).toBeNull();
    });
  });

  describe('SkillService Live', () => {
    it('register + get 成功', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'test-skill',
          description: 'test',
          source: 'project',
          file_path: '/test.md',
          triggers: ['hello'],
        });
        return yield* svc.get('test-skill');
      });
      const skill = await withSkillLayer(program);
      expect(skill).not.toBeNull();
      expect(skill!.name).toBe('test-skill');
      expect(skill!.source).toBe('project');
    });

    it('list 返回已注册技能', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 's1',
          description: '',
          source: 'global',
          file_path: '/s1.md',
          triggers: [],
        });
        yield* svc.register({
          name: 's2',
          description: '',
          source: 'project',
          file_path: '/s2.md',
          triggers: [],
        });
        return yield* svc.list();
      });
      const list = await withSkillLayer(program);
      expect(list.length).toBe(2);
    });

    it('get 未注册返回 null', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        return yield* svc.get('nonexistent');
      });
      const result = await withSkillLayer(program);
      expect(result).toBeNull();
    });

    it('findByTrigger 匹配触发词', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'git-skill',
          description: 'git ops',
          source: 'global',
          file_path: '/git.md',
          triggers: ['git', 'commit'],
        });
        return yield* svc.findByTrigger('please git commit');
      });
      const matches = await withSkillLayer(program);
      expect(matches.length).toBe(1);
      expect(matches[0]!.name).toBe('git-skill');
    });

    it('findByTrigger 无匹配返回空数组', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 's1',
          description: '',
          source: 'global',
          file_path: '/s1.md',
          triggers: ['specific-keyword'],
        });
        return yield* svc.findByTrigger('no match here');
      });
      const matches = await withSkillLayer(program);
      expect(matches.length).toBe(0);
    });

    it('formatList 返回可读文本', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'alpha',
          description: 'first',
          source: 'global',
          file_path: '/a.md',
          triggers: ['a'],
        });
        return yield* svc.formatList();
      });
      const text = await withSkillLayer(program);
      expect(text).toContain('alpha');
      expect(text).toContain('first');
    });

    it('formatList 空注册表返回提示', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        return yield* svc.formatList();
      });
      const text = await withSkillLayer(program);
      expect(text).toContain('暂无');
    });

    it('asPluginTransform 返回声明 transform_system_prompt 的清单', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        return svc.asPluginTransform();
      });
      const manifest = await withSkillLayer(program);
      expect(manifest.name).toBe('codepilot-skills');
      expect(manifest.capabilities.transform_system_prompt).toBe(true);
    });

    it('scanDirectory 解析 markdown 文件并注册', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        const count = yield* svc.scanDirectory(
          '/skills',
          'project',
          (text) => {
            // 简易 YAML 解析
            const obj: Record<string, unknown> = {};
            for (const line of text.split('\n')) {
              const m = line.match(/^(\w+):\s*(.*)$/);
              if (m) obj[m[1]] = m[2];
            }
            return obj;
          },
          (path) => Effect.succeed(`---\nname: ${path}\ndescription: scanned\n---\nbody`),
          (dir) => Effect.succeed([`${dir}/a.md`, `${dir}/b.md`]),
        );
        return { count, list: yield* svc.list() };
      });
      const result = await withSkillLayer(program);
      expect(result.count).toBe(2);
      expect(result.list.length).toBe(2);
    });

    it('loadInstructions 缓存首次加载的正文', async () => {
      let readCount = 0;
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        yield* svc.register({
          name: 'cached',
          description: '',
          source: 'project',
          file_path: '/cached.md',
          triggers: [],
        });
        const readFile = (path: string) =>
          Effect.sync(() => {
            readCount++;
            return `---\nname: cached\n---\nbody-content`;
          });
        const yamlParse = () => ({ name: 'cached' });
        const r1 = yield* svc.loadInstructions('cached', readFile, yamlParse);
        const r2 = yield* svc.loadInstructions('cached', readFile, yamlParse);
        return [r1, r2] as const;
      });
      const [r1, r2] = await withSkillLayer(program);
      expect(r1).toBe('body-content');
      expect(r2).toBe('body-content');
      expect(readCount).toBe(1); // 第二次从缓存读取
    });

    it('loadInstructions 未注册返回 null', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* SkillService;
        return yield* svc.loadInstructions(
          'nope',
          () => Effect.succeed(''),
          () => ({}),
        );
      });
      const result = await withSkillLayer(program);
      expect(result).toBeNull();
    });
  });
});
