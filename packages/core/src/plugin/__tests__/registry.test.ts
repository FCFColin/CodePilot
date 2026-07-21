import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import { fileURLToPath } from 'node:url';
import * as nodePath from 'node:path';
import { PluginRegistryLive, PluginHostLive, PluginServiceLive, PluginLive } from '../registry';
import { PluginRegistryService, PluginHostService, PluginService } from '../service';
import {
  DEFAULT_PLUGIN_CAPABILITIES,
  DEFAULT_PLUGIN_MANIFEST,
  PluginError,
  type PluginHookContext,
  type PluginManifest,
  type PluginModule,
} from '../types';

// ============================================================================
// 测试辅助
// ============================================================================

const makeManifest = (name: string, overrides: Partial<PluginManifest> = {}): PluginManifest => ({
  ...DEFAULT_PLUGIN_MANIFEST,
  name,
  ...overrides,
  capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, ...overrides.capabilities },
});

const makeModule = (partial: Partial<PluginModule> = {}): PluginModule => partial as PluginModule;

const runWithRegistry = <A, E>(program: Effect.Effect<A, E, PluginRegistryService>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, PluginRegistryLive));

const runWithLive = <A, E, R>(program: Effect.Effect<A, E, R>, layer: Layer.Layer<R>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, layer));

// ============================================================================
// PluginRegistryLive
// ============================================================================

describe('PluginRegistryLive', () => {
  it('should register and list a plugin', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(makeManifest('my-plugin'));
      return yield* registry.list();
    });
    const list = await runWithRegistry(program);
    expect(list).toHaveLength(1);
    expect(list[0].manifest.name).toBe('my-plugin');
  });

  it('should get a registered plugin', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(makeManifest('getter'));
      return yield* registry.get('getter');
    });
    const inst = await runWithRegistry(program);
    expect(inst).not.toBeNull();
    expect(inst?.manifest.name).toBe('getter');
  });

  it('should return null for unregistered plugin', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      return yield* registry.get('nope');
    });
    const inst = await runWithRegistry(program);
    expect(inst).toBeNull();
  });

  it('should reject invalid plugin names', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      return yield* Effect.either(registry.register(makeManifest('1invalid')));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('PluginRegistrationError');
    }
  });

  it('should unregister a plugin', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(makeManifest('temp'));
      const removed = yield* registry.unregister('temp');
      const list = yield* registry.list();
      return { removed, list };
    });
    const { removed, list } = await runWithRegistry(program);
    expect(removed).toBe(true);
    expect(list).toHaveLength(0);
  });

  it('should return false when unregistering non-existent plugin', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      return yield* registry.unregister('ghost');
    });
    const removed = await runWithRegistry(program);
    expect(removed).toBe(false);
  });

  it('should re-register replace existing', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(makeManifest('dup', { version: '1.0.0' }));
      yield* registry.register(makeManifest('dup', { version: '2.0.0' }));
      const list = yield* registry.list();
      const inst = yield* registry.get('dup');
      return { list, inst };
    });
    const { list, inst } = await runWithRegistry(program);
    expect(list).toHaveLength(1);
    expect(inst?.manifest.version).toBe('2.0.0');
  });

  it('should find by capability', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(
        makeManifest('hook-plugin', {
          capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, pre_tool_use: true },
        }),
      );
      yield* registry.register(
        makeManifest('no-hook', {
          capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES },
        }),
      );
      return yield* registry.findByCapability('pre_tool_use');
    });
    const found = await runWithRegistry(program);
    expect(found).toHaveLength(1);
    expect(found[0].manifest.name).toBe('hook-plugin');
  });

  it('should find matching by provider', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(makeManifest('anthropic-only', { provider_ids: ['anthropic'] }));
      yield* registry.register(makeManifest('universal'));
      return yield* registry.findMatching('anthropic', undefined);
    });
    const found = await runWithRegistry(program);
    expect(found).toHaveLength(2); // anthropic-only 匹配 anthropic，universal 匹配全部
  });

  it('should exclude non-matching provider', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(makeManifest('anthropic-only', { provider_ids: ['anthropic'] }));
      return yield* registry.findMatching('openai', undefined);
    });
    const found = await runWithRegistry(program);
    expect(found).toHaveLength(0);
  });

  it('should find matching by model', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(makeManifest('sonnet-only', { model_ids: ['claude-sonnet-4'] }));
      yield* registry.register(makeManifest('universal'));
      return yield* registry.findMatching(undefined, 'claude-sonnet-4');
    });
    const found = await runWithRegistry(program);
    expect(found).toHaveLength(2);
  });

  it('should match all when provider_ids is empty', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(makeManifest('universal'));
      return yield* registry.findMatching('anything', 'any-model');
    });
    const found = await runWithRegistry(program);
    expect(found).toHaveLength(1);
  });
});

