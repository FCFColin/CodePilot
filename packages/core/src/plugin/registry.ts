// @codepilot/core — Plugin Registry / Host / Service Live 实现
//
// 注意：进程内加载（不采用子进程沙箱），与 Python 一致——单用户本地 CLI 无需隔离。

import { Effect, Layer, Ref } from 'effect';
import { PluginHostService, PluginRegistryService, PluginService } from './service';
import {
  type AgentHookHandler,
  type CommandHookHandler,
  type HookInvocation,
  type PluginHookContext,
  type PluginHookName,
  type PluginHookResult,
  type PluginInstance,
  type PluginManifest,
  type PluginModule,
  type ReferenceHookHandler,
  type SkillHookHandler,
  PluginError,
  PLUGIN_HOOK_NAMES,
} from './types';
import { validatePluginManifest } from './validation';

// ============================================================================
// PluginRegistryLive — 注册表实现
// ============================================================================

export const PluginRegistryLive = Layer.effect(
  PluginRegistryService,
  Effect.gen(function* () {
    const pluginsRef = yield* Ref.make<Map<string, PluginInstance>>(new Map());

    const getInstance = (name: string): Effect.Effect<PluginInstance | null> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(pluginsRef);
        return map.get(name) ?? null;
      });

    return PluginRegistryService.of({
      register: (manifest: PluginManifest) =>
        Effect.gen(function* () {
          // T4.6: 验证 name / capabilities / provider_ids / model_ids / timeout
          yield* validatePluginManifest(manifest);
          yield* Ref.update(pluginsRef, (map) => {
            const next = new Map(map);
            next.set(manifest.name, {
              manifest,
              module: null,
              isLoaded: false,
            });
            return next;
          });
        }),

      unregister: (name: string) =>
        Effect.gen(function* () {
          let removed = false;
          yield* Ref.update(pluginsRef, (map) => {
            if (!map.has(name)) return map;
            removed = true;
            const next = new Map(map);
            next.delete(name);
            return next;
          });
          return removed;
        }),

      get: (name: string) => getInstance(name),

      list: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(pluginsRef);
          return Array.from(map.values());
        }),

      findByCapability: (capability: PluginHookName) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(pluginsRef);
          return Array.from(map.values()).filter(
            (inst) => inst.manifest.capabilities[capability] === true,
          );
        }),

      findMatching: (provider?: string, model?: string) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(pluginsRef);
          return Array.from(map.values()).filter((inst) => {
            const m = inst.manifest;
            // provider_ids 为空表示匹配全部
            if (m.provider_ids.length > 0 && provider !== undefined) {
              if (!m.provider_ids.includes(provider)) return false;
            }
            // model_ids 为空表示匹配全部
            if (m.model_ids.length > 0 && model !== undefined) {
              if (!m.model_ids.includes(model)) return false;
            }
            return true;
          });
        }),

      loadModule: (name: string) =>
        Effect.gen(function* () {
          const inst = yield* getInstance(name);
          if (inst === null) {
            return yield* Effect.fail(PluginError.notFound(name));
          }
          if (inst.isLoaded) return inst.module;
          // 进程内加载：entry_point 为空时直接返回 null（Python 行为一致）
          if (inst.manifest.entry_point === '') return null;
          // P1-E04: 实际 dynamic import（对应 Python importlib.import_module）
          // entry_point 可为 node_modules 包名或文件路径（file:// 或相对/绝对路径）
          // 动态 import (T2.J.1): entry_point 是运行时变量, 必须用 dynamic import 加载用户插件
          const imported = yield* Effect.tryPromise({
            try: async () => {
              const mod = await import(inst.manifest.entry_point);
              // 插件模块可能以 default 导出（推荐）或命名导出
              const pluginMod =
                (mod as { default?: PluginModule }).default ?? (mod as PluginModule);
              return pluginMod;
            },
            catch: (e) =>
              PluginError.load(
                name,
                `dynamic import 失败: ${e instanceof Error ? e.message : String(e)}`,
                e,
              ),
          });
          inst.module = imported;
          inst.isLoaded = true;
          return inst.module;
        }),
    });
  }),
);

// ============================================================================
// PluginHostLive — 宿主实现（依赖 PluginRegistryService）
// ============================================================================

