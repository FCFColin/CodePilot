/**
 * ContextProviderRegistry — ContextProvider 注册表 Service（T1.D.9）。
 *
 * 独立于 ContextService 的 provider 管理器，提供：
 * - provider 注册/注销/查询
 * - 批量渲染所有 provider 内容
 * - 批量刷新 provider 缓存
 *
 * 与 ContextService.registerProvider 的区别：
 * - ContextService.registerProvider：将 provider 注入到 ContextService 内部状态
 * - ContextProviderRegistry：独立的 provider 注册表，可用于 UI 展示、批量管理等场景
 *
 * 全盘 Effect-TS（ADR-024）：Context.Tag + Layer.effect + Ref 状态。
 *
 * 依赖关系：
 * - 无外部依赖（T1.D.7 已完成 6 个 ContextProvider impl）
 * - CompressLLM 已通过 ContextLive 集成（T1.D.6）
 */
import { Context, Effect, Layer, Ref } from 'effect';
import { ContextError, type SystemContextProvider } from './types';
import type { PinnedDnsService } from '@codepilot/security';

// ============================================================================
// ContextProviderRegistry Context.Tag
// ============================================================================

/**
 * ContextProviderRegistry — ContextProvider 注册表（T1.D.9）。
 */
export class ContextProviderRegistry extends Context.Tag('ContextProviderRegistry')<
  ContextProviderRegistry,
  {
    /** 注册 provider（同名覆盖） */
    readonly register: (provider: SystemContextProvider) => Effect.Effect<void, ContextError>;
    /** 批量注册 provider */
    readonly registerMany: (
      providers: ReadonlyArray<SystemContextProvider>,
    ) => Effect.Effect<void, ContextError>;
    /** 注销 provider */
    readonly unregister: (name: string) => Effect.Effect<void, ContextError>;
    /** 获取 provider by name */
    readonly get: (name: string) => Effect.Effect<SystemContextProvider | undefined, ContextError>;
    /** 列出所有已注册 provider name */
    readonly list: () => Effect.Effect<ReadonlyArray<string>, ContextError>;
    /** 渲染所有 provider 内容（合并为单个字符串） */
    readonly renderAll: () => Effect.Effect<string, ContextError, PinnedDnsService>;
    /** 刷新所有 provider 缓存（调用 shouldRefresh 判断） */
    readonly refreshAll: () => Effect.Effect<void, ContextError, PinnedDnsService>;
    /** 获取 provider 数量 */
    readonly count: () => Effect.Effect<number, ContextError>;
  }
>() {}

// ============================================================================
// ContextProviderRegistryLive Layer
// ============================================================================

/**
 * ContextProviderRegistryLive — 默认实现（Ref<Map> 后端）。
 */
export const ContextProviderRegistryLive = Layer.effect(
  ContextProviderRegistry,
  Effect.gen(function* () {
    const ref = yield* Ref.make<Map<string, SystemContextProvider>>(new Map());

    return ContextProviderRegistry.of({
      register: (provider) =>
        Ref.update(ref, (map) => {
          const next = new Map(map);
          next.set(provider.name, provider);
          return next;
        }),

      registerMany: (providers) =>
        Ref.update(ref, (map) => {
          const next = new Map(map);
          for (const p of providers) next.set(p.name, p);
          return next;
        }),

      unregister: (name) =>
        Ref.update(ref, (map) => {
          if (!map.has(name)) return map;
          const next = new Map(map);
          next.delete(name);
          return next;
        }),

      get: (name) => Ref.get(ref).pipe(Effect.map((map) => map.get(name))),

      list: () => Ref.get(ref).pipe(Effect.map((map) => Array.from(map.keys()))),

      renderAll: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(ref);
          const sections: string[] = [];
          for (const [, provider] of map) {
            const content = yield* provider
              .getContent()
              .pipe(
                Effect.catchAll((e) => Effect.succeed(`[${provider.name} 渲染失败: ${e.message}]`)),
              );
            if (content) {
              sections.push(`--- ${provider.name} ---\n${content}`);
            }
          }
          return sections.join('\n\n');
        }),

      refreshAll: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(ref);
          for (const [, provider] of map) {
            if (provider.shouldRefresh) {
              yield* provider.shouldRefresh().pipe(Effect.catchAll(() => Effect.succeed(false)));
            }
          }
        }),

      count: () => Ref.get(ref).pipe(Effect.map((map) => map.size)),
    });
  }),
);