// ============================================================================
// PluginHostLive — hook 执行 + transform 链
// ============================================================================

describe('PluginHostLive', () => {
  // PluginHostLive 依赖 PluginRegistryService，需通过 provideMerge 同时暴露两个服务
  const HostWithRegistry = PluginHostLive.pipe(Layer.provideMerge(PluginRegistryLive));

  const runWithHost = <A, E>(
    program: Effect.Effect<A, E, PluginRegistryService | PluginHostService>,
  ): Promise<A> => Effect.runPromise(Effect.provide(program, HostWithRegistry));

  it('should execute hook on matching plugins', async () => {
    const ctx: PluginHookContext = { hook: 'pre_tool_use', tool_name: 'write_file' };
    const module = makeModule({
      pre_tool_use: (c) => Effect.succeed({ seen: c.tool_name }),
    });
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      const host = yield* PluginHostService;
      yield* registry.register(
        makeManifest('hook-plugin', {
          capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, pre_tool_use: true },
        }),
      );
      // 手动注入 module（绕过 loadModule，因为 entry_point 为空）
      const inst = yield* registry.get('hook-plugin');
      if (inst) inst.module = module;
      yield* host.initialize();
      return yield* host.executeHook('pre_tool_use', ctx);
    });
    const results = await runWithHost(program);
    expect(results).toHaveLength(1);
    expect(results[0].plugin_name).toBe('hook-plugin');
    expect(results[0].result).toEqual({ seen: 'write_file' });
  });

  it('should skip plugins without the capability', async () => {
    const ctx: PluginHookContext = { hook: 'pre_tool_use' };
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      const host = yield* PluginHostService;
      yield* registry.register(
        makeManifest('no-cap', {
          capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES }, // pre_tool_use = false
        }),
      );
      yield* host.initialize();
      return yield* host.executeHook('pre_tool_use', ctx);
    });
    const results = await runWithHost(program);
    expect(results).toHaveLength(0);
  });

  it('should apply transform_messages chain', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      const host = yield* PluginHostService;
      yield* registry.register(
        makeManifest('transformer', {
          capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, transform_messages: true },
        }),
      );
      const inst = yield* registry.get('transformer');
      if (inst) {
        inst.module = makeModule({
          transform_messages: (msgs) =>
            Effect.succeed(msgs.map((m) => ({ ...m, transformed: true }))),
        });
      }
      yield* host.initialize();
      return yield* host.transformMessages([{ role: 'user', content: 'hi' }]);
    });
    const result = await runWithHost(program);
    expect(result).toHaveLength(1);
    expect((result[0] as Record<string, unknown>).transformed).toBe(true);
  });

  it('should apply transform_system_prompt chain', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      const host = yield* PluginHostService;
      yield* registry.register(
        makeManifest('prompt-transformer', {
          capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, transform_system_prompt: true },
        }),
      );
      const inst = yield* registry.get('prompt-transformer');
      if (inst) {
        inst.module = makeModule({
          transform_system_prompt: (sp) => Effect.succeed(`${sp}\n[appended]`),
        });
      }
      yield* host.initialize();
      return yield* host.transformSystemPrompt('base prompt');
    });
    const result = await runWithHost(program);
    expect(result).toBe('base prompt\n[appended]');
  });

  it('should filter by provider_ids during transform', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      const host = yield* PluginHostService;
      yield* registry.register(
        makeManifest('anthropic-only-transformer', {
          capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, transform_system_prompt: true },
          provider_ids: ['anthropic'],
        }),
      );
      const inst = yield* registry.get('anthropic-only-transformer');
      if (inst) {
        inst.module = makeModule({
          transform_system_prompt: (sp) => Effect.succeed(`${sp} [anthropic]`),
        });
      }
      yield* host.initialize('openai', 'gpt-4');
      // 显式传 openai provider，应被过滤掉
      return yield* host.transformSystemPrompt('base', 'openai', 'gpt-4');
    });
    const result = await runWithHost(program);
    expect(result).toBe('base'); // 没有 transform 应用
  });

  it('should teardown initialized plugins', async () => {
    let tornDown = false;
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      const host = yield* PluginHostService;
      yield* registry.register(
        makeManifest('teardown-plugin', {
          capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, session_start: true },
        }),
      );
      const inst = yield* registry.get('teardown-plugin');
      if (inst) {
        inst.module = makeModule({
          teardown: () =>
            Effect.sync(() => {
              tornDown = true;
            }),
        });
      }
      yield* host.initialize();
      yield* host.teardown();
    });
    await runWithHost(program);
    expect(tornDown).toBe(true);
  });
});