export const PluginHostLive = Layer.effect(
  PluginHostService,
  Effect.gen(function* () {
    const registry = yield* PluginRegistryService;
    const initializedRef = yield* Ref.make<Set<string>>(new Set());
    let currentProvider: string | undefined;
    let currentModel: string | undefined;

    const matchesTargeting = (inst: PluginInstance, provider?: string, model?: string): boolean => {
      const m = inst.manifest;
      const prov = provider ?? currentProvider;
      const mdl = model ?? currentModel;
      if (m.provider_ids.length > 0 && prov !== undefined) {
        if (!m.provider_ids.includes(prov)) return false;
      }
      if (m.model_ids.length > 0 && mdl !== undefined) {
        if (!m.model_ids.includes(mdl)) return false;
      }
      return true;
    };

    const callHook = (
      module: PluginModule,
      hookName: PluginHookName,
      ctx: PluginHookContext,
    ): Effect.Effect<unknown, PluginError> => {
      const fn = module[hookName];
      if (fn === undefined) return Effect.succeed(undefined);
      if (hookName.startsWith('transform_')) {
        // transform hooks 有专属签名，不通过此入口调用
        return Effect.succeed(undefined);
      }
      return (fn as (c: PluginHookContext) => Effect.Effect<unknown, PluginError>)(ctx);
    };

    // --- P1-9: Plugin SDK v2 — 4 种 hook 域注册表 ---

    const agentHooksRef = yield* Ref.make<Map<string, AgentHookHandler>>(new Map());
    const commandHooksRef = yield* Ref.make<Map<string, CommandHookHandler>>(new Map());
    const referenceHooksRef = yield* Ref.make<Map<string, ReferenceHookHandler>>(new Map());
    const skillHooksRef = yield* Ref.make<Map<string, SkillHookHandler>>(new Map());

    /**
     * 按注册顺序遍历 ref 中所有 handler, 单个失败不短路, 收集 HookInvocation 结果。
     * 与 executeHook 的 either 模式一致（失败记录 error, 继续下一个 handler）。
     */
    const invokeAll = <I, O>(
      ref: Ref.Ref<Map<string, (input: I) => Effect.Effect<O, PluginError>>>,
      input: I,
    ): Effect.Effect<ReadonlyArray<HookInvocation<O>>, PluginError> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(ref);
        const results: Array<HookInvocation<O>> = [];
        for (const [name, handler] of map) {
          const either = yield* Effect.either(handler(input));
          if (either._tag === 'Right') {
            results.push({ handlerName: name, output: either.right });
          } else {
            const left = either.left;
            results.push({
              handlerName: name,
              output: null,
              error: left instanceof Error ? left.message : String(left),
            });
          }
        }
        return results;
      });

    /** 注册 handler 到 ref（同名覆盖, 与 PluginRegistry.register 一致）。 */
    const registerHook = <H>(
      ref: Ref.Ref<Map<string, H>>,
      name: string,
      handler: H,
    ): Effect.Effect<void, PluginError> =>
      Ref.update(ref, (m) => {
        const next = new Map(m);
        next.set(name, handler);
        return next;
      });

    /** 从 ref 注销 handler, 返回是否成功移除。 */
    const unregisterHook = <H>(
      ref: Ref.Ref<Map<string, H>>,
      name: string,
    ): Effect.Effect<boolean, PluginError> =>
      Effect.gen(function* () {
        let removed = false;
        yield* Ref.update(ref, (m) => {
          if (!m.has(name)) return m;
          removed = true;
          const next = new Map(m);
          next.delete(name);
          return next;
        });
        return removed;
      });

    return PluginHostService.of({
      initialize: (provider?: string, model?: string) =>
        Effect.gen(function* () {
          currentProvider = provider;
          currentModel = model;
          const matching = yield* registry.findMatching(provider, model);
          for (const inst of matching) {
            if ((yield* Ref.get(initializedRef)).has(inst.manifest.name)) continue;
            // 模块加载（如果未加载）
            if (!inst.isLoaded && inst.manifest.entry_point !== '') {
              yield* registry.loadModule(inst.manifest.name);
            }
            // 调用 setup（如果存在）
            if (inst.module?.setup) {
              yield* Effect.either(inst.module.setup()).pipe(
                Effect.catchAllCause((cause) =>
                  Effect.logWarning('[PluginRegistry] plugin setup failed', {
                    plugin: inst.manifest.name,
                    cause,
                  }).pipe(Effect.andThen(Effect.void)),
                ),
              );
            }
            yield* Ref.update(initializedRef, (s) => new Set(s).add(inst.manifest.name));
          }
        }),

      executeHook: (hookName: PluginHookName, ctx: PluginHookContext) =>
        Effect.gen(function* () {
          if (!PLUGIN_HOOK_NAMES.includes(hookName)) {
            return yield* Effect.fail(
              PluginError.hook('(unknown)', hookName, `Unknown hook: ${hookName}`),
            );
          }
          const plugins = yield* registry.findByCapability(hookName);
          const targeted = plugins.filter((p) => matchesTargeting(p, ctx.provider, ctx.model));
          const results: PluginHookResult[] = [];
          for (const inst of targeted) {
            if (inst.module === null) continue;
            try {
              const result = yield* Effect.either(
                callHook(inst.module, hookName, { ...ctx, hook: hookName }).pipe(
                  Effect.timeout(inst.manifest.hook_timeout_ms),
                ),
              );
              if (result._tag === 'Right') {
                results.push({ plugin_name: inst.manifest.name, result: result.right });
              } else {
                results.push({
                  plugin_name: inst.manifest.name,
                  result: null,
                  error: 'timeout',
                });
              }
            } catch (e) {
              results.push({
                plugin_name: inst.manifest.name,
                result: null,
                error: e instanceof Error ? e.message : String(e),
              });
            }
          }
          return results;
        }),

      transformMessages: (
        messages: ReadonlyArray<Record<string, unknown>>,
        provider?: string,
        model?: string,
      ) =>
        Effect.gen(function* () {
          const plugins = yield* registry.findByCapability('transform_messages');
          const targeted = plugins.filter((p) => matchesTargeting(p, provider, model));
          let current = messages;
          for (const inst of targeted) {
            if (inst.module?.transform_messages === undefined) continue;
            current = yield* inst.module.transform_messages(current, provider, model);
          }
          return current;
        }),

      transformTools: (
        tools: ReadonlyArray<Record<string, unknown>>,
        provider?: string,
        model?: string,
      ) =>
        Effect.gen(function* () {
          const plugins = yield* registry.findByCapability('transform_tools');
          const targeted = plugins.filter((p) => matchesTargeting(p, provider, model));
          let current = tools;
          for (const inst of targeted) {
            if (inst.module?.transform_tools === undefined) continue;
            current = yield* inst.module.transform_tools(current, provider, model);
          }
          return current;
        }),

      transformSystemPrompt: (systemPrompt: string, provider?: string, model?: string) =>
        Effect.gen(function* () {
          const plugins = yield* registry.findByCapability('transform_system_prompt');
          const targeted = plugins.filter((p) => matchesTargeting(p, provider, model));
          let current = systemPrompt;
          for (const inst of targeted) {
            if (inst.module?.transform_system_prompt === undefined) continue;
            current = yield* inst.module.transform_system_prompt(current, provider, model);
          }
          return current;
        }),

      // --- P1-9: Plugin SDK v2 — 4 种 hook 域实现 ---

      registerAgentHook: (name, handler) => registerHook(agentHooksRef, name, handler),
      unregisterAgentHook: (name) => unregisterHook(agentHooksRef, name),
      invokeAgentHooks: (input) => invokeAll(agentHooksRef, input),

      registerCommandHook: (name, handler) => registerHook(commandHooksRef, name, handler),
      unregisterCommandHook: (name) => unregisterHook(commandHooksRef, name),
      invokeCommandHooks: (input) => invokeAll(commandHooksRef, input),

      registerReferenceHook: (name, handler) => registerHook(referenceHooksRef, name, handler),
      unregisterReferenceHook: (name) => unregisterHook(referenceHooksRef, name),
      invokeReferenceHooks: (input) => invokeAll(referenceHooksRef, input),

      registerSkillHook: (name, handler) => registerHook(skillHooksRef, name, handler),
      unregisterSkillHook: (name) => unregisterHook(skillHooksRef, name),
      invokeSkillHooks: (input) => invokeAll(skillHooksRef, input),

      teardown: () =>
        Effect.gen(function* () {
          const initialized = yield* Ref.get(initializedRef);
          for (const name of initialized) {
            const inst = yield* registry.get(name);
            if (inst?.module?.teardown) {
              yield* Effect.either(inst.module.teardown());
            }
          }
          yield* Ref.set(initializedRef, new Set());
        }),
    });
  }),
);

// ============================================================================
// PluginServiceLive — 高层 API 实现（依赖 Registry + Host）
// ============================================================================

export const PluginServiceLive = Layer.effect(
  PluginService,
  Effect.gen(function* () {
    const registry = yield* PluginRegistryService;
    const host = yield* PluginHostService;

    return PluginService.of({
      load: (manifest: PluginManifest) =>
        Effect.gen(function* () {
          yield* registry.register(manifest);
          // 加载模块（如果有 entry_point）
          if (manifest.entry_point !== '') {
            yield* registry.loadModule(manifest.name);
          }
          // 调用 setup（通过 initialize 流程）
          yield* host.initialize();
        }),

      execute: (id: string, input: PluginHookContext) =>
        Effect.gen(function* () {
          const results = yield* host.executeHook(input.hook, { ...input });
          const found = results.find((r) => r.plugin_name === id);
          return found?.result ?? null;
        }),
    });
  }),
);

// ============================================================================
// 组合 Layer：一次性提供 Plugin 全套服务
// ============================================================================

export const PluginLive = PluginServiceLive.pipe(
  Layer.provideMerge(PluginHostLive),
  Layer.provideMerge(PluginRegistryLive),
);