// ============================================================================
// PluginServiceLive — 高层 API
// ============================================================================

describe('PluginServiceLive', () => {
  const runWithService = <A, E>(
    program: Effect.Effect<A, E, PluginService | PluginRegistryService | PluginHostService>,
  ): Promise<A> => Effect.runPromise(Effect.provide(program, PluginLive));

  it('should load a manifest via PluginService.load', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* PluginService;
      const registry = yield* PluginRegistryService;
      yield* svc.load(makeManifest('loaded'));
      return yield* registry.get('loaded');
    });
    const inst = await runWithService(program);
    expect(inst).not.toBeNull();
    expect(inst?.manifest.name).toBe('loaded');
  });

  it('should execute a hook via PluginService.execute', async () => {
    const ctx: PluginHookContext = { hook: 'pre_tool_use', tool_name: 'test' };
    const program = Effect.gen(function* () {
      const svc = yield* PluginService;
      const registry = yield* PluginRegistryService;
      yield* svc.load(
        makeManifest('exec-target', {
          capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, pre_tool_use: true },
        }),
      );
      const inst = yield* registry.get('exec-target');
      if (inst) {
        inst.module = makeModule({
          pre_tool_use: (c) => Effect.succeed({ ok: true, tool: c.tool_name }),
        });
      }
      return yield* svc.execute('exec-target', ctx);
    });
    const result = await runWithService(program);
    expect(result).toEqual({ ok: true, tool: 'test' });
  });

  it('should fail to load with invalid name', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* PluginService;
      return yield* Effect.either(svc.load(makeManifest('1invalid')));
    });
    const either = await runWithService(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('PluginRegistrationError');
    }
  });
});

// ============================================================================
// loadModule — P1-E04: 真实 dynamic import 测试
// ============================================================================

describe('PluginRegistryLive.loadModule (dynamic import)', () => {
  // fixture 插件模块的绝对路径
  const fixturePath = nodePath.resolve(
    nodePath.dirname(fileURLToPath(import.meta.url)),
    'fixtures',
    'sample-plugin.ts',
  );

  it('entry_point 为空时返回 null（不导入）', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(makeManifest('empty-entry'));
      return yield* registry.loadModule('empty-entry');
    });
    const mod = await runWithRegistry(program);
    expect(mod).toBeNull();
  });

  it('未注册插件 loadModule 抛 PluginNotFoundError', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      return yield* Effect.either(registry.loadModule('not-registered'));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('PluginNotFoundError');
    }
  });

  it('entry_point 指向不存在的模块时抛 PluginLoadError', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(
        makeManifest('bad-entry', { entry_point: '/nonexistent/module/path.ts' }),
      );
      return yield* Effect.either(registry.loadModule('bad-entry'));
    });
    const either = await runWithRegistry(program);
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('PluginLoadError');
      expect(either.left.message).toContain('dynamic import 失败');
    }
  });

  it('entry_point 指向真实模块时 dynamic import 成功', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(
        makeManifest('real-plugin', {
          entry_point: fixturePath,
          capabilities: { ...DEFAULT_PLUGIN_CAPABILITIES, pre_tool_use: true },
        }),
      );
      const mod = yield* registry.loadModule('real-plugin');
      return { mod, inst: yield* registry.get('real-plugin') };
    });
    const { mod, inst } = await runWithRegistry(program);
    expect(mod).not.toBeNull();
    expect(mod?.pre_tool_use).toBeDefined();
    expect(inst?.isLoaded).toBe(true);
  });

  it('已加载的模块第二次 loadModule 返回缓存（不重新 import）', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* PluginRegistryService;
      yield* registry.register(makeManifest('cached-plugin', { entry_point: fixturePath }));
      const first = yield* registry.loadModule('cached-plugin');
      const second = yield* registry.loadModule('cached-plugin');
      return { first, second };
    });
    const { first, second } = await runWithRegistry(program);
    // 第二次返回缓存的同一引用
    expect(second).toBe(first);
  });
});
